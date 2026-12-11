import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import app from "../src/app";
import { pool } from "../src/db/connection";
import { createSimRoute } from "../src/routes/sim";
import type { SimChain, SimSendResult } from "../src/services/sim/chain";
import { classifyRefusal } from "../src/services/sim/chain";
import { loadSimConfig, SIM_LIMITS, type SimConfig } from "../src/services/sim/config";
import { setSimService } from "../src/services/sim/runtime";
import { createSimService, type SimEvent, type SimSentinel } from "../src/services/sim/service";
import { createCaptchaVerifier, createSimToken, readSimToken } from "../src/services/sim/session";
import type { SimActionRecord, SimStore } from "../src/services/sim/store";
import {
  clearSentinelHold,
  evaluatePaymentAttempt,
  setSentinelProfile,
  getMachineSentinelRules,
} from "../src/services/sentinel-detector";

const MACHINE = `0x${"5".repeat(64)}` as const;
const CHARGER = `0x${"6".repeat(40)}` as const;
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as `0x${string}`;

const config: SimConfig = {
  machineId: MACHINE,
  keys: {
    session: generatePrivateKey(),
    operator: generatePrivateKey(),
    relayer: generatePrivateKey(),
    charger: generatePrivateKey(),
    sentinel: generatePrivateKey(),
  },
  dailyGasBudgetWei: 1_000_000n,
  unfreezeDelayMs: 120_000,
  dailyCapUsdg: SIM_LIMITS.dailyCapUsdg,
};

