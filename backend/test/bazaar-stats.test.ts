import { describe, expect, it } from "bun:test";
import { ANAMNESIS_EVENT_TYPE as T } from "@heph/anamnesis";
import { createBazaarRoute } from "../src/routes/bazaar";
import { machineVendors, vendorStats, type BazaarRecordRow } from "../src/services/bazaar-stats";

const MACHINE = `0x${"11".repeat(32)}`;
const TEXEL = "0x0f9ca8534fe3e2282d3e483861319381219445f0";

const row = (seq: number, type: number, payload: Record<string, unknown>): BazaarRecordRow => ({
  machineId: MACHINE,
  seq,
  type,
  timestamp: 1_000 + seq,
  payload: { vendorId: "texel", ...payload },
});
const purchase = (seq: number, amountUsdg: string, over: Record<string, unknown> = {}) =>
  row(seq, T.VENDOR_PURCHASE, {
    recipient: TEXEL,
    listedAddress: true,
    amountUsdg,
    txHash: `0x${seq}`,
    ...over,
  });
const limits = (seq: number, type: number, perPaymentUsdg: string) =>
  row(seq, type, { perPaymentUsdg, dailyUsdg: "0.05" });

describe("Bazaar figures", () => {
  it("counts purchase records and adds amounts without rounding", () => {
    const stats = vendorStats(
      [purchase(1, "0.01"), purchase(2, "0.02"), purchase(3, "0.02")],
      4663,
    );
    expect(stats.texel).toMatchObject({ purchases: 3, totalUsdg: "0.05", machines: 1 });
    expect(stats.texel.recent[0].txHash).toBe("0x3");
    expect(stats.offrouter).toMatchObject({ purchases: 0, totalUsdg: "0" });
  });

  it("counts verified receipts per vendor, never invalid ones", () => {
    const receipt = (seq: number, type: number) => row(seq, type, { vendor: "offrouter" });
    const stats = vendorStats(
      [receipt(1, T.VENDOR_RECEIPT), receipt(2, T.VENDOR_RECEIPT_INVALID)],
      4663,
    );
    expect(stats.offrouter.receiptsVerified).toBe(1);
    expect(stats.offrouter.purchases).toBe(0);
    expect(stats.texel.receiptsVerified).toBe(0);
  });

  it("does not count a payment to an address we do not list for the vendor", () => {
    const other = "0x00000000000000000000000000000000000000c1";
    const stats = vendorStats(
      [
        purchase(1, "0.01", { recipient: other }),
        purchase(2, "0.01", { listedAddress: false }),
        purchase(3, "0.01", { vendorId: "offrouter" }),
      ],
      4663,
    );
    expect(stats.texel.purchases).toBe(0);
    expect(stats.offrouter.purchases).toBe(0);
  });

  it("shows the vendors a machine still has enabled, with the latest limits", () => {
    const offrouter = { ...limits(2, T.VENDOR_ENABLED, "0.02") };
    offrouter.payload = { ...offrouter.payload, vendorId: "offrouter" };
    const result = machineVendors(
      [
        limits(4, T.VENDOR_DISABLED, "0"),
        limits(1, T.VENDOR_ENABLED, "0.02"),
        offrouter,
        purchase(3, "0.01"),
      ],
      4663,
    );
    expect(result.enabled.map((v) => v.vendorId)).toEqual(["offrouter"]);
    expect(result.recentPurchases).toHaveLength(1);
  });

  it("serves the figures, and says unavailable instead of zero on failure", async () => {
    const ok = createBazaarRoute({
      chainId: 4663,
      records: { records: async () => [purchase(1, "0.01")] },
    });
    const body = await (await ok.request("/stats")).json();
    expect(body.data.vendors.texel.purchases).toBe(1);

    const down = createBazaarRoute({
      records: {
        records: async () => {
          throw new Error("down");
        },
      },
    });
    expect((await down.request("/stats")).status).toBe(503);
    expect((await ok.request("/machines/abc")).status).toBe(400);
  });
});
