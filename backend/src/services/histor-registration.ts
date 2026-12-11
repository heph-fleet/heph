import { parseWitnessKeyFromAgentUri } from "@heph/anamnesis";
import { getActiveChain } from "@heph/shared/chains";
import { machineRegistryAbi } from "@heph/shared/contracts";
import {
  createPublicClient,
  decodeEventLog,
  http,
  TransactionReceiptNotFoundError,
  type Address,
  type Hex,
} from "viem";

/** The few chain reads needed to verify a registration. Everything comes from the chain. */
export interface WitnessChainReader {
  getChainId(): Promise<number>;
  /** null when the transaction is unknown or not mined yet. */
  getReceipt(txHash: Hex): Promise<{
    status: "success" | "reverted";
    blockNumber: bigint;
    logs: ReadonlyArray<{ address: Address; topics: Hex[]; data: Hex }>;
  } | null>;
  getBlockTimestamp(blockNumber: bigint): Promise<number>;
  /** The agent URI currently stored in MachineRegistry. */
  getAgentUri(machineId: Hex): Promise<string>;
  getMachineKeys(machineId: Hex): Promise<{ operator: Address; signer: Address; account: Address }>;
}

export type RegistrationErrorCode =
  | "TX_NOT_FOUND"
  | "TX_FAILED"
  | "NOT_A_REGISTRATION"
  | "NO_WITNESS_KEY_IN_URI"
  | "REGISTRATION_SUPERSEDED"
  | "WITNESS_KEY_NOT_SEPARATE"
  | "CHAIN_MISMATCH";

export type RegistrationVerdict =
  | {
      ok: true;
      witnessAddress: Address;
      registeredBlock: number;
      registeredAt: number;
    }
  | { ok: false; status: 400 | 404 | 409 | 503; code: RegistrationErrorCode; message: string };

function fail(
  status: 400 | 404 | 409 | 503,
  code: RegistrationErrorCode,
  message: string,
): RegistrationVerdict {
  return { ok: false, status, code, message };
}

/**
 * Verifies that `txHash` is the operator's current witness key registration for `machineId`.
 * Authorization comes from the contract: only the machine operator can emit these events.
 */
export async function verifyWitnessRegistration(params: {
  chain: WitnessChainReader;
  chainId: number;
  machineRegistry: Address;
  machineId: Hex;
  txHash: Hex;
}): Promise<RegistrationVerdict> {
  const { chain } = params;
  const machineId = params.machineId.toLowerCase() as Hex;

  if ((await chain.getChainId()) !== params.chainId) {
    return fail(503, "CHAIN_MISMATCH", "The RPC endpoint serves a different chain");
  }

  const receipt = await chain.getReceipt(params.txHash);
  if (!receipt) return fail(404, "TX_NOT_FOUND", "Transaction not found or not mined yet");
  if (receipt.status !== "success") return fail(400, "TX_FAILED", "Transaction reverted");

  // The last matching event wins when one transaction updates the machine more than once.
  let eventUri: string | null = null;
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== params.machineRegistry.toLowerCase()) continue;
    try {
      const event = decodeEventLog({
        abi: machineRegistryAbi,
        topics: log.topics as [Hex, ...Hex[]],
        data: log.data,
      });
      if (event.eventName !== "AgentUriUpdated" && event.eventName !== "AgentRegistered") continue;
      const args = event.args as { agentId: Hex; newUri?: string; agentUri?: string };
      if (args.agentId.toLowerCase() !== machineId) continue;
      eventUri = args.newUri ?? args.agentUri ?? null;
    } catch {
      // Not a MachineRegistry event known to this ABI.
    }
  }
  if (eventUri === null) {
    return fail(
      400,
      "NOT_A_REGISTRATION",
      "Transaction does not set the agent URI of this machine in MachineRegistry",
    );
  }

  const witnessAddress = parseWitnessKeyFromAgentUri(eventUri);
  if (!witnessAddress) {
    return fail(
      400,
      "NO_WITNESS_KEY_IN_URI",
      "Agent URI must be a data: JSON URI containing heph.witnessKey",
    );
  }

  // Prevents replaying an old transaction to reinstate a rotated (possibly compromised) key.
  const currentKey = parseWitnessKeyFromAgentUri(await chain.getAgentUri(machineId));
  if (currentKey !== witnessAddress) {
    return fail(
      409,
      "REGISTRATION_SUPERSEDED",
      "The witness key in this transaction is no longer the one stored on-chain",
    );
  }

  const keys = await chain.getMachineKeys(machineId);
  if ([keys.operator, keys.signer, keys.account].some((a) => a.toLowerCase() === witnessAddress)) {
    return fail(
      400,
      "WITNESS_KEY_NOT_SEPARATE",
      "The witness key must differ from the operator, session and machine account keys",
    );
  }

  return {
    ok: true,
    witnessAddress,
    registeredBlock: Number(receipt.blockNumber),
    registeredAt: await chain.getBlockTimestamp(receipt.blockNumber),
  };
}

export function createRpcWitnessChainReader(params: {
  rpcUrl: string;
  chainId: number;
  machineRegistry: Address;
}): WitnessChainReader {
  const client = createPublicClient({
    chain: getActiveChain(params.chainId),
    transport: http(params.rpcUrl, { timeout: 10_000, retryCount: 1 }),
  });
  const registry = { address: params.machineRegistry, abi: machineRegistryAbi } as const;

  return {
    getChainId: () => client.getChainId(),
    async getReceipt(txHash) {
      try {
        return await client.getTransactionReceipt({ hash: txHash });
      } catch (error) {
        if (error instanceof TransactionReceiptNotFoundError) return null;
        throw error;
      }
    },
    async getBlockTimestamp(blockNumber) {
      return Number((await client.getBlock({ blockNumber })).timestamp);
    },
    async getAgentUri(machineId) {
      const [, , agentUri] = await client.readContract({
        ...registry,
        functionName: "getAgent",
        args: [machineId],
      });
      return agentUri;
    },
    async getMachineKeys(machineId) {
      const machine = await client.readContract({
        ...registry,
        functionName: "getMachine",
        args: [machineId],
      });
      return { operator: machine.operator, signer: machine.signer, account: machine.account };
    },
  };
}
