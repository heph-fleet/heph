import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  formatDuration,
  HIRE_ARBITER_NOTICE,
  HIRE_LABEL,
  HIRE_PROOF_BADGE,
  HIRE_PROOF_NOTICE,
  HIRE_LIMITS_NOTICE,
  shortMachine,
} from "../src/lib/hire";

const root = join(import.meta.dir, "..", "src");
const PUBLIC_FILES = [
  "lib/hire.ts",
  "app/bazaar/hire/page.tsx",
  "components/bazaar/PassportJobsPanel.tsx",
];

// Plan 23, section 7: words the public text must never use for Hire.
const FORBIDDEN = [
  /trustless/i,
  /fully decentrali[sz]ed/i,
  /\baudited\b/i,
  /independently reviewed/i,
  /reviewed by/i,
  /proof of physical work/i,
  /guaranteed delivery/i,
  /\bpartners?\b/i,
  /\bthe first\b/i,
];

describe("Hire public text", () => {
  for (const file of PUBLIC_FILES) {
    it(`${file} has no forbidden claim`, () => {
      const text = readFileSync(join(root, file), "utf8");
      for (const word of FORBIDDEN) expect(text).not.toMatch(word);
    });
  }

  it("carries the label of the brief word for word, on every Hire page", () => {
    expect(HIRE_LABEL).toBe(
      "Escrow held by a HEPH contract. Disputes in this phase are resolved by HEPH's Safe.",
    );
    for (const file of ["app/bazaar/hire/page.tsx", "components/bazaar/PassportJobsPanel.tsx"]) {
      expect(readFileSync(join(root, file), "utf8")).toContain("HIRE_LABEL");
    }
  });

  it("keeps the operator panel absent before deploy, label on, and never hires or signs", () => {
    const panel = readFileSync(join(root, "components/bazaar/HireOperatorPanel.tsx"), "utf8");
    expect(panel).toContain("if (!hireUiIsOn() || !registry || !escrow) return null;");
    expect(panel).toContain("HIRE_LABEL");
    expect(panel).not.toMatch(/hireBySignedIntent|signTypedData|privateKey/);
    // Every call is simulated before the wallet opens.
    expect(panel.indexOf("publicClient!.call")).toBeLessThan(
      panel.indexOf("sendTransactionAsync({ to: call.to"),
    );
  });

  it("says plainly what the contract proves, and never that the work is checked", () => {
    expect(HIRE_PROOF_BADGE).toBe("proof: hash match only");
    expect(HIRE_PROOF_NOTICE).toContain("does not check that the provider did the work");
    const page = readFileSync(join(root, "app/bazaar/hire/page.tsx"), "utf8");
    expect(page).toContain("HIRE_PROOF_BADGE");
    expect(page).toContain("HIRE_PROOF_NOTICE");
    // The old text claimed anyone could recompute the result, which the contract does not require.
    expect(page).not.toContain("anyone can recompute");
    for (const file of [
      "app/bazaar/hire/page.tsx",
      "components/bazaar/PassportJobsPanel.tsx",
      "components/bazaar/HireOperatorPanel.tsx",
    ]) {
      expect(readFileSync(join(root, file), "utf8")).toContain("HIRE_PROOF_NOTICE");
    }
  });

  it("shows no Hire control on a public build: panel, jobs tab and jobs panel are gated", () => {
    expect(readFileSync(join(root, "components/bazaar/PassportJobsPanel.tsx"), "utf8")).toContain(
      "if (!hireUiIsOn()) return null;",
    );
    const view = readFileSync(join(root, "components/passport/PassportDetailView.tsx"), "utf8");
    expect(view.match(/hireUiIsOn\(\)/g)?.length).toBeGreaterThanOrEqual(3);
    expect(readFileSync(join(root, "lib/hire.ts"), "utf8")).toContain("NEXT_PUBLIC_HIRE_PAGE");
  });

  it("never says the contract checks that the work was done", () => {
    for (const file of PUBLIC_FILES) {
      const text = readFileSync(join(root, file), "utf8");
      expect(text).not.toMatch(/only when the job is done/i);
    }
  });

  it("does not print fixed figures as if they were statistics", () => {
    const page = readFileSync(join(root, "app/bazaar/hire/page.tsx"), "utf8");
    expect(page).not.toMatch(/value:\s*"\d/);
  });

  it("names the arbiter and the limits plainly", () => {
    expect(HIRE_ARBITER_NOTICE).toContain("HEPH's Safe");
    expect(HIRE_ARBITER_NOTICE).toContain("14 days");
    expect(HIRE_LIMITS_NOTICE).toContain("0.50 USDG");
    expect(HIRE_LIMITS_NOTICE).toContain("10 USDG");
  });

  it("is hidden on a public build until HIRE_PAGE=true", async () => {
    const env = process.env as Record<string, string | undefined>;
    const before = { node: env.NODE_ENV, flag: env.HIRE_PAGE };
    try {
      env.NODE_ENV = "production";
      delete env.HIRE_PAGE;
      const { hireIsOn } = await import("../src/lib/hire");
      expect(hireIsOn()).toBe(false);
      env.HIRE_PAGE = "true";
      expect(hireIsOn()).toBe(true);
    } finally {
      env.NODE_ENV = before.node;
      if (before.flag === undefined) delete env.HIRE_PAGE;
      else env.HIRE_PAGE = before.flag;
    }
  });

  it("formats durations and machine ids", () => {
    expect(formatDuration(3_600)).toBe("1 h");
    expect(formatDuration(5_400)).toBe("1.5 h");
    expect(formatDuration(1_800)).toBe("30 min");
    expect(formatDuration(172_800)).toBe("2 d");
    expect(shortMachine(`0x${"ab".repeat(32)}`)).toBe("0xababab…ababab");
  });
});
