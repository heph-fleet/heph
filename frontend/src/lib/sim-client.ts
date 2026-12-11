/**
 * Client of the public simulator API (`/v1/sim/*`). Everything shown on the page comes from
 * these responses; a failure is shown as a failure and nothing is filled in.
 */

export type SimActionName = "charge" | "hijack" | "freeze" | "pay-frozen" | "exceed-cap";

export type SimTxKind =
  "payment" | "hijack" | "freeze" | "unfreeze" | "sentinel_freeze" | "recycle";

export interface SimRecentTx {
  id: number;
  kind: SimTxKind;
  status: "sending" | "pending" | "confirmed" | "failed";
  amountUsdg: string;
  txHash: string | null;
  createdAt: string;
}

export interface SimState {
  machineId: string;
  account: string;
  charger: string;
  frozen: boolean;
  /** False while payments are only paused in the backend. Absent on an older API. */
  frozenOnchain?: boolean;
  /** Absent on an older API. */
  sentinel?: "watching" | "holding" | "rearming";
  unfreezeAt: number | null;
  balanceUsdg: string;
  spentTodayUsdg: string;
  remainingTodayUsdg: string;
  dailyCapUsdg: string;
  perTxCapUsdg: string;
  paymentUsdg: string;
  capReached: boolean;
  hijackRunning: boolean;
  recent: SimRecentTx[];
}

export type SimEventType =
  "tx" | "blocked" | "sentinel" | "frozen" | "unfrozen" | "hijack_end" | "error";

export const SIM_EVENT_TYPES: readonly SimEventType[] = [
  "tx",
  "blocked",
  "sentinel",
  "frozen",
  "unfrozen",
  "hijack_end",
  "error",
];

export interface SimEvent {
  type: SimEventType;
  message: string;
  txHash?: string;
  unfreezeAt?: number | null;
  at: number;
}

export interface SimActionResult {
  message: string;
  txHash?: string;
  blocked?: boolean;
  started?: boolean;
  unfreezeAt?: number | null;
}

export class SimRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "SimRequestError";
  }
}

export const CHAIN_BUSY = "Chain busy, try again.";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...init });
  } catch {
    throw new SimRequestError("UNREACHABLE", "The simulator cannot be reached.", 0);
  }
  const body = (await res.json().catch(() => null)) as {
    data?: T;
    error?: unknown;
    code?: string;
    retryAfterSec?: number;
  } | null;
  if (!res.ok || !body) {
    // The API answers 404 for every simulator path while the simulator is switched off.
    if (res.status === 404) {
      throw new SimRequestError("CLOSED", "The simulator is not open yet.", 404);
    }
    throw new SimRequestError(
      body?.code ?? "CHAIN_BUSY",
      typeof body?.error === "string" ? body.error : CHAIN_BUSY,
      res.status,
      body?.retryAfterSec,
    );
  }
  return (body.data ?? body) as T;
}

export const fetchSimState = (api: string) => request<SimState>(`${api}/v1/sim/state`);

