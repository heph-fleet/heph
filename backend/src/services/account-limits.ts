/** The limits a capped machine account holds itself (`HephAccountV2` and `HephAccountV3`). */
import { vendorKey, vendors } from "@heph/shared/bazaar";

export interface OwnLimits {
  perPaymentUsdg: string;
  dailyUsdg: string;
  paidTodayUsdg: string;
}

/** Reads one view function of the account; it throws when the account has no such function. */
export type AccountRead = (
  version: "v2" | "v3",
  functionName: string,
  args: unknown[],
) => Promise<unknown>;

/** Null for an account whose limits are the registry's. */
export async function readOwnLimits(read: AccountRead, day: bigint): Promise<OwnLimits | null> {
  const answer = (perPayment: unknown, daily: unknown, paid: unknown): OwnLimits => ({
    perPaymentUsdg: String(perPayment),
    dailyUsdg: String(daily),
    paidTodayUsdg: String(paid),
  });
  try {
    const [perPayment, daily, paid] = await Promise.all([
      read("v2", "perPaymentLimit", []),
      read("v2", "dailyLimit", []),
      read("v2", "paidOnDay", [day]),
    ]);
    return answer(perPayment, daily, paid);
  } catch {
    // Not a V2 account.
  }
  try {
    // V3 limits each payment per vendor: the largest one of the listed vendors is shown.
    const [, daily, paid, ...limits] = await Promise.all([
      read("v3", "allocatedDaily", []),
      read("v3", "dailyLimit", []),
      read("v3", "paidOnDay", [day]),
      ...vendors.map((vendor) => read("v3", "vendorLimits", [vendorKey(vendor.id)])),
    ]);
    const largest = (limits as [bigint, bigint][]).reduce(
      (max, [per]) => (per > max ? per : max),
      0n,
    );
    return answer(largest, daily, paid);
  } catch {
    return null;
  }
}
