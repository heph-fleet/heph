import { beforeEach, describe, expect, it } from "bun:test";
import { keccak256, toBytes } from "viem";
import { ANAMNESIS_EVENT_TYPE, canonicalizeJson } from "@heph/anamnesis";
import {
  clearInMemoryOutbox,
  getInMemoryOutbox,
  normalizeRejectionReason,
  recordFacilitatorRejectionToMemory,
  recordSentinelTriggerToMemory,
} from "../src/services/memory-outbox";

describe("Anamnesis Memory Outbox Ingestion Hooks", () => {
  beforeEach(() => {
    clearInMemoryOutbox();
  });

  it("maps internal settlement error codes to canonical MVP rejection reasons", () => {
    expect(normalizeRejectionReason("CAP_EXCEEDED_DAILY")).toBe("DailyCapExceeded");
    expect(normalizeRejectionReason("CAP_EXCEEDED_PER_TX")).toBe("PerSwapCapExceeded");
    expect(normalizeRejectionReason("MACHINE_FROZEN")).toBe("MachineFrozen");
    expect(normalizeRejectionReason("FLEET_FROZEN")).toBe("MachineFrozen");
    expect(normalizeRejectionReason("SENTINEL_HOLD")).toBe("SENTINEL_HOLD");
    expect(normalizeRejectionReason("BUNDLER_REJECTED")).toBe("BundlerRejected");
  });

  it("enqueues PAYMENT_REJECTED with deterministic requestId sourceRef", async () => {
    const reqId = "req_test_cap_001";
    const item = await recordFacilitatorRejectionToMemory({
      machineId: "0x3D3E122788F9EF4DF923B71B39FEA1B162BCCC9A97386520290883FEEAF4BC4E",
      requestId: reqId,
      rawCode: "CAP_EXCEEDED_PER_TX",
      amountUsdg: "15000000",
      endpoint: "/v1/charge",
    });

    expect(item.eventType).toBe(ANAMNESIS_EVENT_TYPE.PAYMENT_REJECTED);
    expect(item.eventName).toBe("PAYMENT_REJECTED");
    expect(item.sourceRef).toBe(keccak256(toBytes(reqId)));
    expect(item.payload.reason).toBe("PerSwapCapExceeded");
    expect(item.payload.requestId).toBe(reqId);
    expect(item.txHash).toBeNull();

    const buffered = getInMemoryOutbox();
    expect(buffered).toHaveLength(1);
    expect(buffered[0].sourceRef).toBe(item.sourceRef);
  });

  it("enqueues SENTINEL_TRIGGER with canonical decisionInputHash", async () => {
    const triggerId = "snt_test_spike_001";
    const evidence = { countInWindow: 15, maxRequests: 10, windowSec: 60 };
    const threshold = { maxRequests: 10, windowSec: 60 };

    const item = await recordSentinelTriggerToMemory({
      triggerId,
      machineId: "0x4af66fd69d3953f6e8c829f0c2d4e3f01dc5ad8c4c359297aa2dc6f2be9e6d4e",
      ruleCode: "RATE_SPIKE",
      mode: "freeze",
      measuredValue: evidence,
      threshold,
      details: "Rate spike detected: 15 attempts in 60s",
      evidence,
      txHash: "0xfb4341cb00a206e3cc25f3d60060d97115fedb362515ae65f211f3a1c15781e6",
    });

    const expectedHash = keccak256(
      toBytes(
        canonicalizeJson({
          rule: "RATE_SPIKE",
          measuredValue: evidence,
          threshold,
          evidence,
          ruleVersion: "sentinel-v1.5",
        }),
      ),
    );

    expect(item.eventType).toBe(ANAMNESIS_EVENT_TYPE.SENTINEL_TRIGGER);
    expect(item.payload.decisionInputHash).toBe(expectedHash);
    expect(item.payload.mode).toBe("freeze");
    expect(item.txHash).toBe("0xfb4341cb00a206e3cc25f3d60060d97115fedb362515ae65f211f3a1c15781e6");
  });
});
