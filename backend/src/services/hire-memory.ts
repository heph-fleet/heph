/**
 * Anamnesis candidates for HEPH Hire: the job events of `HireEscrow`, read from its own logs.
 *
 * The escrow address comes from `@heph/shared` and is the contract we deployed, so every log here
 * is a fact of that contract. Each event concerns two machines, the buyer and the provider, and
 * becomes a record on both. Both records share the log's `sourceRef`, which the verifier checks
 * against the chain, transaction and log index; a record is unique per machine and source.
 *
 * Nothing is read until `HireEscrow` has an address and a first block.
 */
import { ANAMNESIS_EVENT_TYPE, computeOnchainSourceRef } from "@heph/anamnesis";
import { HIRE_ESCROW_FIRST_BLOCK } from "@heph/shared/config/hire";
import { findContractAddress, hireEscrowAbi } from "@heph/shared/contracts";
import { formatUnits, getAbiItem, type Address, type Hex, type PublicClient } from "viem";
import type { NormalizedMemoryCandidate } from "./memory-writer";

const EVENT_NAMES = [
  "JobFunded",
  "JobDelivered",
  "JobReleased",
  "JobRefunded",
  "JobDisputed",
  "JobResolved",
] as const;

export type JobEventName = (typeof EVENT_NAMES)[number];

const TYPE_BY_EVENT = {
  JobFunded: ANAMNESIS_EVENT_TYPE.JOB_FUNDED,
  JobDelivered: ANAMNESIS_EVENT_TYPE.JOB_DELIVERED,
  JobReleased: ANAMNESIS_EVENT_TYPE.JOB_RELEASED,
  JobRefunded: ANAMNESIS_EVENT_TYPE.JOB_REFUNDED,
  JobDisputed: ANAMNESIS_EVENT_TYPE.JOB_DISPUTED,
  JobResolved: ANAMNESIS_EVENT_TYPE.JOB_RESOLVED,
} as const satisfies Record<JobEventName, number>;

const events = EVENT_NAMES.map((name) => getAbiItem({ abi: hireEscrowAbi, name }));

type Role = "buyer" | "provider";

export interface JobLog {
  eventName: JobEventName;
  args: Record<string, unknown>;
  transactionHash: Hex;
  logIndex: number | bigint;
  blockNumber: bigint;
}

const usdg = (value: unknown) => formatUnits(value as bigint, 6);

/** What the event says, for the payload that is hashed into the record and for the summary. */
function describe(log: JobLog, role: Role): { payload: Record<string, unknown>; summary: string } {
  const a = log.args;
  const base = {
    jobId: a.jobId as Hex,
    role,
    counterpartyMachineId: (
      (role === "buyer" ? a.providerMachineId : a.buyerMachineId) as Hex
    ).toLowerCase(),
  };
  switch (log.eventName) {
    case "JobFunded": {
      const amount = usdg(a.priceUsdg);
      return {
        payload: {
          ...base,
          offerId: a.offerId,
          amountUsdg: amount,
          jobSpecHash: a.jobSpecHash,
          expectedResultHash: a.expectedResultHash,
        },
        summary:
          role === "buyer"
            ? `Hired a job for $${amount} USDG, locked in escrow`
            : `Job for $${amount} USDG funded by a buyer`,
      };
    }
    case "JobDelivered": {
      const matches = Boolean(a.matchesExpected);
      return {
        payload: { ...base, resultHash: a.resultHash, matchesExpected: matches },
        summary: matches
          ? "Result delivered, hash matches"
          : "Result delivered, hash does not match",
      };
    }
    case "JobReleased": {
      const amount = usdg(a.amount);
      return {
        payload: { ...base, amountUsdg: amount, providerAccount: a.providerAccount },
        summary:
          role === "provider"
            ? `Paid $${amount} USDG for a job`
            : `Released $${amount} USDG to the provider`,
      };
    }
    case "JobRefunded": {
      const amount = usdg(a.amount);
      return {
        payload: { ...base, amountUsdg: amount, buyerAccount: a.buyerAccount },
        summary:
          role === "buyer"
            ? `Refunded $${amount} USDG`
            : `Job refunded to the buyer, $${amount} USDG`,
      };
    }
    case "JobDisputed":
      return { payload: { ...base, reasonHash: a.reasonHash }, summary: "Job disputed" };
    case "JobResolved": {
      const toProvider = usdg(a.toProvider);
      const toBuyer = usdg(a.toBuyer);
      return {
        payload: {
          ...base,
          providerBps: Number(a.providerBps),
          toProviderUsdg: toProvider,
          toBuyerUsdg: toBuyer,
        },
        summary: `Dispute resolved: $${toProvider} USDG to the provider, $${toBuyer} USDG to the buyer`,
      };
    }
  }
}

/** Turns the job logs into records, two per log: one for each machine the log concerns. */
export async function jobLogsToCandidates(params: {
  chainId: number;
  logs: JobLog[];
  timestampOf: (blockNumber: bigint) => number | Promise<number>;
}): Promise<NormalizedMemoryCandidate[]> {
  const out: NormalizedMemoryCandidate[] = [];
  for (const log of params.logs) {
    const txHash = log.transactionHash;
    const logIndex = Number(log.logIndex);
    const common = {
      timestamp: await params.timestampOf(log.blockNumber),
      type: TYPE_BY_EVENT[log.eventName],
      sourceRef: computeOnchainSourceRef(params.chainId, txHash, logIndex),
      txHash,
      logIndex,
      blockNumber: Number(log.blockNumber),
    };
    for (const role of ["buyer", "provider"] as const) {
      const machineId = (
        role === "buyer" ? log.args.buyerMachineId : log.args.providerMachineId
      ) as Hex;
      const { payload, summary } = describe(log, role);
      out.push({
        ...common,
        machineId: machineId.toLowerCase() as Hex,
        payload: { ...payload, txHash: txHash.toLowerCase() },
        summary,
      });
    }
  }
  return out;
}

export async function fetchHireMemoryCandidates(params: {
  client: PublicClient;
  chainId: number;
  fromBlock: bigint;
  toBlock: bigint;
}): Promise<NormalizedMemoryCandidate[]> {
  const { client, chainId, fromBlock, toBlock } = params;
  const escrow = findContractAddress(chainId, "HireEscrow") as Address | undefined;
  const firstBlock = HIRE_ESCROW_FIRST_BLOCK[chainId];
  if (!escrow || firstBlock === undefined || toBlock < fromBlock) return [];

  // The event list is built from names at runtime, so viem cannot narrow the log type; the
  // shape below is what the ABI of these six events gives.
  const logs = (await client.getLogs({
    address: escrow,
    events,
    fromBlock: fromBlock < BigInt(firstBlock) ? BigInt(firstBlock) : fromBlock,
    toBlock,
  })) as unknown as Array<{
    eventName: JobEventName;
    args: Record<string, unknown>;
    transactionHash: Hex;
    logIndex: number;
    blockNumber: bigint;
  }>;

  const timestamps = new Map<bigint, number>();
  return jobLogsToCandidates({
    chainId,
    logs,
    timestampOf: async (blockNumber) => {
      const cached = timestamps.get(blockNumber);
      if (cached !== undefined) return cached;
      const timestamp = Number((await client.getBlock({ blockNumber })).timestamp);
      timestamps.set(blockNumber, timestamp);
      return timestamp;
    },
  });
}
