import { notFound } from "next/navigation";
import type { Release } from "@heph/shared/roadmap";

// Read on the server, so not imported from the client-only `lib/api`.
const API_URL = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

/** Hidden on a public build until it is switched on with STATS_PAGE=true. */
export const statsIsOn = () =>
  process.env.NODE_ENV !== "production" || process.env.STATS_PAGE === "true";

export function requireStats(): void {
  if (!statsIsOn()) notFound();
}

export type StatCategory =
  "machines" | "bazaar" | "safety" | "memory" | "simulator" | "ships" | "token";

export interface StatOk {
  key: string;
  label: string;
  category: StatCategory;
  status: "ok";
  value: number | string;
  unit: "count" | "usdg" | "heph" | "days" | "seconds" | "text";
  asOf: string;
  block: number;
  source: string;
  breakdown?: Partial<Record<"reference" | "simulation" | "thirdParty", number | string>>;
  excluded: { tx: string; reason: string }[];
  note?: string;
  hasHistory: boolean;
}

export interface StatUnavailable {
  key: string;
  label: string;
  category: StatCategory;
  status: "unavailable";
  lastSuccessAt: string | null;
}

export type Stat = StatOk | StatUnavailable;

export interface StatsSnapshot {
  asOf: string;
  block: number | null;
  stats: Stat[];
}

export interface HistoryPoint {
  day: string;
  value: number;
}

export const CATEGORIES: { id: StatCategory; title: string; since: string }[] = [
  { id: "machines", title: "Machines", since: "v1.0" },
  { id: "bazaar", title: "Bazaar", since: "v2.0" },
  { id: "safety", title: "Safety", since: "v1.5" },
  { id: "memory", title: "Memory", since: "v1.6" },
  { id: "simulator", title: "Simulator", since: "v1.8" },
  { id: "ships", title: "Ships", since: "v1.0" },
  { id: "token", title: "Token", since: "v1.0" },
];

/** The big numbers at the top; a figure that is not available is left out, not guessed. */
export const HEADLINE_KEYS = [
  "bazaar.machinePurchases",
  "bazaar.paymentsRefused",
  "bazaar.usdgLeaked",
  "memory.recordsAnchored",
  "ships.releases",
  "token.hephBurned",
] as const;

export const CHARTS: { key: string; title: string }[] = [
  { key: "bazaar.machinePurchases", title: "Machine purchases" },
  { key: "memory.recordsAnchored", title: "Records anchored" },
  { key: "safety.freezesBySentinel", title: "Sentinel freezes" },
];

/** What follows the number in the text copied for X. */
const COPY_PHRASE: Record<string, string> = {
  "machines.registered": "machine passports",
  "machines.withWitnessKey": "machines with a witness key",
  "machines.frozen": "machines frozen now",
  "bazaar.machinePurchases": "machine purchases",
  "bazaar.usdgSpent": "spent by machines",
  "bazaar.paymentsRefused": "payments refused",
  "bazaar.usdgLeaked": "leaked from refused payments",
  "bazaar.vendors": "vendors",
  "safety.freezesBySentinel": "freezes by Sentinel",
  "safety.freezesByOperators": "freezes by operators",
  "safety.freezeToKeyPaused": "from freeze to vendor key paused",
  "safety.hijacksPastBrake": "simulator hijacks past the brake",
  "memory.recordsAnchored": "records anchored",
  "memory.epochsAnchored": "epochs anchored",
  "memory.attestedRecords": "attested records",
  "memory.vendorReceiptsVerified": "vendor receipts verified",
  "simulator.transactions": "real transactions from the virtual robot",
  "simulator.hijacksAttempted": "hijacks attempted",
  "simulator.sentinelFreezes": "Sentinel freezes in the simulator",
  "ships.releases": "releases",
  "ships.contractsDeployed": "contracts deployed",
  "token.hephBurned": "$HEPH burned",
  "token.burnCount": "burns",
};

export const KIND_LABEL = {
  reference: "REF",
  simulation: "SIM",
  thirdParty: "Third-party",
} as const;

async function read<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${API_URL}${path}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    const body = res.ok ? await res.json() : null;
    return body?.ok ? (body.data as T) : null;
  } catch {
    return null;
  }
}

