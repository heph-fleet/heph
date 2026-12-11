import { describe, expect, it } from "bun:test";
import type { Hex } from "viem";
import { createHistorRoute } from "../src/routes/histor";
import {
  HISTOR_MAX_RECORDS,
  HistorRecordTooLargeError,
  loadMachineRecord,
  referencedSeqs,
  selectProofs,
  summarizeMachineRecord,
} from "../src/services/histor-record";
import type { MemoryProofBundle, MemoryReadStore } from "../src/services/memory-store";
import { createRateLimiter } from "../src/services/rate-limit";

const MACHINE = `0x${"3d".repeat(32)}` as Hex;
const NOW = 1_795_800_000;

function bundle(
  seq: number,
  type: number,
  options: {
    evidence?: "enforced" | "attested";
    epoch?: number | null;
    payload?: Record<string, unknown> | null;
    shredded?: boolean;
    logIndex?: number | null;
    txHash?: string | null;
  } = {},
): MemoryProofBundle {
  const epoch = options.epoch === undefined ? 1 : options.epoch;
  return {
    record: {
      version: 1,
      machineId: MACHINE,
      seq,
      type,
      typeName: `TYPE_${type}`,
      timestamp: NOW + seq,
      summary: "",
      evidence: options.evidence ?? "enforced",
      finality: "Recorded",
      epoch,
      txHash: (options.txHash ?? null) as Hex | null,
      anchorTxHash: null,
      recordHash: `0x${"00".repeat(32)}`,
      prevHash: `0x${"00".repeat(32)}`,
      shredded: options.shredded ?? false,
      sourceRef: `0x${"00".repeat(32)}`,
      payloadHash: `0x${"00".repeat(32)}`,
      canonicalPayload: options.payload ?? null,
      rawCanonicalJson: null,
      salt: null,
      logIndex:
        options.logIndex === undefined ? (type === 5 || type === 6 ? 0 : null) : options.logIndex,
      blockNumber: null,
    },
    prevChain: { prevSeq: null, prevHash: `0x${"00".repeat(32)}` },
    recordProof: [],
    machineLeaf: null,
    epochProof: [],
    epoch:
      epoch === null
        ? null
        : {
            epoch,
            root: `0x${epoch.toString(16).padStart(64, "0")}`,
            prevRoot: `0x${"00".repeat(32)}`,
            machineCount: 1,
            recordCount: 1,
            urgent: false,
            txHash: `0x${"ee".repeat(32)}`,
            anchoredAt: NOW,
            finality: "Anchored",
          },
    contract: { chainId: 4663, address: `0x${"3b".repeat(20)}` },
  };
}

const HISTORY = [
  bundle(1, 1),
  bundle(2, 3),
  bundle(3, 4),
  bundle(4, 5),
  bundle(5, 6, { epoch: 2 }),
  bundle(6, 3, { epoch: 2 }),
  bundle(7, 11, {
    evidence: "attested",
    epoch: 2,
    payload: { timestamp: NOW, report: { firmwareVersion: "1.0.0" } },
  }),
  bundle(8, 12, {
    evidence: "attested",
    epoch: null,
    payload: { timestamp: NOW, report: { status: "ok", uptimeSeconds: 5 } },
  }),
  bundle(9, 14, { epoch: null }),
];

const summarize = (bundles: MemoryProofBundle[]) =>
  summarizeMachineRecord({
    machineId: MACHINE,
    alias: "heph-ref-001",
    label: "Reference",
    integrity: { intact: true, gapAtSeq: null, reason: null },
    bundles,
    now: NOW,
  });

function fakeStore(bundles: MemoryProofBundle[], known = true) {
  const calls = { pages: 0, withSecrets: 0 };
  const store = {
    resolveMachineIdentifier: async () =>
      known
        ? { machineId: MACHINE, alias: "heph-ref-001", label: "Reference", operator: null }
        : null,
    listMachineProofBundles: async (params: {
      afterSeq?: number | null;
      limit: number;
      includeSecretSalt?: boolean;
    }) => {
      calls.pages++;
      if (params.includeSecretSalt) calls.withSecrets++;
      const rest = bundles.filter((b) => b.record.seq > (params.afterSeq ?? 0));
      const items = rest.slice(0, params.limit);
      return {
        items,
        nextCursor: rest.length > items.length ? items.at(-1)!.record.seq : null,
      };
    },
    listMachineRecords: async () => ({
      summary: { intact: true, gapAtSeq: null, chainReason: null },
      items: [],
      nextCursor: null,
    }),
  } as unknown as MemoryReadStore;
  return { store, calls };
}

