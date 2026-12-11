/** OffRouter client against a stand-in service; nothing leaves the machine. */
import { describe, expect, it } from "bun:test";
import { OFFROUTER_CONFIG } from "@heph/shared/config/offrouter";
import { findContractAddress } from "@heph/shared/contracts";
import { hashTypedData, keccak256, encodeAbiParameters, concat, toBytes, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  OffRouterError,
  accountDomainVersion,
  assertLoginMessage,
  createOffRouterClient,
  signInTypedData,
} from "../src/services/offrouter/client";

const ACCOUNT = "0x5f1d9b02222b3aa48ec81aeb32bf4109ee7f4175";
const HASH = `0x${"ab".repeat(32)}` as Hex;
const USDG = findContractAddress(4663, "USDG")!;
const transferInfo = {
  enabled: true,
  network: "eip155:4663",
  asset: { address: USDG },
  pay_to: OFFROUTER_CONFIG.treasury,
};

function standIn(answers: Record<string, unknown>, status = 200) {
  const seen: { url: string; init?: RequestInit }[] = [];
  const client = createOffRouterClient({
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
    (error: OffRouterError) => error.code,
  );

describe("payment details", () => {
  it("accepts only the pinned treasury, in USDG on Robinhood Chain", async () => {
    const { client } = standIn({ "/v1/keys/transfer": transferInfo });
    expect(await client.treasury()).toBe(OFFROUTER_CONFIG.treasury);
    for (const change of [
      { pay_to: ACCOUNT },
      { network: "eip155:8453" },
      { asset: { address: ACCOUNT } },
      { enabled: false },
    ]) {
      const other = standIn({ "/v1/keys/transfer": { ...transferInfo, ...change } });
      expect(await code(other.client.treasury())).toBe("TREASURY_MISMATCH");
    }
  });
});

describe("sign-in", () => {
  const nonce = "n0nce-123";
  const message = `Sign in to OffRouter\nAddress: ${ACCOUNT}\nNonce: ${nonce}`;

  it("signs only a plain-text challenge naming this account and its nonce", () => {
    expect(assertLoginMessage(message, ACCOUNT, nonce)).toBe(message);
    for (const bad of [
      "",
      `0x${"11".repeat(32)}`,
      JSON.stringify({ address: ACCOUNT, nonce }),
      `Nonce: ${nonce}`,
      `Address: ${ACCOUNT}`,
      message + "x".repeat(3_000),
      42,
    ]) {
      expect(() => assertLoginMessage(bad, ACCOUNT, nonce)).toThrow("Refusing to sign");
    }
  });

  it.each(["2", "3"])("builds the digest a version %s account checks", (version) => {
    const typed = signInTypedData(ACCOUNT, message, 4663, version);
    const id = (text: string) => keccak256(toBytes(text));
    const domain = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "uint256" },
          { type: "address" },
        ],
        [
          id("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
          id("HephAccount"),
          id(version),
          4663n,
          ACCOUNT,
        ],
      ),
    );
    const struct = keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "bytes32" }],
        [id("HephMessage(bytes32 hash)"), typed.message.hash],
      ),
    );
    expect(hashTypedData(typed)).toBe(keccak256(concat(["0x1901", domain, struct])));
  });

  it("takes the signing version from the account and refuses anything else", async () => {
    const reader = (domain: object) => ({ getEip712Domain: async () => ({ domain }) });
    const good = {
      name: "HephAccount",
      version: "3",
      chainId: 4663,
      verifyingContract: ACCOUNT as Hex,
    };
    expect(await accountDomainVersion(reader(good), ACCOUNT, 4663)).toBe("3");
    for (const bad of [
      { ...good, name: "Other" },
      { ...good, chainId: 5042 },
      { ...good, verifyingContract: USDG },
    ]) {
      expect(await code(accountDomainVersion(reader(bad), ACCOUNT, 4663))).toBe(
        "NOT_A_HEPH_ACCOUNT",
      );
    }
  });

  it("sends the challenge and the signature the documented way", async () => {
    const { client, seen } = standIn({
      "/v1/account/nonce": { nonce, message },
      "/v1/account/login": { token: "session-token", address: ACCOUNT },
    });
    const challenge = await client.challenge(ACCOUNT);
    const owner = privateKeyToAccount(`0x${"1".repeat(64)}`);
    const signature = await owner.signTypedData(
      signInTypedData(ACCOUNT, challenge.message, 4663, "2"),
    );
    expect(await client.login(ACCOUNT, challenge.nonce, signature)).toBe("session-token");
    expect(JSON.parse(String(seen[1].init?.body))).toEqual({
      address: ACCOUNT,
      nonce,
      signature,
    });
  });
});

describe("keys", () => {
  it("claims a transfer, tops it up and pauses it with the right credential", async () => {
    const { client, seen } = standIn({
      "/v1/account/keys/transfer": { data: { id: "k1", secret: "off_sk_test" } },
      "/v1/keys/topup/transfer": { ok: true },
      "/v1/keys/me/pause": { ok: true },
    });
    expect(await client.claimNewKey("session-token", HASH)).toBe("off_sk_test");
    await client.topUp("off_sk_test", HASH);
    await client.pause("off_sk_test");
    const auth = seen.map((r) => (r.init?.headers as Record<string, string>).authorization);
    expect(auth).toEqual(["Bearer session-token", "Bearer off_sk_test", "Bearer off_sk_test"]);
    expect(seen.every((r) => r.init?.redirect === "error")).toBe(true);
  });

  it("refuses a value that is not a transaction hash", () => {
    const { client, seen } = standIn({});
    expect(() => client.topUp("off_sk_test", "0x12")).toThrow("Not a transaction hash");
    expect(seen).toHaveLength(0);
  });

  it("reports the service's error code without leaking the key", async () => {
    const { client } = standIn({ "/v1/keys/me": { error: { code: "key_paused" } } }, 403);
    const error = await client.keyStatus("off_sk_secret").catch((e: OffRouterError) => e);
    expect(error).toBeInstanceOf(OffRouterError);
    expect((error as OffRouterError).code).toBe("key_paused");
    expect((error as OffRouterError).message).not.toContain("off_sk_secret");
  });
});
