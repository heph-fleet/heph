import { Hono } from "hono";
import { type Address, type Hash, type Hex } from "viem";
import { defaultChain, isPublicChainId } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";
import {
  SettlementError,
  assertValidMerchant,
  detectPaymentRailCapability,
  executePaymentSettlement,
  isPaymentNonceSettled,
  isPaymentNonceSettledAsync,
  recordSettledPaymentNonce,
  verifyMachinePreChecks,
  verifyPayment402Intent,
} from "../services/payment-rails";
import {
  clearPaymentRejections,
  evaluatePaymentAttempt,
  recordPaymentRejection,
} from "../services/sentinel-detector";
import { recordFacilitatorRejectionToMemory } from "../services/memory-outbox";

const facilitatorRoute = new Hono();

const activeChainId = (() => {
  const explicit = process.env.CHAIN_ID;
  // In production, CHAIN_ID must be explicit so it does not
  // silently fall back to testnet.
  if (process.env.NODE_ENV === "production" && !explicit) {
    throw new Error("[HEPH] CHAIN_ID must be set explicitly in production.");
  }
  return Number(explicit ?? defaultChain.id);
})();

/**
 * Fail-closed address resolution.
 * On public chains (mainnet), a missing address throws an error at boot
 * so the Facilitator never serves quotes with a dummy token/router.
 * On Anvil/testnet, the dummy fallback is kept for local development.
 */
function resolveContractAddress(name: string, localFallback: Address): Address {
  const found = findContractAddress(activeChainId, name);
  if (found) return found;
  // Supports modular mainnet deployment (Stage 1 Core -> Stage 2 Router & Hook).
  // If HephRouter is not deployed in Stage 1, use a dead address temporarily until Stage 2.
  if (name === "HephRouter") {
    console.warn(
      `[HEPH Facilitator] Contract "${name}" is not deployed on chain ${activeChainId}. Using a temporary dead address until Stage 2.`,
    );
    return "0x000000000000000000000000000000000000dEaD";
  }
  if (isPublicChainId(activeChainId)) {
    throw new Error(
      `[HEPH] SSOT address "${name}" not found on public chain ${activeChainId}. ` +
        `Populate shared/contracts/external.ts before running facilitator on mainnet.`,
    );
  }
  return localFallback;
}

const defaultRouter = resolveContractAddress(
  "HephRouter",
  "0x2222222222222222222222222222222222222222",
);
const defaultUsdg = resolveContractAddress("USDG", "0x4444444444444444444444444444444444444444");

/**
 * Detects the on-chain USDG payment rail capability (EIP-3009 vs Paymaster)
 */
facilitatorRoute.get("/capability", async (c) => {
  const tokenAddress = (c.req.query("token") as Address | undefined) ?? defaultUsdg;
  const rpcUrl = process.env.RPC_URL;

  const capability = await detectPaymentRailCapability(tokenAddress, rpcUrl);
  return c.json(capability);
});

/**
 * Standard x402 HTTP 402 endpoint for power / resource access requests
 */
facilitatorRoute.get("/charge/:id", (c) => {
  const id = c.req.param("id");
  const amount = c.req.query("amount") ?? "100000"; // $0.10 USDG (6 decimals)
  // No test fallback; the merchant must be explicit (query) or come from server configuration.
  let payTo: Address;
  try {
    payTo = assertValidMerchant(c.req.query("payTo") ?? process.env.FACILITATOR_MERCHANT_ADDRESS);
  } catch (err) {
    if (err instanceof SettlementError) {
      return c.json({ error: err.message, code: err.code }, err.httpStatus);
    }
    throw err;
  }

  c.status(402);
  return c.json({
    x402Version: 1,
    error: "Payment required",
    accepts: [
      {
        scheme: "exact",
        network: "robinhood-chain",
        maxAmountRequired: amount,
        asset: defaultUsdg,
        payTo,
        resource: `https://facilitator.heph.network/v1/charge/${id}`,
        description: `HEPH autonomous charging for hardware id: ${id}`,
        mimeType: "application/json",
        maxTimeoutSeconds: 300,
        extra: {
          name: "USDG",
          version: "1",
          chainId: activeChainId,
          verifyingContract: defaultRouter,
        },
      },
    ],
  });
});

/**
 * x402 charge verification: validates intent signature, registration,
 * freeze status, and Talos spending caps.
 */
