import { describe, expect, it } from "bun:test";
import { unitPhase } from "../src/lib/canvas-math";
import { formatRemainingCap, sessionKeyAlignment } from "../src/lib/passport-format";

describe("map ping phase", () => {
  it("never produces a negative radius, also for negative coordinates", () => {
    for (const value of [0, 0.4, 1, 7.25, -0.0001, -0.58, -1, -12.7, -1e-18]) {
      const phase = unitPhase(value);
      expect(phase).toBeGreaterThanOrEqual(0);
      expect(phase).toBeLessThan(1);
      expect(4 + phase * 16).toBeGreaterThan(0);
    }
  });
});

describe("remaining daily cap", () => {
  it("shows what is left", () => {
    expect(formatRemainingCap("40000000", "0")).toBe("40.00 USDG");
    expect(formatRemainingCap("40000000", "800000")).toBe("39.20 USDG");
  });
  it("does not go below zero", () => {
    expect(formatRemainingCap("1000000", "5000000")).toBe("0.00 USDG");
  });
  it("stays unknown instead of inventing a number", () => {
    expect(formatRemainingCap("40000000", null)).toBeNull();
    expect(formatRemainingCap("n/a", "0")).toBeNull();
  });
});

describe("session key alignment", () => {
  const now = 1_800_000_000;
  const key = { validUntil: now + 60, revoked: false, matchesRegistry: true };
  const label = (over: Partial<typeof key> | null) =>
    sessionKeyAlignment(over === null ? null : { ...key, ...over }, now);

  it("only calls a live, matching key verified", () => {
    expect(label({})).toEqual({ label: "Verified matching signer", verified: true });
    expect(label({ validUntil: 0 }).verified).toBe(true);
  });

  it("never calls a revoked, expired, different, or missing key active", () => {
    expect(label({ revoked: true }).label).toBe("Revoked");
    expect(label({ validUntil: now - 1 }).label).toBe("Expired");
    expect(label({ matchesRegistry: false }).label).toBe("Differs from registry signer");
    expect(label(null).label).toBe("No session key");
    for (const state of [{ revoked: true }, { validUntil: now - 1 }, { matchesRegistry: false }]) {
      expect(label(state).verified).toBe(false);
    }
  });
});
