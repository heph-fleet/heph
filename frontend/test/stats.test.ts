import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Release } from "@heph/shared/roadmap";
import { navEntries } from "../src/lib/navigation";
import {
  CATEGORIES,
  copyText,
  daysSince,
  excludedList,
  formatBreakdown,
  formatTime,
  formatValue,
  headlineNote,
  kindShares,
  mergeFeed,
  proofs,
  todayDelta,
  type Stat,
  type StatOk,
} from "../src/lib/stats";

const ok = (over: Partial<StatOk>): StatOk => ({
  key: "bazaar.machinePurchases",
  label: "Machine purchases",
  category: "bazaar",
  status: "ok",
  value: 2,
  unit: "count",
  asOf: "2026-12-07T09:30:12.000Z",
  block: 1,
  source: "https://api.test/x",
  excluded: [],
  hasHistory: false,
  ...over,
});

const releases = [
  { version: "v2.0", releasedAt: "2026-12-04" },
  { version: "v1.0", releasedAt: "2026-11-06" },
] as unknown as Release[];

const bazaar = CATEGORIES.find((c) => c.id === "bazaar")!;
const NOW = Date.UTC(2026, 11, 7, 12);

describe("stats formatting", () => {
  test("groups digits without rounding or float maths", () => {
    expect(formatValue(ok({ value: 1234567 }))).toBe("1,234,567");
    expect(formatValue(ok({ value: "5055555", unit: "heph" }))).toBe("5,055,555 $HEPH");
    expect(formatValue(ok({ value: "0.030000", unit: "usdg" }))).toBe("0.03 USDG");
    expect(formatValue(ok({ value: "12345678901234567890.5", unit: "heph" }))).toBe(
      "12,345,678,901,234,567,890.5 $HEPH",
    );
  });

  test("writes seconds, and a text figure as it is", () => {
    expect(formatValue(ok({ value: 2, unit: "seconds" }))).toBe("2 s");
    expect(formatValue(ok({ value: "none yet", unit: "text" }))).toBe("none yet");
  });

  test("shows every machine kind in the breakdown, with zero for a missing one", () => {
    expect(formatBreakdown(ok({ breakdown: { reference: 1, thirdParty: 3 } }))).toBe(
      "REF 1 · SIM 0 · Third-party 3",
    );
    expect(formatBreakdown(ok({}))).toBeNull();
  });

  test("writes the time in UTC", () => {
    expect(formatTime("2026-12-07T09:30:12.000Z")).toBe("2026-12-07 09:30 UTC");
  });
});

describe("Copy for X", () => {
  test("is written from the figures and the days since the release", () => {
    const stats: Stat[] = [
      ok({ value: 4 }),
      ok({ key: "bazaar.usdgSpent", value: "0.05", unit: "usdg" }),
      ok({ key: "memory.recordsAnchored", category: "memory", value: 99 }),
    ];
    expect(copyText(bazaar, stats, releases, NOW)).toBe(
      [
        "GM HEPH.",
        "Bazaar, 3 days in.",
        "> 4 machine purchases",
        "> 0.05 USDG spent by machines",
        "hephfleet.tech/stats",
      ].join("\n"),
    );
  });

  test("reports refused payments and what leaked from the same figures", () => {
    const text = copyText(
      bazaar,
      [
        ok({ key: "bazaar.paymentsRefused", value: 2 }),
        ok({ key: "bazaar.usdgLeaked", value: "0", unit: "usdg" }),
      ],
      releases,
      NOW,
    );
    expect(text).toContain("> 2 payments refused");
    expect(text).toContain("> 0 USDG leaked from refused payments");
  });

  test("leaves out a figure that is unavailable and never copies an old value", () => {
    const stats: Stat[] = [
      ok({ value: 4 }),
      {
        key: "bazaar.usdgSpent",
        label: "USDG spent by machines",
        category: "bazaar",
        status: "unavailable",
        lastSuccessAt: "2026-12-06T00:00:00.000Z",
      },
    ];
    const text = copyText(bazaar, stats, releases, NOW)!;
    expect(text).toContain("> 4 machine purchases");
    expect(text).not.toContain("USDG");
  });

  test("does not copy a figure that is only text", () => {
    const safety = CATEGORIES.find((c) => c.id === "safety")!;
    const stat = ok({
      key: "safety.freezeToKeyPaused",
      category: "safety",
      value: "none yet",
      unit: "text",
    });
    expect(copyText(safety, [stat], releases, NOW)).toBeNull();
  });

  test("gives nothing to copy when no figure of the category is available", () => {
    expect(copyText(bazaar, [], releases, NOW)).toBeNull();
  });

  test("says 1 day, not 1 days", () => {
    expect(copyText(bazaar, [ok({})], releases, Date.UTC(2026, 11, 5, 8))).toContain(
      "Bazaar, 1 day in.",
    );
  });

  test("counts days from the release date", () => {
    expect(daysSince(releases, "v1.0", NOW)).toBe(31);
    expect(daysSince(releases, "v9.9", NOW)).toBe(0);
  });
});