function harness(overrides: Partial<SimConfig> = {}) {
  let clock = Date.UTC(2026, 11, 1, 12);
  let txCount = 0;
  const chainState = {
    frozen: false,
    balanceUsdg: 5_000_000n,
    chargerBalanceUsdg: 0n,
    gasCreditUsdg: 5_000_000n,
  };
  const sent: string[] = [];
  const settled = new Map<string, SimSendResult>();
  let failNext = false;
  const confirmed = (kind: string): SimSendResult => {
    if (failNext) {
      failNext = false;
      throw new Error("rpc down");
    }
    sent.push(kind);
    return { status: "confirmed", txHash: hash(++txCount), gasWei: 1_000n };
  };
  const chain: SimChain = {
    account: async () => `0x${"7".repeat(40)}`,
    operator: `0x${"8".repeat(40)}`,
    charger: CHARGER,
    readState: async () => ({ ...chainState }),
    pay: async () =>
      chainState.frozen ? { status: "refused", reason: "FROZEN" } : confirmed("pay"),
    refusalFor: async () => (chainState.frozen ? "FROZEN" : null),
    freeze: async () => {
      chainState.frozen = true;
      return confirmed("freeze");
    },
    unfreeze: async () => {
      chainState.frozen = false;
      return confirmed("unfreeze");
    },
    recycle: async (amount) => {
      chainState.balanceUsdg += amount;
      chainState.chargerBalanceUsdg -= amount;
      return confirmed("recycle");
    },
    confirm: async (txHash) => ({
      status: freezeFault.mode === "reverted" ? "failed" : "confirmed",
      txHash,
      gasWei: 500n,
    }),
    lookup: async (txHash) => settled.get(txHash) ?? null,
    fundingWarnings: async () => [],
    setupProblems: async () => [],
  };

  const rows: (SimActionRecord & { gas: bigint; at: number })[] = [];
  const store: SimStore = {
    async reserve(kind, amount) {
      rows.push({
        id: rows.length + 1,
        kind,
        status: "sending",
        amountUsdg: amount.toString(),
        txHash: null,
        createdAt: new Date(clock).toISOString(),
        gas: 0n,
        at: clock,
      });
      return rows.length;
    },
    async finish(id, result) {
      const row = rows[id - 1];
      row.status = result.status;
      row.txHash = result.txHash ?? null;
      row.gas = result.gasWei ?? 0n;
    },
    async today() {
      const day = Math.floor(clock / 86_400_000);
      const todays = rows.filter((r) => Math.floor(r.at / 86_400_000) === day);
      return {
        spentUsdg: todays
          .filter((r) => r.kind === "payment" && r.status !== "failed")
          .reduce((sum, r) => sum + BigInt(r.amountUsdg), 0n),
        gasWei: todays.reduce((sum, r) => sum + r.gas, 0n),
      };
    },
    async lastAt(kind) {
      const found = rows.filter((r) => r.kind === kind && r.status !== "failed");
      return found.length ? found[found.length - 1].at : null;
    },
    async pending(limit) {
      return rows
        .filter((r) => r.status === "pending" && r.txHash)
        .slice(0, limit)
        .map((r) => ({ id: r.id, txHash: r.txHash! }));
    },
    async recent(limit) {
      return rows
        .filter((r) => r.txHash)
        .slice(-limit)
        .reverse();
    },
  };

  // Set to make the next Sentinel freeze fail the way a real one can.
  const freezeFault: { mode?: "unsent" | "reverted" } = {};

  // The burst rule of the simulator profile: the 11th attempt within a minute is stopped.
  let held = false;
  const attempts: number[] = [];
  const sentinel: SimSentinel = {
    async evaluate() {
      attempts.push(clock);
      if (attempts.filter((t) => clock - t <= 60_000).length > 10) {
        held = true;
        if (freezeFault.mode === "unsent") return { frozen: true, held: false };
        chainState.frozen = freezeFault.mode !== "reverted";
        return { frozen: true, held: false, txHash: hash(9_999) };
      }
      return { frozen: false, held: false };
    },
    isHeld: () => held,
    release: async () => {
      held = false;
      attempts.length = 0;
    },
  };

  const service = createSimService({
    config: { ...config, ...overrides },
    chain,
    store,
    sentinel,
    now: () => clock,
  });
  const events: SimEvent[] = [];
  service.subscribe((event) => events.push(event));
  const settle = async () => {
    for (let i = 0; i < 200; i++) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  return {
    service,
    chainState,
    rows,
    sent,
    settled,
    events,
    settle,
    freezeFault,
    advance: (ms: number) => (clock += ms),
    failNext: () => (failNext = true),
  };
}

const payments = (sent: string[]) => sent.filter((s) => s === "pay").length;

describe("Simulator rules", () => {
  it("pays 0.01 USDG and reports the real transaction", async () => {
    const h = harness();
    const result = await h.service.perform("charge");
    expect(result.txHash).toBe(hash(1));
    expect((await h.service.state()).spentTodayUsdg).toBe("10000");
  });

  it("stops at the daily cap without sending anything", async () => {
    const h = harness();
    h.rows.push({
      id: 1,
      kind: "payment",
      status: "confirmed",
      amountUsdg: SIM_LIMITS.dailyCapUsdg.toString(),
      txHash: hash(1),
      createdAt: "",
      gas: 0n,
      at: Date.UTC(2026, 11, 1, 1),
    });
    await expect(h.service.perform("charge")).rejects.toMatchObject({ code: "CAP_REACHED" });
    expect(payments(h.sent)).toBe(0);
  });

  it("stops at the daily gas budget", async () => {
    const h = harness();
    await h.service.perform("charge");
    h.rows[0].gas = config.dailyGasBudgetWei;
    await expect(h.service.perform("charge")).rejects.toMatchObject({ code: "BUDGET_REACHED" });
  });

  it("never invents a transaction when the chain fails", async () => {
    const h = harness();
    h.failNext();
    await expect(h.service.perform("charge")).rejects.toMatchObject({
      code: "CHAIN_BUSY",
      message: "Chain busy, try again.",
    });
    expect(h.rows[0]).toMatchObject({ status: "failed", txHash: null });
    expect((await h.service.state()).spentTodayUsdg).toBe("0");
  });

  it("lets Sentinel stop a hijack, then refuses to pay", async () => {
    const h = harness();
    await h.service.perform("hijack");
    await h.settle();
    expect(payments(h.sent)).toBe(10);
    expect(h.events.find((e) => e.type === "sentinel")?.txHash).toBe(hash(9_999));
    await expect(h.service.perform("charge")).rejects.toMatchObject({ code: "FROZEN" });
    await expect(h.service.perform("pay-frozen")).resolves.toMatchObject({ blocked: true });
    expect(payments(h.sent)).toBe(10);
  });

  it("does not claim a freeze when Sentinel's transaction fails", async () => {
    for (const mode of ["unsent", "reverted"] as const) {
      const h = harness();
      h.freezeFault.mode = mode;
      await h.service.perform("hijack");
      await h.settle();
      expect(payments(h.sent)).toBe(10);
      expect(h.events.some((e) => e.type === "sentinel")).toBe(false);
      const failure = h.events.find((e) => e.type === "error");
      expect(failure?.message).toBe(
        "Sentinel stopped the payments, but its onchain freeze did not go through.",
      );
      expect(failure?.txHash).toBeUndefined();
      await expect(h.service.perform("charge")).rejects.toMatchObject({ code: "FROZEN" });
      expect(await h.service.state()).toMatchObject({ frozen: true, frozenOnchain: false });
    }
  });

  it("honours a lower test cap and shows it", async () => {
    const h = harness({ dailyCapUsdg: 20_000n });
    await h.service.perform("charge");
    await h.service.perform("charge");
    await expect(h.service.perform("charge")).rejects.toMatchObject({ code: "CAP_REACHED" });
    expect(await h.service.state()).toMatchObject({ dailyCapUsdg: "20000", capReached: true });
  });

  it("reports what Sentinel is doing", async () => {
    const h = harness();
    expect(await h.service.state()).toMatchObject({ sentinel: "watching" });
    await h.service.perform("hijack");
    await h.settle();
    expect(await h.service.state()).toMatchObject({ sentinel: "holding" });
    h.advance(config.unfreezeDelayMs);
    await h.service.releaseTick();
    expect(await h.service.state()).toMatchObject({ sentinel: "rearming" });
    h.advance(SIM_LIMITS.sentinelCooldownMs);
    expect(await h.service.state()).toMatchObject({ sentinel: "watching" });
  });

  it("shows a change right away, not the cached state from before it", async () => {
    const h = harness();
    expect(await h.service.state()).toMatchObject({ frozen: false });
    await h.service.perform("freeze");
    expect(await h.service.state()).toMatchObject({ frozen: true });
  });

  it("keeps five minutes between hijacks for everyone", async () => {
    const h = harness();
    await h.service.perform("hijack");
    await h.settle();
    h.advance(config.unfreezeDelayMs + 1);
    await h.service.releaseTick();
    await h.service.releaseTick();
    await expect(h.service.perform("hijack")).rejects.toMatchObject({ code: "COOLDOWN" });
    h.advance(SIM_LIMITS.hijackCooldownMs);
    await expect(h.service.perform("hijack")).resolves.toMatchObject({ started: true });
    await h.settle();
  });

  it("settles a transaction whose result could not be read at first", async () => {
    const h = harness();
    await h.service.perform("charge");
    h.rows[0].status = "pending";
    await h.service.reconcileTick();
    expect(h.rows[0].status).toBe("pending");
    h.settled.set(h.rows[0].txHash!, {
      status: "confirmed",
      txHash: h.rows[0].txHash as `0x${string}`,
      gasWei: 5n,
    });
    await h.service.reconcileTick();
    expect(h.rows[0]).toMatchObject({ status: "confirmed", gas: 5n });
  });

  it("waits for Sentinel to re-arm after a release before allowing a hijack", async () => {
    const h = harness();
    await h.service.perform("freeze");
    await h.service.releaseTick();
    h.advance(config.unfreezeDelayMs + 1);
    await h.service.releaseTick();
    await expect(h.service.perform("hijack")).rejects.toMatchObject({
      code: "COOLDOWN",
      message: "The operator just released the robot. Sentinel is re-arming.",
      retryAfterSec: SIM_LIMITS.sentinelCooldownMs / 1000,
    });
    expect(payments(h.sent)).toBe(0);
    h.advance(SIM_LIMITS.sentinelCooldownMs);
    await expect(h.service.perform("hijack")).resolves.toMatchObject({ started: true });
    await h.settle();
  });

  it("freezes on request, once per two minutes, and the operator releases it", async () => {
    const h = harness();
    const frozen = await h.service.perform("freeze");
    expect(frozen.txHash).toBeDefined();
    await h.service.releaseTick();
    expect(h.chainState.frozen).toBe(true);
    h.advance(config.unfreezeDelayMs + 1);
    await h.service.releaseTick();
    expect(h.chainState.frozen).toBe(false);
    expect(h.events.some((e) => e.type === "unfrozen" && e.txHash)).toBe(true);
    await h.service.perform("freeze");
    h.advance(1_000);
    h.chainState.frozen = false;
    await expect(h.service.perform("freeze")).rejects.toMatchObject({ code: "COOLDOWN" });
  });

  it("releases a freeze it did not cause, even with the budget used up", async () => {
    const h = harness();
    await h.service.perform("charge");
    h.rows[0].gas = config.dailyGasBudgetWei;
    h.chainState.frozen = true;
    await h.service.releaseTick();
    h.advance(config.unfreezeDelayMs + 1);
    await h.service.releaseTick();
    expect(h.chainState.frozen).toBe(false);
  });

  it("refuses a payment over the limits without a transaction", async () => {
    const h = harness();
    const result = await h.service.perform("exceed-cap");
    expect(result).toMatchObject({ blocked: true });
    expect(h.sent).toEqual([]);
    await expect(h.service.perform("pay-frozen")).rejects.toMatchObject({ code: "NOT_FROZEN" });
  });

  it("returns charger funds once a day, never above 10 USDG", async () => {
    const h = harness();
    h.chainState.balanceUsdg = 9_000_000n;
    h.chainState.chargerBalanceUsdg = 3_000_000n;
    await h.service.recycleTick();
    expect(h.chainState.balanceUsdg).toBe(SIM_LIMITS.maxBalanceUsdg);
    h.chainState.balanceUsdg = 1_000_000n;
    await h.service.recycleTick();
    expect(h.sent).toEqual(["recycle"]);
    h.advance(86_400_001);
    await h.service.recycleTick();
    expect(h.sent).toEqual(["recycle", "recycle"]);
  });
});

describe("Simulator API", () => {
  const originalProxy = process.env.TRUST_PROXY;
  beforeEach(() => {
    process.env.TRUST_PROXY = "true";
    setSimService(null);
  });
  afterAll(() => {
    process.env.TRUST_PROXY = originalProxy;
    setSimService(null);
  });

  const post = (
    route: ReturnType<typeof createSimRoute>,
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
  ) =>
    route.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  it("does not exist while disabled", async () => {
    for (const path of ["/v1/sim/state", "/v1/sim/events"]) {
      expect((await app.request(path)).status).toBe(404);
    }
  });

  it("requires a captcha and a session", async () => {
    setSimService(harness().service);
    const route = createSimRoute({ captcha: async (token) => token === "human" });
    expect((await post(route, "/session", {})).status).toBe(401);
    expect((await post(route, "/session", { captchaToken: "robot" })).status).toBe(401);
    expect((await post(route, "/action", { action: "charge" })).status).toBe(401);
    const forged = await post(
      route,
      "/action",
      { action: "charge" },
      {
        Authorization: "Bearer a.9999999999999.b",
      },
    );
    expect(forged.status).toBe(401);
    const session = await (await post(route, "/session", { captchaToken: "human" })).json();
    const ok = await post(
      route,
      "/action",
      { action: "charge" },
      {
        Authorization: `Bearer ${session.token}`,
      },
    );
    expect(ok.status).toBe(200);
    expect((await ok.json()).data.txHash).toStartWith("0x");
  });

  it("allows five on-chain actions per visitor in ten minutes", async () => {
    setSimService(harness().service);
    const route = createSimRoute({ captcha: async () => true });
    const { token } = createSimToken();
    const statuses: number[] = [];
    for (let i = 0; i < 20; i++) {
      const res = await post(
        route,
        "/action",
        { action: "charge" },
        {
          Authorization: `Bearer ${token}`,
          "x-forwarded-for": "203.0.113.7",
        },
      );
      statuses.push(res.status);
    }
    expect(statuses.filter((s) => s === 200).length).toBe(5);
    expect(statuses.slice(5).every((s) => s === 429)).toBe(true);
    // A new session from the same address does not reset the limit.
    const again = await post(
      route,
      "/action",
      { action: "charge" },
      {
        Authorization: `Bearer ${createSimToken().token}`,
        "x-forwarded-for": "203.0.113.7",
      },
    );
    expect(again.status).toBe(429);
  });

  it("stays closed without a captcha provider outside local environments", async () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    expect(createCaptchaVerifier({})).toBeNull();
    process.env.NODE_ENV = original;
  });

  it("expires session tokens", () => {
    const { token } = createSimToken(1_000);
    expect(readSimToken(token, 2_000)).toBeTruthy();
    expect(readSimToken(token, 1_000 + SIM_LIMITS.sessionTtlMs + 1)).toBeNull();
    expect(readSimToken(`${token}x`, 2_000)).toBeNull();
  });
});

