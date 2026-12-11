/**
 * The parts of the OffRouter API a machine account uses: wallet sign-in, funding a key with a
 * USDG transfer, and pausing it. Paths and fields follow their public documentation and web
 * client (read 1 Dec 2026). An API key or session token is never logged or put in an error.
 */
import {
  getAddress,
  hashMessage,
  isAddress,
  isHash,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { OFFROUTER_CONFIG } from "@heph/shared/config/offrouter";
import { findContractAddress } from "@heph/shared/contracts";

export class OffRouterError extends Error {
  constructor(
    public code: string,
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

export interface OffRouterDeps {
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  baseUrl?: string;
}

const MAX_MESSAGE = 2_000;

/** Reads an account's EIP-712 domain, as a viem public client does (EIP-5267). */
export interface DomainReader {
  getEip712Domain(args: { address: Address }): Promise<{
    domain: { name?: string; version?: string; chainId?: number; verifyingContract?: Address };
  }>;
}

/**
 * The version an account signs with ("2" or "3"), read from the account itself. A signature made
 * for another version is refused by the account.
 */
export async function accountDomainVersion(
  chain: DomainReader,
  account: Address,
  chainId: number,
): Promise<string> {
  const { domain } = await chain.getEip712Domain({ address: account });
  if (
    domain.name !== "HephAccount" ||
    !domain.version ||
    Number(domain.chainId) !== chainId ||
    !domain.verifyingContract ||
    getAddress(domain.verifyingContract) !== getAddress(account)
  ) {
    throw new OffRouterError("NOT_A_HEPH_ACCOUNT", "This address is not a HEPH machine account.");
  }
  return domain.version;
}

/**
 * What the account owner signs to sign in as the account. The vendor checks the signature with
 * `isValidSignature(hashMessage(message), signature)`; the account expects the owner to sign
 * that hash wrapped for this one account and its version (see `accountDomainVersion`).
 */
export function signInTypedData(
  account: Address,
  message: string,
  chainId: number,
  version: string,
) {
  return {
    domain: { name: "HephAccount", version, chainId, verifyingContract: account },
    types: { HephMessage: [{ name: "hash", type: "bytes32" }] },
    primaryType: "HephMessage" as const,
    message: { hash: hashMessage(message) },
  };
}

/** Refuses to sign anything that is not the login challenge of this account. */
export function assertLoginMessage(message: unknown, account: Address, nonce: string): string {
  const refuse = (why: string): never => {
    throw new OffRouterError("UNSAFE_MESSAGE", `Refusing to sign: ${why}.`);
  };
  if (typeof message !== "string" || !message.trim()) return refuse("the challenge is empty");
  if (message.length > MAX_MESSAGE) return refuse("the challenge is too long");
  if (/^\s*(0x[0-9a-f]*|\{[\s\S]*\})\s*$/i.test(message)) return refuse("it is not plain text");
  if (!message.toLowerCase().includes(account.toLowerCase())) {
    return refuse("it does not name this account");
  }
  if (!nonce || !message.includes(nonce)) return refuse("it does not contain the nonce");
  return message;
}

export function createOffRouterClient(deps: OffRouterDeps = {}) {
  const send = deps.fetch ?? fetch;
  const base = deps.baseUrl ?? OFFROUTER_CONFIG.baseUrl;

  async function call(method: string, path: string, body?: unknown, bearer?: string) {
    let response: Response;
    try {
      response = await send(base + path, {
        method,
        headers: {
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new OffRouterError("UNREACHABLE", `OffRouter did not answer ${path}.`);
    }
    const json = (await response.json().catch(() => null)) as Record<string, any> | null;
    if (!response.ok) {
      const code = String(json?.error?.code ?? json?.code ?? "REQUEST_FAILED");
      throw new OffRouterError(code, `OffRouter refused ${path} (${code}).`, response.status);
    }
    if (!json) throw new OffRouterError("BAD_RESPONSE", `OffRouter sent no JSON for ${path}.`);
    return json;
  }

  /** A 402 offer for `path`. Asking costs nothing; the caller checks the offer before signing. */
  async function offerAt(path: string, amountUsd: number, bearer?: string): Promise<any> {
    let response: Response;
    try {
      response = await send(base + path, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        },
        body: JSON.stringify({ amount_usd: amountUsd }),
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new OffRouterError("UNREACHABLE", `OffRouter did not answer ${path}.`);
    }
    const header = response.headers.get("payment-required");
    const body = (await response.json().catch(() => null)) as Record<string, any> | null;
    if (response.status !== 402) {
      const code = String(body?.error?.code ?? "NO_OFFER");
      throw new OffRouterError(code, `OffRouter gave no offer (${code}).`, response.status);
    }
    if (header) {
      try {
        return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
      } catch {
        // The body carries the same offer.
      }
    }
    if (!body?.accepts) throw new OffRouterError("BAD_RESPONSE", "The offer is unreadable.");
    return body;
  }

  /** A new key is shown once; the field name is not documented, so the prefix identifies it. */
  function findKey(value: unknown): string | null {
    if (typeof value === "string") return value.startsWith("off_sk_") ? value : null;
    if (!value || typeof value !== "object") return null;
    for (const item of Object.values(value)) {
      const found = findKey(item);
      if (found) return found;
    }
    return null;
  }

  const hashOnly = (txHash: Hash) => {
    if (!isHash(txHash)) throw new OffRouterError("BAD_HASH", "Not a transaction hash.");
    return { tx_hash: txHash };
  };

  return {
    /**
     * The address to pay. It must equal the pinned treasury, in USDG on Robinhood Chain,
     * otherwise nothing is paid.
     */
    async treasury(): Promise<Address> {
      const info = await call("GET", "/v1/keys/transfer");
      const usdg = findContractAddress(OFFROUTER_CONFIG.chainId, "USDG")!;
      const payTo = typeof info.pay_to === "string" && isAddress(info.pay_to) ? info.pay_to : null;
      if (
        info.enabled !== true ||
        info.network !== `eip155:${OFFROUTER_CONFIG.chainId}` ||
        String(info.asset?.address).toLowerCase() !== usdg.toLowerCase() ||
        !payTo ||
        getAddress(payTo) !== getAddress(OFFROUTER_CONFIG.treasury)
      ) {
        throw new OffRouterError(
          "TREASURY_MISMATCH",
          "OffRouter's payment details differ from the pinned ones. Nothing was paid.",
        );
      }
      return getAddress(payTo);
    },

    /** Step 1: the challenge to sign. */
    async challenge(account: Address): Promise<{ nonce: string; message: string }> {
      const answer = await call("POST", "/v1/account/nonce", { address: account });
      const nonce = String(answer.nonce ?? "");
      return { nonce, message: assertLoginMessage(answer.message, account, nonce) };
    },

    /** Step 2: exchanges the owner's signature for a session token. */
    async login(account: Address, nonce: string, signature: Hex): Promise<string> {
      const answer = await call("POST", "/v1/account/login", {
        address: account,
        nonce,
        signature,
      });
      if (typeof answer.token !== "string" || !answer.token) {
        throw new OffRouterError("BAD_RESPONSE", "The login answer has no session token.");
      }
      return answer.token;
    },

    /**
     * The price of a prepaid key, quoted by OffRouter in a 402 answer. Nothing is paid by asking.
     * The offer is checked by the caller before anything is signed.
     */
    keyOffer: (amountUsd: number) => offerAt("/v1/keys", amountUsd),

    /** The price of adding to an existing key (the key proves which one). Pays nothing. */
    topUpOffer: (key: string, amountUsd: number) => offerAt("/v1/keys/topup", amountUsd, key),

    /** Pays a top-up with a signed x402 payment. The answer never carries a key to the caller. */
    async payTopUp(key: string, amountUsd: number, paymentHeader: string) {
      let response: Response;
      try {
        response = await send(base + "/v1/keys/topup", {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            authorization: `Bearer ${key}`,
            "payment-signature": paymentHeader,
          },
          body: JSON.stringify({ amount_usd: amountUsd }),
          redirect: "error",
          signal: AbortSignal.timeout(60_000),
        });
      } catch {
        throw new OffRouterError("UNREACHABLE", "OffRouter did not answer the top-up.");
      }
      const body = (await response.json().catch(() => null)) as Record<string, any> | null;
      if (!response.ok) {
        const code = String(body?.error?.code ?? "PAYMENT_REFUSED");
        throw new OffRouterError(code, `OffRouter refused the top-up (${code}).`, response.status);
      }
      return { result: body ?? {}, settlement: response.headers.get("payment-response") };
    },

    /**
     * Pays a key with a signed x402 payment and returns the key, shown once. The answer's shape
     * is not documented, so the key is looked for in the body and in the headers by its prefix.
     * If it is not found, the payment may still have settled: the caller must raise an alert.
     */
    async buyKey(
      amountUsd: number,
      paymentHeader: string,
    ): Promise<{ apiKey: string; settlement: string | null }> {
      let response: Response;
      try {
        response = await send(base + "/v1/keys", {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            "payment-signature": paymentHeader,
          },
          body: JSON.stringify({ amount_usd: amountUsd }),
          redirect: "error",
          signal: AbortSignal.timeout(60_000),
        });
      } catch {
        throw new OffRouterError("UNREACHABLE", "OffRouter did not answer the payment.");
      }
      const body = (await response.json().catch(() => null)) as Record<string, any> | null;
      if (!response.ok) {
        const code = String(body?.error?.code ?? "PAYMENT_REFUSED");
        throw new OffRouterError(code, `OffRouter refused the payment (${code}).`, response.status);
      }
      let apiKey = findKey(body);
      if (!apiKey) {
        for (const value of response.headers.values()) {
          apiKey = findKey(value);
          if (apiKey) break;
        }
      }
      if (!apiKey) {
        throw new OffRouterError(
          "NO_KEY_IN_ANSWER",
          "The payment was accepted but the answer has no key.",
          502,
        );
      }
      return { apiKey, settlement: response.headers.get("payment-response") };
    },

    /** Claims a transfer the account sent as a new key. */
    async claimNewKey(session: string, txHash: Hash): Promise<string> {
      const answer = await call("POST", "/v1/account/keys/transfer", hashOnly(txHash), session);
      const key = findKey(answer);
      if (!key) throw new OffRouterError("BAD_RESPONSE", "The claim answer has no key.");
      return key;
    },

    topUp: (key: string, txHash: Hash) =>
      call("POST", "/v1/keys/topup/transfer", hashOnly(txHash), key),

    keyStatus: (key: string) => call("GET", "/v1/keys/me", undefined, key),

    /** The key stops itself. Only the owner's session can start it again. */
    pause: (key: string) => call("POST", "/v1/keys/me/pause", undefined, key),

    /** Closes the key; its remaining balance returns to the account that funded it. */
    close: (key: string) => call("DELETE", "/v1/keys/me", undefined, key),

    resume: (session: string, keyId: string) =>
      call("POST", `/v1/account/keys/${encodeURIComponent(keyId)}/resume`, {}, session),
  };
}
