import { robinhood, robinhoodTestnet } from "viem/chains";

export { robinhood, robinhoodTestnet };

/**
 * List of chains supported by the application.
 * Adding a chain = adding one entry here. No other changes are needed
 * in React components or in lib/wagmi.ts.
 */
export const supportedChains = [robinhood, robinhoodTestnet] as const;

/** Default chain for production and development (Robinhood Mainnet 4663). */
export const defaultChain = robinhood;

export type SupportedChain = (typeof supportedChains)[number];
export type SupportedChainId = SupportedChain["id"];

/**
 * Returns the active Chain configuration based on environment variables (CHAIN_ID / NEXT_PUBLIC_CHAIN_ID).
 * Safely falls back to defaultChain (robinhood 4663) if unset.
 */
export function getActiveChain(explicitChainId?: number): SupportedChain {
  const envId =
    typeof process !== "undefined"
      ? Number(process.env.CHAIN_ID || process.env.NEXT_PUBLIC_CHAIN_ID || 0)
      : 0;
  const targetId = explicitChainId || envId || defaultChain.id;
  return (
    supportedChains.find((c) => c.id === targetId) ??
    (targetId === robinhoodTestnet.id ? robinhoodTestnet : defaultChain)
  );
}

/** Explorer fallback when the viem definition does not include blockExplorers (SSOT). */
const EXPLORER_FALLBACK: Record<number, string> = {
  4663: "https://robinhoodchain.blockscout.com",
  46630: "https://explorer.testnet.chain.robinhood.com",
};

/** Explorers of chains HEPH only reads from; they are not selectable app chains. */
const EXTERNAL_EXPLORERS: Record<number, string> = {
  42161: "https://arbiscan.io",
};

/**
 * Explorer base URL (without trailing slash) for the active chain or a specific chain.
 * The only place explorer URLs are defined; components must not hardcode them.
 */
export function getExplorerBaseUrl(explicitChainId?: number): string {
  const external = explicitChainId ? EXTERNAL_EXPLORERS[explicitChainId] : undefined;
  if (external) return external;
  const chain = getActiveChain(explicitChainId);
  const url =
    chain.blockExplorers?.default.url ?? EXPLORER_FALLBACK[chain.id] ?? EXPLORER_FALLBACK[4663];
  return url.replace(/\/+$/, "");
}

/** Returns the active chain ID. */
export function getActiveChainId(explicitChainId?: number): SupportedChainId {
  return getActiveChain(explicitChainId).id;
}

/**
 * True for public chains (neither local Anvil 31337 nor testnet 46630).
 * Used for fail-closed behavior: on public chains, a missing address must
 * throw an error instead of using a dummy.
 */
export function isPublicChainId(chainId: number | undefined): boolean {
  return chainId !== undefined && chainId !== 31337 && chainId !== defaultChain.id;
}

/**
 * LayerZero V2 Endpoint IDs (EIDs) Single Source of Truth (SSOT).
 * Do NOT confuse EIDs with Chain IDs!
 */
export const LAYERZERO_EIDS = {
  // Robinhood Chain
  ROBINHOOD_MAINNET: 30416,
  ROBINHOOD_TESTNET: 40300,
  // Arbitrum
  ARBITRUM_ONE: 30110,
  ARBITRUM_SEPOLIA: 40231,
  // Base
  BASE_MAINNET: 30184,
  BASE_SEPOLIA: 40245,
} as const;

export const LAYERZERO_ENDPOINTS = {
  ROBINHOOD_MAINNET: "0x6F475642a6e85809B1c36Fa62763669b1b48DD5B",
  ROBINHOOD_TESTNET: "0x6EDCE65403992e310A62460808c4b910D972f10f",
  ARBITRUM_ONE: "0x1a44076050125825900e736c501f859c50fE728c",
  ARBITRUM_SEPOLIA: "0x6EDCE65403992e310A62460808c4b910D972f10f",
} as const;

export type LayerZeroEid = (typeof LAYERZERO_EIDS)[keyof typeof LAYERZERO_EIDS];

export function getLayerZeroEid(chainId: number): number | undefined {
  switch (chainId) {
    case 4663:
      return LAYERZERO_EIDS.ROBINHOOD_MAINNET;
    case 46630:
      return LAYERZERO_EIDS.ROBINHOOD_TESTNET;
    case 42161:
      return LAYERZERO_EIDS.ARBITRUM_ONE;
    case 421614:
      return LAYERZERO_EIDS.ARBITRUM_SEPOLIA;
    case 8453:
      return LAYERZERO_EIDS.BASE_MAINNET;
    case 84532:
      return LAYERZERO_EIDS.BASE_SEPOLIA;
    default:
      return undefined;
  }
}
