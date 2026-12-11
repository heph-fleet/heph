import { ANAMNESIS_EVENT_TYPE } from "@heph/anamnesis";
import type { Hex } from "viem";
import type { MemoryProofBundle, MemoryReadStore } from "./memory-store";

/**
 * HEPH v1.7 "Histor" machine record: a summary derived only from Anamnesis records.
 * Every figure lists the record `seq` numbers behind it; Merkle proofs are attached.
 * There is deliberately no score, rating or recommendation.
 */

const PAGE_SIZE = 200;
/** Beyond this the summary is refused rather than silently computed from partial data. */
export const HISTOR_MAX_RECORDS = 5000;
/** Newest referenced records whose full proof is embedded in the full record response. */
export const HISTOR_MAX_EMBEDDED_PROOFS = 200;

export const HISTOR_COMPLETENESS_NOTE =
  "Each proof shows that a record is in the anchored history. It does not show that no record " +
  "is missing: verify the whole chain with the bundles endpoint and @heph/anamnesis. " +
  "Rejections that never reached HEPH's facilitator are not counted.";
export const HISTOR_UNCOUNTED_NOTE =
  "These freeze or unfreeze records have no onchain event log behind them (for example a second " +
  "copy written by the dashboard). They stay in the history but are not counted.";
export const HISTOR_ATTESTED_NOTE =
  "Attested values are statements signed by the machine's own software key. HEPH checked the " +
  "signature, order and time, not whether the statement is true.";

const FACTS = {
  paymentsSettled: ANAMNESIS_EVENT_TYPE.PAYMENT_SETTLED,
  paymentsRejected: ANAMNESIS_EVENT_TYPE.PAYMENT_REJECTED,
  freezes: ANAMNESIS_EVENT_TYPE.FROZEN,
  unfreezes: ANAMNESIS_EVENT_TYPE.UNFROZEN,
  sentinelTriggers: ANAMNESIS_EVENT_TYPE.SENTINEL_TRIGGER,
  witnessRejections: ANAMNESIS_EVENT_TYPE.WITNESS_REJECTED,
} as const;

export type HistorFactName = keyof typeof FACTS;

export interface HistorFact {
  count: number;
  /** How many of those records are already covered by an on-chain anchor. */
  anchoredCount: number;
  seqs: number[];
  latestSeq: number | null;
}

export interface HistorAttestedReport {
  seq: number;
  recordedAt: number;
  anchored: boolean;
  /** Timestamp the machine put in its signed statement. */
  reportedAt: number | null;
  /** null when the payload was erased or is not readable. */
  report: Record<string, unknown> | null;
  erased: boolean;
}

export interface HistorMachineRecord {
  machineId: string;
  alias: string | null;
  label: string | null;
  generatedAt: number;
  contract: { chainId: number; address: string | null } | null;
  integrity: { intact: boolean; gapAtSeq: number | null; reason: string | null };
  records: {
    count: number;
    anchoredCount: number;
    pendingAnchorCount: number;
    firstSeq: number | null;
    lastSeq: number | null;
  };
  latestAnchor: {
    epoch: number;
    root: string;
    txHash: string;
    anchoredAt: number | null;
  } | null;
  enforced: Record<HistorFactName, HistorFact> & {
    /** Freeze and unfreeze records left out of the counts, so nothing is hidden. */
    uncounted: { note: string; seqs: number[] };
    /** From counted freeze / unfreeze records only; read the chain for the live state. */
    freezeState: { state: "frozen" | "not_frozen" | "no_freeze_records"; seq: number | null };
  };
  /** Newest witness key registration found in the records; null when none was recorded. */
  witnessKey: {
    seq: number;
    address: string | null;
    registeredTx: string | null;
    registeredAt: number;
    anchored: boolean;
  } | null;
  attested: {
    note: string;
    latestFirmware: HistorAttestedReport | null;
    latestHealth: HistorAttestedReport | null;
  };
  completeness: string;
}

export interface HistorRecordResult {
  record: HistorMachineRecord;
  /** All bundles of the machine, oldest first. */
  bundles: MemoryProofBundle[];
}

export class HistorRecordTooLargeError extends Error {
  constructor() {
    super(`Machine history exceeds ${HISTOR_MAX_RECORDS} records`);
    this.name = "HistorRecordTooLargeError";
  }
}

function isAnchored(bundle: MemoryProofBundle): boolean {
  return Boolean(bundle.epoch?.txHash);
}

