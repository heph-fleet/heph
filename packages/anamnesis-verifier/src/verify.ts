import { isHex, type Hex } from "viem";
import {
  ZERO_BYTES32,
  canonicalizeJson,
  computeMachineLeaf,
  computeOnchainSourceRef,
  computePayloadHash,
  computeRecordHash,
  verifyMerkleProof,
} from "./crypto";
import {
  ANAMNESIS_EVENT_TYPE,
  EVIDENCE_LEVEL,
  type AnamnesisEventTypeCode,
  type EpochRootProvider,
  type EvidenceLevel,
  type TxReceiptProvider,
  type VerifiableRecordProofBundle,
  type VerificationFailureCode,
  type VerificationReport,
} from "./types";

function normalizeEvidence(raw: number | string): EvidenceLevel {
  if (raw === 1 || raw === "enforced") return EVIDENCE_LEVEL.ENFORCED;
  if (raw === 2 || raw === "attested") return EVIDENCE_LEVEL.ATTESTED;
  if (raw === 3 || raw === "reported") return EVIDENCE_LEVEL.REPORTED;
  return Number(raw) as EvidenceLevel;
}

function failReport(params: {
  machineId: string | null;
  totalRecords: number;
  anchoredRecords: number;
  unanchoredRecords: number;
  erasedSeqs: number[];
  verifiedEpochs: Set<number>;
  checkedOnchainReceipts: number;
  seq: number | null;
  code: VerificationFailureCode;
  reason: string;
}): VerificationReport {
  const prefix =
    params.code === "GAP_DETECTED"
      ? `INVALID: gap at seq ${params.seq}`
      : params.seq !== null
        ? `INVALID at seq ${params.seq}: ${params.reason}`
        : `INVALID: ${params.reason}`;

  return {
    status: "INVALID",
    machineId: params.machineId,
    totalRecords: params.totalRecords,
    anchoredRecords: params.anchoredRecords,
    unanchoredRecords: params.unanchoredRecords,
    erasedSeqs: params.erasedSeqs,
    verifiedEpochs: Array.from(params.verifiedEpochs).sort((a, b) => a - b),
    checkedOnchainReceipts: params.checkedOnchainReceipts,
    firstInvalidSeq: params.seq,
    failureCode: params.code,
    reason: params.reason,
    summary: prefix,
  };
}

/**
 * Parses NDJSON / JSONL export text into an array of proof bundles.
 */
