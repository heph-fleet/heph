import { Hono, type Context } from "hono";
import type { Address, Hex } from "viem";
import { defaultChain } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";
import { pool } from "../db/connection";
import { getPublicBaseUrl } from "../lib/origins";
import {
  createRpcWitnessChainReader,
  verifyWitnessRegistration,
  type WitnessChainReader,
} from "../services/histor-registration";
import {
  createPgHistorWitnessStore,
  registerWitnessKey,
  submitWitnessStatement,
  WitnessRegistrationSupersededError,
  type HistorWitnessStore,
} from "../services/histor-witness";
import {
  HistorRecordTooLargeError,
  latestSeqs,
  referencedSeqs,
  selectProofs,
} from "../services/histor-record";
import {
  createHistorReader,
  defaultHistorReader,
  HISTOR_NO_RECORD_MESSAGE,
} from "../services/histor-reader";
import type { MemoryReadStore } from "../services/memory-store";
import { createRateLimiter } from "../services/rate-limit";

const MAX_BODY_BYTES = 4096;
const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;

function clientKey(c: Context): string {
  const forwarded =
    process.env.TRUST_PROXY === "true"
      ? c.req.header("x-forwarded-for")?.split(",")[0]?.trim()
      : undefined;
  return forwarded || "direct";
}

function activeChainId(): number {
  return Number(process.env.CHAIN_ID ?? defaultChain.id);
}

