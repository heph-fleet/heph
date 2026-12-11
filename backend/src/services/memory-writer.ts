import type { Pool, PoolClient } from "pg";
import {
  decodeEventLog,
  decodeFunctionData,
  erc20Abi,
  formatUnits,
  hexToString,
  parseAbiItem,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import {
  ANAMNESIS_EVENT_TYPE,
  ANAMNESIS_RECORD_VERSION,
  EVENT_NAME_BY_CODE,
  EVIDENCE_LEVEL,
  evidenceForEventType,
  ZERO_BYTES32,
  canonicalizeJson,
  computeOffchainSourceRef,
  computeOnchainSourceRef,
  computePayloadHash,
  computeRecordHash,
  generateSalt,
  type AnamnesisEventTypeCode,
} from "@heph/anamnesis";
import { LAYERZERO_ENDPOINTS } from "@heph/shared/chains";
import {
  findContractAddress,
  hephAccountAbi,
  machineRegistryAbi,
  passportBroadcasterAbi,
  sentinelGuardianModuleAbi,
  surplusSweeperAbi,
} from "@heph/shared/contracts";
import { APP_SCHEMA } from "../db/connection";

const PACKET_SENT_EVENT = parseAbiItem(
  "event PacketSent(bytes encodedPayload, bytes options, address sendLibrary)",
);

export interface NormalizedMemoryCandidate {
  machineId: Hex;
  timestamp: number;
  type: AnamnesisEventTypeCode;
  sourceRef: Hex;
  payload: Record<string, unknown>;
  summary: string;
  txHash: Hex | null;
  logIndex: number | null;
  blockNumber: number | null;
  outboxId?: string;
}

export interface StoredMemoryRecord {
  id: string;
  version: number;
  machineId: Hex;
  seq: number;
  prevHash: Hex;
  recordHash: Hex;
  timestamp: number;
  type: AnamnesisEventTypeCode;
  typeName: string;
  evidence: number;
  sourceRef: Hex;
  payloadHash: Hex;
  summary: string;
  txHash: Hex | null;
  logIndex: number | null;
  blockNumber: number | null;
}

export interface AppendResult {
  inserted: StoredMemoryRecord[];
  skippedDuplicates: number;
  urgentTriggered: boolean;
}

export interface OutboxPendingRow {
  id: string;
  machineId: string;
  eventType: number;
  sourceRef: string;
  eventTimestamp: number;
  payload: Record<string, unknown>;
  summary: string;
  txHash: string | null;
}

export interface MemoryWriterStore {
  withMachineTransaction<T>(machineId: Hex, fn: (tx: MemoryWriterTx) => Promise<T>): Promise<T>;
  getCursor(cursorKey: string): Promise<number>;
  setCursor(cursorKey: string, blockNumber: number): Promise<void>;
  getPendingOutbox(limit?: number): Promise<OutboxPendingRow[]>;
  getAccountMachineMap(): Promise<Map<string, Hex>>;
  getMachineRecords(machineId: Hex): Promise<StoredMemoryRecord[]>;
}

export interface MemoryWriterTx {
  /** A record is unique per machine and source: one log may be a record on each machine it concerns. */
  findBySourceRef(sourceRef: Hex): Promise<{ seq: number; recordHash: Hex } | null>;
  getLatestRecord(machineId: Hex): Promise<{ seq: number; recordHash: Hex } | null>;
  findRecentFreezeOrTriggerSeq(
    machineId: Hex,
    targetType: AnamnesisEventTypeCode,
    txHash: string | null,
  ): Promise<number | null>;
  insertRecord(params: {
    record: StoredMemoryRecord;
    canonicalPayload: string;
    salt: Hex;
  }): Promise<boolean>;
  markOutboxProcessed(outboxId: string): Promise<void>;
  shredSalt(machineId: Hex, targetSeq: number): Promise<boolean>;
}

function normalizeHex32(val: string): Hex {
  return val.toLowerCase() as Hex;
}

function decodeReasonBytes32(val: Hex | string | null | undefined): string {
  if (!val || typeof val !== "string" || !val.startsWith("0x")) return "UNKNOWN";
  try {
    const clean = hexToString(val as Hex, { size: 32 }).replace(/\0+$/g, "");
    return clean || val;
  } catch {
    return val;
  }
}

/**
 * Extracts the 32-byte LayerZero V2 `guid` from EndpointV2 `PacketSent(encodedPayload, ...)`
 * at byte offset 81..113 per PacketV1Codec.
 */
export function extractLayerZeroGuidFromEncodedPayload(encodedPayload: Hex): Hex | null {
  // 0x prefix (2 chars) + 113 bytes (226 hex chars) = minimum length 228
  if (!encodedPayload || encodedPayload.length < 228) return null;
  const start = 2 + 81 * 2;
  const end = 2 + 113 * 2;
  return `0x${encodedPayload.slice(start, end).toLowerCase()}` as Hex;
}

function isUrgentEventType(
  type: AnamnesisEventTypeCode,
  payload: Record<string, unknown>,
): boolean {
  if (type === ANAMNESIS_EVENT_TYPE.FROZEN || type === ANAMNESIS_EVENT_TYPE.POLICY_UPDATED) {
    return true;
  }
  if (type === ANAMNESIS_EVENT_TYPE.SENTINEL_TRIGGER && payload.mode === "freeze") {
    return true;
  }
  return false;
}

/**
 * Appends normalized events per machine inside a serializable advisory-locked transaction,
 * enforcing gapless `seq`, `prevHash` chaining, `sourceRef` idempotency, and Sentinel <-> Freeze linking.
 */
export async function appendMemoryRecords(
  store: MemoryWriterStore,
  candidates: NormalizedMemoryCandidate[],
): Promise<AppendResult> {
  if (candidates.length === 0) {
    return { inserted: [], skippedDuplicates: 0, urgentTriggered: false };
  }

  // Group candidates by normalized machineId
  const byMachine = new Map<Hex, NormalizedMemoryCandidate[]>();
  for (const cand of candidates) {
    const mid = normalizeHex32(cand.machineId);
    let list = byMachine.get(mid);
    if (!list) {
      list = [];
      byMachine.set(mid, list);
    }
    list.push({ ...cand, machineId: mid });
  }

  const allInserted: StoredMemoryRecord[] = [];
  let totalSkipped = 0;
  let urgentTriggered = false;

  for (const [machineId, list] of byMachine.entries()) {
    // Deterministic ordering: timestamp -> same-tx SENTINEL_TRIGGER before FROZEN -> blockNumber -> logIndex
    list.sort((a, b) => {
      if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
      if (a.txHash && b.txHash && a.txHash.toLowerCase() === b.txHash.toLowerCase()) {
        if (
          a.type === ANAMNESIS_EVENT_TYPE.SENTINEL_TRIGGER &&
          b.type === ANAMNESIS_EVENT_TYPE.FROZEN
        ) {
          return -1;
        }
        if (
          a.type === ANAMNESIS_EVENT_TYPE.FROZEN &&
          b.type === ANAMNESIS_EVENT_TYPE.SENTINEL_TRIGGER
        ) {
          return 1;
        }
      }
      const ba = a.blockNumber ?? Number.MAX_SAFE_INTEGER;
      const bb = b.blockNumber ?? Number.MAX_SAFE_INTEGER;
      if (ba !== bb) return ba - bb;
      const la = a.logIndex ?? -1;
      const lb = b.logIndex ?? -1;
      if (la !== lb) return la - lb;
      return a.sourceRef.localeCompare(b.sourceRef);
    });

    const machineResult = await store.withMachineTransaction(machineId, async (tx) => {
      const inserted: StoredMemoryRecord[] = [];
      let skipped = 0;
      let machineUrgent = false;

      let latest = await tx.getLatestRecord(machineId);
      let nextSeq = latest ? latest.seq + 1 : 1;
      let prevHash: Hex = latest ? latest.recordHash : ZERO_BYTES32;

      for (const item of list) {
        const normSourceRef = normalizeHex32(item.sourceRef);
        const existing = await tx.findBySourceRef(normSourceRef);
        if (existing) {
          skipped += 1;
          if (item.outboxId) await tx.markOutboxProcessed(item.outboxId);
          continue;
        }

        const enrichedPayload: Record<string, unknown> = { ...item.payload };

        // Correlate SENTINEL_TRIGGER <-> FROZEN via payload.relatedSeq (Brief section 6)
        if (item.type === ANAMNESIS_EVENT_TYPE.FROZEN && enrichedPayload.relatedSeq === undefined) {
          const triggerInBatch = [...inserted]
            .reverse()
            .find(
              (r) =>
                r.type === ANAMNESIS_EVENT_TYPE.SENTINEL_TRIGGER &&
                (!item.txHash || r.txHash?.toLowerCase() === item.txHash.toLowerCase()),
            );
          const relatedSeq =
            triggerInBatch?.seq ??
            (await tx.findRecentFreezeOrTriggerSeq(
              machineId,
              ANAMNESIS_EVENT_TYPE.SENTINEL_TRIGGER,
              item.txHash,
            ));
          if (relatedSeq !== null) {
            enrichedPayload.relatedSeq = relatedSeq;
          }
        } else if (
          item.type === ANAMNESIS_EVENT_TYPE.SENTINEL_TRIGGER &&
          enrichedPayload.relatedSeq === undefined &&
          item.txHash
        ) {
          const frozenInBatch = [...inserted]
            .reverse()
            .find(
              (r) =>
                r.type === ANAMNESIS_EVENT_TYPE.FROZEN &&
                r.txHash?.toLowerCase() === item.txHash?.toLowerCase(),
            );
          const relatedSeq =
            frozenInBatch?.seq ??
            (await tx.findRecentFreezeOrTriggerSeq(
              machineId,
              ANAMNESIS_EVENT_TYPE.FROZEN,
              item.txHash,
            ));
          if (relatedSeq !== null) {
            enrichedPayload.relatedSeq = relatedSeq;
          }
        }

        // Derived from the event type only, so a candidate can never choose its evidence level.
        const evidence = evidenceForEventType(item.type);
        const salt = generateSalt();
        const canonicalPayload = canonicalizeJson(enrichedPayload);
        const payloadHash = computePayloadHash(salt, canonicalPayload);
        const recordHash = computeRecordHash({
          version: ANAMNESIS_RECORD_VERSION,
          machineId,
          seq: BigInt(nextSeq),
          prevHash,
          timestamp: BigInt(item.timestamp),
          type: item.type,
          evidence,
          sourceRef: normSourceRef,
          payloadHash,
        });

        const record: StoredMemoryRecord = {
          id: `${machineId}:${nextSeq}`,
          version: ANAMNESIS_RECORD_VERSION,
          machineId,
          seq: nextSeq,
          prevHash,
          recordHash,
          timestamp: item.timestamp,
          type: item.type,
          typeName: EVENT_NAME_BY_CODE[item.type],
          evidence,
          sourceRef: normSourceRef,
          payloadHash,
          summary: item.summary,
          txHash: item.txHash ? normalizeHex32(item.txHash) : null,
          logIndex: item.logIndex,
          blockNumber: item.blockNumber,
        };

        const insertedOk = await tx.insertRecord({ record, canonicalPayload, salt });
        if (insertedOk) {
          inserted.push(record);
          prevHash = recordHash;
          nextSeq += 1;
          if (isUrgentEventType(item.type, enrichedPayload)) {
            machineUrgent = true;
          }
        } else {
          skipped += 1;
        }

        if (item.outboxId) {
          await tx.markOutboxProcessed(item.outboxId);
        }
      }

      return { inserted, skipped, urgent: machineUrgent };
    });

    allInserted.push(...machineResult.inserted);
    totalSkipped += machineResult.skipped;
    if (machineResult.urgent) urgentTriggered = true;
  }

  return {
    inserted: allInserted,
    skippedDuplicates: totalSkipped,
    urgentTriggered,
  };
}

/**
 * Performs EDPB Guidelines 02/2025 crypto-shredding on a specific test/retired record:
 * wipes plaintext payload and 32-byte salt from `memory_salts`, never touches `memory_records`,
 * and appends a `CORRECTION` record referencing `targetSeq`.
 */
export async function shredMemoryRecord(
  store: MemoryWriterStore,
  machineId: Hex,
  targetSeq: number,
  reason = "Payload erased under operator crypto-shredding request",
): Promise<StoredMemoryRecord> {
  const normId = normalizeHex32(machineId);

  return store.withMachineTransaction(normId, async (tx) => {
    const shredded = await tx.shredSalt(normId, targetSeq);
    if (!shredded) {
      throw new Error(`[Anamnesis] Record ${normId}:${targetSeq} not found or already shredded`);
    }

    const latest = await tx.getLatestRecord(normId);
    const nextSeq = latest ? latest.seq + 1 : 1;
    const prevHash: Hex = latest ? latest.recordHash : ZERO_BYTES32;
    const timestamp = Math.floor(Date.now() / 1000);
    const requestId = `shred:${normId}:${targetSeq}:${timestamp}`;
    const sourceRef = computeOffchainSourceRef(requestId);
    const payload = { targetSeq, action: "crypto_shredding", reason };

    const salt = generateSalt();
    const canonicalPayload = canonicalizeJson(payload);
    const payloadHash = computePayloadHash(salt, canonicalPayload);
    const recordHash = computeRecordHash({
      version: ANAMNESIS_RECORD_VERSION,
      machineId: normId,
      seq: BigInt(nextSeq),
      prevHash,
      timestamp: BigInt(timestamp),
      type: ANAMNESIS_EVENT_TYPE.CORRECTION,
      evidence: EVIDENCE_LEVEL.ENFORCED,
      sourceRef,
      payloadHash,
    });

    const correctionRecord: StoredMemoryRecord = {
      id: `${normId}:${nextSeq}`,
      version: ANAMNESIS_RECORD_VERSION,
      machineId: normId,
      seq: nextSeq,
      prevHash,
      recordHash,
      timestamp,
      type: ANAMNESIS_EVENT_TYPE.CORRECTION,
      typeName: "CORRECTION",
      evidence: EVIDENCE_LEVEL.ENFORCED,
      sourceRef,
      payloadHash,
      summary: `Payload erased for seq #${targetSeq} (crypto-shredded)`,
      txHash: null,
      logIndex: null,
      blockNumber: null,
    };

    await tx.insertRecord({ record: correctionRecord, canonicalPayload, salt });
    return correctionRecord;
  });
}

/**
 * Verifies monotonic `seq` gaplessness and `prevHash` continuity across stored records for a machine.
 */
export async function verifyStoredMachineChain(
  store: MemoryWriterStore,
  machineId: Hex,
): Promise<{
  intact: boolean;
  totalRecords: number;
  gapAtSeq: number | null;
  reason: string | null;
}> {
  const records = await store.getMachineRecords(normalizeHex32(machineId));
  if (records.length === 0) {
    return { intact: true, totalRecords: 0, gapAtSeq: null, reason: null };
  }

  let expectedPrev: Hex = ZERO_BYTES32;
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const expectedSeq = i + 1;
    if (rec.seq !== expectedSeq) {
      return {
        intact: false,
        totalRecords: records.length,
        gapAtSeq: expectedSeq,
        reason: `Gap at seq ${expectedSeq} (found seq ${rec.seq})`,
      };
    }
    if (rec.prevHash.toLowerCase() !== expectedPrev.toLowerCase()) {
      return {
        intact: false,
        totalRecords: records.length,
        gapAtSeq: rec.seq,
        reason: `Broken prevHash link at seq ${rec.seq}`,
      };
    }
    expectedPrev = rec.recordHash;
  }

  return { intact: true, totalRecords: records.length, gapAtSeq: null, reason: null };
}

