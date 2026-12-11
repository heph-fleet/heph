/** Encrypted picture questions and the team routes, against stand-ins. No network. */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { computeKeysetDigest, computeReportData, hashBody, jcsBytes } from "@phala/aci-verifier";
import { createOffRouterRoute, type OffRouterRouteDeps } from "../src/routes/offrouter";
import { OffRouterError } from "../src/services/offrouter/client";
import {
  E2EE_ALGO,
  encryptChat,
  openField,
  requestAad,
  responseAad,
  sealField,
  x25519KeyPair,
} from "../src/services/offrouter/e2ee";
import {
  altered,
  DEMO_QUESTION,
  runDemoCheck,
  streamChunks,
  withoutGatewayEvents,
} from "../src/services/offrouter/demo-check";
import { createPrivateInference, imageDataUrl } from "../src/services/offrouter/inference";
import type { KeyRecord } from "../src/services/offrouter/keys";

const MODEL = "google/gemma-4-31b-it";
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const RECEIPT = "chatcmpl-flow01";

// The enclave's side: its encryption key, its receipt key, and the answer it seals.
const enclaveBox = x25519KeyPair();
const signer = generateKeyPairSync("ed25519");
const keyset = {
  subject: null,
  not_after: Math.floor(Date.now() / 1000) + 86_400,
  receipt_signing_keys: [
    {
      key_id: "r1",
      algo: "ed25519",
      public_key: signer.publicKey
        .export({ type: "spki", format: "der" })
        .subarray(-32)
        .toString("hex"),
    },
  ],
  e2ee_public_keys: [{ algo: E2EE_ALGO, public_key: enclaveBox.publicKey.toString("hex") }],
};

function stand(options: { applied?: boolean; otherModel?: boolean; tamper?: boolean } = {}) {
  const sent: string[] = [];
  let receipt: any;
  const inference = createPrivateInference({
    baseUrl: "http://stand-in",
    wait: async () => {},
    checkQuote: async () => ({ ok: true }),
    checkCompose: async () => ({ ok: true, composeHash: "release" }),
    fetch: async (url, init) => {
      if (url.endsWith("/v1/models")) {
        return Response.json({
          data: [
            { id: "gemma-4-31b", input_modalities: ["text", "image"], e2ee: { model: MODEL } },
            { id: "text-only", input_modalities: ["text"], e2ee: { model: "x" } },
          ],
        });
      }
      if (url.includes("/attestation")) {
        const nonce = new URL(url).searchParams.get("nonce")!;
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
      if (url.includes("/receipts/")) return Response.json(receipt);

      const headers = init!.headers as Record<string, string>;
      sent.push(String(init!.body));
      const request = JSON.parse(String(init!.body));
      const nonce = headers["X-E2EE-Nonce"];
      const ts = Number(headers["X-E2EE-Timestamp"]);
      // The enclave opens the request.
      const plain = openField(
        enclaveBox.privateKey,
        request.messages[0].content,
        requestAad("messages.0.content", MODEL, nonce, ts),
      );
      const parts = JSON.parse(plain);
      const client = Buffer.from(headers["X-Client-Pub-Key"], "hex");
      const content = sealField(
        client,
        `Yes. You asked: ${parts[0].text}`,
        responseAad(
          "choices.0.message.content",
          RECEIPT,
          options.otherModel ? "other/model" : MODEL,
          nonce,
          ts,
        ),
      );
      const raw = JSON.stringify({ id: RECEIPT, choices: [{ index: 0, message: { content } }] });
      const body = {
        api_version: "aci/1",
        receipt_id: RECEIPT,
        key_id: "r1",
        model: MODEL,
        workload_keyset_digest: await computeKeysetDigest(keyset),
        served_at: Math.floor(Date.now() / 1000),
        event_log: [
          {
            type: "request.received",
            // The decrypted plaintext keeps the alias the client sent, not the enclave's
            // canonical id for it (a real receipt was checked against this on 10 Dec 2026).
            body_hash: await hashBody(
              JSON.stringify({
                ...request,
                messages: [{ role: "user", content: parts }],
              }),
            ),
          },
          { type: "response.returned", body_hash: await hashBody(raw) },
        ],
      };
      receipt = {
        ...body,
        signature: sign(null, jcsBytes(body), signer.privateKey).toString("hex"),
      };
      return new Response(options.tamper ? `${raw} ` : raw, {
        headers: {
          "x-e2ee-applied": options.applied === false ? "false" : "true",
          "x-offrouter-receipt": RECEIPT,
          "x-offrouter-charge-usd": "0.0004",
        },
      });
    },
  });
  return { inference, sent };
}

const ask = (setup: ReturnType<typeof stand>, model?: string) =>
  setup.inference.ask({
    apiKey: "off_sk_test",
    image: PNG,
    question: "Is there a package on the shelf?",
    model,
  });
const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: OffRouterError) => error.code,
  );

