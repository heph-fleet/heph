import {
  ANAMNESIS_EVENT_TYPE,
  HISTOR_MAX_WITNESS_SEQ,
  HISTOR_TIMESTAMP_TOLERANCE_SECONDS,
  buildWitnessTypedData,
  computeOffchainSourceRef,
  computeWitnessPayloadHash,
  isHistorWitnessKind,
  parseHistorReport,
  type AnamnesisEventTypeCode,
  type HistorReport,
  type WitnessStatement,
} from "@heph/anamnesis";
import type { Pool, PoolClient } from "pg";
import { isAddress, recoverTypedDataAddress, type Address, type Hex } from "viem";
import { APP_SCHEMA } from "../db/connection";

/** A row for `memory_outbox`; the memory writer turns it into an Anamnesis record. */
export interface HistorOutboxEvent {
  machineId: Hex;
  eventType: AnamnesisEventTypeCode;
  eventName: string;
  sourceRef: Hex;
  eventTimestamp: number;
  payload: Record<string, unknown>;
  summary: string;
  txHash: Hex | null;
}

export interface HistorWitnessStore {
  getActiveWitnessKey(machineId: Hex): Promise<Address | null>;
  /**
   * Atomically advances witnessSeq (only from exactly `witnessSeq - 1`) and queues the record.
   * Either both happen or neither does.
   */
  acceptStatement(
    witnessSeq: number,
    event: HistorOutboxEvent,
  ): Promise<{ accepted: true } | { accepted: false; expectedSeq: number }>;
  /** Queues a rejection record. Duplicate sourceRefs are ignored. */
  recordRejection(event: HistorOutboxEvent): Promise<void>;
}

export type WitnessRejectionCode =
  "PAYLOAD_HASH_MISMATCH" | "BAD_SIGNATURE" | "TIMESTAMP_OUT_OF_RANGE" | "SEQ_OUT_OF_ORDER";

export type WitnessResult =
  | { ok: true; witnessSeq: number; sourceRef: Hex }
  | {
      ok: false;
      status: 400 | 401 | 404 | 409;
      code: WitnessRejectionCode | "INVALID_REQUEST" | "NO_WITNESS_KEY";
      message: string;
      expectedSeq?: number;
    };

export interface WitnessSubmission extends WitnessStatement {
  payload: HistorReport;
  signature: Hex;
}

const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;
const SIGNATURE_RE = /^0x[0-9a-fA-F]{130}$/;
const SUBMISSION_FIELDS = [
  "kind",
  "machineId",
  "payload",
  "payloadHash",
  "signature",
  "timestamp",
  "witnessSeq",
].join(",");

/** Shape validation only. Returns null for anything that is not a well-formed submission. */
export function parseWitnessSubmission(body: unknown): WitnessSubmission | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const data = body as Record<string, unknown>;
  if (Object.keys(data).sort().join(",") !== SUBMISSION_FIELDS) return null;

  const { machineId, witnessSeq, timestamp, kind, payload, payloadHash, signature } = data;
  if (typeof machineId !== "string" || !BYTES32_RE.test(machineId)) return null;
  if (typeof payloadHash !== "string" || !BYTES32_RE.test(payloadHash)) return null;
  if (typeof signature !== "string" || !SIGNATURE_RE.test(signature)) return null;
  if (!Number.isInteger(witnessSeq)) return null;
  if ((witnessSeq as number) < 1 || (witnessSeq as number) > HISTOR_MAX_WITNESS_SEQ) return null;
  if (!Number.isSafeInteger(timestamp) || (timestamp as number) < 0) return null;
  if (!isHistorWitnessKind(kind)) return null;
  const report = parseHistorReport(kind, payload);
  if (!report) return null;

  return {
    machineId: machineId.toLowerCase() as Hex,
    witnessSeq: witnessSeq as number,
    timestamp: timestamp as number,
    kind,
    payload: report,
    payloadHash: payloadHash.toLowerCase() as Hex,
    signature: signature as Hex,
  };
}

/**
 * Rejections are written to an append-only chain, so they are bounded: at most one record per
 * machine, reason and hour. Only machines with a registered witness key can produce one.
 */
function rejectionEvent(
  submission: WitnessSubmission,
  reason: WitnessRejectionCode,
  now: number,
): HistorOutboxEvent {
  const hour = Math.floor(now / 3600);
  return {
    machineId: submission.machineId,
    eventType: ANAMNESIS_EVENT_TYPE.WITNESS_REJECTED,
    eventName: "WITNESS_REJECTED",
    sourceRef: computeOffchainSourceRef(`histor_reject:${submission.machineId}:${reason}:${hour}`),
    eventTimestamp: now,
    payload: { reason, claimedWitnessSeq: submission.witnessSeq, kind: submission.kind },
    summary: `Witness statement rejected: ${reason}`,
    txHash: null,
  };
}

