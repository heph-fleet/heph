#!/usr/bin/env bun
/**
 * HEPH v1.6 Anamnesis — Historical Backfill for HEPH-REF-001 & HEPH-REF-002 (Scenario A2)
 *
 * Scans on-chain events since initial registration (19 November 2026) and historical
 * facilitator/sentinel database records, sorts strictly chronologically, verifies hash-chain
 * integrity, and persists append-only records into `app.memory_records` & `app.memory_salts`.
 *
 * Usage:
 *   bun run backfill:anamnesis --dry-run
 *   bun run backfill:anamnesis --chain 4663 --from-block 107813662
 */

import "dotenv/config";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, http, type Hex } from "viem";
import { ANAMNESIS_EVENT_TYPE, computeOffchainSourceRef } from "@heph/anamnesis";
import { getActiveChain } from "@heph/shared/chains";
import { APP_SCHEMA, closeDatabase, ensureSchemas, pool } from "../backend/src/db/connection";
import {
  appendMemoryRecords,
  createInMemoryWriterStore,
  createPgMemoryWriterStore,
  fetchOnchainMemoryCandidates,
  verifyStoredMachineChain,
  type NormalizedMemoryCandidate,
} from "../backend/src/services/memory-writer";
import { normalizeRejectionReason } from "../backend/src/services/memory-outbox";

interface ReferenceMachinesFile {
  chainId: number;
  operator: string;
  machines: Array<{
    alias: string;
    name: string;
    machineId: string;
    account: string;
  }>;
}

function parseCli() {
  const args = process.argv.slice(2);
  let chainId = Number(process.env.CHAIN_ID ?? 4663);
  let fromBlock = chainId === 4663 ? 107813662 : 0;
  let toBlock: number | undefined;
  let dryRun = false;
  let includeRef003 = false;
  let allMachines = false;
  let syncCursor = false;
  let chunkSize = 25_000;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--chain" && args[i + 1]) chainId = Number(args[++i]);
    else if (arg === "--from-block" && args[i + 1]) fromBlock = Number(args[++i]);
    else if (arg === "--to-block" && args[i + 1]) toBlock = Number(args[++i]);
    else if (arg === "--chunk" && args[i + 1]) chunkSize = Number(args[++i]);
    else if (arg === "--dry-run") dryRun = true;
    else if (arg === "--include-ref-003") includeRef003 = true;
    else if (arg === "--all-machines") allMachines = true;
    else if (arg === "--sync-cursor") syncCursor = true;
  }

  return { chainId, fromBlock, toBlock, dryRun, includeRef003, allMachines, syncCursor, chunkSize };
}

async function fetchDbHistoricalOffchainCandidates(
  targetMachineIds: Set<string>,
): Promise<NormalizedMemoryCandidate[]> {
  const candidates: NormalizedMemoryCandidate[] = [];
  if (!process.env.DATABASE_URL) return candidates;

  try {
    // 1. Pull historical Facilitator cap/freeze rejections without tx hashes
    const settlements = await pool.query<{
      id: string;
      machine_id: string;
      recipient: string;
      amount: string;
      status: string;
      created_at: Date;
    }>(
      `SELECT id, machine_id, recipient, amount, status, created_at
       FROM "${APP_SCHEMA}".facilitator_settlements
       WHERE status IN ('blocked_by_cap', 'blocked_by_kill_switch', 'blocked_by_policy')
         AND tx_hash IS NULL`,
    );

    for (const row of settlements.rows) {
      const mid = row.machine_id.toLowerCase();
      if (!targetMachineIds.has(mid)) continue;
      const rawCode =
        row.status === "blocked_by_kill_switch" ? "MACHINE_FROZEN" : "CAP_EXCEEDED_DAILY";
      const reason = normalizeRejectionReason(rawCode);
      const reqId = `backfill_fac_${row.id}`;
      candidates.push({
        machineId: mid as Hex,
        timestamp: Math.floor(new Date(row.created_at).getTime() / 1000),
        type: ANAMNESIS_EVENT_TYPE.PAYMENT_REJECTED,
        sourceRef: computeOffchainSourceRef(reqId),
        payload: {
          reason,
          requestId: reqId,
          settlementId: row.id,
          recipient: row.recipient.toLowerCase(),
          amountUsdg: row.amount,
          backfilled: true,
        },
        summary: `Payment rejected by facilitator: ${reason}`,
        txHash: null,
        logIndex: null,
        blockNumber: null,
      });
    }

    // 2. Pull historical Sentinel watchdog freeze/alert/cooldown logs
    const sentinelRows = await pool.query<{
      id: string;
      machine_id: string;
      rule_code: string;
      action_taken: string;
      evidence_payload: Record<string, unknown>;
      tx_hash: string | null;
      created_at: Date;
    }>(
      `SELECT id, machine_id, rule_code, action_taken, evidence_payload, tx_hash, created_at
       FROM "${APP_SCHEMA}".sentinel_logs
       WHERE action_taken IN ('freeze', 'alert', 'cooldown_skipped')`,
    );

    for (const row of sentinelRows.rows) {
      const mid = row.machine_id.toLowerCase();
      if (!targetMachineIds.has(mid)) continue;
      const mode =
        row.action_taken === "cooldown_skipped"
          ? "suppressed"
          : row.action_taken === "alert"
            ? "alert"
            : "freeze";
      const triggerId = `backfill_snt_${row.id}`;
      candidates.push({
        machineId: mid as Hex,
        timestamp: Math.floor(new Date(row.created_at).getTime() / 1000),
        type: ANAMNESIS_EVENT_TYPE.SENTINEL_TRIGGER,
        sourceRef: computeOffchainSourceRef(triggerId),
        payload: {
          rule: row.rule_code,
          mode,
          evidence: row.evidence_payload ?? {},
          ...(row.tx_hash ? { txHash: row.tx_hash.toLowerCase() } : {}),
          backfilled: true,
        },
        summary: `Sentinel triggered ${row.rule_code} (${mode})`,
        txHash: row.tx_hash ? (row.tx_hash.toLowerCase() as Hex) : null,
        logIndex: null,
        blockNumber: null,
      });
    }
  } catch (err) {
    console.warn(
      "[Backfill] Skipping DB off-chain historical lookup:",
      err instanceof Error ? err.message : err,
    );
  }

  return candidates;
}

