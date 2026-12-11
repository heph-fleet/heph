import { describe, expect, it } from "bun:test";
import { decodeFunctionData, erc20Abi, type Address, type Hex } from "viem";
import { hephAccountV3Abi, hireEscrowAbi, hireRegistryAbi } from "@heph/shared/contracts";
import {
  activeEscrow,
  buildCreateOffer,
  buildDispute,
  buildFunding,
  buildRefund,
  buildSetActive,
  buildSetWitnessKey,
  checkFundingAmount,
  checkOffer,
  checkWitnessKey,
  jobActions,
  jobTypeToBytes32,
  parseUsdgUnits,
  reasonHash,
} from "../src/lib/hire-actions";
import type { HireJob } from "../src/lib/hire";

const REGISTRY: Address = "0x00000000000000000000000000000000000000a1";
const ESCROW: Address = "0x00000000000000000000000000000000000000e5";
const ACCOUNT: Address = "0x00000000000000000000000000000000000000ac";
const USDG: Address = "0x00000000000000000000000000000000000000d6";
const h = (byte: string) => `0x${byte.repeat(32)}` as Hex;

function job(overrides: Partial<HireJob>): HireJob {
  return {
    jobId: h("aa"),
    state: "funded",
    buyerMachineId: h("b1"),
    providerMachineId: h("c2"),
    offerId: h("01"),
    amountUsdg: "0.1",
    fundedAt: 1,
    updatedAt: 1,
    resultMatched: null,
    jobSpecHash: null,
    expectedResultHash: null,
    resultHash: null,
    disputeReasonHash: null,
    toProviderUsdg: null,
    toBuyerUsdg: null,
    txHashes: [],
    ...overrides,
  };
}

describe("USDG amounts", () => {
  it("reads up to 6 decimals exactly and refuses everything else", () => {
    expect(parseUsdgUnits("0.1")).toBe(100_000n);
    expect(parseUsdgUnits("1")).toBe(1_000_000n);
    expect(parseUsdgUnits(" 0.000001 ")).toBe(1n);
    for (const bad of ["", "0", "0.0000001", "-1", "1e3", "abc", "1,5", "0x10"]) {
      expect(parseUsdgUnits(bad)).toBeNull();
    }
  });
});

describe("offers", () => {
  it("accepts a normal offer", () => {
    const out = checkOffer({ jobType: "data.report", price: "0.10", durationHours: "2" });
    expect(out).toMatchObject({ ok: true, price: 100_000n, durationSec: 7_200 });
  });

  it("refuses a price above 0.50, a duration outside 1 hour to 7 days, and a bad job type", () => {
    const ok = { jobType: "data.report", price: "0.10", durationHours: "2" };
    expect(checkOffer({ ...ok, price: "0.51" }).ok).toBe(false);
    expect(checkOffer({ ...ok, price: "0.50" }).ok).toBe(true);
    expect(checkOffer({ ...ok, durationHours: "0.5" }).ok).toBe(false);
    expect(checkOffer({ ...ok, durationHours: "169" }).ok).toBe(false);
    expect(checkOffer({ ...ok, durationHours: "168" }).ok).toBe(true);
    expect(checkOffer({ ...ok, durationHours: "x" }).ok).toBe(false);
    expect(checkOffer({ ...ok, jobType: "" }).ok).toBe(false);
    expect(checkOffer({ ...ok, jobType: "x".repeat(33) }).ok).toBe(false);
    expect(jobTypeToBytes32(" padded")).toBeNull();
  });

  it("builds createOffer with HASH_MATCH only, and setActive", () => {
    const parsed = checkOffer({ jobType: "data.report", price: "0.10", durationHours: "2" });
    if (!parsed.ok) throw new Error("offer was refused");
    const call = buildCreateOffer(REGISTRY, h("c2"), parsed);
    expect(call.to).toBe(REGISTRY);
    const decoded = decodeFunctionData({ abi: hireRegistryAbi, data: call.data });
    expect(decoded.functionName).toBe("createOffer");
    expect(decoded.args).toEqual([h("c2"), parsed.jobType, 100_000n, 7_200, 1]);
    expect(
      decodeFunctionData({
        abi: hireRegistryAbi,
        data: buildSetActive(REGISTRY, h("01"), false).data,
      }),
    ).toMatchObject({ functionName: "setActive", args: [h("01"), false] });
  });

  it("the job type reads back as the same text the API shows", () => {
    expect(jobTypeToBytes32("data.report")).toBe(
      `0x${Buffer.from("data.report").toString("hex").padEnd(64, "0")}`,
    );
  });
});

