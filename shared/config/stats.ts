/**
 * Settings for the public stats page and `/v1/stats`.
 *
 * Rules:
 * - A test transaction is listed here with a reason; it is never removed from the data silently.
 * - The team wallet address is public (it is named in the team's Sigil Kept promise).
 */

export interface ExcludedTx {
  tx: `0x${string}`;
  reason: string;
  /** Stat keys this exclusion applies to. */
  keys: readonly string[];
}

export const EXCLUDED_TXS: readonly ExcludedTx[] = [
  {
    tx: "0x79fadd940f81270a813ae39bbc91579c7b50b31a804853acf22780c531757213",
    reason:
      "Machine registered by the deployer wallet on 7 Nov 2026, before the reference machines and outside the indexer's range",
    keys: ["machines.registered"],
  },
  {
    tx: "0x290bb7b4b8cb0517a013b328c27b835ecd0a7d353e58917613209052adf30917",
    reason: "Rehearsal of the Bazaar demo video, before the recording",
    keys: ["bazaar.paymentsRefused", "bazaar.usdgLeaked"],
  },
  {
    tx: "0x83ecd2b5b7431545eae5c7c45d76f419fd4f5ae99ac8e62aede84051f5c1489c",
    reason: "Rehearsal of the Bazaar demo video, before the recording",
    keys: ["bazaar.paymentsRefused", "bazaar.usdgLeaked"],
  },
  {
    tx: "0x9e2207845397faf7256b770ec67cd759ffd516d1ae139a06b5cf2356a00d086d",
    reason: "Rehearsal of the Bazaar demo video, before the recording",
    keys: ["bazaar.machinePurchases", "bazaar.usdgSpent"],
  },
];

export type RefusalReason = "over_limit" | "wrong_address" | "frozen";

export const REFUSAL_LABEL: Record<RefusalReason, string> = {
  over_limit: "Above the limit",
  wrong_address: "Address not allowed",
  frozen: "Machine frozen",
};

/**
 * Payment attempts a machine account refused that reached the chain as failed transactions.
 * Each one is checked against the chain before it is counted; the reason is the one HEPH
 * recorded when it sent the attempt. An attempt a bundler stopped before sending leaves no
 * transaction, so it is not here.
 */
export const REFUSED_ATTEMPTS: readonly { tx: `0x${string}`; reason: RefusalReason }[] = [
  {
    tx: "0x4549ceba1ac9b94964eb9fa768f11821dee3c595c38e891a460945a381f4a188",
    reason: "over_limit",
  },
  {
    tx: "0x30c5a8011445f7226a46c19862da4cb0d4d5febd15c0bdad5e878f8853a1135d",
    reason: "frozen",
  },
  {
    tx: "0x290bb7b4b8cb0517a013b328c27b835ecd0a7d353e58917613209052adf30917",
    reason: "over_limit",
  },
  {
    tx: "0x83ecd2b5b7431545eae5c7c45d76f419fd4f5ae99ac8e62aede84051f5c1489c",
    reason: "frozen",
  },
];

/** The HEPH team wallet named in the team's promise on Sigil Kept. */
export const TEAM_WALLET = "0xfd05eab4312cca223da26eaec418319e7864e56c" as const;

/** The promise Sigil checks against the chain: the wallet keeps at least this much $HEPH. */
export const TEAM_WALLET_PROMISE = {
  minHeph: 5_000_000,
  until: "2028-01-05",
  checkedBy: "Sigil Kept",
  checkedEvery: "hourly",
  /** The token page on Sigil Kept is this base plus the token address. */
  keptUrl: "https://sigilvault.fun/kept/",
} as const;

/** A hijack counts as stopped when Sentinel freezes the simulator within this window. */
export const HIJACK_STOP_WINDOW_SEC = 600;
