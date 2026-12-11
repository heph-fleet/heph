import { describe, expect, it } from "bun:test";
import { ANAMNESIS_EVENT_TYPE } from "@heph/anamnesis";
import type { Hex } from "viem";
import { createHireRoute, HIRE_LABEL } from "../src/routes/hire";
import {
  buildJobs,
  hireStats,
  type HireRecordRow,
  type HireRecordStore,
} from "../src/services/hire-jobs";
import { buildOffers, HIRE_PROOF_NOTICE, type OfferLogs } from "../src/services/hire-offers";

const BUYER = `0x${"b1".repeat(32)}`;
const PROVIDER = `0x${"c2".repeat(32)}`;
const JOB1 = `0x${"d3".repeat(32)}`;
const JOB2 = `0x${"d4".repeat(32)}`;
const PROVIDER2 = `0x${"c3".repeat(32)}`;
const jobTypeHex = (text: string) =>
  `0x${Buffer.from(text).toString("hex").padEnd(64, "0")}` as Hex;
const T = ANAMNESIS_EVENT_TYPE;

function row(
  machine: "buyer" | "provider",
  type: number,
  timestamp: number,
  payload: Record<string, unknown>,
): HireRecordRow {
  const own = machine === "buyer" ? BUYER : PROVIDER;
  const other = machine === "buyer" ? PROVIDER : BUYER;
  return {
    machineId: own,
    seq: timestamp,
    type,
    timestamp,
    payload: { role: machine, counterpartyMachineId: other, txHash: `0x${type}`, ...payload },
  };
}

/** An event is a record on both machines, so each is given twice. */
function both(type: number, timestamp: number, payload: Record<string, unknown>) {
  return [row("buyer", type, timestamp, payload), row("provider", type, timestamp, payload)];
}

const rows: HireRecordRow[] = [
  ...both(T.JOB_FUNDED, 100, {
    jobId: JOB1,
    offerId: "0xoffer",
    amountUsdg: "0.2",
    jobSpecHash: `0x${"a1".repeat(32)}`,
    expectedResultHash: `0x${"a2".repeat(32)}`,
  }),
  ...both(T.JOB_DELIVERED, 200, {
    jobId: JOB1,
    matchesExpected: true,
    resultHash: `0x${"a2".repeat(32)}`,
  }),
  ...both(T.JOB_RELEASED, 200, { jobId: JOB1, amountUsdg: "0.2" }),
  ...both(T.JOB_FUNDED, 300, { jobId: JOB2, offerId: "0xoffer", amountUsdg: "0.15" }),
];

describe("Hire jobs from Anamnesis records", () => {
  it("counts an event once although it is a record on both machines", () => {
    const jobs = buildJobs(rows);
    expect(jobs).toHaveLength(2);
    const first = jobs.find((j) => j.jobId === JOB1)!;
    expect(first.txHashes).toHaveLength(3);
  });

  it("takes the last step as the state, and a terminal step wins on the same second", () => {
    const first = buildJobs(rows).find((j) => j.jobId === JOB1)!;
    expect(first.state).toBe("released");
    expect(first.resultMatched).toBe(true);
    expect(first.buyerMachineId).toBe(BUYER);
    expect(first.providerMachineId).toBe(PROVIDER);
    expect(first.fundedAt).toBe(100);
    expect(first.jobSpecHash).toBe(`0x${"a1".repeat(32)}`);
    expect(first.expectedResultHash).toBe(`0x${"a2".repeat(32)}`);
    expect(first.resultHash).toBe(`0x${"a2".repeat(32)}`);
    expect(first.disputeReasonHash).toBeNull();
    // Each step names its Anamnesis records, so it can be checked with a Merkle proof.
    expect(first.records.length).toBeGreaterThan(0);
    expect(first.records[0]).toMatchObject({ machineId: BUYER });
    expect(buildJobs(rows).find((j) => j.jobId === JOB2)!.resultHash).toBeNull();
    expect(buildJobs(rows).find((j) => j.jobId === JOB2)!.state).toBe("funded");
  });

  it("keeps a refund after a dispute as the end, and reads a resolution", () => {
    const disputed = [
      ...both(T.JOB_FUNDED, 10, { jobId: JOB1, amountUsdg: "0.2" }),
      ...both(T.JOB_DELIVERED, 20, { jobId: JOB1, matchesExpected: false }),
      ...both(T.JOB_DISPUTED, 30, { jobId: JOB1 }),
    ];
    expect(buildJobs(disputed)[0]!.state).toBe("disputed");
    expect(buildJobs(disputed)[0]!.resultMatched).toBe(false);
    expect(buildJobs([...disputed, ...both(T.JOB_REFUNDED, 40, { jobId: JOB1 })])[0]!.state).toBe(
      "refunded",
    );
    const resolved = buildJobs([
      ...disputed,
      ...both(T.JOB_RESOLVED, 40, { jobId: JOB1, toProviderUsdg: "0.05", toBuyerUsdg: "0.15" }),
    ])[0]!;
    expect(resolved.state).toBe("resolved");
    expect(resolved.toProviderUsdg).toBe("0.05");
  });

  it("sums released and locked USDG exactly, and an empty set is zero", () => {
    const stats = hireStats(buildJobs(rows));
    expect(stats.jobs).toBe(2);
    expect(stats.byState.released).toBe(1);
    expect(stats.byState.funded).toBe(1);
    expect(stats.releasedUsdg).toBe("0.2");
    expect(stats.lockedUsdg).toBe("0.15");
    expect(hireStats([])).toEqual({
      jobs: 0,
      byState: { funded: 0, delivered: 0, released: 0, refunded: 0, disputed: 0, resolved: 0 },
      releasedUsdg: "0",
      lockedUsdg: "0",
    });
  });
});

