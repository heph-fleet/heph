/**
 * Per chain, the block in which `HephAccountFactoryV3` was deployed. No `HephAccountV3` made
 * by that factory can exist before it.
 */
export const ACCOUNT_V3_FIRST_BLOCK: Readonly<Record<number, number>> = {
  4663: 129_482_923,
};
