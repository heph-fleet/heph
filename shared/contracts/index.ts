import type { Address } from "../types";
import { addresses } from "./addresses";
import { externalAddresses } from "./external";

export * from "./abis";
export { addresses, externalAddresses };

export interface HephPoolKey {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
}

/**
 * Returns the contract address on a given chain,
 * or undefined if the contract is not deployed on that chain.
 *
 * Looks in two sources (RDA-CFG-02):
 * 1. `addresses.ts` — automatically synced from Foundry broadcasts;
 * 2. `external.ts` — external addresses (USDG, PoolManager, EntryPoint, HEPH)
 *    that are maintained manually and never overwritten by sync.
 */
export function findContractAddress(
  chainId: number | undefined,
  name: string,
): Address | undefined {
  if (chainId === undefined) return undefined;
  const byChain = (addresses as Record<string, Record<string, string> | undefined>)[
    String(chainId)
  ];
  const found = byChain?.[name];
  if (found && found.startsWith("0x") && found.length === 42) {
    return found as Address;
  }
  const external = (externalAddresses as Record<string, Record<string, string> | undefined>)[
    String(chainId)
  ];
  const extFound = external?.[name];
  if (extFound && extFound.startsWith("0x") && extFound.length === 42) {
    return extFound as Address;
  }
  return undefined;
}

/**
 * Like `findContractAddress`, but throws if the address is not found.
 * Must be used on mainnet paths so misconfiguration fails hard (fail-closed)
 * instead of silently using a dummy address (RDA-BCK-01, RDA-IDX-01, RDA-SDK-01).
 */
export function requireContractAddress(chainId: number | undefined, name: string): Address {
  const found = findContractAddress(chainId, name);
  if (!found) {
    throw new Error(
      `[HEPH] SSOT address for "${name}" not found on chain ${chainId}. ` +
        `Populate shared/contracts/external.ts (external address) or run deploy + sync first.`,
    );
  }
  return found;
}

/**
 * Builds the canonical Uniswap v4 PoolKey struct for the HEPH machine pool.
 * The machine pool uses a dynamic fee (0x800000) and the HephHook hook.
 */
export function getHephPoolKey(
  chainId: number,
  tokenInAddress: Address,
  usdgAddress?: Address,
): HephPoolKey | undefined {
  const hookAddress = findContractAddress(chainId, "HephHook");
  const targetUsdg = usdgAddress ?? findContractAddress(chainId, "USDG");
  if (!hookAddress || !targetUsdg) return undefined;

  const [currency0, currency1] =
    tokenInAddress.toLowerCase() < targetUsdg.toLowerCase()
      ? [tokenInAddress, targetUsdg]
      : [targetUsdg, tokenInAddress];

  return {
    currency0,
    currency1,
    fee: 0x800000, // DYNAMIC_FEE_FLAG
    tickSpacing: 60,
    hooks: hookAddress,
  };
}
