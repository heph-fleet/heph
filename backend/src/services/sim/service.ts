/**
 * Rules of the public simulator. Every number shown comes from the chain or from a recorded
 * action; a failure is reported as a failure and a transaction hash is never made up.
 */
import type { Hash, Hex } from "viem";
import { SIM_LIMITS, type SimConfig } from "./config";
import type { SimChain, SimRefusal, SimSendResult } from "./chain";
import type { SimActionKind, SimStore } from "./store";

export type SimActionName = "charge" | "hijack" | "freeze" | "pay-frozen" | "exceed-cap";
export const SIM_ACTIONS: readonly SimActionName[] = [
  "charge",
  "hijack",
  "freeze",
  "pay-frozen",
  "exceed-cap",
];
/** Actions that send transactions and therefore count against the per-visitor limit. */
export const ONCHAIN_ACTIONS: readonly SimActionName[] = ["charge", "hijack", "freeze"];

export class SimError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: 409 | 429 | 503,
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "SimError";
  }
}

export interface SimEvent {
  type: "tx" | "blocked" | "sentinel" | "frozen" | "unfrozen" | "hijack_end" | "error";
  message: string;
  txHash?: string;
  unfreezeAt?: number | null;
  at: number;
}

/** The Sentinel watchdog, evaluated before every payment. */
export interface SimSentinel {
  evaluate(attempt: {
    amountUsdg: bigint;
    recipient: string;
    dailySpent: bigint;
  }): Promise<{ frozen: boolean; held: boolean; txHash?: string; reason?: string }>;
  isHeld(): boolean;
  release(): Promise<void>;
}

const MESSAGES = {
  chainBusy: "Chain busy, try again.",
  frozen: "Blocked. 0 USDG moved.",
  capReached: "Cap reached. The robot can't spend more today.",
  overLimit: "Blocked. This payment is over the robot's spending limit. 0 USDG moved.",
  budget: "Cap reached. The demo budget for today is used up.",
  noGasCredit: "Blocked. The demo has no gas credit left right now.",
  freezeFailed: "Sentinel stopped the payments, but its onchain freeze did not go through.",
  hijackStopped: "Hijack stopped by Sentinel.",
  brake: "Anyone can pull the brake. Only the operator can release it.",
  released: "The operator released the robot.",
  charged: "Payment sent from the robot's capped account.",
} as const;

function refusalError(reason: SimRefusal): SimError {
  if (reason === "FROZEN") return new SimError("FROZEN", MESSAGES.frozen, 409);
  if (reason === "NO_GAS_CREDIT") {
    return new SimError("BUDGET_REACHED", MESSAGES.noGasCredit, 409);
  }
  return new SimError("CHAIN_BUSY", MESSAGES.chainBusy, 503);
}

const MAX_QUEUE = 5;
const STATE_TTL_MS = 2_000;

