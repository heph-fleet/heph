/** Writes the outcome of a receipt check into the machine's Anamnesis memory. */
import { ANAMNESIS_EVENT_TYPE } from "@heph/anamnesis";
import { enqueueMemoryOutboxEvent } from "../memory-outbox";
import type { ReceiptCheck } from "./receipt";

export function recordVendorReceipt(
  machineId: string,
  check: ReceiptCheck,
  /** Whether the receipt covers the answer received; null when it records no hash. */
  responseMatches: boolean | null = null,
  /** Whether it covers the question asked; null when unknown. */
  requestMatches: boolean | null = null,
  /** The signed request hash itself, for the record; never the request it came from. */
  requestHash: string | null = null,
  /** The signed response hash itself, for the record; never the response it came from. */
  responseHash: string | null = null,
) {
  const common = {
    vendor: "offrouter",
    receiptId: check.receiptId,
    receiptUrl: check.receiptUrl,
    receiptHash: check.receiptHash,
  };
  if (!check.valid) {
    console.error(
      `[ALERT:HIGH] [offrouter] receipt ${check.receiptId} is INVALID: ${check.reason}`,
    );
    return enqueueMemoryOutboxEvent({
      machineId,
      eventType: ANAMNESIS_EVENT_TYPE.VENDOR_RECEIPT_INVALID,
      requestId: `offrouter:${check.receiptId}:invalid:${check.receiptHash ?? "none"}`,
      payload: { ...common, reason: check.reason },
      summary: "OffRouter receipt did not verify",
    });
  }
  if (!check.knownRelease) {
    console.warn(
      `[ALERT] [offrouter] receipt ${check.receiptId} comes from a software release not seen before: ${check.composeHash}`,
    );
  }
  if (responseMatches === false) {
    console.error(
      `[ALERT:HIGH] [offrouter] receipt ${check.receiptId} does not cover the answer received`,
    );
  }
  return enqueueMemoryOutboxEvent({
    machineId,
    eventType: ANAMNESIS_EVENT_TYPE.VENDOR_RECEIPT,
    requestId: `offrouter:${check.receiptId}`,
    eventTimestamp: check.servedAt,
    payload: {
      ...common,
      model: check.model,
      servedAt: check.servedAt,
      attester: check.attester,
      attestationHash: check.attestationHash,
      composeHash: check.composeHash,
      knownRelease: check.knownRelease,
      requestMatches,
      responseMatches,
      requestHash,
      responseHash,
    },
    summary: `Inference receipt signed by OffRouter's enclave${check.model ? ` (${check.model})` : ""}`,
  });
}
