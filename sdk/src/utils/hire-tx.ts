import { encodeFunctionData, erc20Abi, type Address, type Hex } from "viem";
import { hireEscrowAbi } from "@heph/shared/contracts";
import type { HireIntent } from "./hire";

/**
 * Calldata for HEPH v2.1a Hire. These build the transaction and nothing else: they hold no key and
 * send nothing. Whoever sends it (a machine, an operator, a relayer) pays the gas and signs the
 * outer transaction with its own wallet. The inner signatures (intent, delivery) come from the
 * machine's session key and the provider's witness key, made elsewhere.
 */
export interface HireCall {
  to: Address;
  data: Hex;
}

/** Anyone may send a buyer machine's signed intent to the escrow. */
export function encodeHireBySignedIntent(
  escrow: Address,
  intent: HireIntent,
  signature: Hex,
): HireCall {
  return {
    to: escrow,
    data: encodeFunctionData({
      abi: hireEscrowAbi,
      functionName: "hireBySignedIntent",
      args: [intent, signature],
    }),
  };
}

/** The provider delivers a result with a witness signature over `Delivery(jobId, resultHash)`. */
export function encodeDeliver(
  escrow: Address,
  jobId: Hex,
  resultHash: Hex,
  witnessSignature: Hex,
): HireCall {
  return {
    to: escrow,
    data: encodeFunctionData({
      abi: hireEscrowAbi,
      functionName: "deliver",
      args: [jobId, resultHash, witnessSignature],
    }),
  };
}

/** Anyone may ask for the refund once the time has passed; the contract checks the time. */
export function encodeRefundOnTimeout(escrow: Address, jobId: Hex): HireCall {
  return {
    to: escrow,
    data: encodeFunctionData({
      abi: hireEscrowAbi,
      functionName: "refundOnTimeout",
      args: [jobId],
    }),
  };
}

/** The buyer's operator disputes a delivered job whose hash did not match. */
export function encodeDispute(escrow: Address, jobId: Hex, reasonHash: Hex): HireCall {
  return {
    to: escrow,
    data: encodeFunctionData({
      abi: hireEscrowAbi,
      functionName: "dispute",
      args: [jobId, reasonHash],
    }),
  };
}

/**
 * The two steps an operator takes before a machine can hire (funding option C): allow the escrow
 * to pull at most `allowanceUsdg` from the machine's account, and set the daily cap in the escrow.
 * The approval is sent from the machine's account (a call it executes), the cap by the operator.
 */
export function encodeHireFundingSetup(params: {
  usdg: Address;
  escrow: Address;
  buyerMachineId: Hex;
  allowanceUsdg: bigint;
  dailyCapUsdg: bigint;
}): { approve: HireCall; setDailyCap: HireCall } {
  return {
    approve: {
      to: params.usdg,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [params.escrow, params.allowanceUsdg],
      }),
    },
    setDailyCap: {
      to: params.escrow,
      data: encodeFunctionData({
        abi: hireEscrowAbi,
        functionName: "setBuyerDailyCap",
        args: [params.buyerMachineId, params.dailyCapUsdg],
      }),
    },
  };
}

/** Stops a signed intent that has not been sent yet. */
export function encodeInvalidateNonce(
  escrow: Address,
  buyerMachineId: Hex,
  nonce: bigint,
): HireCall {
  return {
    to: escrow,
    data: encodeFunctionData({
      abi: hireEscrowAbi,
      functionName: "invalidateNonce",
      args: [buyerMachineId, nonce],
    }),
  };
}
