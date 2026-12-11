/**
 * Team-only operations of the TensorGrid proof of concept. The API key and session token never
 * leave the backend: the team sends transaction hashes, a signature, or a session token, and
 * gets results. The routes do not exist unless `TENSORGRID_ENABLED=true`.
 */
import { Hono, type Context } from "hono";
import {
  createPublicClient,
  decodeEventLog,
  erc20Abi,
  http,
  isHash,
  type Address,
  type Hash,
} from "viem";
import { defaultChain, getActiveChain } from "@heph/shared/chains";
import { TENSORGRID_CONFIG, TENSORGRID_TRIAL } from "@heph/shared/config/tensorgrid";
import { findContractAddress, machineRegistryAbi } from "@heph/shared/contracts";
import { getAdminIdentity } from "../lib/admin-auth";
import { createTensorGridClient, TensorGridError } from "../services/tensorgrid/client";
import { createPgKeyStore } from "../services/tensorgrid/keys";
import { recordVendorReceipt } from "../services/tensorgrid/memory";
import { createReceiptVerifier } from "../services/tensorgrid/receipt";

const MAX_BODY_BYTES = 1_500_000;
const ZERO_ID = `0x${"0".repeat(64)}`;

export interface Transfer {
  machineId: string;
  units: bigint;
}

export interface TensorGridRouteDeps {
  store: Pick<
    ReturnType<typeof createPgKeyStore>,
    "save" | "get" | "remove" | "markRefused" | "markResumed"
  >;
  api: ReturnType<typeof createTensorGridClient>;
  verifier: ReturnType<typeof createReceiptVerifier>;
  readTransfer: (txHash: Hash) => Promise<Transfer>;
  isFrozen: (machineId: string) => Promise<boolean>;
  record: typeof recordVendorReceipt;
}

export function createChainReaders(): Pick<TensorGridRouteDeps, "readTransfer" | "isFrozen"> {
  const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
  const rpcUrl = process.env.RPC_URL;
  if (chainId !== TENSORGRID_CONFIG.chainId || !rpcUrl) {
    throw new TensorGridError("NOT_CONFIGURED", "Needs Robinhood Chain mainnet and RPC_URL.");
  }
  const registry = findContractAddress(chainId, "MachineRegistry") as Address;
  const usdg = findContractAddress(chainId, "USDG")!.toLowerCase();
  const treasury = TENSORGRID_CONFIG.treasury.toLowerCase();
  const client = createPublicClient({ chain: getActiveChain(chainId), transport: http(rpcUrl) });
  const read = (functionName: string, args: unknown[]) =>
    client.readContract({
      address: registry,
      abi: machineRegistryAbi,
      functionName,
      args,
    } as any) as Promise<any>;

  return {
    isFrozen: (machineId) => read("isFrozen", [machineId as `0x${string}`]),
    async readTransfer(txHash) {
      const receipt = await client.getTransactionReceipt({ hash: txHash });
      const sent = new Map<string, bigint>();
      if (receipt.status === "success") {
        for (const log of receipt.logs) {
          if (log.address.toLowerCase() !== usdg) continue;
          try {
            const { args, eventName } = decodeEventLog({ abi: erc20Abi, ...log });
            if (eventName !== "Transfer" || args.to.toLowerCase() !== treasury) continue;
            sent.set(args.from, (sent.get(args.from) ?? 0n) + args.value);
          } catch {
            // Another event of the token.
          }
        }
      }
      if (sent.size !== 1) {
        throw new TensorGridError("NOT_A_PAYMENT", "No single payment to the treasury in it.");
      }
      const [[account, units]] = [...sent];
      const machineId = (await read("machineIdOf", [account as Address])) as string;
      if (machineId === ZERO_ID) {
        throw new TensorGridError("NOT_A_MACHINE", "The payer is not a registered machine.");
      }
      return { machineId: machineId.toLowerCase(), units };
    },
  };
}

function defaultDeps(): TensorGridRouteDeps {
  const api = createTensorGridClient();
  const readers = createChainReaders();
  const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
  const chainClient = createPublicClient({
    chain: getActiveChain(chainId),
    transport: http(process.env.RPC_URL),
  });
  return {
    store: createPgKeyStore(),
    api,
    verifier: createReceiptVerifier({
      recompute: api.recomputeReceipt,
      getReceipt: api.getReceipt,
      chain: chainClient,
    }),
    record: recordVendorReceipt,
    ...readers,
  };
}

