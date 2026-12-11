import { describe, expect, it } from "bun:test";
import {
  buildWitnessTypedData,
  computeWitnessPayloadHash,
  verifyMemoryChain,
  type HistorReport,
  type HistorWitnessKind,
  type VerifiableRecordProofBundle,
} from "@heph/anamnesis";
import { findContractAddress } from "@heph/shared/contracts";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createHistorRoute } from "../src/routes/histor";
import {
  submitWitnessStatement,
  type HistorOutboxEvent,
  type HistorWitnessStore,
} from "../src/services/histor-witness";
import { appendMemoryRecords, createInMemoryWriterStore } from "../src/services/memory-writer";
import { createRateLimiter } from "../src/services/rate-limit";

const MACHINE = `0x${"3d".repeat(32)}` as Hex;
const CHAIN_ID = Number(process.env.CHAIN_ID ?? 46630);
const REGISTRY = findContractAddress(CHAIN_ID, "MachineRegistry") as Address;
const NOW = 1_795_800_000;

const witness = privateKeyToAccount(generatePrivateKey());
const stranger = privateKeyToAccount(generatePrivateKey());

function createMemoryStore(key: Address | null = witness.address) {
  let lastSeq = 0;
  const accepted: HistorOutboxEvent[] = [];
  const rejected = new Map<string, HistorOutboxEvent>();
  const store: HistorWitnessStore = {
    async getActiveWitnessKey(machineId) {
      return machineId === MACHINE ? key : null;
    },
    async acceptStatement(witnessSeq, event) {
      if (witnessSeq !== lastSeq + 1) return { accepted: false, expectedSeq: lastSeq + 1 };
      lastSeq = witnessSeq;
      accepted.push(event);
      return { accepted: true };
    },
    async recordRejection(event) {
      if (!rejected.has(event.sourceRef)) rejected.set(event.sourceRef, event);
    },
  };
  return { store, accepted, rejected };
}

async function statement(
  options: {
    seq?: number;
    timestamp?: number;
    kind?: HistorWitnessKind;
    report?: HistorReport;
    signer?: typeof witness;
    chainId?: number;
    machineId?: Hex;
  } = {},
) {
  const kind = options.kind ?? "HEALTH_REPORT";
  const report: HistorReport =
    options.report ??
    (kind === "FIRMWARE_REPORTED"
      ? { firmwareVersion: "1.4.2" }
      : { status: "ok", uptimeSeconds: 3600 });
  const base = {
    machineId: options.machineId ?? MACHINE,
    witnessSeq: options.seq ?? 1,
    timestamp: options.timestamp ?? NOW,
    kind,
    payloadHash: computeWitnessPayloadHash(report),
  };
  const signature = await (options.signer ?? witness).signTypedData(
    buildWitnessTypedData({
      chainId: options.chainId ?? CHAIN_ID,
      machineRegistry: REGISTRY,
      statement: base,
    }),
  );
  return { ...base, payload: report, signature };
}

function submit(store: HistorWitnessStore, body: unknown, now = NOW) {
  return submitWitnessStatement({
    store,
    body,
    chainId: CHAIN_ID,
    machineRegistry: REGISTRY,
    now,
  });
}

