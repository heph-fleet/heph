/** Machine payments read from account logs, for both account versions. */
import { describe, expect, it } from "bun:test";
import {
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  erc20Abi,
  parseAbi,
  type Address,
  type Hex,
} from "viem";
import { hephAccountAbi } from "@heph/shared/contracts";
import { readAccountPayment } from "../src/services/memory-writer";

const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const VENDOR = "0x83729882916358BA0136999eD05F64F63E7CE0bb";
const OTHER = "0x1111111111111111111111111111111111111111" as Address;
const v2 = parseAbi([
  "event Paid(address indexed recipient, uint256 amount, uint256 indexed day, uint256 paidToday)",
]);
const amounts = [{ type: "uint256" }, { type: "uint256" }] as const;

function executed(dest: Address, data: Hex) {
  return {
    topics: encodeEventTopics({
      abi: hephAccountAbi,
      eventName: "Executed",
      args: { dest },
    }) as [Hex, ...Hex[]],
    data: encodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], [0n, data]),
  };
}
const transfer = encodeFunctionData({
  abi: erc20Abi,
  functionName: "transfer",
  args: [VENDOR, 50_000n],
});

describe("account payments", () => {
  it("reads the Paid event of the capped account", () => {
    const log = {
      topics: encodeEventTopics({
        abi: v2,
        eventName: "Paid",
        args: { recipient: VENDOR, day: 20_788n },
      }) as [Hex, ...Hex[]],
      data: encodeAbiParameters(amounts, [50_000n, 50_000n]),
    };
    expect(readAccountPayment(log, USDG)).toEqual([VENDOR, 50_000n]);
  });

  it("still reads an executed USDG transfer", () => {
    expect(readAccountPayment(executed(USDG, transfer), USDG)).toEqual([VENDOR, 50_000n]);
  });

  it("ignores other tokens, other calls and other events", () => {
    const approve = encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [VENDOR, 1n],
    });
    expect(readAccountPayment(executed(OTHER, transfer), USDG)).toBeNull();
    expect(readAccountPayment(executed(USDG, approve), USDG)).toBeNull();
    expect(readAccountPayment({ topics: [], data: "0x" }, USDG)).toBeNull();
  });
});
