/**
 * Per chain, a block before which no `HephAccountV2` can exist: the contracts were not
 * deployed there on 1 Dec 2026. The indexer reads V2 events from here, so that adding them
 * does not read the whole history again.
 */
export const ACCOUNT_V2_FIRST_BLOCK: Readonly<Record<number, number>> = {
  4663: 127_400_000,
  46630: 159_800_000,
};
