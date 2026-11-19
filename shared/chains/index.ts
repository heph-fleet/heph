import { robinhood, robinhoodTestnet } from "viem/chains";

export { robinhood, robinhoodTestnet };

/**
 * List of chains supported by the application.
 * Adding a chain = adding one entry here. No other changes are needed
 * in React components or in lib/wagmi.ts.
 */
export const supportedChains = [robinhoodTestnet, robinhood] as const;

/** Default chain for development. */
export const defaultChain = robinhoodTestnet;

export type SupportedChain = (typeof supportedChains)[number];
export type SupportedChainId = SupportedChain["id"];

/**
 * Returns the active Chain configuration based on environment variables (CHAIN_ID / NEXT_PUBLIC_CHAIN_ID).
 * Safely falls back to defaultChain (robinhoodTestnet) if unset.
 */
export function getActiveChain(explicitChainId?: number): SupportedChain {
  const envId =
    typeof process !== "undefined"
      ? Number(process.env.CHAIN_ID || process.env.NEXT_PUBLIC_CHAIN_ID || 0)
      : 0;
  const targetId = explicitChainId || envId || defaultChain.id;
  return (
    supportedChains.find((c) => c.id === targetId) ??
    (targetId === robinhood.id ? robinhood : defaultChain)
  );
}

/** Explorer fallback when the viem definition does not include blockExplorers (SSOT). */
const EXPLORER_FALLBACK: Record<number, string> = {
  4663: "https://robinhoodchain.blockscout.com",
  46630: "https://explorer.testnet.chain.robinhood.com",
};

/**
 * Explorer base URL (without trailing slash) for the active chain or a specific chain.
 * The only place explorer URLs are defined; components must not hardcode them.
 */
export function getExplorerBaseUrl(explicitChainId?: number): string {
  const chain = getActiveChain(explicitChainId);
  const url =
    chain.blockExplorers?.default.url ?? EXPLORER_FALLBACK[chain.id] ?? EXPLORER_FALLBACK[46630];
  return url.replace(/\/+$/, "");
}

/** Returns the active chain ID. */
export function getActiveChainId(explicitChainId?: number): SupportedChainId {
  return getActiveChain(explicitChainId).id;
}

/**
 * True for public chains (neither local Anvil 31337 nor testnet 46630).
 * Used for fail-closed behavior: on public chains, a missing address must
 * throw an error instead of using a dummy (RDA-CFG-01).
 */
export function isPublicChainId(chainId: number | undefined): boolean {
  return chainId !== undefined && chainId !== 31337 && chainId !== defaultChain.id;
}
