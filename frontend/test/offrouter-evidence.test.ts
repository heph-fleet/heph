/** The proof page may only show what has evidence behind it. */
import { describe, expect, it } from "bun:test";
import {
  evidenceProgress,
  limitations,
  OFFROUTER_EVIDENCE as evidence,
  type Scenario,
} from "../src/lib/offrouter-evidence";

const HASH = /^0x[0-9a-fA-F]{64}$/;
/** Scenarios that are transactions: a sentence alone does not prove them. */
const ONCHAIN = ["L2", "L5", "L9", "L10", "L11"];

describe("OffRouter proof data", () => {
  it("lists the brief's twelve scenarios once", () => {
    expect(evidence.scenarios.map((s) => s.id)).toEqual(
      Array.from({ length: 12 }, (_, i) => `L${i + 1}`),
    );
  });

  it("counts nothing as run without evidence", () => {
    for (const scenario of evidence.scenarios) {
      if (scenario.txHash) expect(scenario.txHash).toMatch(HASH);
      if (scenario.status === "not_run") {
        expect(scenario.txHash ?? scenario.observed).toBeUndefined();
        continue;
      }
      expect(evidence.account).toMatch(/^0x[0-9a-fA-F]{40}$/);
      expect(!!(scenario.txHash || scenario.observed?.trim())).toBe(true);
      if (scenario.status === "passed" && ONCHAIN.includes(scenario.id)) {
        expect(scenario.txHash).toMatch(HASH);
      }
    }
    if (evidence.freeze) {
      expect(evidence.freeze.txHash).toMatch(HASH);
      expect(Date.parse(evidence.freeze.firstRefusedAt)).toBeGreaterThanOrEqual(
        Date.parse(evidence.freeze.frozenAt),
      );
    }
    if (evidence.receipt) expect(evidence.receipt.id).toMatch(/^[A-Za-z0-9_-]{6,160}$/);
  });

  it("is completed only when every required scenario passed", () => {
    const all = (status: Scenario["status"]) => evidence.scenarios.map((s) => ({ ...s, status }));
    expect(evidenceProgress(all("not_run")).progress).toBe("not_run");
    expect(evidenceProgress(all("passed"))).toMatchObject({ progress: "completed", passed: 12 });
    const optionalSkipped = all("passed").map((s) =>
      s.optional ? { ...s, status: "not_run" as const } : s,
    );
    expect(evidenceProgress(optionalSkipped).progress).toBe("completed");
    const one = (status: Scenario["status"]) =>
      all("passed").map((s) => (s.id === "L6" ? { ...s, status } : s));
    expect(evidenceProgress(one("not_run")).progress).toBe("in_progress");
    expect(evidenceProgress(one("failed")).progress).toBe("issues");
  });

  it("keeps saying what a receipt does not prove", () => {
    const receipt = {
      id: "rcpt-example",
      receiptHash: "",
      signer: "",
      model: "",
      servedAt: 0,
      signatureValid: true,
      alteredRejected: true,
      requestMatches: true,
      responseMatches: null,
      requestHash: null,
      responseHash: null,
    };
    const unmatched = limitations({ ...evidence, receipt }).join(" ");
    expect(unmatched).toContain("does not prove who wrote the answer");
    expect(unmatched).not.toContain("question that was asked");
    const matched = limitations({ ...evidence, receipt: { ...receipt, responseMatches: true } });
    expect(matched.join(" ")).not.toContain("who wrote");
    expect(matched.join(" ")).toContain("not been independently audited");
  });
});
