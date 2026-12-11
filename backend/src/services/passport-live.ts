/**
 * RPC adapter (viem) for `LiveReader`: freeze status, balance, and daily usage are read
 * directly from the chain, not from the indexer. Contract addresses come only from the `@heph/shared` SSOT.
 */
import { createPublicClient, erc20Abi, http, type Address, type Hex } from "viem";
import { getActiveChain } from "@heph/shared/chains";
import {
  findContractAddress,
  hephAccountV2Abi,
  hephAccountV3Abi,
  hephPaymasterAbi,
  machineRegistryAbi,
} from "@heph/shared/contracts";
import type { LiveReader } from "./passport";
import { readOwnLimits } from "./account-limits";

const ZERO = "0x0000000000000000000000000000000000000000";
const DAY_SEC = 86_400;

export function createViemLiveReader(rpcUrl: string | undefined): LiveReader | null {
  if (!rpcUrl) return null;
  const chain = getActiveChain();
  const registry = findContractAddress(chain.id, "MachineRegistry");
  const usdg = findContractAddress(chain.id, "USDG");
  const paymaster = findContractAddress(chain.id, "HephPaymaster");
  if (!registry || !usdg || !paymaster) return null; // incomplete configuration: honestly "not live"

  const client = createPublicClient({
    chain,
    transport: http(rpcUrl, { timeout: 8_000, retryCount: 1 }),
  });

  return {
    chainId: chain.id,
    async read(machineId, account, operator, nowSec) {
      const rpcChainId = await client.getChainId();
      if (rpcChainId !== chain.id) {
        // Returned as-is; the service compares and rejects (CHAIN_MISMATCH).
        return {
          chainId: rpcChainId,
          machineFrozen: false,
          fleetFrozen: false,
          usdgBalance: "0",
          gasPrepaidUsdg: "0",
          accountDeployed: false,
          usedTodayUsdg: "0",
          hookActive: false,
        };
      }
      const id = machineId as Hex;
      const day = BigInt(Math.floor(nowSec / DAY_SEC));
      const [frozenAny, fleetFrozen, hook, usedToday, balance, credit, code, agent, own] =
        await Promise.all([
          client.readContract({
            address: registry,
            abi: machineRegistryAbi,
            functionName: "isFrozen",
            args: [id],
          }),
          client.readContract({
            address: registry,
            abi: machineRegistryAbi,
            functionName: "fleetFrozenOf",
            args: [operator as Address],
          }),
          client.readContract({ address: registry, abi: machineRegistryAbi, functionName: "hook" }),
          client.readContract({
            address: registry,
            abi: machineRegistryAbi,
            functionName: "dailySpent",
            args: [id, BigInt(Math.floor(nowSec / DAY_SEC))],
          }),
          client.readContract({
            address: usdg,
            abi: erc20Abi,
            functionName: "balanceOf",
            args: [account as Address],
          }),
          client.readContract({
            address: paymaster,
            abi: hephPaymasterAbi,
            functionName: "creditOf",
            args: [account as Address],
          }),
          client.getCode({ address: account as Address }),
          // Metadata is not worth losing the live status over.
          client
            .readContract({
              address: registry,
              abi: machineRegistryAbi,
              functionName: "getAgent",
              args: [id],
            })
            .catch(() => null),
          // Only a capped account has these; for any other account the reads fail.
          readOwnLimits(
            (version, functionName, args) =>
              client.readContract({
                address: account as Address,
                abi: version === "v2" ? hephAccountV2Abi : hephAccountV3Abi,
                functionName,
                args,
              } as any),
            day,
          ),
        ]);
      const fleet = Boolean(fleetFrozen);
      return {
        chainId: rpcChainId,
        // isFrozen = frozen || fleetFrozen, so machine level = isFrozen && !fleet.
        // When both are active, fleetFrozen wins in the display and machineFrozen is not known
        // separately; this is documented as a limitation.
        machineFrozen: Boolean(frozenAny) && !fleet,
        fleetFrozen: fleet,
        usdgBalance: balance.toString(),
        gasPrepaidUsdg: credit.toString(),
        accountDeployed: Boolean(code && code !== "0x"),
        usedTodayUsdg: usedToday.toString(),
        hookActive: String(hook).toLowerCase() !== ZERO,
        agentUri: agent ? agent[2] : null,
        accountLimits: own,
      };
    },
  };
}