describe("Histor machine record", () => {
  it("backs every figure with record sequence numbers", () => {
    const record = summarize(HISTORY);

    expect(record.enforced.paymentsSettled).toEqual({
      count: 2,
      anchoredCount: 2,
      seqs: [2, 6],
      latestSeq: 6,
    });
    expect(record.enforced.paymentsRejected.seqs).toEqual([3]);
    expect(record.enforced.witnessRejections).toMatchObject({ count: 1, anchoredCount: 0 });
    expect(record.enforced.sentinelTriggers).toEqual({
      count: 0,
      anchoredCount: 0,
      seqs: [],
      latestSeq: null,
    });
    expect(record.records).toEqual({
      count: 9,
      anchoredCount: 7,
      pendingAnchorCount: 2,
      firstSeq: 1,
      lastSeq: 9,
    });
    expect(record.latestAnchor?.epoch).toBe(2);
    expect(referencedSeqs(record)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("counts chain events once and lists the records it leaves out", () => {
    const tx = `0x${"ab".repeat(32)}`;
    const record = summarize([
      bundle(1, 5, { txHash: tx, payload: { isSentinel: true } }),
      bundle(2, 5, { txHash: tx, logIndex: null }),
      bundle(3, 6, { logIndex: null }),
      bundle(4, 5, { payload: { isSentinel: false } }),
    ]);
    expect(record.enforced.freezes.seqs).toEqual([1, 4]);
    expect(record.enforced.unfreezes.count).toBe(0);
    expect(record.enforced.sentinelTriggers.seqs).toEqual([1]);
    expect(record.enforced.uncounted.seqs).toEqual([2, 3]);
    // The unfreeze without a chain log must not clear the freeze.
    expect(record.enforced.freezeState).toEqual({ state: "frozen", seq: 4 });
    expect(referencedSeqs(record)).toContain(4);
  });

  it("does not count a Sentinel trigger twice when it also has its own record", () => {
    const tx = `0x${"cd".repeat(32)}`;
    const record = summarize([
      bundle(1, 7, { txHash: tx }),
      bundle(2, 5, { txHash: tx, payload: { isSentinel: true } }),
    ]);
    expect(record.enforced.sentinelTriggers.seqs).toEqual([1]);
  });

  it("derives the freeze state from the newest freeze or unfreeze record", () => {
    expect(summarize(HISTORY).enforced.freezeState).toEqual({ state: "not_frozen", seq: 5 });
    expect(summarize([...HISTORY, bundle(10, 5)]).enforced.freezeState).toEqual({
      state: "frozen",
      seq: 10,
    });
    expect(summarize([bundle(1, 1)]).enforced.freezeState.state).toBe("no_freeze_records");
  });

  it("reports the latest testimony as attested and marks pending anchors", () => {
    const { latestFirmware, latestHealth } = summarize(HISTORY).attested;
    expect(latestFirmware).toMatchObject({
      seq: 7,
      anchored: true,
      report: { firmwareVersion: "1.0.0" },
    });
    expect(latestHealth).toMatchObject({ seq: 8, anchored: false });
  });

  it("reports the newest witness key registration from enforced records only", () => {
    expect(summarize(HISTORY).witnessKey).toBeNull();
    const registered = bundle(10, 13, {
      payload: { witnessAddress: "0xabc", registeredTx: "0xdef" },
    });
    const forged = bundle(11, 13, { evidence: "attested", payload: { witnessAddress: "0xbad" } });
    const record = summarize([...HISTORY, registered, forged]);
    expect(record.witnessKey).toMatchObject({ seq: 10, address: "0xabc", anchored: true });
    expect(referencedSeqs(record)).toContain(10);
  });

  it("never lets testimony count as an enforced fact", () => {
    const forged = bundle(10, 3, { evidence: "attested" });
    const record = summarize([...HISTORY, forged]);
    expect(record.enforced.paymentsSettled.seqs).toEqual([2, 6]);
  });

  it("does not show an enforced-labelled record as machine testimony", () => {
    const record = summarize([bundle(1, 12, { payload: { report: { status: "ok" } } })]);
    expect(record.attested.latestHealth).toBeNull();
  });

  it("shows an erased report as erased, without content", () => {
    const record = summarize([bundle(1, 12, { evidence: "attested", shredded: true })]);
    expect(record.attested.latestHealth).toMatchObject({ erased: true, report: null });
  });

  it("contains no score, rating or recommendation field", () => {
    const keys: string[] = [];
    JSON.stringify(summarize(HISTORY), (key, value) => {
      keys.push(key);
      return value;
    });
    expect(keys.filter((k) => /score|rating|trust|recommend|verdict/i.test(k))).toEqual([]);
  });

  it("embeds the newest proofs and lists the rest", () => {
    const { proofs, proofsOmitted } = selectProofs(HISTORY, [2, 3, 6, 9], 2);
    expect(Object.keys(proofs)).toEqual(["6", "9"]);
    expect(proofsOmitted).toEqual([2, 3]);
  });

  it("reads every page, never requests private payloads, and refuses oversized histories", async () => {
    const many = Array.from({ length: 450 }, (_, i) => bundle(i + 1, 3));
    const { store, calls } = fakeStore(many);
    const { record } = await loadMachineRecord({
      store,
      machineId: MACHINE,
      alias: null,
      label: null,
      now: NOW,
    });
    expect(record.enforced.paymentsSettled.count).toBe(450);
    expect(calls).toEqual({ pages: 3, withSecrets: 0 });

    const huge = Array.from({ length: HISTOR_MAX_RECORDS + 1 }, (_, i) => bundle(i + 1, 3));
    await expect(
      loadMachineRecord({
        store: fakeStore(huge).store,
        machineId: MACHINE,
        alias: null,
        label: null,
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(HistorRecordTooLargeError);
  });
});

describe("GET /v1/histor/:machineId", () => {
  const route = (bundles: MemoryProofBundle[], known = true) => {
    const fake = fakeStore(bundles, known);
    return { app: createHistorRoute({ readStore: fake.store, now: () => NOW }), calls: fake.calls };
  };

  it("serves the full record and the short check-before-hire form", async () => {
    const { app } = route(HISTORY);

    const full = await app.request("/heph-ref-001/record");
    expect(full.status).toBe(200);
    const fullBody = (await full.json()).data;
    expect(Object.keys(fullBody.proofs)).toHaveLength(8);
    expect(fullBody.links.proof).toContain(`/v1/memory/${MACHINE}/{seq}/proof`);

    const short = (await (await app.request("/heph-ref-001/check-before-hire")).json()).data;
    expect(short.enforced.paymentsSettled.seqs).toEqual([2, 6]);
    expect(Object.keys(short.proofs).map(Number)).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(short.latestAnchor.root).toBeDefined();
  });

  it("does not present a machine without records as clean", async () => {
    const res = await route([]).app.request(`/${MACHINE}/check-before-hire`);
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("NO_RECORD");
  });

  it("returns 404 for an unknown identifier", async () => {
    const res = await route([], false).app.request("/nobody/record");
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("UNKNOWN_MACHINE");
  });

  it("reuses a recent summary, rate limits, and reports storage failures", async () => {
    const { app, calls } = route(HISTORY);
    await app.request("/heph-ref-001/record");
    await app.request("/heph-ref-001/check-before-hire");
    expect(calls.pages).toBe(1);

    const limited = createHistorRoute({
      readStore: fakeStore(HISTORY).store,
      readLimiter: createRateLimiter({ limit: 1, windowMs: 60_000 }),
    });
    await limited.request("/heph-ref-001/record");
    expect((await limited.request("/heph-ref-001/record")).status).toBe(429);

    const broken = createHistorRoute({
      readStore: {
        resolveMachineIdentifier: async () => {
          throw new Error("db down");
        },
      } as unknown as MemoryReadStore,
    });
    expect((await broken.request("/heph-ref-001/record")).status).toBe(503);
  });
});
