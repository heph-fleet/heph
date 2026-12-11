import "dotenv/config";
import { createPublicClient, http, type Hex } from "viem";
import type { AnamnesisEventTypeCode } from "@heph/anamnesis";
import { getActiveChain } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";
import { ACCOUNT_V3_FIRST_BLOCK } from "@heph/shared/config/account-v3";
import { createMemoryWriterPool, ensureSchemas } from "../db/connection";
import {
  advanceEpochFinality,
  createPgAnchorStore,
  createViemAnchorSubmitter,
  runAnchorCycle,
  runChainIntegritySweep,
  type AnchorSubmitter,
} from "../services/anamnesis-anchorer";
import { fetchBazaarMemoryCandidates } from "../services/bazaar-memory";
import { fetchHireMemoryCandidates } from "../services/hire-memory";
import { HIRE_ESCROW_FIRST_BLOCK } from "@heph/shared/config/hire";
import {
  appendMemoryRecords,
  createPgMemoryWriterStore,
  fetchOnchainMemoryCandidates,
  type MemoryWriterStore,
  type NormalizedMemoryCandidate,
} from "../services/memory-writer";

const POLL_INTERVAL_MS = Number(process.env.MEMORY_WRITER_POLL_MS ?? 3_000);
const EPOCH_INTERVAL_MS = Number(process.env.ANAMNESIS_EPOCH_INTERVAL_MS ?? 3_600_000); // 1 hour default
const INTEGRITY_CHECK_INTERVAL_MS = 60_000;
const MAX_BLOCK_CHUNK = BigInt(process.env.MEMORY_WRITER_BLOCK_CHUNK ?? 2_000);
const REORG_CONFIRMATIONS = BigInt(process.env.MEMORY_WRITER_CONFIRMATIONS ?? 1);

export interface SyncCycleStats {
  fromBlock: number;
  toBlock: number;
  outboxCount: number;
  onchainCount: number;
  insertedCount: number;
  skippedDuplicates: number;
  urgentTriggered: boolean;
}

/**
 * Executes a single deterministic sync cycle:
 * 1. Drains pending off-chain events from `app.memory_outbox`
 * 2. Scans confirmed blocks since last cursor via RPC `getLogs`
 * 3. Appends merged events sequentially into append-only `app.memory_records`
 * 4. Advances checkpoint cursor cleanly for crash/restart resilience (Scenario A14)
 */
