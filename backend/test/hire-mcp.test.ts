import { describe, expect, it } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { hashTypedData, type Address, type Hex } from "viem";
import { ANAMNESIS_EVENT_TYPE } from "@heph/anamnesis";
import app from "../src/app";
import { createHireMcpRoute } from "../src/routes/hire-mcp";
import { createHireData } from "../src/services/hire-data";
import { HIRE_PROOF_NOTICE } from "../src/services/hire-offers";
import { createRateLimiter } from "../src/services/rate-limit";

const ESCROW = `0x${"e5".repeat(20)}` as Address;
const BUYER = `0x${"b1".repeat(32)}`;
const PROVIDER = `0x${"c2".repeat(32)}`;
const OFFER = `0x${"01".repeat(32)}` as Hex;
const STOPPED = `0x${"02".repeat(32)}` as Hex;
const JOB = `0x${"d3".repeat(32)}`;
const jobType = (text: string) => `0x${Buffer.from(text).toString("hex").padEnd(64, "0")}` as Hex;

function offerLog(offerId: Hex, price: bigint, type: string, provider = PROVIDER) {
  return {
    offerId,
    providerMachineId: provider as Hex,
    jobType: jobType(type),
    priceUsdg: price,
    maxDurationSec: 7_200,
    blockNumber: 1n,
    logIndex: 0,
    timestamp: 5,
  };
}

const data = createHireData({
  chainId: 4663,
  offers: async () => ({
    created: [
      offerLog(OFFER, 200_000n, "data.report"),
      offerLog(STOPPED, 100_000n, "data.report"),
      offerLog(`0x${"03".repeat(32)}` as Hex, 450_000n, "render.map"),
    ],
    activeChanged: [{ offerId: STOPPED, active: false, blockNumber: 2n, logIndex: 0 }],
  }),
  store: {
    async records() {
      return [
        {
          machineId: BUYER,
          seq: 1,
          type: ANAMNESIS_EVENT_TYPE.JOB_FUNDED,
          timestamp: 100,
          payload: {
            jobId: JOB,
            role: "buyer",
            counterpartyMachineId: PROVIDER,
            offerId: OFFER,
            amountUsdg: "0.2",
            txHash: "0xaa",
          },
        },
      ];
    },
  },
});

async function connect(
  route = createHireMcpRoute({
    hire: { data, escrow: () => ESCROW, now: () => 1_796_000_000_000, nonce: () => 7n },
  }),
) {
  const client = new Client({ name: "test-agent", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/"), {
      fetch: async (url, init) => route.request(url.toString(), init),
    }),
  );
  return client;
}

const call = async (client: Client, name: string, args: Record<string, unknown>) => {
  const res = await client.callTool({ name, arguments: args });
  return {
    isError: Boolean(res.isError),
    body: JSON.parse((res.content as Array<{ text: string }>)[0]!.text) as any,
  };
};

