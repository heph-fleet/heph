import { describe, expect, it } from "bun:test";
import { type Hex } from "viem";
import { ANAMNESIS_EVENT_TYPE, EVENT_NAME_BY_CODE, computeOnchainSourceRef } from "@heph/anamnesis";
import { HIRE_ESCROW_FIRST_BLOCK } from "@heph/shared/config/hire";
import { findContractAddress } from "@heph/shared/contracts";
import {
  fetchHireMemoryCandidates,
  jobLogsToCandidates,
  type JobLog,
} from "../src/services/hire-memory";
import {
  appendMemoryRecords,
  createInMemoryWriterStore,
  verifyStoredMachineChain,
} from "../src/services/memory-writer";

const BUYER = `0x${"b1".repeat(32)}` as Hex;
const PROVIDER = `0x${"c2".repeat(32)}` as Hex;
const JOB = `0x${"d3".repeat(32)}` as Hex;
const CHAIN = 4663;

function log(eventName: JobLog["eventName"], args: Record<string, unknown>, n: number): JobLog {
  return {
    eventName,
    args: { jobId: JOB, buyerMachineId: BUYER, providerMachineId: PROVIDER, ...args },
    transactionHash: `0x${n.toString(16).padStart(2, "0").repeat(32)}` as Hex,
    logIndex: n,
    blockNumber: BigInt(1_000 + n),
  };
}

const lifecycle: JobLog[] = [
  log(
    "JobFunded",
    {
      offerId: `0x${"01".repeat(32)}`,
      priceUsdg: 200_000n,
      jobSpecHash: `0x${"03".repeat(32)}`,
      expectedResultHash: `0x${"04".repeat(32)}`,
    },
    1,
  ),
  log("JobDelivered", { resultHash: `0x${"04".repeat(32)}`, matchesExpected: true }, 2),
  log("JobReleased", { providerAccount: `0x${"ee".repeat(20)}`, amount: 200_000n }, 3),
];

const timestampOf = (block: bigint) => 1_796_000_000 + Number(block);

describe("Hire job events as Anamnesis records", () => {
  it("makes one record for each of the two machines, from the same log", async () => {
    const candidates = await jobLogsToCandidates({ chainId: CHAIN, logs: lifecycle, timestampOf });
    expect(candidates).toHaveLength(6);

    const funded = candidates.filter((c) => c.type === ANAMNESIS_EVENT_TYPE.JOB_FUNDED);
    expect(funded.map((c) => c.machineId).sort()).toEqual([BUYER, PROVIDER].sort());
    expect(funded[0]!.sourceRef).toBe(funded[1]!.sourceRef);
    expect(funded[0]!.sourceRef).toBe(
      computeOnchainSourceRef(CHAIN, lifecycle[0]!.transactionHash, 1),
    );
    expect(funded.find((c) => c.machineId === BUYER)!.payload.role).toBe("buyer");
    expect(funded.find((c) => c.machineId === PROVIDER)!.payload.role).toBe("provider");
    expect(funded.find((c) => c.machineId === BUYER)!.payload.counterpartyMachineId).toBe(PROVIDER);
    expect(funded[0]!.payload.amountUsdg).toBe("0.2");
  });

  it("keeps both records when stored: a source is unique per machine, not globally", async () => {
    const store = createInMemoryWriterStore();
    const candidates = await jobLogsToCandidates({ chainId: CHAIN, logs: lifecycle, timestampOf });
    const result = await appendMemoryRecords(store, candidates);
    expect(result.inserted).toHaveLength(6);
    expect(result.skippedDuplicates).toBe(0);

    for (const machineId of [BUYER, PROVIDER]) {
      const own = store.records.filter((r) => r.machineId === machineId);
      expect(own.map((r) => r.seq)).toEqual([1, 2, 3]);
      expect(own.map((r) => EVENT_NAME_BY_CODE[r.type])).toEqual([
        "JOB_FUNDED",
        "JOB_DELIVERED",
        "JOB_RELEASED",
      ]);
      expect(own.every((r) => r.evidence === 1)).toBe(true);
      const chain = await verifyStoredMachineChain(store, machineId);
      expect(chain.intact).toBe(true);
      expect(chain.totalRecords).toBe(3);
    }
  });

  it("is idempotent: reading the same logs again adds nothing, to either machine", async () => {
    const store = createInMemoryWriterStore();
    const candidates = await jobLogsToCandidates({ chainId: CHAIN, logs: lifecycle, timestampOf });
    await appendMemoryRecords(store, candidates);
    const again = await appendMemoryRecords(store, candidates);
    expect(again.inserted).toHaveLength(0);
    expect(again.skippedDuplicates).toBe(6);
    expect(store.records).toHaveLength(6);
  });

  it("describes refund, dispute and resolution for both sides", async () => {
    const logs = [
      log("JobRefunded", { buyerAccount: `0x${"aa".repeat(20)}`, amount: 200_000n }, 4),
      log("JobDisputed", { reasonHash: `0x${"0f".repeat(32)}` }, 5),
      log("JobResolved", { providerBps: 2_500, toProvider: 50_000n, toBuyer: 150_000n }, 6),
    ];
    const candidates = await jobLogsToCandidates({ chainId: CHAIN, logs, timestampOf });
    expect(candidates.map((c) => EVENT_NAME_BY_CODE[c.type])).toEqual([
      "JOB_REFUNDED",
      "JOB_REFUNDED",
      "JOB_DISPUTED",
      "JOB_DISPUTED",
      "JOB_RESOLVED",
      "JOB_RESOLVED",
    ]);
    const resolved = candidates.find((c) => c.type === ANAMNESIS_EVENT_TYPE.JOB_RESOLVED)!;
    expect(resolved.payload.providerBps).toBe(2_500);
    expect(resolved.payload.toProviderUsdg).toBe("0.05");
    expect(resolved.payload.toBuyerUsdg).toBe("0.15");
  });

  it("is set up for mainnet: both contracts have an address and the first block is known", () => {
    expect(findContractAddress(CHAIN, "HireRegistry")).toBe(
      "0x064b54405bac7dded0e4a80a10424be190d0088d",
    );
    expect(findContractAddress(CHAIN, "HireEscrow")).toBe(
      "0xffbb827a49dea0b544147af68165f76266df9a20",
    );
    expect(HIRE_ESCROW_FIRST_BLOCK[CHAIN]).toBe(132_177_529);
  });

  it("reads nothing on a chain where HireEscrow is not deployed", async () => {
    const NOT_DEPLOYED = 46630;
    expect(HIRE_ESCROW_FIRST_BLOCK[NOT_DEPLOYED]).toBeUndefined();
    const client = {
      getLogs: () => {
        throw new Error("must not read logs");
      },
    };
    const result = await fetchHireMemoryCandidates({
      client: client as never,
      chainId: NOT_DEPLOYED,
      fromBlock: 0n,
      toBlock: 100n,
    });
    expect(result).toEqual([]);
  });
});
