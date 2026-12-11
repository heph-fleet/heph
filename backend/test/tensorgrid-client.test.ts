/** TensorGrid client against a stand-in service; nothing leaves the machine. */
import { describe, expect, it } from "bun:test";
import { TENSORGRID_CONFIG } from "@heph/shared/config/tensorgrid";
import {
  assertLoginMessage,
  createTensorGridClient,
  TensorGridError,
} from "../src/services/tensorgrid/client";

const ACCOUNT = "0x21269fCBA3209119049F57E226CF265Baa054133";
const NONCE = "Aa6eoo3t7QxSHGMK";
const MESSAGE = `api.tensorgrid.run wants you to sign in with your Ethereum account:\n${ACCOUNT}\n\nSign in to TensorGrid. This only proves you own this wallet. It does not send a transaction or cost gas.\n\nURI: https://api.tensorgrid.run\nVersion: 1\nChain ID: 4663\nNonce: ${NONCE}\nIssued At: 2026-12-10T15:01:44.273Z\nExpiration Time: 2026-12-10T15:11:44.273Z`;

const health = {
  ok: true,
  network: { chain_id: 4663, asset: "USDG" },
  pay_to: TENSORGRID_CONFIG.treasury,
};

function standIn(answers: Record<string, unknown>, status = 200) {
  const seen: { url: string; init?: RequestInit }[] = [];
  const client = createTensorGridClient({
    baseUrl: "http://stand-in",
    fetch: async (url, init) => {
      seen.push({ url, init });
      const body = answers[url.replace("http://stand-in", "")];
      return new Response(JSON.stringify(body ?? {}), { status });
    },
  });
  return { client, seen };
}
const code = async (work: Promise<unknown>) =>
  work.then(
    () => "accepted",
    (error: TensorGridError) => error.code,
  );

describe("payment details", () => {
  it("accepts only the pinned treasury, in USDG on Robinhood Chain", async () => {
    const { client } = standIn({ "/api/v1/health": health });
    expect(await client.treasury()).toBe(TENSORGRID_CONFIG.treasury);
    for (const change of [
      { pay_to: ACCOUNT },
      { network: { chain_id: 8453, asset: "USDG" } },
      { network: { chain_id: 4663, asset: "USDC" } },
      { ok: false },
    ]) {
      const other = standIn({ "/api/v1/health": { ...health, ...change } });
      expect(await code(other.client.treasury())).toBe("TREASURY_MISMATCH");
    }
  });
});

describe("sign-in", () => {
  it("signs only a plain-text EIP-4361 challenge naming this account, its nonce, and chain 4663", () => {
    expect(assertLoginMessage(MESSAGE, ACCOUNT, NONCE)).toBe(MESSAGE);
    for (const bad of [
      "",
      `0x${"11".repeat(32)}`,
      JSON.stringify({ address: ACCOUNT, nonce: NONCE }),
      MESSAGE.replace(`Nonce: ${NONCE}`, "Nonce: other"),
      MESSAGE.replace(ACCOUNT, `0x${"0".repeat(40)}`),
      MESSAGE.replace("Chain ID: 4663", "Chain ID: 5042"),
      MESSAGE + "x".repeat(3_000),
      42,
    ]) {
      expect(() => assertLoginMessage(bad, ACCOUNT, NONCE)).toThrow("Refusing to sign");
    }
  });

  it("sends the challenge and the signature the documented way", async () => {
    const { client, seen } = standIn({
      "/api/v1/auth/nonce": { nonce: NONCE, message: MESSAGE, expires_at: "soon" },
      "/api/v1/auth/verify": { token: "tgs_session", address: ACCOUNT, expires_at: "soon" },
    });
    const challenge = await client.challenge(ACCOUNT as `0x${string}`);
    expect(challenge.nonce).toBe(NONCE);
    expect(await client.login(challenge.nonce, "0xsignature")).toBe("tgs_session");
    expect(JSON.parse(String(seen[1].init?.body))).toEqual({
      nonce: NONCE,
      signature: "0xsignature",
    });
  });

  it("refuses a login answer with no session token", async () => {
    const { client } = standIn({
      "/api/v1/auth/nonce": { nonce: NONCE, message: MESSAGE },
      "/api/v1/auth/verify": {},
    });
    expect(await code(client.login(NONCE, "0xsig"))).toBe("BAD_RESPONSE");
  });
});

describe("keys and jobs", () => {
  it("creates an API key with the daily cap, and reports the service's error without leaking it", async () => {
    const { client, seen } = standIn({
      "/api/v1/account/keys": { key: { id: "k1", secret: "tgk_test" } },
    });
    const created = await client.createApiKey("tgs_session", "heph-robot", "0.1");
    expect(created).toEqual({ id: "k1", secret: "tgk_test" });
    const auth = (seen[0].init?.headers as Record<string, string>).authorization;
    expect(auth).toBe("Bearer tgs_session");
    expect(JSON.parse(String(seen[0].init?.body))).toEqual({
      name: "heph-robot",
      daily_cap_usdc: "0.1",
    });

    const refused = standIn({ "/api/v1/account/keys": { error: "session_required" } }, 403);
    const error = await refused.client
      .createApiKey("tgk_fake", "x", "0.1")
      .catch((e: TensorGridError) => e);
    expect(error).toBeInstanceOf(TensorGridError);
    expect((error as TensorGridError).code).toBe("session_required");
    expect((error as TensorGridError).message).not.toContain("tgk_fake");
  });

  it("refuses a deposit without a transaction hash", () => {
    const { client, seen } = standIn({});
    expect(() => client.deposit("tgk_test", "0x12" as any)).toThrow("Not a transaction hash");
    expect(seen).toHaveLength(0);
  });

  it("sends a draw with the credits bearer and no x402 header", async () => {
    const { client, seen } = standIn({
      "/api/v1/random/draw": { job_id: "job1", receipt: { leaf: "0xleaf" } },
    });
    await client.randomDraw("tgk_test", { backend: "simulator", mode: "coin", count: 1 });
    const auth = (seen[0].init?.headers as Record<string, string>).authorization;
    expect(auth).toBe("Bearer tgk_test");
    expect(seen[0].init?.redirect).toBe("error");
  });

  it("recomputes a receipt leaf with no auth header at all", async () => {
    const { client, seen } = standIn({
      "/api/v1/receipts/recompute": { leaf: "0xabc", matches: true },
    });
    const result = await client.recomputeReceipt({ a: 1 }, "0xabc");
    expect(result).toEqual({ leaf: "0xabc", matches: true });
    expect((seen[0].init?.headers as Record<string, string>).authorization).toBeUndefined();
  });
});
