import type { Pool, PoolClient } from "pg";
import {
  createPublicClient,
  createWalletClient,
  formatEther,
  http,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  ZERO_BYTES32,
  buildEpochMerkleBundle,
  type EpochMerkleBundle,
  type MachineMerkleInput,
} from "@heph/anamnesis";
import { getActiveChain } from "@heph/shared/chains";
import { anamnesisAnchorAbi, findContractAddress } from "@heph/shared/contracts";
import { APP_SCHEMA } from "../db/connection";
import {
  verifyStoredMachineChain,
  type MemoryWriterStore,
  type StoredMemoryRecord,
} from "./memory-writer";

const DEFAULT_ANVIL_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const CHALLENGE_PERIOD_SECONDS = 6 * 86_400 + 8 * 3_600; // ~6 days 8 hours (Brief section 5.6)
const LOW_ETH_ALERT_THRESHOLD_WEI = 5_000_000_000_000_000n; // 0.005 ETH

export interface UnanchoredRecordRow {
  machineId: Hex;
  seq: number;
  recordHash: Hex;
}

export interface EpochMetaRecord {
  epoch: number;
  root: Hex;
  prevRoot: Hex;
  machineCount: number;
  recordCount: number;
  urgent: boolean;
  status: "Recorded" | "Anchored" | "Posted to Ethereum" | "Final" | "Failed";
  txHash: Hex | null;
  blockNumber: number | null;
  gasUsed: string | null;
  anchoredAt: number | null;
  l1PostedAt: number | null;
}

export interface AnchorSubmissionResult {
  txHash: Hex;
  blockNumber: number;
  gasUsed: string;
  gasCostUsd?: string;
}

export interface AnchorSubmitter {
  getLatestOnchainEpoch(): Promise<{ epoch: number; root: Hex }>;
  anchorEpoch(params: {
    epoch: bigint;
    root: Hex;
    prevRoot: Hex;
    machineCount: number;
    recordCount: number;
    urgent: boolean;
  }): Promise<AnchorSubmissionResult>;
  getAnchorerBalanceWei?(): Promise<bigint>;
}

export interface AnchorStore {
  getLatestEpoch(): Promise<{ epoch: number; root: Hex; status: string } | null>;
  getUnanchoredRecords(): Promise<UnanchoredRecordRow[]>;
  saveSealedEpoch(params: {
    epoch: number;
    prevRoot: Hex;
    bundle: EpochMerkleBundle;
    urgent: boolean;
  }): Promise<void>;
  markEpochAnchored(params: {
    epoch: number;
    txHash: Hex;
    blockNumber: number;
    gasUsed: string;
    gasCostUsd?: string;
  }): Promise<void>;
  markEpochFailed(params: { epoch: number; retryCount: number; lastError: string }): Promise<void>;
  listFinalityPendingEpochs(): Promise<EpochMetaRecord[]>;
  updateEpochFinality(params: {
    epoch: number;
    status: "Posted to Ethereum" | "Final";
    l1PostedAt?: number;
    finalizedAt?: number;
  }): Promise<void>;
  listTrackedMachineIds(): Promise<Hex[]>;
}

export interface AnchorCycleResult {
  status: "idle" | "anchored" | "aborted_gap" | "failed";
  epoch?: number;
  root?: Hex;
  machineCount?: number;
  recordCount?: number;
  urgent?: boolean;
  txHash?: Hex;
  reason?: string;
}

/**
 * Checks anchorer key configuration and KMS/HSM compliance.
 * Rejects default Anvil key on Robinhood Mainnet (4663).
 */
