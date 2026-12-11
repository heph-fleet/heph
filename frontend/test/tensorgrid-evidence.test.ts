/** The proof page may only show what has evidence behind it. */
import { describe, expect, it } from "bun:test";
import {
  evidenceProgress,
  limitations,
  TENSORGRID_EVIDENCE as evidence,
  type Scenario,
} from "../src/lib/tensorgrid-evidence";

const HASH = /^0x[0-9a-fA-F]{64}$/;
/** Scenarios that are transactions: a sentence alone does not prove them. */
const ONCHAIN = ["T2", "T3", "T5", "T6", "T7", "T10", "T11", "T12"];

describe("TensorGrid proof data", () => {
  it("lists the brief's fourteen scenarios once", () => {
    expect(evidence.scenarios.map((s) => s.id)).toEqual(
      Array.from({ length: 14 }, (_, i) => `T${i + 1}`),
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
      expect(evidence.freeze.freezeTx).toMatch(HASH);
      expect(evidence.freeze.unfreezeTx).toMatch(HASH);
    }
    if (evidence.receipt) {
      expect(evidence.receipt.leaf).toMatch(HASH);
      expect(evidence.receipt.anchorTx).toMatch(HASH);
    }
  });

  it("marks the one not-run scenario honestly, and it is optional", () => {
    const notRun = evidence.scenarios.filter((s) => s.status === "not_run");
    expect(notRun.map((s) => s.id)).toEqual(["T14"]);
    expect(notRun.every((s) => s.note && s.note.length > 0)).toBe(true);
    expect(evidence.scenarios.find((s) => s.id === "T14")?.optional).toBe(true);
  });

  it("is completed only when every required scenario passed", () => {
    const all = (status: Scenario["status"]) => evidence.scenarios.map((s) => ({ ...s, status }));
    expect(evidenceProgress(all("not_run")).progress).toBe("not_run");
    expect(evidenceProgress(all("passed"))).toMatchObject({ progress: "completed", passed: 13 });
    const optionalSkipped = all("passed").map((s) =>
      s.optional ? { ...s, status: "not_run" as const } : s,
    );
    expect(evidenceProgress(optionalSkipped).progress).toBe("completed");
    const one = (status: Scenario["status"]) =>
      all("passed").map((s) => (s.id === "T8" ? { ...s, status } : s));
    expect(evidenceProgress(one("not_run")).progress).toBe("in_progress");
    expect(evidenceProgress(one("failed")).progress).toBe("issues");
  });

  it("reflects the real evidence state: 13 of 13 required scenarios passed", () => {
    expect(evidenceProgress(evidence.scenarios)).toMatchObject({
      progress: "completed",
      passed: 13,
      required: 13,
    });
  });

  it("keeps saying what the receipt verification does not prove", () => {
    const text = limitations(evidence).join(" ");
    expect(text).toContain("not that TensorGrid computed the hash honestly");
    expect(text).toContain("not been independently audited");
    expect(limitations({ ...evidence, receipt: null }).join(" ")).toContain(
      "No mainnet receipt is shown yet.",
    );
  });
});
