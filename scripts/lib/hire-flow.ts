/**
 * Pure helpers for `scripts/hire.ts`. They hold no key and send nothing: they shape the typed data
 * that `cast wallet sign --data --from-file` signs with a keystore, and check a signature against
 * the key the chain says should have made it.
 */
import { recoverTypedDataAddress, type Address, type Hex } from "viem";
import {
  buildDeliveryTypedData,
  buildHireIntentTypedData,
  type HireIntent,
} from "../../sdk/src/index.js";

type Typed =
  ReturnType<typeof buildHireIntentTypedData> | ReturnType<typeof buildDeliveryTypedData>;

const DOMAIN_TYPE = [
  { name: "name", type: "string" },
  { name: "version", type: "string" },
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
];

const decimal = (value: unknown) => (typeof value === "bigint" ? value.toString() : value);

/** The JSON that `cast wallet sign --data --from-file` reads: the domain type is listed too. */
export function toCastTypedData(typed: Typed) {
  return {
    types: { EIP712Domain: DOMAIN_TYPE, ...typed.types },
    primaryType: typed.primaryType,
    domain: typed.domain,
    message: Object.fromEntries(Object.entries(typed.message).map(([k, v]) => [k, decimal(v)])),
  };
}

export function hireIntentFile(escrow: Address, chainId: number, intent: HireIntent) {
  return toCastTypedData(buildHireIntentTypedData(escrow, BigInt(chainId), intent));
}

export function deliveryFile(
  escrow: Address,
  chainId: number,
  delivery: { jobId: Hex; resultHash: Hex },
) {
  return toCastTypedData(buildDeliveryTypedData(escrow, BigInt(chainId), delivery));
}

/** The file read back as viem typed data (numbers become bigint again). */
export function typedFromFile(file: ReturnType<typeof toCastTypedData>) {
  const { EIP712Domain: _domain, ...types } = file.types;
  const message = Object.fromEntries(
    Object.entries(file.message).map(([key, value]) => {
      const field = Object.values(types)
        .flat()
        .find((f) => f.name === key);
      const big = field && /^uint/.test(field.type) && typeof value === "string";
      return [key, big ? BigInt(value) : value];
    }),
  );
  return { domain: file.domain, types, primaryType: file.primaryType, message };
}

/** Who signed the typed data in a file made by `toCastTypedData`. */
export async function recoverFromFile(
  file: ReturnType<typeof toCastTypedData>,
  signature: Hex,
): Promise<Address> {
  return recoverTypedDataAddress({ ...typedFromFile(file), signature } as never);
}

/** A random uint256 nonce for a signed intent. */
export function randomNonce(
  bytes: Uint8Array = crypto.getRandomValues(new Uint8Array(32)),
): bigint {
  return BigInt(`0x${Buffer.from(bytes).toString("hex")}`);
}