export function createViemAnchorSubmitter(params: {
  chainId: number;
  rpcUrl: string;
  contractAddress?: Address;
  privateKey?: Hex;
  kmsSignAndSend?: (txCalldata: {
    to: Address;
    epoch: bigint;
    root: Hex;
    prevRoot: Hex;
    machineCount: number;
    recordCount: number;
    urgent: boolean;
  }) => Promise<AnchorSubmissionResult>;
}): AnchorSubmitter {
  const chain = getActiveChain(params.chainId);
  const contractAddress =
    params.contractAddress ?? findContractAddress(params.chainId, "AnamnesisAnchor");

  if (!contractAddress) {
    throw new Error(`[AnamnesisAnchor] No contract address configured for chain ${params.chainId}`);
  }

  const publicClient = createPublicClient({
    chain,
    transport: http(params.rpcUrl, { timeout: 25_000, retryCount: 2 }),
  });

  if (params.kmsSignAndSend) {
    const kmsFn = params.kmsSignAndSend;
    return {
      async getLatestOnchainEpoch() {
        const latest = (await publicClient.readContract({
          address: contractAddress,
          abi: anamnesisAnchorAbi,
          functionName: "latestEpoch",
        })) as bigint;
        if (latest === 0n) return { epoch: 0, root: ZERO_BYTES32 };
        const ep = (await publicClient.readContract({
          address: contractAddress,
          abi: anamnesisAnchorAbi,
          functionName: "epochs",
          args: [latest],
        })) as { root: Hex };
        return { epoch: Number(latest), root: ep.root.toLowerCase() as Hex };
      },
      async anchorEpoch(args) {
        return kmsFn({ to: contractAddress, ...args });
      },
    };
  }

  if (!params.privateKey) {
    throw new Error("[AnamnesisAnchor] Neither KMS signer nor anchorer private key configured");
  }
  if (params.chainId === 4663 && params.privateKey.toLowerCase() === DEFAULT_ANVIL_PK) {
    throw new Error("[AnamnesisAnchor] Forbidden default Anvil key on Mainnet 4663");
  }

  const account = privateKeyToAccount(params.privateKey);
  const walletClient = createWalletClient({
    account,
    chain,
    transport: http(params.rpcUrl, { timeout: 25_000, retryCount: 2 }),
  });

  return {
    async getLatestOnchainEpoch() {
      const latest = (await publicClient.readContract({
        address: contractAddress,
        abi: anamnesisAnchorAbi,
        functionName: "latestEpoch",
      })) as bigint;
      if (latest === 0n) return { epoch: 0, root: ZERO_BYTES32 };
      const ep = (await publicClient.readContract({
        address: contractAddress,
        abi: anamnesisAnchorAbi,
        functionName: "epochs",
        args: [latest],
      })) as { root: Hex };
      return { epoch: Number(latest), root: ep.root.toLowerCase() as Hex };
    },
    async anchorEpoch(args) {
      const hash = await walletClient.writeContract({
        address: contractAddress,
        abi: anamnesisAnchorAbi,
        functionName: "anchor",
        args: [
          args.epoch,
          args.root,
          args.prevRoot,
          args.machineCount,
          args.recordCount,
          args.urgent,
        ],
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: 1 });
      if (receipt.status !== "success") {
        throw new Error(`Anchor transaction reverted on-chain: ${hash}`);
      }
      return {
        txHash: hash,
        blockNumber: Number(receipt.blockNumber),
        gasUsed: receipt.gasUsed.toString(),
      };
    },
    async getAnchorerBalanceWei() {
      return publicClient.getBalance({ address: account.address });
    },
  };
}

/**
 * Seals all unanchored records into a 2-tier Merkle Epoch and anchors it on-chain
 * with retry backoff, KMS/low-ETH monitoring, and strict chain-gap safety.
 */
