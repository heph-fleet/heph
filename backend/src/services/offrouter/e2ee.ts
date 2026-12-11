/**
 * Client side of "E2EE v2" for chat requests: message content is encrypted to a key that the
 * enclave's verified attestation report vouches for, and the answer is encrypted to a one-time
 * key made for that request. The OffRouter gateway in between sees ciphertext only.
 *
 * Written from the open protocol of `github.com/offrouter/mcp` (MIT, read 1 Dec 2026), X25519
 * only, on Node's own primitives. Per field: hex(ephemeral key (32) || nonce (12) ||
 * ciphertext || tag (16)), AES-256-GCM under HKDF-SHA256, with the field's place bound in.
 */
import {
  createCipheriv,
  createDecipheriv,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";
import { OffRouterError } from "./client";

export const E2EE_ALGO = "x25519-aes-256-gcm-hkdf-sha256";
const INFO = "aci.e2ee.v2.x25519";
const ANSWER_FIELDS = ["content", "reasoning", "reasoning_content"];

const fail = (message: string): never => {
  throw new OffRouterError("E2EE_FAILED", message);
};

export function x25519KeyPair() {
  const pair = generateKeyPairSync("x25519");
  const raw = Buffer.from(pair.publicKey.export({ format: "jwk" }).x!, "base64url");
  return { privateKey: pair.privateKey, publicKey: raw };
}

function publicKeyFrom(raw: Buffer): KeyObject {
  if (raw.length !== 32) fail("An X25519 public key is 32 bytes.");
  return createPublicKey({
    key: { kty: "OKP", crv: "X25519", x: raw.toString("base64url") },
    format: "jwk",
  });
}

function aesKey(privateKey: KeyObject, peer: Buffer): Buffer {
  const shared = diffieHellman({ privateKey, publicKey: publicKeyFrom(peer) });
  return Buffer.from(hkdfSync("sha256", shared, Buffer.alloc(0), INFO, 32));
}

export function sealField(recipient: Buffer, plaintext: string, aad: string): string {
  const ephemeral = x25519KeyPair();
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", aesKey(ephemeral.privateKey, recipient), nonce);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([ephemeral.publicKey, nonce, body, cipher.getAuthTag()]).toString("hex");
}

export function openField(privateKey: KeyObject, sealed: string, aad: string): string {
  if (!/^[0-9a-f]+$/i.test(sealed) || sealed.length % 2 || sealed.length < 120) {
    fail("Not a ciphertext.");
  }
  const bytes = Buffer.from(sealed, "hex");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    aesKey(privateKey, bytes.subarray(0, 32)),
    bytes.subarray(32, 44),
  );
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(bytes.subarray(bytes.length - 16));
  const body = decipher.update(bytes.subarray(44, bytes.length - 16));
  return Buffer.concat([body, decipher.final()]).toString("utf8");
}

// Canonical JSON (RFC 8785): the members are written in alphabetical order.
export const requestAad = (field: string, model: string, nonce: string, ts: number) =>
  JSON.stringify({ algo: E2EE_ALGO, field, model, nonce, purpose: "aci.e2ee.request.v2", ts });
export const responseAad = (field: string, id: string, model: string, nonce: string, ts: number) =>
  JSON.stringify({
    algo: E2EE_ALGO,
    field,
    id,
    model,
    nonce,
    purpose: "aci.e2ee.response.v2",
    ts,
  });

export interface ChatRequest {
  model: string;
  messages: Array<{ role: string; content: unknown }>;
  max_tokens?: number;
}

/**
 * Encrypts one request. `serviceKeys` must come from a verified report; `enclaveModel` is the
 * model's `e2ee.model` name, which every ciphertext is bound to.
 */
export function encryptChat(
  request: ChatRequest,
  serviceKeys: Array<{ algo?: string; public_key?: string }> | undefined,
  enclaveModel: string,
  now = Date.now(),
) {
  const service = serviceKeys?.find((key) => key.algo === E2EE_ALGO && key.public_key);
  if (!service) fail("The enclave report offers no X25519 key.");
  const recipient = Buffer.from(service!.public_key!.replace(/^0x/, ""), "hex");
  const client = x25519KeyPair();
  const nonce = randomBytes(32).toString("hex");
  const ts = Math.floor(now / 1000);
  if (!request.messages.length || request.messages.some((m) => m.content == null)) {
    fail("Every message needs content, so that nothing is sent in the clear.");
  }
  const messages = request.messages.map((message, i) => ({
    ...message,
    content: sealField(
      recipient,
      typeof message.content === "string" ? message.content : JSON.stringify(message.content),
      requestAad(`messages.${i}.content`, enclaveModel, nonce, ts),
    ),
  }));

  /** Opens every encrypted field of the first choice and returns its content. */
  function openChoice(completion: any, part: "message" | "delta"): string {
    const choice = completion.choices[0];
    const index = Number.isInteger(choice.index) ? choice.index : 0;
    const id = typeof completion.id === "string" ? completion.id : "";
    let content = "";
    for (const name of ANSWER_FIELDS) {
      const value = choice[part][name];
      if (typeof value !== "string" || !value) continue;
      const field = `choices.${index}.${part}.${name}`;
      try {
        const opened = openField(
          client.privateKey,
          value,
          responseAad(field, id, enclaveModel, nonce, ts),
        );
        if (name === "content") content = opened;
      } catch {
        fail("The answer did not decrypt with the key of this request.");
      }
    }
    return content;
  }

  return {
    body: { ...request, messages },
    headers: {
      "X-E2EE-Version": "2",
      "X-Client-Pub-Key": client.publicKey.toString("hex"),
      "X-Model-Pub-Key": recipient.toString("hex"),
      "X-E2EE-Nonce": nonce,
      "X-E2EE-Timestamp": String(ts),
    } as Record<string, string>,
    /**
     * The answer's text. Throws if it is not sealed to this request's key. Opening it does
     * not by itself prove who wrote it; only a matching receipt hash does that.
     */
    decryptAnswer(completion: any): string {
      if (!completion?.choices?.[0]?.message) return fail("The answer has no message.");
      return openChoice(completion, "message").trim();
    },
    /** The text of one streamed chunk; empty for a chunk without content. */
    decryptChunk(chunk: any): string {
      return chunk?.choices?.[0]?.delta ? openChoice(chunk, "delta") : "";
    },
  };
}
