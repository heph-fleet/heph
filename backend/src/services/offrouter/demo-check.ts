/**
 * A free check against the real service, through OffRouter's public demo (text only, no key,
 * a few calls a day): enclave report, encryption, answer, and receipt, including that a changed
 * receipt is rejected. It sends a fixed question and no account or personal data.
 */
import { checkResponseBodyHash } from "@phala/aci-verifier";
import { OFFROUTER_CONFIG } from "@heph/shared/config/offrouter";
import { encryptChat } from "./e2ee";
import { createReceiptVerifier, requestCovered, type VerifierDeps } from "./receipt";

export const DEMO_QUESTION = "Reply with the single word: ready";

export interface Step {
  name: string;
  ok: boolean;
  detail: string;
}

export interface DemoReport {
  steps: Step[];
  passed: boolean;
  /** The signed receipt as served. It holds hashes and times, never content. */
  receipt: unknown;
  /** The response as received (the answer in it is encrypted) and the enclave's public keys. */
  response: string | null;
  keyset: unknown;
}

/** The `data:` lines of a stream, leaving out the gateway's own named events. */
export function streamChunks(text: string): any[] {
  const chunks: any[] = [];
  let named = false;
  for (const line of text.split("\n").map((part) => part.trim())) {
    if (line.startsWith("event:")) named = true;
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!named && data && data !== "[DONE]") chunks.push(JSON.parse(data));
    named = false;
  }
  return chunks;
}

/**
 * The stream without the gateway's own notes (`event: offrouter.*`), which are added outside
 * the enclave and therefore are not part of what its receipt covers.
 */
export function withoutGatewayEvents(stream: string): string {
  return stream
    .split(/(?<=\r?\n\r?\n)/)
    .filter((block) => !/^event:[ \t]*offrouter\./m.test(block))
    .join("");
}

/** What the gateway says it forwarded (`event: offrouter.forwarded`). Not signed. */
export function forwardedNote(stream: string): any {
  const lines = stream.split("\n").map((line) => line.trim());
  const at = lines.indexOf("event: offrouter.forwarded");
  try {
    return at < 0 ? null : JSON.parse(lines[at + 1].slice(5));
  } catch {
    return null;
  }
}

/** The same receipt with one signed value changed. */
export function altered(document: Record<string, any>) {
  return { ...document, served_at: Number(document.served_at) + 1 };
}

