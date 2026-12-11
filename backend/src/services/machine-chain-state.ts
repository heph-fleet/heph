import { createPublicClient, erc20Abi, http, type Address, type Hash } from "viem";
import {
  findContractAddress,
  hephPaymasterAbi,
  machineRegistryAbi,
  surplusSweeperAbi,
} from "@heph/shared/contracts";
import { defaultChain } from "@heph/shared/chains";
import { isLocalEnvironment } from "../lib/environment";

/** What the chain says about a machine. A field is null when it could not be read. */
export interface MachineChainState {
  /** True when the machine or its whole fleet is frozen. */
  frozen: boolean | null;
  policy: { maxPerSwap: string; dailyCap: string } | null;
  balanceUsdg: string | null;
  gasCreditUsdg: string | null;
  sweeper: { reserveThresholdUsdg: string; destinationVault: string; enabled: boolean } | null;
}

export type MachineChainReader = (machine: {
  machineId: string;
  account: string;
}) => Promise<MachineChainState>;

export const UNKNOWN_CHAIN_STATE: MachineChainState = {
  frozen: null,
  policy: null,
  balanceUsdg: null,
  gasCreditUsdg: null,
  sweeper: null,
};

let readerOverride: MachineChainReader | null = null;

/** Replaces the chain reader. For tests. */
export function setMachineChainReader(reader: MachineChainReader | null): void {
  readerOverride = reader;
}

function getRpcUrl(chainId: number): string | undefined {
  if (process.env.RPC_URL) return process.env.RPC_URL;
  // Local development and tests must not reach a public network by accident.
  if (isLocalEnvironment() || chainId !== 4663) return undefined;
  return "https://rpc.mainnet.chain.robinhood.com";
}

const orNull = <T>(read: Promise<T>): Promise<T | null> => read.catch(() => null);

export const readMachineChainState: MachineChainReader = async (machine) => {
  if (readerOverride) return readerOverride(machine);

  const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
  const rpcUrl = getRpcUrl(chainId);
  const registry = findContractAddress(chainId, "MachineRegistry");
  if (!rpcUrl || !registry) return UNKNOWN_CHAIN_STATE;

  const client = createPublicClient({
    chain: defaultChain,
    transport: http(rpcUrl, { batch: true, timeout: 3_500, retryCount: 1 }),
  });
  const usdg = findContractAddress(chainId, "USDG");
  const paymaster = findContractAddress(chainId, "HephPaymaster");
  const sweeper = findContractAddress(chainId, "SurplusSweeper");
  const machineId = machine.machineId as Hash;
  const account = machine.account as Address;

  const [frozen, policy, balance, credit, sweep] = await Promise.all([
    orNull(
      client.readContract({
        address: registry,
        abi: machineRegistryAbi,
        functionName: "isFrozen",
        args: [machineId],
      }),
    ),
    orNull(
      client.readContract({
        address: registry,
        abi: machineRegistryAbi,
        functionName: "getPolicy",
        args: [machineId],
      }),
    ),
    usdg
      ? orNull(
          client.readContract({
            address: usdg,
            abi: erc20Abi,
            functionName: "balanceOf",
            args: [account],
          }),
        )
      : null,
    paymaster
      ? orNull(
          client.readContract({
            address: paymaster,
            abi: hephPaymasterAbi,
            functionName: "creditOf",
            args: [account],
          }),
        )
      : null,
    sweeper
      ? orNull(
          client.readContract({
            address: sweeper,
            abi: surplusSweeperAbi,
            functionName: "getEffectiveConfig",
            args: [machineId],
          }),
        )
      : null,
  ]);

  const spendPolicy = policy as { maxUsdgOutPerSwap: bigint; dailyUsdgOutCap: bigint } | null;
  const config = sweep ? sweep[0] : null;

  return {
    frozen: frozen === null ? null : Boolean(frozen),
    policy: spendPolicy
      ? {
          maxPerSwap: spendPolicy.maxUsdgOutPerSwap.toString(),
          dailyCap: spendPolicy.dailyUsdgOutCap.toString(),
        }
      : null,
    balanceUsdg: balance === null ? null : String(balance),
    gasCreditUsdg: credit === null ? null : String(credit),
    sweeper: config
      ? {
          reserveThresholdUsdg: config.reserveThreshold.toString(),
          destinationVault: config.destination,
          enabled: config.enabled,
        }
      : null,
  };
};
