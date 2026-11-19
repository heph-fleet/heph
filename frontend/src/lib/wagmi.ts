import { http, cookieStorage, createStorage, createConfig } from "wagmi";
import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import type { Chain, Transport } from "viem";
import {
  defaultChain,
  robinhood,
  supportedChains,
  type SupportedChainId,
} from "@heph/shared/chains";
import {
  customMetaMaskWallet,
  customPhantomWallet,
  customRabbyWallet,
  customWalletConnectWallet,
} from "./customWallets";

const transports = Object.fromEntries(
  supportedChains.map((chain: Chain) => [chain.id, http()]),
) as Record<SupportedChainId, Transport>;

// WalletConnect Cloud Project ID.
// RDA-FNT-01: when the build targets mainnet, the Project ID must be your own ·
// the public demo ID fallback is forbidden so it does not get rate-limited during the pilot.
// Dev/testnet may still use the fallback so local onboarding does not stall.
const explicitMainnetBuild = Number(process.env.NEXT_PUBLIC_CHAIN_ID || 0) === robinhood.id;
if (explicitMainnetBuild && !process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID) {
  throw new Error(
    "[HEPH] NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID is required for mainnet build (RDA-FNT-01).",
  );
}
export const walletConnectProjectId =
  process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "044601f65212332475a09bc14ceb3c34";

const connectors = connectorsForWallets(
  [
    {
      groupName: "Popular",
      wallets: [
        customMetaMaskWallet,
        customPhantomWallet,
        customRabbyWallet,
        customWalletConnectWallet,
      ],
    },
  ],
  {
    appName: "HEPH Fleet Pro",
    projectId: walletConnectProjectId,
  },
);

export const wagmiConfig = createConfig({
  connectors,
  chains: supportedChains,
  transports,
  ssr: true,
  storage: createStorage({
    storage: cookieStorage,
  }),
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}

export { defaultChain, supportedChains };
