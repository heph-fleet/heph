/**
 * Pauses a machine's OffRouter key as soon as the machine is frozen onchain. It only ever
 * pauses: resuming needs the account owner's session, after the unfreeze.
 */
import { createPublicClient, http, type Address, type Hex } from "viem";
import { defaultChain, getActiveChain } from "@heph/shared/chains";
import { findContractAddress, machineRegistryAbi } from "@heph/shared/contracts";
import { createOffRouterClient, OffRouterError } from "./client";
import { createPgKeyStore, type KeyStore } from "./keys";

/** The brief requires a pause within 10 seconds of the freeze. */
export const GUARD_INTERVAL_MS = 2_000;

export interface GuardDeps {
  store: KeyStore;
  isFrozen: (machineId: string) => Promise<boolean>;
  pause: (apiKey: string) => Promise<unknown>;
  now?: () => Date;
  log?: (message: string) => void;
}

export function createFreezeGuard(deps: GuardDeps) {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((message: string) => console.log(message));
  /** First moment each freeze was seen, so retries keep the original time. */
  const seen = new Map<string, Date>();
  let running = false;

  async function guardOne(machineId: string, apiKey: string) {
    const frozen = await deps.isFrozen(machineId);
    if (!frozen) return void seen.delete(machineId);
    const detectedAt = seen.get(machineId) ?? now();
    seen.set(machineId, detectedAt);
    try {
      await deps.pause(apiKey);
    } catch (error) {
      // Already paused is the wanted state.
      if (!(error instanceof OffRouterError && error.code === "key_paused")) throw error;
    }
    const pausedAt = now();
    await deps.store.markPaused(machineId, detectedAt, pausedAt);
    seen.delete(machineId);
    log(
      `[offrouter] machine ${machineId} frozen: key paused (seen ${detectedAt.toISOString()}, paused ${pausedAt.toISOString()})`,
    );
  }

  return {
    /** One pass over the keys that are still running. A failure is retried next pass. */
    async tick(): Promise<void> {
      if (running) return;
      running = true;
      try {
        const keys = (await deps.store.list()).filter((key) => !key.pausedAt);
        await Promise.all(
          keys.map((key) =>
            guardOne(key.machineId, key.apiKey).catch((error) =>
              log(
                `[ALERT:HIGH] [offrouter] could not guard ${key.machineId}: ${
                  error instanceof Error ? error.message : "unknown error"
                }`,
              ),
            ),
          ),
        );
      } finally {
        running = false;
      }
    },
  };
}

/** Starts the guard when `OFFROUTER_ENABLED=true`; returns how to stop it. */
export function startOffRouterGuard(): (() => void) | null {
  if (process.env.OFFROUTER_ENABLED !== "true") return null;
  try {
    const rpcUrl = process.env.RPC_URL;
    if (!rpcUrl || !process.env.DATABASE_URL) {
      throw new Error("RPC_URL and DATABASE_URL are required");
    }
    const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
    const registry = findContractAddress(chainId, "MachineRegistry") as Address;
    const client = createPublicClient({
      chain: getActiveChain(chainId),
      transport: http(rpcUrl, { timeout: 4_000, retryCount: 0 }),
    });
    const api = createOffRouterClient();
    const guard = createFreezeGuard({
      store: createPgKeyStore(),
      isFrozen: (machineId) =>
        client.readContract({
          address: registry,
          abi: machineRegistryAbi,
          functionName: "isFrozen",
          args: [machineId as Hex],
        }) as Promise<boolean>,
      pause: (apiKey) => api.pause(apiKey),
    });
    const timer = setInterval(() => {
      void guard.tick().catch((error) => console.error("[offrouter] guard failed:", error.message));
    }, GUARD_INTERVAL_MS);
    console.log("[offrouter] freeze guard running");
    return () => clearInterval(timer);
  } catch (error) {
    console.error(
      "[offrouter] guard disabled:",
      error instanceof Error ? error.message : "unknown error",
    );
    return null;
  }
}