export function createSimService(deps: {
  config: SimConfig;
  chain: SimChain;
  store: SimStore;
  sentinel: SimSentinel;
  now?: () => number;
}) {
  const { config, chain, store, sentinel } = deps;
  const now = deps.now ?? Date.now;
  const listeners = new Set<(event: SimEvent) => void>();
  let unfreezeAt: number | null = null;
  let releasedAt: number | null = null;
  let hijackRunning = false;
  let releasing = false;
  let cachedState: { at: number; value: Promise<unknown> } | null = null;
  let queueLength = 0;
  let queue: Promise<unknown> = Promise.resolve();

  function emit(event: Omit<SimEvent, "at">): void {
    // Something changed: the page asks for the state as soon as it hears this.
    cachedState = null;
    const full = { ...event, at: now() };
    for (const listener of listeners) listener(full);
  }

  /** One transaction at a time: the keys share nonces and the limits must not race. */
  function exclusive<T>(task: () => Promise<T>, priority = false): Promise<T> {
    if (!priority && queueLength >= MAX_QUEUE) {
      return Promise.reject(new SimError("CHAIN_BUSY", MESSAGES.chainBusy, 503, 10));
    }
    queueLength++;
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run.finally(() => queueLength--);
  }

  /** Sends one transaction and records it. */
  async function record(
    kind: SimActionKind,
    amountUsdg: bigint,
    send: () => Promise<SimSendResult>,
  ): Promise<SimSendResult> {
    const id = await store.reserve(kind, amountUsdg);
    let result: SimSendResult;
    try {
      result = await send();
    } catch (error) {
      // The chain layer reports a broadcast transaction with an unknown result as "pending",
      // so a thrown error means it failed before or during submission.
      await store.finish(id, { status: "failed" });
      console.error(`[sim] ${kind} failed:`, error instanceof Error ? error.message : error);
      throw new SimError("CHAIN_BUSY", MESSAGES.chainBusy, 503);
    }
    if (result.status === "refused") {
      console.warn(`[sim] ${kind} refused before sending: ${result.reason}`);
      await store.finish(id, { status: "failed" });
    } else {
      await store.finish(id, {
        status: result.status,
        txHash: result.txHash,
        gasWei: "gasWei" in result ? result.gasWei : 0n,
      });
    }
    return result;
  }

  async function assertGasBudget(): Promise<{ spentUsdg: bigint }> {
    const today = await store.today();
    if (today.gasWei >= config.dailyGasBudgetWei) {
      throw new SimError("BUDGET_REACHED", MESSAGES.budget, 409);
    }
    return today;
  }

  async function assertCooldown(kind: SimActionKind, cooldownMs: number): Promise<void> {
    const last = await store.lastAt(kind);
    const wait = last === null ? 0 : last + cooldownMs - now();
    if (wait > 0) {
      throw new SimError(
        "COOLDOWN",
        "Someone just did this. Please wait a moment.",
        429,
        Math.ceil(wait / 1000),
      );
    }
  }

  /**
   * Sentinel does not freeze during the short review cooldown after a release, so a hijack
   * started then would run to its end.
   */
  function assertSentinelRearmed(): void {
    const wait = releasedAt === null ? 0 : releasedAt + SIM_LIMITS.sentinelCooldownMs - now();
    if (wait > 0) {
      throw new SimError(
        "COOLDOWN",
        "The operator just released the robot. Sentinel is re-arming.",
        429,
        Math.ceil(wait / 1000),
      );
    }
  }

  async function assertNotFrozen(): Promise<void> {
    if (sentinel.isHeld() || (await chain.readState()).frozen) {
      throw new SimError("FROZEN", MESSAGES.frozen, 409);
    }
  }

  function scheduleRelease(): void {
    unfreezeAt ??= now() + config.unfreezeDelayMs;
  }

  /** One payment inside the queue: watchdog, limits, then the chain. */
  async function payOnce(): Promise<
    { kind: "paid"; txHash: Hash } | { kind: "sentinel"; message: string; txHash?: string }
  > {
    await assertNotFrozen();
    const { spentUsdg } = await assertGasBudget();
    if (spentUsdg + SIM_LIMITS.paymentUsdg > config.dailyCapUsdg) {
      throw new SimError("CAP_REACHED", MESSAGES.capReached, 409);
    }
    const verdict = await sentinel.evaluate({
      amountUsdg: SIM_LIMITS.paymentUsdg,
      recipient: chain.charger,
      dailySpent: spentUsdg,
    });
    if (verdict.frozen || verdict.held) {
      scheduleRelease();
      const sent = verdict.txHash as Hash | undefined;
      const result = sent
        ? await record("sentinel_freeze", 0n, () => chain.confirm(sent))
        : undefined;
      // A freeze is only claimed when its transaction was sent and did not fail.
      const frozen = result?.status === "confirmed" || result?.status === "pending";
      const message = frozen ? MESSAGES.hijackStopped : MESSAGES.freezeFailed;
      const txHash = frozen ? sent : undefined;
      if (!frozen) console.error("[sim] the Sentinel freeze transaction failed or was not sent");
      emit({ type: frozen ? "sentinel" : "error", message, txHash, unfreezeAt });
      return { kind: "sentinel", message, txHash };
    }
    const result = await record("payment", SIM_LIMITS.paymentUsdg, () =>
      chain.pay(SIM_LIMITS.paymentUsdg),
    );
    if (result.status === "refused") throw refusalError(result.reason);
    if (result.status === "failed") {
      throw new SimError("CHAIN_BUSY", MESSAGES.chainBusy, 503);
    }
    emit({ type: "tx", message: MESSAGES.charged, txHash: result.txHash });
    return { kind: "paid", txHash: result.txHash };
  }

  async function runHijack(): Promise<void> {
    try {
      for (let attempt = 0; attempt < SIM_LIMITS.hijackAttempts; attempt++) {
        const outcome = await exclusive(payOnce, true);
        if (outcome.kind === "sentinel") return;
      }
      emit({ type: "hijack_end", message: "The burst ended without a freeze." });
    } catch (error) {
      const message = error instanceof SimError ? error.message : MESSAGES.chainBusy;
      if (!(error instanceof SimError)) {
        console.error("[sim] hijack failed:", error instanceof Error ? error.message : error);
      }
      emit({ type: "error", message });
    } finally {
      hijackRunning = false;
      cachedState = null;
    }
  }

  return {
    subscribe(listener: (event: SimEvent) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    listenerCount: () => listeners.size,

    async perform(action: SimActionName) {
      if (action === "charge") {
        const outcome = await exclusive(payOnce);
        return outcome.kind === "paid"
          ? { message: MESSAGES.charged, txHash: outcome.txHash }
          : { message: outcome.message, txHash: outcome.txHash };
      }

      if (action === "hijack") {
        if (hijackRunning) {
          throw new SimError("COOLDOWN", "A hijack is already running.", 429, 30);
        }
        hijackRunning = true;
        try {
          await assertNotFrozen();
          assertSentinelRearmed();
          await assertGasBudget();
          await assertCooldown("hijack", SIM_LIMITS.hijackCooldownMs);
          // A marker without a transaction, so the global cooldown survives a restart.
          await store.finish(await store.reserve("hijack", 0n), { status: "confirmed" });
        } catch (error) {
          hijackRunning = false;
          throw error;
        }
        void runHijack();
        return { message: "Hijack started. Watch the robot.", started: true };
      }

      if (action === "freeze") {
        return exclusive(async () => {
          await assertNotFrozen();
          await assertGasBudget();
          await assertCooldown("freeze", SIM_LIMITS.freezeCooldownMs);
          const result = await record("freeze", 0n, () => chain.freeze());
          if (result.status === "refused" || result.status === "failed") {
            throw new SimError("CHAIN_BUSY", MESSAGES.chainBusy, 503);
          }
          scheduleRelease();
          emit({ type: "frozen", message: MESSAGES.brake, txHash: result.txHash, unfreezeAt });
          return { message: MESSAGES.brake, txHash: result.txHash, unfreezeAt };
        });
      }

      if (action === "pay-frozen") {
        const state = await chain.readState();
        if (!state.frozen && !sentinel.isHeld()) {
          throw new SimError("NOT_FROZEN", "The robot is not frozen. Pull the brake first.", 409);
        }
        // Simulated only: nothing is broadcast.
        const refusal = state.frozen ? await chain.refusalFor(SIM_LIMITS.paymentUsdg) : "FROZEN";
        if (refusal !== "FROZEN") throw new SimError("CHAIN_BUSY", MESSAGES.chainBusy, 503);
        emit({ type: "blocked", message: MESSAGES.frozen });
        return { message: MESSAGES.frozen, blocked: true };
      }

      // exceed-cap: a payment above both limits is refused before anything is signed.
      const { spentUsdg } = await store.today();
      const attempted = config.dailyCapUsdg - spentUsdg + SIM_LIMITS.perTxCapUsdg;
      const message =
        spentUsdg + SIM_LIMITS.paymentUsdg > config.dailyCapUsdg
          ? MESSAGES.capReached
          : MESSAGES.overLimit;
      emit({ type: "blocked", message });
      return { message, blocked: true, attemptedUsdg: attempted.toString() };
    },

    /** Cached briefly: many visitors poll it and every call reads the chain. */
    state() {
      if (!cachedState || now() - cachedState.at >= STATE_TTL_MS) {
        const value = readState();
        cachedState = { at: now(), value };
        value.catch(() => (cachedState = null));
      }
      return cachedState.value as ReturnType<typeof readState>;
    },

    /**
     * The operator bot. Releases the robot after the delay, whatever froze it. It keeps
     * working when the daily budget is used up, so the demo never stays stuck.
     */
    async releaseTick(): Promise<void> {
      if (releasing) return;
      releasing = true;
      try {
        await release();
      } finally {
        releasing = false;
      }
    },

    /**
     * Looks up transactions that were sent while their result could not be read, so the feed
     * and the gas budget end up with what really happened.
     */
    async reconcileTick(): Promise<void> {
      for (const { id, txHash } of await store.pending(10)) {
        const result = await chain.lookup(txHash as Hash);
        if (result?.status !== "confirmed" && result?.status !== "failed") continue;
        await store.finish(id, { status: result.status, txHash, gasWei: result.gasWei });
      }
    },

    /** Returns the charger's funds to the robot, at most once a day and never above the cap. */
    async recycleTick(): Promise<void> {
      const last = await store.lastAt("recycle");
      if (last !== null && now() - last < 86_400_000) return;
      await exclusive(async () => {
        const chainState = await chain.readState();
        const room = SIM_LIMITS.maxBalanceUsdg - chainState.balanceUsdg;
        const amount = chainState.chargerBalanceUsdg < room ? chainState.chargerBalanceUsdg : room;
        if (amount <= 0n) return;
        const result = await record("recycle", amount, () => chain.recycle(amount));
        if (result.status === "confirmed") {
          emit({
            type: "tx",
            message: "Demo funds returned from the SIM Charger to the robot.",
            txHash: result.txHash,
          });
        }
      }, true);
    },
  };

  /** What the watchdog is doing: watching, stopping payments, or in its short review pause. */
  function sentinelStatus(): "watching" | "holding" | "rearming" {
    if (sentinel.isHeld()) return "holding";
    const rearming = releasedAt !== null && now() - releasedAt < SIM_LIMITS.sentinelCooldownMs;
    return rearming ? "rearming" : "watching";
  }

  async function readState() {
    const [chainState, today, recent, account] = await Promise.all([
      chain.readState(),
      store.today(),
      store.recent(10),
      chain.account(),
    ]);
    const remaining =
      today.spentUsdg < config.dailyCapUsdg ? config.dailyCapUsdg - today.spentUsdg : 0n;
    return {
      machineId: config.machineId as Hex,
      account,
      charger: chain.charger,
      frozen: chainState.frozen || sentinel.isHeld(),
      /** False while only Sentinel's hold in the backend stops the payments. */
      frozenOnchain: chainState.frozen,
      sentinel: sentinelStatus(),
      unfreezeAt,
      balanceUsdg: chainState.balanceUsdg.toString(),
      spentTodayUsdg: today.spentUsdg.toString(),
      remainingTodayUsdg: remaining.toString(),
      dailyCapUsdg: config.dailyCapUsdg.toString(),
      perTxCapUsdg: SIM_LIMITS.perTxCapUsdg.toString(),
      paymentUsdg: SIM_LIMITS.paymentUsdg.toString(),
      capReached: remaining < SIM_LIMITS.paymentUsdg || today.gasWei >= config.dailyGasBudgetWei,
      hijackRunning,
      recent,
    };
  }

  async function release(): Promise<void> {
    const frozen = (await chain.readState()).frozen;
    if (!frozen && !sentinel.isHeld()) {
      unfreezeAt = null;
      return;
    }
    if (unfreezeAt === null) {
      scheduleRelease();
      emit({ type: "frozen", message: MESSAGES.brake, unfreezeAt });
      return;
    }
    if (now() < unfreezeAt) return;

    await exclusive(async () => {
      let txHash: string | undefined;
      if ((await chain.readState()).frozen) {
        const result = await record("unfreeze", 0n, () => chain.unfreeze());
        if (result.status !== "confirmed") return; // try again on the next tick
        txHash = result.txHash;
      }
      await sentinel.release();
      releasedAt = now();
      unfreezeAt = null;
      emit({ type: "unfrozen", message: MESSAGES.released, txHash, unfreezeAt: null });
    }, true);
  }
}

export type SimService = ReturnType<typeof createSimService>;
