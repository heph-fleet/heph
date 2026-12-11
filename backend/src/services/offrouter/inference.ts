/**
 * One private question about one picture: verify the enclave, encrypt to it, ask, decrypt, and
 * verify the receipt. Nothing of the picture, the question or the answer is stored or logged.
 */
import { checkResponseBodyHash } from "@phala/aci-verifier";
import { OFFROUTER_CONFIG } from "@heph/shared/config/offrouter";
import { OffRouterError } from "./client";
import { encryptChat } from "./e2ee";
import { createOwnReceiptVerifier, ownReceiptCovers, type OwnVerifierDeps } from "./own-receipt";
import {
  createReceiptVerifier,
  eventBodyHash,
  requestCovered,
  type ReceiptCheck,
  type VerifierDeps,
} from "./receipt";

export const DEFAULT_MODEL = "gemma-4-31b";
/** Substitute for the trial while no picture model is offered: text only, not encrypted. */
export const TEXT_MODEL = "locksley-27b";
export const MAX_IMAGE_BYTES = 1_000_000;
const MAX_QUESTION = 300;
const MAX_ANSWER_TOKENS = 200;

/** Only a PNG or JPEG, recognised by its first bytes. */
export function imageDataUrl(image: Uint8Array): string {
  const starts = (...bytes: number[]) => bytes.every((byte, i) => image[i] === byte);
  const type = starts(0x89, 0x50, 0x4e, 0x47)
    ? "image/png"
    : starts(0xff, 0xd8, 0xff)
      ? "image/jpeg"
      : null;
  if (!type || image.length > MAX_IMAGE_BYTES) {
    throw new OffRouterError("BAD_IMAGE", "Send a PNG or JPEG of at most 1 MB.");
  }
  return `data:${type};base64,${Buffer.from(image).toString("base64")}`;
}

export interface Answer {
  answer: string;
  model: string;
  chargeUsd: string | null;
  receipt: ReceiptCheck;
  /** Whether the receipt covers the question asked; see `requestCovered`. */
  requestMatches: boolean | null;
  /** Whether the receipt's hash covers the bytes received. Null when it records none. */
  responseMatches: boolean | null;
  /** The signed request hash itself, for the record; never the request it was computed from. */
  requestHash: string | null;
  /** The signed response hash itself, for the record; never the response it was computed from. */
  responseHash: string | null;
  /** False for a plain text question: OffRouter's gateway could read it. */
  encrypted: boolean;
}

export interface InferenceDeps extends VerifierDeps, OwnVerifierDeps {
  wait?: (ms: number) => Promise<void>;
}

