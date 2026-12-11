import type { Pool } from "pg";
import type { Hex } from "viem";
import {
  ANAMNESIS_EVENT_TYPE,
  computeMachineLeaf,
  evidenceLabel,
  type EvidenceLabel,
  type FinalityStage,
} from "@heph/anamnesis";
import { getActiveChainId, getExplorerBaseUrl } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";
import { APP_SCHEMA, PONDER_SCHEMA } from "../db/connection";
import { REFERENCE_MACHINES_STATIC } from "./fleet";
import { excludeSimSql } from "./sim/identity";

export interface MemoryRecordListItem {
  seq: number;
  type: number;
  typeName: string;
  timestamp: number;
  summary: string;
  evidence: EvidenceLabel;
  finality: FinalityStage;
  epoch: number | null;
  txHash: string | null;
  anchorTxHash: string | null;
  recordHash: string;
  prevHash: string;
  shredded: boolean;
}

export interface MemoryRecordDetail extends MemoryRecordListItem {
  version: number;
  machineId: string;
  sourceRef: string;
  payloadHash: string;
  canonicalPayload: Record<string, unknown> | null;
  rawCanonicalJson: string | null;
  salt: string | null;
  logIndex: number | null;
  blockNumber: number | null;
}

export interface MemoryProofBundle {
  record: MemoryRecordDetail;
  prevChain: {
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
    leafHash: string;
  } | null;
  epochProof: string[];
  epoch: {
    epoch: number;
    root: string;
    prevRoot: string;
    machineCount: number;
    recordCount: number;
    urgent: boolean;
    txHash: string | null;
    anchoredAt: number | null;
    finality: FinalityStage;
  } | null;
  contract: {
    chainId: number;
    address: string | null;
  };
}

export interface MemoryEpochDetail {
  epoch: number;
  root: string;
  prevRoot: string;
  machineCount: number;
  recordCount: number;
  urgent: boolean;
  status: string;
  finality: FinalityStage;
  txHash: string | null;
  blockNumber: number | null;
  gasUsed: string | null;
  gasCostUsd: string | null;
  anchoredAt: number | null;
  l1PostedAt: number | null;
  finalizedAt: number | null;
  explorerUrl: string | null;
}

export interface MemoryGlobalStats {
  totalRecords: number;
  totalEpochs: number;
  anchoredEpochs: number;
  trackedMachines: number;
  lastAnchor: {
    epoch: number;
    root: string;
    txHash: string | null;
    anchoredAt: number | null;
    finality: FinalityStage;
    machineCount: number;
    recordCount: number;
    explorerUrl: string | null;
  } | null;
  recentEpochs: MemoryEpochDetail[];
  contracts: {
    chainId: number;
    anchorAddress: string | null;
    anchorerAddress: string | null;
    explorerBaseUrl: string;
  };
}

export interface MemoryMachineSummary {
  machineId: string;
  alias: string | null;
  label: string | null;
  operator: string | null;
  totalRecords: number;
  firstRecordAt: number | null;
  lastAnchorAt: number | null;
  lastEpoch: number | null;
  lastAnchorTx: string | null;
  intact: boolean;
  gapAtSeq: number | null;
  chainReason: string | null;
}

export interface MemoryReadStore {
  resolveMachineIdentifier(idOrAlias: string): Promise<{
    machineId: Hex;
    alias: string | null;
    label: string | null;
    operator: string | null;
  } | null>;
  listMachineRecords(params: {
    machineId: Hex;
    cursor?: number | null;
    limit: number;
    typeFilter?: string | null;
  }): Promise<{
    summary: MemoryMachineSummary;
    items: MemoryRecordListItem[];
    nextCursor: number | null;
  }>;
  getRecordDetail(
    machineId: Hex,
    seq: number,
    includeSecretSalt?: boolean,
  ): Promise<MemoryRecordDetail | null>;
  getRecordProof(
    machineId: Hex,
    seq: number,
    includeSecretSalt?: boolean,
  ): Promise<MemoryProofBundle | null>;
  listMachineProofBundles?(params: {
    machineId: Hex;
    afterSeq?: number | null;
    limit: number;
    includeSecretSalt?: boolean;
  }): Promise<{
    items: MemoryProofBundle[];
    nextCursor: number | null;
  }>;
  getEpochDetail(epoch: number): Promise<MemoryEpochDetail | null>;
  getAllEpochRoots(): Promise<
    Array<{
      epoch: number;
      root: string;
      prevRoot: string;
      anchoredAt: number | null;
      txHash: string | null;
    }>
  >;
  getStats(): Promise<MemoryGlobalStats>;
  listFleetRecords(params: {
    operator: string;
    limit: number;
    cursor?: string | null;
    typeFilter?: string | null;
  }): Promise<{
    items: Array<MemoryRecordListItem & { machineId: string; machineLabel: string }>;
    nextCursor: string | null;
  }>;
  exportMachineJsonlLines(machineId: Hex): AsyncGenerator<string>;
}