/** The figures, or null when they cannot be read. Never a made-up number. */
export const fetchSnapshot = () => read<StatsSnapshot>("/v1/stats");

export const fetchHistory = async (key: string) =>
  (await read<{ points: HistoryPoint[] }>(`/v1/stats/history?key=${encodeURIComponent(key)}`))
    ?.points ?? null;

/** The public address of the API, for links shown to visitors. */
export const apiUrl = (path: string) =>
  `${(process.env.NEXT_PUBLIC_API_URL ?? API_URL).replace(/[/]+$/, "")}${path}`;

/** A number with thousands separators, built from the text so no digit is rounded away. */
function group(text: string): string {
  const [whole = "0", fraction] = text.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const short = fraction?.replace(/0+$/, "").slice(0, 4);
  return short ? `${grouped}.${short}` : grouped;
}

export function formatValue(stat: StatOk): string {
  if (stat.unit === "text") return String(stat.value);
  const text = group(String(stat.value));
  if (stat.unit === "seconds") return `${text} s`;
  if (stat.unit === "usdg") return `${text} USDG`;
  if (stat.unit === "heph") return `${text} $HEPH`;
  return text;
}

export function formatBreakdown(stat: StatOk): string | null {
  if (!stat.breakdown) return null;
  return (Object.keys(KIND_LABEL) as (keyof typeof KIND_LABEL)[])
    .map((kind) => `${KIND_LABEL[kind]} ${group(String(stat.breakdown?.[kind] ?? 0))}`)
    .join(" · ");
}

/** 2026-12-07 09:30 UTC */
export const formatTime = (iso: string) => `${iso.replace("T", " ").slice(0, 16)} UTC`;

export function daysSince(releases: readonly Release[], version: string, now: number): number {
  const release = releases.find((r) => r.version === version);
  if (!release) return 0;
  return Math.max(
    0,
    Math.floor((now - Date.parse(`${release.releasedAt}T00:00:00Z`)) / 86_400_000),
  );
}

/**
 * The text copied for X, written from the same figures the page shows. A figure that is not
 * available is left out; with none available there is nothing to copy.
 */
export function copyText(
  category: (typeof CATEGORIES)[number],
  stats: Stat[],
  releases: readonly Release[],
  now: number,
): string | null {
  const lines = stats
    .filter((s): s is StatOk => s.status === "ok" && s.category === category.id)
    .filter((s) => COPY_PHRASE[s.key] && s.unit !== "text")
    .map((s) => `> ${formatValue(s)} ${COPY_PHRASE[s.key]}`);
  if (lines.length === 0) return null;
  const days = daysSince(releases, category.since, now);
  return [
    "GM HEPH.",
    `${category.title}, ${days} day${days === 1 ? "" : "s"} in.`,
    ...lines,
    "hephfleet.tech/stats",
  ].join("\n");
}

/** Tests excluded from any figure, each listed once with its reason. */
export function excludedList(stats: Stat[]): { tx: string; reason: string }[] {
  const seen = new Map<string, string>();
  for (const stat of stats) {
    if (stat.status === "ok") for (const e of stat.excluded) seen.set(e.tx, e.reason);
  }
  return [...seen].map(([tx, reason]) => ({ tx, reason }));
}

/** One row of a figure's source list (what `/v1/stats/:key/items` returns). */
export interface StatItem {
  id: string;
  label: string;
  timestamp: number | null;
  kind?: keyof typeof KIND_LABEL;
  txHash?: string;
  url: string;
}

/** The lists the recent-activity feed is read from, newest first. */
export const FEED_SOURCES = [
  { key: "bazaar.machinePurchases", tag: "Purchase" },
  { key: "bazaar.paymentsRefused", tag: "Refused" },
  { key: "safety.freezesBySentinel", tag: "Freeze" },
  { key: "memory.epochsAnchored", tag: "Anchor" },
  { key: "token.burnCount", tag: "Burn" },
] as const;

export interface FeedEvent {
  tag: string;
  label: string;
  kind: string | null;
  timestamp: number;
  url: string;
  txHash: string | null;
}