export async function submitWitnessStatement(params: {
  store: HistorWitnessStore;
  body: unknown;
  chainId: number;
  machineRegistry: Address;
  /** Server time in unix seconds. */
  now: number;
}): Promise<WitnessResult> {
  const { store, now } = params;
  const submission = parseWitnessSubmission(params.body);
  if (!submission) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_REQUEST",
      message: "Malformed witness statement or report fields",
    };
  }

  const witnessKey = await store.getActiveWitnessKey(submission.machineId);
  if (!witnessKey) {
    return {
      ok: false,
      status: 404,
      code: "NO_WITNESS_KEY",
      message: "No active witness key is registered for this machine",
    };
  }

  const reject = async (
    status: 400 | 401 | 409,
    code: WitnessRejectionCode,
    message: string,
    expectedSeq?: number,
  ): Promise<WitnessResult> => {
    await store.recordRejection(rejectionEvent(submission, code, now));
    return { ok: false, status, code, message, expectedSeq };
  };

  if (computeWitnessPayloadHash(submission.payload) !== submission.payloadHash) {
    return reject(400, "PAYLOAD_HASH_MISMATCH", "payloadHash does not match the report");
  }

  let signer: Address | null = null;
  try {
    signer = await recoverTypedDataAddress({
      ...buildWitnessTypedData({
        chainId: params.chainId,
        machineRegistry: params.machineRegistry,
        statement: submission,
      }),
      signature: submission.signature,
    });
  } catch {
    signer = null;
  }
  if (!signer || signer.toLowerCase() !== witnessKey.toLowerCase()) {
    return reject(401, "BAD_SIGNATURE", "Signature does not match the registered witness key");
  }

  if (Math.abs(now - submission.timestamp) > HISTOR_TIMESTAMP_TOLERANCE_SECONDS) {
    return reject(
      400,
      "TIMESTAMP_OUT_OF_RANGE",
      `Timestamp must be within ${HISTOR_TIMESTAMP_TOLERANCE_SECONDS} seconds of server time`,
    );
  }

  const sourceRef = computeOffchainSourceRef(
    `histor:${submission.machineId}:${submission.witnessSeq}`,
  );
  const outcome = await store.acceptStatement(submission.witnessSeq, {
    machineId: submission.machineId,
    eventType: ANAMNESIS_EVENT_TYPE[submission.kind],
    eventName: submission.kind,
    sourceRef,
    eventTimestamp: now,
    payload: {
      witnessSeq: submission.witnessSeq,
      timestamp: submission.timestamp,
      kind: submission.kind,
      payloadHash: submission.payloadHash,
      witnessAddress: witnessKey.toLowerCase(),
      signature: submission.signature,
      report: { ...submission.payload },
    },
    summary:
      submission.kind === "FIRMWARE_REPORTED"
        ? "Machine reported its firmware version (attested)"
        : "Machine reported its health (attested)",
    txHash: null,
  });

  if (!outcome.accepted) {
    return reject(
      409,
      "SEQ_OUT_OF_ORDER",
      `witnessSeq must be ${outcome.expectedSeq}`,
      outcome.expectedSeq,
    );
  }

  return { ok: true, witnessSeq: submission.witnessSeq, sourceRef };
}

async function insertOutbox(client: Pick<PoolClient, "query">, event: HistorOutboxEvent) {
  await client.query(
    `insert into "${APP_SCHEMA}".memory_outbox
       (id, machine_id, event_type, event_name, source_ref, event_timestamp, payload, summary, tx_hash, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
     on conflict (source_ref) do nothing`,
    [
      `${event.eventName}:${event.sourceRef}`,
      event.machineId,
      event.eventType,
      event.eventName,
      event.sourceRef,
      event.eventTimestamp,
      JSON.stringify(event.payload),
      event.summary,
      event.txHash,
    ],
  );
}

