/** Receipt checks, key storage and the freeze guard. No network: reports are built here. */
import { describe, expect, it } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { computeKeysetDigest, computeReportData, jcsBytes } from "@phala/aci-verifier";
import { ANAMNESIS_EVENT_TYPE, evidenceForEventType, evidenceLabel } from "@heph/anamnesis";
import { OffRouterError } from "../src/services/offrouter/client";
import { createFreezeGuard } from "../src/services/offrouter/guard";
import { open, readEncryptionKey, seal, type StoredKey } from "../src/services/offrouter/keys";
import { recordVendorReceipt } from "../src/services/offrouter/memory";
import { createReceiptVerifier } from "../src/services/offrouter/receipt";
import { clearInMemoryOutbox, getInMemoryOutbox } from "../src/services/memory-outbox";

// A stand-in enclave: its own Ed25519 key, bound into a report the real library checks.
const enclaveKey = generateKeyPairSync("ed25519");
const publicHex = enclaveKey.publicKey
  .export({ type: "spki", format: "der" })
  .subarray(-32)
  .toString("hex");
const keyset = {
  subject: null,
  not_after: Math.floor(Date.now() / 1000) + 86_400,
  receipt_signing_keys: [{ key_id: "receipt-1", algo: "ed25519", public_key: publicHex }],
  e2ee_public_keys: [],
};
const ID = "chatcmpl-abc123";

async function receipt(change: Record<string, unknown> = {}) {
  const body = {
    api_version: "aci/1",
    receipt_id: ID,
    key_id: "receipt-1",
    model: "qwen3-vl-30b",
    workload_keyset_digest: await computeKeysetDigest(keyset),
    endpoint: "/v1/chat/completions",
    method: "POST",
    served_at: Math.floor(Date.now() / 1000),
    event_log: [],
    ...change,
  };
  return {
    ...body,
    signature: sign(null, jcsBytes(body), enclaveKey.privateKey).toString("hex"),
  };
}

function verifier(document: unknown, options: { quoteOk?: boolean; staleReport?: boolean } = {}) {
  return createReceiptVerifier({
    baseUrl: "http://stand-in",
    fetch: async (url) => {
      if (url.includes("/attestation")) {
        const asked = new URL(url).searchParams.get("nonce")!;
        const nonce = options.staleReport ? "11".repeat(32) : asked;
        const digest = await computeKeysetDigest(keyset);
        return Response.json({
          api_version: "aci/1",
          workload_keyset_digest: digest,
          attestation: {
            tee_type: "tdx",
            workload_keyset: keyset,
            report_data: await computeReportData(digest, nonce),
          },
        });
      }
      return Response.json(document);
    },
    checkQuote: async () => ({ ok: options.quoteOk ?? true, status: "UpToDate" }),
    checkCompose: async () => ({ ok: true, composeHash: "release-1" }),
  });
}