/**
 * Scans confirmed on-chain logs across MachineRegistry, SentinelGuardianModule, SurplusSweeper,
 * PassportBroadcaster, and HephAccount (USDG transfers) into canonical Anamnesis event candidates.
 */
export async function fetchOnchainMemoryCandidates(params: {
  client: PublicClient;
  chainId: number;
  fromBlock: bigint;
  toBlock: bigint;
  filterMachineIds?: Set<string>;
  seedAccountToMachine?: Map<string, Hex>;
}): Promise<NormalizedMemoryCandidate[]> {
  const { client, chainId, fromBlock, toBlock } = params;
  if (toBlock < fromBlock) return [];

  const registryAddr = findContractAddress(chainId, "MachineRegistry");
  const sentinelAddr = findContractAddress(chainId, "SentinelGuardianModule");
  const sweeperAddr = findContractAddress(chainId, "SurplusSweeper");
  const broadcasterAddr = findContractAddress(chainId, "PassportBroadcaster");
  const usdgAddr = findContractAddress(chainId, "USDG")?.toLowerCase();
  const lzEndpointAddr = (
    chainId === 4663
      ? LAYERZERO_ENDPOINTS.ROBINHOOD_MAINNET
      : chainId === 46630
        ? LAYERZERO_ENDPOINTS.ROBINHOOD_TESTNET
        : undefined
  ) as Address | undefined;

  const accountToMachine = new Map<string, Hex>(params.seedAccountToMachine ?? []);
  const blockTsCache = new Map<bigint, number>();
  const txLogsCache = new Map<
    string,
    Array<{ address: Address; topics: Hex[]; data: Hex; logIndex: number }>
  >();

  async function getBlockTimestamp(blockNumber: bigint): Promise<number> {
    const cached = blockTsCache.get(blockNumber);
    if (cached !== undefined) return cached;
    const block = await client.getBlock({ blockNumber });
    const ts = Number(block.timestamp);
    blockTsCache.set(blockNumber, ts);
    return ts;
  }

  async function getReceiptLogs(txHash: Hex) {
    const key = txHash.toLowerCase();
    const cached = txLogsCache.get(key);
    if (cached) return cached;
    const receipt = await client.getTransactionReceipt({ hash: txHash });
    const mapped = receipt.logs.map((l) => ({
      address: l.address.toLowerCase() as Address,
      topics: [...l.topics] as Hex[],
      data: l.data,
      logIndex: Number(l.logIndex),
    }));
    txLogsCache.set(key, mapped);
    return mapped;
  }

  const candidates: NormalizedMemoryCandidate[] = [];
  const shouldKeep = (mid: Hex) =>
    !params.filterMachineIds || params.filterMachineIds.has(mid.toLowerCase());

  // 1. MachineRegistry logs
  if (registryAddr) {
    const logs = await client.getLogs({
      address: registryAddr,
      fromBlock,
      toBlock,
    });

    for (const log of logs) {
      let decoded: ReturnType<typeof decodeEventLog<typeof machineRegistryAbi>>;
      try {
        decoded = decodeEventLog({
          abi: machineRegistryAbi,
          data: log.data,
          topics: log.topics,
        });
      } catch {
        continue;
      }

      const logIndex = Number(log.logIndex ?? 0);
      const blockNumber = Number(log.blockNumber ?? 0n);
      const txHash = log.transactionHash;
      const timestamp = await getBlockTimestamp(log.blockNumber);
      const sourceRef = computeOnchainSourceRef(chainId, txHash, logIndex);

      if (decoded.eventName === "MachineRegistered") {
        const machineId = normalizeHex32(decoded.args.machineId);
        const account = decoded.args.account.toLowerCase();
        accountToMachine.set(account, machineId);
        if (!shouldKeep(machineId)) continue;

        candidates.push({
          machineId,
          timestamp,
          type: ANAMNESIS_EVENT_TYPE.REGISTERED,
          sourceRef,
          txHash,
          logIndex,
          blockNumber,
          payload: {
            operator: decoded.args.operator.toLowerCase(),
            smartAccount: account,
            signer: decoded.args.signer.toLowerCase(),
            tier: "Bronze",
            txHash: txHash.toLowerCase(),
          },
          summary: `Machine registered by ${decoded.args.operator.slice(0, 10)}...`,
        });
      } else if (decoded.eventName === "PolicyUpdated") {
        const machineId = normalizeHex32(decoded.args.machineId);
        if (!shouldKeep(machineId)) continue;

        const dailyCap = formatUnits(decoded.args.dailyUsdgOutCap, 6);
        const perTxCap = formatUnits(decoded.args.maxUsdgOutPerSwap, 6);
        candidates.push({
          machineId,
          timestamp,
          type: ANAMNESIS_EVENT_TYPE.POLICY_UPDATED,
          sourceRef,
          txHash,
          logIndex,
          blockNumber,
          payload: {
            dailyCapUsdg: dailyCap,
            perTxCapUsdg: perTxCap,
            enabled: decoded.args.enabled,
            txHash: txHash.toLowerCase(),
          },
          summary: `Policy updated: daily $${dailyCap}, per-tx $${perTxCap} USDG`,
        });
      } else if (decoded.eventName === "MachineFrozen") {
        const machineId = normalizeHex32(decoded.args.machineId);
        if (!shouldKeep(machineId)) continue;

        const by = decoded.args.by.toLowerCase();
        const isSentinel = Boolean(sentinelAddr && by === sentinelAddr.toLowerCase());
        let reasonCode = isSentinel ? "SENTINEL_ANOMALY" : "OPERATOR_MANUAL";

        // Correlate reasonCode from SentinelMachineFrozen in the exact same transaction
        if (isSentinel && sentinelAddr) {
          const receiptLogs = await getReceiptLogs(txHash);
          for (const rl of receiptLogs) {
            if (rl.address === sentinelAddr.toLowerCase()) {
              try {
                const sDec = decodeEventLog({
                  abi: sentinelGuardianModuleAbi,
                  data: rl.data,
                  topics: rl.topics as [Hex, ...Hex[]],
                });
                if (
                  sDec.eventName === "SentinelMachineFrozen" &&
                  sDec.args.machineId.toLowerCase() === machineId
                ) {
                  reasonCode = decodeReasonBytes32(sDec.args.reasonCode);
                  break;
                }
              } catch {
                // Ignore unrelated sentinel events
              }
            }
          }
        }

        candidates.push({
          machineId,
          timestamp,
          type: ANAMNESIS_EVENT_TYPE.FROZEN,
          sourceRef,
          txHash,
          logIndex,
          blockNumber,
          payload: {
            frozenBy: by,
            isSentinel,
            reasonCode,
            txHash: txHash.toLowerCase(),
          },
          summary: isSentinel ? `Frozen by Sentinel (${reasonCode})` : `Frozen by operator`,
        });
      } else if (decoded.eventName === "MachineUnfrozen") {
        const machineId = normalizeHex32(decoded.args.machineId);
        if (!shouldKeep(machineId)) continue;

        const by = decoded.args.by.toLowerCase();
        candidates.push({
          machineId,
          timestamp,
          type: ANAMNESIS_EVENT_TYPE.UNFROZEN,
          sourceRef,
          txHash,
          logIndex,
          blockNumber,
          payload: {
            unfrozenBy: by,
            txHash: txHash.toLowerCase(),
          },
          summary: `Unfrozen by operator`,
        });
      }
    }
  }

  // 2. SurplusSweeper logs
  if (sweeperAddr) {
    const logs = await client.getLogs({ address: sweeperAddr, fromBlock, toBlock });
    for (const log of logs) {
      let decoded: ReturnType<typeof decodeEventLog<typeof surplusSweeperAbi>>;
      try {
        decoded = decodeEventLog({ abi: surplusSweeperAbi, data: log.data, topics: log.topics });
      } catch {
        continue;
      }
      if (decoded.eventName !== "SurplusSwept") continue;
      const machineId = normalizeHex32(decoded.args.machineId);
      if (!shouldKeep(machineId)) continue;

      const timestamp = await getBlockTimestamp(log.blockNumber);
      const logIndex = Number(log.logIndex ?? 0);
      const amountUsdg = formatUnits(decoded.args.surplusAmount, 6);

      candidates.push({
        machineId,
        timestamp,
        type: ANAMNESIS_EVENT_TYPE.SWEPT,
        sourceRef: computeOnchainSourceRef(chainId, log.transactionHash, logIndex),
        txHash: log.transactionHash,
        logIndex,
        blockNumber: Number(log.blockNumber ?? 0n),
        payload: {
          amountUsdg,
          destination: decoded.args.destination.toLowerCase(),
          token: decoded.args.token.toLowerCase(),
          reserveRemainingUsdg: formatUnits(decoded.args.reserveRemaining, 6),
          txHash: log.transactionHash.toLowerCase(),
        },
        summary: `Swept $${amountUsdg} USDG surplus to vault`,
      });
    }
  }

  // 3. PassportBroadcaster logs (extracting LayerZero V2 PacketSent guid from receipt)
  if (broadcasterAddr) {
    const logs = await client.getLogs({ address: broadcasterAddr, fromBlock, toBlock });
    for (const log of logs) {
      let decoded: ReturnType<typeof decodeEventLog<typeof passportBroadcasterAbi>>;
      try {
        decoded = decodeEventLog({
          abi: passportBroadcasterAbi,
          data: log.data,
          topics: log.topics,
        });
      } catch {
        continue;
      }
      if (decoded.eventName !== "PassportBroadcasted") continue;
      const machineId = normalizeHex32(decoded.args.machineId);
      if (!shouldKeep(machineId)) continue;

      const timestamp = await getBlockTimestamp(log.blockNumber);
      const logIndex = Number(log.logIndex ?? 0);
      let guid: Hex | null = null;

      if (lzEndpointAddr) {
        const receiptLogs = await getReceiptLogs(log.transactionHash);
        for (const rl of receiptLogs) {
          if (rl.address === lzEndpointAddr.toLowerCase()) {
            try {
              const pDec = decodeEventLog({
                abi: [PACKET_SENT_EVENT],
                data: rl.data,
                topics: rl.topics as [Hex, ...Hex[]],
              });
              guid = extractLayerZeroGuidFromEncodedPayload(pDec.args.encodedPayload);
              if (guid) break;
            } catch {
              // Ignore non-PacketSent logs
            }
          }
        }
      }

      candidates.push({
        machineId,
        timestamp,
        type: ANAMNESIS_EVENT_TYPE.PASSPORT_SYNCED,
        sourceRef: computeOnchainSourceRef(chainId, log.transactionHash, logIndex),
        txHash: log.transactionHash,
        logIndex,
        blockNumber: Number(log.blockNumber ?? 0n),
        payload: {
          payloadVersion: Number(decoded.args.version),
          dstEid: Number(decoded.args.dstEid),
          ...(guid ? { guid } : {}),
          txHash: log.transactionHash.toLowerCase(),
        },
        summary: `Passport synced omnichain (EID ${Number(decoded.args.dstEid)}, v${Number(decoded.args.version)})`,
      });
    }
  }

  // 4. Machine account USDG payments (`Executed` transfers, and `Paid` of HephAccountV2)
  // (Machine Pay settled transfers, read in chunks of 50 accounts)
  const accountList = Array.from(accountToMachine.keys()) as Address[];
  if (accountList.length > 0 && usdgAddr) {
    const ACCOUNT_CHUNK_SIZE = 50;
    for (let i = 0; i < accountList.length; i += ACCOUNT_CHUNK_SIZE) {
      const chunk = accountList.slice(i, i + ACCOUNT_CHUNK_SIZE);
      const logs = await client.getLogs({
        address: chunk.length === 1 ? chunk[0] : chunk,
        fromBlock,
        toBlock,
      });

      for (const log of logs) {
        const machineId = accountToMachine.get(log.address.toLowerCase());
        if (!machineId || !shouldKeep(machineId)) continue;

        const payment = readAccountPayment(log, usdgAddr);
        if (!payment) continue;
        const [recipient, amountRaw] = payment;
        const amountUsdg = formatUnits(amountRaw, 6);
        const timestamp = await getBlockTimestamp(log.blockNumber);
        const logIndex = Number(log.logIndex ?? 0);

        candidates.push({
          machineId,
          timestamp,
          type: ANAMNESIS_EVENT_TYPE.PAYMENT_SETTLED,
          sourceRef: computeOnchainSourceRef(chainId, log.transactionHash, logIndex),
          txHash: log.transactionHash,
          logIndex,
          blockNumber: Number(log.blockNumber ?? 0n),
          payload: {
            amountUsdg,
            recipient: recipient.toLowerCase(),
            txHash: log.transactionHash.toLowerCase(),
            rail: "erc4337-paymaster",
          },
          summary: `Paid $${amountUsdg} USDG to ${recipient.slice(0, 10)}...`,
        });
      }
    }
  }

  return candidates;
}

