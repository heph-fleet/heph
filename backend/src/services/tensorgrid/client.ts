/**
 * The parts of the TensorGrid API a machine account uses: EIP-4361 wallet sign-in, an API key
 * with a daily cap, random draws (the cheapest paid job, used as the proof of concept), and
 * receipt verification. Paths and fields come verbatim from `openapi.json` (read 10 Dec 2026,
 * https://api.tensorgrid.run/openapi.json) and were cross-checked against the live
 * `GET /api/v1/health` and a live `POST /api/v1/auth/nonce`. An API key or session token is
 * never logged or put in an error.
 */
import { getAddress, isAddress, isHash, type Address, type Hash } from "viem";
import { TENSORGRID_CONFIG } from "@heph/shared/config/tensorgrid";
import { findContractAddress } from "@heph/shared/contracts";

export class TensorGridError extends Error {
  constructor(
    public code: string,
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

export interface TensorGridDeps {
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  baseUrl?: string;
}

const MAX_MESSAGE = 2_000;

/**
 * Refuses to sign anything that is not this account's own EIP-4361 sign-in challenge on
 * Robinhood Chain. Mirrors `offrouter/client.ts`'s `assertLoginMessage`; the chain-id check
 * exists because a sign-in message can otherwise be replayed on another chain.
 */
export function assertLoginMessage(message: unknown, account: Address, nonce: string): string {
  const refuse = (why: string): never => {
    throw new TensorGridError("UNSAFE_MESSAGE", `Refusing to sign: ${why}.`);
  };
  if (typeof message !== "string" || !message.trim()) return refuse("the challenge is empty");
  if (message.length > MAX_MESSAGE) return refuse("the challenge is too long");
  if (/^\s*(0x[0-9a-f]*|\{[\s\S]*\})\s*$/i.test(message)) return refuse("it is not plain text");
  if (!message.toLowerCase().includes(account.toLowerCase())) {
    return refuse("it does not name this account");
  }
  if (!nonce || !message.includes(nonce)) return refuse("it does not contain the nonce");
  if (!message.includes(`Chain ID: ${TENSORGRID_CONFIG.chainId}`)) {
    return refuse("it is not scoped to Robinhood Chain");
  }
  return message;
}

export function createTensorGridClient(deps: TensorGridDeps = {}) {
  const send = deps.fetch ?? fetch;
  const base = deps.baseUrl ?? TENSORGRID_CONFIG.baseUrl;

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
      throw new TensorGridError("UNREACHABLE", `TensorGrid did not answer ${path}.`);
    }
    const json = (await response.json().catch(() => null)) as Record<string, any> | null;
    if (!response.ok) {
      const code = String(json?.error ?? "REQUEST_FAILED");
      throw new TensorGridError(code, `TensorGrid refused ${path} (${code}).`, response.status);
    }
    if (!json) throw new TensorGridError("BAD_RESPONSE", `TensorGrid sent no JSON for ${path}.`);
    return json;
  }

  const hashOnly = (txHash: Hash) => {
    if (!isHash(txHash)) throw new TensorGridError("BAD_HASH", "Not a transaction hash.");
    return { tx_hash: txHash };
  };

