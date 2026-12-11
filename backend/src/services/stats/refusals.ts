/**
 * Checks a listed payment attempt against the chain before it is counted as refused:
 * the transaction must have failed, gone to the EntryPoint as `handleOps`, and carry an
 * operation from one of our machine accounts. What left the account is read from the
 * receipt's USDG transfers, not typed.
 */
import type { RefusalReason } from "@heph/shared/config/stats";
import {
  decodeEventLog,
  decodeFunctionData,
  parseAbi,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";

const HANDLE_OPS = parseAbi([
  "function handleOps((address sender, uint256 nonce, bytes initCode, bytes callData, bytes32 accountGasLimits, uint256 preVerificationGas, bytes32 gasFees, bytes paymasterAndData, bytes signature)[] ops, address beneficiary)",
]);
const TRANSFER = parseAbi([
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

export interface RefusalChain {
  getTransaction(hash: Hex): Promise<{ to: Address | null; input: Hex }>;
  getReceipt(hash: Hex): Promise<Pick<TransactionReceipt, "status" | "logs" | "blockNumber">>;
  getBlockTimestamp(blockNumber: bigint): Promise<number>;
}

export interface RefusalRow {
  txHash: string;
  reason: RefusalReason;
  machineId: string;
  timestamp: number;
  /** USDG that left the machine account in the transaction, 6 decimals. */
  leakedUsdg: bigint;
}

export type RefusalCheck = { ok: true; row: RefusalRow } | { ok: false; why: string };

/** A chain read that fails throws; only a transaction that does not fit is reported as not ok. */
export async function verifyRefusal(params: {
  chain: RefusalChain;
  entryPoint: Address;
  usdg: Address;
  /** Lowercase account address to machine id. */
  accounts: ReadonlyMap<string, string>;
  attempt: { tx: Hex; reason: RefusalReason };
}): Promise<RefusalCheck> {
  const { chain, entryPoint, usdg, accounts, attempt } = params;
  const tx = await chain.getTransaction(attempt.tx);
  if (tx.to?.toLowerCase() !== entryPoint.toLowerCase()) {
    return { ok: false, why: "not sent to the EntryPoint" };
  }
  let sender: string;
  try {
    const decoded = decodeFunctionData({ abi: HANDLE_OPS, data: tx.input });
    sender = decoded.args[0][0]!.sender.toLowerCase();
  } catch {
    return { ok: false, why: "not a handleOps call with an operation" };
  }
  const machineId = accounts.get(sender);
  if (!machineId) return { ok: false, why: "sender is not a HEPH machine account" };

  const receipt = await chain.getReceipt(attempt.tx);
  if (receipt.status !== "reverted") return { ok: false, why: "the transaction did not fail" };

  let leaked = 0n;
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== usdg.toLowerCase()) continue;
    try {
      const event = decodeEventLog({ abi: TRANSFER, data: log.data, topics: log.topics });
      if (event.args.from.toLowerCase() === sender) leaked += event.args.value;
    } catch {
      // Not a Transfer log; it moves nothing.
    }
  }
  return {
    ok: true,
    row: {
      txHash: attempt.tx,
      reason: attempt.reason,
      machineId,
      timestamp: await chain.getBlockTimestamp(receipt.blockNumber),
      leakedUsdg: leaked,
    },
  };
}