export function parseJsonlProofs(jsonlText: string): VerifiableRecordProofBundle[] {
  const lines = jsonlText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.map((line, idx) => {
    try {
      const parsed = JSON.parse(line) as VerifiableRecordProofBundle;
      if (!parsed || typeof parsed !== "object" || !parsed.record) {
        throw new Error("Missing `record` object");
      }
      return parsed;
    } catch (err) {
      throw new Error(
        `Invalid JSONL at line ${idx + 1}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  });
}

/**
 * Parses offline roots files supporting multiple convenient formats:
 * - `{ data: [{ epoch, root, prevRoot }] }` (`GET /v1/memory/roots` output)
 * - `[{ epoch, root, prevRoot }]`
 * - `{ "1": "0x...", "2": "0x..." }`
 */
export function parseOfflineRoots(rawText: string): Map<number, { root: Hex; prevRoot: Hex }> {
  const parsed = JSON.parse(rawText) as unknown;
  const map = new Map<number, { root: Hex; prevRoot: Hex }>();

  const rows: Array<Record<string, unknown>> = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { data?: unknown }).data)
      ? (parsed as { data: Array<Record<string, unknown>> }).data
      : [];

  if (rows.length > 0) {
    for (const row of rows) {
      const epoch = Number(row.epoch);
      const root = String(row.root ?? "").toLowerCase();
      const prevRoot = String(row.prevRoot ?? row.prev_root ?? ZERO_BYTES32).toLowerCase();
      if (Number.isInteger(epoch) && epoch >= 1 && isHex(root) && root.length === 66) {
        map.set(epoch, {
          root: root as Hex,
          prevRoot: (isHex(prevRoot) && prevRoot.length === 66 ? prevRoot : ZERO_BYTES32) as Hex,
        });
      }
    }
    return map;
  }

  if (parsed && typeof parsed === "object") {
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      const epoch = Number(key);
      if (!Number.isInteger(epoch) || epoch < 1) continue;
      if (typeof val === "string" && isHex(val) && val.length === 66) {
        map.set(epoch, { root: val.toLowerCase() as Hex, prevRoot: ZERO_BYTES32 });
      } else if (val && typeof val === "object") {
        const obj = val as Record<string, unknown>;
        const root = String(obj.root ?? "").toLowerCase();
        const prevRoot = String(obj.prevRoot ?? ZERO_BYTES32).toLowerCase();
        if (isHex(root) && root.length === 66) {
          map.set(epoch, { root: root as Hex, prevRoot: prevRoot as Hex });
        }
      }
    }
  }

  return map;
}

export function createOfflineRootProvider(
  rootsMap: Map<number, { root: Hex; prevRoot: Hex }>,
): EpochRootProvider {
  return {
    async getEpochRoot(epoch: number) {
      return rootsMap.get(epoch) ?? null;
    },
  };
}

async function verifySingleBundleCore(params: {
  bundle: VerifiableRecordProofBundle;
  totalRecords: number;
  anchoredRecords: number;
  unanchoredRecords: number;
  erasedSeqs: number[];
  verifiedEpochs: Set<number>;
  checkedOnchainReceipts: number;
  allowUnanchored: boolean;
  allowShreddedWithoutSiblingCorrection: boolean;
  shreddedTargetsInCorrection: Set<number>;
  fetchTrustedEpochRoot: (ep: number) => Promise<{ root: Hex; prevRoot: Hex } | null>;
  receiptProvider?: TxReceiptProvider;
  defaultChainId: number;
}): Promise<
  | {
      ok: true;
      recomputedRecordHash: Hex;
      anchored: boolean;
      epochNum?: number;
      erased: boolean;
      receiptChecked: boolean;
    }
  | { ok: false; report: VerificationReport }
> {
  const { bundle } = params;
  const rec = bundle.record;
  const machineId = rec.machineId.toLowerCase() as Hex;

  let verifiedPayloadHash: Hex;
  const isShredded = Boolean(rec.shredded) || (rec.canonicalPayload === null && rec.salt === null);

  if (isShredded) {
    const canAcceptShred =
      params.shreddedTargetsInCorrection.has(rec.seq) ||
      (params.allowShreddedWithoutSiblingCorrection && Boolean(rec.shredded));
    if (!canAcceptShred) {
      return {
        ok: false,
        report: failReport({
          machineId,
          totalRecords: params.totalRecords,
          anchoredRecords: params.anchoredRecords,
          unanchoredRecords: params.unanchoredRecords,
          erasedSeqs: params.erasedSeqs,
          verifiedEpochs: params.verifiedEpochs,
          checkedOnchainReceipts: params.checkedOnchainReceipts,
          seq: rec.seq,
          code: "SHRED_UNVERIFIED",
          reason: "Payload missing without a corresponding crypto-shredding CORRECTION record",
        }),
      };
    }
    verifiedPayloadHash = rec.payloadHash.toLowerCase() as Hex;
  } else {
    if (!rec.salt || (!rec.rawCanonicalJson && !rec.canonicalPayload)) {
      return {
        ok: false,
        report: failReport({
          machineId,
          totalRecords: params.totalRecords,
          anchoredRecords: params.anchoredRecords,
          unanchoredRecords: params.unanchoredRecords,
          erasedSeqs: params.erasedSeqs,
          verifiedEpochs: params.verifiedEpochs,
          checkedOnchainReceipts: params.checkedOnchainReceipts,
          seq: rec.seq,
          code: "HASH_MISMATCH",
          reason: "Missing plaintext payload or 32-byte salt required to verify payloadHash",
        }),
      };
    }

    const canonicalText =
      rec.canonicalPayload !== null
        ? canonicalizeJson(rec.canonicalPayload)
        : String(rec.rawCanonicalJson);

    let computedPayloadHash: Hex;
    try {
      computedPayloadHash = computePayloadHash(rec.salt as Hex, canonicalText);
    } catch (err) {
      return {
        ok: false,
        report: failReport({
          machineId,
          totalRecords: params.totalRecords,
          anchoredRecords: params.anchoredRecords,
          unanchoredRecords: params.unanchoredRecords,
          erasedSeqs: params.erasedSeqs,
          verifiedEpochs: params.verifiedEpochs,
          checkedOnchainReceipts: params.checkedOnchainReceipts,
          seq: rec.seq,
          code: "HASH_MISMATCH",
          reason: err instanceof Error ? err.message : "Failed to compute payloadHash",
        }),
      };
    }

    if (computedPayloadHash.toLowerCase() !== rec.payloadHash.toLowerCase()) {
      return {
        ok: false,
        report: failReport({
          machineId,
          totalRecords: params.totalRecords,
          anchoredRecords: params.anchoredRecords,
          unanchoredRecords: params.unanchoredRecords,
          erasedSeqs: params.erasedSeqs,
          verifiedEpochs: params.verifiedEpochs,
          checkedOnchainReceipts: params.checkedOnchainReceipts,
          seq: rec.seq,
          code: "HASH_MISMATCH",
          reason: `Payload hash mismatch at seq ${rec.seq} (payload or salt modified)`,
        }),
      };
    }
    verifiedPayloadHash = computedPayloadHash;
  }

  const recomputedRecordHash = computeRecordHash({
    version: rec.version,
    machineId,
    seq: BigInt(rec.seq),
    prevHash: rec.prevHash.toLowerCase() as Hex,
    timestamp: BigInt(rec.timestamp),
    type: rec.type as AnamnesisEventTypeCode,
    evidence: normalizeEvidence(rec.evidence),
    sourceRef: rec.sourceRef.toLowerCase() as Hex,
    payloadHash: verifiedPayloadHash,
  });

  if (recomputedRecordHash.toLowerCase() !== rec.recordHash.toLowerCase()) {
    return {
      ok: false,
      report: failReport({
        machineId,
        totalRecords: params.totalRecords,
        anchoredRecords: params.anchoredRecords,
        unanchoredRecords: params.unanchoredRecords,
        erasedSeqs: params.erasedSeqs,
        verifiedEpochs: params.verifiedEpochs,
        checkedOnchainReceipts: params.checkedOnchainReceipts,
        seq: rec.seq,
        code: "HASH_MISMATCH",
        reason: `recordHash mismatch (expected ${recomputedRecordHash}, got ${rec.recordHash})`,
      }),
    };
  }

  let receiptChecked = false;
  if (rec.txHash && rec.logIndex !== null && rec.logIndex !== undefined) {
    const chainId = bundle.contract?.chainId ?? params.defaultChainId;
    const expectedSourceRef = computeOnchainSourceRef(chainId, rec.txHash as Hex, rec.logIndex);
    if (expectedSourceRef.toLowerCase() !== rec.sourceRef.toLowerCase()) {
      return {
        ok: false,
        report: failReport({
          machineId,
          totalRecords: params.totalRecords,
          anchoredRecords: params.anchoredRecords,
          unanchoredRecords: params.unanchoredRecords,
          erasedSeqs: params.erasedSeqs,
          verifiedEpochs: params.verifiedEpochs,
          checkedOnchainReceipts: params.checkedOnchainReceipts,
          seq: rec.seq,
          code: "ONCHAIN_SOURCE_MISMATCH",
          reason: `sourceRef does not match chainId=${chainId}, txHash=${rec.txHash}, logIndex=${rec.logIndex}`,
        }),
      };
    }

    if (params.receiptProvider) {
      const receiptVerdict = await params.receiptProvider.verifyOnchainLog({
        chainId,
        txHash: rec.txHash as Hex,
        logIndex: rec.logIndex,
        expectedSourceRef,
      });
      if (!receiptVerdict.ok) {
        return {
          ok: false,
          report: failReport({
            machineId,
            totalRecords: params.totalRecords,
            anchoredRecords: params.anchoredRecords,
            unanchoredRecords: params.unanchoredRecords,
            erasedSeqs: params.erasedSeqs,
            verifiedEpochs: params.verifiedEpochs,
            checkedOnchainReceipts: params.checkedOnchainReceipts,
            seq: rec.seq,
            code: "ONCHAIN_SOURCE_MISMATCH",
            reason: receiptVerdict.reason ?? `On-chain receipt missing log for tx ${rec.txHash}`,
          }),
        };
      }
      receiptChecked = true;
    }
  }

  if (rec.epoch !== null && rec.epoch !== undefined) {
    if (!bundle.machineLeaf || !bundle.epoch) {
      return {
        ok: false,
        report: failReport({
          machineId,
          totalRecords: params.totalRecords,
          anchoredRecords: params.anchoredRecords,
          unanchoredRecords: params.unanchoredRecords,
          erasedSeqs: params.erasedSeqs,
          verifiedEpochs: params.verifiedEpochs,
          checkedOnchainReceipts: params.checkedOnchainReceipts,
          seq: rec.seq,
          code: "MERKLE_PROOF_INVALID",
          reason: `Missing Merkle proof metadata for anchored epoch ${rec.epoch}`,
        }),
      };
    }

    if (rec.seq < bundle.machineLeaf.fromSeq || rec.seq > bundle.machineLeaf.toSeq) {
      return {
        ok: false,
        report: failReport({
          machineId,
          totalRecords: params.totalRecords,
          anchoredRecords: params.anchoredRecords,
          unanchoredRecords: params.unanchoredRecords,
          erasedSeqs: params.erasedSeqs,
          verifiedEpochs: params.verifiedEpochs,
          checkedOnchainReceipts: params.checkedOnchainReceipts,
          seq: rec.seq,
          code: "MERKLE_PROOF_INVALID",
          reason: `Record seq ${rec.seq} outside machineLeaf range [${bundle.machineLeaf.fromSeq}, ${bundle.machineLeaf.toSeq}]`,
        }),
      };
    }

    const recordInMachineOk = verifyMerkleProof(
      bundle.recordProof as Hex[],
      bundle.machineLeaf.machineRoot as Hex,
      recomputedRecordHash,
    );
    if (!recordInMachineOk) {
      return {
        ok: false,
        report: failReport({
          machineId,
          totalRecords: params.totalRecords,
          anchoredRecords: params.anchoredRecords,
          unanchoredRecords: params.unanchoredRecords,
          erasedSeqs: params.erasedSeqs,
          verifiedEpochs: params.verifiedEpochs,
          checkedOnchainReceipts: params.checkedOnchainReceipts,
          seq: rec.seq,
          code: "MERKLE_PROOF_INVALID",
          reason: `Record hash failed Merkle verification against machineRoot`,
        }),
      };
    }

    const recomputedMachineLeaf = computeMachineLeaf({
      machineId,
      fromSeq: BigInt(bundle.machineLeaf.fromSeq),
      toSeq: BigInt(bundle.machineLeaf.toSeq),
      machineRoot: bundle.machineLeaf.machineRoot as Hex,
      lastRecordHash: bundle.machineLeaf.lastRecordHash as Hex,
    });

    const machineInEpochOk = verifyMerkleProof(
      bundle.epochProof as Hex[],
      bundle.epoch.root as Hex,
      recomputedMachineLeaf,
    );
    if (!machineInEpochOk) {
      return {
        ok: false,
        report: failReport({
          machineId,
          totalRecords: params.totalRecords,
          anchoredRecords: params.anchoredRecords,
          unanchoredRecords: params.unanchoredRecords,
          erasedSeqs: params.erasedSeqs,
          verifiedEpochs: params.verifiedEpochs,
          checkedOnchainReceipts: params.checkedOnchainReceipts,
          seq: rec.seq,
          code: "MERKLE_PROOF_INVALID",
          reason: `Machine leaf failed Merkle verification against epochRoot`,
        }),
      };
    }

    const trustedEpoch = await params.fetchTrustedEpochRoot(rec.epoch);
    if (!trustedEpoch || trustedEpoch.root === ZERO_BYTES32) {
      return {
        ok: false,
        report: failReport({
          machineId,
          totalRecords: params.totalRecords,
          anchoredRecords: params.anchoredRecords,
          unanchoredRecords: params.unanchoredRecords,
          erasedSeqs: params.erasedSeqs,
          verifiedEpochs: params.verifiedEpochs,
          checkedOnchainReceipts: params.checkedOnchainReceipts,
          seq: rec.seq,
          code: "MISSING_EPOCH_ROOT",
          reason: `Epoch ${rec.epoch} is not anchored on-chain / missing from trusted roots`,
        }),
      };
    }

    if (trustedEpoch.root.toLowerCase() !== bundle.epoch.root.toLowerCase()) {
      return {
        ok: false,
        report: failReport({
          machineId,
          totalRecords: params.totalRecords,
          anchoredRecords: params.anchoredRecords,
          unanchoredRecords: params.unanchoredRecords,
          erasedSeqs: params.erasedSeqs,
          verifiedEpochs: params.verifiedEpochs,
          checkedOnchainReceipts: params.checkedOnchainReceipts,
          seq: rec.seq,
          code: "EPOCH_ROOT_MISMATCH",
          reason: `Epoch ${rec.epoch} root mismatch vs chain (trusted ${trustedEpoch.root}, api ${bundle.epoch.root})`,
        }),
      };
    }

    return {
      ok: true,
      recomputedRecordHash,
      anchored: true,
      epochNum: rec.epoch,
      erased: isShredded,
      receiptChecked,
    };
  }

  if (!params.allowUnanchored) {
    return {
      ok: false,
      report: failReport({
        machineId,
        totalRecords: params.totalRecords,
        anchoredRecords: params.anchoredRecords,
        unanchoredRecords: params.unanchoredRecords,
        erasedSeqs: params.erasedSeqs,
        verifiedEpochs: params.verifiedEpochs,
        checkedOnchainReceipts: params.checkedOnchainReceipts,
        seq: rec.seq,
        code: "MISSING_EPOCH_ROOT",
        reason: `Record seq ${rec.seq} is not yet anchored on-chain`,
      }),
    };
  }

  return {
    ok: true,
    recomputedRecordHash,
    anchored: false,
    erased: isShredded,
    receiptChecked,
  };
}

/**
 * Verifies a single record proof bundle independently (including `seq >= 2` records)
 * without requiring the entire preceding chain to be loaded in memory.
 */
export async function verifySingleRecordProof(
  bundle: VerifiableRecordProofBundle,
  options: {
    rootProvider: EpochRootProvider;
    receiptProvider?: TxReceiptProvider;
    defaultChainId?: number;
    allowUnanchored?: boolean;
  },
): Promise<VerificationReport> {
  const rec = bundle.record;
  const machineId = rec.machineId.toLowerCase() as Hex;
  const allowUnanchored = options.allowUnanchored ?? true;

  if (rec.seq < 1) {
    return failReport({
      machineId,
      totalRecords: 1,
      anchoredRecords: 0,
      unanchoredRecords: 0,
      erasedSeqs: [],
      verifiedEpochs: new Set(),
      checkedOnchainReceipts: 0,
      seq: rec.seq,
      code: "GAP_DETECTED",
      reason: `Invalid seq ${rec.seq} (must be >= 1)`,
    });
  }

  if (rec.seq === 1 && rec.prevHash.toLowerCase() !== ZERO_BYTES32) {
    return failReport({
      machineId,
      totalRecords: 1,
      anchoredRecords: 0,
      unanchoredRecords: 0,
      erasedSeqs: [],
      verifiedEpochs: new Set(),
      checkedOnchainReceipts: 0,
      seq: rec.seq,
      code: "BROKEN_CHAIN",
      reason: `seq 1 must bind prevHash=${ZERO_BYTES32} (got ${rec.prevHash})`,
    });
  }

  if (rec.seq > 1 && rec.prevHash.toLowerCase() === ZERO_BYTES32) {
    return failReport({
      machineId,
      totalRecords: 1,
      anchoredRecords: 0,
      unanchoredRecords: 0,
      erasedSeqs: [],
      verifiedEpochs: new Set(),
      checkedOnchainReceipts: 0,
      seq: rec.seq,
      code: "BROKEN_CHAIN",
      reason: `seq ${rec.seq} cannot have zero prevHash`,
    });
  }

  const verdict = await verifySingleBundleCore({
    bundle,
    totalRecords: 1,
    anchoredRecords: 0,
    unanchoredRecords: 0,
    erasedSeqs: [],
    verifiedEpochs: new Set(),
    checkedOnchainReceipts: 0,
    allowUnanchored,
    allowShreddedWithoutSiblingCorrection: true,
    shreddedTargetsInCorrection: new Set(),
    fetchTrustedEpochRoot: (ep) => options.rootProvider.getEpochRoot(ep),
    receiptProvider: options.receiptProvider,
    defaultChainId: options.defaultChainId ?? 4663,
  });

  if (!verdict.ok) return verdict.report;

  const erasedSeqs = verdict.erased ? [rec.seq] : [];
  const verifiedEpochs = verdict.epochNum ? [verdict.epochNum] : [];
  const anchoredRecords = verdict.anchored ? 1 : 0;
  const unanchoredRecords = verdict.anchored ? 0 : 1;
  const checkedOnchainReceipts = verdict.receiptChecked ? 1 : 0;

  const anchorNote = verdict.epochNum
    ? `anchored in Epoch #${verdict.epochNum} on-chain`
    : "unanchored (Recorded status, hash intact)";
  const erasedNote = verdict.erased ? " (payload erased via crypto-shredding)" : "";

  return {
    status: "VALID",
    machineId,
    totalRecords: 1,
    anchoredRecords,
    unanchoredRecords,
    erasedSeqs,
    verifiedEpochs,
    checkedOnchainReceipts,
    firstInvalidSeq: null,
    failureCode: null,
    reason: null,
    summary: `VALID: seq #${rec.seq} verified (${anchorNote})${erasedNote}.`,
  };
}

/**
 * Pure 5-step cryptographic verifier shared by the open-source CLI (`@heph/anamnesis`)
 * and the Next.js in-browser verification button (Scenarios A7, A8, A9, A13, A15).
 */
export async function verifyMemoryChain(
  inputBundles: VerifiableRecordProofBundle[],
  options: {
    rootProvider: EpochRootProvider;
    receiptProvider?: TxReceiptProvider;
    defaultChainId?: number;
    allowUnanchored?: boolean;
  },
): Promise<VerificationReport> {
  if (inputBundles.length === 0) {
    return failReport({
      machineId: null,
      totalRecords: 0,
      anchoredRecords: 0,
      unanchoredRecords: 0,
      erasedSeqs: [],
      verifiedEpochs: new Set(),
      checkedOnchainReceipts: 0,
      seq: null,
      code: "EMPTY_HISTORY",
      reason: "No memory records provided for verification",
    });
  }

  // Sort by seq ascending while preserving tamper/gap detectability
  const bundles = [...inputBundles].sort((a, b) => a.record.seq - b.record.seq);
  const machineId = bundles[0].record.machineId.toLowerCase() as Hex;
  const allowUnanchored = options.allowUnanchored ?? true;
  const erasedSeqs: number[] = [];
  const verifiedEpochs = new Set<number>();
  let anchoredRecords = 0;
  let unanchoredRecords = 0;
  let checkedOnchainReceipts = 0;

  // Pre-index CORRECTION records referencing crypto-shredded targets (A15)
  const shreddedTargetsInCorrection = new Set<number>();
  for (const b of bundles) {
    if (b.record.type === ANAMNESIS_EVENT_TYPE.CORRECTION && b.record.canonicalPayload) {
      const tSeq = b.record.canonicalPayload.targetSeq;
      if (typeof tSeq === "number" && b.record.canonicalPayload.action === "crypto_shredding") {
        shreddedTargetsInCorrection.add(tSeq);
      }
    }
  }

  const rootCache = new Map<number, { root: Hex; prevRoot: Hex } | null>();
  async function fetchTrustedEpochRoot(ep: number) {
    if (rootCache.has(ep)) return rootCache.get(ep) ?? null;
    const found = await options.rootProvider.getEpochRoot(ep);
    rootCache.set(ep, found);
    return found;
  }

  let expectedPrevHash: Hex = ZERO_BYTES32;

  for (let i = 0; i < bundles.length; i++) {
    const bundle = bundles[i];
    const rec = bundle.record;
    const expectedSeq = i + 1;

    // Step 2a: Gapless sequential check (detects deleted records — Scenario A9)
    if (rec.seq !== expectedSeq) {
      return failReport({
        machineId,
        totalRecords: bundles.length,
        anchoredRecords,
        unanchoredRecords,
        erasedSeqs,
        verifiedEpochs,
        checkedOnchainReceipts,
        seq: expectedSeq,
        code: "GAP_DETECTED",
        reason: `Expected seq ${expectedSeq} but found seq ${rec.seq}`,
      });
    }

    if (rec.machineId.toLowerCase() !== machineId) {
      return failReport({
        machineId,
        totalRecords: bundles.length,
        anchoredRecords,
        unanchoredRecords,
        erasedSeqs,
        verifiedEpochs,
        checkedOnchainReceipts,
        seq: rec.seq,
        code: "BROKEN_CHAIN",
        reason: `Mixed machineId in export stream (${rec.machineId} !== ${machineId})`,
      });
    }

    // Step 2b: prevHash linkage check
    if (rec.prevHash.toLowerCase() !== expectedPrevHash.toLowerCase()) {
      return failReport({
        machineId,
        totalRecords: bundles.length,
        anchoredRecords,
        unanchoredRecords,
        erasedSeqs,
        verifiedEpochs,
        checkedOnchainReceipts,
        seq: rec.seq,
        code: "BROKEN_CHAIN",
        reason: `prevHash mismatch (expected ${expectedPrevHash}, got ${rec.prevHash})`,
      });
    }

    const verdict = await verifySingleBundleCore({
      bundle,
      totalRecords: bundles.length,
      anchoredRecords,
      unanchoredRecords,
      erasedSeqs,
      verifiedEpochs,
      checkedOnchainReceipts,
      allowUnanchored,
      allowShreddedWithoutSiblingCorrection: false,
      shreddedTargetsInCorrection,
      fetchTrustedEpochRoot,
      receiptProvider: options.receiptProvider,
      defaultChainId: options.defaultChainId ?? 4663,
    });

    if (!verdict.ok) {
      return verdict.report;
    }

    if (verdict.erased) erasedSeqs.push(rec.seq);
    if (verdict.receiptChecked) checkedOnchainReceipts += 1;
    if (verdict.anchored && verdict.epochNum !== undefined) {
      anchoredRecords += 1;
      verifiedEpochs.add(verdict.epochNum);
    } else {
      unanchoredRecords += 1;
    }

    expectedPrevHash = verdict.recomputedRecordHash;
  }

  const erasedNote =
    erasedSeqs.length > 0 ? ` (${erasedSeqs.length} payload erased via crypto-shredding)` : "";
  const pendingNote = unanchoredRecords > 0 ? `, ${unanchoredRecords} awaiting next anchor` : "";

  return {
    status: "VALID",
    machineId,
    totalRecords: bundles.length,
    anchoredRecords,
    unanchoredRecords,
    erasedSeqs,
    verifiedEpochs: Array.from(verifiedEpochs).sort((a, b) => a - b),
    checkedOnchainReceipts,
    firstInvalidSeq: null,
    failureCode: null,
    reason: null,
    summary: `VALID: ${bundles.length} records verified across ${verifiedEpochs.size} anchored epoch(s)${pendingNote}${erasedNote}. Chain intact.`,
  };
}
