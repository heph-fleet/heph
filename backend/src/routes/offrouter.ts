/**
 * Team-only operations of the OffRouter proof of concept. The API key never leaves the backend:
 * the team sends transaction hashes, a picture, or the owner's session token, and gets results.
 * The routes do not exist unless `OFFROUTER_ENABLED=true`.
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
  type Hex,
} from "viem";
import { defaultChain, getActiveChain } from "@heph/shared/chains";
import { OFFROUTER_CONFIG, OFFROUTER_TRIAL } from "@heph/shared/config/offrouter";
import { findContractAddress, machineRegistryAbi } from "@heph/shared/contracts";
import { getAdminIdentity } from "../lib/admin-auth";
import { createOffRouterClient, OffRouterError } from "../services/offrouter/client";
import { createPrivateInference } from "../services/offrouter/inference";
import { createPgKeyStore } from "../services/offrouter/keys";
import { recordVendorReceipt } from "../services/offrouter/memory";
import {
  inspectPaymentHeader,
  pickOffer,
  X402_KEY_USD,
  X402_MAX_KEY_UNITS,
} from "../services/offrouter/x402";

/** Brief limit: a key never holds more than 0.10 USDG during the proof of concept. */
export const MAX_KEY_UNITS = 100_000n;
const MAX_BODY_BYTES = 1_500_000;
const ZERO_ID = `0x${"0".repeat(64)}`;

export interface Transfer {
  machineId: string;
  units: bigint;
}

export interface OffRouterRouteDeps {
  store: Pick<
    ReturnType<typeof createPgKeyStore>,
    "save" | "get" | "addCredit" | "markRefused" | "markResumed" | "remove"
  >;
  api: ReturnType<typeof createOffRouterClient>;
  inference: ReturnType<typeof createPrivateInference>;
  /** The USDG a registered machine sent to the treasury in a successful transaction. */
  readTransfer: (txHash: Hash) => Promise<Transfer>;
  isFrozen: (machineId: string) => Promise<boolean>;
  record: typeof recordVendorReceipt;
  /** The wallet allowed to pay a key by x402 (substitute path). Defaults to the trial operator. */
  payer?: Address;
}

export function createChainReaders(): Pick<OffRouterRouteDeps, "readTransfer" | "isFrozen"> {
  const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
  const rpcUrl = process.env.RPC_URL;
  if (chainId !== OFFROUTER_CONFIG.chainId || !rpcUrl) {
    throw new OffRouterError("NOT_CONFIGURED", "Needs Robinhood Chain mainnet and RPC_URL.");
  }
  const registry = findContractAddress(chainId, "MachineRegistry") as Address;
  const usdg = findContractAddress(chainId, "USDG")!.toLowerCase();
  const treasury = OFFROUTER_CONFIG.treasury.toLowerCase();
  const client = createPublicClient({ chain: getActiveChain(chainId), transport: http(rpcUrl) });
  const read = (functionName: string, args: unknown[]) =>
    client.readContract({
      address: registry,
      abi: machineRegistryAbi,
      functionName,
      args,
    } as any) as Promise<any>;

  return {
    isFrozen: (machineId) => read("isFrozen", [machineId as Hex]),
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
        throw new OffRouterError("NOT_A_PAYMENT", "No single payment to the treasury in it.");
      }
      const [[account, units]] = [...sent];
      const machineId = (await read("machineIdOf", [account as Address])) as string;
      if (machineId === ZERO_ID) {
        throw new OffRouterError("NOT_A_MACHINE", "The payer is not a registered machine.");
      }
      return { machineId: machineId.toLowerCase(), units };
    },
  };
}

function defaultDeps(): OffRouterRouteDeps {
  return {
    store: createPgKeyStore(),
    api: createOffRouterClient(),
    inference: createPrivateInference(),
    record: recordVendorReceipt,
    ...createChainReaders(),
  };
}

/** Removes anything that looks like a key from a vendor answer before it is shown. */
function withoutKeys(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value ?? null).replace(/off_sk_[A-Za-z0-9_-]+/g, "[hidden]"));
}

