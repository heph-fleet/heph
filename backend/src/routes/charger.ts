import { Hono } from "hono";
import type { Address, Hash, Hex } from "viem";
import {
  executePaymentSettlement,
  verifyPayment402Intent,
  SettlementError,
  setMockPreCheckOverride,
} from "../services/payment-rails";
import { defaultChain } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";

const REF_002_ACCOUNT = "0x8E358e4b9135B99e501bA38391076293E7f2457D" as Address;
const REF_001_ACCOUNT = "0x5f1d9B02222b3aa48Ec81aEb32bF4109EE7f4175" as Address;

export interface ChargerState {
  stationId: string;
  merchant: Address;
  status: "idle" | "invoice_issued" | "charging" | "error";
  label: string;
  powerKw: number;
  batteryPct: number;
  energyKwh: number;
  pricing: {
    rateUsdg: string;
    amountBase: string;
    currency: string;
  };
  session?: {
    sessionId: string;
    vehicle: string;
    vehicleAccount?: Address;
    txHash?: Hash;
    amountUsdg: string;
    remainingDailyCap?: string;
    startedAt: number;
  };
  lastError?: {
    code?: string;
    message: string;
  };
  updatedAt: number;
}

let activeChargerState: ChargerState = {
  stationId: "HEPH-REF-002",
  merchant: REF_002_ACCOUNT,
  status: "idle",
  label: "Reference merchant · demo",
  powerKw: 0,
  batteryPct: 0,
  energyKwh: 0,
  pricing: {
    rateUsdg: "0.80",
    amountBase: "800000",
    currency: "USDG",
  },
  updatedAt: Date.now(),
};

export function getChargerState(): ChargerState {
  return activeChargerState;
}

export function resetChargerState(): ChargerState {
  setMockPreCheckOverride(null);
  activeChargerState = {
    stationId: "HEPH-REF-002",
    merchant: REF_002_ACCOUNT,
    status: "idle",
    label: "Reference merchant · demo",
    powerKw: 0,
    batteryPct: 0,
    energyKwh: 0,
    pricing: {
      rateUsdg: "0.80",
      amountBase: "800000",
      currency: "USDG",
    },
    updatedAt: Date.now(),
  };
  return activeChargerState;
}

const chargerRoute = new Hono();

/**
 * Helper to parse payment proof from X-PAYMENT header or body
 */
function extractPaymentProof(c: any): {
  intent: {
    machineId: Hash;
    resource: string;
    amountUsdg: string;
    nonce: string;
    deadline: string;
  };
  signature: Hex;
  rail?: "erc4337-paymaster" | "eip3009";
  machineAccount?: Address;
  merchantAddress?: Address;
  txHash?: Hash;
} | null {
  const header = c.req.header("x-payment") || c.req.header("X-PAYMENT");
  if (header) {
    try {
      return JSON.parse(header);
    } catch {
      // ignore, check body below
    }
  }
  return null;
}

/**
 * Status of the EV Charger Simulator
 * GET /demo/charger/status or GET /demo/charger/:machineId/status
 */
chargerRoute.get("/status", (c) => {
  return c.json(activeChargerState);
});

chargerRoute.get("/:machineId/status", (c) => {
  return c.json(activeChargerState);
});

/**
 * Reset Charger Simulator back to Idle
 * POST /demo/charger/reset or POST /demo/charger/:machineId/reset
 */
chargerRoute.post("/reset", (c) => {
  const state = resetChargerState();
  return c.json({
    status: "ok",
    message: "Charger state reset to idle · waiting for vehicle",
    state,
  });
});

chargerRoute.post("/:machineId/reset", (c) => {
  const state = resetChargerState();
  return c.json({
    status: "ok",
    message: "Charger state reset to idle · waiting for vehicle",
    state,
  });
});

/**
 * Test override endpoint for simulating freeze / cap violation in demo or integration tests
 * POST /demo/charger/override
 */