/** `HephAccountV2.pay`: the account's own, capped payment. */
const accountV2PaidEvent = parseAbiItem(
  "event Paid(address indexed recipient, uint256 amount, uint256 indexed day, uint256 paidToday)",
);

/**
 * The recipient and amount of a USDG payment a machine account made, from one of its logs:
 * a `transfer` it executed, or the `Paid` event of `HephAccountV2`. Null for anything else.
 */
export function readAccountPayment(
  log: { data: Hex; topics: [] | [Hex, ...Hex[]] },
  usdgAddress: string,
): readonly [Address, bigint] | null {
  try {
    const { args } = decodeEventLog({
      abi: [accountV2PaidEvent],
      data: log.data,
      topics: log.topics,
    });
    return [args.recipient, args.amount];
  } catch {
    // Not `Paid`.
  }
  try {
    const decoded = decodeEventLog({ abi: hephAccountAbi, data: log.data, topics: log.topics });
    if (decoded.eventName !== "Executed") return null;
    if (decoded.args.dest.toLowerCase() !== usdgAddress.toLowerCase()) return null;
    const call = decodeFunctionData({ abi: erc20Abi, data: decoded.args.data });
    return call.functionName === "transfer" ? call.args : null;
  } catch {
    return null;
  }
}

/**
 * Production PostgreSQL implementation of `MemoryWriterStore`.
 * Connects using the Memory Writer pool and performs strict INSERT-only operations on `memory_records`.
 */
