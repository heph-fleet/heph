/**
 * Starts the simulator: configuration, on-chain setup check, its Sentinel profile, and the
 * background ticks. It stays closed unless `SIM_ENABLED=true` and the setup is complete.
 */
import { getAddress } from "viem";
import { defaultChain } from "@heph/shared/chains";
import {
  clearSentinelHold,
  evaluatePaymentAttempt,
  isSentinelHeld,
  setSentinelProfile,
  DEFAULT_SENTINEL_RULES,
  type SentinelRuleCode,
} from "../sentinel-detector";
import { createViemSimChain } from "./chain";
import { isSimEnabled, loadSimConfig, SIM_LIMITS, type SimConfig } from "./config";
import { createSimService, type SimSentinel, type SimService } from "./service";
import { createPgSimStore } from "./store";

const RELEASE_TICK_MS = 5_000;
const RECYCLE_TICK_MS = 15 * 60_000;
const SETUP_RETRY_MS = 60_000;

let service: SimService | null = null;

/** Null while the simulator is disabled or not ready. */
export function getSimService(): SimService | null {
  return service;
}

/** Replaces the running service. For tests. */
export function setSimService(next: SimService | null): void {
  service = next;
}

/** Only the burst rule freezes the simulator (owner decision, docs/plans/19). */
function registerProfile(config: SimConfig): void {
  const codes = Object.keys(DEFAULT_SENTINEL_RULES) as SentinelRuleCode[];
  setSentinelProfile(config.machineId, {
    cooldownMs: SIM_LIMITS.sentinelCooldownMs,
    privateKey: config.keys.sentinel,
    rules: codes.map((ruleCode) => ({
      ruleCode,
      enabled: ruleCode === "RATE_SPIKE",
      mode: ruleCode === "RATE_SPIKE" ? "freeze" : "disabled",
      threshold: DEFAULT_SENTINEL_RULES[ruleCode].threshold,
    })),
  });
}

export function createSimSentinel(
  config: SimConfig,
  operator: string,
  account: () => Promise<string>,
): SimSentinel {
  return {
    async evaluate(attempt) {
      const result = await evaluatePaymentAttempt({
        machineId: config.machineId,
        machineAccount: await account(),
        operator,
        amountUsdg: attempt.amountUsdg,
        recipient: getAddress(attempt.recipient),
        dailyCap: config.dailyCapUsdg,
        dailySpent: attempt.dailySpent,
      });
      return {
        frozen: result.action === "freeze",
        held: result.action === "hold",
        txHash: result.txHash,
        reason: result.ruleCode,
      };
    },
    isHeld: () => isSentinelHeld(config.machineId).held,
    release: () => clearSentinelHold(config.machineId, operator),
  };
}

export async function startSimRuntime(): Promise<(() => void) | null> {
  if (!isSimEnabled()) return null;
  let config: SimConfig;
  try {
    config = loadSimConfig();
  } catch (error) {
    console.error("[sim] disabled:", error instanceof Error ? error.message : error);
    return null;
  }
  const rpcUrl = process.env.RPC_URL;
  if (!rpcUrl || !process.env.DATABASE_URL) {
    console.error("[sim] disabled: RPC_URL and DATABASE_URL are required");
    return null;
  }
  const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
  const chain = createViemSimChain(config, rpcUrl, chainId);
  // Test switch for the outage scenario: only the simulator loses its RPC, after the setup check.
  const outage = process.env.SIM_RPC_OUTAGE === "true";
  const serviceChain = outage ? createViemSimChain(config, "http://127.0.0.1:9", chainId) : chain;
  const timers: ReturnType<typeof setInterval>[] = [];
  let retry: ReturnType<typeof setTimeout> | null = null;

  const log = (what: string) => (error: unknown) =>
    console.error(`[sim] ${what}:`, error instanceof Error ? error.message : error);

  async function start(): Promise<void> {
    try {
      const problems = await chain.setupProblems();
      if (problems.length) throw new Error(problems.join("; "));
    } catch (error) {
      log("not ready, retrying")(error);
      retry = setTimeout(() => void start(), SETUP_RETRY_MS);
      return;
    }
    registerProfile(config);
    const next = createSimService({
      config,
      chain: serviceChain,
      store: createPgSimStore(),
      sentinel: createSimSentinel(config, chain.operator, chain.account),
    });
    if (outage) console.warn("[sim] SIM_RPC_OUTAGE is on: every chain request will fail");
    if (config.dailyCapUsdg < SIM_LIMITS.dailyCapUsdg) {
      console.warn(`[sim] daily cap lowered to ${config.dailyCapUsdg} base units`);
    }
    const funds = () =>
      void chain
        .fundingWarnings()
        .then((list) => list.forEach((w) => console.warn(`[sim] low funds: ${w}`)))
        .catch(log("funding check failed"));
    funds();
    service = next;
    const release = () => void next.releaseTick().catch(log("release failed"));
    const recycle = () => void next.recycleTick().catch(log("recycle failed"));
    const reconcile = () => void next.reconcileTick().catch(log("reconcile failed"));
    timers.push(
      setInterval(release, RELEASE_TICK_MS),
      setInterval(reconcile, RELEASE_TICK_MS),
      setInterval(recycle, RECYCLE_TICK_MS),
      setInterval(funds, RECYCLE_TICK_MS),
    );
    recycle();
    console.log(`[sim] ready: machine ${config.machineId}`);
  }

  await start();
  return () => {
    if (retry) clearTimeout(retry);
    timers.forEach(clearInterval);
    setSentinelProfile(config.machineId, null);
    service = null;
  };
}
