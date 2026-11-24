// EXTERNAL contract addresses (not HEPH deployments) per chain.
//
// This file is maintained MANUALLY and is never overwritten by
// `scripts/sync-contracts.mjs` (sync only writes `addresses.ts` from
// Foundry broadcast artifacts, which do not cover third-party tokens/infra).
//
// Before mainnet deploy, fill in `USDG`, `PoolManager`,
// `EntryPoint`, and `HEPH` with verified official addresses.
// Empty value = not configured; resolvers must fail closed on mainnet.
import type { Address } from "../types";

/**
 * Official $HEPH Token Single Source of Truth (SSOT).
 * Deployed via Pons V2 standard bonding curve template on Robinhood Chain Mainnet (Chain ID 4663).
 */
export const HEPH_TOKEN_ADDRESS: Address = "0x3B6E95B2eD4976F54Cdf551468D9c8f1E132e9a4" as Address;

export const externalAddresses: Record<string, Record<string, Address>> = {
  // Anvil Local (31337): local mock/infra for unit/e2e testing
  "31337": {
    USDG: "0x4b40a882fbdbac52e30865e5d730a996bf5805a2",
    EntryPoint: "0x0000000071727De22E5E9d8BAf0edAc6f37da032",
    HEPH: "" as Address,
  },
  // Robinhood Testnet (46630): local mock/infra, filled in after confirmation.
  "46630": {
    USDG: "0x4b40a882fbdbac52e30865e5d730a996bf5805a2",
    // Official $HEPH token from the Pons V2 launch. Fill in the Contract Address (CA) here after release.
    // Empty = not launched on Pons V2 yet (the staking UI safely enters preview/demo mode).
    HEPH: HEPH_TOKEN_ADDRESS,
    PassportBroadcaster: "0x2B92B06834B45fA131fA794266138670A880D1b8" as Address,
  },
  // Robinhood Mainnet (4663): official addresses must be filled in before deploy.
  "4663": {
    USDG: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
    EntryPoint: "0x0000000071727De22E5E9d8BAf0edAc6f37da032",
    HEPH: HEPH_TOKEN_ADDRESS,
    PassportBroadcaster: "0x2B92B06834B45fA131fA794266138670A880D1b8" as Address,
  },
  // Arbitrum Sepolia Testnet (421614)
  "421614": {
    PassportMirror: "0x892a0e4A220d93708ff82a51f8B4785f75ea9c6a" as Address,
    LayerZeroEndpointV2: "0x6EDCE65403992e310A62460808c4b910D972f10f" as Address,
  },
  // Arbitrum One Mainnet (42161)
  "42161": {
    PassportMirror: "0x892a0e4A220d93708ff82a51f8B4785f75ea9c6a" as Address,
    LayerZeroEndpointV2: "0x1a44076050125825900e736c501f859c50fE728c" as Address,
  },
  // Base Mainnet (8453)
  "8453": {
    PassportMirror: "0x892a0e4A220d93708ff82a51f8B4785f75ea9c6a" as Address,
    LayerZeroEndpointV2: "0x1a44076050125825900e736c501f859c50fE728c" as Address,
  },
};
