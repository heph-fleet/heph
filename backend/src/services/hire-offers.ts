/**
 * Hire offers for the API, read from the logs of `HireRegistry`: `OfferCreated` and
 * `OfferActiveChanged`. An offer is never stored by HEPH; it is what the contract says.
 *
 * Nothing is read until `HireRegistry` has an address and a first block, so before the contract
 * is deployed the answer is an honest "not started", not an empty marketplace dressed as live.
 */
import { HIRE_ESCROW_FIRST_BLOCK } from "@heph/shared/config/hire";
import { findContractAddress, hireRegistryAbi } from "@heph/shared/contracts";
import {
  formatUnits,
  getAbiItem,
  hexToString,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

const created = getAbiItem({ abi: hireRegistryAbi, name: "OfferCreated" });
const activeChanged = getAbiItem({ abi: hireRegistryAbi, name: "OfferActiveChanged" });

/** The chain's `eth_getLogs` answers at most this many blocks at a time. */
const MAX_RANGE = 100_000n;

/** What the contract proves in phase 2.1a. Offers are always hash_match; the registry refuses any other mode. */
export const HIRE_PROOF = "hash_match" as const;
export const HIRE_PROOF_NOTICE =
  "The contract pays when the hash of the result equals the hash the buyer set. It does not check that the provider did the work, because that hash is public. Use it for jobs whose result the buyer can verify.";

export interface HireOffer {
  offerId: string;
  providerMachineId: string;
  /** The job type as text when it is readable text, otherwise the raw 32 bytes. */
  jobType: string;
  /** How a delivery is judged. Only `hash_match` exists in phase 2.1a. */
  proof: typeof HIRE_PROOF;
  priceUsdg: string;
  maxDurationSec: number;
  active: boolean;
  /** Whether the provider machine is frozen now; null when it could not be read. */
  providerFrozen: boolean | null;
  /** Active and the provider is not known to be frozen. The escrow refuses a frozen provider's offers. */
  hireable: boolean;
  createdAt: number;
}

export interface OfferLogs {
  created: Array<{
    offerId: Hex;
    providerMachineId: Hex;
    jobType: Hex;
    priceUsdg: bigint;
    maxDurationSec: number;
    blockNumber: bigint;
    logIndex: number;
    timestamp: number;
  }>;
  activeChanged: Array<{ offerId: Hex; active: boolean; blockNumber: bigint; logIndex: number }>;
}

/** What the API can say about Hire offers. `null` source means the contracts are not deployed. */
export type OfferSource = (() => Promise<OfferLogs>) | null;

const jobTypeName = (value: Hex): string => {
  const text = hexToString(value, { size: 32 }).replace(/\0+$/g, "");
  return /^[\x20-\x7e]+$/.test(text) ? text : value;
};

/** Folds the logs into the current state of each offer, oldest first. */
export function buildOffers(logs: OfferLogs): HireOffer[] {
  const offers = new Map<string, HireOffer>();
  for (const log of logs.created) {
    offers.set(log.offerId.toLowerCase(), {
      offerId: log.offerId.toLowerCase(),
      providerMachineId: log.providerMachineId.toLowerCase(),
      jobType: jobTypeName(log.jobType),
      proof: HIRE_PROOF,
      priceUsdg: formatUnits(log.priceUsdg, 6),
      maxDurationSec: log.maxDurationSec,
      active: true,
      providerFrozen: null,
      hireable: true,
      createdAt: log.timestamp,
    });
  }
  const changes = [...logs.activeChanged].sort(
    (a, b) => Number(a.blockNumber - b.blockNumber) || a.logIndex - b.logIndex,
  );
  for (const change of changes) {
    const offer = offers.get(change.offerId.toLowerCase());
    if (offer) {
      offer.active = change.active;
      offer.hireable = change.active;
    }
  }
  return [...offers.values()].sort((a, b) => a.createdAt - b.createdAt);
}

/** The offers source for a chain, or `null` while `HireRegistry` has no address or first block. */
export function createChainOfferSource(params: {
  chainId: number;
  client: () => PublicClient;
}): OfferSource {
  const registry = findContractAddress(params.chainId, "HireRegistry") as Address | undefined;
  const firstBlock = HIRE_ESCROW_FIRST_BLOCK[params.chainId];
  if (!registry || firstBlock === undefined) return null;

  return async () => {
    const client = params.client();
    const head = await client.getBlockNumber();
    const out: OfferLogs = { created: [], activeChanged: [] };
    const timestamps = new Map<bigint, number>();
    for (let from = BigInt(firstBlock); from <= head; from += MAX_RANGE) {
      const to = from + MAX_RANGE - 1n < head ? from + MAX_RANGE - 1n : head;
      const logs = await client.getLogs({
        address: registry,
        events: [created, activeChanged],
        fromBlock: from,
        toBlock: to,
      });
      for (const log of logs) {
        const args = log.args as Record<string, unknown>;
        if (log.eventName === "OfferCreated") {
          let timestamp = timestamps.get(log.blockNumber);
          if (timestamp === undefined) {
            timestamp = Number((await client.getBlock({ blockNumber: log.blockNumber })).timestamp);
            timestamps.set(log.blockNumber, timestamp);
          }
          out.created.push({
            offerId: args.offerId as Hex,
            providerMachineId: args.providerMachineId as Hex,
            jobType: args.jobType as Hex,
            priceUsdg: args.priceUsdg as bigint,
            maxDurationSec: Number(args.maxDurationSec),
            blockNumber: log.blockNumber,
            logIndex: Number(log.logIndex),
            timestamp,
          });
        } else {
          out.activeChanged.push({
            offerId: args.offerId as Hex,
            active: Boolean(args.active),
            blockNumber: log.blockNumber,
            logIndex: Number(log.logIndex),
          });
        }
      }
    }
    return out;
  };
}