/** REST API for HEPH v1.7 Histor (`/v1/histor/*`). */
export function createHistorRoute(deps?: {
  store?: HistorWitnessStore;
  limiter?: ReturnType<typeof createRateLimiter>;
  now?: () => number;
  /** Registration dependencies (defaults: RPC_URL, SSOT MachineRegistry, PostgreSQL). */
  registration?: {
    chain?: WitnessChainReader;
    machineRegistry?: Address;
    register?: (
      params: Parameters<typeof registerWitnessKey>[1],
    ) => ReturnType<typeof registerWitnessKey>;
  };
  registrationLimiter?: ReturnType<typeof createRateLimiter>;
  readStore?: MemoryReadStore;
  readLimiter?: ReturnType<typeof createRateLimiter>;
}) {
  const route = new Hono();
  const limiter = deps?.limiter ?? createRateLimiter({ limit: 60, windowMs: 60_000 });
  const now = deps?.now ?? (() => Math.floor(Date.now() / 1000));
  // Each registration check costs several RPC reads, so it is limited more strictly.
  const registrationLimiter =
    deps?.registrationLimiter ?? createRateLimiter({ limit: 10, windowMs: 60_000 });

  /**
   * POST /v1/histor/witness-key  { machineId, txHash }
   * Records the witness key an operator registered with `MachineRegistry.setAgentUri`.
   * No authentication: every fact is read from the chain, so anyone may relay the tx hash.
   */
  route.post("/witness-key", async (c) => {
    c.header("Cache-Control", "no-store");
    const verdict = registrationLimiter.hit(clientKey(c));
    if (!verdict.ok) {
      c.header("Retry-After", String(verdict.retryAfterSec));
      return c.json({ error: { code: "RATE_LIMITED", message: "Too many requests" } }, 429);
    }

    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const machineId = body?.machineId;
    const txHash = body?.txHash;
    if (
      typeof machineId !== "string" ||
      typeof txHash !== "string" ||
      !BYTES32_RE.test(machineId) ||
      !BYTES32_RE.test(txHash)
    ) {
      return c.json(
        {
          error: { code: "INVALID_REQUEST", message: "machineId and txHash must be bytes32 hex" },
        },
        400,
      );
    }

    const chainId = activeChainId();
    const machineRegistry =
      deps?.registration?.machineRegistry ??
      (findContractAddress(chainId, "MachineRegistry") as Address | undefined);
    const rpcUrl = process.env.RPC_URL;
    const chain =
      deps?.registration?.chain ??
      (rpcUrl && machineRegistry
        ? createRpcWitnessChainReader({ rpcUrl, chainId, machineRegistry })
        : undefined);
    if (!machineRegistry || !chain) {
      return c.json(
        { error: { code: "HISTOR_UNAVAILABLE", message: "Chain access is not configured" } },
        503,
      );
    }

    try {
      const result = await verifyWitnessRegistration({
        chain,
        chainId,
        machineRegistry,
        machineId: machineId.toLowerCase() as Hex,
        txHash: txHash.toLowerCase() as Hex,
      });
      if (!result.ok) {
        return c.json({ error: { code: result.code, message: result.message } }, result.status);
      }
      const register =
        deps?.registration?.register ??
        ((params: Parameters<typeof registerWitnessKey>[1]) => registerWitnessKey(pool, params));
      const stored = await register({
        machineId: machineId.toLowerCase() as Hex,
        witnessAddress: result.witnessAddress,
        registeredTx: txHash.toLowerCase() as Hex,
        registeredBlock: result.registeredBlock,
        registeredAt: result.registeredAt,
      });
      return c.json(
        {
          data: {
            status: stored.status,
            witnessAddress: result.witnessAddress,
            registeredTx: txHash.toLowerCase(),
            registeredBlock: result.registeredBlock,
            sourceRef: stored.sourceRef,
          },
        },
        stored.status === "registered" ? 201 : 200,
      );
    } catch (error) {
      if (error instanceof WitnessRegistrationSupersededError) {
        return c.json({ error: { code: "REGISTRATION_SUPERSEDED", message: error.message } }, 409);
      }
      console.error(
        "[histor] witness key registration failed:",
        error instanceof Error ? error.message : String(error),
      );
      return c.json(
        { error: { code: "HISTOR_UNAVAILABLE", message: "Registration was not stored" } },
        503,
      );
    }
  });

  /**
   * POST /v1/histor/witness
   * A machine submits a statement about itself, signed with its witness key.
   * The signature is the authentication; no session or API key is involved.
   */
  route.post("/witness", async (c) => {
    c.header("Cache-Control", "no-store");
    const verdict = limiter.hit(clientKey(c));
    if (!verdict.ok) {
      c.header("Retry-After", String(verdict.retryAfterSec));
      return c.json({ error: { code: "RATE_LIMITED", message: "Too many requests" } }, 429);
    }

    const raw = await c.req.text();
    if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
      return c.json({ error: { code: "BODY_TOO_LARGE", message: "Request body too large" } }, 413);
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return c.json({ error: { code: "INVALID_REQUEST", message: "Body must be JSON" } }, 400);
    }

    const chainId = activeChainId();
    const machineRegistry = findContractAddress(chainId, "MachineRegistry") as Address | undefined;
    if (!machineRegistry) {
      return c.json(
        { error: { code: "HISTOR_UNAVAILABLE", message: "MachineRegistry is not configured" } },
        503,
      );
    }

    try {
      const result = await submitWitnessStatement({
        store: deps?.store ?? createPgHistorWitnessStore(pool),
        body,
        chainId,
        machineRegistry,
        now: now(),
      });
      if (!result.ok) {
        return c.json(
          {
            error: {
              code: result.code,
              message: result.message,
              ...(result.expectedSeq === undefined ? {} : { expectedSeq: result.expectedSeq }),
            },
          },
          result.status,
        );
      }
      return c.json(
        {
          data: {
            status: "accepted",
            evidence: "attested",
            witnessSeq: result.witnessSeq,
            sourceRef: result.sourceRef,
            note: "Queued for the memory writer; anchored in a later epoch.",
          },
        },
        202,
      );
    } catch (error) {
      console.error(
        "[histor] witness submission failed:",
        error instanceof Error ? error.message : String(error),
      );
      return c.json(
        { error: { code: "HISTOR_UNAVAILABLE", message: "Statement was not stored" } },
        503,
      );
    }
  });

  const readLimiter = deps?.readLimiter ?? createRateLimiter({ limit: 120, windowMs: 60_000 });
  const reader = deps?.readStore
    ? createHistorReader({ store: deps.readStore, now })
    : defaultHistorReader;

  async function serveRecord(c: Context, view: "record" | "check-before-hire") {
    const verdict = readLimiter.hit(clientKey(c));
    if (!verdict.ok) {
      c.header("Retry-After", String(verdict.retryAfterSec));
      c.header("Cache-Control", "no-store");
      return c.json({ error: { code: "RATE_LIMITED", message: "Too many requests" } }, 429);
    }
    c.header("Cache-Control", "no-store");

    try {
      const found = await reader.read(c.req.param("machineId") ?? "");
      if (found.status === "unknown_machine") {
        return c.json({ error: { code: "UNKNOWN_MACHINE", message: "Unknown machine" } }, 404);
      }
      if (found.status === "no_record") {
        return c.json({ error: { code: "NO_RECORD", message: HISTOR_NO_RECORD_MESSAGE } }, 404);
      }
      const { record, bundles } = found;
      const base = getPublicBaseUrl(c.req.raw);
      const links = {
        proof: `${base}/v1/memory/${record.machineId}/{seq}/proof`,
        bundles: `${base}/v1/memory/${record.machineId}/bundles`,
      };
      c.header("Cache-Control", "public, max-age=10");

      if (view === "record") {
        return c.json({
          data: { ...record, links, ...selectProofs(bundles, referencedSeqs(record)) },
        });
      }
      // Short form for agents: sequence numbers for every figure, proofs for the latest ones.
      const { proofs } = selectProofs(bundles, latestSeqs(record));
      return c.json({ data: { ...record, links, proofs } });
    } catch (error) {
      if (error instanceof HistorRecordTooLargeError) {
        return c.json({ error: { code: "RECORD_TOO_LARGE", message: error.message } }, 503);
      }
      console.error(
        "[histor] machine record failed:",
        error instanceof Error ? error.message : String(error),
      );
      return c.json(
        { error: { code: "HISTOR_UNAVAILABLE", message: "Machine record is unavailable" } },
        503,
      );
    }
  }

  /** GET /v1/histor/:machineId/record (id: bytes32 or alias such as heph-ref-001). */
  route.get("/:machineId/record", (c) => serveRecord(c, "record"));
  /** GET /v1/histor/:machineId/check-before-hire */
  route.get("/:machineId/check-before-hire", (c) => serveRecord(c, "check-before-hire"));

  return route;
}

export default createHistorRoute();
