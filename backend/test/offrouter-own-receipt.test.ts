/** Receipts of OffRouter's own model: bound to a quoted key and the published software. */
import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { privateKeyToAccount } from "viem/accounts";
import { createOwnReceiptVerifier, ownReceiptCovers } from "../src/services/offrouter/own-receipt";

// Throwaway keys standing in for the enclave and for somebody else.
const enclaveKey = privateKeyToAccount(`0x${"33".repeat(32)}`);
const otherKey = privateKeyToAccount(`0x${"44".repeat(32)}`);
const NONCE = "ab".repeat(32);
const COMPOSE = '{"docker_compose_file":"services: {}"}';
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const ID = "own_chatcmpl-test01";

function verifier(
  change: { nonce?: string; compose?: string; debug?: number; fake?: boolean } = {},
) {
  return createOwnReceiptVerifier("locksley-27b", {
    baseUrl: "http://stand-in",
    nonce: () => NONCE,
    fetch: async () =>
      Response.json({
        intel_quote: "00",
        signing_address: enclaveKey.address,
        info: { tcb_info: { app_compose: COMPOSE } },
      }),
    checkTdxQuote: async () => {
      if (change.fake) throw new Error("not genuine");
      return {
        reportData: Buffer.from(
          enclaveKey.address.slice(2).toLowerCase() + "0".repeat(24) + (change.nonce ?? NONCE),
          "hex",
        ),
        mrConfigId: Buffer.from("01" + sha(change.compose ?? COMPOSE) + "00".repeat(15), "hex"),
        tdAttributes: Uint8Array.from([change.debug ?? 0]),
      };
    },
  });
}

const text = `${sha("request")}:${sha("response")}`;
const receipt = async (signer = enclaveKey) => ({
  text,
  signature: await signer.signMessage({ message: text }),
  signing_address: signer.address,
});

describe("own-model receipts", () => {
  it("accepts a receipt signed by the quoted key", async () => {
    const own = verifier();
    const result = await own.check(ID, await receipt(), await own.establish());
    expect(result.valid).toBe(true);
  });

  it("rejects another signer and a changed text", async () => {
    const own = verifier();
    const enclave = await own.establish();
    expect((await own.check(ID, await receipt(otherKey), enclave)).valid).toBe(false);
    const altered = { ...(await receipt()), text: `x${text.slice(1)}` };
    expect((await own.check(ID, altered, enclave)).valid).toBe(false);
  });

  it("refuses a quote that is not genuine, stale, in debug mode or of other software", async () => {
    await expect(verifier({ fake: true }).establish()).rejects.toThrow("hardware quote");
    await expect(verifier({ nonce: "cd".repeat(32) }).establish()).rejects.toThrow("this request");
    await expect(verifier({ debug: 1 }).establish()).rejects.toThrow("debug");
    await expect(verifier({ compose: "{}" }).establish()).rejects.toThrow("software");
  });

  it("says whether the signed hashes cover the bytes held", () => {
    expect(ownReceiptCovers({ text }, "request", Buffer.from("response"))).toEqual({
      requestMatches: true,
      responseMatches: true,
      requestHash: sha("request"),
      responseHash: sha("response"),
    });
    expect(ownReceiptCovers({ text }, "other", Buffer.from("response")).requestMatches).toBe(false);
  });
});
