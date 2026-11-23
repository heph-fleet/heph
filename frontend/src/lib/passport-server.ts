/**
 * Machine Passport data access for server components (PASS-008).
 * The type shape follows the `GET /v1/passports/:id` response (backend/src/services/passport.ts).
 * Must not import from `lib/api.ts` because that file is "use client".
 */
import { headers } from "next/headers";
import { getExplorerBaseUrl } from "@heph/shared/chains";
import { isValidPassportId, type PassportActivityItem, type PassportData } from "./passport-format";

export {
  formatUsdg,
  formatUtc,
  isValidPassportId,
  shortHex,
  type PassportActivityItem,
  type PassportData,
  type PassportHistoryEntry,
} from "./passport-format";

const API_URL = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

export type PassportResult =
  | { status: "ok"; data: PassportData }
  | { status: "not_found" }
  | { status: "unavailable"; code: string };

/**
 * Fetch without the Next cache: the Next data cache serves the last successful value if revalidation fails,
 * so a FROZEN status could keep showing "ACTIVE" for a long time while the API is down (R-PASS-06). Load limiting lives in
 * the API (10 s cache + rate limit). The client IP is forwarded so the rate limit is not shared by all
 * visitors (the backend uses X-Forwarded-For only when TRUST_PROXY=true).
 */
async function upstream(path: string): Promise<Response> {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || undefined;
  return fetch(`${API_URL}${path}`, {
    cache: "no-store",
    headers: ip ? { "x-forwarded-for": ip } : undefined,
    signal: AbortSignal.timeout(8_000),
  });
}

export type PassportListResult =
  | { status: "ok"; data: PassportData[]; missing: string[] }
  | { status: "unavailable"; code: string };

export async function fetchCommunityMachineIds(): Promise<Set<string>> {
  try {
    const res = await upstream("/v1/campaign/community");
    if (!res.ok) return new Set();
    const body = (await res.json()) as {
      data?: Array<{ machineId: string; machineIdOnchain?: string }>;
    };
    const set = new Set<string>();
    for (const m of body.data ?? []) {
      if (m.machineId) set.add(m.machineId.toLowerCase());
      if (m.machineIdOnchain) set.add(m.machineIdOnchain.toLowerCase());
    }
    return set;
  } catch {
    return new Set();
  }
}

export async function fetchPassportList(): Promise<PassportListResult> {
  try {
    const [res, communityIds] = await Promise.all([
      upstream("/v1/passports"),
      fetchCommunityMachineIds().catch(() => new Set<string>()),
    ]);
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
      return { status: "unavailable", code: body?.error?.code ?? `HTTP_${res.status}` };
    }
    const body = (await res.json()) as { data: PassportData[]; meta?: { missing?: string[] } };
    const list = body.data.map((p) => ({
      ...p,
      isCommunity:
        communityIds.has(p.machineIdOnchain.toLowerCase()) ||
        communityIds.has(p.machineId.toLowerCase()),
    }));
    return { status: "ok", data: list, missing: body.meta?.missing ?? [] };
  } catch {
    return { status: "unavailable", code: "NETWORK" };
  }
}

export async function fetchPassport(id: string): Promise<PassportResult> {
  const normId = id.toLowerCase();
  if (!isValidPassportId(normId)) return { status: "not_found" };
  try {
    const [res, communityIds] = await Promise.all([
      upstream(`/v1/passports/${encodeURIComponent(normId)}`),
      fetchCommunityMachineIds().catch(() => new Set<string>()),
    ]);
    if (res.status === 404 || res.status === 400) return { status: "not_found" };
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
      return { status: "unavailable", code: body?.error?.code ?? `HTTP_${res.status}` };
    }
    const body = (await res.json()) as { data: PassportData };
    const data: PassportData = {
      ...body.data,
      isCommunity:
        communityIds.has(body.data.machineIdOnchain.toLowerCase()) ||
        communityIds.has(body.data.machineId.toLowerCase()),
    };
    return { status: "ok", data };
  } catch {
    return { status: "unavailable", code: "NETWORK" };
  }
}

export async function fetchPassportActivity(
  id: string,
  limit = 10,
): Promise<PassportActivityItem[]> {
  const normId = id.toLowerCase();
  if (!isValidPassportId(normId)) return [];
  try {
    const res = await upstream(
      `/v1/passports/${encodeURIComponent(normId)}/activity?limit=${limit}`,
    );
    if (!res.ok) return [];
    return ((await res.json()) as { data: PassportActivityItem[] }).data;
  } catch {
    return [];
  }
}

export function explorerTx(hash: string): string {
  return `${getExplorerBaseUrl()}/tx/${hash}`;
}

export function explorerAddress(address: string): string {
  return `${getExplorerBaseUrl()}/address/${address}`;
}
