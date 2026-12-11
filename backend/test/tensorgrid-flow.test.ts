/** The team-only TensorGrid routes against stand-in deps. No network. */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createTensorGridRoute, type TensorGridRouteDeps } from "../src/routes/tensorgrid";
import { TensorGridError } from "../src/services/tensorgrid/client";
import type { KeyRecord } from "../src/services/tensorgrid/keys";

describe("team routes", () => {
  const before = { ...process.env };
  const MACHINE = `0x${"a".repeat(64)}`;
  const TX = `0x${"1".repeat(64)}`;

  beforeAll(() => {
    process.env.TENSORGRID_ENABLED = "true";
    process.env.ADMIN_API_KEY = "test-admin";
  });
  afterAll(() => {
    process.env.TENSORGRID_ENABLED = before.TENSORGRID_ENABLED ?? "";
    process.env.ADMIN_API_KEY = before.ADMIN_API_KEY ?? "";
  });

  function setup() {
    const state = {
      frozen: false,
      tensorGridSeesFrozen: false,
      units: 50_000n,
      key: null as KeyRecord | null,
      depositBearer: "",
    };
    const calls: string[] = [];
    const deps: TensorGridRouteDeps = {
      store: {
        get: async () => state.key,
        save: async (machineId, apiKey, keyId, depositTx = "") => {
          state.key = {
            machineId,
            apiKey,
            keyId,
            depositTx,
            frozenDetectedAt: null,
            refusedAt: null,
          };
        },
        remove: async () => void (state.key = null),
        markRefused: async (_, at) => void (state.key!.refusedAt ??= at.toISOString()),
        markResumed: async () => void (state.key!.frozenDetectedAt = null),
      },
      api: {
        createApiKey: async () => (calls.push("create-key"), { id: "k1", secret: "tgk_new" }),
        deposit: async (bearer: string) => (
          calls.push("deposit"),
          (state.depositBearer = bearer),
          { entry_id: "e1", amount_usdc: "0.05" }
        ),
        randomQuote: async () => (calls.push("draw-quote"), { request_hash: "0xq" }),
        randomDraw: async () => {
          calls.push("draw");
          // TensorGrid's own registry read can see a freeze a moment before HEPH's own check
          // does; this simulates that race so `markRefused` is exercised honestly.
          if (state.tensorGridSeesFrozen)
            throw new TensorGridError("account_stopped", "stopped", 403);
          return { job_id: "job1", receipt: { leaf: "0xleaf", tx_hash: TX } };
        },
        account: async () => ({ keys_paused: false, stopped: null }),
        pauseKeys: async () => (calls.push("pause"), { paused: true }),
        withdraw: async () => (calls.push("withdraw"), { withdrawal: { id: "w1" } }),
      } as any,
      verifier: {
        verify: async () => {
          calls.push("verify");
          return {
            valid: true,
            jobId: "job1",
            leaf: "0xleaf",
            fields: {},
            anchorTx: TX,
            status: "completed",
          };
        },
      } as any,
      readTransfer: async () => ({ machineId: MACHINE, units: state.units }),
      isFrozen: async () => state.frozen,
      record: (async () => calls.push("record")) as any,
    };
    const route = createTensorGridRoute(() => deps);
    async function post(path: string, body: unknown, admin: string | null = "test-admin") {
      const response = await route.request(path, {
        method: "POST",
        headers: admin ? { "x-admin-key": admin } : {},
        body: JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, text };
    }
    return { state, calls, post };
  }
  const signIn = { machineId: MACHINE, sessionToken: "tgs_session" };

  it("is closed to others, and absent when switched off", async () => {
    const { post, calls } = setup();
    expect((await post("/create-key", signIn, null)).status).toBe(401);
    expect((await post("/create-key", signIn, "wrong")).status).toBe(401);
    process.env.TENSORGRID_ENABLED = "";
    expect((await post("/create-key", signIn)).status).toBe(404);
    process.env.TENSORGRID_ENABLED = "true";
    expect(calls).toEqual([]);
  });

  it("stores a created key without ever returning it", async () => {
    const { post, state } = setup();
    const answer = await post("/create-key", signIn);
    expect(answer.status).toBe(200);
    expect(answer.text).not.toContain("tgk_new");
    expect(state.key?.apiKey).toBe("tgk_new");
  });

  it("refuses to create a second key for the same machine", async () => {
    const { post } = setup();
    await post("/create-key", signIn);
    expect((await post("/create-key", signIn)).text).toContain("KEY_EXISTS");
  });

  it("claims a machine's own transfer as credit, with the session (not the stored API key)", async () => {
    const { post, state, calls } = setup();
    await post("/create-key", signIn);
    const answer = await post("/deposit", { txHash: TX, sessionToken: "tgs_session" });
    expect(answer.status).toBe(200);
    expect(answer.text).not.toContain("tgk_");
    expect(calls).toEqual(["create-key", "deposit"]);
    // TensorGrid refuses this call with an API key (403 session_required, confirmed live).
    expect(state.depositBearer).toBe("tgs_session");
  });

  it("quotes a draw for free, with no stored key needed", async () => {
    const { post, calls } = setup();
    const answer = await post("/draw-quote", { params: { mode: "coin" } });
    expect(answer.status).toBe(200);
    expect(calls).toEqual(["draw-quote"]);
  });

  it("verifies a receipt and records the outcome", async () => {
    const { post, calls } = setup();
    await post("/create-key", signIn);
    const answer = await post("/receipt", { machineId: MACHINE, jobId: "job1" });
    expect(answer.status).toBe(200);
    expect(calls).toEqual(["create-key", "verify", "record"]);
  });

  it("refuses a draw once HEPH's own freeze check trips, before ever calling TensorGrid", async () => {
    const { post, state, calls } = setup();
    await post("/create-key", signIn);
    expect((await post("/draw", { machineId: MACHINE })).status).toBe(200);
    state.frozen = true;
    const answer = await post("/draw", { machineId: MACHINE });
    expect(answer.status).not.toBe(200);
    expect(answer.text).toContain("MACHINE_FROZEN");
    expect(calls.filter((c) => c === "draw")).toHaveLength(1); // the second /draw never reached the vendor
    expect((await post("/resume", signIn)).text).toContain("MACHINE_FROZEN");
    state.frozen = false;
    expect((await post("/resume", signIn)).status).toBe(200);
  });

  it("records the refusal when TensorGrid's own freeze check trips first (a race)", async () => {
    const { post, state } = setup();
    await post("/create-key", signIn);
    state.tensorGridSeesFrozen = true;
    const answer = await post("/draw", { machineId: MACHINE });
    expect(answer.status).not.toBe(200);
    expect(state.key!.refusedAt).not.toBeNull();
  });

  it("handles one request of a machine at a time", async () => {
    const { post, calls } = setup();
    const [first, second] = await Promise.all([
      post("/create-key", signIn),
      post("/create-key", signIn),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    expect(calls).toEqual(["create-key"]);
  });
});
