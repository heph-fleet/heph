import { getExplorerBaseUrl, robinhood } from "@heph/shared/chains";
import { findContractAddress, requireContractAddress } from "@heph/shared/contracts";

/**
 * Contracts listed on the /token page.
 * Addresses are resolved from the `@heph/shared` SSOT only. Never type an address here:
 * a missing live contract throws (the build fails) instead of publishing a wrong address.
 * A planned contract without a mainnet deployment has `address: null`; the card shows no
 * address and fills in automatically once the SSOT gets the mainnet entry.
 */
export interface EcosystemContract {
  id: string;
  name: string;
  role: string;
  address: string | null;
  chainId: number;
  explorerUrl: string | null;
  status: string;
  badge: string;
  description: string;
  securityNote: string;
}

type ContractCopy = Omit<EcosystemContract, "address" | "chainId" | "explorerUrl">;

function explorerAddressUrl(chainId: number, address: string): string {
  return `${getExplorerBaseUrl(chainId)}/address/${address}`;
}

function resolveContract(
  chainId: number,
  contractName: string,
  copy: ContractCopy,
): EcosystemContract {
  const address = requireContractAddress(chainId, contractName);
  return { ...copy, address, chainId, explorerUrl: explorerAddressUrl(chainId, address) };
}

/** For contracts that may not be deployed yet: never substitutes another network's address. */
function resolvePlannedContract(
  chainId: number,
  contractName: string,
  planned: ContractCopy,
  live: Pick<ContractCopy, "status" | "badge" | "description" | "securityNote">,
): EcosystemContract {
  const address = findContractAddress(chainId, contractName);
  if (!address) return { ...planned, address: null, chainId, explorerUrl: null };
  return {
    ...planned,
    ...live,
    address,
    chainId,
    explorerUrl: explorerAddressUrl(chainId, address),
  };
}

export const ECOSYSTEM_CONTRACTS: EcosystemContract[] = [
  resolveContract(robinhood.id, "HEPH", {
    id: "token",
    name: "$HEPH Token",
    role: "Utility, Trust-Bond & Gas Fuel",
    status: "Active Mainnet (4663)",
    badge: "OWNERLESS & IMMUTABLE",
    description:
      "Standard ERC-20 token serving as the economic bond and gas currency for physical autonomous machines.",
    securityNote:
      "0.00% Transfer fee. Zero minting functions in bytecode. No pause, blacklist, or proxy admin backdoor.",
  }),
  resolveContract(robinhood.id, "MachineRegistry", {
    id: "registry",
    name: "MachineRegistry",
    role: "Hardware Identity & Talos Policy Caps",
    status: "Active Mainnet (4663)",
    badge: "HARDWARE SSOT",
    description:
      "Stores physical module identities, nonces, and hardware daily spend caps (Talos Policy).",
    securityNote:
      "Stateless verification engine. Holds zero user or token funds; verifies EIP-712 cryptographic proofs.",
  }),
  resolveContract(robinhood.id, "HephPaymaster", {
    id: "paymaster",
    name: "HephPaymaster",
    role: "ERC-4337 Gas Sponsorship Relayer",
    status: "Active Mainnet (4663)",
    badge: "ACCOUNT ABSTRACTION",
    description:
      "Sponsors native Robinhood Chain ETH gas for machines and accounts quotas in prepaid USDG balances.",
    securityNote:
      "Holds only the gas credit you deposit. Operators can reclaim unused credit, and admin actions, including withdrawals, go through a Safe.",
  }),
  resolvePlannedContract(
    robinhood.id,
    "BurnVault",
    {
      id: "burnvault",
      name: "BurnVault",
      role: "AMM Protocol Fee Buyback & Burning",
      status: "Not deployed on mainnet yet",
      badge: "STAGE 2 · PLANNED",
      description:
        "Designed to collect the 30% creator fee and 20% protocol fee from Uniswap v4 pools and burn $HEPH. Not deployed on mainnet yet.",
      securityNote:
        "Planned as a one-way sink: each burn is designed to emit the on-chain Forged(uint256 amount) event.",
    },
    {
      status: "Active Mainnet (4663)",
      badge: "DEFLATIONARY SINK",
      description:
        "Collects the 30% creator fee and 20% protocol fee from Uniswap v4 pools and burns $HEPH.",
      securityNote:
        "One-way deflationary sink. Every executed burn emits the on-chain Forged(uint256 amount) event.",
    },
  ),
];