export async function runAnchorCycle(params: {
  store: AnchorStore;
  submitter: AnchorSubmitter;
  urgent: boolean;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  onAlert?: (severity: "critical" | "warning", message: string) => Promise<void> | void;
}): Promise<AnchorCycleResult> {
  const maxRetries = params.maxRetries ?? 3;
  const retryBaseDelayMs = params.retryBaseDelayMs ?? 2_000;

  // Low ETH balance monitoring for anchorer wallet (Brief section 10)
  if (params.submitter.getAnchorerBalanceWei) {
    try {
      const bal = await params.submitter.getAnchorerBalanceWei();
      if (bal < LOW_ETH_ALERT_THRESHOLD_WEI) {
        await params.onAlert?.(
          "warning",
          `[Anamnesis] Anchorer ETH balance low: ${formatEther(bal)} ETH (< 0.005 ETH threshold)`,
        );
      }
    } catch {
      // Balance query failure should not block urgent freeze anchoring
    }
  }

  const unanchored = await params.store.getUnanchoredRecords();
  if (unanchored.length === 0) {
    return { status: "idle" };
  }

  // Group by machineId and verify contiguous sequence before computing Merkle roots
  const grouped = new Map<Hex, Array<{ seq: bigint; recordHash: Hex }>>();
  for (const row of unanchored) {
    const mid = row.machineId.toLowerCase() as Hex;
    let list = grouped.get(mid);
    if (!list) {
      list = [];
      grouped.set(mid, list);
    }
    list.push({ seq: BigInt(row.seq), recordHash: row.recordHash.toLowerCase() as Hex });
  }

  const machineInputs: MachineMerkleInput[] = [];
  for (const [machineId, records] of grouped.entries()) {
    records.sort((a, b) => (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0));
    for (let i = 1; i < records.length; i++) {
      if (records[i].seq !== records[i - 1].seq + 1n) {
        const msg = `Chain gap detected before anchoring on machine ${machineId} around seq ${records[i].seq}`;
        await params.onAlert?.("critical", msg);
        return { status: "aborted_gap", reason: msg };
      }
    }
    machineInputs.push({ machineId, records });
  }

  const bundle = buildEpochMerkleBundle(machineInputs);
  const onchainLatest = await params.submitter.getLatestOnchainEpoch();

  // Always reuse the next monotonic on-chain epoch slot so failed DB drafts are cleanly retried
  const nextEpoch = onchainLatest.epoch + 1;
  const prevRoot: Hex = onchainLatest.epoch > 0 ? onchainLatest.root : ZERO_BYTES32;

  await params.store.saveSealedEpoch({
    epoch: nextEpoch,
    prevRoot,
    bundle,
    urgent: params.urgent,
  });

  let lastError = "Unknown error";
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const receipt = await params.submitter.anchorEpoch({
        epoch: BigInt(nextEpoch),
        root: bundle.epochRoot,
        prevRoot,
        machineCount: bundle.machineCount,
        recordCount: bundle.recordCount,
        urgent: params.urgent,
      });

      await params.store.markEpochAnchored({
        epoch: nextEpoch,
        txHash: receipt.txHash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
        gasCostUsd: receipt.gasCostUsd,
      });

      return {
        status: "anchored",
        epoch: nextEpoch,
        root: bundle.epochRoot,
        machineCount: bundle.machineCount,
        recordCount: bundle.recordCount,
        urgent: params.urgent,
        txHash: receipt.txHash,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      await params.store.markEpochFailed({
        epoch: nextEpoch,
        retryCount: attempt,
        lastError,
      });

      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, retryBaseDelayMs * Math.pow(2, attempt - 1)));
      }
    }
  }

  await params.onAlert?.(
    "critical",
    `[Anamnesis] Failed to anchor epoch ${nextEpoch} after ${maxRetries} retries: ${lastError}`,
  );
  return { status: "failed", epoch: nextEpoch, reason: lastError };
}

/**
 * Updates epoch finality stages (`Anchored` -> `Posted to Ethereum` -> `Final`).
 * Remains strictly honest: never claims `Posted to Ethereum` unless verified via L1 batch proof checker.
 */
export async function advanceEpochFinality(params: {
  store: AnchorStore;
  nowSec?: number;
  checkL1BatchPosted?: (epoch: EpochMetaRecord) => Promise<{ posted: boolean; postedAt?: number }>;
}): Promise<number> {
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const pending = await params.store.listFinalityPendingEpochs();
  let updated = 0;

  for (const ep of pending) {
    if (ep.status === "Anchored" && params.checkL1BatchPosted) {
      const res = await params.checkL1BatchPosted(ep);
      if (res.posted) {
        const postedAt = res.postedAt ?? nowSec;
        await params.store.updateEpochFinality({
          epoch: ep.epoch,
          status: "Posted to Ethereum",
          l1PostedAt: postedAt,
        });
        updated += 1;
      }
    } else if (ep.status === "Posted to Ethereum" && ep.l1PostedAt !== null) {
      if (nowSec - ep.l1PostedAt >= CHALLENGE_PERIOD_SECONDS) {
        await params.store.updateEpochFinality({
          epoch: ep.epoch,
          status: "Final",
          finalizedAt: nowSec,
        });
        updated += 1;
      }
    }
  }

  return updated;
}

