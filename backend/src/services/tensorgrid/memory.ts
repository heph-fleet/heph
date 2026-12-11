/**
 * Writes the outcome of a receipt check into the machine's Anamnesis memory.
 *
 * Per `heph-tensorgrid-brief.md` §4 item E, the valid-receipt payload carries only the receipt
 * hash, the anchor transaction, the job id and the attesting relayer — never the job's own input
 * or output (`check.fields`, which includes the actual answer, is for the admin API response
 * only, and must not be forwarded here).
 */
import { ANAMNESIS_EVENT_TYPE } from "@heph/anamnesis";
import { TENSORGRID_CONFIG } from "@heph/shared/config/tensorgrid";
import { enqueueMemoryOutboxEvent } from "../memory-outbox";
import type { ReceiptCheck } from "./receipt";

export function recordVendorReceipt(machineId: string, check: ReceiptCheck) {
  const common = { vendor: "tensorgrid", jobId: check.jobId, leaf: check.leaf ?? null };
  if (!check.valid) {
    console.error(`[ALERT:HIGH] [tensorgrid] receipt ${check.jobId} is INVALID: ${check.reason}`);
    return enqueueMemoryOutboxEvent({
      machineId,
      eventType: ANAMNESIS_EVENT_TYPE.VENDOR_RECEIPT_INVALID,
      requestId: `tensorgrid:${check.jobId}:invalid:${check.leaf ?? "none"}`,
      payload: { ...common, reason: check.reason },
      summary: "TensorGrid receipt did not verify",
    });
  }
  const completedAt =
    typeof check.fields.completed_at === "string" ? check.fields.completed_at : null;
  return enqueueMemoryOutboxEvent({
    machineId,
    eventType: ANAMNESIS_EVENT_TYPE.VENDOR_RECEIPT,
    requestId: `tensorgrid:${check.jobId}`,
    ...(completedAt ? { eventTimestamp: Math.floor(Date.parse(completedAt) / 1000) } : {}),
    payload: { ...common, anchorTx: check.anchorTx, attester: TENSORGRID_CONFIG.anchorRelayer },
    summary: "TensorGrid job receipt recomputed and its anchor checked onchain",
  });
}
