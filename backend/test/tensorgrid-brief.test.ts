/** The short on-screen account of a command. */
import { describe, expect, it } from "bun:test";
import { formatBrief } from "../src/services/tensorgrid/brief";

describe("recording summary", () => {
  it("summarises a draw with its job id, charge, and receipt", () => {
    const lines = formatBrief("draw", 200, {
      data: {
        job_id: "job_PwLLEGSndBOm",
        amount: "2200",
        result: { draw: { outcome: "tails" } },
        receipt: { leaf: "0xleaf", tx_hash: "0xtx" },
      },
    });
    expect(lines).toEqual([
      "Job id: job_PwLLEGSndBOm",
      "Draw outcome: tails",
      "Charged: 0.0022 USDG",
      "Receipt leaf: 0xleaf",
      "Anchor tx: 0xtx",
    ]);
  });

  it("summarises status and receipt checks", () => {
    expect(
      formatBrief("status", 200, {
        data: { frozen: false, account: { keys_paused: false, stopped: null } },
      }),
    ).toEqual([
      "Machine frozen: no",
      "Frozen seen at: -",
      "First refused call: -",
      "TensorGrid says keys_paused: false",
      "TensorGrid says stopped: -",
    ]);
    expect(formatBrief("receipt", 200, { data: { valid: true, anchorTx: "0xtx" } })).toEqual([
      "Receipt valid: yes",
      "Anchor tx: 0xtx",
    ]);
  });

  it("shows a refusal by its code, whatever the command", () => {
    const body = {
      error: { code: "MACHINE_FROZEN", message: "The machine is frozen." },
    };
    expect(formatBrief("draw", 409, body)).toEqual([
      "Refused: MACHINE_FROZEN",
      "The machine is frozen.",
    ]);
  });
});