export function createPgMemoryWriterStore(
  pool: Pick<Pool, "connect" | "query">,
  ponderSchema = process.env.PONDER_SCHEMA ?? "ponder",
): MemoryWriterStore {
  return {
    async withMachineTransaction<T>(
      machineId: Hex,
      fn: (tx: MemoryWriterTx) => Promise<T>,
    ): Promise<T> {
      const client: PoolClient = await (pool as Pool).connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [machineId.toLowerCase()]);

        const txAdapter: MemoryWriterTx = {
          async findBySourceRef(sourceRef: Hex) {
            const res = await client.query<{ seq: number; record_hash: string }>(
              `SELECT seq, record_hash FROM "${APP_SCHEMA}".memory_records WHERE machine_id = $1 AND source_ref = $2 LIMIT 1`,
              [machineId.toLowerCase(), sourceRef.toLowerCase()],
            );
            const row = res.rows[0];
            return row
              ? { seq: Number(row.seq), recordHash: normalizeHex32(row.record_hash) }
              : null;
          },

          async getLatestRecord(mid: Hex) {
            const res = await client.query<{ seq: number; record_hash: string }>(
              `SELECT seq, record_hash FROM "${APP_SCHEMA}".memory_records
               WHERE machine_id = $1 ORDER BY seq DESC LIMIT 1`,
              [mid.toLowerCase()],
            );
            const row = res.rows[0];
            return row
              ? { seq: Number(row.seq), recordHash: normalizeHex32(row.record_hash) }
              : null;
          },

          async findRecentFreezeOrTriggerSeq(
            mid: Hex,
            targetType: AnamnesisEventTypeCode,
            txHash: string | null,
          ) {
            if (txHash) {
              const exactRes = await client.query<{ seq: number }>(
                `SELECT seq FROM "${APP_SCHEMA}".memory_records
                 WHERE machine_id = $1 AND type = $2 AND lower(tx_hash) = lower($3)
                 ORDER BY seq DESC LIMIT 1`,
                [mid.toLowerCase(), targetType, txHash],
              );
              if (exactRes.rows[0]) return Number(exactRes.rows[0].seq);
            }
            const recentRes = await client.query<{ seq: number }>(
              `SELECT seq FROM "${APP_SCHEMA}".memory_records
               WHERE machine_id = $1 AND type = $2
               ORDER BY seq DESC LIMIT 1`,
              [mid.toLowerCase(), targetType],
            );
            return recentRes.rows[0] ? Number(recentRes.rows[0].seq) : null;
          },

          async insertRecord({ record, canonicalPayload, salt }) {
            const insertRes = await client.query(
              `INSERT INTO "${APP_SCHEMA}".memory_records
               (id, version, machine_id, seq, prev_hash, record_hash, timestamp, type, type_name, evidence, source_ref, payload_hash, summary, tx_hash, log_index, block_number)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
               ON CONFLICT (machine_id, source_ref) DO NOTHING`,
              [
                record.id,
                record.version,
                record.machineId,
                record.seq,
                record.prevHash,
                record.recordHash,
                record.timestamp,
                record.type,
                record.typeName,
                record.evidence,
                record.sourceRef,
                record.payloadHash,
                record.summary,
                record.txHash,
                record.logIndex,
                record.blockNumber,
              ],
            );
            if ((insertRes.rowCount ?? 0) === 0) return false;

            await client.query(
              `INSERT INTO "${APP_SCHEMA}".memory_salts
               (record_id, canonical_payload, salt, is_public, shredded)
               VALUES ($1, $2, $3, true, false)
               ON CONFLICT (record_id) DO NOTHING`,
              [record.id, canonicalPayload, salt],
            );
            return true;
          },

          async markOutboxProcessed(outboxId: string) {
            await client.query(
              `UPDATE "${APP_SCHEMA}".memory_outbox SET processed_at = now() WHERE id = $1`,
              [outboxId],
            );
          },

          async shredSalt(mid: Hex, targetSeq: number) {
            const recordId = `${mid.toLowerCase()}:${targetSeq}`;
            const res = await client.query(
              `UPDATE "${APP_SCHEMA}".memory_salts
               SET canonical_payload = null, salt = null, shredded = true, shredded_at = now()
               WHERE record_id = $1 AND shredded = false`,
              [recordId],
            );
            return (res.rowCount ?? 0) > 0;
          },
        };

        const out = await fn(txAdapter);
        await client.query("COMMIT");
        return out;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },

    async getCursor(cursorKey: string): Promise<number> {
      const res = await pool.query<{ block_number: number }>(
        `SELECT block_number FROM "${APP_SCHEMA}".memory_writer_cursors WHERE cursor_key = $1`,
        [cursorKey],
      );
      return res.rows[0] ? Number(res.rows[0].block_number) : 0;
    },

    async setCursor(cursorKey: string, blockNumber: number): Promise<void> {
      await pool.query(
        `INSERT INTO "${APP_SCHEMA}".memory_writer_cursors (cursor_key, block_number, updated_at)
         VALUES ($1, $2, now())
         ON CONFLICT (cursor_key) DO UPDATE SET
           block_number = GREATEST(memory_writer_cursors.block_number, excluded.block_number),
           updated_at = now()`,
        [cursorKey, blockNumber],
      );
    },

    async getPendingOutbox(limit = 200): Promise<OutboxPendingRow[]> {
      const res = await pool.query<{
        id: string;
        machine_id: string;
        event_type: number;
        source_ref: string;
        event_timestamp: number;
        payload: Record<string, unknown>;
        summary: string;
        tx_hash: string | null;
      }>(
        `SELECT id, machine_id, event_type, source_ref, event_timestamp, payload, summary, tx_hash
         FROM "${APP_SCHEMA}".memory_outbox
         WHERE processed_at IS NULL
         ORDER BY event_timestamp ASC, created_at ASC
         LIMIT $1`,
        [limit],
      );
      return res.rows.map((r) => ({
        id: r.id,
        machineId: r.machine_id,
        eventType: Number(r.event_type),
        sourceRef: r.source_ref,
        eventTimestamp: Number(r.event_timestamp),
        payload: r.payload,
        summary: r.summary,
        txHash: r.tx_hash,
      }));
    },

    async getAccountMachineMap(): Promise<Map<string, Hex>> {
      const map = new Map<string, Hex>();
      try {
        const res = await pool.query<{ id: string; account: string }>(
          `SELECT id, account FROM "${ponderSchema}".machines`,
        );
        for (const r of res.rows) {
          map.set(r.account.toLowerCase(), normalizeHex32(r.id));
        }
      } catch {
        // Fallback if ponder schema hasn't synced yet
      }
      return map;
    },

    async getMachineRecords(machineId: Hex): Promise<StoredMemoryRecord[]> {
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
      }>(
        `SELECT id, version, machine_id, seq, prev_hash, record_hash, timestamp, type, type_name,
                evidence, source_ref, payload_hash, summary, tx_hash, log_index, block_number
         FROM "${APP_SCHEMA}".memory_records
         WHERE machine_id = $1
         ORDER BY seq ASC`,
        [machineId.toLowerCase()],
      );
      return res.rows.map((r) => ({
        id: r.id,
        version: Number(r.version),
        machineId: normalizeHex32(r.machine_id),
        seq: Number(r.seq),
        prevHash: normalizeHex32(r.prev_hash),
        recordHash: normalizeHex32(r.record_hash),
        timestamp: Number(r.timestamp),
        type: Number(r.type) as AnamnesisEventTypeCode,
        typeName: r.type_name,
        evidence: Number(r.evidence),
        sourceRef: normalizeHex32(r.source_ref),
        payloadHash: normalizeHex32(r.payload_hash),
        summary: r.summary,
        txHash: r.tx_hash ? normalizeHex32(r.tx_hash) : null,
        logIndex: r.log_index === null ? null : Number(r.log_index),
        blockNumber: r.block_number === null ? null : Number(r.block_number),
      }));
    },
  };
}