describe("Histor witness: accepted statements", () => {
  it("accepts sequential firmware and health reports signed by the registered key", async () => {
    const { store, accepted, rejected } = createMemoryStore();

    const first = await submit(store, await statement({ seq: 1, kind: "FIRMWARE_REPORTED" }));
    const second = await submit(store, await statement({ seq: 2 }));

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(accepted.map((e) => e.eventType)).toEqual([11, 12]);
    expect(accepted[0].payload.report).toEqual({ firmwareVersion: "1.4.2" });
    expect(accepted[0].sourceRef).not.toBe(accepted[1].sourceRef);
    expect(rejected.size).toBe(0);
  });

  it("accepts a timestamp at the edge of the 120 second tolerance", async () => {
    const { store } = createMemoryStore();
    expect((await submit(store, await statement({ seq: 1, timestamp: NOW - 120 }))).ok).toBe(true);
    expect((await submit(store, await statement({ seq: 2, timestamp: NOW + 120 }))).ok).toBe(true);
  });

  it("produces attested records that verify as a chain", async () => {
    const { store, accepted } = createMemoryStore();
    await submit(store, await statement({ seq: 1, kind: "FIRMWARE_REPORTED" }));
    await submit(store, await statement({ seq: 2 }));

    const writer = createInMemoryWriterStore();
    await appendMemoryRecords(
      writer,
      accepted.map((e) => ({
        machineId: e.machineId,
        timestamp: e.eventTimestamp,
        type: e.eventType,
        sourceRef: e.sourceRef,
        payload: e.payload,
        summary: e.summary,
        txHash: e.txHash,
        logIndex: null,
        blockNumber: null,
      })),
    );
    expect(writer.records.map((r) => r.evidence)).toEqual([2, 2]);

    const bundles = writer.records.map((record) => {
      const secret = writer.salts.get(record.id);
      return {
        record: {
          ...record,
          canonicalPayload: JSON.parse(secret?.canonicalPayload ?? "null"),
          salt: secret?.salt ?? null,
          shredded: false,
          epoch: null,
        },
        recordProof: [],
        machineLeaf: null,
        epochProof: [],
        epoch: null,
      } as unknown as VerifiableRecordProofBundle;
    });
    const report = await verifyMemoryChain(bundles, {
      rootProvider: { getEpochRoot: async () => null },
      allowUnanchored: true,
    });
    expect(report.status).toBe("VALID");
  });
});

describe("Histor witness: rejections", () => {
  it("rejects the wrong key and records WITNESS_REJECTED", async () => {
    const { store, accepted, rejected } = createMemoryStore();
    const result = await submit(store, await statement({ signer: stranger }));

    expect(result).toMatchObject({ ok: false, status: 401, code: "BAD_SIGNATURE" });
    expect(accepted).toHaveLength(0);
    const [event] = [...rejected.values()];
    expect(event.eventType).toBe(14);
    expect(event.payload).toEqual({
      reason: "BAD_SIGNATURE",
      claimedWitnessSeq: 1,
      kind: "HEALTH_REPORT",
    });
  });

  it("rejects a signature made for another chain or another machine", async () => {
    const { store } = createMemoryStore();
    const otherChain = await submit(store, await statement({ chainId: CHAIN_ID + 1 }));
    expect(otherChain).toMatchObject({ code: "BAD_SIGNATURE" });

    const signedForOther = await statement({ machineId: `0x${"4a".repeat(32)}` });
    const replayed = await submit(store, { ...signedForOther, machineId: MACHINE });
    expect(replayed).toMatchObject({ code: "BAD_SIGNATURE" });
  });

  it("rejects a skipped sequence and a replayed statement", async () => {
    const { store, accepted } = createMemoryStore();
    const skipped = await submit(store, await statement({ seq: 5 }));
    expect(skipped).toMatchObject({ status: 409, code: "SEQ_OUT_OF_ORDER", expectedSeq: 1 });

    const first = await statement({ seq: 1 });
    expect((await submit(store, first)).ok).toBe(true);
    const replay = await submit(store, first);
    expect(replay).toMatchObject({ code: "SEQ_OUT_OF_ORDER", expectedSeq: 2 });
    expect(accepted).toHaveLength(1);
  });

  it("rejects timestamps outside the tolerance", async () => {
    const { store, accepted } = createMemoryStore();
    for (const timestamp of [NOW - 121, NOW + 121]) {
      const result = await submit(store, await statement({ timestamp }));
      expect(result).toMatchObject({ status: 400, code: "TIMESTAMP_OUT_OF_RANGE" });
    }
    expect(accepted).toHaveLength(0);
  });

  it("rejects a report that does not match the signed payloadHash", async () => {
    const { store } = createMemoryStore();
    const body = await statement();
    const result = await submit(store, {
      ...body,
      payload: { status: "fault", uptimeSeconds: 3600 },
    });
    expect(result).toMatchObject({ code: "PAYLOAD_HASH_MISMATCH" });
  });

  it("writes at most one rejection record per machine, reason and hour", async () => {
    const { store, rejected } = createMemoryStore();
    const hourStart = Math.floor(NOW / 3600) * 3600;
    for (let i = 0; i < 20; i++) {
      await submit(
        store,
        await statement({ signer: stranger, seq: i + 1, timestamp: hourStart }),
        hourStart + i,
      );
    }
    expect(rejected.size).toBe(1);

    await submit(
      store,
      await statement({ signer: stranger, timestamp: hourStart + 3600 }),
      hourStart + 3600,
    );
    expect(rejected.size).toBe(2);
  });

  it("records nothing for a machine without a witness key", async () => {
    const { store, rejected } = createMemoryStore(null);
    const result = await submit(store, await statement());
    expect(result).toMatchObject({ status: 404, code: "NO_WITNESS_KEY" });
    expect(rejected.size).toBe(0);
  });

  it("refuses free text, extra fields and unknown kinds without recording them", async () => {
    const { store, rejected } = createMemoryStore();
    const valid = await statement();
    const bodies: unknown[] = [
      null,
      "text",
      { ...valid, extra: true },
      { ...valid, kind: "LOCATION_REPORT" },
      { ...valid, witnessSeq: 0 },
      { ...valid, witnessSeq: 2 ** 31 },
      { ...valid, payload: { status: "ok", uptimeSeconds: 1, note: "free text" } },
      { ...valid, payload: { status: "great", uptimeSeconds: 1 } },
      { ...valid, kind: "FIRMWARE_REPORTED", payload: { firmwareVersion: "<script>" } },
      { ...valid, signature: "0x1234" },
    ];
    for (const body of bodies) {
      expect(await submit(store, body)).toMatchObject({ code: "INVALID_REQUEST" });
    }
    expect(rejected.size).toBe(0);
  });
});