describe("Hire MCP server", () => {
  it("offers exactly three tools, all read only, and none takes a key or a signature", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["get_job", "prepare_hire", "search_offers"]);
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.annotations?.destructiveHint).toBe(false);
      const names = Object.keys((tool.inputSchema as { properties?: object }).properties ?? {});
      for (const name of names) {
        expect(name.toLowerCase()).not.toMatch(/key|secret|seed|mnemonic|signature|sign|password/);
      }
    }
    await client.close();
  });

  it("searches active offers and filters by job type and price", async () => {
    const client = await connect();
    const all = await call(client, "search_offers", {});
    expect(all.body.offers.map((o: { offerId: string }) => o.offerId)).toEqual([
      OFFER,
      `0x${"03".repeat(32)}`,
    ]);
    const cheap = await call(client, "search_offers", { maxPriceUsdg: "0.25" });
    expect(cheap.body.offers).toHaveLength(1);
    const map = await call(client, "search_offers", { jobType: "render.map" });
    expect(map.body.offers[0].priceUsdg).toBe("0.45");
    const none = await call(client, "search_offers", { providerMachineId: BUYER });
    expect(none.body.offers).toEqual([]);
    await client.close();
  });

  it("returns a job, and an error for an unknown one", async () => {
    const client = await connect();
    const job = await call(client, "get_job", { jobId: JOB });
    expect(job.body.job.state).toBe("funded");
    const missing = await call(client, "get_job", { jobId: `0x${"ee".repeat(32)}` });
    expect(missing.isError).toBe(true);
    expect(missing.body.error.code).toBe("UNKNOWN_JOB");
    await client.close();
  });

  it("builds typed data for the buyer to sign, and signs nothing", async () => {
    const client = await connect();
    const out = await call(client, "prepare_hire", {
      offerId: OFFER,
      buyerMachineId: BUYER,
      jobSpecHash: `0x${"03".repeat(32)}`,
      expectedResultHash: `0x${"04".repeat(32)}`,
    });
    expect(out.isError).toBe(false);
    const { typedData } = out.body;
    expect(typedData.primaryType).toBe("HireIntent");
    expect(typedData.domain).toMatchObject({
      name: "HephHireEscrow",
      version: "1",
      chainId: 4663,
      verifyingContract: ESCROW,
    });
    expect(typedData.message).toMatchObject({
      offerId: OFFER,
      buyerMachineId: BUYER,
      priceUsdg: "200000",
      nonce: "7",
      deadline: String(1_796_000_000 + 3_600),
    });
    // It is a digest a wallet can sign; no signature is in the answer.
    const digest = hashTypedData({
      ...typedData,
      message: {
        ...typedData.message,
        priceUsdg: BigInt(typedData.message.priceUsdg),
        nonce: BigInt(typedData.message.nonce),
        deadline: BigInt(typedData.message.deadline),
      },
    });
    expect(digest).toMatch(/^0x[0-9a-f]{64}$/);
    expect(JSON.stringify(out.body)).not.toMatch(/signature":/);
    expect(out.body.mustBeTrueOnChain.length).toBeGreaterThan(0);
    await client.close();
  });

  it("refuses to prepare a hire for a stopped or unknown offer, or a machine's own offer", async () => {
    const client = await connect();
    const base = {
      buyerMachineId: BUYER,
      jobSpecHash: `0x${"03".repeat(32)}`,
      expectedResultHash: `0x${"04".repeat(32)}`,
    };
    expect(
      (await call(client, "prepare_hire", { ...base, offerId: STOPPED })).body.error.code,
    ).toBe("OFFER_STOPPED");
    expect(
      (await call(client, "prepare_hire", { ...base, offerId: `0x${"ff".repeat(32)}` })).body.error
        .code,
    ).toBe("UNKNOWN_OFFER");
    expect(
      (await call(client, "prepare_hire", { ...base, offerId: OFFER, buyerMachineId: PROVIDER }))
        .body.error.code,
    ).toBe("SELF_HIRE");
    await client.close();
  });

  it("rejects malformed ids and out-of-range values before doing anything", async () => {
    const client = await connect();
    for (const args of [
      { offerId: "0x12", buyerMachineId: BUYER, jobSpecHash: OFFER, expectedResultHash: OFFER },
      {
        offerId: OFFER,
        buyerMachineId: BUYER,
        jobSpecHash: OFFER,
        expectedResultHash: OFFER,
        validForSeconds: 10,
      },
      {
        offerId: OFFER,
        buyerMachineId: BUYER,
        jobSpecHash: OFFER,
        expectedResultHash: OFFER,
        nonce: "-1",
      },
    ]) {
      const res = await client.callTool({ name: "prepare_hire", arguments: args });
      expect(res.isError).toBe(true);
    }
    await client.close();
  });

  it("hides a frozen provider's offers and refuses to prepare a hire for them", async () => {
    const frozenData = createHireData({
      chainId: 4663,
      frozen: async (id) => id === PROVIDER,
      offers: async () => ({
        created: [offerLog(OFFER, 200_000n, "data.report")],
        activeChanged: [],
      }),
      store: { records: async () => [] },
    });
    const client = await connect(
      createHireMcpRoute({
        hire: { data: frozenData, escrow: () => ESCROW, now: () => 1_796_000_000_000 },
      }),
    );
    const found = await call(client, "search_offers", {});
    expect(found.body.offers).toEqual([]);
    const prepared = await call(client, "prepare_hire", {
      offerId: OFFER,
      buyerMachineId: BUYER,
      jobSpecHash: `0x${"03".repeat(32)}`,
      expectedResultHash: `0x${"04".repeat(32)}`,
    });
    expect(prepared.isError).toBe(true);
    expect(prepared.body.error.code).toBe("PROVIDER_FROZEN");
    await client.close();
  });

  it("carries the required label on every answer", async () => {
    const client = await connect();
    const offers = await call(client, "search_offers", {});
    const job = await call(client, "get_job", { jobId: JOB });
    const prepared = await call(client, "prepare_hire", {
      offerId: OFFER,
      buyerMachineId: BUYER,
      jobSpecHash: `0x${"03".repeat(32)}`,
      expectedResultHash: `0x${"04".repeat(32)}`,
    });
    for (const out of [offers, job, prepared]) {
      // An agent learns what the contract proves before it hires.
      expect(out.body.proofNotice).toBe(HIRE_PROOF_NOTICE);
      expect(out.body.proofNotice).toContain("does not check that the provider did the work");
      expect(out.body.label).toBe(
        "Escrow held by a HEPH contract. Disputes in this phase are resolved by HEPH's Safe.",
      );
    }
    await client.close();
  });

  it("says Hire has not started, with no data, before the contracts exist", async () => {
    const idle = createHireData({ chainId: 4663, offers: null });
    const client = await connect(
      createHireMcpRoute({ hire: { data: idle, escrow: () => undefined } }),
    );
    const res = await call(client, "search_offers", {});
    expect(res.isError).toBe(true);
    expect(res.body.error.code).toBe("NOT_STARTED");
    await client.close();
  });

  it("is mounted, takes only POST, and is rate limited", async () => {
    const get = await app.request("/mcp/hire");
    expect(get.status).toBe(405);
    const route = createHireMcpRoute({
      limiter: createRateLimiter({ limit: 1, windowMs: 60_000 }),
    });
    const post = () =>
      route.request("/", {
        method: "POST",
        body: "{}",
        headers: { "content-type": "application/json" },
      });
    await post();
    expect((await post()).status).toBe(429);
  });
});
