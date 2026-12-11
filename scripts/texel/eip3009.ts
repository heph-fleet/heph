import {
  type Address,
  type Hex,
  hashTypedData,
  keccak256,
  recoverTypedDataAddress,
  toBytes,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { defaultChain } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";

export const EIP3009_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

export interface Eip3009AuthorizationParams {
  from: Address;
  to: Address;
  value: bigint;
  validAfter: bigint;
  validBefore: bigint;
  nonce: Hex;
}

export interface Eip3009Signature {
  v: number;
  r: Hex;
  s: Hex;
  raw: Hex;
}

export interface SignedEip3009Authorization {
  authorization: Eip3009AuthorizationParams;
  signature: Eip3009Signature;
  domain: {
    name: string;
    version: string;
    chainId: number;
    verifyingContract: Address;
  };
}

/**
 * Resolves the official USDG contract address for the active chain.
 */
export function getUsdgContractAddress(chainId: number = defaultChain.id): Address {
  const found = findContractAddress(chainId, "USDG");
  if (found) return found;
  if (chainId === 4663) {
    return "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168" as Address;
  }
  return "0x4b40a882fbdbac52e30865e5d730a996bf5805a2" as Address;
}

/**
 * Returns the EIP-712 Domain Separator configuration for USDG.
 */
export function getUsdgDomain(chainId: number = defaultChain.id, tokenAddress?: Address) {
  return {
    name: "USDG",
    version: "1",
    chainId,
    verifyingContract: tokenAddress ?? getUsdgContractAddress(chainId),
  } as const;
}

/**
 * Generates a cryptographically random 32-byte nonce for replay protection.
 */
export function generateEip3009Nonce(): Hex {
  const randomBytes = crypto.getRandomValues(new Uint8Array(32));
  return `0x${Array.from(randomBytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")}` as Hex;
}

/**
 * Signs an EIP-3009 TransferWithAuthorization payload using a machine session key.
 */
export async function signEip3009Authorization(params: {
  privateKey: Hex;
  to: Address;
  value: bigint;
  validAfter?: bigint;
  validBefore?: bigint;
  nonce?: Hex;
  chainId?: number;
  tokenAddress?: Address;
}): Promise<SignedEip3009Authorization> {
  const account = privateKeyToAccount(params.privateKey);
  const chainId = params.chainId ?? defaultChain.id;
  const domain = getUsdgDomain(chainId, params.tokenAddress);

  const nowSec = BigInt(Math.floor(Date.now() / 1000));
  const validAfter = params.validAfter ?? 0n;
  // Default validity window: 1 hour (3600 seconds)
  const validBefore = params.validBefore ?? nowSec + 3600n;
  const nonce = params.nonce ?? generateEip3009Nonce();

  const authorization: Eip3009AuthorizationParams = {
    from: account.address,
    to: params.to,
    value: params.value,
    validAfter,
    validBefore,
    nonce,
  };

  const rawSignature = await account.signTypedData({
    domain,
    types: EIP3009_TYPES,
    primaryType: "TransferWithAuthorization",
    message: authorization,
  });

  // Extract v, r, s from raw 65-byte signature
  const r = `0x${rawSignature.slice(2, 66)}` as Hex;
  const s = `0x${rawSignature.slice(66, 130)}` as Hex;
  const v = parseInt(rawSignature.slice(130, 132), 16);

  return {
    authorization,
    signature: { v, r, s, raw: rawSignature },
    domain,
  };
}

/**
 * Verifies an EIP-3009 authorization signature.
 */
export async function verifyEip3009Signature(
  signed: SignedEip3009Authorization,
): Promise<{ valid: boolean; recoveredAddress?: Address; error?: string }> {
  try {
    const recovered = await recoverTypedDataAddress({
      domain: signed.domain,
      types: EIP3009_TYPES,
      primaryType: "TransferWithAuthorization",
      message: signed.authorization,
      signature: signed.signature.raw,
    });

    const matches = recovered.toLowerCase() === signed.authorization.from.toLowerCase();
    return {
      valid: matches,
      recoveredAddress: recovered,
      error: matches
        ? undefined
        : `Recovered address ${recovered} does not match from ${signed.authorization.from}`,
    };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : "Failed to verify EIP-3009 signature",
    };
  }
}