async function main() {
  const opts = parseCli();
  const refPath = join(process.cwd(), "shared", "reference-machines.json");
  const refConfig = JSON.parse(readFileSync(refPath, "utf8")) as ReferenceMachinesFile;

  const targetMachines = refConfig.machines.filter((m) =>
    opts.includeRef003 ? true : m.alias === "heph-ref-001" || m.alias === "heph-ref-002",
  );
  const targetMachineIds = new Set(targetMachines.map((m) => m.machineId.toLowerCase()));
  const seedAccountToMachine = new Map<string, Hex>(
    targetMachines.map((m) => [m.account.toLowerCase(), m.machineId.toLowerCase() as Hex]),
  );

  const chain = getActiveChain(opts.chainId);
  const rpcUrl =
    process.env.RPC_URL ??
    (opts.chainId === 4663
      ? "https://rpc.mainnet.chain.robinhood.com"
      : "https://rpc.testnet.chain.robinhood.com");

  const client = createPublicClient({
    chain,
    transport: http(rpcUrl, { timeout: 30_000, retryCount: 3 }),
  });

  const headBlock = Number(await client.getBlockNumber());
  const endBlock = opts.toBlock !== undefined ? Math.min(opts.toBlock, headBlock) : headBlock;

  console.log("=== HEPH v1.6 Anamnesis Historical Backfill (Scenario A2) ===");
  console.log(`Chain:      ${opts.chainId} (${chain.name})`);
  console.log(`Blocks:     ${opts.fromBlock} -> ${endBlock}`);
  console.log(
    `Machines:   ${opts.allMachines ? "ALL ON-CHAIN MACHINES" : targetMachines.map((m) => m.name).join(", ")}`,
  );
  console.log(`Mode:       ${opts.dryRun ? "DRY-RUN (in-memory verify)" : "LIVE POSTGRES WRITE"}`);

  const onchainCandidates: NormalizedMemoryCandidate[] = [];
  for (let start = opts.fromBlock; start <= endBlock; start += opts.chunkSize) {
    const chunkEnd = Math.min(start + opts.chunkSize - 1, endBlock);
    const batch = await fetchOnchainMemoryCandidates({
      client,
      chainId: opts.chainId,
      fromBlock: BigInt(start),
      toBlock: BigInt(chunkEnd),
      filterMachineIds: opts.allMachines ? undefined : targetMachineIds,
      seedAccountToMachine,
    });
    onchainCandidates.push(...batch);
    if (batch.length > 0) {
      console.log(`  Blocks ${start}..${chunkEnd}: found ${batch.length} events`);
    }
  }

  const offchainCandidates = await fetchDbHistoricalOffchainCandidates(targetMachineIds);
  const allCandidates = [...onchainCandidates, ...offchainCandidates];

  console.log(
    `\nTotal collected candidates: ${allCandidates.length} (onchain=${onchainCandidates.length}, offchain=${offchainCandidates.length})`,
  );

  if (opts.dryRun) {
    const memStore = createInMemoryWriterStore();
    const res = await appendMemoryRecords(memStore, allCandidates);
    console.log(
      `\n[DRY-RUN] Chained ${res.inserted.length} records (skipped duplicates: ${res.skippedDuplicates})`,
    );
    for (const m of targetMachines) {
      const check = await verifyStoredMachineChain(memStore, m.machineId.toLowerCase() as Hex);
      console.log(
        `  ${m.name}: ${check.totalRecords} records, intact=${check.intact}${check.reason ? ` (${check.reason})` : ""}`,
      );
    }
    return;
  }

  await ensureSchemas();
  const pgStore = createPgMemoryWriterStore(pool);
  const res = await appendMemoryRecords(pgStore, allCandidates);
  // Advance shared daemon cursor ONLY on unfiltered full-fleet backfill or explicit --sync-cursor,
  // so filtered REF-001/REF-002 backfill never skips historical blocks for REF-003 or community machines.
  if (opts.allMachines || opts.syncCursor) {
    await pgStore.setCursor(`onchain:${opts.chainId}`, endBlock);
  }

  console.log(
    `\n[BACKFILL COMPLETE] Inserted=${res.inserted.length}, SkippedDuplicates=${res.skippedDuplicates}, Cursor=${opts.allMachines || opts.syncCursor ? endBlock : "preserved"}`,
  );
  for (const m of targetMachines) {
    const check = await verifyStoredMachineChain(pgStore, m.machineId.toLowerCase() as Hex);
    console.log(
      `  ${m.name}: totalRecords=${check.totalRecords}, intact=${check.intact}${check.reason ? ` (${check.reason})` : ""}`,
    );
  }
}

main()
  .catch((err) => {
    console.error("[Backfill] Failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase().catch(() => {});
  });
