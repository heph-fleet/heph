/** Builds and simulates one `pay` operation of a machine account (V2 or V3). Holds no key. */
import {
  concat,
  decodeErrorResult,
  encodeFunctionData,
  isHex,
  numberToHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { entryPoint07Abi } from "viem/account-abstraction";
import {
  findContractAddress,
  hephAccountV2Abi,
  hephAccountV3Abi,
  hephPaymasterAbi,
} from "@heph/shared/contracts";

export const ENTRY_POINT = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";
const CHAIN_ID = 4663;

const pair = (high: bigint, low: bigint) =>
  concat([numberToHex(high, { size: 16 }), numberToHex(low, { size: 16 })]);

export async function buildPayOp(
  chain: PublicClient,
  sender: Address,
  recipient: Address,
  units: bigint,
  /** Sign with an already used nonce, so the operation can never be sent again with effect. */
  spentNonce = false,
) {
  const paymaster = findContractAddress(CHAIN_ID, "HephPaymaster");
  if (!paymaster) throw new Error("No paymaster address.");
  const block = await chain.getBlock();
  const priority = (block.baseFeePerGas ?? 0n) / 10n;
  const maxFee = (block.baseFeePerGas ?? 0n) * 2n + priority || 50_000_000n;
  const next = await chain.readContract({
    address: ENTRY_POINT,
    abi: entryPoint07Abi,
    functionName: "getNonce",
    args: [sender, 0n],
  });
  if (spentNonce && next === 0n) throw new Error("This account has no used nonce yet.");
  const op = {
    sender,
    nonce: spentNonce ? next - 1n : next,
    initCode: "0x" as Hex,
    // `pay(address,uint256)` is the same in both account versions.
    callData: encodeFunctionData({
      abi: hephAccountV3Abi,
      functionName: "pay",
      args: [recipient, units],
    }),
    accountGasLimits: pair(150_000n, 150_000n),
    preVerificationGas: 60_000n,
    gasFees: pair(priority, maxFee),
    paymasterAndData: concat([paymaster as Hex, pair(120_000n, 80_000n)]),
    signature: "0x" as Hex,
  };
  const hash = await chain.readContract({
    address: ENTRY_POINT,
    abi: entryPoint07Abi,
    functionName: "getUserOpHash",
    args: [op],
  });
  return { op, hash };
}

export type PayOp = Awaited<ReturnType<typeof buildPayOp>>["op"];

export const handleOpsData = (op: PayOp, beneficiary: Address) =>
  encodeFunctionData({
    abi: entryPoint07Abi,
    functionName: "handleOps",
    args: [[op], beneficiary],
  });

const ERRORS = [
  ...entryPoint07Abi,
  ...hephAccountV3Abi,
  ...hephAccountV2Abi,
  ...hephPaymasterAbi,
].filter((item) => item.type === "error");

/** The error by name, looking inside the EntryPoint's wrapper. */
export function revertReason(raw: Hex): string {
  try {
    const decoded = decodeErrorResult({ abi: ERRORS, data: raw });
    const args = (decoded.args ?? []) as readonly unknown[];
    const inner = args.at(-1);
    if (decoded.errorName === "FailedOpWithRevert" && isHex(inner) && inner.length >= 10) {
      return `${args[1]}: ${revertReason(inner)}`;
    }
    return `${decoded.errorName}(${args.join(", ")})`;
  } catch {
    return raw;
  }
}

/** Why the payment would be refused, or null when it would go through. */
export async function refusal(
  chain: PublicClient,
  op: PayOp,
  relayer: Address,
): Promise<string | null> {
  try {
    await chain.call({ account: relayer, to: ENTRY_POINT, data: handleOpsData(op, relayer) });
    // `handleOps` succeeds even when the payment inside fails, so that is asked separately.
    await chain.call({ account: ENTRY_POINT, to: op.sender, data: op.callData });
    return null;
  } catch (error: any) {
    const raw = error?.walk?.((e: any) => isHex(e?.data))?.data as Hex | undefined;
    return raw ? revertReason(raw) : (error?.shortMessage ?? String(error));
  }
}