/** The newest events across the lists. A list that could not be read is skipped, not guessed. */
export function mergeFeed(
  groups: { tag: string; items: StatItem[] | null }[],
  limit = 8,
): FeedEvent[] {
  return groups
    .flatMap(({ tag, items }) =>
      (items ?? [])
        .filter((item) => item.timestamp !== null)
        .map((item) => ({
          tag,
          label: item.label,
          kind: item.kind ? KIND_LABEL[item.kind] : null,
          timestamp: item.timestamp as number,
          url: item.url,
          txHash: item.txHash ?? null,
        })),
    )
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, limit);
}

export async function fetchFeed(): Promise<FeedEvent[]> {
  const groups = await Promise.all(
    FEED_SOURCES.map(async ({ key, tag }) => ({
      tag,
      items: (await read<{ items?: StatItem[] }>(`/v1/stats/${key}/items?limit=5`))?.items ?? null,
    })),
  );
  return mergeFeed(groups);
}

/** 7 Dec 02:45 UTC */
export function formatShort(seconds: number): string {
  const d = new Date(seconds * 1000);
  const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return `${day} ${d.toISOString().slice(11, 16)} UTC`;
}

/** Share of each machine kind as a percentage, or null when the figure has no split to draw. */
export function kindShares(
  stat: StatOk,
): { reference: number; simulation: number; thirdParty: number } | null {
  if (!stat.breakdown) return null;
  const n = (kind: keyof typeof KIND_LABEL) => Number(stat.breakdown?.[kind] ?? 0);
  const total = n("reference") + n("simulation") + n("thirdParty");
  if (!(total > 0)) return null;
  return {
    reference: (n("reference") / total) * 100,
    simulation: (n("simulation") / total) * 100,
    thirdParty: (n("thirdParty") / total) * 100,
  };
}

/** "+1 today (UTC)" from the daily series; null when the series does not end today. */
export function todayDelta(points: HistoryPoint[] | null, now: number): string | null {
  const last = points?.at(-1);
  if (!points || !last || last.day !== new Date(now).toISOString().slice(0, 10)) return null;
  const delta = last.value - (points.at(-2)?.value ?? 0);
  return delta > 0 ? `+${group(String(delta))} today (UTC)` : "No change today (UTC)";
}

/** The line under a main figure, built only from other figures that were read. */
export function headlineNote(
  stat: StatOk,
  stats: Stat[],
  series: HistoryPoint[] | null,
  now: number,
): string | null {
  const other = (key: string) => {
    const found = stats.find((s) => s.key === key);
    return found?.status === "ok" ? found : null;
  };
  switch (stat.key) {
    case "bazaar.machinePurchases":
      return todayDelta(series, now);
    case "memory.recordsAnchored": {
      const epochs = other("memory.epochsAnchored");
      const delta = todayDelta(series, now);
      return (
        [epochs ? `in ${group(String(epochs.value))} epochs` : null, delta]
          .filter(Boolean)
          .join(" · ") || null
      );
    }
    case "ships.releases": {
      const days = other("ships.daysSinceFirstDeploy");
      return days ? `${group(String(days.value))} days since first deploy` : null;
    }
    case "token.hephBurned": {
      const burns = other("token.burnCount");
      return burns ? `in ${group(String(burns.value))} burns` : null;
    }
    default:
      return null;
  }
}

export interface Proof {
  value: string;
  text: string;
  key: string;
}

/** Three claims, each written only from figures that were read. One that cannot be is left out. */
export function proofs(stats: Stat[]): Proof[] {
  const ok = (key: string) => {
    const found = stats.find((s) => s.key === key);
    return found?.status === "ok" ? found : null;
  };
  const out: Proof[] = [];
  const leaked = ok("bazaar.usdgLeaked");
  if (leaked)
    out.push({
      key: leaked.key,
      value: formatValue(leaked),
      text: "leaked from refused payments, read from the USDG transfers.",
    });
  const past = ok("safety.hijacksPastBrake");
  const tried = ok("simulator.hijacksAttempted");
  if (past && tried)
    out.push({
      key: past.key,
      value: `${group(String(past.value))} of ${group(String(tried.value))}`,
      text: "simulator hijack sessions got past the brake.",
    });
  const intact = ok("memory.chainIntegrity");
  const machines = ok("machines.registered");
  if (intact && machines)
    out.push({
      key: intact.key,
      value: `${group(String(intact.value))} of ${group(String(machines.value))}`,
      text: "machine memory chains intact: every record links to the one before it.",
    });
  return out;
}
