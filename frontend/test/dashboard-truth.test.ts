import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { confirmTransaction, type ReceiptReader } from "../src/lib/confirm-tx";

const HASH = `0x${"1".repeat(64)}` as const;
const reader = (status: "success" | "reverted"): ReceiptReader => ({
  waitForTransactionReceipt: async () => ({ status }),
});
const source = (path: string) => readFileSync(`${import.meta.dir}/../src/${path}`, "utf8");

describe("Dashboard actions", () => {
  it("resolves only for a transaction that succeeded on-chain", async () => {
    await expect(confirmTransaction(reader("success"), HASH)).resolves.toBeUndefined();
    await expect(confirmTransaction(reader("reverted"), HASH)).rejects.toThrow("failed on-chain");
    await expect(confirmTransaction(undefined, HASH)).rejects.toThrow("no network");
  });

  it("never fakes a kill switch or policy change", () => {
    for (const path of ["app/fleet/page.tsx", "app/fleet/[machineId]/page.tsx", "lib/api.ts"]) {
      expect(source(path)).not.toContain("/simulate/");
      expect(source(path)).not.toContain("simulateDynamic");
    }
  });

  it("sends the field names the admin review endpoint expects", () => {
    const admin = source("components/admin/AdminCampaignView.tsx");
    expect(admin).toContain("rejectionReason:");
    expect(admin).toContain("payoutTxHash:");
  });
});
