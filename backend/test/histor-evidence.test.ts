import { describe, expect, it } from "bun:test";
import {
  ANAMNESIS_EVENT_TYPE,
  ATTESTED_EVENT_TYPES,
  EVENT_NAME_BY_CODE,
  EVIDENCE_LEVEL,
  evidenceForEventType,
  evidenceLabel,
  verifyMemoryChain,
  type AnamnesisEventTypeCode,
  type VerifiableRecordProofBundle,
} from "@heph/anamnesis";
import type { Hex } from "viem";
import {
  appendMemoryRecords,
  createInMemoryWriterStore,
  type NormalizedMemoryCandidate,
  type StoredMemoryRecord,
} from "../src/services/memory-writer";

const MACHINE = `0x${"ab".repeat(32)}` as Hex;

function candidate(type: AnamnesisEventTypeCode, n: number): NormalizedMemoryCandidate {
  return {
    machineId: MACHINE,
    timestamp: 1_795_000_000 + n,
    type,
    sourceRef: `0x${n.toString(16).padStart(64, "0")}` as Hex,
    payload: { n },
    summary: `event ${n}`,
    txHash: null,
    logIndex: null,
    blockNumber: null,
  };
}

function toBundles(
  records: StoredMemoryRecord[],
  salts: ReturnType<typeof createInMemoryWriterStore>["salts"],
): VerifiableRecordProofBundle[] {
  return records.map((record) => {
    const secret = salts.get(record.id);
    return {
      record: {
        ...record,
        evidence: evidenceLabel(record.evidence),
        canonicalPayload: JSON.parse(secret?.canonicalPayload ?? "null"),
        rawCanonicalJson: secret?.canonicalPayload ?? null,
        salt: secret?.salt ?? null,
        shredded: false,
        epoch: null,
      },
      recordProof: [],
      machineLeaf: null,
      epochProof: [],
      epoch: null,
    } as unknown as VerifiableRecordProofBundle;
  });
}

async function appendMixedChain() {
  const store = createInMemoryWriterStore();
  await appendMemoryRecords(store, [
    candidate(ANAMNESIS_EVENT_TYPE.PAYMENT_SETTLED, 1),
    candidate(ANAMNESIS_EVENT_TYPE.FIRMWARE_REPORTED, 2),
    candidate(ANAMNESIS_EVENT_TYPE.HEALTH_REPORT, 3),
    candidate(ANAMNESIS_EVENT_TYPE.WITNESS_REJECTED, 4),
  ]);
  return store;
}

const unanchored = {
  rootProvider: { getEpochRoot: async () => null },
  allowUnanchored: true,
};

describe("Histor evidence levels", () => {
  it("adds the v1.7 event types without renumbering v1.6", () => {
    expect(ANAMNESIS_EVENT_TYPE.CORRECTION).toBe(10);
    expect(EVENT_NAME_BY_CODE[11]).toBe("FIRMWARE_REPORTED");
    expect(EVENT_NAME_BY_CODE[12]).toBe("HEALTH_REPORT");
    expect(EVENT_NAME_BY_CODE[13]).toBe("WITNESS_KEY_REGISTERED");
    expect(EVENT_NAME_BY_CODE[14]).toBe("WITNESS_REJECTED");
  });

  it("marks only signed testimony as attested", () => {
    // 11, 12: the machine's witness key. 15: a vendor enclave's receipt; 16: one that failed.
    expect([...ATTESTED_EVENT_TYPES].sort((a, b) => a - b)).toEqual([11, 12, 15]);
    for (const code of Object.values(ANAMNESIS_EVENT_TYPE)) {
      const expected = [11, 12, 15].includes(code)
        ? "attested"
        : code === 16
          ? "reported"
          : "enforced";
      expect(evidenceLabel(evidenceForEventType(code))).toBe(expected);
    }
  });

  it("never labels an unrecognized evidence code as enforced", () => {
    expect(evidenceLabel(0)).toBe("unknown");
    expect(evidenceLabel(99)).toBe("unknown");
    expect(evidenceLabel(null)).toBe("unknown");
    expect(evidenceLabel(Number.NaN)).toBe("unknown");
  });

  it("derives evidence from the type and ignores any value supplied by the caller", async () => {
    const store = createInMemoryWriterStore();
    const forged = {
      ...candidate(ANAMNESIS_EVENT_TYPE.HEALTH_REPORT, 9),
      evidence: EVIDENCE_LEVEL.ENFORCED,
    };
    await appendMemoryRecords(store, [forged]);
    expect(store.records[0].evidence).toBe(EVIDENCE_LEVEL.ATTESTED);
  });

  it("keeps enforced and attested records in one verifiable chain", async () => {
    const store = await appendMixedChain();
    expect(store.records.map((r) => r.evidence)).toEqual([1, 2, 2, 1]);

    const report = await verifyMemoryChain(toBundles(store.records, store.salts), unanchored);
    expect(report.reason).toBeNull();
    expect(report.status).toBe("VALID");
    expect(report.totalRecords).toBe(4);
  });

  it("detects an attested record that is relabelled as enforced", async () => {
    const store = await appendMixedChain();
    const bundles = toBundles(store.records, store.salts);
    bundles[2].record.evidence = "enforced";

    const report = await verifyMemoryChain(bundles, unanchored);
    expect(report.status).toBe("INVALID");
    expect(report.firstInvalidSeq).toBe(3);
  });
});
