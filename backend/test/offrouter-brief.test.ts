/** The short on-screen account of a command. */
import { describe, expect, it } from "bun:test";
import { formatBrief } from "../src/services/offrouter/brief";

describe("recording summary", () => {
  it("summarises an answer with its receipt checks", () => {
    const lines = formatBrief("ask", 200, {
      data: {
        answer: "Yes, there is a package.",
        chargeUsd: "0.0004",
        requestMatches: true,
        responseMatches: null,
        receipt: { valid: true, receiptId: "rcpt-1", receiptHash: "sha256:x", attester: "key" },
      },
    });
    expect(lines).toEqual([
      "Answer: Yes, there is a package.",
      "Receipt: rcpt-1",
      "Signature valid: yes",
      "Matches the question: yes",
      "Matches the answer: not recorded",
      "Charge: $0.0004",
    ]);
  });

  it("says plainly when a receipt did not verify", () => {
    const lines = formatBrief("ask", 200, {
      data: {
        answer: "x",
        receipt: { valid: false, receiptId: "r", reason: "failed checks: signature" },
      },
    });
    expect(lines).toContain("Receipt did not verify: failed checks: signature");
  });

  it("shows a refusal by its code, whatever the command", () => {
    const body = {
      error: {
        code: "key_paused",
        message: "OffRouter refused /v1/chat/completions (key_paused).",
      },
    };
    for (const command of ["ask", "claim", "resume"]) {
      expect(formatBrief(command, 403, body)[0]).toBe("Refused: key_paused");
    }
    expect(formatBrief("claim", 502, {})[0]).toBe("Refused: 502");
  });

  it("summarises the other commands and prints nothing for an unknown one", () => {
    expect(
      formatBrief("claim", 200, { data: { machineId: "0xab", creditedUnits: "50000" } }),
    ).toEqual(["Key claimed and stored for machine 0xab", "Credited: 0.05 USDG"]);
    const status = formatBrief("status", 200, {
      data: { frozen: true, pausedAt: "2026-12-02T10:00:01Z", creditedUnits: "100000" },
    });
    expect(status).toContain("Key paused at: 2026-12-02T10:00:01Z");
    expect(status).toContain("Machine frozen: yes");
    expect(formatBrief("nothing", 200, { data: {} })).toEqual([]);
  });

  it("never prints a key even if one were returned in a field it does not show", () => {
    const lines = formatBrief("status", 200, {
      data: { frozen: false, vendor: { key: "off_sk_secret" } },
    });
    expect(lines.join("\n")).not.toContain("off_sk");
  });
});

it("says plainly when a text answer is not matched to its receipt", () => {
  const lines = formatBrief("ask", 200, {
    data: { answer: "ok", encrypted: false, requestMatches: false, responseMatches: false },
  }).join("\n");
  expect(lines).toContain("not end-to-end encrypted");
  expect(lines).toContain("not established");
  expect(lines).not.toContain("Matches the answer");
});