function withoutSecrets(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value ?? null).replace(/tg[sk]_[A-Za-z0-9_-]+/g, "[hidden]"));
}

export function createTensorGridRoute(makeDeps: () => TensorGridRouteDeps = defaultDeps) {
  const route = new Hono();
  let cached: TensorGridRouteDeps | null = null;
  const refuse = (c: Context, status: number, code: string, message: string) =>
    c.json({ error: { code, message } }, status as 400);

  function action(
    path: string,
    handle: (c: Context, body: any, deps: TensorGridRouteDeps) => Promise<Response>,
  ) {
    route.post(path, async (c) => {
      c.header("Cache-Control", "no-store");
      if (process.env.TENSORGRID_ENABLED !== "true") return c.notFound();
      if (!getAdminIdentity(c)) return refuse(c, 401, "UNAUTHORIZED", "Team only.");
      const raw = await c.req.text();
      if (raw.length > MAX_BODY_BYTES) {
        return refuse(c, 413, "BODY_TOO_LARGE", "Request body too large.");
      }
      let body: any;
      try {
        body = JSON.parse(raw);
      } catch {
        return refuse(c, 400, "INVALID_REQUEST", "Body must be JSON.");
      }
      try {
        cached ??= makeDeps();
        return await handle(c, body ?? {}, cached);
      } catch (error) {
        if (error instanceof TensorGridError) {
          return refuse(c, error.status ?? 400, error.code, error.message);
        }
        console.error(
          `[tensorgrid] ${path} failed:`,
          error instanceof Error ? error.name : "unknown",
        );
        return refuse(c, 502, "FAILED", "The request could not be completed.");
      }
    });
  }

  const text = (value: unknown, name: string): string => {
    if (typeof value !== "string" || !value.trim()) {
      throw new TensorGridError("INVALID_REQUEST", `${name} is required.`);
    }
    return value.trim();
  };
  const txHash = (value: unknown): Hash => {
    if (typeof value !== "string" || !isHash(value)) {
      throw new TensorGridError("BAD_HASH", "Not a transaction hash.");
    }
    return value;
  };
  async function stored(deps: TensorGridRouteDeps, machineId: string) {
    const key = await deps.store.get(machineId);
    if (!key) throw new TensorGridError("NO_KEY", "This machine has no stored key.", 404);
    return key;
  }
  const busy = new Set<string>();
  async function alone<T>(machineId: string, work: () => Promise<T>): Promise<T> {
    if (busy.has(machineId)) {
      throw new TensorGridError("BUSY", "Another request of this machine is being handled.", 409);
    }
    busy.add(machineId);
    try {
      return await work();
    } finally {
      busy.delete(machineId);
    }
  }

  /**
   * Creates the one stored API key for a machine, from a session token the team got with
   * `tensorgrid-signin.ts`. The daily cap is capped by the brief's own credit limit.
   */
  action("/create-key", async (c, body, deps) => {
    const machineId = text(body.machineId, "machineId").toLowerCase();
    const session = text(body.sessionToken, "sessionToken");
    return alone(machineId, async () => {
      if (await deps.store.get(machineId)) {
        throw new TensorGridError("KEY_EXISTS", "This machine already has a stored key.", 409);
      }
      if (await deps.isFrozen(machineId)) {
        throw new TensorGridError("MACHINE_FROZEN", "The machine is frozen.", 409);
      }
      const capUsdc = (Number(TENSORGRID_TRIAL.creditCap) / 1_000_000).toString();
      const created = await deps.api.createApiKey(
        session,
        `heph-${machineId.slice(0, 10)}`,
        capUsdc,
      );
      await deps.store.save(machineId, created.secret, created.id);
      return c.json({ data: { machineId, keyId: created.id, stored: true } });
    });
  });

  /**
   * Records a machine's own transfer to the treasury as credit (claimed, not just awaited).
   * TensorGrid refuses this call with an API key (`403 session_required`): only a signed-in
   * session may claim a deposit, confirmed live 10 Dec 2026. The claim is optional anyway — a
   * plain transfer is credited to the sending address on its own after 40 blocks — so this is a
   * convenience to speed that up, not something every deposit needs.
   */
  action("/deposit", async (c, body, deps) => {
    const hash = txHash(body.txHash);
    const session = text(body.sessionToken, "sessionToken");
    const transfer = await deps.readTransfer(hash);
    return alone(transfer.machineId, async () => {
      await stored(deps, transfer.machineId);
      if (await deps.isFrozen(transfer.machineId)) {
        throw new TensorGridError("MACHINE_FROZEN", "The machine is frozen.", 409);
      }
      const result = await deps.api.deposit(session, hash);
      return c.json({
        data: {
          machineId: transfer.machineId,
          units: transfer.units.toString(),
          result: withoutSecrets(result),
        },
      });
    });
  });

  /** Free: the price of a random draw. No stored key is used or needed. */
  action("/draw-quote", async (c, body, deps) => {
    const quote = await deps.api.randomQuote(body.params ?? {});
    return c.json({ data: withoutSecrets(quote) });
  });

  action("/draw", async (c, body, deps) => {
    const machineId = text(body.machineId, "machineId").toLowerCase();
    const key = await stored(deps, machineId);
    if (await deps.isFrozen(machineId)) {
      throw new TensorGridError("MACHINE_FROZEN", "The machine is frozen.", 409);
    }
    try {
      const result = await deps.api.randomDraw(key.apiKey, {
        backend: "simulator",
        ...(body.params ?? {}),
      });
      return c.json({ data: withoutSecrets(result) });
    } catch (error) {
      if (error instanceof TensorGridError && /stopped|frozen/i.test(error.code)) {
        await deps.store.markRefused(machineId, new Date());
      }
      throw error;
    }
  });

  action("/receipt", async (c, body, deps) => {
    const machineId = text(body.machineId, "machineId").toLowerCase();
    const jobId = text(body.jobId, "jobId");
    const key = await stored(deps, machineId);
    const check = await deps.verifier.verify(key.apiKey, jobId);
    await deps.record(machineId, check);
    return c.json({ data: check });
  });

  action("/status", async (c, body, deps) => {
    const machineId = text(body.machineId, "machineId").toLowerCase();
    const key = await stored(deps, machineId);
    const account = await deps.api.account(key.apiKey).catch((error: TensorGridError) => ({
      error: error.code,
    }));
    return c.json({
      data: {
        machineId,
        frozen: await deps.isFrozen(machineId),
        frozenDetectedAt: key.frozenDetectedAt,
        firstRefusedAt: key.refusedAt,
        account: withoutSecrets(account),
      },
    });
  });

  /** Kill switch for every key on the account, with the owner's session (brief scenario F). */
  action("/pause", async (c, body, deps) => {
    const machineId = text(body.machineId, "machineId").toLowerCase();
    const session = text(body.sessionToken, "sessionToken");
    await stored(deps, machineId);
    const result = await deps.api.pauseKeys(session, true);
    return c.json({ data: { machineId, result: withoutSecrets(result) } });
  });

  /** Only after the operator resumed from a signed-in session; refused while frozen. */
  action("/resume", async (c, body, deps) => {
    const machineId = text(body.machineId, "machineId").toLowerCase();
    const session = text(body.sessionToken, "sessionToken");
    await stored(deps, machineId);
    if (await deps.isFrozen(machineId)) {
      throw new TensorGridError("MACHINE_FROZEN", "Unfreeze the machine first.", 409);
    }
    const result = await deps.api.pauseKeys(session, false);
    await deps.store.markResumed(machineId);
    return c.json({ data: { machineId, resumed: true, result: withoutSecrets(result) } });
  });

  action("/withdraw", async (c, body, deps) => {
    const machineId = text(body.machineId, "machineId").toLowerCase();
    const session = text(body.sessionToken, "sessionToken");
    const amountUsdc = text(body.amountUsdc, "amountUsdc");
    await stored(deps, machineId);
    const result = await deps.api.withdraw(session, amountUsdc);
    return c.json({ data: { machineId, result: withoutSecrets(result) } });
  });

  return route;
}

export default createTensorGridRoute();
