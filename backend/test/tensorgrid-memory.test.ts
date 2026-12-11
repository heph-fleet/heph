/**
 * The TensorGrid receipt record must never carry the job's own input or output, per
 * `heph-tensorgrid-brief.md` §4 item E — only the receipt hash, the anchor tx, the job id, the
 * time, and the attesting relayer.
 */
import { describe, expect, it } from "bun:test";
import { TENSORGRID_CONFIG } from "@heph/shared/config/tensorgrid";
import { clearInMemoryOutbox, getInMemoryOutbox } from "../src/services/memory-outbox";
import { recordVendorReceipt } from "../src/services/tensorgrid/memory";
import type { ReceiptCheck } from "../src/services/tensorgrid/receipt";

const MACHINE = "0x" + "1".repeat(64);

const validCheck: ReceiptCheck = {
  valid: true,
  jobId: "job_PwLLEGSndBOm",
  leaf: "0x4e9abb2eeb575f044f2739bdfc06774d804bc90640f6b1a8e35e2a98e78bf831",
  anchorTx: "0x94e1ce19974766ba0f054d53a0438f7bae7a0edffcdf60913b924ccb744a3c42",
  status: "anchored",
  fields: {
    completed_at: "2026-12-10T17:11:32.926Z",
    result: { preset: "draw", answer: "coin: tails", counts: [["00000000", 2]] },
  },
};

describe("TensorGrid receipt memory", () => {
  it("records only the hash, anchor, job id, time and attester — never the job's own content", async () => {
    clearInMemoryOutbox();
    await recordVendorReceipt(MACHINE, validCheck);
    const [item] = getInMemoryOutbox();
    expect(item!.payload).toEqual({
      vendor: "tensorgrid",
      jobId: "job_PwLLEGSndBOm",
      leaf: validCheck.leaf,
      anchorTx: validCheck.anchorTx,
      attester: TENSORGRID_CONFIG.anchorRelayer,
    });
    expect(JSON.stringify(item!.payload)).not.toContain("answer");
    expect(JSON.stringify(item!.payload)).not.toContain("counts");
    // The job's own completed_at becomes the record's timestamp, not record-write time.
    expect(item!.eventTimestamp).toBe(Math.floor(Date.parse("2026-12-10T17:11:32.926Z") / 1000));
  });

  it("falls back to record time when the fields carry no completed_at", async () => {
    clearInMemoryOutbox();
    const before = Math.floor(Date.now() / 1000);
    await recordVendorReceipt(MACHINE, { ...validCheck, fields: { result: {} } });
    const [item] = getInMemoryOutbox();
    expect(item!.eventTimestamp).toBeGreaterThanOrEqual(before);
  });

  it("still records nothing but the reason for an invalid receipt", async () => {
    clearInMemoryOutbox();
    await recordVendorReceipt(MACHINE, {
      valid: false,
      jobId: "job_bad",
      leaf: null,
      reason: "the leaf does not recompute from its own fields",
    });
    const [item] = getInMemoryOutbox();
    expect(item!.payload).toEqual({
      vendor: "tensorgrid",
      jobId: "job_bad",
      leaf: null,
      reason: "the leaf does not recompute from its own fields",
    });
  });
});
