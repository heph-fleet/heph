import { describe, expect, it } from "bun:test";
import { EXCLUDED_TXS, REFUSED_ATTEMPTS, TEAM_WALLET } from "@heph/shared/config/stats";
import { isAddress } from "viem";
import type { Release } from "@heph/shared/roadmap";
import { createStatsRoute } from "../src/routes/stats";
import type { StatsSources } from "../src/services/stats/definitions";
import { createStatsService, dailySeries } from "../src/services/stats/service";
import type { MachineKind, StatEntry } from "../src/services/stats/types";

const REF = `0x${"aa".repeat(32)}`;
const SIM = `0x${"bb".repeat(32)}`;
const THIRD = `0x${"cc".repeat(32)}`;
const DAY = 86_400;
const T0 = Date.UTC(2026, 11, 4) / 1000;
const REHEARSAL = EXCLUDED_TXS.find((e) => e.keys.includes("bazaar.machinePurchases"))!.tx;
const REHEARSAL_REFUSAL = EXCLUDED_TXS.find((e) => e.keys.includes("bazaar.paymentsRefused"))!.tx;
const FINAL_REFUSAL = REFUSED_ATTEMPTS[0]!.tx;

const releases = [
  {
    version: "v1.1",
    name: "Two",
    stage: "live",
    releasedAt: "2026-11-19",
    summary: "",
    contracts: [{ name: "A", chainId: 4663, deployTx: `0x${"01".repeat(32)}` }],
    proofs: [],
  },
  {
    version: "v1.0",
    name: "One",
    stage: "live",
    releasedAt: "2026-11-06",
    summary: "",
    contracts: [],
    proofs: [],
  },
] as unknown as Release[];

function fakeSources(over: Partial<StatsSources> = {}): StatsSources {
  return {
    head: async () => ({ block: 123 }),
    machines: async () => [
      { machineId: REF, account: "0xacc1", registeredAt: T0, registeredTx: "0x01", frozen: false },
      { machineId: SIM, account: "0xacc2", registeredAt: T0, registeredTx: "0x02", frozen: true },
      {
        machineId: THIRD,
        account: "0xacc3",
        registeredAt: T0 + DAY,
        registeredTx: "0x03",
        frozen: false,
      },
    ],
    witnessKeys: async () => [
      { machineId: REF, txHash: "0x11", timestamp: T0 },
      { machineId: REF, txHash: "0x12", timestamp: T0 + 5 },
    ],
    freezes: async () => [
      { machineId: SIM, txHash: "0xf1", timestamp: T0 + 100, bySentinel: true },
      { machineId: THIRD, txHash: "0xf2", timestamp: T0 + 200, bySentinel: false },
    ],
    purchases: async () => [
      {
        machineId: THIRD,
        seq: 1,
        timestamp: T0,
        amountUsdg: "0.01",
        txHash: "0xa1",
        vendorId: "texel",
      },
      {
        machineId: THIRD,
        seq: 2,
        timestamp: T0 + DAY,
        amountUsdg: "0.02",
        txHash: "0xa2",
        vendorId: "texel",
      },
      {
        machineId: REF,
        seq: 1,
        timestamp: T0 + DAY,
        amountUsdg: "0.01",
        txHash: REHEARSAL,
        vendorId: "texel",
      },
    ],
    anchored: async () => [
      { epoch: 1, machineId: REF, records: 4, txHash: "0xe1", anchoredAt: T0 },
      { epoch: 1, machineId: THIRD, records: 6, txHash: "0xe1", anchoredAt: T0 },
      { epoch: 2, machineId: REF, records: 2, txHash: "0xe2", anchoredAt: T0 + DAY },
    ],
    attestedRecords: async () => [{ machineId: REF, seq: 3, timestamp: T0, txHash: null }],
    vendorReceipts: async () => [],
    chainLinks: async () => [
      { machineId: REF, intact: true },
      { machineId: THIRD, intact: false },
    ],
    simPayments: async () => [{ id: 1, timestamp: T0, txHash: "0xb1" }],
    simHijacks: async () => [
      { id: 1, timestamp: T0 + 90, txHash: null },
      { id: 2, timestamp: T0 + 5_000, txHash: null },
    ],
    burns: async () => ({
      totalHephBurned: "3000000000000000000",
      bySource: { direct: "3000000000000000000", burnvault: "0" },
      events: [
        {
          id: "b1",
          source: "direct",
          from: "0x0000000000000000000000000000000000000001",
          amountHeph: "3000000000000000000",
          txHash: "0xb0",
          blockNumber: 1,
          blockTimestamp: T0,
        },
      ],
      historyComplete: true,
      asOfBlock: 120,
      token: "0x0000000000000000000000000000000000000002",
    }),
    refusals: async () => ({
      rows: [
        {
          txHash: FINAL_REFUSAL,
          reason: "over_limit",
          machineId: THIRD,
          timestamp: T0,
          leakedUsdg: 0n,
        },
        {
          txHash: REHEARSAL_REFUSAL,
          reason: "frozen",
          machineId: THIRD,
          timestamp: T0,
          leakedUsdg: 0n,
        },
        { txHash: "0xdd01", reason: "frozen", machineId: REF, timestamp: T0 + 5, leakedUsdg: 0n },
      ],
      unverified: [],
    }),
    keyPauses: async () => [
      { machineId: THIRD, pausedAt: T0 + 300, freezeTx: "0xf2", freezeTimestamp: T0 + 200 },
      { machineId: THIRD, pausedAt: T0 + 1000, freezeTx: "0xf3", freezeTimestamp: T0 + 998 },
    ],
    teamWalletHeph: async () => 5_055_555n * 10n ** 18n,
    ...over,
  } as StatsSources;
}

