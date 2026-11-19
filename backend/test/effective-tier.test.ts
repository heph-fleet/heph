import { describe, expect, it } from "bun:test";
import {
  SILVER_ACTIVITY_WINDOW_SEC,
  SILVER_MIN_AGE_SEC,
  computeEffectiveTier,
} from "../src/services/effective-tier";

const NOW = 1_800_000_000;
const DAY = 86_400;

describe("computeEffectiveTier — aligned with HephHook.effectiveTierOf (SEC-FIX-06)", () => {
  it("keeps new machines at Bronze", () => {
    expect(computeEffectiveTier({ tier: 0, registeredAt: NOW - DAY }, NOW)).toBe(0);
  });

  it("downgrades a passive 30-day machine to Bronze", () => {
    const registeredAt = NOW - SILVER_MIN_AGE_SEC - DAY;
    // The indexer sets lastActiveAt = registeredAt at registration → never active yet
    expect(computeEffectiveTier({ tier: 0, registeredAt, lastActiveAt: registeredAt }, NOW)).toBe(
      0,
    );
    expect(computeEffectiveTier({ tier: 0, registeredAt, lastActiveAt: null }, NOW)).toBe(0);
  });

  it("grants Silver to a 30-day machine that was active within 7 days", () => {
    const registeredAt = NOW - SILVER_MIN_AGE_SEC - DAY;
    const lastActiveAt = NOW - 2 * DAY;
    expect(computeEffectiveTier({ tier: 0, registeredAt, lastActiveAt }, NOW)).toBe(1);
  });

  it("applies the 7-day boundary inclusively and drops after it", () => {
    const registeredAt = NOW - SILVER_MIN_AGE_SEC - 10 * DAY;
    expect(
      computeEffectiveTier(
        { tier: 0, registeredAt, lastActiveAt: NOW - SILVER_ACTIVITY_WINDOW_SEC },
        NOW,
      ),
    ).toBe(1);
    expect(
      computeEffectiveTier(
        { tier: 0, registeredAt, lastActiveAt: NOW - SILVER_ACTIVITY_WINDOW_SEC - 1 },
        NOW,
      ),
    ).toBe(0);
  });

  it("does not require activity for attested machines", () => {
    expect(
      computeEffectiveTier({ tier: 0, attestationValid: true, registeredAt: NOW - DAY }, NOW),
    ).toBe(1);
  });

  it("never downgrades Gold", () => {
    expect(computeEffectiveTier({ tier: 2, registeredAt: NOW - DAY }, NOW)).toBe(2);
  });

  it("accepts string and bigint timestamps from the indexer", () => {
    const registeredAt = String(NOW - SILVER_MIN_AGE_SEC - DAY);
    expect(
      computeEffectiveTier({ tier: "0", registeredAt, lastActiveAt: BigInt(NOW - DAY) }, NOW),
    ).toBe(1);
  });
});
