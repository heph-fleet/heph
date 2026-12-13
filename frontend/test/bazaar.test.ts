import { join } from "node:path";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "bun:test";
import { assertValidBazaar, listings, vendorKey, vendors } from "@heph/shared/bazaar";
import { usedCategories, vendorsIn } from "../src/lib/bazaar";

const tx = `0x${"a".repeat(64)}`;
const vendor = vendors[0]!;
const listing = listings[0]!;
const check = (v: object = {}, l: object = {}) =>
  assertValidBazaar([{ ...vendor, ...v }], [{ ...listing, ...l }]);

describe("bazaar config", () => {
  it("accepts the published entries", () => {
    expect(() => assertValidBazaar(vendors, listings)).not.toThrow();
  });

  it("refuses LIVE without a proof transaction (Z9)", () => {
    expect(() => check({ status: "LIVE", proofTxs: [] })).toThrow(/LIVE without a proof/);
    expect(() => check({}, { status: "LIVE", proofTxs: [] })).toThrow(/LIVE without a proof/);
    expect(() => check({ status: "TESTING" }, { status: "LIVE", proofTxs: [tx] })).toThrow(
      /vendor is not/,
    );
    expect(() =>
      check({ status: "LIVE", proofTxs: [tx] }, { status: "LIVE", proofTxs: [tx] }),
    ).not.toThrow();
  });

  it("refuses unknown addresses, bad hashes, the x402 rail and repeated ids", () => {
    expect(() => check({ payAddresses: [`0x${"1".repeat(40)}`] })).toThrow(/vendor registry/);
    expect(() => check({ payAddresses: [] })).toThrow(/no payment address/);
    expect(() => check({ proofTxs: ["0x12"] })).toThrow(/malformed/);
    expect(() => check({ payMode: "X402_RAIL" })).toThrow(/x402/);
    expect(() => check({}, { id: vendor.id })).toThrow(/used twice/);
    expect(() => check({}, { vendorId: "nobody" })).toThrow(/no vendor/);
  });

  it("builds the vendor key the account scripts use", () => {
    expect(vendorKey("texel")).toBe(`0x746578656c${"0".repeat(54)}`);
  });

  it("filters by category and shows all for an unknown one", () => {
    expect(vendorsIn("voice").map((v) => v.id)).toEqual(["texel"]);
    expect(vendorsIn("nothing")).toHaveLength(vendors.length);
    expect(usedCategories()).toEqual(["compute", "inference", "voice"]);
  });
});

describe("public wording", () => {
  const files = [
    "shared/bazaar.ts",
    "frontend/src/lib/bazaar.ts",
    "frontend/src/app/bazaar/page.tsx",
    "frontend/src/app/docs/bazaar/page.tsx",
    "frontend/src/app/bazaar/[vendor]/page.tsx",
    "frontend/src/app/bazaar/apply/page.tsx",
    "frontend/src/app/bazaar/apply/ApplyForm.tsx",
    "frontend/src/app/bazaar/apply/PayModeSelect.tsx",
    "frontend/src/components/bazaar/PassportBazaarPanel.tsx",
    "frontend/src/components/bazaar/BazaarVendorSettings.tsx",
  ];

  it("uses none of the forbidden claims", () => {
    const banned = /\b(partners?|trustless|audited|guaranteed|APY|yield)\b|first marketplace/i;
    expect("Our trusted partners").toMatch(banned);
    expect("A trustless market").toMatch(banned);
    for (const file of files) {
      // Import paths are not shown to anyone.
      const text = readFileSync(join(import.meta.dir, "../..", file), "utf8").replace(
        /^import .*$/gm,
        "",
      );
      expect(`${file}: ${text.match(banned)?.[0] ?? "ok"}`).toBe(`${file}: ok`);
    }
  });
});