describe("witness key", () => {
  it("refuses the zero address and anything that is not an address", () => {
    expect(checkWitnessKey("0x0000000000000000000000000000000000000000")).toBeNull();
    expect(checkWitnessKey("hello")).toBeNull();
    expect(checkWitnessKey("0x12")).toBeNull();
    expect(checkWitnessKey("0x00000000000000000000000000000000000000d6")).not.toBeNull();
  });

  it("builds setWitnessKey", () => {
    const call = buildSetWitnessKey(REGISTRY, h("c2"), USDG);
    expect(decodeFunctionData({ abi: hireRegistryAbi, data: call.data }).functionName).toBe(
      "setWitnessKey",
    );
  });
});

describe("funding the buyer (option C)", () => {
  it("accepts 0 to stop hiring, and refuses more than the escrow can hold", () => {
    expect(checkFundingAmount("0", "Daily cap", true)).toEqual({ ok: true, units: 0n });
    expect(checkFundingAmount("0", "Allowance", false).ok).toBe(false);
    expect(checkFundingAmount("10", "Daily cap", true)).toMatchObject({ ok: true });
    expect(checkFundingAmount("10.000001", "Daily cap", true).ok).toBe(false);
    expect(checkFundingAmount("abc", "Daily cap", true).ok).toBe(false);
  });

  it("makes the account approve the escrow, and the operator set the cap", () => {
    const { approve, setDailyCap } = buildFunding({
      account: ACCOUNT,
      usdg: USDG,
      escrow: ESCROW,
      machineId: h("b1"),
      allowanceUnits: 2_000_000n,
      dailyCapUnits: 1_000_000n,
    });
    expect(approve.to).toBe(ACCOUNT);
    const run = decodeFunctionData({ abi: hephAccountV3Abi, data: approve.data });
    expect(run.functionName).toBe("execute");
    const [dest, value, inner] = run.args as [Address, bigint, Hex];
    expect(dest.toLowerCase()).toBe(USDG);
    expect(value).toBe(0n);
    expect(decodeFunctionData({ abi: erc20Abi, data: inner })).toMatchObject({
      functionName: "approve",
      args: [expect.stringMatching(new RegExp(ESCROW, "i")), 2_000_000n],
    });
    expect(setDailyCap.to).toBe(ESCROW);
    expect(decodeFunctionData({ abi: hireEscrowAbi, data: setDailyCap.data })).toMatchObject({
      functionName: "setBuyerDailyCap",
      args: [h("b1"), 1_000_000n],
    });
  });
});

describe("jobs", () => {
  it("lets only the buyer dispute, and only a wrong delivery", () => {
    const wrong = job({ state: "delivered", resultMatched: false });
    expect(jobActions(wrong, h("b1")).dispute).toBe(true);
    expect(jobActions(wrong, h("c2")).dispute).toBe(false);
    expect(jobActions(job({ state: "delivered", resultMatched: true }), h("b1")).dispute).toBe(
      false,
    );
    expect(jobActions(job({ state: "released" }), h("b1"))).toEqual({
      dispute: false,
      refund: false,
    });
  });

  it("offers a refund on a funded job or a wrong delivery, to either side", () => {
    expect(jobActions(job({ state: "funded" }), h("c2")).refund).toBe(true);
    expect(jobActions(job({ state: "delivered", resultMatched: false }), h("c2")).refund).toBe(
      true,
    );
    expect(jobActions(job({ state: "disputed" }), h("b1")).refund).toBe(false);
  });

  it("builds refund and dispute, with only the hash of the reason on-chain", () => {
    expect(
      decodeFunctionData({ abi: hireEscrowAbi, data: buildRefund(ESCROW, h("aa")).data }),
    ).toMatchObject({
      functionName: "refundOnTimeout",
      args: [h("aa")],
    });
    const call = buildDispute(ESCROW, h("aa"), "  not what I asked for ");
    expect(decodeFunctionData({ abi: hireEscrowAbi, data: call.data }).args).toEqual([
      h("aa"),
      reasonHash("not what I asked for"),
    ]);
    expect(call.data).not.toContain(Buffer.from("not what").toString("hex"));
  });

  it("adds up the money still in escrow, exactly", () => {
    const total = activeEscrow([
      job({ state: "funded", amountUsdg: "0.1" }),
      job({ jobId: h("ab"), state: "delivered", amountUsdg: "0.15" }),
      job({ jobId: h("ac"), state: "disputed", amountUsdg: "0.000001" }),
      job({ jobId: h("ad"), state: "released", amountUsdg: "0.5" }),
    ]);
    expect(total).toEqual({ count: 3, units: 250_001n });
    expect(activeEscrow([])).toEqual({ count: 0, units: 0n });
  });
});
