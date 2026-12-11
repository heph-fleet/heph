#!/usr/bin/env bun
/**
 * One-off crypto-shredding of one Anamnesis record's stored payload (EDPB Guidelines 02/2025):
 * wipes the plaintext payload and salt, appends a CORRECTION record referencing it, and never
 * touches `memory_records` or the hash chain (`recordHash`/`payloadHash` stay exactly as they
 * were, so every later record's chain still verifies).
 *
 * Written for TensorGrid record seq 56 (job_PwLLEGSndBOm's VENDOR_RECEIPT), whose stored payload
 * was found to carry the job's own output against `heph-tensorgrid-brief.md` §4 item E — see
 * `docs/plans/26-tensorgrid-live.md` §4.7. Kept generic so it can be reused for a future record,
 * not deleted after this one run.
 *
 * Usage (run where production's DATABASE_URL is available, e.g. `railway run --service app`):
 *   bun scripts/anamnesis-shred.ts <machineId> <seq> [reason]
 */
import "dotenv/config";
import type { Hex } from "viem";
import { closeDatabase, pool } from "../backend/src/db/connection";
import {
  createPgMemoryWriterStore,
  shredMemoryRecord,
} from "../backend/src/services/memory-writer";

async function main() {
  const [machineId, seqArg, reason] = process.argv.slice(2);
  if (!machineId || !/^0x[0-9a-fA-F]{64}$/.test(machineId) || !seqArg || !/^\d+$/.test(seqArg)) {
    console.error("Usage: bun scripts/anamnesis-shred.ts <machineId> <seq> [reason]");
    process.exit(1);
  }
  const targetSeq = Number(seqArg);
  const store = createPgMemoryWriterStore(pool);
  const correction = await shredMemoryRecord(store, machineId as Hex, targetSeq, reason);
  console.log("Shredded. Correction record:");
  console.log(JSON.stringify(correction, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeDatabase().catch(() => {}));