facilitatorRoute.post("/charge", async (c) => {
  const facilitatorRequestId = `req_${crypto.randomUUID()}`;
  const body = await c.req.json<{
    intent: {
      machineId: Hash;
      resource: string;
      amountUsdg: string;
      nonce: string;
      deadline: string;
    };
    signature: Hex;
    machineAccount?: Address;
    merchantAddress?: Address;
  }>();

  if (!body.intent || !body.signature) {
    return c.json(
      { valid: false, error: "intent and signature payload is required", code: "INVALID_PAYLOAD" },
      400,
    );
  }

  const nonceBigInt = BigInt(body.intent.nonce);
  if (await isPaymentNonceSettledAsync(body.intent.machineId, nonceBigInt)) {
    return c.json(
      {
        valid: false,
        error: "Payment nonce has already been used (Replay Attack defeated)",
        code: "NONCE_REPLAYED",
      },
      409,
    );
  }

  // 1. Verify EIP-712 signature
  const verifyResult = await verifyPayment402Intent({
    intent: {
      machineId: body.intent.machineId,
      resource: body.intent.resource,
      amountUsdg: BigInt(body.intent.amountUsdg),
      nonce: nonceBigInt,
      deadline: BigInt(body.intent.deadline),
    },
    signature: body.signature,
    verifyingContract: defaultRouter,
  });

  if (!verifyResult.valid) {
    return c.json({ valid: false, error: verifyResult.error, code: "INVALID_SIGNATURE" }, 400);
  }

  // 2. Perform pre-checks (registration, freeze, caps, balance)
  try {
    const preCheck = await verifyMachinePreChecks({
      machineId: body.intent.machineId,
      amountUsdg: BigInt(body.intent.amountUsdg),
      machineAccount: body.machineAccount,
    });

    // Sentinel Autonomous Watchdog evaluation
    const sentinelEval = await evaluatePaymentAttempt({
      machineId: body.intent.machineId,
      machineAccount: preCheck.account,
      operator: preCheck.operator,
      amountUsdg: BigInt(body.intent.amountUsdg),
      recipient: body.merchantAddress ?? "0x0000000000000000000000000000000000000000",
      dailyCap: preCheck.dailyCap,
      dailySpent: preCheck.dailySpent,
    });

    if (sentinelEval.action === "freeze" || sentinelEval.action === "hold") {
      recordPaymentRejection(body.intent.machineId, sentinelEval.ruleCode ?? "SENTINEL_HOLD");
      await recordFacilitatorRejectionToMemory({
        machineId: body.intent.machineId,
        requestId: facilitatorRequestId,
        rawCode: "SENTINEL_HOLD",
        amountUsdg: body.intent.amountUsdg,
        merchantAddress: body.merchantAddress,
        endpoint: "/v1/charge",
      });
      return c.json(
        {
          valid: false,
          error: `Blocked by Sentinel autonomous watchdog (${sentinelEval.ruleCode}): ${sentinelEval.details}`,
          code: "SENTINEL_HOLD",
          requestId: facilitatorRequestId,
          sentinel: sentinelEval,
        },
        403,
      );
    }

    clearPaymentRejections(body.intent.machineId);

    // Log the valid charge intent (audit logging in app schema)
    await recordSettledPaymentNonce(body.intent.machineId, nonceBigInt, {
      recipient: body.merchantAddress,
      amount: BigInt(body.intent.amountUsdg),
      status: "charged",
    });

    return c.json({
      valid: true,
      status: "authorized",
      requestId: facilitatorRequestId,
      machineId: body.intent.machineId,
      amountUsdg: body.intent.amountUsdg,
      signer: verifyResult.recoveredAddress,
      account: preCheck.account,
      operator: preCheck.operator,
      remainingDailyCap: (preCheck.dailyCap > 0n
        ? preCheck.dailyCap - preCheck.dailySpent - BigInt(body.intent.amountUsdg)
        : null
      )?.toString(),
    });
  } catch (err) {
    if (err instanceof SettlementError) {
      recordPaymentRejection(body.intent.machineId, err.code);
      if (
        err.code === "CAP_EXCEEDED_PER_TX" ||
        err.code === "CAP_EXCEEDED_DAILY" ||
        err.code === "MACHINE_FROZEN" ||
        err.code === "FLEET_FROZEN" ||
        err.code === "SENTINEL_HOLD"
      ) {
        await recordFacilitatorRejectionToMemory({
          machineId: body.intent.machineId,
          requestId: facilitatorRequestId,
          rawCode: err.code,
          amountUsdg: body.intent.amountUsdg,
          merchantAddress: body.merchantAddress,
          endpoint: "/v1/charge",
        });
      }
      if (err.code === "CAP_EXCEEDED_PER_TX" || err.code === "CAP_EXCEEDED_DAILY") {
        await recordSettledPaymentNonce(body.intent.machineId, nonceBigInt, {
          recipient: body.merchantAddress,
          amount: BigInt(body.intent.amountUsdg),
          status: "blocked_by_cap",
        });
      }
      return c.json(
        { valid: false, error: err.message, code: err.code, requestId: facilitatorRequestId },
        err.httpStatus,
      );
    }
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ valid: false, error: msg, code: "PRECHECK_FAILED" }, 500);
  }
});