async function inTransaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Database errors are deliberately propagated: a statement is never reported accepted unless stored. */
export function createPgHistorWitnessStore(pool: Pool): HistorWitnessStore {
  return {
    async getActiveWitnessKey(machineId) {
      const res = await pool.query<{ witness_address: string }>(
        `select witness_address from "${APP_SCHEMA}".histor_witness_keys
          where machine_id = $1 and status = 'active'`,
        [machineId.toLowerCase()],
      );
      return (res.rows[0]?.witness_address as Address | undefined) ?? null;
    },

    acceptStatement(witnessSeq, event) {
      return inTransaction(pool, async (client) => {
        await client.query(
          `insert into "${APP_SCHEMA}".histor_witness_state (machine_id) values ($1)
           on conflict (machine_id) do nothing`,
          [event.machineId],
        );
        // The conditional update row-locks the machine, so concurrent submissions serialize here.
        const claimed = await client.query(
          `update "${APP_SCHEMA}".histor_witness_state
              set last_witness_seq = $2::int, updated_at = now()
            where machine_id = $1 and last_witness_seq = $2::int - 1`,
          [event.machineId, witnessSeq],
        );
        if ((claimed.rowCount ?? 0) === 0) {
          const current = await client.query<{ last_witness_seq: number }>(
            `select last_witness_seq from "${APP_SCHEMA}".histor_witness_state where machine_id = $1`,
            [event.machineId],
          );
          return {
            accepted: false as const,
            expectedSeq: Number(current.rows[0]?.last_witness_seq ?? 0) + 1,
          };
        }
        await insertOutbox(client, event);
        return { accepted: true as const };
      });
    },

    async recordRejection(event) {
      await insertOutbox(pool, event);
    },
  };
}

/** Thrown when an older registration transaction is submitted after a newer one. */
export class WitnessRegistrationSupersededError extends Error {
  constructor() {
    super("A newer witness key registration already exists for this machine");
    this.name = "WitnessRegistrationSupersededError";
  }
}

/**
 * Stores a machine's witness key (revoking the previous one) and queues the
 * WITNESS_KEY_REGISTERED record, atomically and idempotently. The caller must already have
 * verified the operator's registration transaction on-chain (see histor-registration.ts).
 */
export function registerWitnessKey(
  pool: Pool,
  params: {
    machineId: Hex;
    witnessAddress: Address;
    registeredTx: Hex;
    registeredBlock?: number | null;
    registeredAt: number;
  },
): Promise<{ sourceRef: Hex; status: "registered" | "already_registered" }> {
  const machineId = params.machineId.toLowerCase() as Hex;
  const witness = params.witnessAddress.toLowerCase();
  const registeredTx = params.registeredTx.toLowerCase() as Hex;
  if (!BYTES32_RE.test(machineId) || !BYTES32_RE.test(registeredTx) || !isAddress(witness)) {
    throw new Error("Invalid witness key registration");
  }
  const id = `${machineId}:${registeredTx}:${witness}`;
  const sourceRef = computeOffchainSourceRef(`histor_key:${id}`);

  return inTransaction(pool, async (client) => {
    await client.query("select pg_advisory_xact_lock(hashtext($1))", [`histor_key:${machineId}`]);

    const existing = await client.query<{ status: string }>(
      `select status from "${APP_SCHEMA}".histor_witness_keys where id = $1`,
      [id],
    );
    if (existing.rows[0]) {
      if (existing.rows[0].status !== "active") throw new WitnessRegistrationSupersededError();
      return { sourceRef, status: "already_registered" as const };
    }

    const active = await client.query<{ registered_block: number | null }>(
      `select registered_block from "${APP_SCHEMA}".histor_witness_keys
        where machine_id = $1 and status = 'active'`,
      [machineId],
    );
    const activeBlock = active.rows[0]?.registered_block;
    if (activeBlock != null && params.registeredBlock != null) {
      if (params.registeredBlock < Number(activeBlock)) {
        throw new WitnessRegistrationSupersededError();
      }
    }

    await client.query(
      `update "${APP_SCHEMA}".histor_witness_keys
          set status = 'revoked', revoked_tx = $2, revoked_at = $3
        where machine_id = $1 and status = 'active'`,
      [machineId, registeredTx, params.registeredAt],
    );
    await client.query(
      `insert into "${APP_SCHEMA}".histor_witness_keys
         (id, machine_id, witness_address, registered_tx, registered_block, registered_at)
       values ($1, $2, $3, $4, $5, $6)`,
      [id, machineId, witness, registeredTx, params.registeredBlock ?? null, params.registeredAt],
    );
    await insertOutbox(client, {
      machineId,
      eventType: ANAMNESIS_EVENT_TYPE.WITNESS_KEY_REGISTERED,
      eventName: "WITNESS_KEY_REGISTERED",
      sourceRef,
      eventTimestamp: params.registeredAt,
      payload: { witnessAddress: witness, registeredTx },
      summary: "Operator registered a witness key",
      txHash: registeredTx,
    });
    return { sourceRef, status: "registered" as const };
  });
}
