import { describe, expect, it } from "bun:test";
import { ANAMNESIS_EVENT_TYPE, EVIDENCE_LEVEL } from "@heph/anamnesis";
import { stringToHex, zeroHash, type Address, type Hex, type PublicClient } from "viem";
import { fetchBazaarMemoryCandidates } from "../src/services/bazaar-memory";
import { appendMemoryRecords, createInMemoryWriterStore } from "../src/services/memory-writer";

const ACCOUNT = "0x00000000000000000000000000000000000000a1" as Address;
const OWNER = "0x00000000000000000000000000000000000000b1" as Address;
const TEXEL = "0x0F9Ca8534Fe3E2282d3E483861319381219445f0" as Address;
const OTHER = "0x00000000000000000000000000000000000000c1" as Address;
const MACHINE = `0x${"11".repeat(32)}` as Hex;
const FIRST = 129_482_923n;
const key = stringToHex("texel", { size: 32 });

const log = (block: bigint, eventName: string, args: Record<string, unknown>) => ({
  address: ACCOUNT,
  eventName,
  args: { vendorId: key, ...args },
  blockNumber: block,
  logIndex: 0,
  transactionHash: `0x${block.toString(16).padStart(64, "0")}` as Hex,
});
const limits = (block: bigint, perPayment: bigint, daily: bigint) =>
  log(block, "VendorUpdated", { perPayment, daily });
const paid = (block: bigint, recipient: Address, amount: bigint) =>
  log(block, "VendorPaid", { recipient, amount });

function client(
  logs: ReturnType<typeof log>[],
  chain: { machineId?: Hex; operator?: Address } = {},
): PublicClient {
  return {
    async getLogs(query: any) {
      if (query.event?.name === "AccountCreated") return [{ args: { account: ACCOUNT } }];
      const inRange = logs.filter(
        (l) => l.blockNumber >= query.fromBlock && l.blockNumber <= query.toBlock,
      );
      return query.event ? inRange.filter((l) => l.eventName === query.event.name) : inRange;
    },
    async readContract({ functionName }: { functionName: string }) {
      if (functionName === "machineIdOf") return chain.machineId ?? MACHINE;
      if (functionName === "getMachine") return { operator: chain.operator ?? OWNER };
      return OWNER;
    },
    async getBlock({ blockNumber }: { blockNumber: bigint }) {
      return { timestamp: 1_790_000_000n + (blockNumber - FIRST) };
    },
  } as unknown as PublicClient;
}

const read = (fake: PublicClient, fromBlock = FIRST) =>
  fetchBazaarMemoryCandidates({ client: fake, chainId: 4663, fromBlock, toBlock: FIRST + 100n });

describe("Bazaar memory records", () => {
  const history = [
    limits(FIRST + 1n, 20_000n, 50_000n),
    limits(FIRST + 2n, 10_000n, 50_000n),
    paid(FIRST + 3n, TEXEL, 10_000n),
    limits(FIRST + 4n, 0n, 0n),
    limits(FIRST + 5n, 20_000n, 50_000n),
  ];

  it("names enable, update, purchase, disable and enable again", async () => {
    const records = await read(client(history));
    expect(records.map((r) => r.type)).toEqual([
      ANAMNESIS_EVENT_TYPE.VENDOR_ENABLED,
      ANAMNESIS_EVENT_TYPE.VENDOR_UPDATED,
      ANAMNESIS_EVENT_TYPE.VENDOR_PURCHASE,
      ANAMNESIS_EVENT_TYPE.VENDOR_DISABLED,
      ANAMNESIS_EVENT_TYPE.VENDOR_ENABLED,
    ]);
    expect(records[2].payload).toMatchObject({
      vendorId: "texel",
      amountUsdg: "0.01",
      listedAddress: true,
    });
  });

  it("looks before the scanned range to tell an update from an enable", async () => {
    const records = await read(client(history), FIRST + 2n);
    expect(records[0].type).toBe(ANAMNESIS_EVENT_TYPE.VENDOR_UPDATED);
  });

  it("marks a payment to an address we do not list for that vendor", async () => {
    const records = await read(client([paid(FIRST + 1n, OTHER, 1n)]));
    expect(records[0].payload.listedAddress).toBe(false);
  });

  it("records nothing for an unregistered account or another operator's registration", async () => {
    expect(await read(client(history, { machineId: zeroHash }))).toEqual([]);
    expect(await read(client(history, { operator: OTHER }))).toEqual([]);
  });

  it("is appended as enforced and only once", async () => {
    const store = createInMemoryWriterStore();
    const records = await read(client(history));
    const first = await appendMemoryRecords(store, records);
    expect(first.inserted.every((r) => r.evidence === EVIDENCE_LEVEL.ENFORCED)).toBe(true);
    const again = await appendMemoryRecords(store, records);
    expect(again.inserted).toHaveLength(0);
  });
});
