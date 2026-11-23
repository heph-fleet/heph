import { afterEach, describe, expect, it } from "bun:test";
import type { Address } from "viem";
import { Forge } from "../src/index.js";

const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const OPERATOR: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const MERCHANT: Address = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";
const TX = `0x${"12".repeat(32)}`;
const CHARGER_URL = "http://localhost:3001/demo/charger/ref-002/start";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function stubFetch(
  handler: (url: string, init: RequestInit, callIndex: number) => Response | Promise<Response>,
) {
  const calls: {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
  }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    let parsedBody: unknown;
    if (init?.body) {
      try {
        parsedBody = JSON.parse(String(init.body));
      } catch {
        parsedBody = String(init.body);
      }
    }
    const headersRecord: Record<string, string> = {};
    if (init?.headers) {
      if (typeof (init.headers as Headers).forEach === "function") {
        (init.headers as Headers).forEach((v, k) => {
          headersRecord[k.toLowerCase()] = v;
        });
      } else {
        Object.entries(init.headers as Record<string, string>).forEach(([k, v]) => {
          headersRecord[k.toLowerCase()] = v;
        });
      }
    }
    calls.push({ url, method: init?.method, headers: headersRecord, body: parsedBody });
    return handler(url, init ?? {}, calls.length - 1);
  }) as typeof fetch;
  return calls;
}

async function createTestMachine(chain: "robinhoodTestnet" | "robinhood" = "robinhoodTestnet") {
  const forge = await Forge.connect({
    chain,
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

describe("Automated HTTP 402 Negotiation (forge pay & MachineClient.pay402)", () => {
  it("negotiates 402, signs intent, repeats request with X-PAYMENT, and settles with Blockscout URL and remaining cap", async () => {
    const calls = stubFetch((_url, _init, callIndex) => {
      if (callIndex === 0) {
        // First call: merchant replies 402 Payment Required
        return json(402, {
          status: "payment_required",
          code: "PAYMENT_REQUIRED",
          payment: {
            merchant: MERCHANT,
            amountUsdg: "800000",
            resource: CHARGER_URL,
            facilitatorUrl: "http://localhost:3001",
          },
        });
      }
      // Second call: merchant verified payment with Facilitator and replies 200 OK
      return json(200, {
        status: "settled",
        txHash: TX,
        accessToken: "session_charger_001",
        remainingDailyCap: "49.20",
      });
    });

    const m = await createTestMachine();
    const result = await m.pay402({
      url: CHARGER_URL,
      maxUsdg: 1.0, // 1 USDG safety cap, invoice is 0.8 USDG
    });

    expect(calls.length).toBe(2);
    // Call 1: initial probe
    expect(calls[0].url).toBe(CHARGER_URL);
    // Call 2: repeated with X-PAYMENT header and body
    expect(calls[1].url).toBe(CHARGER_URL);
    expect(calls[1].headers?.["x-payment"]).toBeDefined();
    const paymentHeader = JSON.parse(calls[1].headers!["x-payment"]);
    expect(paymentHeader.merchantAddress).toBe(MERCHANT);
    expect(paymentHeader.rail).toBe("erc4337-paymaster");
    expect(paymentHeader.signature.startsWith("0x")).toBe(true);
    expect(paymentHeader.intent.amountUsdg).toBe("800000");

    // Assert result
    expect(result.status).toBe("settled");
    expect(result.amountUsdg).toBe(800000n);
    expect(result.txHash).toBe(TX);
    expect(result.accessToken).toBe("session_charger_001");
    expect(result.remainingDailyCap).toBe("49.20");
    expect(result.explorerUrl).toContain(TX);
  });

  it("client safety cap: rejects immediately if merchant requests more than --max-usdg (no second request)", async () => {
    const calls = stubFetch(() => {
      return json(402, {
        status: "payment_required",
        payment: {
          merchant: MERCHANT,
          amountUsdg: "15000000", // 15 USDG requested
        },
      });
    });

    const m = await createTestMachine();
    const result = await m.pay402({
      url: CHARGER_URL,
      maxUsdg: 10.0, // max allowed 10 USDG
    });

    expect(calls.length).toBe(1);
    expect(result.status).toBe("failed");
    expect(result.amountUsdg).toBe(15000000n);
    expect(result.error).toContain("Client safety cap exceeded");
    expect(result.error).toContain("15 USDG");
    expect(result.error).toContain("10 USDG");
  });

  it("dry-run mode: signs intent and returns simulated without repeating request to merchant", async () => {
    const calls = stubFetch(() => {
      return json(402, {
        payment: {
          merchant: MERCHANT,
          amountUsdg: "800000",
        },
      });
    });

    const m = await createTestMachine();
    const result = await m.pay402({
      url: CHARGER_URL,
      maxUsdg: 1.0,
      dryRun: true,
    });

    expect(calls.length).toBe(1);
    expect(result.status).toBe("simulated");
    expect(result.signature?.startsWith("0x")).toBe(true);
    expect(result.amountUsdg).toBe(800000n);
    expect(result.txHash).toBeUndefined();
  });

  it("handles merchant rejection with error codes (e.g. CAP_EXCEEDED_PER_TX)", async () => {
    const calls = stubFetch((_url, _init, callIndex) => {
      if (callIndex === 0) {
        return json(402, {
          payment: {
            merchant: MERCHANT,
            amountUsdg: "800000",
          },
        });
      }
      return json(400, {
        status: "failed",
        code: "CAP_EXCEEDED_PER_TX",
        error: "Swap amount exceeds per-transaction limit of 10 USDG",
      });
    });

    const m = await createTestMachine();
    const result = await m.pay402({
      url: CHARGER_URL,
      maxUsdg: 20.0,
    });

    expect(calls.length).toBe(2);
    expect(result.status).toBe("failed");
    expect(result.code).toBe("CAP_EXCEEDED_PER_TX");
    expect(result.error).toContain("CAP_EXCEEDED_PER_TX");
  });

  it("returns settled immediately if resource is already free / 200 OK", async () => {
    const calls = stubFetch(() => {
      return json(200, { accessToken: "tok_free_resource" });
    });

    const m = await createTestMachine();
    const result = await m.pay402({
      url: CHARGER_URL,
    });

    expect(calls.length).toBe(1);
    expect(result.status).toBe("settled");
    expect(result.amountUsdg).toBe(0n);
    expect(result.accessToken).toBe("tok_free_resource");
  });

  it("fails if 402 response is missing merchant recipient address", async () => {
    const calls = stubFetch(() => {
      return json(402, {
        payment: {
          amountUsdg: "800000",
        },
      });
    });

    const m = await createTestMachine();
    const result = await m.pay402({
      url: CHARGER_URL,
    });

    expect(calls.length).toBe(1);
    expect(result.status).toBe("failed");
    expect(result.error).toContain("recipient merchant address");
  });

  it("delegates to pay402 when params.negotiate is true in machine.pay()", async () => {
    const calls = stubFetch((_url, _init, callIndex) => {
      if (callIndex === 0) {
        return json(402, {
          payment: {
            merchant: MERCHANT,
            amountUsdg: "800000",
          },
        });
      }
      return json(200, {
        status: "settled",
        txHash: TX,
      });
    });

    const m = await createTestMachine();
    const result = await m.pay({
      url: CHARGER_URL,
      maxUsdg: 1.0,
      negotiate: true,
    });

    expect(calls.length).toBe(2);
    expect(result.status).toBe("settled");
    expect(result.txHash).toBe(TX);
  });
});