export async function runMemoryWriterCycle(params: {
  store: MemoryWriterStore;
  chainId: number;
  rpcUrl?: string;
  initialStartBlock?: number;
  onUrgentTrigger?: () => Promise<void> | void;
}): Promise<SyncCycleStats> {
  const { store, chainId } = params;
  const cursorKey = `onchain:${chainId}`;

  const outboxRows = await store.getPendingOutbox(500);
  const outboxCandidates: NormalizedMemoryCandidate[] = outboxRows.map((row) => ({
    machineId: row.machineId.toLowerCase() as Hex,
    timestamp: row.eventTimestamp,
    type: row.eventType as AnamnesisEventTypeCode,
    sourceRef: row.sourceRef.toLowerCase() as Hex,
    payload: row.payload,
    summary: row.summary,
    txHash: row.txHash ? (row.txHash.toLowerCase() as Hex) : null,
    logIndex: null,
    blockNumber: null,
    outboxId: row.id,
  }));

  let fromBlock = 0;
  let toBlock = 0;
  let onchainCandidates: NormalizedMemoryCandidate[] = [];
  // Bazaar events have their own cursor, so their history is read even though the main one
  // had already passed those blocks.
  const bazaarCursorKey = `bazaar:${chainId}`;
  let bazaarCandidates: NormalizedMemoryCandidate[] = [];
  let bazaarToBlock = 0;
  // Hire job events likewise; nothing is read until `HireEscrow` is deployed (`HIRE_ESCROW_FIRST_BLOCK`).
  const hireCursorKey = `hire:${chainId}`;
  let hireCandidates: NormalizedMemoryCandidate[] = [];
  let hireToBlock = 0;

  if (params.rpcUrl) {
    const chain = getActiveChain(chainId);
    const client = createPublicClient({
      chain,
      transport: http(params.rpcUrl, { timeout: 20_000, retryCount: 2 }),
    });

    const headBlock = await client.getBlockNumber();
    const safeHead = headBlock > REORG_CONFIRMATIONS ? headBlock - REORG_CONFIRMATIONS : headBlock;
    const savedCursor = await store.getCursor(cursorKey);
    const baseline =
      params.initialStartBlock ??
      (chainId === 4663 ? 107813662 : chainId === 46630 ? 149295800 : 0);

    const startBlockNum = savedCursor > 0 ? BigInt(savedCursor + 1) : BigInt(baseline);
    if (startBlockNum <= safeHead) {
      const endBlockNum =
        startBlockNum + MAX_BLOCK_CHUNK - 1n < safeHead
          ? startBlockNum + MAX_BLOCK_CHUNK - 1n
          : safeHead;

      const knownAccountToMachine = await store.getAccountMachineMap();
      onchainCandidates = await fetchOnchainMemoryCandidates({
        client,
        chainId,
        fromBlock: startBlockNum,
        toBlock: endBlockNum,
        seedAccountToMachine: knownAccountToMachine,
      });

      fromBlock = Number(startBlockNum);
      toBlock = Number(endBlockNum);
    }

    const bazaarFirst = ACCOUNT_V3_FIRST_BLOCK[chainId];
    if (bazaarFirst !== undefined) {
      const saved = await store.getCursor(bazaarCursorKey);
      const from = BigInt(saved > 0 ? saved + 1 : bazaarFirst);
      if (from <= safeHead) {
        const end = from + MAX_BLOCK_CHUNK - 1n < safeHead ? from + MAX_BLOCK_CHUNK - 1n : safeHead;
        try {
          bazaarCandidates = await fetchBazaarMemoryCandidates({
            client,
            chainId,
            fromBlock: from,
            toBlock: end,
          });
          bazaarToBlock = Number(end);
        } catch (err) {
          // The cursor stays, so the same blocks are read again; other records are not held up.
          console.error(
            "[MemoryWriter] Bazaar scan failed:",
            err instanceof Error ? err.message : err,
          );
        }
      }
    }

    const hireFirst = HIRE_ESCROW_FIRST_BLOCK[chainId];
    if (hireFirst !== undefined) {
      const saved = await store.getCursor(hireCursorKey);
      const from = BigInt(saved > 0 ? saved + 1 : hireFirst);
      if (from <= safeHead) {
        const end = from + MAX_BLOCK_CHUNK - 1n < safeHead ? from + MAX_BLOCK_CHUNK - 1n : safeHead;
        try {
          hireCandidates = await fetchHireMemoryCandidates({
            client,
            chainId,
            fromBlock: from,
            toBlock: end,
          });
          hireToBlock = Number(end);
        } catch (err) {
          // The cursor stays, so the same blocks are read again; other records are not held up.
          console.error(
            "[MemoryWriter] Hire scan failed:",
            err instanceof Error ? err.message : err,
          );
        }
      }
    }
  }

  const allCandidates = [
    ...onchainCandidates,
    ...bazaarCandidates,
    ...hireCandidates,
    ...outboxCandidates,
  ];
  const result = await appendMemoryRecords(store, allCandidates);

  if (toBlock > 0) {
    await store.setCursor(cursorKey, toBlock);
  }
  if (bazaarToBlock > 0) {
    await store.setCursor(bazaarCursorKey, bazaarToBlock);
  }
  if (hireToBlock > 0) {
    await store.setCursor(hireCursorKey, hireToBlock);
  }

  if (result.urgentTriggered && params.onUrgentTrigger) {
    await params.onUrgentTrigger();
  }

  return {
    fromBlock,
    toBlock,
    outboxCount: outboxCandidates.length,
    onchainCount: onchainCandidates.length + bazaarCandidates.length + hireCandidates.length,
    insertedCount: result.inserted.length,
    skippedDuplicates: result.skippedDuplicates,
    urgentTriggered: result.urgentTriggered,
  };
}

export interface MemoryWriterWorkerHandle {
  stop: () => Promise<void>;
}

/**
 * Starts the memory-writer worker loop.
 * Can be called as a background worker inside `index.ts` or standalone via `startMemoryWriterDaemon`.
 */
