import { notFound } from "next/navigation";

// Read on the server, so not imported from the client-only `lib/api`.
const API_URL = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

/** Hidden on a public build until it is switched on with HIRE_PAGE=true. */
export const hireIsOn = () =>
  process.env.NODE_ENV !== "production" || process.env.HIRE_PAGE === "true";

/**
 * The same switch for components that run in the browser. `NEXT_PUBLIC_HIRE_PAGE` is read when the
 * site is built, so a public build shows no Hire controls until it is built with it set to `true`.
 */
export const hireUiIsOn = () =>
  process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_HIRE_PAGE === "true";

export function requireHire(): void {
  if (!hireIsOn()) notFound();
}

/** The label every Hire page carries, word for word (brief section 5). */
export const HIRE_LABEL =
  "Escrow held by a HEPH contract. Disputes in this phase are resolved by HEPH's Safe.";

/** Shown where Hire is described. The arbiter is named plainly (plan 23, K5). */
export const HIRE_ARBITER_NOTICE =
  "In this phase, disputes are decided by HEPH's Safe. If nobody decides within 14 days, the money goes back to the buyer.";

export const HIRE_LIMITS_NOTICE =
  "Each job costs at most 0.50 USDG and no more than 10 USDG is held in escrow at a time.";

/** What the contract proves in phase 2.1a; shown wherever an offer or a job is. */
export const HIRE_PROOF_BADGE = "proof: hash match only";
export const HIRE_PROOF_NOTICE =
  "The contract pays when the hash of the result equals the hash the buyer set. It does not check that the provider did the work, because that hash is public. Use it for jobs whose result the buyer can verify.";

export const HIRE_STATE_LABEL: Record<string, string> = {
  funded: "Funded",
  delivered: "Delivered, not paid",
  released: "Paid",
  refunded: "Refunded",
  disputed: "In dispute",
  resolved: "Dispute resolved",
};

export interface HireOffer {
  offerId: string;
  providerMachineId: string;
  jobType: string;
  priceUsdg: string;
  maxDurationSec: number;
  active: boolean;
  /** Null when the freeze state could not be read. */
  providerFrozen: boolean | null;
  /** Active and the provider is not known to be frozen. */
  hireable: boolean;
  /** How a delivery is judged. Only `hash_match` exists in phase 2.1a. */
  proof?: "hash_match";
  createdAt: number;
}

export interface HireJob {
  jobId: string;
  state: string;
  buyerMachineId: string | null;
  providerMachineId: string | null;
  offerId: string | null;
  amountUsdg: string | null;
  fundedAt: number | null;
  updatedAt: number;
  resultMatched: boolean | null;
  jobSpecHash: string | null;
  expectedResultHash: string | null;
  resultHash: string | null;
  disputeReasonHash: string | null;
  toProviderUsdg: string | null;
  toBuyerUsdg: string | null;
  txHashes: string[];
}

/** `not_started` before the contracts exist; `unavailable` when the API cannot be read. */
export type HireOffers =
  | { status: "live"; offers: HireOffer[] }
  | { status: "not_started"; offers: [] }
  | { status: "unavailable"; offers: [] };

/** Offers from the API. Never a made-up list: a failure is `unavailable`. */
export async function fetchHireOffers(): Promise<HireOffers> {
  try {
    const res = await fetch(`${API_URL}/v1/hire/offers`, {
      cache: "no-store",
      signal: AbortSignal.timeout(4_000),
    });
    const body = res.ok ? await res.json() : null;
    if (!body?.ok) return { status: "unavailable", offers: [] };
    return body.data.status === "live"
      ? { status: "live", offers: body.data.offers as HireOffer[] }
      : { status: "not_started", offers: [] };
  } catch {
    return { status: "unavailable", offers: [] };
  }
}

/** "2 h", "45 min", "1 d": the longest the provider has to deliver. */
export function formatDuration(seconds: number): string {
  if (seconds >= 86_400 && seconds % 86_400 === 0) return `${seconds / 86_400} d`;
  if (seconds >= 3_600) {
    const hours = seconds / 3_600;
    return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;
  }
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

export const shortMachine = (id: string) => `${id.slice(0, 8)}…${id.slice(-6)}`;
