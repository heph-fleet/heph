import { describe, expect, it } from "bun:test";
import { vendorKey } from "@heph/shared/bazaar";
import { readOwnLimits, type AccountRead } from "../src/services/account-limits";

const missing = () => Promise.reject(new Error("no such function"));

describe("limits held by the account", () => {
  it("reads a V2 account", async () => {
    const values: Record<string, bigint> = { perPaymentLimit: 5n, dailyLimit: 9n, paidOnDay: 2n };
    const read: AccountRead = async (_, name) => values[name];
    expect(await readOwnLimits(read, 1n)).toEqual({
      perPaymentUsdg: "5",
      dailyUsdg: "9",
      paidTodayUsdg: "2",
    });
  });

  it("reads a V3 account, whose per-payment limits are per vendor", async () => {
    const read: AccountRead = async (version, name, args) => {
      if (version === "v2" && name === "perPaymentLimit") return missing();
      if (name === "vendorLimits") return args[0] === vendorKey("texel") ? [20n, 50n] : [0n, 0n];
      return { allocatedDaily: 50n, dailyLimit: 100n, paidOnDay: 30n }[name];
    };
    expect(await readOwnLimits(read, 1n)).toEqual({
      perPaymentUsdg: "20",
      dailyUsdg: "100",
      paidTodayUsdg: "30",
    });
  });

  it("says nothing for an account without its own limits", async () => {
    expect(await readOwnLimits(missing, 1n)).toBeNull();
  });
});