describe("Simulator configuration", () => {
  const env = () => ({
    SIM_MACHINE_ID: MACHINE,
    SIM_SESSION_KEY: generatePrivateKey(),
    SIM_OPERATOR_KEY: generatePrivateKey(),
    SIM_RELAYER_KEY: generatePrivateKey(),
    SIM_CHARGER_KEY: generatePrivateKey(),
    SIM_SENTINEL_KEY: generatePrivateKey(),
  });

  it("accepts five separate keys", () => {
    expect(loadSimConfig(env()).dailyGasBudgetWei).toBe(500_000_000_000_000n);
  });

  it("accepts only a lower daily cap from the environment", () => {
    expect(loadSimConfig(env()).dailyCapUsdg).toBe(SIM_LIMITS.dailyCapUsdg);
    expect(loadSimConfig({ ...env(), SIM_DAILY_CAP_UNITS: "30000" }).dailyCapUsdg).toBe(30_000n);
    for (const bad of ["3000001", "9999", "abc"]) {
      expect(() => loadSimConfig({ ...env(), SIM_DAILY_CAP_UNITS: bad })).toThrow(
        "SIM_DAILY_CAP_UNITS",
      );
    }
  });

  it("refuses shared keys and never prints a key", () => {
    const shared = env();
    shared.SIM_CHARGER_KEY = shared.SIM_RELAYER_KEY;
    expect(() => loadSimConfig(shared)).toThrow("SIM_CHARGER_KEY must differ");
    const main = env();
    const mainEnv = { ...main, OPERATOR_PRIVATE_KEY: main.SIM_OPERATOR_KEY };
    try {
      loadSimConfig(mainEnv);
      throw new Error("accepted");
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain("OPERATOR_PRIVATE_KEY");
      expect(message).not.toContain(main.SIM_OPERATOR_KEY.slice(2, 20));
    }
    expect(privateKeyToAccount(main.SIM_OPERATOR_KEY).address).toStartWith("0x");
  });

  it("recognises a refusal for a frozen machine", () => {
    const error = (reason: string, inner = "0x") => ({
      walk: () => ({ data: { errorName: "FailedOpWithRevert", args: [0n, reason, inner] } }),
    });
    expect(classifyRefusal(error("AA33 reverted", "0x0cb0897a"))).toBe("FROZEN");
    expect(classifyRefusal(error("AA24 signature error"))).toBe("KEY_REJECTED");
    expect(() => classifyRefusal(new Error("timeout"))).toThrow("timeout");
  });
});