function normalizeEpochFinality(
  status: string | null | undefined,
  txHash: string | null,
): FinalityStage {
  if (status === "Final") return "Final";
  if (status === "Posted to Ethereum") return "Posted to Ethereum";
  if (status === "Anchored" || txHash) return "Anchored";
  return "Recorded";
}

const CANONICAL_REFERENCE_OPERATOR = "0x911bf0fd05a53ec2d06952ee2fca8b17cbea3bad";

function resolveStaticMachineMeta(raw: string): {
  machineId: Hex;
  alias: string;
  label: string;
  operator: string;
} | null {
  const norm = raw.trim().toLowerCase();
  const match = REFERENCE_MACHINES_STATIC.find(
    (m) =>
      m.machineId.toLowerCase() === norm ||
      m.alias.toLowerCase() === norm ||
      m.label.toLowerCase() === norm ||
      m.account.toLowerCase() === norm,
  );
  if (!match) return null;
  return {
    machineId: match.machineId.toLowerCase() as Hex,
    alias: match.alias,
    label: match.label,
    operator: CANONICAL_REFERENCE_OPERATOR,
  };
}

export function createPgMemoryReadStore(
  pool: Pick<Pool, "query">,
  chainIdOverride?: number,
): MemoryReadStore {
  const chainId = chainIdOverride ?? getActiveChainId();
  const explorerBaseUrl = getExplorerBaseUrl(chainId);
  const anchorAddress = findContractAddress(chainId, "AnamnesisAnchor") ?? null;
  const anchorerAddress = process.env.ANAMNESIS_ANCHORER_ADDRESS ?? null;

  async function inspectChainIntegrity(machineId: string): Promise<{
    intact: boolean;
    gapAtSeq: number | null;
    reason: string | null;
  }> {
    const res = await pool.query<{ seq: number; prev_hash: string; record_hash: string }>(
      `SELECT seq, prev_hash, record_hash
       FROM "${APP_SCHEMA}".memory_records
       WHERE machine_id = $1
       ORDER BY seq ASC`,
      [machineId],
    );
    if (res.rows.length === 0) return { intact: true, gapAtSeq: null, reason: null };

    let expectedPrev = "0x" + "00".repeat(32);
    for (let i = 0; i < res.rows.length; i++) {
      const r = res.rows[i];
      const expectedSeq = i + 1;
      if (Number(r.seq) !== expectedSeq) {
        return { intact: false, gapAtSeq: expectedSeq, reason: `Gap at seq ${expectedSeq}` };
      }
      if (r.prev_hash.toLowerCase() !== expectedPrev) {
        return {
          intact: false,
          gapAtSeq: Number(r.seq),
          reason: `Broken prevHash at seq ${r.seq}`,
        };
      }
      expectedPrev = r.record_hash.toLowerCase();
    }
    return { intact: true, gapAtSeq: null, reason: null };
  }

  return {
    async resolveMachineIdentifier(idOrAlias: string) {
      const staticMatch = resolveStaticMachineMeta(idOrAlias);
      if (staticMatch) return staticMatch;

      const norm = idOrAlias.trim().toLowerCase();
      if (!/^0x[0-9a-f]{64}$/.test(norm)) {
        // Also support matching by account address in ponder.machines
        if (/^0x[0-9a-f]{40}$/.test(norm)) {
          try {
            const acctRes = await pool.query<{ id: string; operator: string }>(
              `SELECT id, operator FROM "${PONDER_SCHEMA}".machines WHERE lower(account) = $1 LIMIT 1`,
              [norm],
            );
            if (acctRes.rows[0]) {
              return {
                machineId: acctRes.rows[0].id.toLowerCase() as Hex,
                alias: null,
                label: null,
                operator: acctRes.rows[0].operator.toLowerCase(),
              };
            }
          } catch {
            // Ponder fallback
          }
        }
        return null;
      }

      let operator: string | null = null;
      try {
        const res = await pool.query<{ operator: string }>(
          `SELECT operator FROM "${PONDER_SCHEMA}".machines WHERE lower(id) = $1 LIMIT 1`,
          [norm],
        );
        operator = res.rows[0]?.operator?.toLowerCase() ?? null;
      } catch {
        // Ponder table might not be synced locally
      }

      if (!operator) {
        try {
          const regRes = await pool.query<{ canonical_payload: string | null }>(
            `SELECT s.canonical_payload
             FROM "${APP_SCHEMA}".memory_records r
             JOIN "${APP_SCHEMA}".memory_salts s ON s.record_id = r.id
             WHERE r.machine_id = $1 AND r.type = 1
             ORDER BY r.seq ASC LIMIT 1`,
            [norm],
          );
          const rawReg = regRes.rows[0]?.canonical_payload;
          if (rawReg) {
            const parsed = JSON.parse(rawReg) as { operator?: string };
            if (
              typeof parsed.operator === "string" &&
              /^0x[0-9a-fA-F]{40}$/.test(parsed.operator)
            ) {
              operator = parsed.operator.toLowerCase();
            }
          }
        } catch {
          // Optional fallback when canonical registration payload absent
        }
      }

      if (!operator) {
        const memExists = await pool.query<{ count: string }>(
          `SELECT count(*) FROM "${APP_SCHEMA}".memory_records WHERE machine_id = $1`,
          [norm],
        );
        if (Number(memExists.rows[0]?.count ?? 0) === 0) {
          return { machineId: norm as Hex, alias: null, label: null, operator: null };
        }
      }

      return { machineId: norm as Hex, alias: null, label: null, operator };
    },

    async listMachineRecords({ machineId, cursor, limit, typeFilter }) {
      const normId = machineId.toLowerCase();
      const resolvedMeta = resolveStaticMachineMeta(normId);
      const operatorMeta = resolvedMeta
        ? resolvedMeta.operator
        : ((
            await pool
              .query<{ operator: string }>(
                `SELECT operator FROM "${PONDER_SCHEMA}".machines WHERE lower(id) = $1 LIMIT 1`,
                [normId],
              )
              .catch(() => ({ rows: [] as Array<{ operator: string }> }))
          ).rows[0]?.operator?.toLowerCase() ?? null);

      const statsRes = await pool.query<{ total: string; first_ts: number | null }>(
        `SELECT count(*) as total, min(timestamp) as first_ts
         FROM "${APP_SCHEMA}".memory_records
         WHERE machine_id = $1`,
        [normId],
      );

      const lastAnchorRes = await pool.query<{
        epoch: number;
        tx_hash: string | null;
        anchored_at: Date | null;
      }>(
        `SELECT e.epoch, e.tx_hash, e.anchored_at
         FROM "${APP_SCHEMA}".memory_machine_epochs me
         JOIN "${APP_SCHEMA}".memory_epochs e ON e.epoch = me.epoch
         WHERE me.machine_id = $1 AND e.tx_hash IS NOT NULL
         ORDER BY e.epoch DESC LIMIT 1`,
        [normId],
      );

      const integrity = await inspectChainIntegrity(normId);

      const conditions = [`r.machine_id = $1`];
      const values: unknown[] = [normId];

      if (cursor !== null && cursor !== undefined && Number.isFinite(cursor)) {
        values.push(cursor);
        conditions.push(`r.seq < $${values.length}`);
      }
      if (typeFilter && typeFilter.toLowerCase() !== "all") {
        values.push(typeFilter.toUpperCase());
        conditions.push(`r.type_name = $${values.length}`);
      }

      values.push(limit + 1);
      const rowsRes = await pool.query<{
        seq: number;
        type: number;
        type_name: string;
        timestamp: number;
        summary: string;
        tx_hash: string | null;
        record_hash: string;
        prev_hash: string;
        evidence: number;
        epoch: number | null;
        epoch_status: string | null;
        anchor_tx_hash: string | null;
        shredded: boolean | null;
      }>(
        `SELECT r.seq, r.type, r.type_name, r.evidence, r.timestamp, r.summary, r.tx_hash,
                r.record_hash, r.prev_hash, e.epoch, e.status as epoch_status,
                e.tx_hash as anchor_tx_hash, s.shredded
         FROM "${APP_SCHEMA}".memory_records r
         LEFT JOIN "${APP_SCHEMA}".memory_machine_epochs me
           ON me.machine_id = r.machine_id AND r.seq BETWEEN me.from_seq AND me.to_seq
         LEFT JOIN "${APP_SCHEMA}".memory_epochs e
           ON e.epoch = me.epoch AND e.tx_hash IS NOT NULL
         LEFT JOIN "${APP_SCHEMA}".memory_salts s
           ON s.record_id = r.id
         WHERE ${conditions.join(" AND ")}
         ORDER BY r.seq DESC
         LIMIT $${values.length}`,
        values,
      );

      const hasMore = rowsRes.rows.length > limit;
      const sliced = rowsRes.rows.slice(0, limit);
      const nextCursor = hasMore ? Number(sliced[sliced.length - 1].seq) : null;

      return {
        summary: {
          machineId: normId,
          alias: resolvedMeta?.alias ?? null,
          label: resolvedMeta?.label ?? null,
          operator: operatorMeta,
          totalRecords: Number(statsRes.rows[0]?.total ?? 0),
          firstRecordAt:
            statsRes.rows[0]?.first_ts !== null && statsRes.rows[0]?.first_ts !== undefined
              ? Number(statsRes.rows[0].first_ts)
              : null,
          lastAnchorAt: lastAnchorRes.rows[0]?.anchored_at
            ? Math.floor(new Date(lastAnchorRes.rows[0].anchored_at).getTime() / 1000)
            : null,
          lastEpoch: lastAnchorRes.rows[0] ? Number(lastAnchorRes.rows[0].epoch) : null,
          lastAnchorTx: lastAnchorRes.rows[0]?.tx_hash ?? null,
          intact: integrity.intact,
          gapAtSeq: integrity.gapAtSeq,
          chainReason: integrity.reason,
        },
        items: sliced.map((r) => ({
          seq: Number(r.seq),
          type: Number(r.type),
          typeName: r.type_name,
          timestamp: Number(r.timestamp),
          summary: r.summary,
          evidence: evidenceLabel(Number(r.evidence)),
          finality: normalizeEpochFinality(r.epoch_status, r.anchor_tx_hash),
          epoch: r.epoch === null ? null : Number(r.epoch),
          txHash: r.tx_hash,
          anchorTxHash: r.anchor_tx_hash,
          recordHash: r.record_hash,
          prevHash: r.prev_hash,
          shredded: Boolean(r.shredded),
        })),
        nextCursor,
      };
    },

    async getRecordDetail(machineId: Hex, seq: number, includeSecretSalt = false) {
      const res = await pool.query<{
        id: string;
        version: number;
        machine_id: string;
        seq: number;
        prev_hash: string;
        record_hash: string;
        timestamp: number;
        type: number;
        type_name: string;
        evidence: number;
        source_ref: string;
        payload_hash: string;
        summary: string;
        tx_hash: string | null;
        log_index: number | null;
        block_number: number | null;
        canonical_payload: string | null;
        salt: string | null;
        is_public: boolean | null;
        shredded: boolean | null;
        epoch: number | null;
        epoch_status: string | null;
        anchor_tx_hash: string | null;
      }>(
        `SELECT r.*, s.canonical_payload, s.salt, s.is_public, s.shredded,
                e.epoch, e.status as epoch_status, e.tx_hash as anchor_tx_hash
         FROM "${APP_SCHEMA}".memory_records r
         LEFT JOIN "${APP_SCHEMA}".memory_salts s ON s.record_id = r.id
         LEFT JOIN "${APP_SCHEMA}".memory_machine_epochs me
           ON me.machine_id = r.machine_id AND r.seq BETWEEN me.from_seq AND me.to_seq
         LEFT JOIN "${APP_SCHEMA}".memory_epochs e ON e.epoch = me.epoch AND e.tx_hash IS NOT NULL
         WHERE r.machine_id = $1 AND r.seq = $2
         ORDER BY e.epoch DESC NULLS LAST
         LIMIT 1`,
        [machineId.toLowerCase(), seq],
      );

      const r = res.rows[0];
      if (!r) return null;

      const allowPlaintext = !r.shredded && (Boolean(r.is_public) || includeSecretSalt);
      let parsedPayload: Record<string, unknown> | null = null;
      if (allowPlaintext && r.canonical_payload) {
        try {
          parsedPayload = JSON.parse(r.canonical_payload) as Record<string, unknown>;
        } catch {
          parsedPayload = null;
        }
      }

      return {
        version: Number(r.version),
        machineId: r.machine_id,
        seq: Number(r.seq),
        prevHash: r.prev_hash,
        recordHash: r.record_hash,
        timestamp: Number(r.timestamp),
        type: Number(r.type),
        typeName: r.type_name,
        evidence: evidenceLabel(Number(r.evidence)),
        sourceRef: r.source_ref,
        payloadHash: r.payload_hash,
        canonicalPayload: parsedPayload,
        rawCanonicalJson: allowPlaintext ? r.canonical_payload : null,
        salt: allowPlaintext ? r.salt : null,
        shredded: Boolean(r.shredded),
        summary: r.summary,
        txHash: r.tx_hash,
        logIndex: r.log_index === null ? null : Number(r.log_index),
        blockNumber: r.block_number === null ? null : Number(r.block_number),
        epoch: r.epoch === null ? null : Number(r.epoch),
        anchorTxHash: r.anchor_tx_hash,
        finality: normalizeEpochFinality(r.epoch_status, r.anchor_tx_hash),
      };
    },

    async getRecordProof(machineId: Hex, seq: number, includeSecretSalt = false) {
      const detail = await this.getRecordDetail(machineId, seq, includeSecretSalt);
      if (!detail) return null;

      interface MachineEpochJoinedRow {
        epoch: number;
        from_seq: number;
        to_seq: number;
        machine_root: string;
        last_record_hash: string;
        machine_proof: string[];
        record_proofs: Record<string, string[]>;
        root: string;
        prev_root: string;
        machine_count: number;
        record_count: number;
        urgent: boolean;
        tx_hash: string | null;
        anchored_at: Date | null;
        status: string;
      }

      let machineEpochRow: MachineEpochJoinedRow | null = null;

      if (detail.epoch !== null) {
        const epRes = await pool.query<MachineEpochJoinedRow>(
          `SELECT me.*, e.root, e.prev_root, e.machine_count, e.record_count, e.urgent,
                  e.tx_hash, e.anchored_at, e.status
           FROM "${APP_SCHEMA}".memory_machine_epochs me
           JOIN "${APP_SCHEMA}".memory_epochs e ON e.epoch = me.epoch
           WHERE me.machine_id = $1 AND me.epoch = $2
           LIMIT 1`,
          [machineId.toLowerCase(), detail.epoch],
        );
        machineEpochRow = epRes.rows[0] ?? null;
      }

      const recordProof = machineEpochRow?.record_proofs?.[String(seq)] ?? [];
      const epochProof = machineEpochRow?.machine_proof ?? [];

      const machineLeaf = machineEpochRow
        ? {
            machineId: detail.machineId,
            fromSeq: Number(machineEpochRow.from_seq),
            toSeq: Number(machineEpochRow.to_seq),
            machineRoot: machineEpochRow.machine_root,
            lastRecordHash: machineEpochRow.last_record_hash,
            leafHash: computeMachineLeaf({
              machineId: detail.machineId as Hex,
              fromSeq: BigInt(machineEpochRow.from_seq),
              toSeq: BigInt(machineEpochRow.to_seq),
              machineRoot: machineEpochRow.machine_root as Hex,
              lastRecordHash: machineEpochRow.last_record_hash as Hex,
            }),
          }
        : null;

      return {
        record: detail,
        prevChain: {
          prevSeq: seq > 1 ? seq - 1 : null,
          prevHash: detail.prevHash,
        },
        recordProof,
        machineLeaf,
        epochProof,
        epoch: machineEpochRow
          ? {
              epoch: Number(machineEpochRow.epoch),
              root: machineEpochRow.root,
              prevRoot: machineEpochRow.prev_root,
              machineCount: Number(machineEpochRow.machine_count),
              recordCount: Number(machineEpochRow.record_count),
              urgent: Boolean(machineEpochRow.urgent),
              txHash: machineEpochRow.tx_hash,
              anchoredAt: machineEpochRow.anchored_at
                ? Math.floor(new Date(machineEpochRow.anchored_at).getTime() / 1000)
                : null,
              finality: normalizeEpochFinality(machineEpochRow.status, machineEpochRow.tx_hash),
            }
          : null,
        contract: {
          chainId,
          address: anchorAddress,
        },
      };
    },

    async listMachineProofBundles({ machineId, afterSeq, limit, includeSecretSalt = false }) {
      interface JoinedProofRow {
        version: number;
        machine_id: string;
        seq: number;
        prev_hash: string;
        record_hash: string;
        timestamp: number;
        type: number;
        type_name: string;
        evidence: number;
        source_ref: string;
        payload_hash: string;
        summary: string;
        tx_hash: string | null;
        log_index: number | null;
        block_number: number | null;
        canonical_payload: string | null;
        salt: string | null;
        is_public: boolean | null;
        shredded: boolean | null;
        epoch: number | null;
        epoch_status: string | null;
        anchor_tx_hash: string | null;
        from_seq: number | null;
        to_seq: number | null;
        machine_root: string | null;
        last_record_hash: string | null;
        machine_proof: string[] | null;
        record_proofs: Record<string, string[]> | null;
        epoch_root: string | null;
        prev_root: string | null;
        machine_count: number | null;
        record_count: number | null;
        urgent: boolean | null;
        anchored_at: Date | null;
      }

      const normId = machineId.toLowerCase();
      const params: unknown[] = [normId];
      let cursorClause = "";
      if (afterSeq !== null && afterSeq !== undefined && Number.isFinite(afterSeq)) {
        params.push(afterSeq);
        cursorClause = `AND r.seq > $${params.length}`;
      }
      params.push(limit + 1);

      const res = await pool.query<JoinedProofRow>(
        `SELECT DISTINCT ON (r.seq)
                r.version, r.machine_id, r.seq, r.prev_hash, r.record_hash, r.timestamp,
                r.type, r.type_name, r.evidence, r.source_ref, r.payload_hash, r.summary,
                r.tx_hash, r.log_index, r.block_number,
                s.canonical_payload, s.salt, s.is_public, s.shredded,
                e.epoch, e.status as epoch_status, e.tx_hash as anchor_tx_hash,
                e.root as epoch_root, e.prev_root, e.machine_count, e.record_count,
                e.urgent, e.anchored_at,
                me.from_seq, me.to_seq, me.machine_root, me.last_record_hash,
                me.machine_proof, me.record_proofs
         FROM "${APP_SCHEMA}".memory_records r
         LEFT JOIN "${APP_SCHEMA}".memory_salts s ON s.record_id = r.id
         LEFT JOIN "${APP_SCHEMA}".memory_machine_epochs me
           ON me.machine_id = r.machine_id AND r.seq BETWEEN me.from_seq AND me.to_seq
         LEFT JOIN "${APP_SCHEMA}".memory_epochs e
           ON e.epoch = me.epoch AND e.tx_hash IS NOT NULL
         WHERE r.machine_id = $1 ${cursorClause}
         ORDER BY r.seq ASC, e.epoch DESC NULLS LAST
         LIMIT $${params.length}`,
        params,
      );

      const hasMore = res.rows.length > limit;
      const sliced = res.rows.slice(0, limit);
      const nextCursor = hasMore ? Number(sliced[sliced.length - 1].seq) : null;

      const items: MemoryProofBundle[] = sliced.map((r) => {
        const allowPlaintext = !r.shredded && (Boolean(r.is_public) || includeSecretSalt);
        let parsedPayload: Record<string, unknown> | null = null;
        if (allowPlaintext && r.canonical_payload) {
          try {
            parsedPayload = JSON.parse(r.canonical_payload) as Record<string, unknown>;
          } catch {
            parsedPayload = null;
          }
        }
        const seqNum = Number(r.seq);
        const detail: MemoryRecordDetail = {
          version: Number(r.version),
          machineId: r.machine_id,
          seq: seqNum,
          prevHash: r.prev_hash,
          recordHash: r.record_hash,
          timestamp: Number(r.timestamp),
          type: Number(r.type),
          typeName: r.type_name,
          evidence: evidenceLabel(Number(r.evidence)),
          sourceRef: r.source_ref,
          payloadHash: r.payload_hash,
          canonicalPayload: parsedPayload,
          rawCanonicalJson: allowPlaintext ? r.canonical_payload : null,
          salt: allowPlaintext ? r.salt : null,
          shredded: Boolean(r.shredded),
          summary: r.summary,
          txHash: r.tx_hash,
          logIndex: r.log_index === null ? null : Number(r.log_index),
          blockNumber: r.block_number === null ? null : Number(r.block_number),
          epoch: r.epoch === null ? null : Number(r.epoch),
          anchorTxHash: r.anchor_tx_hash,
          finality: normalizeEpochFinality(r.epoch_status, r.anchor_tx_hash),
        };

        const hasEpoch = r.epoch !== null && r.epoch_root !== null && r.machine_root !== null;
        const machineLeaf = hasEpoch
          ? {
              machineId: detail.machineId,
              fromSeq: Number(r.from_seq),
              toSeq: Number(r.to_seq),
              machineRoot: r.machine_root!,
              lastRecordHash: r.last_record_hash!,
              leafHash: computeMachineLeaf({
                machineId: detail.machineId as Hex,
                fromSeq: BigInt(r.from_seq!),
                toSeq: BigInt(r.to_seq!),
                machineRoot: r.machine_root! as Hex,
                lastRecordHash: r.last_record_hash! as Hex,
              }),
            }
          : null;

        return {
          record: detail,
          prevChain: {
            prevSeq: seqNum > 1 ? seqNum - 1 : null,
            prevHash: detail.prevHash,
          },
          recordProof: hasEpoch ? (r.record_proofs?.[String(seqNum)] ?? []) : [],
          machineLeaf,
          epochProof: hasEpoch ? (r.machine_proof ?? []) : [],
          epoch: hasEpoch
            ? {
                epoch: Number(r.epoch),
                root: r.epoch_root!,
                prevRoot: r.prev_root!,
                machineCount: Number(r.machine_count),
                recordCount: Number(r.record_count),
                urgent: Boolean(r.urgent),
                txHash: r.anchor_tx_hash,
                anchoredAt: r.anchored_at
                  ? Math.floor(new Date(r.anchored_at).getTime() / 1000)
                  : null,
                finality: normalizeEpochFinality(r.epoch_status, r.anchor_tx_hash),
              }
            : null,
          contract: {
            chainId,
            address: anchorAddress,
          },
        };
      });

      return { items, nextCursor };
    },

    async getEpochDetail(epoch: number) {
      const res = await pool.query<{
        epoch: number;
        root: string;
        prev_root: string;
        machine_count: number;
        record_count: number;
        urgent: boolean;
        status: string;
        tx_hash: string | null;
        block_number: number | null;
        gas_used: string | null;
        gas_cost_usd: string | null;
        anchored_at: Date | null;
        l1_posted_at: Date | null;
        finalized_at: Date | null;
      }>(`SELECT * FROM "${APP_SCHEMA}".memory_epochs WHERE epoch = $1 LIMIT 1`, [epoch]);

      const r = res.rows[0];
      if (!r) return null;

      return {
        epoch: Number(r.epoch),
        root: r.root,
        prevRoot: r.prev_root,
        machineCount: Number(r.machine_count),
        recordCount: Number(r.record_count),
        urgent: Boolean(r.urgent),
        status: r.status,
        finality: normalizeEpochFinality(r.status, r.tx_hash),
        txHash: r.tx_hash,
        blockNumber: r.block_number === null ? null : Number(r.block_number),
        gasUsed: r.gas_used,
        gasCostUsd: r.gas_cost_usd,
        anchoredAt: r.anchored_at ? Math.floor(new Date(r.anchored_at).getTime() / 1000) : null,
        l1PostedAt: r.l1_posted_at ? Math.floor(new Date(r.l1_posted_at).getTime() / 1000) : null,
        finalizedAt: r.finalized_at ? Math.floor(new Date(r.finalized_at).getTime() / 1000) : null,
        explorerUrl: r.tx_hash ? `${explorerBaseUrl}/tx/${r.tx_hash}` : null,
      };
    },

    async getAllEpochRoots() {
      const res = await pool.query<{
        epoch: number;
        root: string;
        prev_root: string;
        anchored_at: Date | null;
        tx_hash: string | null;
      }>(
        `SELECT epoch, root, prev_root, anchored_at, tx_hash
         FROM "${APP_SCHEMA}".memory_epochs
         WHERE tx_hash IS NOT NULL
         ORDER BY epoch ASC`,
      );
      return res.rows.map((r) => ({
        epoch: Number(r.epoch),
        root: r.root,
        prevRoot: r.prev_root,
        anchoredAt: r.anchored_at ? Math.floor(new Date(r.anchored_at).getTime() / 1000) : null,
        txHash: r.tx_hash,
      }));
    },

    async getStats(): Promise<MemoryGlobalStats> {
      const countsRes = await pool.query<{
        total_records: string;
        tracked_machines: string;
        total_epochs: string;
        anchored_epochs: string;
      }>(`
        SELECT
          (SELECT count(*) FROM "${APP_SCHEMA}".memory_records) as total_records,
          (SELECT count(DISTINCT machine_id) FROM "${APP_SCHEMA}".memory_records
            WHERE ${excludeSimSql("machine_id")}) as tracked_machines,
          (SELECT count(*) FROM "${APP_SCHEMA}".memory_epochs WHERE tx_hash IS NOT NULL) as total_epochs,
          (SELECT count(*) FROM "${APP_SCHEMA}".memory_epochs WHERE tx_hash IS NOT NULL) as anchored_epochs
      `);

      const recentRes = await pool.query<{
        epoch: number;
        root: string;
        prev_root: string;
        machine_count: number;
        record_count: number;
        urgent: boolean;
        status: string;
        tx_hash: string | null;
        block_number: number | null;
        gas_used: string | null;
        gas_cost_usd: string | null;
        anchored_at: Date | null;
        l1_posted_at: Date | null;
        finalized_at: Date | null;
      }>(
        `SELECT * FROM "${APP_SCHEMA}".memory_epochs
         WHERE tx_hash IS NOT NULL
         ORDER BY epoch DESC LIMIT 20`,
      );

      const recentEpochs: MemoryEpochDetail[] = recentRes.rows.map((r) => ({
        epoch: Number(r.epoch),
        root: r.root,
        prevRoot: r.prev_root,
        machineCount: Number(r.machine_count),
        recordCount: Number(r.record_count),
        urgent: Boolean(r.urgent),
        status: r.status,
        finality: normalizeEpochFinality(r.status, r.tx_hash),
        txHash: r.tx_hash,
        blockNumber: r.block_number === null ? null : Number(r.block_number),
        gasUsed: r.gas_used,
        gasCostUsd: r.gas_cost_usd,
        anchoredAt: r.anchored_at ? Math.floor(new Date(r.anchored_at).getTime() / 1000) : null,
        l1PostedAt: r.l1_posted_at ? Math.floor(new Date(r.l1_posted_at).getTime() / 1000) : null,
        finalizedAt: r.finalized_at ? Math.floor(new Date(r.finalized_at).getTime() / 1000) : null,
        explorerUrl: r.tx_hash ? `${explorerBaseUrl}/tx/${r.tx_hash}` : null,
      }));

      const latestAnchored = recentEpochs[0] ?? null;
      const cRow = countsRes.rows[0];

      return {
        totalRecords: Number(cRow?.total_records ?? 0),
        trackedMachines: Number(cRow?.tracked_machines ?? 0),
        totalEpochs: Number(cRow?.total_epochs ?? 0),
        anchoredEpochs: Number(cRow?.anchored_epochs ?? 0),
        lastAnchor: latestAnchored
          ? {
              epoch: latestAnchored.epoch,
              root: latestAnchored.root,
              txHash: latestAnchored.txHash,
              anchoredAt: latestAnchored.anchoredAt,
              finality: latestAnchored.finality,
              machineCount: latestAnchored.machineCount,
              recordCount: latestAnchored.recordCount,
              explorerUrl: latestAnchored.explorerUrl,
            }
          : null,
        recentEpochs,
        contracts: {
          chainId,
          anchorAddress,
          anchorerAddress,
          explorerBaseUrl,
        },
      };
    },

    async listFleetRecords({ operator, limit, cursor, typeFilter }) {
      const opLower = operator.toLowerCase();
      const machineIds = new Set<string>(
        opLower === CANONICAL_REFERENCE_OPERATOR
          ? REFERENCE_MACHINES_STATIC.map((m) => m.machineId.toLowerCase())
          : [],
      );
      try {
        const mRes = await pool.query<{ id: string }>(
          `SELECT id FROM "${PONDER_SCHEMA}".machines WHERE lower(operator) = $1`,
          [opLower],
        );
        for (const row of mRes.rows) machineIds.add(row.id.toLowerCase());
      } catch {
        // Ponder table optional
      }

      if (machineIds.size === 0) return { items: [], nextCursor: null };

      const idList = Array.from(machineIds);
      const conditions = [`r.machine_id = ANY($1::text[])`];
      const values: unknown[] = [idList];

      if (cursor) {
        const parts = String(cursor).split(":");
        const tsNum = Number(parts[0]);
        if (
          parts.length === 3 &&
          Number.isFinite(tsNum) &&
          /^0x[0-9a-f]{64}$/i.test(parts[1]) &&
          Number.isFinite(Number(parts[2]))
        ) {
          const midVal = parts[1].toLowerCase();
          const seqNum = Number(parts[2]);
          values.push(tsNum, midVal, seqNum);
          const tsIdx = values.length - 2;
          const midIdx = values.length - 1;
          const seqIdx = values.length;
          conditions.push(
            `(r.timestamp < $${tsIdx} OR (r.timestamp = $${tsIdx} AND (r.machine_id < $${midIdx} OR (r.machine_id = $${midIdx} AND r.seq < $${seqIdx}))))`,
          );
        } else if (Number.isFinite(tsNum)) {
          values.push(tsNum);
          conditions.push(`r.timestamp < $${values.length}`);
        }
      }
      if (typeFilter && typeFilter.toLowerCase() !== "all") {
        values.push(typeFilter.toUpperCase());
        conditions.push(`r.type_name = $${values.length}`);
      }
      values.push(limit + 1);

      const res = await pool.query<{
        machine_id: string;
        seq: number;
        type: number;
        type_name: string;
        evidence: number;
        timestamp: number;
        summary: string;
        tx_hash: string | null;
        record_hash: string;
        prev_hash: string;
        epoch: number | null;
        epoch_status: string | null;
        anchor_tx_hash: string | null;
        shredded: boolean | null;
      }>(
        `SELECT r.machine_id, r.seq, r.type, r.type_name, r.evidence, r.timestamp, r.summary, r.tx_hash,
                r.record_hash, r.prev_hash, e.epoch, e.status as epoch_status,
                e.tx_hash as anchor_tx_hash, s.shredded
         FROM "${APP_SCHEMA}".memory_records r
         LEFT JOIN "${APP_SCHEMA}".memory_machine_epochs me
           ON me.machine_id = r.machine_id AND r.seq BETWEEN me.from_seq AND me.to_seq
         LEFT JOIN "${APP_SCHEMA}".memory_epochs e ON e.epoch = me.epoch AND e.tx_hash IS NOT NULL
         LEFT JOIN "${APP_SCHEMA}".memory_salts s ON s.record_id = r.id
         WHERE ${conditions.join(" AND ")}
         ORDER BY r.timestamp DESC, r.machine_id DESC, r.seq DESC
         LIMIT $${values.length}`,
        values,
      );

      const hasMore = res.rows.length > limit;
      const sliced = res.rows.slice(0, limit);
      const tail = sliced[sliced.length - 1];
      return {
        items: sliced.map((r) => {
          const meta = resolveStaticMachineMeta(r.machine_id);
          return {
            machineId: r.machine_id,
            machineLabel: meta?.label ?? `${r.machine_id.slice(0, 10)}...`,
            seq: Number(r.seq),
            type: Number(r.type),
            typeName: r.type_name,
            timestamp: Number(r.timestamp),
            summary: r.summary,
            evidence: evidenceLabel(Number(r.evidence)),
            finality: normalizeEpochFinality(r.epoch_status, r.anchor_tx_hash),
            epoch: r.epoch === null ? null : Number(r.epoch),
            txHash: r.tx_hash,
            anchorTxHash: r.anchor_tx_hash,
            recordHash: r.record_hash,
            prevHash: r.prev_hash,
            shredded: Boolean(r.shredded),
          };
        }),
        nextCursor: hasMore && tail ? `${tail.timestamp}:${tail.machine_id}:${tail.seq}` : null,
      };
    },

    async *exportMachineJsonlLines(machineId: Hex) {
      const normId = machineId.toLowerCase() as Hex;
      const seqRes = await pool.query<{ seq: number }>(
        `SELECT seq FROM "${APP_SCHEMA}".memory_records WHERE machine_id = $1 ORDER BY seq ASC`,
        [normId],
      );
      for (const row of seqRes.rows) {
        const proof = await this.getRecordProof(normId, Number(row.seq), true);
        if (proof) {
          yield `${JSON.stringify(proof)}\n`;
        }
      }
    },
  };
}