function build(over: Partial<StatsSources> = {}, nowMs = (T0 + 3 * DAY) * 1000) {
  let clock = nowMs;
  const service = createStatsService({
    sources: fakeSources(over),
    kindOf: (id): MachineKind =>
      id === SIM ? "simulation" : id === REF ? "reference" : "thirdParty",
    simMachineId: () => SIM,
    explorer: (path, value) => `https://explorer.test/${path}/${value}`,
    siteUrl: (path) => `https://site.test${path}`,
    releases,
    vendors: [{ id: "texel", name: "Texel", status: "TESTING", website: "https://x.test" }],
    hephDecimals: 18,
    sourceBase: () => "https://api.test",
    now: () => clock,
  });
  return { service, advance: (ms: number) => (clock += ms) };
}

const entry = async (service: ReturnType<typeof build>["service"], key: string) => {
  const found = (await service.snapshot()).stats.find((s) => s.key === key);
  if (!found || found.status !== "ok") throw new Error(`${key} is not available`);
  return found as StatEntry;
};

describe("stats figures", () => {
  it("never adds machine kinds into one number without a breakdown", async () => {
    const { service } = build();
    const registered = await entry(service, "machines.registered");
    expect(registered.value).toBe(3);
    expect(registered.breakdown).toEqual({ reference: 1, simulation: 1, thirdParty: 1 });
    const frozen = await entry(service, "machines.frozen");
    expect(frozen.breakdown).toEqual({ reference: 0, simulation: 1, thirdParty: 0 });
  });

  it("counts a witness key once per machine", async () => {
    const { service } = build();
    expect((await entry(service, "machines.withWitnessKey")).value).toBe(1);
  });

  it("lists excluded test transactions with the reason, and leaves them out of the count", async () => {
    const { service } = build();
    const purchases = await entry(service, "bazaar.machinePurchases");
    expect(purchases.value).toBe(2);
    expect(purchases.excluded).toEqual([
      { tx: REHEARSAL, reason: EXCLUDED_TXS.find((e) => e.tx === REHEARSAL)!.reason },
    ]);
    const spent = await entry(service, "bazaar.usdgSpent");
    expect(spent.value).toBe("0.03");
    expect(spent.unit).toBe("usdg");
    const items = await service.items("bazaar.machinePurchases", 0, 10);
    expect(items && !items.unavailable && items.items.map((i) => i.txHash)).toEqual([
      "0xa2",
      "0xa1",
    ]);
  });

  it("counts refused payments from verified chain rows, without the listed rehearsals", async () => {
    const { service } = build();
    const refused = await entry(service, "bazaar.paymentsRefused");
    expect(refused.value).toBe(2);
    expect(refused.breakdown).toEqual({ reference: 1, simulation: 0, thirdParty: 1 });
    expect(refused.note).toContain("Above the limit 1 · Machine frozen 1");
    expect(refused.excluded.map((e) => e.tx)).toEqual(
      EXCLUDED_TXS.filter((e) => e.keys.includes("bazaar.paymentsRefused")).map((e) => e.tx),
    );
    expect(refused.excluded).toHaveLength(2);
    const leaked = await entry(service, "bazaar.usdgLeaked");
    expect(leaked.value).toBe("0");
    expect(leaked.unit).toBe("usdg");
  });

  it("adds up what left the account in refused transactions", async () => {
    const { service } = build({
      refusals: async () => ({
        rows: [
          {
            txHash: "0xe1",
            reason: "over_limit",
            machineId: THIRD,
            timestamp: T0,
            leakedUsdg: 20_000n,
          },
          { txHash: "0xe2", reason: "over_limit", machineId: THIRD, timestamp: T0, leakedUsdg: 1n },
        ],
        unverified: [],
      }),
    });
    expect((await entry(service, "bazaar.usdgLeaked")).value).toBe("0.020001");
  });

  it("says when a listed attempt did not pass the chain check", async () => {
    const { service } = build({
      refusals: async () => ({
        rows: [],
        unverified: [{ tx: "0xbad", why: "the transaction did not fail" }],
      }),
    });
    const refused = await entry(service, "bazaar.paymentsRefused");
    expect(refused.value).toBe(0);
    expect(refused.note).toContain("1 listed attempt(s) did not pass the chain check");
  });

  it("splits Sentinel freezes from operator freezes", async () => {
    const { service } = build();
    expect((await entry(service, "safety.freezesBySentinel")).value).toBe(1);
    expect((await entry(service, "safety.freezesByOperators")).value).toBe(1);
    expect((await entry(service, "simulator.sentinelFreezes")).value).toBe(1);
  });

  it("measures the latest pause from the freeze block, and lists every pause", async () => {
    const { service } = build();
    const pause = await entry(service, "safety.freezeToKeyPaused");
    expect(pause.value).toBe(2);
    expect(pause.unit).toBe("seconds");
    const list = await service.items("safety.freezeToKeyPaused", 0, 10);
    expect(list && !list.unavailable && list.items.map((i) => i.label)).toEqual([
      "Key paused 2 s after the freeze",
      "Key paused 100 s after the freeze",
    ]);
  });

  it("does not turn a missing pause log into a number", async () => {
    const { service } = build({ keyPauses: async () => [] });
    const pause = await entry(service, "safety.freezeToKeyPaused");
    expect(pause.value).toBe("none yet");
    expect(pause.unit).toBe("text");
  });

  it("never reports a pause before its freeze", async () => {
    const { service } = build({
      keyPauses: async () => [
        { machineId: THIRD, pausedAt: T0, freezeTx: "0xf4", freezeTimestamp: T0 + 1 },
      ],
    });
    expect((await entry(service, "safety.freezeToKeyPaused")).value).toBe(0);
  });

  it("counts a hijack that no freeze followed as one that got past the brake", async () => {
    const { service } = build();
    const past = await entry(service, "safety.hijacksPastBrake");
    expect(past.value).toBe(1);
    expect(past.note).toContain("1 by Sentinel, 0 by the operator's own freeze button");
    expect((await entry(service, "simulator.hijacksAttempted")).value).toBe(2);
  });

  it("counts a hijack stopped by the operator's freeze as stopped", async () => {
    const { service } = build({
      freezes: async () => [
        { machineId: SIM, txHash: "0xf9", timestamp: T0 + 5_010, bySentinel: false },
      ],
    });
    const past = await entry(service, "safety.hijacksPastBrake");
    // The first hijack (T0 + 90) has no freeze in its window; the second was stopped by the operator.
    expect(past.value).toBe(1);
    expect(past.note).toContain("0 by Sentinel, 1 by the operator's own freeze button");
  });

  it("leaves out a registration listed as excluded, and shows it", async () => {
    const excluded = EXCLUDED_TXS.find((e) => e.keys.includes("machines.registered"))!;
    const { service } = build({
      machines: async () => [
        {
          machineId: REF,
          account: "0xacc1",
          registeredAt: T0,
          registeredTx: "0x01",
          frozen: false,
        },
        {
          machineId: THIRD,
          account: "0xacc3",
          registeredAt: T0,
          registeredTx: excluded.tx,
          frozen: false,
        },
      ],
    });
    const registered = await entry(service, "machines.registered");
    expect(registered.value).toBe(1);
    expect(registered.excluded).toEqual([{ tx: excluded.tx, reason: excluded.reason }]);
  });

  it("adds anchored records over all machines, per epoch in the list", async () => {
    const { service } = build();
    const records = await entry(service, "memory.recordsAnchored");
    expect(records.value).toBe(12);
    expect(records.breakdown).toEqual({ reference: 6, simulation: 0, thirdParty: 6 });
    expect((await entry(service, "memory.epochsAnchored")).value).toBe(2);
    const chains = await entry(service, "memory.chainIntegrity");
    expect(chains.value).toBe(1);
    expect(chains.note).toBe("1 of 2 machines have every record linked to the one before it.");
  });

  it("counts releases and days from the data", async () => {
    const { service } = build();
    expect((await entry(service, "ships.releases")).value).toBe(2);
    const days = await entry(service, "ships.daysSinceFirstDeploy");
    // 6 Nov to 7 Dec 2026
    expect(days.value).toBe(31);
    expect((await entry(service, "ships.contractsDeployed")).value).toBe(1);
  });

  it("formats $HEPH amounts with 18 decimals", async () => {
    const { service } = build();
    expect((await entry(service, "token.hephBurned")).value).toBe("3");
    expect((await entry(service, "token.burnCount")).value).toBe(1);
    expect((await entry(service, "token.teamWalletBalance")).value).toBe("5055555");
  });

  it("gives every figure a time, a block and a source", async () => {
    const { service } = build();
    for (const stat of (await service.snapshot()).stats) {
      if (stat.status !== "ok") throw new Error(`${stat.key} should be available`);
      expect(stat.block).toBe(123);
      expect(stat.asOf).toBe(new Date((T0 + 3 * DAY) * 1000).toISOString());
      expect(stat.source).toBe(`https://api.test/v1/stats/${stat.key}/items`);
    }
  });
});