if (process.env.NODE_ENV !== "production") {
  chargerRoute.post("/override", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    if (body.reset) {
      setMockPreCheckOverride(null);
      return c.json({ status: "ok", override: null });
    }
    setMockPreCheckOverride({
      frozen: body.frozen,
      fleetFrozen: body.fleetFrozen,
      registered: body.registered,
      dailySpent: body.dailySpent !== undefined ? BigInt(body.dailySpent) : undefined,
      usdgBalance: body.usdgBalance !== undefined ? BigInt(body.usdgBalance) : undefined,
      policy: body.policy
        ? {
            enabled: body.policy.enabled ?? true,
            maxUsdgOutPerSwap: body.policy.maxUsdgOutPerSwap
              ? BigInt(body.policy.maxUsdgOutPerSwap)
              : 10_000_000n,
            dailyUsdgOutCap: body.policy.dailyUsdgOutCap
              ? BigInt(body.policy.dailyUsdgOutCap)
              : 50_000_000n,
          }
        : undefined,
    });
    return c.json({ status: "ok", override: body });
  });
}

/**
 * Start Charging Session via HTTP 402 protocol
 * POST /demo/charger/start or POST /demo/charger/:machineId/start
 */
const handleStartCharging = async (c: any) => {
  const machineParam = c.req.param("machineId")?.toLowerCase();
  const targetMerchant: Address = REF_002_ACCOUNT;
  const activeChainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
  const facilitatorUrl = process.env.FACILITATOR_URL || "http://localhost:3001";
  const resourceUrl = c.req.url;

  // Determine requested price (default 0.80 USDG = 800000 units)
  const queryPrice = c.req.query("price") || c.req.query("amount");
  let bodyData: Record<string, unknown> = {};
  try {
    bodyData = await c.req.json();
  } catch {
    // empty or non-json body is valid on probe
  }

  const requestedPriceStr =
    queryPrice || (bodyData.price as string) || (bodyData.amount as string) || "0.80";
  let amountBase: bigint;
  let formattedPrice: string;

  if (String(requestedPriceStr).includes(".")) {
    const num = parseFloat(String(requestedPriceStr));
    amountBase = BigInt(Math.round(num * 1e6));
    formattedPrice = num.toFixed(2);
  } else {
    const numBig = BigInt(String(requestedPriceStr));
    if (numBig > 1000n) {
      amountBase = numBig;
      formattedPrice = (Number(numBig) / 1e6).toFixed(2);
    } else {
      amountBase = numBig * 1_000_000n;
      formattedPrice = Number(numBig).toFixed(2);
    }
  }

  // Check for payment proof
  const paymentProof =
    extractPaymentProof(c) || (bodyData.payment as ReturnType<typeof extractPaymentProof>);

  // 1. Probe request (No payment proof) -> Issue HTTP 402
  if (!paymentProof || !paymentProof.intent || !paymentProof.signature) {
    activeChargerState = {
      ...activeChargerState,
      status: "invoice_issued",
      pricing: {
        rateUsdg: formattedPrice,
        amountBase: amountBase.toString(),
        currency: "USDG",
      },
      updatedAt: Date.now(),
    };

    c.status(402);
    c.header("X-Payment-Merchant", targetMerchant);
    c.header("X-Payment-Amount", amountBase.toString());
    c.header("X-Payment-Facilitator", facilitatorUrl);

    return c.json({
      status: "payment_required",
      code: "PAYMENT_REQUIRED",
      merchant: targetMerchant,
      merchantAddress: targetMerchant,
      amountUsdg: amountBase.toString(),
      amount: formattedPrice,
      resource: resourceUrl,
      facilitatorUrl,
      payment: {
        merchant: targetMerchant,
        amountUsdg: amountBase.toString(),
        amount: formattedPrice,
        resource: resourceUrl,
        facilitatorUrl,
        chainId: activeChainId,
      },
      service: {
        name: "HEPH Fast EV Charging Station #002",
        rate: `${formattedPrice} USDG / session`,
        powerKw: 1.2,
        mode: "demo",
        label: "Reference merchant · demo",
      },
    });
  }

  // 2. Payment Proof submitted -> Settle via Facilitator
  try {
    const defaultRouter =
      (findContractAddress(activeChainId, "HephRouter") as Address) ||
      "0x0000000000000000000000000000000000000002";

    const verifyResult = await verifyPayment402Intent({
      intent: {
        machineId: paymentProof.intent.machineId,
        resource: paymentProof.intent.resource,
        amountUsdg: BigInt(paymentProof.intent.amountUsdg),
        nonce: BigInt(paymentProof.intent.nonce),
        deadline: BigInt(paymentProof.intent.deadline),
      },
      signature: paymentProof.signature,
      verifyingContract: defaultRouter,
      chainId: BigInt(activeChainId),
    });

    if (!verifyResult.valid || !verifyResult.recoveredAddress) {
      return c.json(
        {
          status: "failed",
          error: verifyResult.error ?? "Invalid payment intent signature",
          code: "INVALID_SIGNATURE",
        },
        400,
      );
    }

    const settlement = await executePaymentSettlement({
      intent: {
        machineId: paymentProof.intent.machineId,
        resource: paymentProof.intent.resource,
        amountUsdg: BigInt(paymentProof.intent.amountUsdg),
        nonce: BigInt(paymentProof.intent.nonce),
        deadline: BigInt(paymentProof.intent.deadline),
      },
      signature: paymentProof.signature,
      signerAddress: verifyResult.recoveredAddress,
      verifyingContract: defaultRouter,
      rail: paymentProof.rail ?? "erc4337-paymaster",
      machineAccount: paymentProof.machineAccount,
      merchantAddress: targetMerchant,
      txHash: paymentProof.txHash,
    });

    const sessionId = `chg_session_${Date.now()}`;
    const payerName =
      paymentProof.machineAccount?.toLowerCase() === REF_001_ACCOUNT.toLowerCase()
        ? "HEPH-REF-001"
        : (paymentProof.machineAccount as string) || "Unknown Vehicle";

    activeChargerState = {
      stationId: "HEPH-REF-002",
      merchant: targetMerchant,
      status: "charging",
      label: "Reference merchant · demo",
      powerKw: 1.2,
      batteryPct: 42,
      energyKwh: 0.35,
      pricing: {
        rateUsdg: formattedPrice,
        amountBase: amountBase.toString(),
        currency: "USDG",
      },
      session: {
        sessionId,
        vehicle: payerName,
        vehicleAccount: paymentProof.machineAccount,
        txHash: settlement.txHash,
        amountUsdg: formattedPrice,
        remainingDailyCap: settlement.remainingDailyCap,
        startedAt: Date.now(),
      },
      updatedAt: Date.now(),
    };

    return c.json({
      status: "settled",
      session: {
        id: sessionId,
        status: "charging",
        powerKw: 1.2,
        energyKwh: 0.35,
        batteryPct: 42,
        vehicle: payerName,
        startedAt: activeChargerState.session?.startedAt,
      },
      payment: {
        status: "settled",
        txHash: settlement.txHash,
        amountUsdg: formattedPrice,
        remainingDailyCap: settlement.remainingDailyCap,
      },
      txHash: settlement.txHash,
      accessToken: settlement.accessToken,
      remainingDailyCap: settlement.remainingDailyCap,
    });
  } catch (err) {
    if (err instanceof SettlementError) {
      activeChargerState = {
        ...activeChargerState,
        status: "error",
        lastError: {
          code: err.code,
          message: err.message,
        },
        updatedAt: Date.now(),
      };
      return c.json({ status: "failed", error: err.message, code: err.code }, err.httpStatus);
    }
    const msg = err instanceof Error ? err.message : String(err);
    activeChargerState = {
      ...activeChargerState,
      status: "error",
      lastError: {
        code: "SETTLEMENT_FAILED",
        message: msg,
      },
      updatedAt: Date.now(),
    };
    return c.json({ status: "failed", error: msg, code: "SETTLEMENT_FAILED" }, 500);
  }
};

chargerRoute.post("/start", handleStartCharging);
chargerRoute.get("/start", handleStartCharging);
chargerRoute.post("/:machineId/start", handleStartCharging);
chargerRoute.get("/:machineId/start", handleStartCharging);

export default chargerRoute;