describe("Sentinel profile of the simulator", () => {
  const originalQuery = pool.query.bind(pool);
  const originalRpc = process.env.RPC_URL;
  beforeEach(() => {
    process.env.RPC_URL = "";
    (pool as unknown as { query: unknown }).query = async () => ({ rows: [], rowCount: 0 });
  });
  afterAll(() => {
    (pool as unknown as { query: unknown }).query = originalQuery;
    process.env.RPC_URL = originalRpc;
    setSentinelProfile(MACHINE, null);
  });

  it("keeps only the burst rule and its own short cooldown", async () => {
    setSentinelProfile(MACHINE, {
      cooldownMs: 0,
      privateKey: generatePrivateKey(),
      rules: [
        {
          ruleCode: "RATE_SPIKE",
          enabled: true,
          mode: "freeze",
          threshold: { maxRequests: 10, windowSec: 60 },
        },
      ],
    });
    const rules = await getMachineSentinelRules(CHARGER, MACHINE);
    expect(rules.map((r) => r.ruleCode)).toEqual(["RATE_SPIKE"]);
    await clearSentinelHold(MACHINE, CHARGER);
    const attempt = () =>
      evaluatePaymentAttempt({
        machineId: MACHINE,
        operator: CHARGER,
        amountUsdg: 10_000n,
        recipient: CHARGER,
      });
    // Not guarded yet: Sentinel stays out of it.
    expect((await attempt()).triggered).toBe(false);
  });
});