export function startMemoryWriterWorker(options?: {
  standalone?: boolean;
}): MemoryWriterWorkerHandle {
  let shuttingDown = false;
  let writerPool: ReturnType<typeof createMemoryWriterPool> | null = null;

  const loopPromise = (async () => {
    const chainId = Number(process.env.CHAIN_ID ?? getActiveChain().id);
    const rpcUrl =
      process.env.RPC_URL ??
      (chainId === 31337
        ? "http://127.0.0.1:8545"
        : getActiveChain(chainId).rpcUrls.default.http[0]);
    const initialStartBlock = process.env.START_BLOCK ? Number(process.env.START_BLOCK) : undefined;

    writerPool = createMemoryWriterPool();
    if (process.env.MEMORY_WRITER_SKIP_DDL !== "true") {
      try {
        await ensureSchemas();
      } catch {
        // Restricted DB role in production relies on pre-applied migrations
      }
    }

    const store = createPgMemoryWriterStore(writerPool);
    const anchorStore = createPgAnchorStore(writerPool);

    let submitter: AnchorSubmitter | null = null;
    const anchorAddress = findContractAddress(chainId, "AnamnesisAnchor");
    const anchorerKey = process.env.ANAMNESIS_ANCHORER_KEY as Hex | undefined;
    if (rpcUrl && anchorAddress && anchorerKey) {
      try {
        submitter = createViemAnchorSubmitter({
          chainId,
          rpcUrl,
          contractAddress: anchorAddress,
          privateKey: anchorerKey,
        });
      } catch (err) {
        console.warn(
          "[MemoryWriter] Anchor submitter inactive:",
          err instanceof Error ? err.message : err,
        );
      }
    }

    let lastPeriodicAnchorAt = Date.now();
    let lastIntegrityCheckAt = 0;

    console.log(
      `[MemoryWriter] Started daemon (chain=${chainId}, pollMs=${POLL_INTERVAL_MS}, epochMs=${EPOCH_INTERVAL_MS}, anchoring=${submitter ? "enabled" : "off"})`,
    );

    while (!shuttingDown) {
      try {
        const stats = await runMemoryWriterCycle({
          store,
          chainId,
          rpcUrl,
          initialStartBlock,
          onUrgentTrigger: async () => {
            if (!submitter) return;
            console.log(
              "[AnamnesisAnchorer] Urgent trigger received (<= 60s freeze/policy SLA)...",
            );
            const anchorRes = await runAnchorCycle({
              store: anchorStore,
              submitter,
              urgent: true,
              onAlert: (sev, msg) => console.error(`[ALERT:${sev.toUpperCase()}] ${msg}`),
            });
            if (anchorRes.status === "anchored") {
              lastPeriodicAnchorAt = Date.now();
              console.log(
                `[AnamnesisAnchorer] Urgent epoch #${anchorRes.epoch} anchored: tx=${anchorRes.txHash}`,
              );
            }
          },
        });

        if (stats.insertedCount > 0 || stats.urgentTriggered) {
          console.log(
            `[MemoryWriter] Synced blocks ${stats.fromBlock}..${stats.toBlock}: inserted=${stats.insertedCount}, outbox=${stats.outboxCount}, urgent=${stats.urgentTriggered}`,
          );
        }

        const nowMs = Date.now();
        if (submitter && nowMs - lastPeriodicAnchorAt >= EPOCH_INTERVAL_MS) {
          lastPeriodicAnchorAt = nowMs;
          const res = await runAnchorCycle({
            store: anchorStore,
            submitter,
            urgent: false,
            onAlert: (sev, msg) => console.error(`[ALERT:${sev.toUpperCase()}] ${msg}`),
          });
          if (res.status === "anchored") {
            console.log(
              `[AnamnesisAnchorer] Periodic epoch #${res.epoch} anchored: tx=${res.txHash}`,
            );
          }
        }

        if (nowMs - lastIntegrityCheckAt >= INTEGRITY_CHECK_INTERVAL_MS) {
          lastIntegrityCheckAt = nowMs;
          await runChainIntegritySweep({
            writerStore: store,
            anchorStore,
            onGapDetected: (mid, gapSeq, reason) => {
              console.error(
                `[ALERT:CRITICAL] Chain gap detected on ${mid} at seq ${gapSeq}: ${reason}`,
              );
            },
          });
          await advanceEpochFinality({ store: anchorStore });
        }
      } catch (err) {
        console.error("[MemoryWriter] Cycle error:", err instanceof Error ? err.message : err);
      }

      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
  })();

  const stop = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log("[MemoryWriter] Shutting down gracefully...");
    try {
      await loopPromise;
    } catch {
      // Loop finished
    }
    if (writerPool) {
      await writerPool.end();
    }
  };

  if (options?.standalone) {
    process.on("SIGINT", async () => {
      await stop();
      process.exit(0);
    });
    process.on("SIGTERM", async () => {
      await stop();
      process.exit(0);
    });
  }

  return { stop };
}

/**
 * Standalone daemon entrypoint (`bun run dev:memory-writer` or `[program:memory-writer]`).
 * Runs independently from the Hono API server with a dedicated Postgres pool.
 */
export async function startMemoryWriterDaemon(): Promise<void> {
  const handle = startMemoryWriterWorker({ standalone: true });
  await new Promise(() => {});
}

if (import.meta.main) {
  startMemoryWriterDaemon().catch((err) => {
    console.error("[MemoryWriter] Fatal startup error:", err);
    process.exit(1);
  });
}
