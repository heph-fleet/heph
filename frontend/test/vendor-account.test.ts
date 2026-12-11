import { describe, expect, it } from "bun:test";
import { parseVendorLimits, remainingToday } from "../src/lib/vendor-account";

describe("vendor limits", () => {
  it("shows what is left within both the vendor and the account limit", () => {
    expect(remainingToday(50_000n, 10_000n, 100_000n, 10_000n)).toBe(40_000n);
    expect(remainingToday(50_000n, 0n, 100_000n, 80_000n)).toBe(20_000n);
    expect(remainingToday(20_000n, 30_000n, 100_000n, 30_000n)).toBe(0n);
  });

  it("accepts limits the account accepts, in USDG units", () => {
    expect(parseVendorLimits("0.02", "0.05", 100_000n)).toEqual({
      ok: true,
      perPayment: 20_000n,
      daily: 50_000n,
    });
  });

  it("refuses limits the account would refuse", () => {
    for (const [perPayment, daily] of [
      ["", "0.05"],
      ["0.02", "-1"],
      ["0", "0"],
      ["0.06", "0.05"],
      ["0.02", "0.11"],
      ["0.0000001", "0.05"],
    ]) {
      expect(parseVendorLimits(perPayment, daily, 100_000n).ok).toBe(false);
    }
  });
});