describe("excluded transactions", () => {
  test("lists each transaction once with its reason", () => {
    const tx = `0x${"ab".repeat(32)}`;
    const shared = { tx, reason: "Rehearsal" };
    const list = excludedList([
      ok({ excluded: [shared] }),
      ok({ key: "bazaar.usdgSpent", excluded: [shared] }),
    ]);
    expect(list).toEqual([shared]);
  });
});

describe("stats page and menu", () => {
  const hrefs = (stats: boolean) =>
    navEntries(false, stats).flatMap((entry) =>
      entry.kind === "group" ? entry.items.map((item) => item.href) : [entry.href],
    );

  test("lists Stats only once the page is switched on, after the changelog", () => {
    expect(hrefs(false)).not.toContain("/stats");
    const on = hrefs(true);
    expect(on).toContain("/stats");
    expect(on.indexOf("/stats")).toBe(on.indexOf("/changelog") + 1);
    expect(existsSync(join(import.meta.dir, "..", "src", "app", "stats", "page.tsx"))).toBe(true);
  });

  test("keeps Bazaar and Stats independent", () => {
    const both = navEntries(true, true).flatMap((entry) =>
      entry.kind === "group" ? entry.items.map((item) => item.href) : [entry.href],
    );
    expect(both).toContain("/bazaar");
    expect(both).toContain("/stats");
  });
});

describe("recent activity", () => {
  const item = (id: string, timestamp: number | null, kind?: "thirdParty") => ({
    id,
    label: id,
    timestamp,
    kind,
    txHash: `0x${id}`,
    url: `https://scan.test/${id}`,
  });

  test("puts the newest events first across the lists and keeps the limit", () => {
    const feed = mergeFeed(
      [
        { tag: "Purchase", items: [item("a", 300, "thirdParty"), item("b", 100)] },
        { tag: "Anchor", items: [item("c", 200)] },
      ],
      2,
    );
    expect(feed.map((e) => e.label)).toEqual(["a", "c"]);
    expect(feed[0]?.kind).toBe("Third-party");
    expect(feed[1]?.kind).toBeNull();
  });

  test("skips a list that could not be read and an item without a time", () => {
    const feed = mergeFeed([
      { tag: "Purchase", items: null },
      { tag: "Burn", items: [item("x", null), item("y", 5)] },
    ]);
    expect(feed.map((e) => e.label)).toEqual(["y"]);
  });
});

describe("main figure context", () => {
  const day = (iso: string) => Date.parse(`${iso}T12:00:00Z`);

  test("says how much changed today, only when the series reaches today", () => {
    const points = [
      { day: "2026-12-06", value: 4 },
      { day: "2026-12-07", value: 5 },
    ];
    expect(todayDelta(points, day("2026-12-07"))).toBe("+1 today (UTC)");
    expect(todayDelta(points, day("2026-12-08"))).toBeNull();
    expect(todayDelta([{ day: "2026-12-07", value: 4 }], day("2026-12-07"))).toBe("+4 today (UTC)");
    expect(
      todayDelta(
        [
          { day: "2026-12-06", value: 4 },
          { day: "2026-12-07", value: 4 },
        ],
        day("2026-12-07"),
      ),
    ).toBe("No change today (UTC)");
    expect(todayDelta(null, day("2026-12-07"))).toBeNull();
  });

  test("draws the kind split from the breakdown and nothing for an empty one", () => {
    const shares = kindShares(ok({ breakdown: { reference: 1, simulation: 1, thirdParty: 2 } }));
    expect(shares).toEqual({ reference: 25, simulation: 25, thirdParty: 50 });
    expect(
      kindShares(ok({ breakdown: { reference: 0, simulation: 0, thirdParty: 0 } })),
    ).toBeNull();
    expect(kindShares(ok({}))).toBeNull();
  });

  test("builds the line under a figure from other figures that were read", () => {
    const stats: Stat[] = [
      ok({ key: "memory.epochsAnchored", category: "memory", value: 80 }),
      ok({ key: "token.burnCount", category: "token", value: 13 }),
    ];
    const records = ok({ key: "memory.recordsAnchored", category: "memory", value: 309 });
    expect(headlineNote(records, stats, null, 0)).toBe("in 80 epochs");
    expect(headlineNote(records, [], null, 0)).toBeNull();
    const burned = ok({ key: "token.hephBurned", category: "token", unit: "heph", value: "1" });
    expect(headlineNote(burned, stats, null, 0)).toBe("in 13 burns");
  });

  test("writes a proof only from figures that were read", () => {
    const stats: Stat[] = [
      ok({ key: "bazaar.usdgLeaked", unit: "usdg", value: "0" }),
      ok({ key: "safety.hijacksPastBrake", category: "safety", value: 0 }),
      ok({ key: "simulator.hijacksAttempted", category: "simulator", value: 10 }),
      ok({ key: "memory.chainIntegrity", category: "memory", value: 7 }),
    ];
    expect(proofs(stats).map((p) => p.value)).toEqual(["0 USDG", "0 of 10"]);
    const withMachines = [
      ...stats,
      ok({ key: "machines.registered", category: "machines", value: 7 }),
    ];
    expect(proofs(withMachines).map((p) => p.value)).toEqual(["0 USDG", "0 of 10", "7 of 7"]);
    expect(proofs([])).toEqual([]);
  });
});
