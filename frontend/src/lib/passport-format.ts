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

/** How a machine account's session key relates to the signer recorded in the registry. */
export function sessionKeyAlignment(
  sessionKey: {
    validUntil: number | null;
    revoked: boolean;
    matchesRegistry: boolean | null;
  } | null,
  nowSec: number,
): { label: string; verified: boolean } {
  const status = (label: string) => ({ label, verified: false });
  if (!sessionKey) return status("No session key");
  if (sessionKey.revoked) return status("Revoked");
  // validUntil 0 or null means the key has no expiry.
  if (sessionKey.validUntil && sessionKey.validUntil < nowSec) return status("Expired");
  if (sessionKey.matchesRegistry === null) return status("Not checked");
  return sessionKey.matchesRegistry
    ? { label: "Verified matching signer", verified: true }
    : status("Differs from registry signer");
}

/** Daily cap left in USDG, or null when the amounts are unknown. Never below zero. */
export function formatRemainingCap(dailyCap: string, usedToday: string | null): string | null {
  if (!/^\d+$/.test(dailyCap) || usedToday === null || !/^\d+$/.test(usedToday)) return null;
  const left = BigInt(dailyCap) - BigInt(usedToday);
  const cents = (left > 0n ? left : 0n) / 10_000n;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")} USDG`;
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
  isSimulation?: boolean;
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
    enforcement: "enforced" | "not_enforced" | "account" | "unknown";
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
