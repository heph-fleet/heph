import { describe, expect, it } from "bun:test";
import {
  encodeEventTopics,
  encodeFunctionData,
  encodeAbiParameters,
  parseAbi,
  type Hex,
} from "viem";
import { verifyRefusal, type RefusalChain } from "../src/services/stats/refusals";

const ENTRY = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const ACCOUNT = "0x21269fCBA3209119049F57E226CF265Baa054133";
const MACHINE = `0x${"4e".repeat(32)}`;
const TX = `0x${"ab".repeat(32)}` as Hex;
const accounts = new Map([[ACCOUNT.toLowerCase(), MACHINE]]);

const abi = parseAbi([
  "function handleOps((address sender, uint256 nonce, bytes initCode, bytes callData, bytes32 accountGasLimits, uint256 preVerificationGas, bytes32 gasFees, bytes paymasterAndData, bytes signature)[] ops, address beneficiary)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

const input = (sender: string) =>
  encodeFunctionData({
    abi,
    functionName: "handleOps",
    args: [
      [
        {
          sender: sender as `0x${string}`,
          nonce: 5n,
          initCode: "0x",
          callData: "0x1234",
          accountGasLimits: `0x${"00".repeat(32)}`,
          preVerificationGas: 1n,
          gasFees: `0x${"00".repeat(32)}`,
          paymasterAndData: "0x",
          signature: "0x",
        },
      ],
      "0x5C61Fc0e1CadeEbd05C35EBC98776e2c48164840",
    ],
  });

function chain(
  over: Partial<{ to: string; input: Hex; status: "reverted" | "success"; logs: unknown[] }> = {},
): RefusalChain {
  return {
    getTransaction: async () => ({
      to: (over.to ?? ENTRY) as `0x${string}`,
      input: over.input ?? input(ACCOUNT),
    }),
    getReceipt: async () =>
      ({ status: over.status ?? "reverted", logs: over.logs ?? [], blockNumber: 7n }) as never,
    getBlockTimestamp: async () => 1_796_000_000,
  };
}

const run = (c: RefusalChain, reason = "over_limit" as const) =>
  verifyRefusal({
    chain: c,
    entryPoint: ENTRY,
    usdg: USDG,
    accounts,
    attempt: { tx: TX, reason },
  });

describe("refusal check", () => {
  it("accepts a failed handleOps from a machine account and reads the time from the chain", async () => {
    expect(await run(chain())).toEqual({
      ok: true,
      row: {
        txHash: TX,
        reason: "over_limit",
        machineId: MACHINE,
        timestamp: 1_796_000_000,
        leakedUsdg: 0n,
      },
    });
  });

  it("rejects a transaction that did not fail", async () => {
    expect(await run(chain({ status: "success" }))).toEqual({
      ok: false,
      why: "the transaction did not fail",
    });
  });

  it("rejects a transaction not sent to the EntryPoint", async () => {
    const result = await run(chain({ to: "0x0000000000000000000000000000000000000001" }));
    expect(result).toEqual({ ok: false, why: "not sent to the EntryPoint" });
  });

  it("rejects an operation from an address that is not a machine account", async () => {
    const result = await run(chain({ input: input("0x0000000000000000000000000000000000000002") }));
    expect(result).toEqual({ ok: false, why: "sender is not a HEPH machine account" });
  });

  it("rejects input that is not handleOps", async () => {
    const result = await run(chain({ input: "0xdeadbeef" }));
    expect(result).toEqual({ ok: false, why: "not a handleOps call with an operation" });
  });

  it("counts USDG transfers out of the account found in the receipt", async () => {
    const [topic0, from, to] = encodeEventTopics({
      abi,
      eventName: "Transfer",
      args: { from: ACCOUNT, to: "0x0F9Ca8534Fe3E2282d3E483861319381219445f0" },
    });
    const log = (address: string) => ({
      address,
      topics: [topic0, from, to],
      data: encodeAbiParameters([{ type: "uint256" }], [30_000n]),
    });
    const leaked = await run(
      chain({ logs: [log(USDG), log("0x0000000000000000000000000000000000000003")] }),
    );
    expect(leaked.ok && leaked.row.leakedUsdg).toBe(30_000n);
  });

  it("lets a failing chain read through instead of reporting a refusal", async () => {
    const broken: RefusalChain = {
      ...chain(),
      getReceipt: async () => {
        throw new Error("rpc down");
      },
    };
    expect(run(broken)).rejects.toThrow("rpc down");
  });
});