describe("stats settings", () => {
  it("keeps addresses that viem accepts, so a reading never fails on the address", () => {
    expect(isAddress(TEAM_WALLET)).toBe(true);
  });
});

describe("stats availability", () => {
  it("reports a failing source as unavailable and does not touch the others", async () => {
    const { service } = build({
      burns: async () => {
        throw new Error("rpc down");
      },
    });
    const snap = await service.snapshot();
    const burned = snap.stats.find((s) => s.key === "token.hephBurned");
    expect(burned).toEqual({
      key: "token.hephBurned",
      label: "Total $HEPH burned",
      category: "token",
      status: "unavailable",
      lastSuccessAt: null,
    });
    expect((await entry(service, "machines.registered")).value).toBe(3);
  });

  it("never serves an old value as new: after a failure it shows the time it last worked", async () => {
    let fail = false;
    const { service, advance } = build({
      machines: async () => {
        if (fail) throw new Error("db down");
        return [
          {
            machineId: THIRD,
            account: "0xacc3",
            registeredAt: T0,
            registeredTx: "0x03",
            frozen: false,
          },
        ];
      },
    });
    expect((await entry(service, "machines.registered")).value).toBe(1);
    const worked = new Date((T0 + 3 * DAY) * 1000).toISOString();
    fail = true;
    advance(11 * 60_000);
    const stat = (await service.snapshot()).stats.find((s) => s.key === "machines.registered");
    expect(stat).toMatchObject({ status: "unavailable", lastSuccessAt: worked });
    expect(stat).not.toHaveProperty("value");
    expect(await service.items("machines.registered", 0, 10)).toEqual({ unavailable: true });
  });

  it("marks every figure unavailable when the block cannot be read", async () => {
    const { service } = build({
      head: async () => {
        throw new Error("rpc down");
      },
    });
    const snap = await service.snapshot();
    expect(snap.block).toBeNull();
    expect(snap.stats.every((s) => s.status === "unavailable")).toBe(true);
  });

  it("reads the sources once within ten minutes and again after", async () => {
    let reads = 0;
    const { service, advance } = build({
      head: async () => {
        reads++;
        return { block: 1 };
      },
    });
    await service.snapshot();
    await service.snapshot();
    advance(9 * 60_000);
    await service.snapshot();
    expect(reads).toBe(1);
    advance(2 * 60_000);
    await service.snapshot();
    expect(reads).toBe(2);
  });
});

