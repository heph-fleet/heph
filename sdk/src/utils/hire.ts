import { type Address, type Hex } from "viem";

/**
 * EIP-712 for HEPH v2.1a Hire (`HireEscrow`). The machine signs a `HireIntent` with its session
 * key; the provider's witness key signs a `Delivery`. The private keys stay with the signer: these
 * helpers only build what is signed and decide whether to start work.
 */
export function getHireEscrowDomain(escrow: Address, chainId: bigint) {
  return {
    name: "HephHireEscrow",
    version: "1",
    chainId: Number(chainId),
    verifyingContract: escrow,
  } as const;
}

export const HIRE_INTENT_TYPES = {
  HireIntent: [
    { name: "offerId", type: "bytes32" },
    { name: "buyerMachineId", type: "bytes32" },
    { name: "priceUsdg", type: "uint256" },
    { name: "jobSpecHash", type: "bytes32" },
    { name: "expectedResultHash", type: "bytes32" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint64" },
  ],
} as const;

export const DELIVERY_TYPES = {
  Delivery: [
    { name: "jobId", type: "bytes32" },
    { name: "resultHash", type: "bytes32" },
  ],
} as const;

export interface HireIntent {
  offerId: Hex;
  buyerMachineId: Hex;
  priceUsdg: bigint;
  jobSpecHash: Hex;
  expectedResultHash: Hex;
  nonce: bigint;
  deadline: bigint;
}

/** Limits of phase 2.1a, mirrored from the contract constants. */
export const HIRE_LIMITS = {
  maxPricePerJob: 500_000n,
  maxActiveEscrow: 10_000_000n,
} as const;

/** The typed data a buyer machine signs to hire an offer. */
export function buildHireIntentTypedData(escrow: Address, chainId: bigint, intent: HireIntent) {
  return {
    domain: getHireEscrowDomain(escrow, chainId),
    types: HIRE_INTENT_TYPES,
    primaryType: "HireIntent",
    message: intent,
  } as const;
}

/** The typed data a provider's witness key signs to deliver a result. */
export function buildDeliveryTypedData(
  escrow: Address,
  chainId: bigint,
  delivery: { jobId: Hex; resultHash: Hex },
) {
  return {
    domain: getHireEscrowDomain(escrow, chainId),
    types: DELIVERY_TYPES,
    primaryType: "Delivery",
    message: delivery,
  } as const;
}

export type WorkDecision =
  | { start: true }
  | { start: false; reason: "hash_mismatch" | "wrong_job" | "too_late" | "price_too_low" };

/**
 * Whether a provider should start a funded job. The buyer chooses `expectedResultHash` alone, so a
 * buyer could pick a hash that no honest result will match, take the result off-chain, and claim
 * the refund. A provider therefore computes the hash of the result it would deliver, from the job
 * spec, and starts only when it equals what the buyer committed to (review finding F2).
 *
 * `computedResultHash` must come from the provider's own deterministic computation of the spec,
 * never from the buyer.
 */
export function decideToStartWork(params: {
  funded: { jobSpecHash: Hex; expectedResultHash: Hex; priceUsdg: bigint; fundedAt: bigint };
  maxDurationSec: bigint;
  now: bigint;
  computedJobSpecHash: Hex;
  computedResultHash: Hex;
  minPriceUsdg: bigint;
}): WorkDecision {
  const { funded } = params;
  if (funded.jobSpecHash.toLowerCase() !== params.computedJobSpecHash.toLowerCase()) {
    return { start: false, reason: "wrong_job" };
  }
  if (funded.priceUsdg < params.minPriceUsdg) return { start: false, reason: "price_too_low" };
  if (params.now > funded.fundedAt + params.maxDurationSec) {
    return { start: false, reason: "too_late" };
  }
  if (funded.expectedResultHash.toLowerCase() !== params.computedResultHash.toLowerCase()) {
    return { start: false, reason: "hash_mismatch" };
  }
  return { start: true };
}