function latestReport(bundles: MemoryProofBundle[], type: number): HistorAttestedReport | null {
  for (let i = bundles.length - 1; i >= 0; i--) {
    const { record } = bundles[i];
    if (record.type !== type || record.evidence !== "attested") continue;
    const payload = record.canonicalPayload;
    const report = payload?.report;
    return {
      seq: record.seq,
      recordedAt: record.timestamp,
      anchored: isAnchored(bundles[i]),
      reportedAt: typeof payload?.timestamp === "number" ? payload.timestamp : null,
      report: report && typeof report === "object" ? (report as Record<string, unknown>) : null,
      erased: record.shredded,
    };
  }
  return null;
}

function latestWitnessKey(bundles: MemoryProofBundle[]): HistorMachineRecord["witnessKey"] {
  const bundle = bundles.findLast(
    (b) =>
      b.record.type === ANAMNESIS_EVENT_TYPE.WITNESS_KEY_REGISTERED &&
      b.record.evidence === "enforced",
  );
  if (!bundle) return null;
  const payload = bundle.record.canonicalPayload;
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    seq: bundle.record.seq,
    address: text(payload?.witnessAddress),
    registeredTx: text(payload?.registeredTx),
    registeredAt: bundle.record.timestamp,
    anchored: isAnchored(bundle),
  };
}

/** Pure summary of bundles sorted by seq ascending. */
export function summarizeMachineRecord(params: {
  machineId: string;
  alias: string | null;
  label: string | null;
  integrity: HistorMachineRecord["integrity"];
  bundles: MemoryProofBundle[];
  now: number;
}): HistorMachineRecord {
  const { bundles } = params;

  const enforced = bundles.filter((b) => b.record.evidence === "enforced");
  const isFreezeKind = (type: number) =>
    type === ANAMNESIS_EVENT_TYPE.FROZEN || type === ANAMNESIS_EVENT_TYPE.UNFROZEN;
  // A freeze or unfreeze counts only when a chain event log stands behind the record.
  const isChainBacked = (b: MemoryProofBundle) =>
    b.record.logIndex !== null && b.record.logIndex !== undefined;
  const isSentinelFreeze = (b: MemoryProofBundle) =>
    b.record.type === ANAMNESIS_EVENT_TYPE.FROZEN &&
    isChainBacked(b) &&
    b.record.canonicalPayload?.isSentinel === true;

  const toFact = (matching: MemoryProofBundle[]): HistorFact => ({
    count: matching.length,
    anchoredCount: matching.filter(isAnchored).length,
    seqs: matching.map((b) => b.record.seq),
    latestSeq: matching.at(-1)?.record.seq ?? null,
  });

  const facts = Object.fromEntries(
    Object.entries(FACTS).map(([name, type]) => {
      // Enforced figures are built from enforced records only: testimony never counts here.
      let matching = enforced.filter(
        (b) => b.record.type === type && (!isFreezeKind(type) || isChainBacked(b)),
      );
      if (name === "sentinelTriggers") {
        // A Sentinel freeze is a trigger even when no separate trigger record was written.
        const recordedTx = new Set(matching.map((b) => b.record.txHash).filter(Boolean));
        matching = [
          ...matching,
          ...enforced.filter((b) => isSentinelFreeze(b) && !recordedTx.has(b.record.txHash)),
        ].sort((a, b) => a.record.seq - b.record.seq);
      }
      return [name, toFact(matching)];
    }),
  ) as Record<HistorFactName, HistorFact>;

  const uncounted = {
    note: HISTOR_UNCOUNTED_NOTE,
    seqs: enforced
      .filter((b) => isFreezeKind(b.record.type) && !isChainBacked(b))
      .map((b) => b.record.seq),
  };

  const lastFreeze = facts.freezes.latestSeq ?? 0;
  const lastUnfreeze = facts.unfreezes.latestSeq ?? 0;
  const freezeState: HistorMachineRecord["enforced"]["freezeState"] =
    lastFreeze === 0 && lastUnfreeze === 0
      ? { state: "no_freeze_records", seq: null }
      : lastFreeze > lastUnfreeze
        ? { state: "frozen", seq: lastFreeze }
        : { state: "not_frozen", seq: lastUnfreeze };

  let latestAnchor: HistorMachineRecord["latestAnchor"] = null;
  for (const { epoch } of bundles) {
    if (epoch?.txHash && (!latestAnchor || epoch.epoch > latestAnchor.epoch)) {
      latestAnchor = {
        epoch: epoch.epoch,
        root: epoch.root,
        txHash: epoch.txHash,
        anchoredAt: epoch.anchoredAt,
      };
    }
  }

  const anchoredCount = bundles.filter(isAnchored).length;

  return {
    machineId: params.machineId,
    alias: params.alias,
    label: params.label,
    generatedAt: params.now,
    contract: bundles.at(-1)?.contract ?? null,
    integrity: params.integrity,
    records: {
      count: bundles.length,
      anchoredCount,
      pendingAnchorCount: bundles.length - anchoredCount,
      firstSeq: bundles[0]?.record.seq ?? null,
      lastSeq: bundles.at(-1)?.record.seq ?? null,
    },
    latestAnchor,
    enforced: { ...facts, uncounted, freezeState },
    witnessKey: latestWitnessKey(bundles),
    attested: {
      note: HISTOR_ATTESTED_NOTE,
      latestFirmware: latestReport(bundles, ANAMNESIS_EVENT_TYPE.FIRMWARE_REPORTED),
      latestHealth: latestReport(bundles, ANAMNESIS_EVENT_TYPE.HEALTH_REPORT),
    },
    completeness: HISTOR_COMPLETENESS_NOTE,
  };
}