describe("receipt verification", () => {
  it("accepts a receipt signed by the key the report binds", async () => {
    const result = await verifier(await receipt()).verify(ID);
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(result.attester).toBe(publicHex);
    expect(result.model).toBe("qwen3-vl-30b");
    expect(result.knownRelease).toBe(false);
    expect(result.receiptHash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("rejects a receipt with one byte changed", async () => {
    const genuine = await receipt();
    for (const forged of [
      { ...genuine, model: "qwen3-vl-30c" },
      { ...genuine, served_at: genuine.served_at + 1 },
      { ...genuine, signature: genuine.signature.replace(/.$/, (c) => (c === "0" ? "1" : "0")) },
      { ...genuine, extra: true },
      { ...genuine, key_id: "receipt-2" },
    ]) {
      const result = await verifier(forged).verify(ID);
      expect(result.valid).toBe(false);
    }
  });

  it("rejects another enclave, another request, and an expired key", async () => {
    for (const document of [
      await receipt({ workload_keyset_digest: `sha256:${"0".repeat(64)}` }),
      await receipt({ receipt_id: "chatcmpl-other" }),
      await receipt({ served_at: keyset.not_after + 1 }),
      { error: "not a receipt" },
    ]) {
      expect((await verifier(document).verify(ID)).valid).toBe(false);
    }
  });

  it("trusts no key from a report that fails", async () => {
    for (const options of [{ quoteOk: false }, { staleReport: true }]) {
      const error = await verifier(await receipt(), options)
        .verify(ID)
        .catch((e: OffRouterError) => e.code);
      expect(error).toBe("ATTESTATION_FAILED");
    }
  });

  it("refuses an id that could change the path", async () => {
    const error = await verifier({})
      .verify("../keys/me")
      .catch((e: OffRouterError) => e.code);
    expect(error).toBe("BAD_RECEIPT_ID");
  });
});

describe("memory records", () => {
  const machine = `0x${"7".repeat(64)}`;

  it("labels a verified receipt attested and a failed one reported, without content", async () => {
    clearInMemoryOutbox();
    const good = await verifier(await receipt({ answer: "SECRET ANSWER" })).verify(ID);
    await recordVendorReceipt(machine, good);
    await recordVendorReceipt(machine, {
      valid: false,
      receiptId: ID,
      receiptUrl: "u",
      receiptHash: null,
      reason: "failed checks: signature",
    });
    const [first, second] = getInMemoryOutbox();
    expect(first.eventType).toBe(ANAMNESIS_EVENT_TYPE.VENDOR_RECEIPT);
    expect(evidenceLabel(evidenceForEventType(first.eventType))).toBe("attested");
    expect(first.payload.attester).toBe(publicHex);
    expect(JSON.stringify(first.payload)).not.toContain("SECRET ANSWER");
    expect(second.eventType).toBe(ANAMNESIS_EVENT_TYPE.VENDOR_RECEIPT_INVALID);
    expect(evidenceLabel(evidenceForEventType(second.eventType))).toBe("reported");
  });
});

describe("key storage", () => {
  const key = readEncryptionKey("ab".repeat(32));

  it("seals a key so that only the same secret and machine open it", () => {
    const sealed = seal("off_sk_secret", "0xAA", key);
    expect(sealed).not.toContain("off_sk");
    expect(sealed).not.toBe(seal("off_sk_secret", "0xAA", key));
    expect(open(sealed, "0xaa", key)).toBe("off_sk_secret");
    expect(() => open(sealed, "0xbb", key)).toThrow("cannot be opened");
    expect(() => open(sealed, "0xaa", readEncryptionKey("cd".repeat(32)))).toThrow();
    expect(() => open(sealed.slice(0, -2), "0xaa", key)).toThrow();
  });

  it("needs a full-length secret", () => {
    for (const bad of [undefined, "", "abcd", "zz".repeat(32)]) {
      expect(() => readEncryptionKey(bad ?? "")).toThrow("64 hex");
    }
  });
});

describe("freeze guard", () => {
  function setup(frozen: Set<string>, pause: (key: string) => Promise<unknown>) {
    const keys: StoredKey[] = [
      { machineId: "m1", apiKey: "k1", pausedAt: null },
      { machineId: "m2", apiKey: "k2", pausedAt: null },
    ];
    const paused: string[] = [];
    const logs: string[] = [];
    const guard = createFreezeGuard({
      store: {
        list: async () => keys,
        markPaused: async (id) => {
          keys.find((k) => k.machineId === id)!.pausedAt = "now";
          paused.push(id);
        },
      },
      isFrozen: async (id) => frozen.has(id),
      pause,
      log: (line) => logs.push(line),
    });
    return { guard, paused, logs };
  }

  it("pauses only the frozen machine, once, and never resumes it", async () => {
    const frozen = new Set<string>();
    const calls: string[] = [];
    const { guard, paused } = setup(frozen, async (key) => calls.push(key));
    await guard.tick();
    expect(calls).toEqual([]);
    frozen.add("m1");
    await guard.tick();
    await guard.tick();
    frozen.delete("m1");
    await guard.tick();
    expect(calls).toEqual(["k1"]);
    expect(paused).toEqual(["m1"]);
  });

  it("retries a failed pause and accepts a key already paused", async () => {
    let attempts = 0;
    const { guard, paused, logs } = setup(new Set(["m1"]), async () => {
      attempts++;
      if (attempts === 1) throw new OffRouterError("UNREACHABLE", "no answer");
      throw new OffRouterError("key_paused", "paused", 403);
    });
    await guard.tick();
    expect(paused).toEqual([]);
    expect(logs[0]).toContain("ALERT");
    expect(logs[0]).not.toContain("k1");
    await guard.tick();
    expect(paused).toEqual(["m1"]);
  });
});
