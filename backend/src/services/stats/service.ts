/**
 * Computes the public figures, keeps them for a short time, and serves the lists behind them.
 * A figure that cannot be read is reported as unavailable with the time it last worked; the old
 * value is never shown as if it were new.
 */
import { EXCLUDED_TXS } from "@heph/shared/config/stats";
import { DEFINITIONS, type DefinitionContext, type Definition } from "./definitions";
import type {
  HistoryPoint,
  StatEntry,
  StatItem,
  StatResult,
  StatsSnapshot,
  StatValue,
} from "./types";

const TEN_MINUTES = 10 * 60_000;
const DAY = 86_400;

export interface StatsServiceDeps extends Omit<DefinitionContext, "nowSec"> {
  /** Where the lists behind the figures are served, without a trailing slash. */
  sourceBase(): string;
  now?: () => number;
  ttlMs?: number;
  definitions?: Definition[];
}

interface Computed {
  value: StatValue;
  at: number;
  block: number;
}

export function createStatsService(deps: StatsServiceDeps) {
  const now = deps.now ?? Date.now;
  const ttl = deps.ttlMs ?? TEN_MINUTES;
  const definitions = deps.definitions ?? DEFINITIONS;
  const good = new Map<string, Computed>();
  let snapshotAt = 0;
  let snapshot: StatsSnapshot | null = null;
  let refreshing: Promise<StatsSnapshot> | null = null;

  async function refresh(): Promise<StatsSnapshot> {
    const startedAt = now();
    let block: number | null = null;
    try {
      block = (await deps.sources.head()).block;
    } catch {
      block = null;
    }
    const ctx: DefinitionContext = { ...deps, nowSec: Math.floor(startedAt / 1000) };
    const stats: StatResult[] = await Promise.all(
      definitions.map(async (def): Promise<StatResult> => {
        if (block !== null) {
          try {
            const value = await def.compute(ctx);
            good.set(def.key, { value, at: startedAt, block });
            return toEntry(def, good.get(def.key)!);
          } catch (error) {
            console.error(`[stats] ${def.key} unavailable:`, (error as Error).message);
          }
        }
        const last = good.get(def.key);
        return {
          key: def.key,
          label: def.label,
          category: def.category,
          status: "unavailable",
          lastSuccessAt: last ? new Date(last.at).toISOString() : null,
        };
      }),
    );
    snapshot = { asOf: new Date(startedAt).toISOString(), block, stats };
    snapshotAt = startedAt;
    return snapshot;
  }

  function toEntry(def: Definition, computed: Computed): StatEntry {
    const { value } = computed;
    return {
      key: def.key,
      label: def.label,
      category: def.category,
      status: "ok",
      value: value.value,
      unit: value.unit,
      asOf: new Date(computed.at).toISOString(),
      block: computed.block,
      source: `${deps.sourceBase()}/v1/stats/${def.key}/items`,
      ...(value.breakdown ? { breakdown: value.breakdown } : {}),
      excluded: EXCLUDED_TXS.filter((e) => e.keys.includes(def.key)).map(({ tx, reason }) => ({
        tx,
        reason,
      })),
      ...(value.note ? { note: value.note } : {}),
      hasHistory: def.hasHistory === true,
    };
  }

  async function current(): Promise<StatsSnapshot> {
    if (snapshot && now() - snapshotAt < ttl) return snapshot;
    refreshing ??= refresh().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  return {
    keys: () => definitions.map((def) => def.key),

    snapshot: current,

    /** The list behind one figure, newest first; `null` for an unknown key. */
    async items(key: string, offset: number, limit: number) {
      if (!definitions.some((def) => def.key === key)) return null;
      const snap = await current();
      const result = snap.stats.find((stat) => stat.key === key);
      const computed = good.get(key);
      if (!result || result.status !== "ok" || !computed) return { unavailable: true as const };
      const all = computed.value.items;
      return {
        unavailable: false as const,
        total: all.length,
        offset,
        limit,
        asOf: result.asOf,
        block: result.block,
        items: all.slice(offset, offset + limit),
      };
    },

    /** Cumulative total per UTC day, from the first item to today. */
    async history(key: string): Promise<HistoryPoint[] | null | "unavailable"> {
      const def = definitions.find((d) => d.key === key);
      if (!def?.hasHistory) return null;
      const snap = await current();
      const result = snap.stats.find((stat) => stat.key === key);
      const computed = good.get(key);
      if (!result || result.status !== "ok" || !computed) return "unavailable";
      return dailySeries(computed.value.items, Math.floor(now() / 1000));
    },
  };
}

export function dailySeries(items: StatItem[], nowSec: number): HistoryPoint[] {
  const timed = items.filter((item) => item.timestamp !== null);
  if (timed.length === 0) return [];
  const perDay = new Map<number, number>();
  for (const item of timed) {
    const day = Math.floor(item.timestamp! / DAY);
    perDay.set(day, (perDay.get(day) ?? 0) + (item.weight ?? 1));
  }
  const first = Math.min(...perDay.keys());
  const last = Math.floor(nowSec / DAY);
  const points: HistoryPoint[] = [];
  let total = 0;
  for (let day = first; day <= last; day++) {
    total += perDay.get(day) ?? 0;
    points.push({ day: new Date(day * DAY * 1000).toISOString().slice(0, 10), value: total });
  }
  return points;
}
