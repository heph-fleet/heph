import { describe, expect, it } from "bun:test";
import { burnSourceLabel, formatHeph, wholeHeph } from "../src/lib/burn-format";

describe("burn formatting", () => {
  it("formats raw 18-decimal amounts without rounding up", () => {
    expect(formatHeph("26922792760407714404033866")).toBe("26,922,792.76");
    expect(formatHeph("100000000000000000000000")).toBe("100,000");
    expect(formatHeph("999999999999999999")).toBe("0.99");
    expect(wholeHeph("26922792760407714404033866")).toBe(26922792);
  });

  it("never invents a number for missing data", () => {
    for (const value of [null, undefined, "", "-1", "1.5", "abc"]) {
      expect(formatHeph(value)).toBe("n/a");
    }
  });

  it("labels the two burn sources", () => {
    expect(burnSourceLabel("direct")).toBe("Direct burn");
    expect(burnSourceLabel("burnvault")).toBe("BurnVault");
  });
});
