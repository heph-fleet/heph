import type { Hex } from "viem";

/** Record structure version in HEPH Anamnesis v1.6. */
export const ANAMNESIS_RECORD_VERSION = 1 as const;

/** Evidence strength level codes (MVP v1.6 only uses ENFORCED). */
export const EVIDENCE_LEVEL = {
  ENFORCED: 1,
  ATTESTED: 2,
  REPORTED: 3,
} as const;

export type EvidenceLevel = (typeof EVIDENCE_LEVEL)[keyof typeof EVIDENCE_LEVEL];

/** Canonical MVP event type codes (Brief section 5.2). */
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
};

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
