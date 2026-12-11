"use client";

import { useReadContract, useReadContracts } from "wagmi";
import { parseUnits, type Address } from "viem";
import { BAZAAR_CHAIN_ID, vendorKey, vendors } from "@heph/shared/bazaar";
import { hephAccountV3Abi } from "@heph/shared/contracts";

export interface VendorState {
  id: string;
  name: string;
  payAddress: Address | undefined;
  /** Whether the account already accepts the listed address for this vendor. */
  addressAllowed: boolean;
  perPayment: bigint;
  daily: bigint;
  paidToday: bigint;
  remainingToday: bigint;
}

export interface VendorAccount {
  owner: Address;
  dailyLimit: bigint;
  allocatedDaily: bigint;
  vendors: VendorState[];
}

const atLeastZero = (n: bigint) => (n > 0n ? n : 0n);

/** What a vendor can still be paid today: its own limit, within the account's. */
export function remainingToday(
  vendorDaily: bigint,
  vendorPaid: bigint,
  accountDaily: bigint,
  accountPaid: bigint,
): bigint {
  const own = atLeastZero(vendorDaily - vendorPaid);
  const account = atLeastZero(accountDaily - accountPaid);
  return own < account ? own : account;
}

/** The limits an operator typed, or why the account would refuse them. */
export function parseVendorLimits(
  perPaymentText: string,
  dailyText: string,
  /** Daily amount still free to give this vendor. */
  available: bigint,
): { ok: true; perPayment: bigint; daily: bigint } | { ok: false; error: string } {
  const amount = /^\d+(\.\d{1,6})?$/;
  if (!amount.test(perPaymentText.trim()) || !amount.test(dailyText.trim())) {
    return { ok: false, error: "Enter amounts in USDG, with up to 6 decimals." };
  }
  const perPayment = parseUnits(perPaymentText.trim(), 6);
  const daily = parseUnits(dailyText.trim(), 6);
  if (perPayment === 0n || daily === 0n) {
    return { ok: false, error: "Both limits must be above zero." };
  }
  if (perPayment > daily) {
    return { ok: false, error: "The per-payment limit cannot be above the daily limit." };
  }
  if (daily > available) {
    return { ok: false, error: "This is above what the account's daily limit still allows." };
  }
  return { ok: true, perPayment, daily };
}

/**
 * Vendor settings read from the machine account itself. `data` stays undefined for an account
 * without vendor limits, so nothing is shown for it.
 */
export function useVendorAccount(account: string | undefined) {
  const contract = { address: account as Address | undefined, abi: hephAccountV3Abi } as const;
  const common = { ...contract, chainId: BAZAAR_CHAIN_ID } as const;
  const day = BigInt(Math.floor(Date.now() / 86_400_000));
  const query = { enabled: Boolean(account), retry: 1, refetchInterval: 10_000 };

  const base = useReadContracts({
    allowFailure: false,
    contracts: [
      { ...common, functionName: "owner" },
      { ...common, functionName: "dailyLimit" },
      { ...common, functionName: "allocatedDaily" },
      { ...common, functionName: "paidOnDay", args: [day] },
    ],
    query,
  });
  const perVendor = useReadContracts({
    allowFailure: false,
    contracts: vendors.flatMap((vendor) => [
      { ...common, functionName: "vendorLimits", args: [vendorKey(vendor.id)] },
      { ...common, functionName: "vendorPaidOnDay", args: [vendorKey(vendor.id), day] },
      { ...common, functionName: "vendorOf", args: [vendor.payAddresses[0]!] },
    ]),
    query,
  });
  const isVendorAccount = useReadContract({ ...common, functionName: "allocatedDaily", query });

  let data: VendorAccount | undefined;
  if (isVendorAccount.data !== undefined && base.data && perVendor.data) {
    const [owner, dailyLimit, allocatedDaily, paid] = base.data as unknown as [
      Address,
      bigint,
      bigint,
      bigint,
    ];
    data = {
      owner,
      dailyLimit,
      allocatedDaily,
      vendors: vendors.map((vendor, i) => {
        const [perPayment, daily] = perVendor.data[i * 3] as unknown as [bigint, bigint];
        const paidToday = perVendor.data[i * 3 + 1] as unknown as bigint;
        return {
          id: vendor.id,
          name: vendor.name,
          payAddress: vendor.payAddresses[0],
          addressAllowed: perVendor.data[i * 3 + 2] === vendorKey(vendor.id),
          perPayment,
          daily,
          paidToday,
          remainingToday: remainingToday(daily, paidToday, dailyLimit, paid),
        };
      }),
    };
  }
  return {
    data,
    refetch: async () => {
      await Promise.all([base.refetch(), perVendor.refetch()]);
    },
  };
}
