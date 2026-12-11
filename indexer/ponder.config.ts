import "dotenv/config";
import { createConfig } from "@ponder/core";
import { getAbiItem, http } from "viem";
import { defaultChain, getActiveChainId } from "@heph/shared/chains";
import { ACCOUNT_V2_FIRST_BLOCK } from "@heph/shared/config/account-v2";
import {
  burnVaultAbi,
  findContractAddress,
  fleetSubscriptionAbi,
  hephAccountAbi,
  hephAccountFactoryAbi,
  hephAccountFactoryV2Abi,
  hephAccountV2Abi,
  hephHookAbi,
  hephPaymasterAbi,
  hephRouterAbi,
  hephStakeAbi,
  machineRegistryAbi,
  passportBroadcasterAbi,
  sentinelGuardianModuleAbi,
  surplusSweeperAbi,
} from "@heph/shared/contracts";

const chainId = Number(
  process.env.CHAIN_ID ??
    (process.env.RPC_URL?.includes("127.0.0.1") || process.env.RPC_URL?.includes("localhost")
      ? 31337
      : getActiveChainId()),
);

function getContract(name: string, fallback: `0x${string}`): `0x${string}` {
  const address = findContractAddress(chainId, name);
  if (address) return address as `0x${string}`;

  // Supports staged modular deployment on mainnet (Stage 1 Core -> Stage 2 Hook & Tokenomics).
  // If the contract is not deployed in Stage 1, temporarily point it to the Dead Address so Ponder
  // still boots and indexes the contracts that are already live (MachineRegistry, Paymaster, Sweeper).
  if (chainId !== 31337 && chainId !== 46630) {
    console.warn(
      `[HEPH Ponder] Contract "${name}" is not deployed on chain ${chainId}. Using a temporary dead address until Stage 2.`,
    );
    return "0x000000000000000000000000000000000000dEaD";
  }

  // Only allow the local/testnet fallback when running on Anvil (31337) or Testnet (46630)
  const devFallback = findContractAddress(31337, name) ?? findContractAddress(46630, name);
  if (devFallback) return devFallback as `0x${string}`;

  return fallback;
}

const registryAddress = getContract(
  "MachineRegistry",
  "0x1111111111111111111111111111111111111111",
);
const accountFactoryAddress = getContract(
  "HephAccountFactory",
  "0x9999999999999999999999999999999999999999",
);
const accountFactoryV2Address = getContract(
  "HephAccountFactoryV2",
  "0xcccc000000000000000000000000000000000003",
);
const routerAddress = getContract("HephRouter", "0x2222222222222222222222222222222222222222");
const hookAddress = getContract("HephHook", "0x3333333333333333333333333333333333333333");
const stakeAddress = getContract("HephStake", "0x4444444444444444444444444444444444444444");
const burnVaultAddress = getContract("BurnVault", "0x5555555555555555555555555555555555555555");
const subscriptionAddress = getContract(
  "FleetSubscription",
  "0x6666666666666666666666666666666666666666",
);
const surplusSweeperAddress = getContract(
  "SurplusSweeper",
  "0x7777777777777777777777777777777777777777",
);
const paymasterAddress = getContract("HephPaymaster", "0x8888888888888888888888888888888888888888");
const sentinelGuardianAddress = getContract(
  "SentinelGuardianModule",
  "0xaaaa000000000000000000000000000000000001",
);
const passportBroadcasterAddress = getContract(
  "PassportBroadcaster",
  "0xbbbb000000000000000000000000000000000002",
);

const defaultStartBlock = chainId === 4663 ? 107813662 : chainId === 46630 ? 149295800 : 0;
// A zero start-block is forbidden on public chains.
// START_BLOCK must equal the deploy block on mainnet.
if (chainId !== 31337 && !process.env.START_BLOCK && defaultStartBlock === 0) {
  throw new Error(
    `[HEPH] START_BLOCK must be set explicitly (= deploy block) to index public chain ${chainId}.`,
  );
}
const startBlock = Number(process.env.START_BLOCK ?? defaultStartBlock);

