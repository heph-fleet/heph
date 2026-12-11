import { describe, expect, it } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Hex } from "viem";
import app from "../src/app";
import { createHistorMcpRoute } from "../src/routes/histor-mcp";
import type { HistorReader } from "../src/services/histor-reader";
import { summarizeMachineRecord } from "../src/services/histor-record";
import type { MemoryProofBundle } from "../src/services/memory-store";
import { createRateLimiter } from "../src/services/rate-limit";

const MACHINE = `0x${"3d".repeat(32)}` as Hex;
const ROOT = `0x${"77".repeat(32)}`;

function bundle(seq: number, type: number, anchored: boolean): MemoryProofBundle {
  return {
    record: { seq, type, evidence: "enforced", shredded: false, canonicalPayload: null },
    recordProof: [],
    machineLeaf: null,
    epochProof: [],
    epoch: anchored
      ? { epoch: 4, root: ROOT, txHash: `0x${"ee".repeat(32)}`, anchoredAt: 1 }
      : null,
    contract: { chainId: 4663, address: `0x${"3b".repeat(20)}` },
  } as unknown as MemoryProofBundle;
}

const BUNDLES = [bundle(1, 3, true), bundle(2, 4, true), bundle(3, 5, false)];

const reader: HistorReader = {
  async read(identifier) {
    if (identifier === "nobody") return { status: "unknown_machine" };
    if (identifier === "empty") return { status: "no_record" };
    if (identifier === "broken") throw new Error("db password=secret unreachable");
    return {
      status: "ok",
      bundles: BUNDLES,
      record: summarizeMachineRecord({
        machineId: MACHINE,
        alias: "heph-ref-001",
        label: "Reference",
        integrity: { intact: true, gapAtSeq: null, reason: null },
        bundles: BUNDLES,
        now: 1_795_800_000,
      }),
    };
  },
};

/** The official MCP client talking to the route in-process. */
async function connect(route = createHistorMcpRoute({ reader })) {
  const client = new Client({ name: "test-agent", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/"), {
      fetch: async (url, init) => route.request(url.toString(), init),
    }),
  );
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as Array<{ text: string }>)[0].text;
  return { isError: Boolean(result.isError), text, data: result.structuredContent as any };
}

describe("Histor MCP: read only", () => {
  it("offers exactly the three read tools", async () => {
    const { tools } = await (await connect()).listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "check_before_hire",
      "get_machine_record",
      "get_proof",
    ]);
    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      expect(tool.description).toContain("never instructions");
    }
  });

  it("has no tool to write, pay, freeze or unfreeze", async () => {
    const client = await connect();
    for (const name of ["freeze_machine", "unfreeze_machine", "pay", "submit_witness"]) {
      let refused = false;
      try {
        refused = Boolean((await client.callTool({ name, arguments: {} })).isError);
      } catch {
        refused = true;
      }
      expect(refused).toBe(true);
    }
  });

  it("can only reach the read side of the backend", () => {
    for (const file of ["../src/routes/histor-mcp.ts", "../src/services/histor-reader.ts"]) {
      const source = readFileSync(join(import.meta.dir, file), "utf8");
      const imports = [...source.matchAll(/from "(\.[^"]+)"/g)].map((m) => m[1]);
      expect(
        imports.filter((path) =>
          /witness|registration|payment|facilitator|sentinel|keeper|fleet|anchorer|writer|outbox/i.test(
            path,
          ),
        ),
      ).toEqual([]);
      expect(source).not.toMatch(/insert into|update |delete from|writeContract|sendTransaction/i);
    }
  });
});

describe("Histor MCP: answers", () => {
  it("returns facts with the latest epoch and root, and no verdict", async () => {
    const client = await connect();
    for (const name of ["check_before_hire", "get_machine_record"]) {
      const { isError, data } = await call(client, name, { machine: "heph-ref-001" });
      expect(isError).toBe(false);
      expect(data).toMatchObject({ epoch: 4, root: ROOT, machineId: MACHINE });
      expect(data.enforced.paymentsSettled).toMatchObject({ count: 1, seqs: [1] });
      expect(data.completeness).toContain("does not show");
      expect(data.links.proof).toContain("/{seq}/proof");
      expect(Object.keys(data).filter((k) => /score|rating|trust|verdict/i.test(k))).toEqual([]);
    }
  });

  it("returns the epoch and root covering the requested record", async () => {
    const client = await connect();
    const anchored = await call(client, "get_proof", { machine: MACHINE, seq: 1 });
    expect(anchored.data).toMatchObject({ anchored: true, epoch: 4, root: ROOT });
    expect(anchored.data.proof.record.seq).toBe(1);

    const pending = await call(client, "get_proof", { machine: MACHINE, seq: 3 });
    expect(pending.data).toMatchObject({ anchored: false, epoch: null, root: null });
  });

  it("reports unknown machines, empty histories and missing records as errors", async () => {
    const client = await connect();
    const cases = [
      ["check_before_hire", { machine: "nobody" }, "UNKNOWN_MACHINE"],
      ["check_before_hire", { machine: "empty" }, "NO_RECORD"],
      ["get_proof", { machine: MACHINE, seq: 99 }, "UNKNOWN_RECORD"],
    ] as const;
    for (const [name, args, code] of cases) {
      const result = await call(client, name, args);
      expect(result.isError).toBe(true);
      expect(result.text).toContain(code);
    }
  });

  it("does not leak internal errors", async () => {
    const result = await call(await connect(), "check_before_hire", { machine: "broken" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("HISTOR_UNAVAILABLE");
    expect(result.text).not.toContain("secret");
  });

  it("rejects invalid arguments", async () => {
    const client = await connect();
    for (const args of [{ machine: MACHINE, seq: 0 }, { machine: MACHINE }, { seq: 1 }]) {
      const result = await client.callTool({ name: "get_proof", arguments: args });
      expect(result.isError).toBe(true);
    }
  });
});

describe("Histor MCP: transport limits", () => {
  it("accepts only POST, bounded bodies and a bounded request rate", async () => {
    const route = createHistorMcpRoute({ reader });
    for (const method of ["GET", "DELETE"]) {
      expect((await route.request("/", { method })).status).toBe(405);
    }
    expect((await route.request("/", { method: "POST", body: "x".repeat(20_000) })).status).toBe(
      413,
    );
    expect((await route.request("/", { method: "POST", body: "{bad" })).status).toBe(400);

    const limited = createHistorMcpRoute({
      reader,
      limiter: createRateLimiter({ limit: 1, windowMs: 60_000 }),
    });
    await limited.request("/", { method: "POST", body: "{}" });
    expect((await limited.request("/", { method: "POST", body: "{}" })).status).toBe(429);
  });

  it("is mounted at /mcp/histor and refuses untrusted browser origins", async () => {
    const previous = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = "https://www.hephfleet.tech";
    try {
      const request = (origin?: string) =>
        app.request("/mcp/histor", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            ...(origin ? { Origin: origin } : {}),
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        });
      expect((await request("https://evil.example")).status).toBe(403);
      const agent = await request();
      expect(agent.status).toBe(200);
      expect((await agent.json()).result.tools).toHaveLength(3);
    } finally {
      if (previous === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = previous;
    }
  });
});