export async function runDemoCheck(
  deps: VerifierDeps & { wait?: (ms: number) => Promise<void> } = {},
): Promise<DemoReport> {
  const send = deps.fetch ?? fetch;
  const base = deps.baseUrl ?? OFFROUTER_CONFIG.baseUrl;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const verifier = createReceiptVerifier(deps);
  const steps: Step[] = [];
  let receipt: unknown = null;
  let received: string | null = null;
  let keyset: unknown = null;
  const done = () => ({
    steps,
    passed: steps.every((step) => step.ok),
    receipt,
    response: received,
    keyset,
  });
  const step = (name: string, ok: boolean, detail: string) => {
    steps.push({ name, ok, detail });
    return ok;
  };
  const get = async (path: string) => {
    const response = await send(base + path, { signal: AbortSignal.timeout(30_000) });
    return { ok: response.ok, status: response.status, body: await response.json() };
  };
  let current = "demo offer";

  try {
    const offer = (await get("/v1/demo")).body as any;
    const model = offer?.models?.[0];
    const usable = offer?.enabled === true && !!model && offer.remaining > 0;
    if (!step(current, usable, `model ${model}, ${offer?.remaining} calls left today`)) {
      return done();
    }

    current = "model supports encryption";
    const list = ((await get("/v1/models")).body as any)?.data ?? [];
    const bound = list.find((item: any) => item.id === model)?.e2ee?.model;
    if (!step(current, !!bound, bound ?? "no e2ee name")) return done();

    current = "enclave report verified";
    const enclave = await verifier.establish();
    keyset = enclave.keyset;
    step(
      current,
      true,
      `release ${enclave.composeHash} ${enclave.knownRelease ? "(known)" : "(NOT seen before)"}`,
    );

    current = "encrypted question accepted";
    const session = encryptChat(
      { model, max_tokens: 64, messages: [{ role: "user", content: DEMO_QUESTION }] },
      enclave.keyset.e2ee_public_keys,
      bound,
    );
    const response = await send(`${base}/v1/demo/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", ...session.headers },
      body: JSON.stringify(session.body),
      redirect: "error",
      signal: AbortSignal.timeout(90_000),
    });
    const raw = new Uint8Array(await response.arrayBuffer());
    const text = new TextDecoder().decode(raw);
    received = text;
    const applied = response.headers.get("x-e2ee-applied") === "true";
    const names = [...response.headers.keys()].filter((name) => /^x-(offrouter|e2ee)/.test(name));
    step(
      current,
      response.ok && applied,
      `HTTP ${response.status}, headers: ${names.join(", ") || "none"}` +
        (response.ok ? "" : ` — ${text.slice(0, 300)}`),
    );
    if (!response.ok || !applied) return done();

    current = "answer decrypted";
    const chunks = text.trimStart().startsWith("{") ? null : streamChunks(text);
    const answer = chunks
      ? chunks.map((chunk) => session.decryptChunk(chunk)).join("")
      : session.decryptAnswer(JSON.parse(text));
    step(current, !!answer.trim(), JSON.stringify(answer.trim().slice(0, 80)));

    current = "receipt verified";
    const receiptId =
      response.headers.get("x-offrouter-receipt") ??
      String(chunks?.find((chunk) => chunk.id)?.id ?? "");
    if (!/^[A-Za-z0-9_-]{6,160}$/.test(receiptId)) {
      step(current, false, "the demo answer names no receipt");
      return done();
    }
    let served: { ok: boolean; status: number; body: any } | null = null;
    for (let attempt = 0; attempt < 5 && !served?.ok; attempt++) {
      if (attempt) await wait(2_000);
      served = await get(`/v1/private/receipts/${receiptId}`);
    }
    if (!served?.ok) {
      step(current, false, `receipt ${receiptId}: HTTP ${served?.status}`);
      return done();
    }
    receipt = served.body;
    const checked = await verifier.check(receiptId, receipt, enclave);
    step(
      current,
      checked.valid,
      checked.valid
        ? `${receiptId}, model ${checked.model}`
        : `${receiptId}: ${checked.reason}; fields: ${Object.keys(served.body ?? {}).join(", ")}`,
    );
    if (!checked.valid) return done();

    current = "changed receipt rejected";
    const forged = await verifier.check(receiptId, altered(served.body), enclave);
    step(current, !forged.valid, forged.valid ? "accepted a changed receipt" : forged.reason);

    current = "receipt covers the question";
    // The gateway changes settings on the way; its note only tells how to rebuild the body.
    const note = forwardedNote(text);
    const sent: Record<string, unknown> = {
      model: bound,
      messages: [{ role: "user", content: DEMO_QUESTION }],
      max_tokens: note?.max_tokens ?? 64,
      stream: true,
      stream_options: note?.stream_options,
    };
    const asked = await requestCovered(served.body, sent, [
      Array.isArray(note?.fields) ? note.fields : Object.keys(sent),
    ]);
    step(current, asked === true, asked ? "request hash matches" : "could not rebuild it");

    current = "receipt covers the answer";
    const asReceived = await checkResponseBodyHash(served.body, raw);
    const filtered = withoutGatewayEvents(text);
    const afterFilter =
      !asReceived && filtered !== text && (await checkResponseBodyHash(served.body, filtered));
    step(
      current,
      asReceived || afterFilter,
      asReceived
        ? "response hash matches"
        : afterFilter
          ? "response hash matches once the gateway's own events are left out"
          : `no match; stream event names: ${[...new Set(text.match(/^event:.*$/gm) ?? [])].join(", ") || "none"}`,
    );
  } catch (error) {
    step(current, false, error instanceof Error ? error.message : "failed");
  }
  return done();
}