/**
 * Pre-payment verification for X-PAYMENT or the machine intent payload (backward compatible alias)
 */
facilitatorRoute.post("/verify", async (c) => {
  const body = await c.req.json<{
    intent: {
      machineId: Hash;
      resource: string;
      amountUsdg: string;
      nonce: string;
      deadline: string;
    };
    signature: Hex;
    machineAccount?: Address;
  }>();

  if (!body.intent || !body.signature) {
    return c.json({ error: "intent and signature payload is required" }, 400);
  }

  const nonceBigInt = BigInt(body.intent.nonce);
  if (await isPaymentNonceSettledAsync(body.intent.machineId, nonceBigInt)) {
    return c.json(
      {
        valid: false,
        error: "Payment nonce has already been used (Replay Attack defeated)",
        code: "NONCE_REPLAYED",
      },
      409,
    );
  }

  const result = await verifyPayment402Intent({
    intent: {
      machineId: body.intent.machineId,
      resource: body.intent.resource,
      amountUsdg: BigInt(body.intent.amountUsdg),
      nonce: nonceBigInt,
      deadline: BigInt(body.intent.deadline),
    },
    signature: body.signature,
    verifyingContract: defaultRouter,
  });

  if (!result.valid) {
    return c.json({ valid: false, error: result.error }, 400);
  }

  try {
    const preCheck = await verifyMachinePreChecks({
      machineId: body.intent.machineId,
      amountUsdg: BigInt(body.intent.amountUsdg),
      machineAccount: body.machineAccount,
    });

    return c.json({
      valid: true,
      machineId: body.intent.machineId,
      amountUsdg: body.intent.amountUsdg,
      signer: result.recoveredAddress,
      account: preCheck.account,
      operator: preCheck.operator,
    });
  } catch (err) {
    if (err instanceof SettlementError) {
      return c.json({ valid: false, error: err.message, code: err.code }, err.httpStatus);
    }
    return c.json({
      valid: true,
      machineId: body.intent.machineId,
      amountUsdg: body.intent.amountUsdg,
      signer: result.recoveredAddress,
    });
  }
});

/**
 * x402 payment settlement and access token issuance
 */
