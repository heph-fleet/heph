// EXTERNAL contract addresses (not HEPH deployments) per chain.
//
// This file is maintained MANUALLY and is never overwritten by
// `scripts/sync-contracts.mjs` (sync only writes `addresses.ts` from
// Foundry broadcast artifacts, which do not cover third-party tokens/infra).
//
// RDA-CFG-02: before mainnet deploy, fill in `USDG`, `PoolManager`,
// `EntryPoint`, and `HEPH` with verified official addresses.
// Empty value = not configured; resolvers must fail closed on mainnet.
import type { Address } from "../types";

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
    HEPH: "" as Address,
  },
  // Robinhood Mainnet (4663): official addresses must be filled in before deploy.
  "4663": {
    USDG: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
    EntryPoint: "0x0000000071727De22E5E9d8BAf0edAc6f37da032",
    HEPH: "" as Address,
  },
};
