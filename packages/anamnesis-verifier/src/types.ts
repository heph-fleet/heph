import type { Hex } from "viem";

/** Record structure version in HEPH Anamnesis v1.6. */
export const ANAMNESIS_RECORD_VERSION = 1 as const;

/**
 * Evidence strength level codes.
 * ENFORCED: derived from contract logs or enforced by HEPH services.
 * ATTESTED: a statement signed by the machine's own witness key (HEPH v1.7 Histor), or by a
 * vendor's attested enclave (VENDOR_RECEIPT).
 * REPORTED: something HEPH observed that proves nothing about the content.
 */
export const EVIDENCE_LEVEL = {
  ENFORCED: 1,
  ATTESTED: 2,
  REPORTED: 3,
} as const;

export type EvidenceLevel = (typeof EVIDENCE_LEVEL)[keyof typeof EVIDENCE_LEVEL];

/** Canonical event type codes (v1.6: 1-10, v1.7 Histor: 11-14, v2.0 Bazaar: 17-20, v2.1 Hire: 21-26). */
export const ANAMNESIS_EVENT_TYPE = {
  REGISTERED: 1,
  POLICY_UPDATED: 2,
  PAYMENT_SETTLED: 3,
  PAYMENT_REJECTED: 4,
  FROZEN: 5,
  UNFROZEN: 6,
  SENTINEL_TRIGGER: 7,
  SWEPT: 8,
  PASSPORT_SYNCED: 9,
  CORRECTION: 10,
  FIRMWARE_REPORTED: 11,
  HEALTH_REPORT: 12,
  WITNESS_KEY_REGISTERED: 13,
  WITNESS_REJECTED: 14,
  VENDOR_RECEIPT: 15,
  VENDOR_RECEIPT_INVALID: 16,
  VENDOR_ENABLED: 17,
  VENDOR_UPDATED: 18,
  VENDOR_DISABLED: 19,
  VENDOR_PURCHASE: 20,
  JOB_FUNDED: 21,
  JOB_DELIVERED: 22,
  JOB_RELEASED: 23,
  JOB_REFUNDED: 24,
  JOB_DISPUTED: 25,
  JOB_RESOLVED: 26,
} as const;

export type AnamnesisEventTypeCode =
  (typeof ANAMNESIS_EVENT_TYPE)[keyof typeof ANAMNESIS_EVENT_TYPE];

export type AnamnesisEventTypeName = keyof typeof ANAMNESIS_EVENT_TYPE;

export const EVENT_NAME_BY_CODE: Record<AnamnesisEventTypeCode, AnamnesisEventTypeName> = {
  1: "REGISTERED",
  2: "POLICY_UPDATED",
  3: "PAYMENT_SETTLED",
  4: "PAYMENT_REJECTED",
  5: "FROZEN",
  6: "UNFROZEN",
  7: "SENTINEL_TRIGGER",
  8: "SWEPT",
  9: "PASSPORT_SYNCED",
  10: "CORRECTION",
  11: "FIRMWARE_REPORTED",
  12: "HEALTH_REPORT",
  13: "WITNESS_KEY_REGISTERED",
  14: "WITNESS_REJECTED",
  15: "VENDOR_RECEIPT",
  16: "VENDOR_RECEIPT_INVALID",
  17: "VENDOR_ENABLED",
  18: "VENDOR_UPDATED",
  19: "VENDOR_DISABLED",
  20: "VENDOR_PURCHASE",
  21: "JOB_FUNDED",
  22: "JOB_DELIVERED",
  23: "JOB_RELEASED",
  24: "JOB_REFUNDED",
  25: "JOB_DISPUTED",
  26: "JOB_RESOLVED",
};

/**
 * Event types that carry signed testimony: the machine's own, or a vendor enclave's. Only
 * these may be ATTESTED, so testimony can never pose as, or replace, an enforced fact.
 */
export const ATTESTED_EVENT_TYPES: ReadonlySet<number> = new Set<number>([
  ANAMNESIS_EVENT_TYPE.FIRMWARE_REPORTED,
  ANAMNESIS_EVENT_TYPE.HEALTH_REPORT,
  ANAMNESIS_EVENT_TYPE.VENDOR_RECEIPT,
]);