describe("private picture question", () => {
  it("sends neither the question nor the picture in the clear, and verifies the receipt", async () => {
    const setup = stand();
    const result = await ask(setup);
    expect(result.answer).toBe("Yes. You asked: Is there a package on the shelf?");
    expect(result.receipt.valid).toBe(true);
    expect(result.responseMatches).toBe(true);
    expect(result.requestMatches).toBe(true);
    expect(setup.sent[0]).not.toContain("package");
    expect(setup.sent[0]).not.toContain("base64");
    expect(setup.sent[0]).not.toContain(Buffer.from(PNG).toString("base64"));
  });

  it("refuses an answer the enclave did not seal for this request", async () => {
    expect(await codeOf(ask(stand({ applied: false })))).toBe("E2EE_FAILED");
    expect(await codeOf(ask(stand({ otherModel: true })))).toBe("E2EE_FAILED");
  });

  it("reports a receipt that does not cover the bytes received", async () => {
    expect((await ask(stand({ tamper: true }))).responseMatches).toBe(false);
  });

  it("sends nothing for a model that cannot take an encrypted picture", async () => {
    const setup = stand();
    expect(await codeOf(ask(setup, "text-only"))).toBe("MODEL_UNUSABLE");
    expect(setup.sent).toHaveLength(0);
  });

  it("takes only a small PNG or JPEG", () => {
    expect(imageDataUrl(PNG)).toStartWith("data:image/png;base64,");
    expect(imageDataUrl(Uint8Array.from([0xff, 0xd8, 0xff, 0]))).toStartWith("data:image/jpeg");
    expect(() => imageDataUrl(Uint8Array.from([1, 2, 3]))).toThrow("PNG or JPEG");
    const large = new Uint8Array(1_000_001);
    large.set(PNG);
    expect(() => imageDataUrl(large)).toThrow("PNG or JPEG");
  });

  it("refuses to encrypt when the report has no key or a message has no content", () => {
    const request = { model: "m", messages: [{ role: "user", content: "hi" }] };
    expect(() => encryptChat(request, [], MODEL)).toThrow("X25519");
    expect(() =>
      encryptChat(
        { model: "m", messages: [{ role: "user", content: null }] },
        keyset.e2ee_public_keys,
        MODEL,
      ),
    ).toThrow("content");
  });
});

