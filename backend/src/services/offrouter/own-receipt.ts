/**
 * Receipts of OffRouter's own model (ids starting with `own_`). Their format differs from the
 * private gateway's: `{ text: "<request hash>:<response hash>", signature, signing_address }`,
 * signed (EIP-191) by a key that exists only in the model's enclave.
 *
 * Verified without trusting OffRouter: a fresh Intel TDX quote is checked against Intel's root,
 * its report data must hold that signing address and our nonce, its measured configuration must
 * be the published compose file, and the signature must come from that address. The NVIDIA GPU
 * evidence is not checked.
 */
import { createHash, randomBytes } from "node:crypto";
import { getCollateralAndVerify } from "@phala/dcap-qvl";
import { hashBody, jcsBytes } from "@phala/aci-verifier";
import { getAddress, recoverMessageAddress, type Hex } from "viem";
import { OFFROUTER_CONFIG } from "@heph/shared/config/offrouter";
import { OffRouterError, type OffRouterDeps } from "./client";
import type { ReceiptCheck } from "./receipt";

export const isOwnReceiptId = (id: string) => id.startsWith("own_");

export interface TdReport {
  reportData: Uint8Array;
  mrConfigId: Uint8Array;
  tdAttributes: Uint8Array;
}

export interface OwnVerifierDeps extends OffRouterDeps {
  /** Replaceable in tests: a real check needs a real quote. Throws when the quote is not genuine. */
  checkTdxQuote?: (quote: Uint8Array) => Promise<TdReport>;
  nonce?: () => string;
}

export interface OwnEnclave {
  address: string;
  composeHash: string;
  attestationHash: string;
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

async function intelCheck(quote: Uint8Array): Promise<TdReport> {
  const verified: any = await getCollateralAndVerify(quote);
  const td = verified.report.asTd10();
  if (!td) throw new Error("not a TDX report");
  return td;
}

export function createOwnReceiptVerifier(model: string, deps: OwnVerifierDeps = {}) {
  const send = deps.fetch ?? fetch;
  const base = deps.baseUrl ?? OFFROUTER_CONFIG.baseUrl;
  const checkTdxQuote = deps.checkTdxQuote ?? intelCheck;
  const newNonce = deps.nonce ?? (() => randomBytes(32).toString("hex"));

  async function getJson(path: string): Promise<any> {
    const response = await send(base + path, {
      headers: { accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    }).catch(() => null);
    const body = response?.ok ? await response.json().catch(() => null) : null;
    if (!body) {
      throw new OffRouterError("UNAVAILABLE", `OffRouter did not serve ${path.split("?")[0]}.`);
    }
    return body;
  }

  /** The enclave's signing address, accepted only when every check on a fresh quote passes. */
  async function establish(): Promise<OwnEnclave> {
    const nonce = newNonce();
    const report = await getJson(`/v1/private/attestation?model=${model}&nonce=${nonce}`);
    const refuse = (what: string): never => {
      throw new OffRouterError("ATTESTATION_FAILED", `The enclave report failed: ${what}.`);
    };
    const quoteHex = String(report.intel_quote ?? "").replace(/^0x/, "");
    const address = String(report.signing_address ?? "").toLowerCase();
    const compose = report.info?.tcb_info?.app_compose;
    if (!/^[0-9a-f]+$/i.test(quoteHex) || !/^0x[0-9a-f]{40}$/.test(address)) {
      refuse("it carries no quote or no signing address");
    }
    if (typeof compose !== "string") refuse("it carries no compose file");
    let td: TdReport;
    try {
      td = await checkTdxQuote(Buffer.from(quoteHex, "hex"));
    } catch {
      return refuse("the hardware quote is not accepted");
    }
    if (td.tdAttributes[0]! & 1) refuse("the enclave runs in debug mode");
    const data = hex(td.reportData);
    if (data.slice(0, 40) !== address.slice(2)) refuse("it does not bind the signing key");
    if (data.slice(64, 128) !== nonce) refuse("it does not answer this request");
    // dstack puts 0x01 and the compose hash into the measured configuration id.
    const composeHash = sha256(compose);
    if (hex(td.mrConfigId).slice(0, 66) !== `01${composeHash}`) {
      refuse("the running software does not match the published compose file");
    }
    return {
      address,
      composeHash,
      attestationHash: await hashBody(jcsBytes(report)),
    };
  }

  /** Checks one receipt document against an established enclave. */
  async function check(
    receiptId: string,
    document: any,
    enclave: OwnEnclave,
  ): Promise<ReceiptCheck> {
    const receiptUrl = `${base}/v1/private/receipts/${receiptId}`;
    let receiptHash: string | null = null;
    const invalid = (reason: string): ReceiptCheck => ({
      valid: false,
      receiptId,
      receiptUrl,
      receiptHash,
      reason,
    });
    if (typeof document?.text !== "string" || typeof document.signature !== "string") {
      return invalid("not a signed receipt");
    }
    receiptHash = await hashBody(jcsBytes(document));
    const signer = await recoverMessageAddress({
      message: document.text,
      signature: document.signature as Hex,
    }).catch(() => null);
    if (!signer || getAddress(signer) !== getAddress(enclave.address)) {
      return invalid("failed checks: signature");
    }
    return {
      valid: true,
      receiptId,
      receiptUrl,
      receiptHash,
      attester: enclave.address,
      model,
      // The document carries no time of its own; this is when it was checked.
      servedAt: Math.floor(Date.now() / 1000),
      attestationHash: enclave.attestationHash,
      composeHash: enclave.composeHash,
      knownRelease: (OFFROUTER_CONFIG.knownComposeHashes as readonly string[]).includes(
        enclave.composeHash,
      ),
    };
  }

  return {
    establish,
    check,
    async verify(receiptId: string) {
      const enclave = await establish();
      const document = await getJson(`/v1/private/receipts/${receiptId}`);
      return check(receiptId, document, enclave);
    },
  };
}

/**
 * Whether the signed text covers these bytes: it reads `<request hash>:<response hash>`. False
 * means the hashes could not be matched with the bytes we hold, not that the receipt is forged.
 */
export function ownReceiptCovers(document: any, request: string, response: Uint8Array) {
  const parts = String(document?.text ?? "")
    .split(":")
    .slice(-2);
  if (parts.length !== 2) {
    return { requestMatches: null, responseMatches: null, requestHash: null, responseHash: null };
  }
  const [requestHash, responseHash] = parts;
  return {
    requestMatches: requestHash === sha256(request),
    responseMatches: responseHash === sha256(response),
    requestHash,
    responseHash,
  };
}
