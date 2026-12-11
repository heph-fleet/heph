/** Shapes of the public stats figures. Every figure has a source list, a time and a block. */

export type MachineKind = "reference" | "simulation" | "thirdParty";

export type StatUnit = "count" | "usdg" | "heph" | "days" | "seconds" | "text";

export type StatCategory =
  "machines" | "bazaar" | "safety" | "memory" | "simulator" | "ships" | "token";

/** One thing behind a figure: a transaction, a record, a machine or an epoch. */
export interface StatItem {
  id: string;
  label: string;
  /** Epoch seconds, when the item has a time. */
  timestamp: number | null;
  machineId?: string;
  kind?: MachineKind;
  txHash?: string;
  /** Where to check it: Blockscout for a transaction, the site for a machine. */
  url: string;
  /** How much the item adds to a daily total; 1 when absent. */
  weight?: number;
}

export type Breakdown = Partial<Record<MachineKind, number | string>>;

export interface StatValue {
  value: number | string;
  unit: StatUnit;
  items: StatItem[];
  breakdown?: Breakdown;
  /** A note on what the figure covers, shown with it. */
  note?: string;
}

export interface StatEntry {
  key: string;
  label: string;
  category: StatCategory;
  status: "ok";
  value: number | string;
  unit: StatUnit;
  /** ISO time the figure was computed. */
  asOf: string;
  /** Last chain block read for it. */
  block: number;
  /** Where the list behind the figure is served. */
  source: string;
  breakdown?: Breakdown;
  excluded: { tx: string; reason: string }[];
  note?: string;
  /** Whether `/v1/stats/history` has a daily series for it. */
  hasHistory: boolean;
}

/** A figure that could not be read: no value is given, only when it last worked. */
export interface StatUnavailable {
  key: string;
  label: string;
  category: StatCategory;
  status: "unavailable";
  lastSuccessAt: string | null;
}

export type StatResult = StatEntry | StatUnavailable;

export interface StatsSnapshot {
  asOf: string;
  block: number | null;
  stats: StatResult[];
}

export interface HistoryPoint {
  /** UTC day, YYYY-MM-DD. */
  day: string;
  /** Cumulative total at the end of that day. */
  value: number;
}