/**
 * In-memory implementation of `MemoryWriterStore` for unit tests and dry-run backfill verification.
 */
export function createInMemoryWriterStore(): MemoryWriterStore & {
  records: StoredMemoryRecord[];
  salts: Map<string, { canonicalPayload: string | null; salt: Hex | null; shredded: boolean }>;
  outbox: Array<OutboxPendingRow & { processedAt: number | null }>;
} {
  const records: StoredMemoryRecord[] = [];
  const salts = new Map<
    string,
    { canonicalPayload: string | null; salt: Hex | null; shredded: boolean }
  >();
  const cursors = new Map<string, number>();
  const outbox: Array<OutboxPendingRow & { processedAt: number | null }> = [];

  return {
    records,
    salts,
    outbox,
    async withMachineTransaction<T>(machineId: Hex, fn: (tx: MemoryWriterTx) => Promise<T>) {
      const tx: MemoryWriterTx = {
        async findBySourceRef(sourceRef) {
          const found = records.find(
            (r) =>
              r.machineId === machineId.toLowerCase() && r.sourceRef === sourceRef.toLowerCase(),
          );
          return found ? { seq: found.seq, recordHash: found.recordHash } : null;
        },
        async getLatestRecord(mid) {
          const list = records.filter((r) => r.machineId === mid.toLowerCase());
          if (list.length === 0) return null;
          const last = list.reduce((a, b) => (a.seq > b.seq ? a : b));
          return { seq: last.seq, recordHash: last.recordHash };
        },
        async findRecentFreezeOrTriggerSeq(mid, targetType, txHash) {
          const matches = records.filter(
            (r) =>
              r.machineId === mid.toLowerCase() &&
              r.type === targetType &&
              (!txHash || r.txHash?.toLowerCase() === txHash.toLowerCase()),
          );
          return matches.length > 0 ? matches[matches.length - 1].seq : null;
        },
        async insertRecord({ record, canonicalPayload, salt }) {
          if (
            records.some(
              (r) => r.machineId === record.machineId && r.sourceRef === record.sourceRef,
            )
          )
            return false;
          records.push(record);
          salts.set(record.id, { canonicalPayload, salt, shredded: false });
          return true;
        },
        async markOutboxProcessed(outboxId) {
          const item = outbox.find((o) => o.id === outboxId);
          if (item) item.processedAt = Date.now();
        },
        async shredSalt(mid, targetSeq) {
          const id = `${mid.toLowerCase()}:${targetSeq}`;
          const existing = salts.get(id);
          if (!existing || existing.shredded) return false;
          salts.set(id, { canonicalPayload: null, salt: null, shredded: true });
          return true;
        },
      };
      return fn(tx);
    },
    async getCursor(cursorKey) {
      return cursors.get(cursorKey) ?? 0;
    },
    async setCursor(cursorKey, blockNumber) {
      cursors.set(cursorKey, Math.max(cursors.get(cursorKey) ?? 0, blockNumber));
    },
    async getPendingOutbox(limit = 200) {
      return outbox.filter((o) => o.processedAt === null).slice(0, limit);
    },
    async getAccountMachineMap() {
      return new Map();
    },
    async getMachineRecords(machineId) {
      return records
        .filter((r) => r.machineId === machineId.toLowerCase())
        .sort((a, b) => a.seq - b.seq);
    },
  };
}
