import { keccak256, toBytes, type Hex } from "viem";
import {
  ANAMNESIS_EVENT_TYPE,
  EVENT_NAME_BY_CODE,
  canonicalizeJson,
  computeOffchainSourceRef,
  type AnamnesisEventTypeCode,
} from "@heph/anamnesis";
import { APP_SCHEMA, pool } from "../db/connection";

export interface MemoryOutboxItem {
  id: string;
  machineId: string;
  eventType: AnamnesisEventTypeCode;
  eventName: string;
  sourceRef: Hex;
  eventTimestamp: number;
  payload: Record<string, unknown>;
  summary: string;
  txHash: string | null;
  createdAt: string;
}

// In-memory staging buffer when PostgreSQL is offline (unit tests / local dev without DB)
const inMemoryOutbox: MemoryOutboxItem[] = [];
const seenSourceRefs = new Set<string>();

export function clearInMemoryOutbox(): void {
  inMemoryOutbox.length = 0;
  seenSourceRefs.clear();
}

export function getInMemoryOutbox(): MemoryOutboxItem[] {
  return [...inMemoryOutbox];
}

export function normalizeRejectionReason(code: string): string {
  switch (code) {
    case "CAP_EXCEEDED_DAILY":
      return "DailyCapExceeded";
    case "CAP_EXCEEDED_PER_TX":
      return "PerSwapCapExceeded";
    case "MACHINE_FROZEN":
    case "FLEET_FROZEN":
      return "MachineFrozen";
    case "SENTINEL_HOLD":
      return "SENTINEL_HOLD";
    case "BUNDLER_REJECTED":
      return "BundlerRejected";
    default:
      return code;
  }
}

export async function enqueueMemoryOutboxEvent(params: {
  machineId: string;
  eventType: AnamnesisEventTypeCode;
  requestId: string;
  eventTimestamp?: number;
  payload: Record<string, unknown>;
  summary: string;
  txHash?: string | null;
}): Promise<MemoryOutboxItem> {
  const normMachineId = params.machineId.toLowerCase();
  const eventName = EVENT_NAME_BY_CODE[params.eventType];
  const sourceRef = computeOffchainSourceRef(params.requestId);
  const eventTimestamp = params.eventTimestamp ?? Math.floor(Date.now() / 1000);
  const id = `${eventName}:${sourceRef}`;

  const item: MemoryOutboxItem = {
    id,
    machineId: normMachineId,
    eventType: params.eventType,
    eventName,
    sourceRef,
    eventTimestamp,
    payload: params.payload,
    summary: params.summary,
    txHash: params.txHash ?? null,
    createdAt: new Date().toISOString(),
  };

  if (!seenSourceRefs.has(sourceRef)) {
    seenSourceRefs.add(sourceRef);
    inMemoryOutbox.push(item);
  }

  try {
    await pool.query(
      `insert into "${APP_SCHEMA}".memory_outbox
       (id, machine_id, event_type, event_name, source_ref, event_timestamp, payload, summary, tx_hash, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
       on conflict (source_ref) do nothing`,
      [
        item.id,
        item.machineId,
        item.eventType,
        item.eventName,
        item.sourceRef,
        item.eventTimestamp,
        JSON.stringify(item.payload),
        item.summary,
        item.txHash,
      ],
    );
  } catch {
    // Graceful fallback when running unit tests without Postgres attached
  }

  return item;
}

export async function recordFacilitatorRejectionToMemory(params: {
  machineId: string;
  requestId: string;
  rawCode: string;
  amountUsdg?: string;
  merchantAddress?: string;
  endpoint?: string;
}): Promise<MemoryOutboxItem> {
  const reason = normalizeRejectionReason(params.rawCode);
  const payload: Record<string, unknown> = {
    reason,
    rawCode: params.rawCode,
    requestId: params.requestId,
    ...(params.amountUsdg !== undefined ? { amountUsdg: params.amountUsdg } : {}),
    ...(params.merchantAddress ? { recipient: params.merchantAddress.toLowerCase() } : {}),
    ...(params.endpoint ? { endpoint: params.endpoint } : {}),
  };

  return enqueueMemoryOutboxEvent({
    machineId: params.machineId,
    eventType: ANAMNESIS_EVENT_TYPE.PAYMENT_REJECTED,
    requestId: params.requestId,
    payload,
    summary: `Payment rejected by facilitator: ${reason}`,
    txHash: null,
  });
}

export async function recordSentinelTriggerToMemory(params: {
  triggerId: string;
  machineId: string;
  ruleCode: string;
  mode: "freeze" | "alert" | "suppressed";
  measuredValue: unknown;
  threshold: unknown;
  details: string;
  evidence: Record<string, unknown>;
  txHash?: string | null;
  ruleVersion?: string;
}): Promise<MemoryOutboxItem> {
  const decisionInput = canonicalizeJson({
    rule: params.ruleCode,
    measuredValue: params.measuredValue,
    threshold: params.threshold,
    evidence: params.evidence,
    ruleVersion: params.ruleVersion ?? "sentinel-v1.5",
  });
  const decisionInputHash = keccak256(toBytes(decisionInput));

  const payload: Record<string, unknown> = {
    rule: params.ruleCode,
    mode: params.mode,
    measuredValue: params.measuredValue,
    threshold: params.threshold,
    decisionInputHash,
    ruleVersion: params.ruleVersion ?? "sentinel-v1.5",
    ...(params.txHash ? { txHash: params.txHash } : {}),
  };

  return enqueueMemoryOutboxEvent({
    machineId: params.machineId,
    eventType: ANAMNESIS_EVENT_TYPE.SENTINEL_TRIGGER,
    requestId: params.triggerId,
    payload,
    summary: `Sentinel triggered ${params.ruleCode} (${params.mode})`,
    txHash: params.txHash ?? null,
  });
}