describe("Histor witness: HTTP route", () => {
  const post = (route: ReturnType<typeof createHistorRoute>, body: string) =>
    route.request("/witness", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });

  it("returns 202 for an accepted statement and 409 with expectedSeq for a gap", async () => {
    const route = createHistorRoute({ store: createMemoryStore().store, now: () => NOW });

    const ok = await post(route, JSON.stringify(await statement()));
    expect(ok.status).toBe(202);
    expect((await ok.json()).data.evidence).toBe("attested");

    const gap = await post(route, JSON.stringify(await statement({ seq: 9 })));
    expect(gap.status).toBe(409);
    expect((await gap.json()).error.expectedSeq).toBe(2);
  });

  it("rejects invalid JSON and oversized bodies", async () => {
    const route = createHistorRoute({ store: createMemoryStore().store });
    expect((await post(route, "{not json")).status).toBe(400);
    expect((await post(route, JSON.stringify({ big: "x".repeat(5000) }))).status).toBe(413);
  });

  it("never reports success when the statement cannot be stored", async () => {
    const failing: HistorWitnessStore = {
      ...createMemoryStore().store,
      acceptStatement: async () => {
        throw new Error("database down");
      },
    };
    const route = createHistorRoute({ store: failing, now: () => NOW });
    const res = await post(route, JSON.stringify(await statement()));
    expect(res.status).toBe(503);
  });

  it("rate limits repeated submissions", async () => {
    const route = createHistorRoute({
      store: createMemoryStore().store,
      limiter: createRateLimiter({ limit: 2, windowMs: 60_000 }),
    });
    await post(route, "{}");
    await post(route, "{}");
    expect((await post(route, "{}")).status).toBe(429);
  });
});
