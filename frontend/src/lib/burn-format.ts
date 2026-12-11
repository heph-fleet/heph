/** Formatting for on-chain $HEPH burn figures (raw 18-decimal integers). */

const DECIMALS = 10n ** 18n;

/** Whole tokens as a number, for the animated total. */
export function wholeHeph(raw: string | null | undefined): number {
  if (!raw || !/^\d+$/.test(raw)) return 0;
  return Number(BigInt(raw) / DECIMALS);
}

/** "154,522.41" (truncated, never rounded up); "n/a" for missing or malformed values. */
export function formatHeph(raw: string | null | undefined): string {
  if (!raw || !/^\d+$/.test(raw)) return "n/a";
  const value = BigInt(raw);
  const whole = (value / DECIMALS).toLocaleString("en-US");
  const cents = (value % DECIMALS) / 10n ** 16n;
  return cents === 0n ? whole : `${whole}.${cents.toString().padStart(2, "0")}`;
}

export function burnSourceLabel(source: string): string {
  return source === "burnvault" ? "BurnVault" : "Direct burn";
}
