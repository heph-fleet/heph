/**
 * Pure Passport functions (no Next/server imports) so they are easy to test.
 * Alias/ID rules must match backend/src/services/passport.ts (BYTES32_RE, ALIAS_RE).
 */
const ID_RE = /^(0x[0-9a-fA-F]{64}|0x[0-9a-fA-F]{40}|[a-z][a-z0-9-]{0,39})$/;

export function isValidPassportId(id: string): boolean {
  return ID_RE.test(id);
}

/** Raw 6-decimal USDG -> "$12.34" without floating point. */
export function formatUsdg(raw: string | null): string {
  if (raw === null || !/^\d+$/.test(raw)) return "n/a";
  const v = BigInt(raw);
  const whole = v / 1_000_000n;
  const cents = (v % 1_000_000n) / 10_000n;
  return `$${whole.toLocaleString("en-US")}.${cents.toString().padStart(2, "0")}`;
}

export function shortHex(hex: string): string {
  return hex.length > 14 ? `${hex.slice(0, 8)}…${hex.slice(-6)}` : hex;
}

export function formatUtc(sec: number): string {
  return `${new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export interface PassportHistoryEntry {
  kind: string;
  actor: string | null;
  maxUsdgOutPerSwap: string | null;
  dailyUsdgOutCap: string | null;
  enabled: boolean | null;
  detail: string | null;
  txHash: string;
  blockTimestamp: string;
}

export interface PassportData {
  machineId: string;
  machineIdOnchain: string;
  alias: string | null;
  label: string | null;
  isReference: boolean;
  isCommunity?: boolean;
  operator: string;
  smartAccount: { address: string; deployed: boolean | null };
  keyType: "software-unattested" | "hardware-attested";
  signer: string;
  sessionKey: {
    address: string | null;
    validUntil: number | null;
    revoked: boolean;
    matchesRegistry: boolean | null;
  } | null;
  attestation: { hash: string | null; valid: boolean };
  registeredAt: { timestamp: number; txHash: string };
  policy: {
    dailyCapUsdg: string;
    perTxCapUsdg: string;
    usedTodayUsdg: string | null;
    resetsAt: number;
    declared: boolean;
    enforcement: "enforced" | "not_enforced" | "unknown";
  };
  status: {
    machineFrozen: boolean;
    fleetFrozen: boolean;
    source: "rpc" | "indexer";
    sentinelHeld?: boolean;
    frozenBySentinel?: boolean;
    sentinelReasonCode?: string | null;
  };
  balances: { usdg: string | null; gasPrepaidUsdg: string | null };
  tier: string;
  violations: number;
  history: PassportHistoryEntry[];
  chainId: number;
  live: boolean;
  updatedAt: number;
}

export interface PassportActivityItem {
  id: string;
  kind: string;
  timestamp: number;
  txHash: string;
  amountUsdg: string | null;
  counterparty: string | null;
  actor: string | null;
  note: string | null;
}
