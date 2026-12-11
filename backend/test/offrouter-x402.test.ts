/** Buying a key with an x402 payment (substitute path): the checks before anything is paid. */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { privateKeyToAccount } from "viem/accounts";
import { OFFROUTER_CONFIG } from "@heph/shared/config/offrouter";
import { findContractAddress } from "@heph/shared/contracts";
import { createOffRouterRoute, type OffRouterRouteDeps } from "../src/routes/offrouter";
import { OffRouterError } from "../src/services/offrouter/client";
import {
  authorizationForCast,
  inspectPaymentHeader,
  newAuthorization,
  paymentHeader,
  pickOffer,
  X402_KEY_UNITS,
  type Offer,
  type Quote,
} from "../src/services/offrouter/x402";

// A throwaway wallet standing in for the operator: the test never touches a real key.
const wallet = privateKeyToAccount(`0x${"11".repeat(32)}`);
const OTHER = privateKeyToAccount(`0x${"22".repeat(32)}`);
const USDG = findContractAddress(OFFROUTER_CONFIG.chainId, "USDG")!;
const NOW = 1_800_000_000;
const NONCE = new Uint8Array(32).fill(7);

const offer: Offer = {
  scheme: "exact",
  network: "eip155:4663",
  asset: USDG,
  amount: "1000000",
  payTo: OFFROUTER_CONFIG.treasury,
  maxTimeoutSeconds: 60,
  extra: { name: "Global Dollar", version: "1" },
};
const quote: Quote = {
  x402Version: 2,
  resource: { url: "https://offrouter.org/v1/keys" },
  accepts: [
    { ...offer, network: "eip155:8453", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
    offer,
  ],
};

async function signed(
  signer = wallet,
  overrides: Partial<ReturnType<typeof newAuthorization>> = {},
) {
  const authorization = {
    ...newAuthorization(wallet.address, X402_KEY_UNITS, NOW, NONCE),
    ...overrides,
  };
  const typed = authorizationForCast(authorization);
  const signature = await signer.signTypedData({
    domain: typed.domain,
    types: { TransferWithAuthorization: typed.types.TransferWithAuthorization },
    primaryType: "TransferWithAuthorization",
    message: {
      ...authorization,
      value: BigInt(authorization.value),
      validAfter: BigInt(authorization.validAfter),
      validBefore: BigInt(authorization.validBefore),
    },
  });
  return paymentHeader(quote, offer, authorization, signature);
}

describe("the offer", () => {
  it("takes the Robinhood Chain offer when it is exactly the pinned one", () => {
    expect(pickOffer(quote)).toEqual(offer);
  });

  it("refuses a changed recipient, token, amount or signing domain", () => {
    const refused = (change: Partial<Offer>) =>
      expect(() => pickOffer({ ...quote, accepts: [{ ...offer, ...change }] })).toThrow(
        OffRouterError,
      );
    refused({ payTo: OTHER.address });
    refused({ asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" });
    refused({ amount: "2000000" });
    refused({ extra: { name: "Global Dollar", version: "2" } });
    expect(() => pickOffer({ ...quote, accepts: [quote.accepts[0]] })).toThrow(OffRouterError);
  });
});

describe("the payment header", () => {
  const check = (header: string, nowSeconds = NOW) =>
    inspectPaymentHeader(header, { payer: wallet.address, nowSeconds });

  it("accepts a header signed by the payer for the pinned payment", async () => {
    const result = await check(await signed());
    expect(result.payer).toBe(wallet.address);
    expect(result.units).toBe(X402_KEY_UNITS);
  });

  it("refuses a signature of another wallet", async () => {
    await expect(check(await signed(OTHER))).rejects.toThrow("not the payer's");
  });

  it("refuses a wrong amount or recipient even when signed", async () => {
    await expect(check(await signed(wallet, { value: "2000000" }))).rejects.toThrow("amount");
    await expect(check(await signed(wallet, { to: OTHER.address }))).rejects.toThrow("recipient");
  });

  it("refuses an expired or a never-ending window", async () => {
    await expect(check(await signed(), NOW + 1_000)).rejects.toThrow("expired");
    await expect(
      check(await signed(wallet, { validBefore: String(NOW + 100_000) })),
    ).rejects.toThrow("too long");
  });

  it("refuses text that is not a payment", async () => {
    await expect(check("not base64 json")).rejects.toThrow(OffRouterError);
  });
});

describe("the buy route", () => {
  const before = { ...process.env };
  const MACHINE = `0x${"a".repeat(64)}`;
  beforeAll(() => {
    process.env.OFFROUTER_ENABLED = "true";
    process.env.ADMIN_API_KEY = "test-admin";
  });
  afterAll(() => {
    process.env.OFFROUTER_ENABLED = before.OFFROUTER_ENABLED ?? "";
    process.env.ADMIN_API_KEY = before.ADMIN_API_KEY ?? "";
  });

  function setup(options: { existing?: boolean; frozen?: boolean; noKey?: boolean } = {}) {
    const saved: unknown[][] = [];
    let bought = 0;
    const deps = {
      payer: wallet.address,
      store: {
        get: async () => (options.existing ? ({ machineId: MACHINE } as any) : null),
        save: async (...args: unknown[]) => void saved.push(args),
      },
      api: {
        buyKey: async () => {
          bought++;
          if (options.noKey) throw new OffRouterError("NO_KEY_IN_ANSWER", "no key", 502);
          return { apiKey: "off_sk_secret", settlement: null };
        },
      },
      isFrozen: async () => !!options.frozen,
    } as unknown as OffRouterRouteDeps;
    const route = createOffRouterRoute(() => deps);
    const post = async (body: unknown) => {
      const response = await route.request("/buy", {
        method: "POST",
        headers: { "x-admin-key": "test-admin" },
        body: JSON.stringify(body),
      });
      return { status: response.status, text: await response.text() };
    };
    return { saved, post, bought: () => bought };
  }

  /** A header for "now": the route reads the clock. */
  async function liveHeader() {
    const now = Math.floor(Date.now() / 1000);
    const authorization = newAuthorization(wallet.address, X402_KEY_UNITS, now, NONCE);
    const typed = authorizationForCast(authorization);
    const signature = await wallet.signTypedData({
      domain: typed.domain,
      types: { TransferWithAuthorization: typed.types.TransferWithAuthorization },
      primaryType: "TransferWithAuthorization",
      message: {
        ...authorization,
        value: BigInt(authorization.value),
        validAfter: BigInt(authorization.validAfter),
        validBefore: BigInt(authorization.validBefore),
      },
    });
    return paymentHeader(quote, offer, authorization, signature);
  }

  it("stores the key and never shows it", async () => {
    const { post, saved, bought } = setup();
    const { status, text } = await post({
      machineId: MACHINE,
      paymentSignature: await liveHeader(),
    });
    expect(status).toBe(200);
    expect(text).not.toContain("off_sk_");
    expect(saved).toHaveLength(1);
    expect(saved[0]![1]).toBe("off_sk_secret");
    expect(bought()).toBe(1);
  });

  it("pays nothing for a bad header, an existing key or a frozen machine", async () => {
    const bad = setup();
    expect((await bad.post({ machineId: MACHINE, paymentSignature: "junk" })).status).toBe(400);
    expect(bad.bought()).toBe(0);

    const existing = setup({ existing: true });
    const header = await liveHeader();
    expect((await existing.post({ machineId: MACHINE, paymentSignature: header })).status).toBe(
      409,
    );
    expect(existing.bought()).toBe(0);

    const frozen = setup({ frozen: true });
    expect((await frozen.post({ machineId: MACHINE, paymentSignature: header })).status).toBe(409);
    expect(frozen.bought()).toBe(0);
  });

  it("reports a payment that returned no key, and stores nothing", async () => {
    const { post, saved } = setup({ noKey: true });
    const { status, text } = await post({
      machineId: MACHINE,
      paymentSignature: await liveHeader(),
    });
    expect(status).toBe(502);
    expect(text).toContain("NO_KEY_IN_ANSWER");
    expect(saved).toHaveLength(0);
  });
});

describe("the top-up routes", () => {
  const before = { ...process.env };
  const MACHINE = `0x${"b".repeat(64)}`;
  beforeAll(() => {
    process.env.OFFROUTER_ENABLED = "true";
    process.env.ADMIN_API_KEY = "test-admin";
  });
  afterAll(() => {
    process.env.OFFROUTER_ENABLED = before.OFFROUTER_ENABLED ?? "";
    process.env.ADMIN_API_KEY = before.ADMIN_API_KEY ?? "";
  });

  function setup(options: { credited?: bigint; frozen?: boolean; offer?: Quote } = {}) {
    const credits: bigint[] = [];
    let paid = 0;
    const deps = {
      payer: wallet.address,
      store: {
        get: async () => ({
          machineId: MACHINE,
          apiKey: "off_sk_secret",
          creditedUnits: options.credited ?? 1_000_000n,
        }),
        addCredit: async (_: string, units: bigint) => void credits.push(units),
      },
      api: {
        topUpOffer: async () => options.offer ?? quote,
        payTopUp: async () => {
          paid++;
          return { result: { balance: 2, key: "off_sk_secret" }, settlement: null };
        },
      },
      isFrozen: async () => !!options.frozen,
    } as unknown as OffRouterRouteDeps;
    const route = createOffRouterRoute(() => deps);
    const post = async (path: string, body: unknown) => {
      const response = await route.request(path, {
        method: "POST",
        headers: { "x-admin-key": "test-admin" },
        body: JSON.stringify(body),
      });
      return { status: response.status, text: await response.text() };
    };
    return { credits, post, paid: () => paid };
  }

  async function liveHeader() {
    const now = Math.floor(Date.now() / 1000);
    const authorization = newAuthorization(wallet.address, X402_KEY_UNITS, now, NONCE);
    const typed = authorizationForCast(authorization);
    const signature = await wallet.signTypedData({
      domain: typed.domain,
      types: { TransferWithAuthorization: typed.types.TransferWithAuthorization },
      primaryType: "TransferWithAuthorization",
      message: {
        ...authorization,
        value: BigInt(authorization.value),
        validAfter: BigInt(authorization.validAfter),
        validBefore: BigInt(authorization.validBefore),
      },
    });
    return paymentHeader(quote, offer, authorization, signature);
  }

  it("quotes a top-up and refuses one that changes the pinned offer", async () => {
    const good = setup();
    const ok = await good.post("/topup-quote", { machineId: MACHINE, amountUsd: 1 });
    expect(ok.status).toBe(200);
    expect(ok.text).not.toContain("off_sk_");

    const changed = setup({
      offer: { ...quote, accepts: [{ ...offer, payTo: OTHER.address }] },
    });
    expect((await changed.post("/topup-quote", { machineId: MACHINE, amountUsd: 1 })).status).toBe(
      400,
    );
  });

  it("does not use the key of a frozen machine to read a price", async () => {
    const { post } = setup({ frozen: true });
    const answer = await post("/topup-quote", { machineId: MACHINE, amountUsd: 1 });
    expect(answer.status).toBe(409);
    expect(answer.text).toContain("MACHINE_FROZEN");
  });

  it("pays a top-up, credits it, and keeps the key out of the answer", async () => {
    const { post, credits, paid } = setup({ credited: 1_000_000n });
    const { status, text } = await post("/topup-x402", {
      machineId: MACHINE,
      amountUsd: 1,
      paymentSignature: await liveHeader(),
    });
    expect(status).toBe(200);
    expect(text).not.toContain("off_sk_");
    expect(credits).toEqual([1_000_000n]);
    expect(paid()).toBe(1);
  });

  it("pays nothing above the key limit, for a frozen machine, or for a bad amount", async () => {
    const header = await liveHeader();
    const over = setup({ credited: 2_000_000n });
    expect(
      (
        await over.post("/topup-x402", {
          machineId: MACHINE,
          amountUsd: 1,
          paymentSignature: header,
        })
      ).status,
    ).toBe(409);
    expect(over.paid()).toBe(0);

    const frozen = setup({ frozen: true });
    expect(
      (
        await frozen.post("/topup-x402", {
          machineId: MACHINE,
          amountUsd: 1,
          paymentSignature: header,
        })
      ).status,
    ).toBe(409);
    expect(frozen.paid()).toBe(0);

    const bad = setup();
    expect(
      (
        await bad.post("/topup-x402", {
          machineId: MACHINE,
          amountUsd: 5,
          paymentSignature: header,
        })
      ).status,
    ).toBe(400);
    // A header for 1 USD cannot pay a 2 USD top-up.
    expect(
      (
        await bad.post("/topup-x402", {
          machineId: MACHINE,
          amountUsd: 2,
          paymentSignature: header,
        })
      ).status,
    ).toBe(400);
    expect(bad.paid()).toBe(0);
  });
});

describe("the text question", () => {
  const before = { ...process.env };
  const MACHINE = `0x${"c".repeat(64)}`;
  beforeAll(() => {
    process.env.OFFROUTER_ENABLED = "true";
    process.env.ADMIN_API_KEY = "test-admin";
  });
  afterAll(() => {
    process.env.OFFROUTER_ENABLED = before.OFFROUTER_ENABLED ?? "";
    process.env.ADMIN_API_KEY = before.ADMIN_API_KEY ?? "";
  });

  it("asks without a picture, and records a refusal of a paused key", async () => {
    let paused = false;
    const refused: string[] = [];
    const deps = {
      store: {
        get: async () => ({ machineId: MACHINE, apiKey: "off_sk_secret", pausedAt: null }),
        markRefused: async (id: string) => void refused.push(id),
      },
      inference: {
        askText: async () => {
          if (paused) throw new OffRouterError("key_paused", "paused", 403);
          return { answer: "ok", encrypted: false, receipt: { valid: true } };
        },
      },
      isFrozen: async () => false,
      record: async () => {},
    } as unknown as OffRouterRouteDeps;
    const route = createOffRouterRoute(() => deps);
    const ask = () =>
      route.request("/ask", {
        method: "POST",
        headers: { "x-admin-key": "test-admin" },
        body: JSON.stringify({ machineId: MACHINE, mode: "text", question: "hello" }),
      });
    const first = await ask();
    expect(first.status).toBe(200);
    expect(await first.text()).toContain('"encrypted":false');
    paused = true;
    expect((await ask()).status).toBe(403);
    expect(refused).toEqual([MACHINE]);
  });
});