describe("stats lists and history", () => {
  it("pages the list behind a figure", async () => {
    const { service } = build();
    const page = await service.items("memory.recordsAnchored", 1, 1);
    expect(page && !page.unavailable && page.total).toBe(2);
    expect(page && !page.unavailable && page.items).toHaveLength(1);
  });

  it("returns null for an unknown figure", async () => {
    expect(await build().service.items("nope", 0, 10)).toBeNull();
    expect(await build().service.history("machines.registered")).toBeNull();
  });

  it("builds a cumulative series per UTC day, filling quiet days", () => {
    const series = dailySeries(
      [
        { id: "a", label: "", timestamp: T0, url: "" },
        { id: "b", label: "", timestamp: T0 + 2 * DAY, url: "", weight: 5 },
      ],
      T0 + 3 * DAY,
    );
    expect(series).toEqual([
      { day: "2026-12-04", value: 1 },
      { day: "2026-12-05", value: 1 },
      { day: "2026-12-06", value: 6 },
      { day: "2026-12-07", value: 6 },
    ]);
  });

  it("serves a series for the three charted figures", async () => {
    const { service } = build();
    for (const key of [
      "bazaar.machinePurchases",
      "memory.recordsAnchored",
      "safety.freezesBySentinel",
    ]) {
      const series = await service.history(key);
      expect(Array.isArray(series) && series.length).toBeGreaterThan(0);
    }
  });
});

describe("stats route", () => {
  const app = () => {
    const route = createStatsRoute({ service: build().service });
    return route;
  };

  it("returns every figure", async () => {
    const res = await app().request("/");
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data.block).toBe(123);
    expect(body.data.stats.length).toBe(build().service.keys().length);
  });

  it("returns 404 for an unknown figure and a figure without a series", async () => {
    expect((await app().request("/nope/items")).status).toBe(404);
    expect((await app().request("/history?key=machines.registered")).status).toBe(404);
  });

  it("limits a page to 100 items", async () => {
    const res = await app().request("/bazaar.machinePurchases/items?limit=5000&offset=-4");
    const body = await res.json();
    expect(body.data.limit).toBe(100);
    expect(body.data.offset).toBe(0);
  });
});
