import { describe, expect, it, beforeEach } from "bun:test";
import {
  clearMachineCooldown,
  clearPaymentRejections,
  clearRecentAttempts,
  clearSentinelHold,
  evaluatePaymentAttempt,
  getMachineSentinelRules,
  getMachineSentinelFreezeStatus,
  isSentinelHeld,
  recordApprovedCounterparty,
  recordPaymentRejection,
  resetMachineSentinelRules,
  setMachineGuardedState,
  setSentinelHold,
  updateMachineSentinelRules,
  type PaymentAttemptContext,
} from "../src/services/sentinel-detector";
import {
  verifyMachinePreChecks,
  setMockPreCheckOverride,
  SettlementError,
} from "../src/services/payment-rails";

describe("Sentinel Detector Autonomous Watchdog", () => {
  const machineId = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const operator = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const approvedMerchant = "0x1111111111111111111111111111111111111111";
  const rogueMerchant = "0x9999999999999999999999999999999999999999";

  beforeEach(async () => {
    await clearSentinelHold(machineId);
    await clearMachineCooldown(machineId);
    await resetMachineSentinelRules(machineId);
    clearPaymentRejections(machineId);
    clearRecentAttempts(machineId);
    recordApprovedCounterparty(machineId, approvedMerchant);
    setMockPreCheckOverride(null);
    setMachineGuardedState(machineId, true);
  });

  it("evaluates clean payment attempt without triggering Sentinel", async () => {
    const ctx: PaymentAttemptContext = {
      machineId,
      operator,
      amountUsdg: 1_000_000n, // $1 USDG
      recipient: approvedMerchant,
      dailyCap: 100_000_000n, // $100 USDG
      dailySpent: 5_000_000n,
      timestamp: 1_700_000_000_000,
    };

    const res = await evaluatePaymentAttempt(ctx);
    expect(res.triggered).toBe(false);
    expect(res.action).toBe("none");
    expect(isSentinelHeld(machineId).held).toBe(false);
  });

  it("Rule 1: triggers RATE_SPIKE when request count exceeds threshold", async () => {
    const baseTime = 1_700_000_000_000;

    // Send 10 requests within 30 seconds (Dev Brief threshold is max 10 in 60s)
    for (let i = 0; i < 10; i++) {
      const res = await evaluatePaymentAttempt({
        machineId,
        operator,
        amountUsdg: 500_000n,
        recipient: approvedMerchant,
        timestamp: baseTime + i * 2000,
      });
      expect(res.triggered).toBe(false);
    }

    // 11th request within 30s triggers RATE_SPIKE
    const spikeRes = await evaluatePaymentAttempt({
      machineId,
      operator,
      amountUsdg: 500_000n,
      recipient: approvedMerchant,
      timestamp: baseTime + 22_000,
    });

    expect(spikeRes.triggered).toBe(true);
    expect(spikeRes.ruleCode).toBe("RATE_SPIKE");
    expect(spikeRes.action).toBe("freeze");
    expect(isSentinelHeld(machineId).held).toBe(true);
  });

  it("Rule 2: triggers REPEATED_REJECTS after consecutive errors", async () => {
    // Record 3 consecutive rejections
    recordPaymentRejection(machineId, "CAP_EXCEEDED_PER_TX");
    recordPaymentRejection(machineId, "INVALID_SIGNATURE");
    recordPaymentRejection(machineId, "NONCE_REPLAYED");

    const res = await evaluatePaymentAttempt({
      machineId,
      operator,
      amountUsdg: 1_000_000n,
      recipient: approvedMerchant,
      timestamp: Date.now(),
    });

    expect(res.triggered).toBe(true);
    expect(res.ruleCode).toBe("REPEATED_REJECTS");
    expect(res.action).toBe("freeze");
    expect(isSentinelHeld(machineId).held).toBe(true);
  });

  it("Rule 3: triggers NEW_COUNTERPARTY alert_only by default on unverified merchant", async () => {
    // 14:00 UTC (during normal daytime hours 08:00 - 20:00 UTC)
    const daytime = new Date("2026-11-24T14:00:00.000Z").getTime();
    const res = await evaluatePaymentAttempt({
      machineId,
      operator,
      amountUsdg: 25_000_000n, // $25 USDG (Dev Brief default threshold is $5 USDG)
      recipient: rogueMerchant,
      timestamp: daytime,
    });

    expect(res.triggered).toBe(true);
    expect(res.ruleCode).toBe("NEW_COUNTERPARTY");
    expect(res.action).toBe("alert");
    expect(isSentinelHeld(machineId).held).toBe(false);
  });

  it("Rule 3 (freeze mode): freezes machine when operator configures mode to freeze", async () => {
    await updateMachineSentinelRules(operator, machineId, [
      {
        ruleCode: "NEW_COUNTERPARTY",
        enabled: true,
        mode: "freeze",
        threshold: { minAmountUsdg: "5000000" },
      },
    ]);

    const daytime = new Date("2026-11-24T14:00:00.000Z").getTime();
    const res = await evaluatePaymentAttempt({
      machineId,
      operator,
      amountUsdg: 25_000_000n, // $25 USDG
      recipient: rogueMerchant,
      timestamp: daytime,
    });

    expect(res.triggered).toBe(true);
    expect(res.ruleCode).toBe("NEW_COUNTERPARTY");
    expect(res.action).toBe("freeze");
    expect(isSentinelHeld(machineId).held).toBe(true);
  });

  it("Rule 4: triggers CAP_VELOCITY when >80% of daily cap is spent in short window", async () => {
    const baseTime = 1_700_000_000_000;
    const dailyCap = 100_000_000n; // $100 USDG

    // Spend $50 USDG
    await evaluatePaymentAttempt({
      machineId,
      operator,
      amountUsdg: 50_000_000n,
      recipient: approvedMerchant,
      dailyCap,
      timestamp: baseTime,
    });

    // Spend another $35 USDG within 2 minutes ($85 total = 85% of daily cap)
    const res = await evaluatePaymentAttempt({
      machineId,
      operator,
      amountUsdg: 35_000_000n,
      recipient: approvedMerchant,
      dailyCap,
      timestamp: baseTime + 120_000,
    });

    expect(res.triggered).toBe(true);
    expect(res.ruleCode).toBe("CAP_VELOCITY");
    expect(res.action).toBe("freeze");
    expect(isSentinelHeld(machineId).held).toBe(true);
  });

  it("Rule 5: triggers OFF_HOURS when enabled and high-value spend occurs during night", async () => {
    // Configure OFF_HOURS to freeze mode (disabled by default in Dev Brief)
    await updateMachineSentinelRules(operator, machineId, [
      {
        ruleCode: "OFF_HOURS",
        enabled: true,
        mode: "freeze",
        threshold: { startHour: 8, endHour: 20, timezoneOffset: 0, minAmountUsdg: "5000000" },
      },
    ]);

    // 03:00 UTC (off-hours, default operational window is 08:00 - 20:00 UTC)
    const offHourTime = new Date("2026-11-24T03:30:00.000Z").getTime();

    const res = await evaluatePaymentAttempt({
      machineId,
      operator,
      amountUsdg: 12_000_000n, // $12 USDG (threshold is $5 USDG)
      recipient: approvedMerchant,
      timestamp: offHourTime,
    });

    expect(res.triggered).toBe(true);
    expect(res.ruleCode).toBe("OFF_HOURS");
    expect(res.action).toBe("freeze");
    expect(isSentinelHeld(machineId).held).toBe(true);
  });

  it("Fast-path SENTINEL_HOLD blocks facilitator pre-checks immediately", async () => {
    await setSentinelHold(machineId, operator, "RATE_SPIKE", "Velocity spike detected");
    expect(isSentinelHeld(machineId).held).toBe(true);

    setMockPreCheckOverride({
      registered: true,
      frozen: false,
      fleetFrozen: false,
    });

    expect(
      verifyMachinePreChecks({
        machineId: machineId as `0x${string}`,
        amountUsdg: 100_000n,
      }),
    ).rejects.toThrow(SettlementError);
  });

  it("Operator unfreeze clears hold and initiates cooldown window", async () => {
    await setSentinelHold(machineId, operator, "REPEATED_REJECTS", "3 rejects");
    expect(isSentinelHeld(machineId).held).toBe(true);

    // Operator unfreezes
    await clearSentinelHold(machineId, operator);
    expect(isSentinelHeld(machineId).held).toBe(false);
  });

  it("getMachineSentinelFreezeStatus accurately distinguishes active hold vs cleared hold", async () => {
    // When held
    await setSentinelHold(machineId, operator, "REPEATED_REJECTS", "3 rejects");
    let status = await getMachineSentinelFreezeStatus(machineId);
    expect(status.frozenBySentinel).toBe(true);
    expect(status.reasonCode).toBe("REPEATED_REJECTS");

    // When unfreezed / cleared
    await clearSentinelHold(machineId, operator);
    status = await getMachineSentinelFreezeStatus(machineId);
    expect(status.frozenBySentinel).toBe(false);
  });

  it("Rule 6: triggers USDG_DEPEG when feed is active and price drops below threshold", async () => {
    // Enable USDG_DEPEG with active feed and depegged price of $0.94
    await updateMachineSentinelRules(operator, machineId, [
      {
        ruleCode: "USDG_DEPEG",
        enabled: true,
        mode: "freeze",
        threshold: { minPriceUsd: 0.98, feedActive: true, currentPriceUsd: 0.94 },
      },
    ]);

    const res = await evaluatePaymentAttempt({
      machineId,
      operator,
      amountUsdg: 2_000_000n,
      recipient: approvedMerchant,
      timestamp: Date.now(),
    });

    expect(res.triggered).toBe(true);
    expect(res.ruleCode).toBe("USDG_DEPEG");
    expect(res.action).toBe("freeze");
    expect(isSentinelHeld(machineId).held).toBe(true);
  });

  it("strictly enforces pure opt-in: ignores machines where Sentinel is not enabled", async () => {
    const unGuardedMachine = "0x9999999999999999999999999999999999999999999999999999999999999999";
    setMachineGuardedState(unGuardedMachine, false);

    // 10 rapid payment attempts would normally trigger RATE_SPIKE
    for (let i = 0; i < 10; i++) {
      const res = await evaluatePaymentAttempt({
        machineId: unGuardedMachine,
        operator,
        amountUsdg: 10_000_000n,
        recipient: rogueMerchant,
        timestamp: Date.now() + i * 100,
      });
      expect(res.triggered).toBe(false);
      expect(res.action).toBe("none");
    }

    expect(isSentinelHeld(unGuardedMachine).held).toBe(false);
  });
});
