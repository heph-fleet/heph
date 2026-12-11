"use client";

import { useReadContract } from "wagmi";
import type { Address } from "viem";
import { hephAccountV2Abi, hephAccountV3Abi } from "@heph/shared/contracts";
import { getActiveChain } from "@heph/shared/chains";

/**
 * Where a machine's spending limits are set. A capped account (`HephAccountV2`) holds its own,
 * so changing the registry policy does not change what it can pay.
 */
export type AccountLimits =
  | { state: "checking" }
  | { state: "registry" }
  // No account-wide per-payment limit on a vendor account: each vendor has its own.
  | { state: "account"; perPayment: bigint | null; daily: bigint };

/** Older accounts have no such functions, so both reads fail for them. */
export function classifyAccountLimits(
  pending: boolean,
  perPayment: unknown,
  daily: unknown,
  /** Set only by a vendor account (`HephAccountV3`). */
  allocatedDaily?: unknown,
): AccountLimits {
  if (typeof perPayment === "bigint" && typeof daily === "bigint") {
    return { state: "account", perPayment, daily };
  }
  if (typeof allocatedDaily === "bigint" && typeof daily === "bigint") {
    return { state: "account", perPayment: null, daily };
  }
  return pending ? { state: "checking" } : { state: "registry" };
}

export function useAccountLimits(account: string | undefined): AccountLimits {
  const options = {
    address: account as Address | undefined,
    abi: hephAccountV2Abi,
    chainId: getActiveChain().id,
    query: { enabled: Boolean(account), retry: 1 },
  } as const;
  const perPayment = useReadContract({ ...options, functionName: "perPaymentLimit" });
  const daily = useReadContract({ ...options, functionName: "dailyLimit" });
  const allocated = useReadContract({
    ...options,
    abi: hephAccountV3Abi,
    functionName: "allocatedDaily",
  });
  return classifyAccountLimits(
    !account || perPayment.isLoading || daily.isLoading || allocated.isLoading,
    perPayment.data,
    daily.data,
    allocated.data,
  );
}
