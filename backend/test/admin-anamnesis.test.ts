import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Hex } from "viem";
import { ANAMNESIS_EVENT_TYPE, computeOffchainSourceRef } from "@heph/anamnesis";
import { createAdminAnamnesisRoute } from "../src/routes/admin-anamnesis";
import { appendMemoryRecords, createInMemoryWriterStore } from "../src/services/memory-writer";

const MACHINE = "0x4ecb144aa17c8ee641134d153e81d83f76c563a45617c020b3efcb13d9595f6f" as Hex;
const before = { ADMIN_API_KEY: process.env.ADMIN_API_KEY };

describe("admin anamnesis shred route", () => {
  beforeAll(() => {
    process.env.ADMIN_API_KEY = "test-admin";
  });
  afterAll(() => {
    process.env.ADMIN_API_KEY = before.ADMIN_API_KEY ?? "";
  });

  function setup() {
    const store = createInMemoryWriterStore();
    const route = createAdminAnamnesisRoute(() => store);
    const post = (body: unknown, admin: string | null = "test-admin") =>
      route.request("/shred", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(admin ? { "x-admin-key": admin } : {}),
        },
        body: JSON.stringify(body),
      });
    return { store, post };
  }

  async function seed(store: ReturnType<typeof createInMemoryWriterStore>) {
    await appendMemoryRecords(store, [
      {
        machineId: MACHINE,
        timestamp: 1_796_922_803,
        type: ANAMNESIS_EVENT_TYPE.VENDOR_RECEIPT,
        sourceRef: computeOffchainSourceRef("tensorgrid:job_PwLLEGSndBOm"),
        payload: {
          vendor: "tensorgrid",
          jobId: "job_PwLLEGSndBOm",
          result: { answer: "coin: tails" },
        },
        summary: "TensorGrid job receipt recomputed and its anchor checked onchain",
        txHash: null,
        logIndex: null,
        blockNumber: null,
      },
    ]);
  }

  it("refuses without the admin key", async () => {
    const { store, post } = setup();
    await seed(store);
    const res = await post({ machineId: MACHINE, seq: 1 }, null);
    expect(res.status).toBe(401);
  });

  it("refuses a malformed machineId or seq", async () => {
    const { post } = setup();
    expect((await post({ machineId: "0xnope", seq: 1 })).status).toBe(400);
    expect((await post({ machineId: MACHINE, seq: 0 })).status).toBe(400);
    expect((await post({ machineId: MACHINE })).status).toBe(400);
  });

  it("shreds the targeted record's payload and appends a CORRECTION, leaving the hash chain intact", async () => {
    const { store, post } = setup();
    await seed(store);
    const res = await post({
      machineId: MACHINE,
      seq: 1,
      reason: "carried the job's own output, which the record must not hold",
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.type).toBe(ANAMNESIS_EVENT_TYPE.CORRECTION);
    expect(body.data.seq).toBe(2);

    const salt = store.salts.get(`${MACHINE}:1`);
    expect(salt?.shredded).toBe(true);
    expect(salt?.canonicalPayload).toBeNull();

    const records = await store.getMachineRecords(MACHINE);
    expect(records[0].payloadHash).toBeTruthy();
    expect(records).toHaveLength(2);
  });

  it("refuses to shred a record that does not exist", async () => {
    const { post } = setup();
    const res = await post({ machineId: MACHINE, seq: 999 });
    expect(res.status).toBe(400);
  });
});
