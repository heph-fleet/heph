import { describe, expect, it } from "bun:test";
import type { Address, Hex } from "viem";
import { createBurnsRoute } from "../src/routes/burns";
import { createBurnReader, type BurnChainClient } from "../src/services/burn-reader";

const TOKEN = `0x${"3b".repeat(20)}` as Address;
const DEPLOYER = `0x${"4c".repeat(20)}` as Address;
const VAULT = `0x${"ea".repeat(20)}` as Address;
const E18 = 10n ** 18n;

const transfer = (n: number, from: Address, amount: bigint, block: bigint) => ({
  from,
  value: amount,
  txHash: `0x${n.toString(16).padStart(64, "0")}` as Hex,
  logIndex: 0,
  blockNumber: block,
});

function fakeChain(options: { maxRange?: bigint } = {}) {
  const state = {
    head: 105_000_000n,
    logs: [transfer(1, DEPLOYER, 100n * E18, 101_000_000n)],
    extraBalance: 0n,
    down: false,
    calls: 0,
  };
  const chain: BurnChainClient = {
    async getBlockNumber() {
      state.calls++;
      if (state.down) throw new Error("rpc down");
      return state.head;
    },
    async getBurnTransfers(from, to) {
      if (options.maxRange && to - from + 1n > options.maxRange) throw new Error("range too big");
      return state.logs.filter((l) => l.blockNumber >= from && l.blockNumber <= to);
    },
    getBurnBalance: async () => state.logs.reduce((sum, l) => sum + l.value, state.extraBalance),
    getBlockTimestamp: async (block) => Number(block),
  };
  return { state, chain };
}

describe("burn reader", () => {
  it("counts manual and BurnVault burns exactly once each", async () => {
    const { state, chain } = fakeChain();
    state.logs.push(transfer(2, VAULT, 40n * E18, 102_000_000n));
    const data = await createBurnReader({ chain, token: TOKEN, burnVault: VAULT }).read();

    expect(data.totalHephBurned).toBe(String(140n * E18));
    expect(data.bySource).toEqual({ direct: String(100n * E18), burnvault: String(40n * E18) });
    expect(data.events.map((e) => e.source)).toEqual(["burnvault", "direct"]);
    expect(data.historyComplete).toBe(true);
  });

  it("picks up a new burn after the cache expires, without duplicating old ones", async () => {
    const { state, chain } = fakeChain();
    let time = 0;
    const reader = createBurnReader({ chain, token: TOKEN, now: () => time });
    await reader.read();
    state.logs.push(transfer(2, DEPLOYER, 5n * E18, 105_000_010n));
    state.head = 105_000_020n;

    time = 30_000;
    expect((await reader.read()).events).toHaveLength(1);
    time = 61_000;
    await reader.read(); // serves the previous value and refreshes in the background
    await Bun.sleep(5);
    const data = await reader.read();
    expect(data.events).toHaveLength(2);
    expect(data.totalHephBurned).toBe(String(105n * E18));
    expect(data.historyComplete).toBe(true);
  });

  it("shrinks the block range when the RPC refuses it", async () => {
    const { chain } = fakeChain({ maxRange: 200_000n });
    const data = await createBurnReader({ chain, token: TOKEN }).read();
    expect(data.events).toHaveLength(1);
  });

  it("flags an incomplete history while keeping the on-chain total", async () => {
    const { state, chain } = fakeChain();
    state.extraBalance = 7n * E18;
    const data = await createBurnReader({ chain, token: TOKEN }).read();
    expect(data.historyComplete).toBe(false);
    expect(data.totalHephBurned).toBe(String(107n * E18));
  });

  it("keeps the last good value when the RPC fails later", async () => {
    const { state, chain } = fakeChain();
    let time = 0;
    const reader = createBurnReader({ chain, token: TOKEN, now: () => time });
    await reader.read();
    state.down = true;
    time = 120_000;
    expect((await reader.read()).totalHephBurned).toBe(String(100n * E18));
  });

  it("does not hammer a failing RPC", async () => {
    const { state, chain } = fakeChain();
    state.down = true;
    const reader = createBurnReader({ chain, token: TOKEN, now: () => 0 });
    await expect(reader.read()).rejects.toThrow("rpc down");
    await expect(reader.read()).rejects.toThrow("rpc down");
    expect(state.calls).toBe(1);
  });
});

describe("GET /api/burns", () => {
  it("returns the total and events", async () => {
    const { chain } = fakeChain();
    const route = createBurnsRoute(createBurnReader({ chain, token: TOKEN }));
    const summary = (await (await route.request("/summary")).json()).data;
    expect(summary.totalHephBurned).toBe(String(100n * E18));
    expect(summary.totalBurnEvents).toBe(1);
    const list = await (await route.request("/?limit=abc")).json();
    expect(list.data).toHaveLength(1);
  });

  it("answers 503, never zero, when data cannot be read", async () => {
    const { state, chain } = fakeChain();
    state.down = true;
    for (const route of [
      createBurnsRoute(createBurnReader({ chain, token: TOKEN })),
      createBurnsRoute(null),
    ]) {
      const res = await route.request("/summary");
      expect(res.status).toBe(503);
      expect(JSON.stringify(await res.json())).not.toContain("totalHephBurned");
    }
  });
});
