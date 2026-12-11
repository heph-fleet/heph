import { getActiveChain } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";
import { createPublicClient, http, parseAbi, parseAbiItem, type Address, type Hex } from "viem";

/**
 * Reads $HEPH burns straight from the chain. A burn is any $HEPH transfer to the burn
 * address: manual burns and `BurnVault` burns (the vault also transfers there) are both
 * covered exactly once. The indexer is not involved.
 */

export const BURN_ADDRESS: Address = "0x000000000000000000000000000000000000dEaD";

/** Safely before the $HEPH launch. Completeness is checked against the burn address balance. */
const DEFAULT_START_BLOCK = 100_000_000n;
const MAX_CHUNK = 2_000_000n;
const MIN_CHUNK = 5_000n;
/** Blocks re-read on every refresh, so a short reorganization cannot lose or keep an event. */
const OVERLAP = 100n;
const TTL_MS = 60_000;
const RETRY_AFTER_FAILURE_MS = 15_000;

const BALANCE_ABI = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const TRANSFER_EVENT = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);

export type BurnSource = "direct" | "burnvault";

export interface BurnEvent {
  id: string;
  source: BurnSource;
  from: Address;
  /** Raw amount with 18 decimals. */
  amountHeph: string;
  txHash: Hex;
  blockNumber: number;
  blockTimestamp: number;
}

export interface BurnSnapshot {
  /** Balance of the burn address: the authoritative total. */
  totalHephBurned: string;
  bySource: Record<BurnSource, string>;
  /** Newest first. */
  events: BurnEvent[];
  /** True when the listed transfers add up exactly to the total. */
  historyComplete: boolean;
  asOfBlock: number;
  token: Address;
}

export interface BurnChainClient {
  getBlockNumber(): Promise<bigint>;
  getBurnTransfers(
    fromBlock: bigint,
    toBlock: bigint,
  ): Promise<
    Array<{ from: Address; value: bigint; txHash: Hex; logIndex: number; blockNumber: bigint }>
  >;
  getBurnBalance(): Promise<bigint>;
  getBlockTimestamp(blockNumber: bigint): Promise<number>;
}

export interface BurnReader {
  read(): Promise<BurnSnapshot>;
}

export function createBurnReader(params: {
  chain: BurnChainClient;
  token: Address;
  burnVault?: Address;
  startBlock?: bigint;
  now?: () => number;
}): BurnReader {
  const now = params.now ?? Date.now;
  const events = new Map<string, BurnEvent>();
  let scannedTo: bigint | null = null;
  let snapshot: { at: number; value: BurnSnapshot } | null = null;
  let failure: { at: number; error: unknown } | null = null;
  let refreshing: Promise<BurnSnapshot> | null = null;

  async function refresh(): Promise<BurnSnapshot> {
    const head = await params.chain.getBlockNumber();
    const start = params.startBlock ?? DEFAULT_START_BLOCK;
    let from = scannedTo === null ? start : scannedTo - OVERLAP;
    if (from < start) from = start;

    // Drop events in the re-read window; they are added again if still canonical.
    for (const [id, event] of events) {
      if (BigInt(event.blockNumber) >= from) events.delete(id);
    }

    let chunk = MAX_CHUNK;
    while (from <= head) {
      const to = from + chunk - 1n > head ? head : from + chunk - 1n;
      let logs;
      try {
        logs = await params.chain.getBurnTransfers(from, to);
      } catch (error) {
        if (chunk <= MIN_CHUNK) throw error;
        chunk /= 4n;
        continue;
      }
      for (const log of logs) {
        const id = `${log.txHash}:${log.logIndex}`;
        events.set(id, {
          id,
          source:
            params.burnVault && log.from.toLowerCase() === params.burnVault.toLowerCase()
              ? "burnvault"
              : "direct",
          from: log.from,
          amountHeph: log.value.toString(),
          txHash: log.txHash,
          blockNumber: Number(log.blockNumber),
          blockTimestamp: await params.chain.getBlockTimestamp(log.blockNumber),
        });
      }
      // Progress is kept per chunk, so a later failure resumes instead of restarting.
      scannedTo = to;
      from = to + 1n;
    }

    const balance = await params.chain.getBurnBalance();
    const list = [...events.values()].sort((a, b) => b.blockNumber - a.blockNumber);
    const sum = (source?: BurnSource) =>
      list
        .filter((e) => !source || e.source === source)
        .reduce((total, e) => total + BigInt(e.amountHeph), 0n);

    return {
      totalHephBurned: balance.toString(),
      bySource: {
        direct: sum("direct").toString(),
        burnvault: sum("burnvault").toString(),
      },
      events: list,
      historyComplete: sum() === balance,
      asOfBlock: Number(head),
      token: params.token,
    };
  }

  function startRefresh(): Promise<BurnSnapshot> {
    refreshing ??= refresh()
      .then((value) => {
        snapshot = { at: now(), value };
        failure = null;
        return value;
      })
      .catch((error) => {
        failure = { at: now(), error };
        console.error(
          "[burns] chain read failed:",
          error instanceof Error ? error.message : String(error),
        );
        throw error;
      })
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  }

  return {
    async read() {
      if (snapshot && now() - snapshot.at < TTL_MS) return snapshot.value;
      const coolingDown = failure !== null && now() - failure.at < RETRY_AFTER_FAILURE_MS;
      if (snapshot) {
        // Serve the last good value (it carries asOfBlock) and refresh in the background.
        if (!coolingDown) startRefresh().catch(() => {});
        return snapshot.value;
      }
      if (coolingDown) throw failure!.error;
      return startRefresh();
    },
  };
}

/** Reader for the active chain, or null when no $HEPH address is configured. */
export function createDefaultBurnReader(): BurnReader | null {
  const chainId = Number(process.env.CHAIN_ID ?? getActiveChain().id);
  const token = findContractAddress(chainId, "HEPH");
  if (!token) return null;
  const chain = getActiveChain(chainId);
  const client = createPublicClient({
    chain,
    transport: http(process.env.RPC_URL ?? chain.rpcUrls.default.http[0], {
      timeout: 20_000,
      retryCount: 3,
      retryDelay: 1_000,
    }),
  });

  return createBurnReader({
    token,
    burnVault: findContractAddress(chainId, "BurnVault"),
    chain: {
      getBlockNumber: () => client.getBlockNumber(),
      async getBurnTransfers(fromBlock, toBlock) {
        const logs = await client.getLogs({
          address: token,
          event: TRANSFER_EVENT,
          args: { to: BURN_ADDRESS },
          fromBlock,
          toBlock,
        });
        return logs.map((log) => ({
          from: log.args.from as Address,
          value: log.args.value as bigint,
          txHash: log.transactionHash,
          logIndex: Number(log.logIndex),
          blockNumber: log.blockNumber,
        }));
      },
      getBurnBalance: () =>
        client.readContract({
          address: token,
          abi: BALANCE_ABI,
          functionName: "balanceOf",
          args: [BURN_ADDRESS],
        }),
      async getBlockTimestamp(blockNumber) {
        return Number((await client.getBlock({ blockNumber })).timestamp);
      },
    },
  });
}
