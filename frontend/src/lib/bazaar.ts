import { notFound } from "next/navigation";
import { LISTING_CATEGORIES, listings, vendors, type ListingCategory } from "@heph/shared/bazaar";

// Read on the server, so not imported from the client-only `lib/api`.
const API_URL = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

export const RECEIPT_LABEL = "Signed by the vendor. HEPH verified the signature, not the content.";

export const NOTICE =
  "Listed vendors are independent projects. HEPH does not operate their services.";

/** Hidden on a public build until it is switched on with BAZAAR_PAGE=true. */
export const bazaarIsOn = () =>
  process.env.NODE_ENV !== "production" || process.env.BAZAAR_PAGE === "true";

export function requireBazaar(): void {
  if (!bazaarIsOn()) notFound();
}

export const listingsOf = (vendorId: string) => listings.filter((l) => l.vendorId === vendorId);

export const categoriesOf = (vendorId: string) => [
  ...new Set(listingsOf(vendorId).map((l) => l.category)),
];

export const usedCategories = () =>
  LISTING_CATEGORIES.filter((c) => listings.some((l) => l.category === c));

/** An unknown category shows everything rather than an empty page. */
export function vendorsIn(category: string | undefined) {
  if (!usedCategories().includes(category as ListingCategory)) return vendors;
  return vendors.filter((v) => categoriesOf(v.id).includes(category as ListingCategory));
}

export interface VendorStats {
  purchases: number;
  totalUsdg: string;
  machines: number;
  /** Absent from an older API. */
  receiptsVerified?: number;
  recent: { amountUsdg: string; txHash: string; timestamp: number }[];
}

/** Figures from machine records, or null when they cannot be read. Never a made-up zero. */
export async function fetchVendorStats(): Promise<Record<string, VendorStats> | null> {
  try {
    const res = await fetch(`${API_URL}/v1/bazaar/stats`, {
      cache: "no-store",
      signal: AbortSignal.timeout(4_000),
    });
    const body = res.ok ? await res.json() : null;
    return body?.ok ? body.data.vendors : null;
  } catch {
    return null;
  }
}