describe("Hire offers from registry logs", () => {
  const logs: OfferLogs = {
    created: [
      {
        offerId: `0x${"01".repeat(32)}` as Hex,
        providerMachineId: PROVIDER as Hex,
        jobType: `0x${Buffer.from("data.report").toString("hex").padEnd(64, "0")}` as Hex,
        priceUsdg: 200_000n,
        maxDurationSec: 7_200,
        blockNumber: 10n,
        logIndex: 0,
        timestamp: 1_000,
      },
    ],
    activeChanged: [],
  };

  it("reads price, duration and a readable job type", () => {
    const [offer] = buildOffers(logs);
    expect(offer).toMatchObject({
      providerMachineId: PROVIDER,
      jobType: "data.report",
      priceUsdg: "0.2",
      maxDurationSec: 7_200,
      active: true,
    });
  });

  it("applies the active flag in block order, and ignores a change for an unknown offer", () => {
    const id = logs.created[0]!.offerId;
    const off = buildOffers({
      ...logs,
      activeChanged: [
        { offerId: id, active: true, blockNumber: 12n, logIndex: 0 },
        { offerId: id, active: false, blockNumber: 11n, logIndex: 0 },
        { offerId: `0x${"ff".repeat(32)}` as Hex, active: false, blockNumber: 13n, logIndex: 0 },
      ],
    });
    expect(off).toHaveLength(1);
    expect(off[0]!.active).toBe(true);
  });
});