export const createSimSession = (api: string, captchaToken: string) =>
  request<{ token: string; expiresAt: number }>(`${api}/v1/sim/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ captchaToken }),
  });

export const sendSimAction = (api: string, token: string, action: SimActionName) =>
  request<SimActionResult>(`${api}/v1/sim/action`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action }),
  });

/** What a failed action tells the visitor, including how long to wait. */
export function describeSimError(error: unknown): string {
  if (!(error instanceof SimRequestError)) return CHAIN_BUSY;
  if (!error.retryAfterSec) return error.message;
  return `${error.message} Try again in ${formatCountdown(error.retryAfterSec * 1000)}.`;
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** USDG has 6 decimals; amounts arrive as integer strings. */
export function formatSimUsdg(raw: string | null | undefined): string {
  if (!raw || !/^\d+$/.test(raw)) return "-";
  const value = BigInt(raw);
  const fraction = String(value % 1_000_000n)
    .padStart(6, "0")
    .replace(/0+$/, "")
    .padEnd(2, "0");
  return `${value / 1_000_000n}.${fraction} USDG`;
}

export const TX_LABELS: Record<SimTxKind, string> = {
  payment: "Payment",
  hijack: "Hijack",
  freeze: "Manual freeze",
  unfreeze: "Operator release",
  sentinel_freeze: "Sentinel freeze",
  recycle: "Funds returned",
};

export interface SimCard {
  txHash: string;
  kind: SimTxKind;
  /** True when this visitor's own action led to the transaction. */
  own: boolean;
  at: number;
}

/** The kind of transaction an event reports, or null when it carries none. */
export function eventTxKind(event: SimEvent): SimTxKind | null {
  if (!event.txHash) return null;
  if (event.type === "sentinel") return "sentinel_freeze";
  if (event.type === "frozen") return "freeze";
  if (event.type === "unfrozen") return "unfreeze";
  if (event.type !== "tx") return null;
  return event.message.startsWith("Demo funds") ? "recycle" : "payment";
}

/**
 * Adds a transaction card, newest first. The same transaction can arrive twice (the action
 * response and the live feed); it stays one card and remains the visitor's own.
 */
export function addCard(cards: SimCard[], card: SimCard, limit = 6): SimCard[] {
  const existing = cards.find((c) => c.txHash === card.txHash);
  if (existing) {
    return cards.map((c) => (c === existing ? { ...c, own: c.own || card.own } : c));
  }
  return [card, ...cards].slice(0, limit);
}

export const SENTINEL_LABELS: Record<NonNullable<SimState["sentinel"]>, string> = {
  watching: "Watching",
  holding: "Payments stopped",
  rearming: "Re-arming",
};

/** One line of the live activity list: also refused attempts, which have no transaction. */
export interface SimActivity {
  at: number;
  text: string;
  tone: "ok" | "bad" | "info";
  txHash?: string;
}

/**
 * Adds a line, newest first. The action response and the live feed report the same event, so a
 * repeat is not listed twice; it only adds the transaction the first report did not have. Two
 * payments with their own transactions both stay.
 */
export function addActivity(list: SimActivity[], entry: SimActivity, limit = 8): SimActivity[] {
  const repeat = list.find(
    (item) =>
      (entry.txHash !== undefined && item.txHash === entry.txHash) ||
      (item.text === entry.text &&
        Math.abs(entry.at - item.at) < 4_000 &&
        (item.txHash === undefined || entry.txHash === undefined)),
  );
  if (!repeat) return [entry, ...list].slice(0, limit);
  if (repeat.txHash !== undefined || entry.txHash === undefined) return list;
  return list.map((item) => (item === repeat ? { ...item, txHash: entry.txHash } : item));
}

export function formatAgo(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 5) return "now";
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  return `${Math.floor(seconds / 3600)}h ago`;
}

export const shortHash = (hash: string) => `${hash.slice(0, 8)}…${hash.slice(-4)}`;

export interface SimLink {
  label: "Live" | "Connecting" | "Not open yet" | "Unavailable";
  /** Colour of the status light: green only while the simulator answers. */
  light: "active" | "warning" | "demo" | "danger";
}

/** How the page stands with the simulator, for the status strip. */
export function simLink(online: boolean, pending: boolean, closed: boolean): SimLink {
  if (online) return { label: "Live", light: "active" };
  if (pending) return { label: "Connecting", light: "warning" };
  if (closed) return { label: "Not open yet", light: "demo" };
  return { label: "Unavailable", light: "danger" };
}

/** Share of today's cap already used, 0 to 100, for the cap bar. */
export function capUsedPercent(spent: string | undefined, cap: string | undefined): number {
  if (!spent || !cap || !/^\d+$/.test(spent) || !/^\d+$/.test(cap) || BigInt(cap) === 0n) return 0;
  const percent = Number((BigInt(spent) * 1000n) / BigInt(cap)) / 10;
  return Math.min(100, percent);
}

/** Text for the "Share on X" button. It claims "I" only for the visitor's own actions. */
export function shareText(card: SimCard, txUrl: string): string {
  const own: Partial<Record<SimTxKind, string>> = {
    payment: "I just made a robot pay onchain on @heph_ai",
    sentinel_freeze: "I just hijacked a robot on @heph_ai and Sentinel froze it onchain",
    freeze: "I just pulled the brake on a robot on @heph_ai",
  };
  const seen: Record<SimTxKind, string> = {
    payment: "A robot just paid onchain on @heph_ai",
    hijack: "A robot was hijacked on @heph_ai",
    sentinel_freeze: "Sentinel just froze a hijacked robot onchain on @heph_ai",
    freeze: "A robot was just frozen onchain on @heph_ai",
    unfreeze: "The operator released a frozen robot onchain on @heph_ai",
    recycle: "Demo funds returned to a robot onchain on @heph_ai",
  };
  return `${(card.own && own[card.kind]) || seen[card.kind]}: ${txUrl}`;
}

export const shareUrl = (text: string) =>
  `https://x.com/intent/post?text=${encodeURIComponent(text)}`;
