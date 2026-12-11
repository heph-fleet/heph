import { describe, expect, it } from "bun:test";
import { decodeFunctionData, erc20Abi, getAddress, type Address, type Hex } from "viem";
import { hireEscrowAbi } from "@heph/shared/contracts";
import {
  encodeDeliver,
  encodeDispute,
  encodeHireBySignedIntent,
  encodeHireFundingSetup,
  encodeInvalidateNonce,
  encodeRefundOnTimeout,
} from "../src/index.js";

const ESCROW: Address = "0x00000000000000000000000000000000000000e5";
const USDG: Address = "0x00000000000000000000000000000000000000d6";
const h = (byte: string) => `0x${byte.repeat(32)}` as Hex;
const SIG = `0x${"ab".repeat(65)}` as Hex;

const decode = (call: { data: Hex }) => decodeFunctionData({ abi: hireEscrowAbi, data: call.data });

describe("Hire calldata builders", () => {
  it("encodes hireBySignedIntent with the intent and signature", () => {
    const intent = {
      offerId: h("01"),
      buyerMachineId: h("02"),
      priceUsdg: 200_000n,
      jobSpecHash: h("03"),
      expectedResultHash: h("04"),
      nonce: 7n,
      deadline: 1_796_003_600n,
    };
    const call = encodeHireBySignedIntent(ESCROW, intent, SIG);
    expect(call.to).toBe(ESCROW);
    const decoded = decode(call);
    expect(decoded.functionName).toBe("hireBySignedIntent");
    expect(decoded.args?.[0]).toEqual(intent);
    expect(decoded.args?.[1]).toBe(SIG);
  });

  it("encodes deliver, refund, dispute and invalidate", () => {
    expect(decode(encodeDeliver(ESCROW, h("0a"), h("0b"), SIG)).args).toEqual([
      h("0a"),
      h("0b"),
      SIG,
    ]);
    expect(decode(encodeRefundOnTimeout(ESCROW, h("0a")))).toMatchObject({
      functionName: "refundOnTimeout",
      args: [h("0a")],
    });
    expect(decode(encodeDispute(ESCROW, h("0a"), h("0c")))).toMatchObject({
      functionName: "dispute",
      args: [h("0a"), h("0c")],
    });
    expect(decode(encodeInvalidateNonce(ESCROW, h("02"), 9n))).toMatchObject({
      functionName: "invalidateNonce",
      args: [h("02"), 9n],
    });
  });

  it("builds the two funding steps of option C", () => {
    const { approve, setDailyCap } = encodeHireFundingSetup({
      usdg: USDG,
      escrow: ESCROW,
      buyerMachineId: h("02"),
      allowanceUsdg: 2_000_000n,
      dailyCapUsdg: 1_000_000n,
    });
    expect(approve.to).toBe(USDG);
    expect(decodeFunctionData({ abi: erc20Abi, data: approve.data })).toMatchObject({
      functionName: "approve",
      args: [getAddress(ESCROW), 2_000_000n],
    });
    expect(setDailyCap.to).toBe(ESCROW);
    expect(decode(setDailyCap)).toMatchObject({
      functionName: "setBuyerDailyCap",
      args: [h("02"), 1_000_000n],
    });
  });
});
