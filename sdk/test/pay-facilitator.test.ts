import { afterEach, describe, expect, it } from "bun:test";
import type { Address } from "viem";
import { Forge } from "../src/index.js";

const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const OPERATOR: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const MERCHANT: Address = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";
const FACILITATOR = "http://facilitator.test";
const TX = `0x${"ab".repeat(32)}`;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function stubFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : {} });
    return handler(url, init ?? {});
  }) as typeof fetch;
  return calls;
}

async function machine() {
  const forge = await Forge.connect({
    chain: "robinhoodTestnet",
    registryAddress: "0x1111111111111111111111111111111111111111",
    routerAddress: "0x2222222222222222222222222222222222222222",
    hookAddress: "0x3333333333333333333333333333333333333333",
    usdgAddress: "0x4444444444444444444444444444444444444444",
    keyStore: { type: "file-dev-only", privateKey: KEY },
  });
  return forge.machines.create({ name: "pay-bot", operator: OPERATOR });
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("MachineClient.pay — must not claim 'settled' without Facilitator confirmation", () => {
  it("without facilitatorUrl and without dryRun: failed, not settled", async () => {
    const calls = stubFetch(() => json(200, {}));
    const m = await machine();
    const res = await m.pay({ url: "https://x/charge", maxAmount: 250_000n });
    expect(res.status).toBe("failed");
    expect(res.accessToken).toBeUndefined();
    expect(res.txHash).toBeUndefined();
    expect(res.error).toMatch(/facilitatorUrl/);
    expect(calls.length).toBe(0);
  });

  it("dryRun: simulated, signs without contacting the network", async () => {
    const calls = stubFetch(() => json(200, {}));
    const m = await machine();
    const res = await m.pay({ url: "https://x/charge", maxAmount: 250_000n, dryRun: true });
    expect(res.status).toBe("simulated");
    expect(res.signature?.startsWith("0x")).toBe(true);
    expect(res.accessToken).toBeUndefined();
    expect(calls.length).toBe(0);
  });

  it("settled only when the Facilitator returns 200 with status settled, txHash, and accessToken", async () => {
    const calls = stubFetch(() =>
      json(200, { status: "settled", txHash: TX, accessToken: "tok_1" }),
    );
    const m = await machine();
    const res = await m.pay({
      url: "https://x/charge",
      maxAmount: 250_000n,
      facilitatorUrl: FACILITATOR,
      merchantAddress: MERCHANT,
    });
    expect(res.status).toBe("settled");
    expect(res.txHash).toBe(TX);
    expect(res.accessToken).toBe("tok_1");
    expect(calls[0].url).toBe(`${FACILITATOR}/v1/settle`);
    expect(calls[0].body.merchantAddress).toBe(MERCHANT);
    expect(calls[0].body.rail).toBe("erc4337-paymaster");
    expect(calls[0].body.machineAccount).toBe(m.account);
  });

  for (const [name, status, body] of [
    ["HTTP 503", 503, { status: "failed", code: "SETTLEMENT_UNAVAILABLE", error: "no bundler" }],
    ["HTTP 502", 502, { status: "failed", code: "BUNDLER_REJECTED" }],
    ["HTTP 501", 501, { status: "failed", code: "RAIL_NOT_SUPPORTED" }],
    ["HTTP 400", 400, { status: "failed", code: "MERCHANT_REQUIRED" }],
  ] as const) {
    it(`${name}: failed with a code from the Facilitator`, async () => {
      stubFetch(() => json(status, body));
      const m = await machine();
      const res = await m.pay({
        url: "https://x/charge",
        maxAmount: 250_000n,
        facilitatorUrl: FACILITATOR,
      });
      expect(res.status).toBe("failed");
      expect(res.accessToken).toBeUndefined();
      expect(res.error).toContain(`HTTP ${status}`);
      expect(res.error).toContain(body.code);
    });
  }

  it("200 without accessToken/txHash: failed (invalid response)", async () => {
    stubFetch(() => json(200, { status: "settled" }));
    const m = await machine();
    const res = await m.pay({ url: "https://x/c", maxAmount: 1n, facilitatorUrl: FACILITATOR });
    expect(res.status).toBe("failed");
    expect(res.error).toMatch(/Invalid Facilitator response/);
  });

  it("200 with a status other than settled: failed", async () => {
    stubFetch(() => json(200, { status: "failed", txHash: TX, accessToken: "tok" }));
    const m = await machine();
    const res = await m.pay({ url: "https://x/c", maxAmount: 1n, facilitatorUrl: FACILITATOR });
    expect(res.status).toBe("failed");
  });

  it("mock response is rejected unless allowMock", async () => {
    stubFetch(() => json(200, { status: "settled", txHash: TX, accessToken: "tok", mock: true }));
    const m = await machine();

    const rejected = await m.pay({
      url: "https://x/c",
      maxAmount: 1n,
      facilitatorUrl: FACILITATOR,
    });
    expect(rejected.status).toBe("failed");
    expect(rejected.error).toMatch(/mock/);

    const allowed = await m.pay({
      url: "https://x/c",
      maxAmount: 1n,
      facilitatorUrl: FACILITATOR,
      allowMock: true,
    });
    expect(allowed.status).toBe("settled");
    expect(allowed.mock).toBe(true);
  });

  it("network failure: failed", async () => {
    stubFetch(() => {
      throw new Error("ECONNREFUSED");
    });
    const m = await machine();
    const res = await m.pay({ url: "https://x/c", maxAmount: 1n, facilitatorUrl: FACILITATOR });
    expect(res.status).toBe("failed");
    expect(res.error).toMatch(/ECONNREFUSED/);
  });
});