export function createPrivateInference(deps: InferenceDeps = {}) {
  const send = deps.fetch ?? fetch;
  const base = deps.baseUrl ?? OFFROUTER_CONFIG.baseUrl;
  const verifier = createReceiptVerifier(deps);
  const ownVerifier = createOwnReceiptVerifier(TEXT_MODEL, deps);
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));

  async function enclaveModel(model: string): Promise<string> {
    const response = await send(`${base}/v1/models`, {
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    const list = (await response?.json().catch(() => null))?.data as any[] | undefined;
    const entry = list?.find((item) => item?.id === model);
    if (!entry?.e2ee?.model || !entry.input_modalities?.includes("image")) {
      throw new OffRouterError(
        "MODEL_UNUSABLE",
        `${model} is not offered for encrypted picture questions.`,
      );
    }
    return entry.e2ee.model as string;
  }

  /** The receipt can appear shortly after the answer. */
  async function receiptDocument(receiptId: string): Promise<unknown> {
    for (let attempt = 0; attempt < 5; attempt++) {
      if (attempt) await wait(1_000);
      const response = await send(`${base}/v1/private/receipts/${receiptId}`, {
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
      }).catch(() => null);
      if (response?.ok) return response.json().catch(() => null);
    }
    throw new OffRouterError("NO_RECEIPT", `The receipt ${receiptId} is not available.`);
  }

  return {
    async ask(input: {
      apiKey: string;
      image: Uint8Array;
      question: string;
      model?: string;
    }): Promise<Answer> {
      const question = input.question.trim();
      if (!question || question.length > MAX_QUESTION) {
        throw new OffRouterError("BAD_QUESTION", "The question needs 1 to 300 characters.");
      }
      const picture = imageDataUrl(input.image);
      const model = input.model ?? DEFAULT_MODEL;
      const bound = await enclaveModel(model);
      const enclave = await verifier.establish();

      const messages = [
        {
          role: "user",
          content: [
            { type: "text", text: question },
            { type: "image_url", image_url: { url: picture } },
          ],
        },
      ];
      const session = encryptChat(
        { model, max_tokens: MAX_ANSWER_TOKENS, messages },
        enclave.keyset.e2ee_public_keys,
        bound,
      );

      const response = await send(`${base}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${input.apiKey}`,
          ...session.headers,
        },
        body: JSON.stringify(session.body),
        redirect: "error",
        signal: AbortSignal.timeout(90_000),
      }).catch(() => null);
      if (!response) throw new OffRouterError("UNREACHABLE", "OffRouter did not answer.");
      const raw = new Uint8Array(await response.arrayBuffer());
      let completion: any = null;
      try {
        completion = JSON.parse(new TextDecoder().decode(raw));
      } catch {}
      if (!response.ok) {
        const code = String(completion?.error?.code ?? "REQUEST_FAILED");
        throw new OffRouterError(
          code,
          `OffRouter refused the question (${code}).`,
          response.status,
        );
      }
      // Without this header the answer was not made from the encrypted request.
      if (response.headers.get("x-e2ee-applied") !== "true") {
        throw new OffRouterError("E2EE_FAILED", "The enclave did not confirm encryption.");
      }
      const answer = session.decryptAnswer(completion);

      const receiptId = response.headers.get("x-offrouter-receipt") ?? "";
      if (!/^[A-Za-z0-9_-]{6,160}$/.test(receiptId)) {
        throw new OffRouterError("NO_RECEIPT", "The answer names no receipt.");
      }
      const document: any = await receiptDocument(receiptId);
      const receipt = await verifier.check(receiptId, document, enclave);
      const hasHash = document?.event_log?.some?.(
        (event: any) => event?.type === "response.returned" && event.body_hash,
      );
      return {
        answer,
        model,
        chargeUsd: response.headers.get("x-offrouter-charge-usd"),
        receipt,
        requestMatches: await requestCovered(
          document,
          // `model` as we sent it (the alias asked for), not `bound` (the enclave's canonical
          // id for it): the decrypted plaintext body OffRouter hashes is the one we encrypted.
          { model, max_tokens: MAX_ANSWER_TOKENS, messages },
          [
            ["model", "max_tokens", "messages"],
            ["model", "messages", "max_tokens"],
          ],
        ),
        responseMatches: hasHash ? await checkResponseBodyHash(document, raw) : null,
        requestHash: eventBodyHash(document, "request.received"),
        responseHash: eventBodyHash(document, "response.returned"),
        encrypted: true,
      };
    },

    /**
     * A plain text question: no picture and no end-to-end encryption, so nothing about privacy
     * from the gateway may be claimed for it. The receipt is verified the same way.
     */
    async askText(input: { apiKey: string; question: string }): Promise<Answer> {
      const question = input.question.trim();
      if (!question || question.length > MAX_QUESTION) {
        throw new OffRouterError("BAD_QUESTION", "The question needs 1 to 300 characters.");
      }
      const enclave = await ownVerifier.establish();
      const request = {
        model: TEXT_MODEL,
        max_tokens: MAX_ANSWER_TOKENS,
        messages: [{ role: "user", content: question }],
      };
      const sent = JSON.stringify(request);
      const response = await send(`${base}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${input.apiKey}`,
        },
        body: sent,
        redirect: "error",
        signal: AbortSignal.timeout(90_000),
      }).catch(() => null);
      if (!response) throw new OffRouterError("UNREACHABLE", "OffRouter did not answer.");
      const raw = new Uint8Array(await response.arrayBuffer());
      let completion: any = null;
      try {
        completion = JSON.parse(new TextDecoder().decode(raw));
      } catch {}
      if (!response.ok) {
        const code = String(completion?.error?.code ?? "REQUEST_FAILED");
        throw new OffRouterError(
          code,
          `OffRouter refused the question (${code}).`,
          response.status,
        );
      }
      const answer = String(completion?.choices?.[0]?.message?.content ?? "");
      const receiptId = response.headers.get("x-offrouter-receipt") ?? "";
      if (!/^[A-Za-z0-9_-]{6,160}$/.test(receiptId)) {
        throw new OffRouterError("NO_RECEIPT", "The answer names no receipt.");
      }
      const document: any = await receiptDocument(receiptId);
      const receipt = await ownVerifier.check(receiptId, document, enclave);
      return {
        answer,
        model: TEXT_MODEL,
        chargeUsd: response.headers.get("x-offrouter-charge-usd"),
        receipt,
        ...ownReceiptCovers(document, sent, raw),
        encrypted: false,
      };
    },
  };
}
