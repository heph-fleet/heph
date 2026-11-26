import { describe, expect, it } from "bun:test";
import { concat, toHex, type Hex } from "viem";
import {
  ANAMNESIS_EVENT_TYPE,
  ZERO_BYTES32,
  computeOffchainSourceRef,
  computeOnchainSourceRef,
} from "@heph/anamnesis";
import {
  appendMemoryRecords,
  createInMemoryWriterStore,
  extractLayerZeroGuidFromEncodedPayload,
  shredMemoryRecord,
  verifyStoredMachineChain,
} from "../src/services/memory-writer";
import { runMemoryWriterCycle } from "../src/memory-writer/index";

const REF_001 = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e" as Hex;
const REF_002 = "0x4af66fd69d3953f6e8c829f0c2d4e3f01dc5ad8c4c359297aa2dc6f2be9e6d4e" as Hex;

describe("Anamnesis Memory Writer & Chaining Engine (Stage 5)", () => {
  it("extracts exact 32-byte LayerZero V2 guid from PacketV1 encodedPayload", () => {
    const header = new Uint8Array(81).fill(0x11);
    const expectedGuid = `0x${"ab".repeat(32)}` as Hex;
    const msg = new Uint8Array(16).fill(0x22);
    const packet = concat([toHex(header), expectedGuid, toHex(msg)]);

    expect(extractLayerZeroGuidFromEncodedPayload(packet)).toBe(expectedGuid);
    expect(extractLayerZeroGuidFromEncodedPayload("0x1234")).toBeNull();
  });

  it("chains sequential records per machine, links SENTINEL_TRIGGER -> FROZEN via relatedSeq, and flags urgent triggers", async () => {
    const store = createInMemoryWriterStore();
    const freezeTx = `0x${"aa".repeat(32)}` as Hex;

    const res1 = await appendMemoryRecords(store, [
      {
        machineId: REF_001,
        timestamp: 1_763_527_430,
        type: ANAMNESIS_EVENT_TYPE.REGISTERED,
        sourceRef: computeOnchainSourceRef(4663, `0x${"01".repeat(32)}` as Hex, 0),
        payload: { operator: "0x911b", tier: "Bronze" },
        summary: "Registered REF-001",
        txHash: `0x${"01".repeat(32)}` as Hex,
        logIndex: 0,
        blockNumber: 107813900,
      },
      {
        machineId: REF_001,
        timestamp: 1_763_527_500,
        type: ANAMNESIS_EVENT_TYPE.PAYMENT_SETTLED,
        sourceRef: computeOnchainSourceRef(4663, `0x${"02".repeat(32)}` as Hex, 2),
        payload: { amountUsdg: "0.80", recipient: "0x8e35" },
        summary: "Paid $0.80 USDG",
        txHash: `0x${"02".repeat(32)}` as Hex,
        logIndex: 2,
        blockNumber: 107813950,
      },
      {
        machineId: REF_002,
        timestamp: 1_763_527_440,
        type: ANAMNESIS_EVENT_TYPE.REGISTERED,
        sourceRef: computeOnchainSourceRef(4663, `0x${"03".repeat(32)}` as Hex, 0),
        payload: { operator: "0x911b", tier: "Bronze" },
        summary: "Registered REF-002",
        txHash: `0x${"03".repeat(32)}` as Hex,
        logIndex: 0,
        blockNumber: 107813910,
      },
    ]);

    expect(res1.inserted).toHaveLength(3);
    expect(res1.urgentTriggered).toBe(false);

    // Non-urgent payment settles cleanly without urgent trigger; Sentinel freeze IS urgent
    const res2 = await appendMemoryRecords(store, [
      {
        machineId: REF_001,
        timestamp: 1_763_528_000,
        type: ANAMNESIS_EVENT_TYPE.FROZEN,
        sourceRef: computeOnchainSourceRef(4663, freezeTx, 4),
        payload: { frozenBy: "0xcce3", isSentinel: true, reasonCode: "RATE_SPIKE" },
        summary: "Frozen by Sentinel",
        txHash: freezeTx,
        logIndex: 4,
        blockNumber: 107814100,
      },
      {
        machineId: REF_001,
        timestamp: 1_763_528_000,
        type: ANAMNESIS_EVENT_TYPE.SENTINEL_TRIGGER,
        sourceRef: computeOffchainSourceRef("snt_freeze_ref001"),
        payload: { rule: "RATE_SPIKE", mode: "freeze" },
        summary: "Sentinel triggered RATE_SPIKE",
        txHash: freezeTx,
        logIndex: null,
        blockNumber: null,
      },
    ]);

    expect(res2.urgentTriggered).toBe(true);
    const ref001Recs = await store.getMachineRecords(REF_001);
    expect(ref001Recs.map((r) => [r.seq, r.typeName])).toEqual([
      [1, "REGISTERED"],
      [2, "PAYMENT_SETTLED"],
      [3, "SENTINEL_TRIGGER"],
      [4, "FROZEN"],
    ]);
    expect(ref001Recs[0].prevHash).toBe(ZERO_BYTES32);
    expect(ref001Recs[3].prevHash).toBe(ref001Recs[2].recordHash);

    // FROZEN payload must link back to SENTINEL_TRIGGER seq=3 via relatedSeq
    const frozenSaltRow = store.salts.get(`${REF_001}:4`);
    expect(JSON.parse(frozenSaltRow!.canonicalPayload!).relatedSeq).toBe(3);

    const chainCheck = await verifyStoredMachineChain(store, REF_001);
    expect(chainCheck).toEqual({ intact: true, totalRecords: 4, gapAtSeq: null, reason: null });
  });

  it("Scenario A14: recovers queued outbox backlog after writer downtime with zero gaps and zero duplicates", async () => {
    const store = createInMemoryWriterStore();
    let urgentCallbackCount = 0;

    // Seed initial seq 1
    await appendMemoryRecords(store, [
      {
        machineId: REF_001,
        timestamp: 1000,
        type: ANAMNESIS_EVENT_TYPE.REGISTERED,
        sourceRef: computeOffchainSourceRef("init_1"),
        payload: { tier: "Bronze" },
        summary: "Init",
        txHash: null,
        logIndex: null,
        blockNumber: null,
      },
    ]);

    // Simulate Memory Writer stopped while Facilitator & Sentinel enqueue backlog events into outbox
    const reqRef1 = computeOffchainSourceRef("req_down_1");
    const reqRef2 = computeOffchainSourceRef("req_down_2");
    store.outbox.push(
      {
        id: "PAYMENT_REJECTED:1",
        machineId: REF_001,
        eventType: ANAMNESIS_EVENT_TYPE.PAYMENT_REJECTED,
        sourceRef: reqRef1,
        eventTimestamp: 1010,
        payload: { reason: "PerSwapCapExceeded", requestId: "req_down_1" },
        summary: "Rejected cap",
        txHash: null,
        processedAt: null,
      },
      {
        id: "POLICY_UPDATED:2",
        machineId: REF_001,
        eventType: ANAMNESIS_EVENT_TYPE.POLICY_UPDATED,
        sourceRef: reqRef2,
        eventTimestamp: 1020,
        payload: { dailyCapUsdg: "75.00" },
        summary: "Policy updated",
        txHash: null,
        processedAt: null,
      },
    );

    // Restart Memory Writer cycle
    const cycle1 = await runMemoryWriterCycle({
      store,
      chainId: 4663,
      onUrgentTrigger: () => {
        urgentCallbackCount += 1;
      },
    });
    expect(cycle1.insertedCount).toBe(2);
    expect(cycle1.urgentTriggered).toBe(true);
    expect(urgentCallbackCount).toBe(1);

    // Replay exact same sourceRef (e.g. duplicate recovery delivery) -> zero duplicates created
    const dupRes = await appendMemoryRecords(store, [
      {
        machineId: REF_001,
        timestamp: 1010,
        type: ANAMNESIS_EVENT_TYPE.PAYMENT_REJECTED,
        sourceRef: reqRef1,
        payload: { reason: "PerSwapCapExceeded", requestId: "req_down_1" },
        summary: "Rejected cap",
        txHash: null,
        logIndex: null,
        blockNumber: null,
      },
    ]);
    expect(dupRes.inserted).toHaveLength(0);
    expect(dupRes.skippedDuplicates).toBe(1);

    const check = await verifyStoredMachineChain(store, REF_001);
    expect(check.intact).toBe(true);
    expect(check.totalRecords).toBe(3);
  });

  it("Scenario A15: crypto-shredding erases salt & payload while keeping memory_records intact and appending CORRECTION", async () => {
    const store = createInMemoryWriterStore();

    await appendMemoryRecords(store, [
      {
        machineId: REF_002,
        timestamp: 2000,
        type: ANAMNESIS_EVENT_TYPE.REGISTERED,
        sourceRef: computeOffchainSourceRef("test_reg_1"),
        payload: { operator: "0xtest" },
        summary: "Registered test",
        txHash: null,
        logIndex: null,
        blockNumber: null,
      },
      {
        machineId: REF_002,
        timestamp: 2010,
        type: ANAMNESIS_EVENT_TYPE.PAYMENT_SETTLED,
        sourceRef: computeOffchainSourceRef("test_pay_2"),
        payload: { amountUsdg: "1.50", recipient: "0xmerchant" },
        summary: "Paid test",
        txHash: null,
        logIndex: null,
        blockNumber: null,
      },
    ]);

    const beforeRecords = await store.getMachineRecords(REF_002);
    const originalPayloadHash = beforeRecords[1].payloadHash;

    const correction = await shredMemoryRecord(store, REF_002, 2);
    expect(correction.seq).toBe(3);
    expect(correction.type).toBe(ANAMNESIS_EVENT_TYPE.CORRECTION);
    expect(correction.prevHash).toBe(beforeRecords[1].recordHash);

    // Salt & plaintext payload erased, yet stored payloadHash and recordHash stay intact
    const shreddedSalt = store.salts.get(`${REF_002}:2`);
    expect(shreddedSalt?.shredded).toBe(true);
    expect(shreddedSalt?.salt).toBeNull();
    expect(shreddedSalt?.canonicalPayload).toBeNull();

    const afterRecords = await store.getMachineRecords(REF_002);
    expect(afterRecords[1].payloadHash).toBe(originalPayloadHash);

    const check = await verifyStoredMachineChain(store, REF_002);
    expect(check.intact).toBe(true);
    expect(check.totalRecords).toBe(3);
  });
});
