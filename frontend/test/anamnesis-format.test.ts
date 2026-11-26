import { describe, expect, it } from "bun:test";
import {
  ANAMNESIS_EVENT_TYPE,
  EVIDENCE_LEVEL,
  SortedMerkleTree,
  ZERO_BYTES32,
  canonicalizeJson,
  computeMachineLeaf,
  computePayloadHash,
  computeRecordHash,
} from "@heph/anamnesis";
import type { Hex } from "viem";
import {
  ANAMNESIS_EVENT_FILTERS,
  FINALITY_LADDER_STAGES,
  getEventTypeAccent,
  getFinalityStageIndex,
  isUrgentEventType,
  resolveAnamnesisRpcConfig,
  verifyJsonlProofsInBrowser,
  verifySingleBundleInBrowser,
} from "../src/lib/anamnesis-verify";
import type { MemoryProofBundleResponse } from "../src/lib/api";

describe("Anamnesis frontend verification helpers", () => {
  it("recognizes all 4 finality ladder stages and urgent event types", () => {
    expect(FINALITY_LADDER_STAGES).toEqual(["Recorded", "Anchored", "Posted to Ethereum", "Final"]);
    expect(getFinalityStageIndex("Recorded")).toBe(0);
    expect(getFinalityStageIndex("Anchored")).toBe(1);
    expect(getFinalityStageIndex("Posted to Ethereum")).toBe(2);
    expect(getFinalityStageIndex("Final")).toBe(3);

    expect(isUrgentEventType("FROZEN")).toBe(true);
    expect(isUrgentEventType("POLICY_UPDATED")).toBe(true);
    expect(isUrgentEventType("SENTINEL_TRIGGER")).toBe(true);
    expect(isUrgentEventType("UNFROZEN")).toBe(false);
    expect(isUrgentEventType("PAYMENT_SETTLED")).toBe(false);
    expect(ANAMNESIS_EVENT_FILTERS).toContain("ALL");
    expect(ANAMNESIS_EVENT_FILTERS).toContain("SENTINEL_TRIGGER");
    expect(getEventTypeAccent("FROZEN").color).toBe("var(--bad)");
  });

  it("resolves active chain RPC config cleanly", () => {
    const cfg = resolveAnamnesisRpcConfig({});
    expect(cfg.chainId).toBeGreaterThan(0);
    expect(cfg.rpcUrl.startsWith("http")).toBe(true);
    expect(cfg.explorerUrl.startsWith("http")).toBe(true);
  });

  it("verifies unanchored JSONL export bundles in browser helper and detects tampering", async () => {
    const machineId = ("0x" + "11".repeat(32)) as Hex;
    const salt = ("0x" + "22".repeat(32)) as Hex;
    const sourceRef = ("0x" + "33".repeat(32)) as Hex;
    const payload = { amountUsdg: "1500000", rule: "ok" };
    const canonical = canonicalizeJson(payload);
    const payloadHash = computePayloadHash(salt, canonical);
    const recordHash = computeRecordHash({
      version: 1,
      machineId,
      seq: 1n,
      timestamp: 1764000000n,
      type: ANAMNESIS_EVENT_TYPE.PAYMENT_SETTLED,
      evidence: EVIDENCE_LEVEL.ENFORCED,
      payloadHash,
      sourceRef,
      prevHash: ZERO_BYTES32,
    });

    // Build tree helpers to ensure compatibility checks pass
    const recTree = new SortedMerkleTree([recordHash]);
    const leaf = computeMachineLeaf({
      machineId,
      fromSeq: 1,
      toSeq: 1,
      machineRoot: recTree.root,
      lastRecordHash: recordHash,
    });
    expect(leaf.startsWith("0x")).toBe(true);

    const bundle = {
      record: {
        version: 1,
        machineId,
        seq: 1,
        timestamp: 1764000000,
        type: ANAMNESIS_EVENT_TYPE.PAYMENT_SETTLED,
        typeName: "PAYMENT_SETTLED",
        evidence: "enforced",
        payloadHash,
        sourceRef,
        prevHash: ZERO_BYTES32,
        recordHash,
        canonicalPayload: payload,
        salt,
        shredded: false,
      },
      recordProof: [],
      machineLeaf: null,
      epochProof: [],
      epoch: null,
    };

    const validRes = await verifyJsonlProofsInBrowser({
      jsonlText: JSON.stringify(bundle),
      allowUnanchored: true,
    });
    expect(validRes.report.status).toBe("VALID");
    expect(validRes.report.totalRecords).toBe(1);

    const tampered = structuredClone(bundle);
    tampered.record.canonicalPayload.amountUsdg = "9999999";
    const badRes = await verifyJsonlProofsInBrowser({
      jsonlText: JSON.stringify(tampered),
      allowUnanchored: true,
    });
    expect(badRes.report.status).toBe("INVALID");
    expect(badRes.report.failureCode).toBe("HASH_MISMATCH");

    // Single proof modal verification for seq >= 2 with non-zero prevHash must succeed
    const seq2Payload = { amountUsdg: "2500000", rule: "ok" };
    const seq2PayloadHash = computePayloadHash(salt, canonicalizeJson(seq2Payload));
    const seq2RecordHash = computeRecordHash({
      version: 1,
      machineId,
      seq: 2n,
      timestamp: 1764000060n,
      type: ANAMNESIS_EVENT_TYPE.PAYMENT_SETTLED,
      evidence: EVIDENCE_LEVEL.ENFORCED,
      payloadHash: seq2PayloadHash,
      sourceRef: ("0x" + "44".repeat(32)) as Hex,
      prevHash: recordHash,
    });
    const seq2Bundle: MemoryProofBundleResponse = {
      record: {
        version: 1,
        machineId,
        seq: 2,
        timestamp: 1764000060,
        type: ANAMNESIS_EVENT_TYPE.PAYMENT_SETTLED,
        typeName: "PAYMENT_SETTLED",
        evidence: "enforced",
        finality: "Recorded",
        epoch: null,
        txHash: null,
        anchorTxHash: null,
        payloadHash: seq2PayloadHash,
        sourceRef: ("0x" + "44".repeat(32)) as Hex,
        prevHash: recordHash,
        recordHash: seq2RecordHash,
        canonicalPayload: seq2Payload,
        rawCanonicalJson: canonicalizeJson(seq2Payload),
        salt,
        shredded: false,
        summary: "Paid $2.50 USDG",
        logIndex: null,
        blockNumber: null,
      },
      prevChain: { prevSeq: 1, prevHash: recordHash },
      recordProof: [],
      machineLeaf: null,
      epochProof: [],
      epoch: null,
      contract: { chainId: 46630, address: null },
    };

    const singleSeq2 = await verifySingleBundleInBrowser(seq2Bundle);
    expect(singleSeq2.report.status).toBe("VALID");
    expect(singleSeq2.report.summary).toContain("seq #2");
  });
});
