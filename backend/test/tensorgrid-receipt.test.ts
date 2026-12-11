/**
 * The receipt verifier against stand-ins for `recompute`, `getReceipt`, and the chain reader.
 * No network, no real RPC.
 */
import { describe, expect, it } from "bun:test";
import { TENSORGRID_CONFIG } from "@heph/shared/config/tensorgrid";
import { createReceiptVerifier } from "../src/services/tensorgrid/receipt";

const LEAF = `0x${"ab".repeat(32)}`;
const ANCHOR_TX = `0x${"cd".repeat(32)}`;
const FIELDS = { amount: "2200", job_id: "job1" };

function setup(overrides: Partial<Record<string, unknown>> = {}) {
  const chain = {
    getTransaction: async () => ({
      from: TENSORGRID_CONFIG.anchorRelayer,
      to: TENSORGRID_CONFIG.anchorRelayer,
      input: `0x54475231${LEAF.slice(2)}`,
      ...overrides.tx,
    }),
    getTransactionReceipt: async () => ({
      status: "success" as const,
      ...(overrides.receipt as any),
    }),
  };
  const verifier = createReceiptVerifier({
    recompute: async () => ({ leaf: LEAF, matches: true, ...(overrides.recompute as any) }),
    getReceipt: async () => ({
      leaf: LEAF,
      fields: FIELDS,
      anchor: { tx_hash: ANCHOR_TX },
      status: "completed",
      ...(overrides.receiptBody as any),
    }),
    chain,
  });
  return verifier;
}

describe("receipt verification", () => {
  it("passes when the leaf recomputes and the anchor commits to it", async () => {
    const check = await setup().verify("tgk_test", "job1");
    expect(check.valid).toBe(true);
    if (check.valid) {
      expect(check.leaf).toBe(LEAF);
      expect(check.anchorTx).toBe(ANCHOR_TX);
    }
  });

  it("fails when the recompute endpoint does not agree with the stored leaf", async () => {
    const check = await setup({ recompute: { matches: false } }).verify("tgk_test", "job1");
    expect(check.valid).toBe(false);
    if (!check.valid) expect(check.reason).toContain("recompute");
  });

  it("fails when the anchor transaction reverted", async () => {
    const check = await setup({ receipt: { status: "reverted" } }).verify("tgk_test", "job1");
    expect(check.valid).toBe(false);
    if (!check.valid) expect(check.reason).toContain("reverted");
  });

  it("fails when the anchor was not sent by TensorGrid's own relayer", async () => {
    const check = await setup({ tx: { from: "0x0000000000000000000000000000000000dead" } }).verify(
      "tgk_test",
      "job1",
    );
    expect(check.valid).toBe(false);
    if (!check.valid) expect(check.reason).toContain("relayer");
  });

  it("fails when the anchor's input data does not commit to this leaf", async () => {
    const check = await setup({ tx: { input: "0x54475231deadbeef" } }).verify("tgk_test", "job1");
    expect(check.valid).toBe(false);
    if (!check.valid) expect(check.reason).toContain("input data");
  });

  it("fails when the receipt has no leaf or fields", async () => {
    const check = await setup({ receiptBody: { leaf: null, fields: null } }).verify(
      "tgk_test",
      "job1",
    );
    expect(check.valid).toBe(false);
    if (!check.valid) expect(check.reason).toContain("no leaf");
  });

  it("refuses a value that is not a job id", async () => {
    await expect(setup().verify("tgk_test", "")).rejects.toThrow("Not a job id");
  });
});