/**
 * Continuous chain integrity monitor verifying every tracked machine has no `seq` gaps or broken `prevHash`.
 * Emits high-priority alert if tampering/corruption is detected (Brief section 10).
 */
export async function runChainIntegritySweep(params: {
  writerStore: MemoryWriterStore;
  anchorStore: AnchorStore;
  onGapDetected?: (machineId: Hex, gapAtSeq: number | null, reason: string) => Promise<void> | void;
}): Promise<{ checkedMachines: number; brokenMachines: string[] }> {
  const machineIds = await params.anchorStore.listTrackedMachineIds();
  const brokenMachines: string[] = [];

  for (const mid of machineIds) {
    const res = await verifyStoredMachineChain(params.writerStore, mid);
    if (!res.intact) {
      brokenMachines.push(mid);
      await params.onGapDetected?.(mid, res.gapAtSeq, res.reason ?? "Broken chain detected");
    }
  }

  return { checkedMachines: machineIds.length, brokenMachines };
}

/**
 * Postgres-backed `AnchorStore` implementation.
 */
export function createPgAnchorStore(pool: Pick<Pool, "connect" | "query">): AnchorStore {
  return {
    async getLatestEpoch() {
      const res = await pool.query<{ epoch: number; root: string; status: string }>(
        `SELECT epoch, root, status FROM "${APP_SCHEMA}".memory_epochs
         ORDER BY epoch DESC LIMIT 1`,
      );
      const r = res.rows[0];
      return r
        ? { epoch: Number(r.epoch), root: r.root.toLowerCase() as Hex, status: r.status }
        : null;
    },

    async getUnanchoredRecords(): Promise<UnanchoredRecordRow[]> {
      // Strictly reads memory_records without modifying memory_records;
      // considers records anchored only after the epoch transaction has succeeded (tx_hash IS NOT NULL).
      const res = await pool.query<{ machine_id: string; seq: number; record_hash: string }>(
        `SELECT r.machine_id, r.seq, r.record_hash
         FROM "${APP_SCHEMA}".memory_records r
         WHERE r.seq > COALESCE(
           (SELECT MAX(me.to_seq)
            FROM "${APP_SCHEMA}".memory_machine_epochs me
            JOIN "${APP_SCHEMA}".memory_epochs e ON e.epoch = me.epoch
            WHERE me.machine_id = r.machine_id
              AND e.tx_hash IS NOT NULL),
           0
         )
         ORDER BY r.machine_id ASC, r.seq ASC`,
      );
      return res.rows.map((r) => ({
        machineId: r.machine_id.toLowerCase() as Hex,
        seq: Number(r.seq),
        recordHash: r.record_hash.toLowerCase() as Hex,
      }));
    },

    async saveSealedEpoch({ epoch, prevRoot, bundle, urgent }) {
      const client: PoolClient = await (pool as Pool).connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `INSERT INTO "${APP_SCHEMA}".memory_epochs
           (epoch, root, prev_root, machine_count, record_count, urgent, status)
           VALUES ($1, $2, $3, $4, $5, $6, 'Recorded')
           ON CONFLICT (epoch) DO UPDATE SET
             root = excluded.root,
             prev_root = excluded.prev_root,
             machine_count = excluded.machine_count,
             record_count = excluded.record_count,
             urgent = memory_epochs.urgent OR excluded.urgent,
             status = 'Recorded',
             retry_count = 0,
             last_error = null`,
          [epoch, bundle.epochRoot, prevRoot, bundle.machineCount, bundle.recordCount, urgent],
        );

        await client.query(`DELETE FROM "${APP_SCHEMA}".memory_machine_epochs WHERE epoch = $1`, [
          epoch,
        ]);

        for (const mb of bundle.machines) {
          await client.query(
            `INSERT INTO "${APP_SCHEMA}".memory_machine_epochs
             (id, epoch, machine_id, from_seq, to_seq, machine_root, last_record_hash, machine_proof, record_proofs)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              `${epoch}:${mb.machineId}`,
              epoch,
              mb.machineId,
              Number(mb.fromSeq),
              Number(mb.toSeq),
              mb.machineRoot,
              mb.lastRecordHash,
              JSON.stringify(bundle.proofsByMachineId[mb.machineId] ?? []),
              JSON.stringify(mb.proofsBySeq),
            ],
          );
        }

        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },

    async markEpochAnchored({ epoch, txHash, blockNumber, gasUsed, gasCostUsd }) {
      await pool.query(
        `UPDATE "${APP_SCHEMA}".memory_epochs
         SET status = 'Anchored',
             tx_hash = $2,
             block_number = $3,
             gas_used = $4,
             gas_cost_usd = coalesce($5, gas_cost_usd),
             anchored_at = now(),
             last_error = null
         WHERE epoch = $1`,
        [epoch, txHash.toLowerCase(), blockNumber, gasUsed, gasCostUsd ?? null],
      );
    },

    async markEpochFailed({ epoch, retryCount, lastError }) {
      await pool.query(
        `UPDATE "${APP_SCHEMA}".memory_epochs
         SET status = 'Failed',
             retry_count = $2,
             last_error = $3
         WHERE epoch = $1`,
        [epoch, retryCount, lastError],
      );
    },

    async listFinalityPendingEpochs(): Promise<EpochMetaRecord[]> {
      const res = await pool.query<{
        epoch: number;
        root: string;
        prev_root: string;
        machine_count: number;
        record_count: number;
        urgent: boolean;
        status: EpochMetaRecord["status"];
        tx_hash: string | null;
        block_number: number | null;
        gas_used: string | null;
        anchored_at: Date | null;
        l1_posted_at: Date | null;
      }>(
        `SELECT epoch, root, prev_root, machine_count, record_count, urgent, status,
                tx_hash, block_number, gas_used, anchored_at, l1_posted_at
         FROM "${APP_SCHEMA}".memory_epochs
         WHERE status IN ('Anchored', 'Posted to Ethereum')
         ORDER BY epoch ASC`,
      );
      return res.rows.map((r) => ({
        epoch: Number(r.epoch),
        root: r.root.toLowerCase() as Hex,
        prevRoot: r.prev_root.toLowerCase() as Hex,
        machineCount: Number(r.machine_count),
        recordCount: Number(r.record_count),
        urgent: Boolean(r.urgent),
        status: r.status,
        txHash: r.tx_hash ? (r.tx_hash.toLowerCase() as Hex) : null,
        blockNumber: r.block_number === null ? null : Number(r.block_number),
        gasUsed: r.gas_used,
        anchoredAt: r.anchored_at ? Math.floor(new Date(r.anchored_at).getTime() / 1000) : null,
        l1PostedAt: r.l1_posted_at ? Math.floor(new Date(r.l1_posted_at).getTime() / 1000) : null,
      }));
    },

    async updateEpochFinality({ epoch, status, l1PostedAt, finalizedAt }) {
      await pool.query(
        `UPDATE "${APP_SCHEMA}".memory_epochs
         SET status = $2,
             l1_posted_at = coalesce(to_timestamp($3), l1_posted_at),
             finalized_at = coalesce(to_timestamp($4), finalized_at)
         WHERE epoch = $1`,
        [epoch, status, l1PostedAt ?? null, finalizedAt ?? null],
      );
    },

    async listTrackedMachineIds(): Promise<Hex[]> {
      const res = await pool.query<{ machine_id: string }>(
        `SELECT DISTINCT machine_id FROM "${APP_SCHEMA}".memory_records`,
      );
      return res.rows.map((r) => r.machine_id.toLowerCase() as Hex);
    },
  };
}

/**
 * In-memory implementation of `AnchorStore` for deterministic unit tests.
 */
export function createInMemoryAnchorStore(
  getAllRecords: () => StoredMemoryRecord[],
): AnchorStore & {
  epochs: Map<number, EpochMetaRecord>;
  machineEpochs: Array<{
    epoch: number;
    machineId: Hex;
    fromSeq: number;
    toSeq: number;
    machineRoot: Hex;
    lastRecordHash: Hex;
    machineProof: Hex[];
    recordProofs: Record<string, Hex[]>;
  }>;
} {
  const epochs = new Map<number, EpochMetaRecord>();
  const machineEpochs: Array<{
    epoch: number;
    machineId: Hex;
    fromSeq: number;
    toSeq: number;
    machineRoot: Hex;
    lastRecordHash: Hex;
    machineProof: Hex[];
    recordProofs: Record<string, Hex[]>;
  }> = [];

  return {
    epochs,
    machineEpochs,
    async getLatestEpoch() {
      const all = Array.from(epochs.values()).sort((a, b) => b.epoch - a.epoch);
      if (all.length === 0) return null;
      return { epoch: all[0].epoch, root: all[0].root, status: all[0].status };
    },
    async getUnanchoredRecords() {
      const maxAnchoredByMachine = new Map<string, number>();
      for (const me of machineEpochs) {
        const ep = epochs.get(me.epoch);
        if (!ep?.txHash) continue;
        const cur = maxAnchoredByMachine.get(me.machineId) ?? 0;
        if (me.toSeq > cur) maxAnchoredByMachine.set(me.machineId, me.toSeq);
      }
      return getAllRecords()
        .filter((r) => r.seq > (maxAnchoredByMachine.get(r.machineId) ?? 0))
        .map((r) => ({ machineId: r.machineId, seq: r.seq, recordHash: r.recordHash }));
    },
    async saveSealedEpoch({ epoch, prevRoot, bundle, urgent }) {
      const existing = epochs.get(epoch);
      epochs.set(epoch, {
        epoch,
        root: bundle.epochRoot,
        prevRoot,
        machineCount: bundle.machineCount,
        recordCount: bundle.recordCount,
        urgent: Boolean(existing?.urgent || urgent),
        status: "Recorded",
        txHash: null,
        blockNumber: null,
        gasUsed: null,
        anchoredAt: null,
        l1PostedAt: null,
      });
      for (let i = machineEpochs.length - 1; i >= 0; i--) {
        if (machineEpochs[i].epoch === epoch) machineEpochs.splice(i, 1);
      }
      for (const mb of bundle.machines) {
        machineEpochs.push({
          epoch,
          machineId: mb.machineId,
          fromSeq: Number(mb.fromSeq),
          toSeq: Number(mb.toSeq),
          machineRoot: mb.machineRoot,
          lastRecordHash: mb.lastRecordHash,
          machineProof: bundle.proofsByMachineId[mb.machineId] ?? [],
          recordProofs: mb.proofsBySeq,
        });
      }
    },
    async markEpochAnchored({ epoch, txHash, blockNumber, gasUsed }) {
      const ep = epochs.get(epoch);
      if (ep) {
        ep.status = "Anchored";
        ep.txHash = txHash;
        ep.blockNumber = blockNumber;
        ep.gasUsed = gasUsed;
        ep.anchoredAt = Math.floor(Date.now() / 1000);
      }
    },
    async markEpochFailed({ epoch }) {
      const ep = epochs.get(epoch);
      if (ep) ep.status = "Failed";
    },
    async listFinalityPendingEpochs() {
      return Array.from(epochs.values())
        .filter((e) => e.status === "Anchored" || e.status === "Posted to Ethereum")
        .sort((a, b) => a.epoch - b.epoch);
    },
    async updateEpochFinality({ epoch, status, l1PostedAt }) {
      const ep = epochs.get(epoch);
      if (ep) {
        ep.status = status;
        if (l1PostedAt !== undefined) ep.l1PostedAt = l1PostedAt;
      }
    },
    async listTrackedMachineIds() {
      return Array.from(new Set(getAllRecords().map((r) => r.machineId)));
    },
  };
}