facilitatorRoute.post("/settle", async (c) => {
  const facilitatorRequestId = `req_${crypto.randomUUID()}`;
  const body = await c.req.json<{
    intent: {
      machineId: Hash;
      resource: string;
      amountUsdg: string;
      nonce: string;
      deadline: string;
    };
    signature: Hex;
    rail?: "eip3009" | "erc4337-paymaster";
    machineAccount?: Address;
    merchantAddress?: Address;
    txHash?: Hash;
  }>();

  if (!body.intent || !body.signature) {
    return c.json({ error: "intent and signature payload is required" }, 400);
  }

  const nonceBigInt = BigInt(body.intent.nonce);

  // 1. Replay attack check
  if (await isPaymentNonceSettledAsync(body.intent.machineId, nonceBigInt)) {
    return c.json(
      {
        status: "failed",
        error: "Payment nonce has already been settled (Replay Attack defeated)",
        code: "NONCE_REPLAYED",
      },
      409,
    );
  }

  // 2. Verify the EIP-712 signature
  const verifyResult = await verifyPayment402Intent({
    intent: {
      machineId: body.intent.machineId,
      resource: body.intent.resource,
      amountUsdg: BigInt(body.intent.amountUsdg),
      nonce: nonceBigInt,
      deadline: BigInt(body.intent.deadline),
    },
    signature: body.signature,
    verifyingContract: defaultRouter,
  });

  if (!verifyResult.valid || !verifyResult.recoveredAddress) {
    return c.json({ status: "failed", error: verifyResult.error }, 400);
  }

  // 3. Pre-checks and Sentinel Autonomous Watchdog evaluation
  let preCheck: Awaited<ReturnType<typeof verifyMachinePreChecks>> | undefined;
  try {
    preCheck = await verifyMachinePreChecks({
      machineId: body.intent.machineId,
      amountUsdg: BigInt(body.intent.amountUsdg),
      machineAccount: body.machineAccount,
    });
  } catch (err) {
    if (err instanceof SettlementError) {
      recordPaymentRejection(body.intent.machineId, err.code);
      if (
        err.code === "CAP_EXCEEDED_PER_TX" ||
        err.code === "CAP_EXCEEDED_DAILY" ||
        err.code === "MACHINE_FROZEN" ||
        err.code === "FLEET_FROZEN" ||
        err.code === "SENTINEL_HOLD"
      ) {
        await recordFacilitatorRejectionToMemory({
          machineId: body.intent.machineId,
          requestId: facilitatorRequestId,
          rawCode: err.code,
          amountUsdg: body.intent.amountUsdg,
          merchantAddress: body.merchantAddress,
          endpoint: "/v1/settle",
        });
      }
      return c.json(
        { status: "failed", error: err.message, code: err.code, requestId: facilitatorRequestId },
        err.httpStatus,
      );
    }
  }

  const sentinelEval = await evaluatePaymentAttempt({
    machineId: body.intent.machineId,
    machineAccount: preCheck?.account ?? body.machineAccount,
    operator: preCheck?.operator,
    amountUsdg: BigInt(body.intent.amountUsdg),
    recipient: body.merchantAddress ?? "0x0000000000000000000000000000000000000000",
    dailyCap: preCheck?.dailyCap,
    dailySpent: preCheck?.dailySpent,
  });

  if (sentinelEval.action === "freeze" || sentinelEval.action === "hold") {
    recordPaymentRejection(body.intent.machineId, sentinelEval.ruleCode ?? "SENTINEL_HOLD");
    await recordFacilitatorRejectionToMemory({
      machineId: body.intent.machineId,
      requestId: facilitatorRequestId,
      rawCode: "SENTINEL_HOLD",
      amountUsdg: body.intent.amountUsdg,
      merchantAddress: body.merchantAddress,
      endpoint: "/v1/settle",
    });
    return c.json(
      {
        status: "failed",
        error: `Blocked by Sentinel autonomous watchdog (${sentinelEval.ruleCode}): ${sentinelEval.details}`,
        code: "SENTINEL_HOLD",
        requestId: facilitatorRequestId,
        sentinel: sentinelEval,
      },
      403,
    );
  }

  // 4. Execute the settlement & record the nonce
  try {
    const settlement = await executePaymentSettlement({
      intent: {
        machineId: body.intent.machineId,
        resource: body.intent.resource,
        amountUsdg: BigInt(body.intent.amountUsdg),
        nonce: nonceBigInt,
        deadline: BigInt(body.intent.deadline),
      },
      signature: body.signature,
      signerAddress: verifyResult.recoveredAddress,
      verifyingContract: defaultRouter,
      rail: body.rail,
      machineAccount: body.machineAccount,
      merchantAddress:
        body.merchantAddress ?? (process.env.FACILITATOR_MERCHANT_ADDRESS as Address),
      txHash: body.txHash,
    });

    clearPaymentRejections(body.intent.machineId);

    return c.json({
      status: settlement.status,
      resource: body.intent.resource,
      amountUsdg: body.intent.amountUsdg,
      facilitatorFee: settlement.facilitatorFee,
      netMerchantAmount: settlement.netMerchantAmount,
      txHash: settlement.txHash,
      accessToken: settlement.accessToken,
      onChain: settlement.onChain,
      mock: settlement.mock,
      rail: settlement.rail,
      userOp: settlement.userOp,
      remainingDailyCap: settlement.remainingDailyCap,
    });
  } catch (err) {
    if (err instanceof SettlementError) {
      if (
        err.code === "CAP_EXCEEDED_PER_TX" ||
        err.code === "CAP_EXCEEDED_DAILY" ||
        err.code === "MACHINE_FROZEN" ||
        err.code === "FLEET_FROZEN" ||
        err.code === "SENTINEL_HOLD" ||
        err.code === "BUNDLER_REJECTED"
      ) {
        const bundlerFreeze =
          err.code === "BUNDLER_REJECTED" && /frozen|machinefrozen|fleetfrozen/i.test(err.message);
        await recordFacilitatorRejectionToMemory({
          machineId: body.intent.machineId,
          requestId: facilitatorRequestId,
          rawCode: bundlerFreeze ? "MachineFrozen" : err.code,
          amountUsdg: body.intent.amountUsdg,
          merchantAddress: body.merchantAddress,
          endpoint: "/v1/settle:bundler",
        });
      }
      if (body.intent?.machineId && nonceBigInt) {
        await recordSettledPaymentNonce(body.intent.machineId, nonceBigInt, {
          recipient: body.merchantAddress,
          amount: BigInt(body.intent.amountUsdg || "0"),
          status:
            err.code === "MACHINE_FROZEN" || err.code === "FLEET_FROZEN"
              ? "blocked_by_kill_switch"
              : "blocked_by_policy",
        });
      }
      return c.json(
        { status: "failed", error: err.message, code: err.code, requestId: facilitatorRequestId },
        err.httpStatus,
      );
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("NONCE_REPLAYED")) {
      return c.json(
        {
          status: "failed",
          error: "Payment nonce has already been settled (Replay Attack defeated)",
          code: "NONCE_REPLAYED",
        },
        409,
      );
    }
    return c.json({ status: "failed", error: msg }, 500);
  }
});

export default facilitatorRoute;
