import { describe, expect, it } from "bun:test";
import { hashTypedData, type Address, type Hex } from "viem";
import {
  buildDeliveryTypedData,
  buildHireIntentTypedData,
  decideToStartWork,
} from "../src/index.js";

const ESCROW: Address = "0x00000000000000000000000000000000000000e5";
const h = (byte: string) => `0x${byte.repeat(32)}` as Hex;

/** Same values and digests as `contracts/test/HireEscrow.t.sol` (`test_goldenDigests_matchSdk`). */
describe("Hire EIP-712 golden vectors", () => {
  it("HireIntent digest matches the contract", () => {
    const typed = buildHireIntentTypedData(ESCROW, 4663n, {
      offerId: h("01"),
      buyerMachineId: h("02"),
      priceUsdg: 200_000n,
      jobSpecHash: h("03"),
      expectedResultHash: h("04"),
      nonce: 7n,
      deadline: 1_796_003_600n,
    });
    expect(hashTypedData(typed as never)).toBe(
      "0x538662b0f5a2950ceda8dec6d5f0c79ce6a841707e0aabd27377f95321d424c5",
    );
  });

  it("Delivery digest matches the contract", () => {
    const typed = buildDeliveryTypedData(ESCROW, 4663n, { jobId: h("05"), resultHash: h("06") });
    expect(hashTypedData(typed as never)).toBe(
      "0x8a744dea14151bf13fe75c77c282056a7b8d26307023f8dc88ec06abeaf4f29c",
    );
  });
});

describe("decideToStartWork (review finding F2)", () => {
  const base = {
    funded: {
      jobSpecHash: h("03"),
      expectedResultHash: h("04"),
      priceUsdg: 200_000n,
      fundedAt: 1_000n,
    },
    maxDurationSec: 7_200n,
    now: 1_100n,
    computedJobSpecHash: h("03"),
    computedResultHash: h("04"),
    minPriceUsdg: 100_000n,
  };

  it("starts when the committed hash is the one the provider would deliver", () => {
    expect(decideToStartWork(base)).toEqual({ start: true });
  });

  it("refuses when the buyer's committed hash differs from the provider's own result", () => {
    expect(decideToStartWork({ ...base, computedResultHash: h("99") })).toEqual({
      start: false,
      reason: "hash_mismatch",
    });
  });

  it("refuses a different job spec, a late job, and a price below the minimum", () => {
    expect(decideToStartWork({ ...base, computedJobSpecHash: h("98") })).toEqual({
      start: false,
      reason: "wrong_job",
    });
    expect(decideToStartWork({ ...base, now: 1_000n + 7_201n })).toEqual({
      start: false,
      reason: "too_late",
    });
    expect(decideToStartWork({ ...base, minPriceUsdg: 300_000n })).toEqual({
      start: false,
      reason: "price_too_low",
    });
  });

  it("compares hashes without regard to case", () => {
    const upper = { ...base.funded, expectedResultHash: h("ab") };
    expect(
      decideToStartWork({
        ...base,
        funded: upper,
        computedResultHash: `0x${"AB".repeat(32)}` as Hex,
      }),
    ).toEqual({ start: true });
  });
});
