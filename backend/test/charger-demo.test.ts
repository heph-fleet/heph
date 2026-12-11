import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import type { Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { DevKeyStore, getHephFacilitatorDomain, PAYMENT_402_TYPES } from "@heph/forge-sdk";
import { findContractAddress } from "@heph/shared/contracts";
import { defaultChain } from "@heph/shared/chains";
import app from "../src/app";
import { getChargerState, resetChargerState } from "../src/routes/charger";
import { setMachineKeyReader, setMockPreCheckOverride } from "../src/services/payment-rails";

const TEST_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const MERCHANT: Address = "0x8E358e4b9135B99e501bA38391076293E7f2457D";
const ROBOT_ACCOUNT: Address = "0x5f1d9B02222b3aa48Ec81aEb32bF4109EE7f4175";
const MACHINE_ID = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e";

describe("Reference Merchant Simulator (/demo/charger)", () => {
  const origEnv = { ...process.env };

  beforeAll(() => {
    process.env.PAYMENT_SETTLEMENT_MODE = "mock";
    process.env.FACILITATOR_MERCHANT_ADDRESS = MERCHANT;
    setMachineKeyReader(async () => ({
      account: ROBOT_ACCOUNT,
      operator: "0x2222222222222222222222222222222222222222",
      signer: privateKeyToAccount(TEST_KEY).address,
    }));
  });

  afterAll(() => {
    process.env = origEnv;
    setMockPreCheckOverride(null);
    setMachineKeyReader(null);
  });

  beforeEach(() => {
    resetChargerState();
    setMockPreCheckOverride(null);
  });

  it("Probe request without payment returns HTTP 402 Payment Required with invoice details", async () => {
    const res = await app.request("/demo/charger/ref-002/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });

    expect(res.status).toBe(402);
    expect(res.headers.get("x-payment-merchant")).toBe(MERCHANT);
    expect(res.headers.get("x-payment-amount")).toBe("800000");

    const json = (await res.json()) as any;
    expect(json.status).toBe("payment_required");
    expect(json.code).toBe("PAYMENT_REQUIRED");
    expect(json.merchant).toBe(MERCHANT);
    expect(json.amountUsdg).toBe("800000");
    expect(json.amount).toBe("0.80");
    expect(json.service?.label).toBe("Reference merchant · demo");

    // Status state updated to invoice_issued
    const state = getChargerState();
    expect(state.status).toBe("invoice_issued");
    expect(state.pricing.rateUsdg).toBe("0.80");
  });

  it("Supports custom price via query parameter (?price=15)", async () => {
    const res = await app.request("/demo/charger/ref-002/start?price=15", {
      method: "POST",
    });

    expect(res.status).toBe(402);
    expect(res.headers.get("x-payment-amount")).toBe("15000000");

    const json = (await res.json()) as any;
    expect(json.amountUsdg).toBe("15000000");
    expect(json.amount).toBe("15.00");
  });

  it("GET /demo/charger/status returns current station state", async () => {
    const res = await app.request("/demo/charger/status");
    expect(res.status).toBe(200);

    const json = (await res.json()) as any;
    expect(json.stationId).toBe("HEPH-REF-002");
    expect(json.merchant).toBe(MERCHANT);
    expect(json.status).toBe("idle");
    expect(json.label).toBe("Reference merchant · demo");
  });

  it("POST /demo/charger/reset resets state back to idle", async () => {
    // First trigger invoice
    await app.request("/demo/charger/ref-002/start", { method: "POST" });
    expect(getChargerState().status).toBe("invoice_issued");

    // Reset
    const res = await app.request("/demo/charger/reset", { method: "POST" });
    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    expect(json.status).toBe("ok");
    expect(getChargerState().status).toBe("idle");
  });

  it("Settles charging payment when valid X-PAYMENT header is submitted", async () => {
    const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
    const routerAddress =
      (findContractAddress(chainId, "HephRouter") as Address) ||
      "0x0000000000000000000000000000000000000002";

    const keystore = new DevKeyStore(TEST_KEY);
    const nonce = String(Date.now());
    const deadline = String(Math.floor(Date.now() / 1000) + 300);
    const resource = "http://localhost:3001/demo/charger/ref-002/start";

    const intent = {
      machineId: MACHINE_ID,
      resource,
      amountUsdg: 800_000n,
      nonce: BigInt(nonce),
      deadline: BigInt(deadline),
    };

    const signature = await keystore.signTypedData({
      domain: getHephFacilitatorDomain(routerAddress, BigInt(chainId)),
      types: PAYMENT_402_TYPES,
      primaryType: "Payment402Intent",
      message: intent,
    });

    const paymentProof = {
      intent: {
        machineId: MACHINE_ID,
        resource,
        amountUsdg: "800000",
        nonce,
        deadline,
      },
      signature,
      rail: "erc4337-paymaster",
      machineAccount: ROBOT_ACCOUNT,
      merchantAddress: MERCHANT,
    };

    const res = await app.request("/demo/charger/ref-002/start", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-PAYMENT": JSON.stringify(paymentProof),
      },
      body: JSON.stringify({ payment: paymentProof }),
    });

    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    expect(json.status).toBe("settled");
    expect(json.session?.status).toBe("charging");
    expect(json.session?.powerKw).toBe(1.2);
    expect(json.session?.vehicle).toBe("HEPH-REF-001");
    expect(json.txHash?.startsWith("0x")).toBe(true);

    // Verify charger state updated
    const state = getChargerState();
    expect(state.status).toBe("charging");
    expect(state.powerKw).toBe(1.2);
    expect(state.session?.vehicle).toBe("HEPH-REF-001");
    expect(state.session?.txHash).toBe(json.txHash);
  });
});