/** The evidence level is derived from the event type; callers cannot choose it. */
export function evidenceForEventType(type: AnamnesisEventTypeCode): EvidenceLevel {
  if (type === ANAMNESIS_EVENT_TYPE.VENDOR_RECEIPT_INVALID) return EVIDENCE_LEVEL.REPORTED;
  return ATTESTED_EVENT_TYPES.has(type) ? EVIDENCE_LEVEL.ATTESTED : EVIDENCE_LEVEL.ENFORCED;
}

export type EvidenceLabel = "enforced" | "attested" | "reported" | "unknown";

/** Human/API label for a stored evidence code. Unrecognized values are never shown as enforced. */
export function evidenceLabel(code: number | null | undefined): EvidenceLabel {
  if (code === EVIDENCE_LEVEL.ENFORCED) return "enforced";
  if (code === EVIDENCE_LEVEL.ATTESTED) return "attested";
  if (code === EVIDENCE_LEVEL.REPORTED) return "reported";
  return "unknown";
}

/** Finality ladder stages surfaced by the API and UI (Brief section 5.6). */
export type FinalityStage = "Recorded" | "Anchored" | "Posted to Ethereum" | "Final";

export interface AnamnesisRecordFields {
  version: number;
  machineId: Hex;
  seq: bigint;
  prevHash: Hex;
  timestamp: bigint;
  type: AnamnesisEventTypeCode;
  evidence: EvidenceLevel;
  sourceRef: Hex;
  payloadHash: Hex;
}

export interface MachineMerkleInput {
  machineId: Hex;
  records: Array<{
    seq: bigint;
    recordHash: Hex;
  }>;
}

export interface MachineMerkleBundle {
  machineId: Hex;
  fromSeq: bigint;
  toSeq: bigint;
  machineRoot: Hex;
  lastRecordHash: Hex;
  machineLeaf: Hex;
  proofsBySeq: Record<string, Hex[]>;
}

export interface EpochMerkleBundle {
  epochRoot: Hex;
  machineCount: number;
  recordCount: number;
  machines: MachineMerkleBundle[];
  proofsByMachineId: Record<string, Hex[]>;
}

/** Proof bundle format returned by `GET /v1/memory/:machineId/:seq/proof` and JSONL exports. */
export interface VerifiableRecordProofBundle {
  record: {
    version: number;
    machineId: string;
    seq: number;
    prevHash: string;
    recordHash: string;
    timestamp: number;
    type: number;
    typeName?: string;
    evidence: number | string;
    sourceRef: string;
    payloadHash: string;
    canonicalPayload: Record<string, unknown> | null;
    rawCanonicalJson?: string | null;
    salt: string | null;
    shredded?: boolean;
    txHash: string | null;
    logIndex: number | null;
    blockNumber?: number | null;
    epoch: number | null;
  };
  prevChain?: {
    prevSeq: number | null;
    prevHash: string;
  };
  recordProof: string[];
  machineLeaf: {
    machineId: string;
    fromSeq: number;
    toSeq: number;
    machineRoot: string;
    lastRecordHash: string;
    leafHash?: string;
  } | null;
  epochProof: string[];
  epoch: {
    epoch: number;
    root: string;
    prevRoot: string;
    machineCount?: number;
    recordCount?: number;
    txHash?: string | null;
    anchoredAt?: number | null;
  } | null;
  contract?: {
    chainId: number;
    address: string | null;
  };
}

export type VerificationFailureCode =
  | "EMPTY_HISTORY"
  | "GAP_DETECTED"
  | "BROKEN_CHAIN"
  | "HASH_MISMATCH"
  | "SHRED_UNVERIFIED"
  | "MERKLE_PROOF_INVALID"
  | "EPOCH_ROOT_MISMATCH"
  | "ONCHAIN_SOURCE_MISMATCH"
  | "MISSING_EPOCH_ROOT";

export interface VerificationReport {
  status: "VALID" | "INVALID";
  machineId: string | null;
  totalRecords: number;
  anchoredRecords: number;
  unanchoredRecords: number;
  erasedSeqs: number[];
  verifiedEpochs: number[];
  checkedOnchainReceipts: number;
  firstInvalidSeq: number | null;
  failureCode: VerificationFailureCode | null;
  reason: string | null;
  summary: string;
}

export interface EpochRootProvider {
  getEpochRoot(epoch: number): Promise<{ root: Hex; prevRoot: Hex } | null>;
}

export interface TxReceiptProvider {
  verifyOnchainLog(params: {
    chainId: number;
    txHash: Hex;
    logIndex: number;
    expectedSourceRef: Hex;
  }): Promise<{ ok: boolean; reason?: string }>;
}
