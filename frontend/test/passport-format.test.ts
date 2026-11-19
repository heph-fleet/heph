import { describe, expect, it } from "bun:test";
import { formatUsdg, formatUtc, isValidPassportId, shortHex } from "../src/lib/passport-format";

describe("formatUsdg", () => {
  it("formats raw 6-decimal values without floating point", () => {
    expect(formatUsdg("0")).toBe("$0.00");
    expect(formatUsdg("800000")).toBe("$0.80");
    expect(formatUsdg("50000000")).toBe("$50.00");
    expect(formatUsdg("19200000")).toBe("$19.20");
    expect(formatUsdg("1234567890")).toBe("$1,234.56");
  });
  it("truncates sub-cent amounts instead of rounding up", () => {
    expect(formatUsdg("999999")).toBe("$0.99");
    expect(formatUsdg("9999")).toBe("$0.00");
  });
  it("handles values beyond Number precision", () => {
    expect(formatUsdg("9007199254740993000000")).toBe("$9,007,199,254,740,993.00");
  });
  it("returns n/a for null or malformed input, never a fake number", () => {
    expect(formatUsdg(null)).toBe("n/a");
    expect(formatUsdg("")).toBe("n/a");
    expect(formatUsdg("-5")).toBe("n/a");
    expect(formatUsdg("1.5")).toBe("n/a");
    expect(formatUsdg("abc")).toBe("n/a");
  });
});

describe("isValidPassportId", () => {
  const id = `0x${"ab".repeat(32)}`;
  it("accepts bytes32, smart account address (0x+40 hex) and lowercase aliases starting with a letter", () => {
    expect(isValidPassportId(id)).toBe(true);
    expect(isValidPassportId("0x00000000000000000000000000000000000000a1")).toBe(true);
    expect(isValidPassportId("heph-ref-001")).toBe(true);
  });
  it("rejects traversal, short hex, uppercase, spaces and long input", () => {
    for (const bad of [
      "../x",
      "0x12",
      "UPPER",
      "a b",
      "",
      "9abc",
      "a".repeat(41),
      `0x${"zz".repeat(32)}`,
    ]) {
      expect(isValidPassportId(bad)).toBe(false);
    }
  });
});

describe("shortHex / formatUtc", () => {
  it("shortens long hex only", () => {
    expect(shortHex(`0x${"ab".repeat(32)}`)).toBe("0xababab…ababab");
    expect(shortHex("0x1234")).toBe("0x1234");
  });
  it("formats UTC deterministically", () => {
    expect(formatUtc(0)).toBe("1970-01-01 00:00 UTC");
    expect(formatUtc(1763100000)).toBe("2025-11-14 06:00 UTC");
  });
});