/** The transaction hash in OffRouter's `PAYMENT-RESPONSE` header, when it has one. */
function settlementTx(header: string | null): string | null {
  if (!header) return null;
  try {
    const value = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
    return typeof value?.transaction === "string" && isHash(value.transaction)
      ? value.transaction
      : null;
  } catch {
    return null;
  }
}

export function createOffRouterRoute(makeDeps: () => OffRouterRouteDeps = defaultDeps) {
  const route = new Hono();
  let cached: OffRouterRouteDeps | null = null;
  const refuse = (c: Context, status: number, code: string, message: string) =>
    c.json({ error: { code, message } }, status as 400);

  function action(
    path: string,
    handle: (c: Context, body: any, deps: OffRouterRouteDeps) => Promise<Response>,
  ) {
    route.post(path, async (c) => {
      c.header("Cache-Control", "no-store");
      if (process.env.OFFROUTER_ENABLED !== "true") return c.notFound();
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
        if (error instanceof OffRouterError) {
          return refuse(c, error.status ?? 400, error.code, error.message);
        }
        // Never the error object: it can carry a request with a key in it.
        console.error(
          `[offrouter] ${path} failed:`,
          error instanceof Error ? error.name : "unknown",
        );
        return refuse(c, 502, "FAILED", "The request could not be completed.");
      }
    });
  }

  const txHash = (value: unknown): Hash => {
    if (typeof value !== "string" || !isHash(value)) {
      throw new OffRouterError("BAD_HASH", "Not a transaction hash.");
    }
    return value;
  };
  const text = (value: unknown, name: string): string => {
    if (typeof value !== "string" || !value.trim()) {
      throw new OffRouterError("INVALID_REQUEST", `${name} is required.`);
    }
    return value.trim();
  };
  async function stored(deps: OffRouterRouteDeps, machineId: string) {
    const key = await deps.store.get(machineId);
    if (!key) throw new OffRouterError("NO_KEY", "This machine has no stored key.", 404);
    return key;
  }
  /** One claim or top-up per machine at a time, so neither a key nor the limit is overrun. */
  const busy = new Set<string>();
  async function alone<T>(machineId: string, work: () => Promise<T>): Promise<T> {
    if (busy.has(machineId)) {
      throw new OffRouterError("BUSY", "Another payment of this machine is being handled.", 409);
    }
    busy.add(machineId);
    try {
      return await work();
    } finally {
      busy.delete(machineId);
    }
  }
  /** A claimed key is shown once, so a database hiccup must not lose it. */
  async function keep(save: () => Promise<void>) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await save();
      } catch (error) {
        if (attempt === 3) {
          console.error("[ALERT:HIGH] [offrouter] a claimed key could not be stored");
          throw error;
        }
        await new Promise((done) => setTimeout(done, 500 * attempt));
      }
    }
  }
  async function payment(deps: OffRouterRouteDeps, hash: Hash) {
    const transfer = await deps.readTransfer(hash);
    if (await deps.isFrozen(transfer.machineId)) {
      throw new OffRouterError("MACHINE_FROZEN", "The machine is frozen.", 409);
    }
    return transfer;
  }
  const tooMuch = () =>
    new OffRouterError("KEY_LIMIT", "A key may hold at most 0.10 USDG in this trial.", 409);

  action("/claim", async (c, body, deps) => {
    const hash = txHash(body.txHash);
    const session = text(body.sessionToken, "sessionToken");
    const { machineId, units } = await payment(deps, hash);
    return alone(machineId, async () => {
      // The database must answer before the claim: a new key is shown only once.
      const existing = await deps.store.get(machineId);
      if (existing && existing.claimTx !== hash.toLowerCase()) {
        throw new OffRouterError("KEY_EXISTS", "Top up the existing key instead.", 409);
      }
      if (units > MAX_KEY_UNITS) throw tooMuch();
      const apiKey = await deps.api.claimNewKey(session, hash);
      if (existing) {
        // Claiming one transfer twice must be refused by OffRouter. The stored key stays.
        console.error(`[ALERT:HIGH] [offrouter] a transfer was claimed twice: ${hash}`);
        throw new OffRouterError("CLAIMED_TWICE", "OffRouter credited one transfer twice.", 502);
      }
      await keep(() => deps.store.save(machineId, apiKey, hash, units));
      return c.json({ data: { machineId, creditedUnits: units.toString(), stored: true } });
    });
  });

  /**
   * Substitute path: a plain wallet bought the key with an x402 payment signed by hand. The header
   * is checked before it is sent (right wallet, token, recipient, amount, window, signature), and
   * the key is stored the moment OffRouter returns it.
   */
  action("/buy", async (c, body, deps) => {
    const machineId = text(body.machineId, "machineId").toLowerCase();
    const header = text(body.paymentSignature, "paymentSignature");
    const paid = await inspectPaymentHeader(header, {
      payer: deps.payer ?? (OFFROUTER_TRIAL.operator as Address),
      nowSeconds: Math.floor(Date.now() / 1000),
    });
    return alone(machineId, async () => {
      if (await deps.store.get(machineId)) {
        throw new OffRouterError("KEY_EXISTS", "This machine already has a key.", 409);
      }
      if (await deps.isFrozen(machineId)) {
        throw new OffRouterError("MACHINE_FROZEN", "The machine is frozen.", 409);
      }
      let bought: Awaited<ReturnType<typeof deps.api.buyKey>>;
      try {
        bought = await deps.api.buyKey(X402_KEY_USD, header);
      } catch (error) {
        if (error instanceof OffRouterError && error.code === "NO_KEY_IN_ANSWER") {
          console.error(
            `[ALERT:HIGH] [offrouter] a payment was accepted but no key came back: ${paid.nonce}`,
          );
        }
        throw error;
      }
      await keep(() => deps.store.save(machineId, bought.apiKey, paid.nonce, paid.units));
      return c.json({
        data: {
          machineId,
          creditedUnits: paid.units.toString(),
          stored: true,
          payer: paid.payer,
          settlementTx: settlementTx(bought.settlement),
        },
      });
    });
  });

  /** Whole USD amounts only: the units follow from it, and the key may not outgrow its cap. */
  const topUpUsd = (value: unknown): number => {
    const usd = typeof value === "number" ? value : Number.NaN;
    if (!Number.isInteger(usd) || usd < 1 || usd > 2) {
      throw new OffRouterError("INVALID_REQUEST", "amountUsd must be 1 or 2.");
    }
    return usd;
  };

  /** Substitute path: the price of a top-up, read with the stored key. Pays nothing. */
  action("/topup-quote", async (c, body, deps) => {
    const machineId = text(body.machineId, "machineId").toLowerCase();
    const usd = topUpUsd(body.amountUsd);
    const key = await stored(deps, machineId);
    // A frozen machine's key is not used, even to read a price.
    if (await deps.isFrozen(machineId)) {
      throw new OffRouterError("MACHINE_FROZEN", "The machine is frozen.", 409);
    }
    if (key.creditedUnits + BigInt(usd) * 1_000_000n > X402_MAX_KEY_UNITS) {
      throw new OffRouterError("KEY_LIMIT", "That would take the key over its limit.", 409);
    }
    const quote = await deps.api.topUpOffer(key.apiKey, usd);
    pickOffer(quote, BigInt(usd) * 1_000_000n);
    return c.json({ data: { machineId, quote: withoutKeys(quote) } });
  });

  /** Substitute path: pays a top-up of the stored key with an x402 payment signed by hand. */
  action("/topup-x402", async (c, body, deps) => {
    const machineId = text(body.machineId, "machineId").toLowerCase();
    const usd = topUpUsd(body.amountUsd);
    const header = text(body.paymentSignature, "paymentSignature");
    const units = BigInt(usd) * 1_000_000n;
    const paid = await inspectPaymentHeader(header, {
      payer: deps.payer ?? (OFFROUTER_TRIAL.operator as Address),
      nowSeconds: Math.floor(Date.now() / 1000),
      units,
    });
    return alone(machineId, async () => {
      const key = await stored(deps, machineId);
      if (key.creditedUnits + units > X402_MAX_KEY_UNITS) {
        throw new OffRouterError("KEY_LIMIT", "That would take the key over its limit.", 409);
      }
      if (await deps.isFrozen(machineId)) {
        throw new OffRouterError("MACHINE_FROZEN", "The machine is frozen.", 409);
      }
      const result = await deps.api.payTopUp(key.apiKey, usd, header);
      await deps.store.addCredit(machineId, paid.units);
      return c.json({
        data: {
          machineId,
          creditedUnits: (key.creditedUnits + paid.units).toString(),
          settlementTx: settlementTx(result.settlement),
          result: withoutKeys(result.result),
        },
      });
    });
  });

  action("/topup", async (c, body, deps) => {
    const hash = txHash(body.txHash);
    const { machineId, units } = await payment(deps, hash);
    return alone(machineId, async () => {
      const key = await stored(deps, machineId);
      if (key.creditedUnits + units > MAX_KEY_UNITS) throw tooMuch();
      const result = await deps.api.topUp(key.apiKey, hash);
      await deps.store.addCredit(machineId, units);
      return c.json({ data: { machineId, result: withoutKeys(result) } });
    });
  });

  action("/ask", async (c, body, deps) => {
    const machineId = text(body.machineId, "machineId").toLowerCase();
    // `mode: "text"` is the substitute without a picture and without end-to-end encryption.
    const plain = body.mode === "text";
    const image = plain ? null : Buffer.from(text(body.imageBase64, "imageBase64"), "base64");
    const key = await stored(deps, machineId);
    // A frozen machine may only reach OffRouter once its key is paused there.
    if (await deps.isFrozen(machineId)) {
      if (!key.pausedAt) {
        throw new OffRouterError(
          "FROZEN_NOT_PAUSED",
          "Frozen, and the key is not paused yet.",
          409,
        );
      }
      // Pause again, in case the key was resumed outside HEPH while the machine is frozen.
      await deps.api.pause(key.apiKey).catch((error) => {
        if (!(error instanceof OffRouterError && error.code === "key_paused")) throw error;
      });
    }
    try {
      const question = text(body.question, "question");
      const result = image
        ? await deps.inference.ask({
            apiKey: key.apiKey,
            image,
            question,
            model: typeof body.model === "string" ? body.model : undefined,
          })
        : await deps.inference.askText({ apiKey: key.apiKey, question });
      await deps.record(
        machineId,
        result.receipt,
        result.responseMatches,
        result.requestMatches,
        result.requestHash,
        result.responseHash,
      );
      return c.json({ data: result });
    } catch (error) {
      if (error instanceof OffRouterError && error.code === "key_paused") {
        await deps.store.markRefused(machineId, new Date());
      }
      throw error;
    }
  });

  action("/status", async (c, body, deps) => {
    const machineId = text(body.machineId, "machineId").toLowerCase();
    const key = await stored(deps, machineId);
    const vendor = await deps.api.keyStatus(key.apiKey).catch((error: OffRouterError) => ({
      error: error.code,
    }));
    return c.json({
      data: {
        machineId,
        frozen: await deps.isFrozen(machineId),
        creditedUnits: key.creditedUnits.toString(),
        frozenDetectedAt: key.frozenDetectedAt,
        pausedAt: key.pausedAt,
        firstRefusedAt: key.refusedAt,
        vendor: withoutKeys(vendor),
      },
    });
  });

  action("/resume", async (c, body, deps) => {
    const machineId = text(body.machineId, "machineId").toLowerCase();
    const session = text(body.sessionToken, "sessionToken");
    const keyId = text(body.keyId, "keyId");
    await stored(deps, machineId);
    if (await deps.isFrozen(machineId)) {
      throw new OffRouterError("MACHINE_FROZEN", "Unfreeze the machine first.", 409);
    }
    await deps.api.resume(session, keyId);
    await deps.store.markResumed(machineId);
    return c.json({ data: { machineId, resumed: true } });
  });

  action("/close", async (c, body, deps) => {
    const machineId = text(body.machineId, "machineId").toLowerCase();
    const key = await stored(deps, machineId);
    const result = await deps.api.close(key.apiKey);
    // Only after OffRouter confirmed: a key that is still open must stay under the guard.
    await deps.store.remove(machineId);
    return c.json({ data: { machineId, closed: true, result: withoutKeys(result) } });
  });

  return route;
}

export default createOffRouterRoute();