// V2 accounts did not exist before this block, so their events are not searched earlier.
const accountV2StartBlock = Math.max(startBlock, ACCOUNT_V2_FIRST_BLOCK[chainId] ?? 0);

// Ensure search_path matches PONDER_SCHEMA (default: ponder) on DATABASE_URL
const ponderSchema = process.env.PONDER_SCHEMA ?? "ponder";
function getPonderConnectionString(): string {
  const base =
    process.env.DATABASE_URL ??
    `postgres://heph:heph_local_dev@localhost:5433/heph?search_path=${ponderSchema}`;
  if (!base.includes("search_path=")) {
    const separator = base.includes("?") ? "&" : "?";
    return `${base}${separator}search_path=${ponderSchema}`;
  }
  return base;
}

export default createConfig({
  database: {
    kind: "postgres",
    connectionString: getPonderConnectionString(),
  },
  networks: {
    robinhoodChain: {
      chainId,
      transport: http(
        process.env.RPC_URL ??
          (chainId === 31337
            ? "http://127.0.0.1:8545"
            : chainId === 46630
              ? "https://rpc.testnet.chain.robinhood.com"
              : "https://rpc.mainnet.chain.robinhood.com"),
        {
          retryCount: 5,
          retryDelay: 1000,
          timeout: 30_000,
        },
      ),
    },
  },
  contracts: {
    MachineRegistry: {
      network: "robinhoodChain",
      abi: machineRegistryAbi,
      address: registryAddress,
      startBlock,
    },
    HephAccount: {
      network: "robinhoodChain",
      abi: hephAccountAbi,
      // Machine accounts are created dynamically by the factory (PASS-006).
      factory: {
        address: accountFactoryAddress,
        event: getAbiItem({ abi: hephAccountFactoryAbi, name: "AccountCreated" }),
        parameter: "account",
      },
      startBlock,
    },
    HephAccountFactory: {
      network: "robinhoodChain",
      abi: hephAccountFactoryAbi,
      address: accountFactoryAddress,
      startBlock,
    },
    HephAccountV2: {
      network: "robinhoodChain",
      abi: hephAccountV2Abi,
      factory: {
        address: accountFactoryV2Address,
        event: getAbiItem({ abi: hephAccountFactoryV2Abi, name: "AccountCreated" }),
        parameter: "account",
      },
      startBlock: accountV2StartBlock,
    },
    HephAccountFactoryV2: {
      network: "robinhoodChain",
      abi: hephAccountFactoryV2Abi,
      address: accountFactoryV2Address,
      startBlock: accountV2StartBlock,
    },
    HephRouter: {
      network: "robinhoodChain",
      abi: hephRouterAbi,
      address: routerAddress,
      startBlock,
    },
    HephHook: {
      network: "robinhoodChain",
      abi: hephHookAbi,
      address: hookAddress,
      startBlock,
    },
    BurnVault: {
      network: "robinhoodChain",
      abi: burnVaultAbi,
      address: burnVaultAddress,
      startBlock,
    },
    HephStake: {
      network: "robinhoodChain",
      abi: hephStakeAbi,
      address: stakeAddress,
      startBlock,
    },
    FleetSubscription: {
      network: "robinhoodChain",
      abi: fleetSubscriptionAbi,
      address: subscriptionAddress,
      startBlock,
    },
    SurplusSweeper: {
      network: "robinhoodChain",
      abi: surplusSweeperAbi,
      address: surplusSweeperAddress,
      startBlock,
    },
    HephPaymaster: {
      network: "robinhoodChain",
      abi: hephPaymasterAbi,
      address: paymasterAddress,
      startBlock,
    },
    SentinelGuardianModule: {
      network: "robinhoodChain",
      abi: sentinelGuardianModuleAbi,
      address: sentinelGuardianAddress,
      startBlock,
    },
    PassportBroadcaster: {
      network: "robinhoodChain",
      abi: passportBroadcasterAbi,
      address: passportBroadcasterAddress,
      startBlock,
    },
  },
});