/** The public demo, streaming: the answer is sealed chunk by chunk. */
function demoStand(
  options: { remaining?: number; wrongBytes?: boolean; notesUnsigned?: boolean } = {},
) {
  let receipt: any;
  const sent: string[] = [];
  return {
    sent,
    run: () =>
      runDemoCheck({
        baseUrl: "http://stand-in",
        wait: async () => {},
        checkQuote: async () => ({ ok: true }),
        checkCompose: async () => ({ ok: true, composeHash: "release-release-release" }),
        fetch: async (url, init) => {
          if (url.endsWith("/v1/demo")) {
            return Response.json({
              enabled: true,
              models: ["gemma-4-31b"],
              remaining: options.remaining ?? 5,
            });
          }
          if (url.endsWith("/v1/models")) {
            return Response.json({ data: [{ id: "gemma-4-31b", e2ee: { model: MODEL } }] });
          }
          if (url.includes("/attestation")) {
            const nonce = new URL(url).searchParams.get("nonce")!;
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
          if (url.includes("/receipts/")) return Response.json(receipt);
          sent.push(String(init!.body));
          const headers = init!.headers as Record<string, string>;
          const client = Buffer.from(headers["X-Client-Pub-Key"], "hex");
          const seal = (part: string) =>
            sealField(
              client,
              part,
              responseAad(
                "choices.0.delta.content",
                RECEIPT,
                MODEL,
                headers["X-E2EE-Nonce"],
                Number(headers["X-E2EE-Timestamp"]),
              ),
            );
          const line = (content: string) =>
            `data: ${JSON.stringify({ id: RECEIPT, choices: [{ index: 0, delta: { content } }] })}\n\n`;
          const raw = `event: offrouter.forwarded\ndata: {}\n\n${line(seal("rea"))}${line(seal("dy"))}data: [DONE]\n\n`;
          const body = {
            api_version: "aci/1",
            receipt_id: RECEIPT,
            key_id: "r1",
            model: MODEL,
            workload_keyset_digest: await computeKeysetDigest(keyset),
            served_at: Math.floor(Date.now() / 1000),
            event_log: [
              {
                type: "request.received",
                body_hash: await hashBody(
                  JSON.stringify({
                    model: MODEL,
                    messages: [{ role: "user", content: DEMO_QUESTION }],
                    max_tokens: 64,
                    stream: true,
                  }),
                ),
              },
              {
                type: "response.returned",
                body_hash: await hashBody(options.notesUnsigned ? withoutGatewayEvents(raw) : raw),
              },
            ],
          };
          receipt = {
            ...body,
            signature: sign(null, jcsBytes(body), signer.privateKey).toString("hex"),
          };
          return new Response(options.wrongBytes ? `${raw}\n` : raw, {
            headers: { "x-e2ee-applied": "true", "x-offrouter-receipt": RECEIPT },
          });
        },
      }),
  };
}

describe("free demo check", () => {
  it("passes every step against a streaming stand-in, sending no plain question", async () => {
    const demo = demoStand();
    const report = await demo.run();
    expect(report.steps.filter((step) => !step.ok)).toEqual([]);
    expect(report.steps).toHaveLength(9);
    expect(report.steps.find((step) => step.name === "answer decrypted")?.detail).toBe('"ready"');
    expect(demo.sent[0]).not.toContain("single word");
  });

  it("stops without sending when no call is left, and reports a mismatch", async () => {
    const empty = demoStand({ remaining: 0 });
    expect((await empty.run()).passed).toBe(false);
    expect(empty.sent).toHaveLength(0);
    const report = await demoStand({ wrongBytes: true }).run();
    expect(report.steps.filter((step) => !step.ok).map((step) => step.name)).toEqual([
      "receipt covers the answer",
    ]);
  });

  it("matches a hash that leaves out the gateway's own events, and says so", async () => {
    const report = await demoStand({ notesUnsigned: true }).run();
    expect(report.passed).toBe(true);
    expect(report.steps.at(-1)?.detail).toContain("left out");
    expect(report.response).toContain("offrouter.forwarded");
  });

  it("removes only the gateway's own event blocks", () => {
    const kept = 'data: {"a":1}\r\n\r\nevent: other\ndata: {}\n\ndata: [DONE]\n\n';
    expect(withoutGatewayEvents("event: offrouter.stored\ndata: {}\n\n" + kept)).toBe(kept);
    expect(withoutGatewayEvents(kept)).toBe(kept);
  });

  it("reads data lines only and changes one signed value", () => {
    const lines = ["event: x", 'data: {"a":1}', 'data: {"b":2}', "data: [DONE]"];
    expect(streamChunks(lines.join("\n"))).toEqual([{ b: 2 }]);
    expect(altered({ served_at: 5, model: "m" })).toEqual({ served_at: 6, model: "m" });
  });
});

describe("team routes", () => {
  const before = { ...process.env };
  const MACHINE = `0x${"a".repeat(64)}`;
  const TX = `0x${"1".repeat(64)}`;
  const OTHER_TX = `0x${"2".repeat(64)}`;

  beforeAll(() => {
    process.env.OFFROUTER_ENABLED = "true";
    process.env.ADMIN_API_KEY = "test-admin";
  });
  afterAll(() => {
    process.env.OFFROUTER_ENABLED = before.OFFROUTER_ENABLED ?? "";
    process.env.ADMIN_API_KEY = before.ADMIN_API_KEY ?? "";
  });

  function setup() {
    const state = {
      frozen: false,
      closeFails: false,
      units: 50_000n,
      key: null as KeyRecord | null,
    };
    const calls: string[] = [];
    let failing = 0;
    const deps: OffRouterRouteDeps = {
      store: {
        get: async () => state.key,
        save: async (machineId, apiKey, claimTx = "", units = 0n) => {
          if (failing-- > 0) throw new Error("database away");
          state.key = {
            machineId,
            apiKey,
            claimTx,
            creditedUnits: units,
            frozenDetectedAt: null,
            pausedAt: null,
            refusedAt: null,
          };
        },
        addCredit: async (_, units) => void (state.key!.creditedUnits += units),
        markRefused: async (_, at) => void (state.key!.refusedAt ??= at.toISOString()),
        markResumed: async () => void (state.key!.pausedAt = null),
        remove: async () => void (state.key = null),
      },
      api: {
        claimNewKey: async () => (calls.push("claim"), "off_sk_new"),
        topUp: async () => (calls.push("topup"), { key: "off_sk_leak", balance: 1 }),
        keyStatus: async () => ({ key: "off_sk_leak" }),
        resume: async () => (calls.push("resume"), {}),
        pause: async () => (calls.push("pause"), {}),
        close: async () => {
          if (state.closeFails) throw new OffRouterError("UNREACHABLE", "no answer");
          calls.push("close");
          return { refund: "off_sk_leak" };
        },
      } as any,
      inference: {
        ask: async () => {
          calls.push("ask");
          if (state.key!.pausedAt) throw new OffRouterError("key_paused", "paused", 403);
          return { answer: "yes", receipt: { valid: true }, responseMatches: true } as any;
        },
      },
      readTransfer: async () => ({ machineId: MACHINE, units: state.units }),
      isFrozen: async () => state.frozen,
      record: (async () => calls.push("record")) as any,
    };
    const route = createOffRouterRoute(() => deps);
    async function post(path: string, body: unknown, admin: string | null = "test-admin") {
      const response = await route.request(path, {
        method: "POST",
        headers: admin ? { "x-admin-key": admin } : {},
        body: JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, text };
    }
    return { state, calls, post, failSaves: (times: number) => void (failing = times) };
  }
  const claim = { txHash: TX, sessionToken: "session" };
  const question = {
    machineId: MACHINE,
    imageBase64: Buffer.from(PNG).toString("base64"),
    question: "?",
  };

  it("is closed to others, and absent when switched off", async () => {
    const { post, calls } = setup();
    expect((await post("/claim", claim, null)).status).toBe(401);
    expect((await post("/claim", claim, "wrong")).status).toBe(401);
    process.env.OFFROUTER_ENABLED = "";
    expect((await post("/claim", claim)).status).toBe(404);
    process.env.OFFROUTER_ENABLED = "true";
    expect(calls).toEqual([]);
  });

  it("stores a claimed key without ever returning it", async () => {
    const { post, state } = setup();
    const answer = await post("/claim", claim);
    expect(answer.status).toBe(200);
    expect(answer.text).not.toContain("off_sk");
    expect(state.key?.apiKey).toBe("off_sk_new");
    expect((await post("/status", { machineId: MACHINE })).text).not.toContain("off_sk_");
  });

  it("keeps the stored key when a transfer is claimed again", async () => {
    const { post, state, calls } = setup();
    await post("/claim", claim);
    state.key!.apiKey = "off_sk_first";
    expect((await post("/claim", claim)).text).toContain("CLAIMED_TWICE");
    expect((await post("/claim", { ...claim, txHash: OTHER_TX })).text).toContain("KEY_EXISTS");
    expect(state.key?.apiKey).toBe("off_sk_first");
    expect(calls).toEqual(["claim", "claim"]);
  });

  it("never funds a key beyond 0.10 USDG", async () => {
    const { post, state, calls } = setup();
    await post("/claim", claim);
    const answer = await post("/topup", { txHash: OTHER_TX });
    expect(answer.status).toBe(200);
    expect(answer.text).not.toContain("off_sk_");
    expect((await post("/topup", { txHash: OTHER_TX })).text).toContain("KEY_LIMIT");
    expect(state.key?.creditedUnits).toBe(100_000n);
    expect(calls).toEqual(["claim", "topup"]);
  });

  it("handles one payment of a machine at a time", async () => {
    const { post, calls } = setup();
    const [first, second] = await Promise.all([
      post("/claim", claim),
      post("/claim", { ...claim, txHash: OTHER_TX }),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    expect(calls).toEqual(["claim"]);
  });

  it("keeps trying to store a claimed key", async () => {
    const { post, state, failSaves } = setup();
    failSaves(2);
    expect((await post("/claim", claim)).status).toBe(200);
    expect(state.key?.apiKey).toBe("off_sk_new");
  });

  it("forgets a key only after OffRouter closed it", async () => {
    const { post, state } = setup();
    await post("/claim", claim);
    state.closeFails = true;
    expect((await post("/close", { machineId: MACHINE })).status).not.toBe(200);
    expect(state.key).not.toBeNull();
    state.closeFails = false;
    const answer = await post("/close", { machineId: MACHINE });
    expect(answer.text).not.toContain("off_sk_");
    expect(state.key).toBeNull();
  });

  it("holds a frozen machine back until its key is paused, then records the refusal", async () => {
    const { post, state, calls } = setup();
    await post("/claim", claim);
    expect((await post("/ask", question)).status).toBe(200);
    state.frozen = true;
    expect((await post("/ask", question)).text).toContain("FROZEN_NOT_PAUSED");
    expect((await post("/topup", { txHash: OTHER_TX })).text).toContain("MACHINE_FROZEN");
    state.key!.pausedAt = new Date().toISOString();
    expect((await post("/ask", question)).status).toBe(403);
    expect(state.key!.refusedAt).not.toBeNull();
    const resume = { machineId: MACHINE, sessionToken: "s", keyId: "k" };
    expect((await post("/resume", resume)).text).toContain("MACHINE_FROZEN");
    state.frozen = false;
    expect((await post("/resume", resume)).status).toBe(200);
    expect(calls).toEqual(["claim", "ask", "record", "pause", "ask", "resume"]);
  });
});
