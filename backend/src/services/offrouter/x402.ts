/**
 * Buying an OffRouter key with an x402 payment from a plain wallet (the substitute path of the
 * trial). OffRouter quotes the price in a 402 answer; the wallet signs an EIP-3009 transfer of
 * exactly that amount to the pinned treasury; OffRouter settles it and returns the key once.
 * Nothing here holds a private key: the owner signs the typed data with an encrypted keystore.
 */
import {
  getAddress,
  isAddress,
  isHex,
  recoverTypedDataAddress,
  type Address,
  type Hex,
} from "viem";
import { OFFROUTER_CONFIG, OFFROUTER_TRIAL } from "@heph/shared/config/offrouter";
import { findContractAddress } from "@heph/shared/contracts";
import { OffRouterError } from "./client";

/** OffRouter refuses a key deposit below 1 USD (checked 2 Dec 2026). USDG has 6 decimals. */
export const X402_KEY_UNITS = 1_000_000n;
/** A key bought and topped up with x402 never holds more than this in the trial (2 USDG). */
export const X402_MAX_KEY_UNITS = 2_000_000n;
export const X402_KEY_USD = 1;

const NETWORK = `eip155:${OFFROUTER_CONFIG.chainId}`;
const TOKEN_NAME = "Global Dollar";
const TOKEN_VERSION = "1";
/** The quote answers in 60 seconds; a signature is made by hand, so it may live a bit longer. */
export const DEFAULT_WINDOW_SECONDS = 120;

export interface Authorization {
  from: Address;
  to: Address;
  value: string;
  validAfter: string;
  validBefore: string;
  nonce: Hex;
}

export interface Offer {
  scheme: string;
  network: string;
  asset: string;
  amount: string;
  payTo: string;
  maxTimeoutSeconds?: number;
  extra?: { name?: string; version?: string };
}

export interface Quote {
  x402Version: number;
  resource?: unknown;
  accepts: Offer[];
}

function usdg(): Address {
  return findContractAddress(OFFROUTER_CONFIG.chainId, "USDG") as Address;
}

export function decodeBase64Json(value: string): any {
  try {
    return JSON.parse(Buffer.from(value, "base64").toString("utf8"));
  } catch {
    throw new OffRouterError("BAD_PAYMENT", "Not a base64 JSON payment header.");
  }
}

/**
 * The offer for USDG on Robinhood Chain, only when it is exactly what this trial pins: the pinned
 * treasury, USDG, the deposit amount and the token's own signing domain. Anything else pays nothing.
 */
export function pickOffer(quote: Quote, units: bigint = X402_KEY_UNITS): Offer {
  const wanted = quote.accepts?.find(
    (offer) => offer.scheme === "exact" && offer.network === NETWORK,
  );
  const mismatch = (why: string): never => {
    throw new OffRouterError(
      "OFFER_MISMATCH",
      `OffRouter's offer differs from the pinned one (${why}). Nothing was signed.`,
    );
  };
  if (!wanted) return mismatch("no offer on Robinhood Chain");
  if (!isAddress(wanted.asset) || getAddress(wanted.asset) !== getAddress(usdg())) {
    return mismatch("asset");
  }
  if (
    !isAddress(wanted.payTo) ||
    getAddress(wanted.payTo) !== getAddress(OFFROUTER_CONFIG.treasury)
  ) {
    return mismatch("recipient");
  }
  if (wanted.amount !== units.toString()) return mismatch("amount");
  if (wanted.extra?.name !== TOKEN_NAME || wanted.extra?.version !== TOKEN_VERSION) {
    return mismatch("signing domain");
  }
  return wanted;
}

export function newAuthorization(
  from: Address,
  units: bigint,
  nowSeconds: number,
  randomBytes: Uint8Array,
  windowSeconds = DEFAULT_WINDOW_SECONDS,
): Authorization {
  if (randomBytes.length !== 32) throw new OffRouterError("BAD_NONCE", "The nonce needs 32 bytes.");
  return {
    from: getAddress(from),
    to: getAddress(OFFROUTER_CONFIG.treasury),
    value: units.toString(),
    validAfter: String(nowSeconds - 60),
    validBefore: String(nowSeconds + windowSeconds),
    nonce: `0x${Buffer.from(randomBytes).toString("hex")}`,
  };
}

const TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

function domain() {
  return {
    name: TOKEN_NAME,
    version: TOKEN_VERSION,
    chainId: OFFROUTER_CONFIG.chainId,
    verifyingContract: usdg(),
  };
}

/** What the wallet signs, in the file shape `cast wallet sign --data --from-file` reads. */
export function authorizationForCast(authorization: Authorization) {
  return {
    domain: domain(),
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      ...TYPES,
    },
    primaryType: "TransferWithAuthorization",
    message: authorization,
  };
}

export function paymentHeader(
  quote: Quote,
  accepted: Offer,
  authorization: Authorization,
  signature: Hex,
): string {
  const body = {
    x402Version: quote.x402Version ?? 2,
    ...(quote.resource ? { resource: quote.resource } : {}),
    accepted,
    payload: { signature, authorization },
  };
  return Buffer.from(JSON.stringify(body), "utf8").toString("base64");
}

export interface InspectedPayment {
  payer: Address;
  units: bigint;
  nonce: Hex;
}

/**
 * Checks a payment header before it is sent: the right network, token, recipient and amount, a
 * live validity window, and a signature that really comes from the expected payer. A header that
 * fails any of it is never forwarded, so a wrong one cannot spend anything.
 */
export async function inspectPaymentHeader(
  header: string,
  options: { payer?: Address; nowSeconds: number; units?: bigint },
): Promise<InspectedPayment> {
  const refuse = (why: string): never => {
    throw new OffRouterError("BAD_PAYMENT", `The payment header is not acceptable: ${why}.`);
  };
  const body = decodeBase64Json(header);
  const accepted = body?.accepted as Offer | undefined;
  const payload = body?.payload;
  const auth = payload?.authorization as Authorization | undefined;
  const signature = payload?.signature as Hex | undefined;
  if (body?.x402Version !== 2 || !accepted || !auth || !signature) return refuse("wrong shape");
  pickOffer({ x402Version: 2, accepts: [accepted] }, options.units ?? X402_KEY_UNITS);
  if (!isHex(signature) || signature.length !== 132) return refuse("signature");
  const payer = getAddress(options.payer ?? OFFROUTER_TRIAL.operator);
  if (!isAddress(auth.from) || getAddress(auth.from) !== payer) return refuse("payer");
  if (!isAddress(auth.to) || getAddress(auth.to) !== getAddress(OFFROUTER_CONFIG.treasury)) {
    return refuse("recipient");
  }
  const units = options.units ?? X402_KEY_UNITS;
  if (auth.value !== units.toString()) return refuse("amount");
  if (!isHex(auth.nonce) || auth.nonce.length !== 66) return refuse("nonce");
  const after = Number(auth.validAfter);
  const before = Number(auth.validBefore);
  if (!Number.isFinite(after) || !Number.isFinite(before)) return refuse("validity window");
  if (after > options.nowSeconds) return refuse("not valid yet");
  if (before < options.nowSeconds + 15) return refuse("expired or about to");
  if (before > options.nowSeconds + 600) return refuse("valid for too long");
  const signer = await recoverTypedDataAddress({
    domain: domain(),
    types: TYPES,
    primaryType: "TransferWithAuthorization",
    message: {
      from: auth.from,
      to: auth.to,
      value: BigInt(auth.value),
      validAfter: BigInt(auth.validAfter),
      validBefore: BigInt(auth.validBefore),
      nonce: auth.nonce,
    },
    signature,
  }).catch(() => null);
  if (!signer || getAddress(signer) !== payer) return refuse("the signature is not the payer's");
  return { payer, units: BigInt(auth.value), nonce: auth.nonce };
}
