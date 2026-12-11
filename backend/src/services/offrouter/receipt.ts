/**
 * Verifies an OffRouter receipt without trusting OffRouter: the enclave report is checked
 * against Intel's root for a fresh nonce, and the receipt's Ed25519 signature is checked with
 * the key that report binds. Only hashes and metadata are kept, never prompts or answers.
 */
import { randomBytes } from "node:crypto";
import {
  checkRequestBodyHash,
  hashBody,
  jcsBytes,
  verifyComposeMeasurement,
  verifyQuote,
  verifyReceipt,
  verifyReportBinding,
} from "@phala/aci-verifier";
import { OFFROUTER_CONFIG } from "@heph/shared/config/offrouter";
import { OffRouterError, type OffRouterDeps } from "./client";

/** The label shown wherever such a record appears. */
export { OFFROUTER_RECEIPT_LABEL } from "@heph/shared/config/offrouter";

export interface EstablishedEnclave {
  digest: string;
  keyset: any;
  /** Digest of the report the keys came from. */
  attestationHash: string;
  composeHash: string;
  /** Whether this software release is one the project has looked at before. */
  knownRelease: boolean;
}

export type ReceiptCheck =
  | {
      valid: true;
      receiptId: string;
      receiptUrl: string;
      receiptHash: string;
      /** The enclave's receipt signing key. */
      attester: string;
      model: string | null;
      servedAt: number;
      attestationHash: string;
      composeHash: string;
      knownRelease: boolean;
    }
  | {
      valid: false;
      receiptId: string;
      receiptUrl: string;
      receiptHash: string | null;
      reason: string;
    };

export interface VerifierDeps extends OffRouterDeps {
  /** Replaceable in tests: the hardware checks need a real quote. */
  checkQuote?: (report: any) => Promise<{ ok: boolean; status?: string }>;
  checkCompose?: (report: any) => Promise<{ ok: boolean; composeHash?: string }>;
  checkBinding?: typeof verifyReportBinding;
}

const RECEIPT_ID = /^[A-Za-z0-9_-]{6,160}$/;

/**
 * Whether the receipt covers this question: the body the enclave received is rebuilt from our
 * own plaintext in the given field orders and compared with the signed `request.received`
 * hash. Model and messages are ours, so nobody else's question can match. False means it
 * could not be rebuilt; null means the receipt records no such hash.
 */
/** The signed hash for one logged event, straight from the receipt; null when it records none. */
export function eventBodyHash(document: any, type: string): string | null {
  const event = document?.event_log?.find((e: any) => e?.type === type && e.body_hash);
  return event?.body_hash ?? null;
}

export async function requestCovered(
  document: any,
  fields: Record<string, unknown>,
  orders: string[][],
): Promise<boolean | null> {
  const recorded = document?.event_log?.some?.(
    (event: any) => event?.type === "request.received" && event.body_hash,
  );
  if (!recorded) return null;
  for (const order of orders) {
    const body = Object.fromEntries(
      order.filter((name) => name in fields).map((name) => [name, fields[name]]),
    );
    if (await checkRequestBodyHash(document, JSON.stringify(body))) return true;
  }
  return false;
}

export function createReceiptVerifier(deps: VerifierDeps = {}) {
  const send = deps.fetch ?? fetch;
  const base = deps.baseUrl ?? OFFROUTER_CONFIG.baseUrl;
  const checkQuote = deps.checkQuote ?? ((report: any) => verifyQuote(report));
  const checkCompose =
    deps.checkCompose ?? ((report: any) => verifyComposeMeasurement(report) as Promise<any>);
  const checkBinding = deps.checkBinding ?? verifyReportBinding;

  async function getJson(path: string): Promise<any> {
    const response = await send(base + path, {
      headers: { accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    }).catch(() => null);
    if (!response?.ok) {
      throw new OffRouterError("UNAVAILABLE", `OffRouter did not serve ${path.split("?")[0]}.`);
    }
    const body = await response.json().catch(() => null);
    if (!body) throw new OffRouterError("BAD_RESPONSE", "OffRouter sent no JSON.");
    return body;
  }

  /** The enclave's keys, accepted only when every check on a fresh report passes. */
  async function establish(): Promise<EstablishedEnclave> {
    const nonce = randomBytes(32).toString("hex");
    const report = await getJson(`/v1/private/attestation?nonce=${nonce}`);
    const refuse = (what: string): never => {
      throw new OffRouterError("ATTESTATION_FAILED", `The enclave report failed: ${what}.`);
    };
    const binding: any = await checkBinding(report, nonce);
    if (!binding.ok) refuse("it does not cover this request and its keys");
    const quote = await checkQuote(report);
    if (!quote.ok) refuse(`the hardware quote is not accepted (${quote.status ?? "unknown"})`);
    const compose = await checkCompose(report);
    if (!compose.ok || !compose.composeHash) refuse("the running software does not match");
    return {
      digest: binding.workloadKeysetDigest,
      keyset: binding.keyset,
      attestationHash: await hashBody(jcsBytes(report)),
      composeHash: compose.composeHash!,
      knownRelease: (OFFROUTER_CONFIG.knownComposeHashes as readonly string[]).includes(
        compose.composeHash!,
      ),
    };
  }

  return {
    establish,

    /** Checks one signed receipt document against an established enclave. */
    async check(
      receiptId: string,
      document: any,
      enclave: EstablishedEnclave,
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
      if (!document || typeof document !== "object" || typeof document.signature !== "string") {
        return invalid("not a signed receipt");
      }
      receiptHash = await hashBody(jcsBytes(document));
      const result = await verifyReceipt(document, enclave.keyset, enclave.digest);
      if (!result.ok) {
        const failed = result.checks.filter((check) => !check.ok).map((check) => check.name);
        return invalid(`failed checks: ${failed.join(", ")}`);
      }
      // The signed id must be the one asked for, so another receipt cannot stand in.
      if (document.receipt_id !== receiptId && document.chat_id !== receiptId) {
        return invalid("the receipt is for another request");
      }
      const attester = enclave.keyset.receipt_signing_keys.find(
        (key: any) => key.key_id === document.key_id,
      ).public_key as string;
      return {
        valid: true,
        receiptId,
        receiptUrl,
        receiptHash,
        attester,
        model: typeof document.model === "string" ? document.model : null,
        servedAt: document.served_at,
        attestationHash: enclave.attestationHash,
        composeHash: enclave.composeHash,
        knownRelease: enclave.knownRelease,
      };
    },

    /** Fetches and checks the receipt named by `X-OffRouter-Receipt`. */
    async verify(receiptId: string): Promise<ReceiptCheck> {
      if (!RECEIPT_ID.test(receiptId)) {
        throw new OffRouterError("BAD_RECEIPT_ID", "Not a receipt id.");
      }
      const enclave = await establish();
      const document = await getJson(`/v1/private/receipts/${receiptId}`);
      return this.check(receiptId, document, enclave);
    },
  };
}