describe("/v1/hire", () => {
  const store: HireRecordStore = {
    async records(_types, machineId) {
      return machineId ? rows.filter((r) => r.machineId === machineId) : rows;
    },
  };
  const live = createHireRoute({
    chainId: 4663,
    store,
    frozen: async (id) => id === PROVIDER2,
    histor: {
      async read(machine: string) {
        if (machine === PROVIDER) {
          return {
            status: "ok",
            record: {
              machineId: PROVIDER,
              alias: null,
              label: "Provider",
              generatedAt: 1,
              integrity: { status: "intact" },
              records: { count: 12 },
              enforced: {},
              witnessKey: null,
              attested: null,
              completeness: {},
              latestAnchor: { epoch: 3, root: "0xroot" },
            },
          } as never;
        }
        if (machine === PROVIDER2) return { status: "no_record" } as never;
        throw new Error("histor down");
      },
    },
    offers: async () => ({
      created: [
        {
          offerId: `0x${"03".repeat(32)}` as Hex,
          providerMachineId: PROVIDER2 as Hex,
          jobType: jobTypeHex("render.map"),
          priceUsdg: 450_000n,
          maxDurationSec: 3_600,
          blockNumber: 1n,
          logIndex: 1,
          timestamp: 4,
        },
        {
          offerId: `0x${"01".repeat(32)}` as Hex,
          providerMachineId: PROVIDER as Hex,
          jobType: jobTypeHex("data.report"),
          priceUsdg: 200_000n,
          maxDurationSec: 7_200,
          blockNumber: 1n,
          logIndex: 0,
          timestamp: 5,
        },
        {
          offerId: `0x${"02".repeat(32)}` as Hex,
          providerMachineId: PROVIDER as Hex,
          jobType: `0x${"00".repeat(32)}` as Hex,
          priceUsdg: 100_000n,
          maxDurationSec: 3_600,
          blockNumber: 2n,
          logIndex: 0,
          timestamp: 6,
        },
      ],
      activeChanged: [
        { offerId: `0x${"02".repeat(32)}` as Hex, active: false, blockNumber: 3n, logIndex: 0 },
      ],
    }),
  });
  const notStarted = createHireRoute({ chainId: 4663, store, offers: null });

  const get = async (route: ReturnType<typeof createHireRoute>, path: string) => {
    const res = await route.request(path);
    return { status: res.status, body: (await res.json()) as any };
  };

  it("says Hire has not started, and shows no figure, before the contracts exist", async () => {
    expect((await get(notStarted, "/status")).body.data.status).toBe("not_started");
    const offers = (await get(notStarted, "/offers")).body.data;
    expect(offers).toEqual({
      status: "not_started",
      message: "Hire has not started yet.",
      label: HIRE_LABEL,
      offers: [],
    });
    expect((await get(notStarted, `/offers/0x${"01".repeat(32)}`)).status).toBe(404);
    expect((await get(notStarted, `/machines/${BUYER}/jobs`)).body.data.jobs).toEqual([]);
    expect((await get(notStarted, "/stats")).body.data.stats).toBeNull();
    expect((await get(notStarted, `/jobs/${JOB1}`)).status).toBe(404);
  });

  it("lists active offers by default and all of them with ?all=1", async () => {
    const active = (await get(live, "/offers")).body.data;
    expect(active.status).toBe("live");
    expect(active.label).toBe(HIRE_LABEL);
    expect(active.proofNotice).toBe(HIRE_PROOF_NOTICE);
    expect(active.offers.every((o: { proof: string }) => o.proof === "hash_match")).toBe(true);
    expect(active.offers).toHaveLength(2);
    expect(active.offers.find((o: { priceUsdg: string }) => o.priceUsdg === "0.2")).toBeTruthy();
    expect((await get(live, "/offers?all=1")).body.data.offers).toHaveLength(3);
  });

  it("filters by job type and highest price, and rejects a bad price", async () => {
    const byType = (await get(live, "/offers?jobType=data.report")).body.data.offers;
    expect(byType).toHaveLength(1);
    expect(byType[0].priceUsdg).toBe("0.2");
    const cheap = (await get(live, "/offers?maxPrice=0.25")).body.data.offers;
    expect(cheap.map((o: { priceUsdg: string }) => o.priceUsdg)).toEqual(["0.2"]);
    expect((await get(live, "/offers?jobType=data.report&maxPrice=0.1")).body.data.offers).toEqual(
      [],
    );
    expect((await get(live, "/offers?maxPrice=cheap")).status).toBe(400);
    expect((await get(live, "/offers?maxPrice=1e3")).status).toBe(400);
  });

  it("says whether the provider is frozen, so a refused offer is not shown as open", async () => {
    const offers = (await get(live, "/offers")).body.data.offers;
    const open = offers.find((o: { priceUsdg: string }) => o.priceUsdg === "0.2");
    const frozen = offers.find((o: { priceUsdg: string }) => o.priceUsdg === "0.45");
    expect(open).toMatchObject({ providerFrozen: false, hireable: true });
    expect(frozen).toMatchObject({ providerFrozen: true, hireable: false });
  });

  it("does not claim an offer is hireable when the freeze state could not be read", async () => {
    const unreadable = createHireRoute({
      chainId: 4663,
      store,
      frozen: async () => {
        throw new Error("rpc down");
      },
      offers: async () => ({
        created: [
          {
            offerId: `0x${"01".repeat(32)}` as Hex,
            providerMachineId: PROVIDER as Hex,
            jobType: jobTypeHex("data.report"),
            priceUsdg: 200_000n,
            maxDurationSec: 3_600,
            blockNumber: 1n,
            logIndex: 0,
            timestamp: 5,
          },
        ],
        activeChanged: [],
      }),
    });
    const [offer] = (await get(unreadable, "/offers")).body.data.offers;
    expect(offer.providerFrozen).toBeNull();
  });

  it("returns one offer with the provider's Histor summary, or says why there is none", async () => {
    const one = (await get(live, `/offers/0x${"01".repeat(32)}`)).body.data;
    expect(one.label).toBe(HIRE_LABEL);
    expect(one.proofNotice).toBe(HIRE_PROOF_NOTICE);
    expect(one.offer.jobType).toBe("data.report");
    expect(one.provider).toMatchObject({
      status: "ok",
      machineId: PROVIDER,
      epoch: 3,
      root: "0xroot",
    });
    expect(one.provider.records).toEqual({ count: 12 });
    const none = (await get(live, `/offers/0x${"03".repeat(32)}`)).body.data;
    expect(none.provider.status).toBe("no_record");
    expect((await get(live, `/offers/0x${"ee".repeat(32)}`)).status).toBe(404);
    expect((await get(live, "/offers/nope")).status).toBe(400);
  });

  it("keeps the offer when the provider's record cannot be read", async () => {
    const down = createHireRoute({
      chainId: 4663,
      store,
      histor: {
        async read() {
          throw new Error("db down");
        },
      },
      offers: async () => ({
        created: [
          {
            offerId: `0x${"01".repeat(32)}` as Hex,
            providerMachineId: PROVIDER as Hex,
            jobType: jobTypeHex("data.report"),
            priceUsdg: 200_000n,
            maxDurationSec: 3_600,
            blockNumber: 1n,
            logIndex: 0,
            timestamp: 5,
          },
        ],
        activeChanged: [],
      }),
    });
    const body = (await get(down, `/offers/0x${"01".repeat(32)}`)).body.data;
    expect(body.offer.offerId).toBe(`0x${"01".repeat(32)}`);
    expect(body.provider.status).toBe("unavailable");
  });

  it("returns a job, a machine's jobs, and the figures", async () => {
    const job = (await get(live, `/jobs/${JOB1}`)).body.data;
    expect(job.state).toBe("released");
    expect(job.label).toBe(HIRE_LABEL);
    expect(job.proofNotice).toBe(HIRE_PROOF_NOTICE);
    expect(job.resultHash).toBe(`0x${"a2".repeat(32)}`);
    expect(job.expectedResultHash).toBe(`0x${"a2".repeat(32)}`);
    expect(job.records.length).toBeGreaterThan(0);
    const mine = (await get(live, `/machines/${PROVIDER}/jobs`)).body.data;
    expect(mine.jobs.map((j: { jobId: string }) => j.jobId).sort()).toEqual([JOB1, JOB2].sort());
    const stats = (await get(live, "/stats")).body.data.stats;
    expect(stats.releasedUsdg).toBe("0.2");
  });

  it("rejects ids that are not 32 bytes and unknown jobs", async () => {
    expect((await get(live, "/jobs/nope")).status).toBe(400);
    expect((await get(live, "/machines/0x12/jobs")).status).toBe(400);
    expect((await get(live, `/jobs/0x${"ee".repeat(32)}`)).status).toBe(404);
  });

  it("answers 503, not an empty list, when a source fails", async () => {
    const broken = createHireRoute({
      chainId: 4663,
      store: {
        records: async () => {
          throw new Error("db down");
        },
      },
      offers: async () => {
        throw new Error("rpc down");
      },
    });
    expect((await get(broken, "/offers")).status).toBe(503);
    expect((await get(broken, "/stats")).status).toBe(503);
    expect((await get(broken, `/machines/${BUYER}/jobs`)).status).toBe(503);
  });

  it("takes no write method: there is no route that accepts a key or sends a transaction", async () => {
    for (const method of ["POST", "PUT", "DELETE"]) {
      const res = await live.request("/offers", { method });
      expect(res.status).toBe(404);
    }
  });
});