/** Sequence numbers behind the "latest" figures of a record. */
export function latestSeqs(record: HistorMachineRecord): number[] {
  const seqs = [
    ...Object.keys(FACTS).map((name) => record.enforced[name as HistorFactName].latestSeq),
    record.attested.latestFirmware?.seq ?? null,
    record.attested.latestHealth?.seq ?? null,
    record.witnessKey?.seq ?? null,
    record.records.lastSeq,
  ];
  return [...new Set(seqs.filter((seq): seq is number => seq !== null))].sort((a, b) => a - b);
}

/** Every sequence number referenced anywhere in a record. */
export function referencedSeqs(record: HistorMachineRecord): number[] {
  const seqs = new Set<number>(latestSeqs(record));
  for (const name of Object.keys(FACTS)) {
    for (const seq of record.enforced[name as HistorFactName].seqs) seqs.add(seq);
  }
  return [...seqs].sort((a, b) => a - b);
}

/** Proof bundles keyed by seq for the requested records, newest first up to `limit`. */
export function selectProofs(
  bundles: MemoryProofBundle[],
  seqs: number[],
  limit = HISTOR_MAX_EMBEDDED_PROOFS,
): { proofs: Record<string, MemoryProofBundle>; proofsOmitted: number[] } {
  const bySeq = new Map(bundles.map((b) => [b.record.seq, b]));
  const newestFirst = [...seqs].sort((a, b) => b - a);
  const proofs: Record<string, MemoryProofBundle> = {};
  for (const seq of newestFirst.slice(0, limit)) {
    const bundle = bySeq.get(seq);
    if (bundle) proofs[String(seq)] = bundle;
  }
  return { proofs, proofsOmitted: newestFirst.slice(limit).reverse() };
}

/** Loads every public proof bundle of a machine and summarizes it. */
export async function loadMachineRecord(params: {
  store: MemoryReadStore;
  machineId: Hex;
  alias: string | null;
  label: string | null;
  now: number;
}): Promise<HistorRecordResult> {
  const { store, machineId } = params;
  if (!store.listMachineProofBundles) {
    throw new Error("Memory store cannot list proof bundles");
  }

  const bundles: MemoryProofBundle[] = [];
  let afterSeq: number | null = null;
  do {
    // includeSecretSalt stays false: only public payloads leave the server.
    const page: { items: MemoryProofBundle[]; nextCursor: number | null } =
      await store.listMachineProofBundles({ machineId, afterSeq, limit: PAGE_SIZE });
    bundles.push(...page.items);
    if (bundles.length > HISTOR_MAX_RECORDS) throw new HistorRecordTooLargeError();
    afterSeq = page.nextCursor;
  } while (afterSeq !== null);

  const { summary } = await store.listMachineRecords({ machineId, limit: 1 });

  return {
    bundles,
    record: summarizeMachineRecord({
      machineId: machineId.toLowerCase(),
      alias: params.alias,
      label: params.label,
      integrity: {
        intact: summary.intact,
        gapAtSeq: summary.gapAtSeq,
        reason: summary.chainReason,
      },
      bundles,
      now: params.now,
    }),
  };
}