  return {
    /**
     * The address to pay and the network, read from the public, unauthenticated health check.
     * Must equal the pinned treasury, in USDG on Robinhood Chain, otherwise nothing is paid.
     */
    async treasury(): Promise<Address> {
      const info = await call("GET", "/api/v1/health");
      const usdg = findContractAddress(TENSORGRID_CONFIG.chainId, "USDG")!;
      const payTo = typeof info.pay_to === "string" && isAddress(info.pay_to) ? info.pay_to : null;
      if (
        info.ok !== true ||
        info.network?.chain_id !== TENSORGRID_CONFIG.chainId ||
        String(info.network?.asset).toUpperCase() !== "USDG" ||
        !payTo ||
        getAddress(payTo) !== getAddress(TENSORGRID_CONFIG.treasury)
      ) {
        throw new TensorGridError(
          "TREASURY_MISMATCH",
          "TensorGrid's payment details differ from the pinned ones. Nothing was paid.",
        );
      }
      // Sanity cross-check only: the token address itself is read from our own SSOT, not TensorGrid.
      if (usdg === undefined) {
        throw new TensorGridError("NOT_CONFIGURED", "USDG is not configured for this chain.");
      }
      return getAddress(payTo);
    },

    /** Step 1: the EIP-4361 challenge to sign with `personal_sign`. No transaction, no gas. */
    async challenge(account: Address): Promise<{ nonce: string; message: string }> {
      const answer = await call("POST", "/api/v1/auth/nonce", { address: account });
      const nonce = String(answer.nonce ?? "");
      return { nonce, message: assertLoginMessage(answer.message, account, nonce) };
    },

    /**
     * Step 2: exchanges the signature for a session token (`tgs_...`, 7 days). A deployed
     * account is checked under ERC-1271; an undeployed one must send an ERC-6492-wrapped
     * signature in the same field (TensorGrid's own description of `/api/v1/auth/verify`).
     */
    async login(nonce: string, signature: string): Promise<string> {
      const answer = await call("POST", "/api/v1/auth/verify", { nonce, signature });
      if (typeof answer.token !== "string" || !answer.token) {
        throw new TensorGridError("BAD_RESPONSE", "The login answer has no session token.");
      }
      return answer.token;
    },

    /** Ends a session token. */
    signOut: (session: string) => call("DELETE", "/api/v1/auth/session", undefined, session),

    /**
     * Creates an API key with a daily USDG spend cap. Session-signed in only: an API key
     * cannot create another one. The secret (`tgk_...`) is returned once.
     */
    async createApiKey(
      session: string,
      name: string,
      dailyCapUsdc: string,
    ): Promise<{ id: string; secret: string }> {
      const answer = await call(
        "POST",
        "/api/v1/account/keys",
        { name, daily_cap_usdc: dailyCapUsdc },
        session,
      );
      const key = answer.key ?? {};
      if (typeof key.secret !== "string" || !key.secret) {
        throw new TensorGridError("BAD_RESPONSE", "The key answer has no secret.");
      }
      return { id: String(key.id ?? ""), secret: key.secret };
    },

    /** Balance (available/held), open holds, and whether every key is paused. */
    account: (bearer: string) => call("GET", "/api/v1/account", undefined, bearer),

    /**
     * Kill switch for every key on the account. `{paused:false}` also resumes a stopped
     * account; refused with 409 `machine_frozen` while the linked machine is still frozen.
     * Session-signed in only.
     */
    pauseKeys: (session: string, paused: boolean) =>
      call("POST", "/api/v1/account/keys/pause", { paused }, session),

    /**
     * Stops the account (pause only): every key and every credit spend is refused until the
     * owner resumes from a signed-in session. Any bearer (stop token, session, or API key).
     */
    stopAccount: (bearer: string) => call("POST", "/api/v1/account/stop", undefined, bearer),

    /**
     * Claims a transfer as credit. Optional: a plain transfer to `pay_to` is credited to the
     * sending address on its own after ~40 blocks, smart accounts included, so this is only
     * for claiming it sooner. The same transfer is never credited twice.
     */
    deposit: (bearer: string, txHash: Hash) =>
      call("POST", "/api/v1/account/deposits", hashOnly(txHash), bearer),

    /** Asks to withdraw unused credit back to the signed-in wallet. Session-signed in only. */
    withdraw: (session: string, amountUsdc: string) =>
      call("POST", "/api/v1/account/withdrawals", { amount_usdc: amountUsdc }, session),

    /**
     * Free price check for a random draw: no auth, nothing stored or charged. Returns the
     * normalized request, its `request_hash`, and the exact price per backend.
     */
    randomQuote: (params: Record<string, unknown>) => call("POST", "/api/v1/random/quote", params),

    /**
     * Runs a random draw (the cheapest paid job: 0.0022 USDG on the `simulator` backend).
     * Bearer: a session token or an API key (credits path; no x402 header is sent here).
     */
    randomDraw: (bearer: string, params: Record<string, unknown>) =>
      call("POST", "/api/v1/random/draw", params, bearer),

    /**
     * Recomputes a receipt leaf from its canonical fields (pure math, reads nothing, no auth,
     * never charged). `matches` tells whether it equals the given `leaf`.
     */
    recomputeReceipt: (fields: Record<string, unknown>, leaf?: string) =>
      call("POST", "/api/v1/receipts/recompute", leaf ? { fields, leaf } : { fields }),

    /** Private receipt view (fields, recomputed leaf, chain anchor). Session or API key. */
    getReceipt: (bearer: string, jobId: string) =>
      call("GET", `/api/v1/receipts/${encodeURIComponent(jobId)}`, undefined, bearer),

    /** Public receipt view by leaf hash: no wallet, no job id, no auth. */
    verifyReceiptPublic: (leaf: string) =>
      call("GET", `/api/v1/receipts/verify/${encodeURIComponent(leaf)}`),

    /** Public verify view of a finished draw: every measured bit and TensorGrid's own recheck. */
    getDrawPublic: (leaf: string) =>
      call("GET", `/api/v1/random/draws/${encodeURIComponent(leaf)}`),
  };
}
