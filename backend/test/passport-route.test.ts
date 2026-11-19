import { describe, expect, it } from "bun:test";
import { Hono } from "hono";
import { createPassportsRoute } from "../src/routes/passports";
import {
  createPassportService,
  parseReferenceConfig,
  type MachineSnapshot,
  type PassportStore,
} from "../src/services/passport";
import { createRateLimiter } from "../src/services/rate-limit";

const NOW = 1_800_000_000;
const ID = `0x${"ab".repeat(32)}`;

const snapshot: MachineSnapshot = {
  machineId: ID,
  account: "0x00000000000000000000000000000000000000a1",
  operator: "0x00000000000000000000000000000000000000b2",
  signer: "0x00000000000000000000000000000000000000c3",
  attestationHash: null,
  attestationValid: false,
  tier: 0,
  frozen: false,
  maxUsdgOutPerSwap: "10000000",
  dailyUsdgOutCap: "50000000",
  policyEnabled: true,
  registeredAt: String(NOW - 100),
  registeredTx: `0x${"11".repeat(32)}`,
  lastActiveAt: null,
  violations: 0,
  sessionKey: null,
  agentUri: null,
};

function app(over: Partial<PassportStore> = {}, limit = 1000) {
  const store: PassportStore = {
    getMachine: async (id) => (id === ID ? snapshot : null),
    getHistory: async () => [],
    getActivity: async () => [],
    ...over,
  };
  const service = createPassportService({
    store,
    live: null,
    config: parseReferenceConfig(
      JSON.stringify([{ machineId: ID, alias: "heph-ref-001", label: "Reference Device" }]),
    ),
    chainId: 4663,
    now: () => NOW,
  });
  const a = new Hono();
  a.route(
    "/v1/passports",
    createPassportsRoute({ service, limiter: createRateLimiter({ limit, windowMs: 60_000 }) }),
  );
  return a;
}

describe("GET /v1/passports", () => {
  it("lists curated passports with short cache", async () => {
    const res = await app().request("/v1/passports");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=10");
    const body = (await res.json()) as { data: unknown[]; meta: { curated: boolean } };
    expect(body.data.length).toBe(1);
    expect(body.meta.curated).toBe(true);
  });

  it("returns detail by alias and by bytes32", async () => {
    const byAlias = await app().request("/v1/passports/heph-ref-001");
    expect(byAlias.status).toBe(200);
    const byId = await app().request(`/v1/passports/${ID}`);
    expect(byId.status).toBe(200);
  });

  it("400 invalid id, 404 unknown, errors are not cached", async () => {
    const bad = await app().request("/v1/passports/..%2Fsecret");
    expect(bad.status).toBe(400);
    expect(bad.headers.get("cache-control")).toBe("no-store");
    const missing = await app().request(`/v1/passports/0x${"cd".repeat(32)}`);
    expect(missing.status).toBe(404);
    const body = (await missing.json()) as { error: { code: string } };
    expect(body.error.code).toBe("NOT_FOUND");
  });

  it("does not leak internal error details", async () => {
    const res = await app({
      getMachine: async () => {
        throw new Error("password authentication failed for user heph_secret");
      },
    }).request("/v1/passports/heph-ref-001");
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(text).not.toContain("password");
    expect(text).not.toContain("heph_secret");
  });

  it("response contains no private-key style fields", async () => {
    const text = await (await app().request("/v1/passports/heph-ref-001")).text();
    expect(text.toLowerCase()).not.toContain("privatekey");
    expect(text.toLowerCase()).not.toContain("mnemonic");
  });
});

describe("activity endpoint", () => {
  it("400 on malformed cursor, 200 otherwise", async () => {
    expect((await app().request("/v1/passports/heph-ref-001/activity?cursor=bad")).status).toBe(
      400,
    );
    expect(
      (await app().request("/v1/passports/heph-ref-001/activity?cursor=5|0xabc:1")).status,
    ).toBe(200);
    expect((await app().request("/v1/passports/heph-ref-001/activity")).status).toBe(200);
  });
});

describe("rate limiting", () => {
  it("returns 429 with Retry-After after the limit", async () => {
    const a = app({}, 2);
    expect((await a.request("/v1/passports/heph-ref-001")).status).toBe(200);
    expect((await a.request("/v1/passports/heph-ref-001")).status).toBe(200);
    const blocked = await a.request("/v1/passports/heph-ref-001");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("createRateLimiter", () => {
  it("resets after the window and isolates keys", () => {
    let t = 0;
    const l = createRateLimiter({ limit: 1, windowMs: 1000, now: () => t });
    expect(l.hit("a").ok).toBe(true);
    expect(l.hit("a").ok).toBe(false);
    expect(l.hit("b").ok).toBe(true);
    t = 1001;
    expect(l.hit("a").ok).toBe(true);
  });

  it("bounds memory", () => {
    const l = createRateLimiter({ limit: 5, windowMs: 60_000, maxKeys: 3 });
    for (let i = 0; i < 20; i++) l.hit(`k${i}`);
    expect(l.hit("fresh").ok).toBe(true);
  });
});
