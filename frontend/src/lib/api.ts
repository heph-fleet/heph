"use client";

import { useQuery } from "@tanstack/react-query";
import {
  isAddress,
  keccak256,
  encodeAbiParameters,
  parseAbiParameters,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { MACHINE_TYPES, type Machine } from "@/lib/data";
import { getActiveChain } from "@heph/shared/chains";

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

export const DATA_SOURCE = process.env.NEXT_PUBLIC_DATA_SOURCE ?? "api"; // "api" | "sample"

/**
 * Checks whether the API endpoint is reachable from the current client context.
 * Guards against HTTPS -> HTTP Mixed Content blocking when deployed on Vercel/production.
 */
export function isApiReachable(): boolean {
  if (typeof window === "undefined") return true;
  if (DATA_SOURCE !== "api") return false;
  if (
    window.location.protocol === "https:" &&
    API_BASE_URL.startsWith("http://") &&
    !API_BASE_URL.includes("localhost") &&
    !API_BASE_URL.includes("127.0.0.1")
  ) {
    return false;
  }
  return true;
}

export interface EcosystemStats {
  totalMachines: number;
  totalSwaps: number;
  totalBurnedHeph: string;
  totalStakedHeph: string;
  activePilots: number;
}

export interface BackendMachine {
  id?: string;
  machineId?: string;
  account: string;
  operator: string;
  signer: string;
  attestationHash: string | null;
  attestationValid: boolean;
  tier: number;
  frozen: boolean;
  maxUsdgOutPerSwap: string;
  dailyUsdgOutCap: string;
  policyEnabled: boolean;
  registeredAt: number;
  lastActiveAt: number | null;
  violations?: number | string;
  usedToday?: string;
  totalUsdgOut?: string;
  totalSwaps?: number | string;
  totalFacilitatorSpent?: string;
  totals?: {
    totalVolumeIn?: string;
    totalUsdgOut?: string;
    totalSwaps?: number;
  };
}

export interface FleetMetrics {
  totalMachines: number;
  activeMachines: number;
  frozenMachines: number;
  bronzeCount: number;
  silverCount: number;
  goldCount: number;
}

export interface FleetSummary {
  operator: string;
  profile: {
    operator: string;
    guardian: string | null;
    fleetFrozen: boolean;
    displayName: string;
    createdAt: string;
  };
  fleet: FleetMetrics;
  volume: {
    totalUsdgOut: string;
    totalSwaps: number;
  };
}

export interface BurnEvent {
  id: string;
  source: string;
  amountHeph: string;
  txHash: string;
  blockTimestamp: number;
}

export interface BillingSubscription {
  operator: string;
  plan: "free" | "pro" | "enterprise";
  name: string;
  maxMachines: number;
  activeMachines: number;
  quotaUsdg: string;
  features: string[];
  renewsAt: string;
}

export interface BillingQuota {
  operator: string;
  monthlyCapUsdg: string;
  spentUsdg: string;
  remainingUsdg: string;
  resetsAt: string;
}

export interface ActionPrepareResponse {
  to: Address;
  data: Hex;
  description: string;
  approvalStep?: {
    to: Address;
    data: Hex;
    description: string;
  };
}

// --- Fetch Functions ---

export async function fetchEcosystemStats(): Promise<EcosystemStats> {
  const res = await fetch(`${API_BASE_URL}/api/stats`);
  if (!res.ok) throw new Error("Failed to fetch ecosystem statistics");
  const json = await res.json();
  return json.data;
}

export async function fetchMachinesList(
  page = 1,
  limit = 20,
  operator?: string,
): Promise<{
  data: BackendMachine[];
  meta: { page?: number; limit?: number; count?: number; total?: number };
}> {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });
  if (operator) params.set("operator", operator);
  const res = await fetch(`${API_BASE_URL}/api/machines?${params.toString()}`);
  if (!res.ok) throw new Error("Failed to fetch machine list");
  return res.json();
}

export async function fetchMachineDetail(machineId: string): Promise<BackendMachine> {
  const res = await fetch(`${API_BASE_URL}/api/machines/${machineId}`);
  if (!res.ok) throw new Error(`Failed to fetch machine data for ${machineId}`);
  const json = await res.json();
  return json.data;
}

export async function fetchFleetSummary(operator: string): Promise<FleetSummary> {
  const res = await fetch(`${API_BASE_URL}/api/fleets/${operator}/summary`);
  if (!res.ok) throw new Error(`Failed to fetch fleet summary for operator ${operator}`);
  const json = await res.json();
  return json.data;
}

export async function fetchBurnEvents(): Promise<{
  totalBurnedHeph: string;
  recentBurns: BurnEvent[];
}> {
  const [burnsRes, summaryRes] = await Promise.all([
    fetch(`${API_BASE_URL}/api/burns`).then((r) => (r.ok ? r.json() : { data: [] })),
    fetch(`${API_BASE_URL}/api/burns/summary`).then((r) => (r.ok ? r.json() : { data: {} })),
  ]);
  const recentBurns = Array.isArray(burnsRes.data) ? burnsRes.data : [];
  const totalBurnedHeph = String(summaryRes.data?.totalHephBurned ?? "0");
  return {
    totalBurnedHeph,
    recentBurns,
  };
}

export async function fetchBillingSubscription(operator: string): Promise<BillingSubscription> {
  const res = await fetch(`${API_BASE_URL}/api/billing/subscription/${operator}`);
  if (!res.ok) throw new Error("Failed to fetch operator subscription");
  const json = await res.json();
  return json.data;
}

export async function fetchBillingQuota(operator: string): Promise<BillingQuota> {
  const res = await fetch(`${API_BASE_URL}/api/billing/quota/${operator}`);
  if (!res.ok) throw new Error("Failed to fetch operator billing quota");
  const json = await res.json();
  return json.data;
}

export async function prepareFreezeAction(params: {
  machineId?: Hash;
  freezeFleet?: boolean;
  freeze?: boolean;
}): Promise<ActionPrepareResponse> {
  const res = await fetch(`${API_BASE_URL}/api/actions/freeze/prepare`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error("Failed to prepare freeze calldata");
  return res.json();
}

export async function preparePolicyAction(params: {
  machineId: Hash;
  maxUsdgOutPerSwap: string;
  dailyUsdgOutCap: string;
  enabled: boolean;
}): Promise<ActionPrepareResponse> {
  const res = await fetch(`${API_BASE_URL}/api/actions/policy/prepare`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error("Failed to prepare policy calldata");
  return res.json();
}

export async function prepareRegisterAction(params: {
  account: Address;
  signer: Address;
  attestationHash?: Hash;
  maxUsdgOutPerSwap?: string;
  dailyUsdgOutCap?: string;
}): Promise<ActionPrepareResponse> {
  const res = await fetch(`${API_BASE_URL}/api/actions/register/prepare`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error("Failed to prepare machine registration calldata");
  return res.json();
}

export interface MachineActivityItem {
  id: string;
  machineId: string;
  account: string;
  tokenIn: string;
  tokenOut: string;
  amountIn: string;
  amountOut: string;
  usdgOut: string;
  protocolFee: string;
  txHash: string;
  blockNumber: number;
  blockTimestamp: number;
}

export async function fetchMachineActivity(
  machineId: string,
  limit = 6,
): Promise<MachineActivityItem[]> {
  const res = await fetch(
    `${API_BASE_URL}/api/machines/${encodeURIComponent(machineId)}/activity?limit=${limit}`,
  );
  if (!res.ok) throw new Error(`Failed to fetch activity for ${machineId}`);
  const json = await res.json();
  return Array.isArray(json.data) ? json.data : [];
}

export function useMachineActivity(machineId?: string, limit = 6) {
  return useQuery({
    queryKey: ["machineActivity", machineId, limit],
    queryFn: () => fetchMachineActivity(machineId!, limit),
    enabled: isApiReachable() && Boolean(machineId),
    staleTime: 15_000,
  });
}

export async function prepareSweeperAction(params: {
  machineId?: Hash;
  fleet?: boolean;
  token?: Address;
  reserveThreshold: string;
  destination: Address;
  enabled: boolean;
}): Promise<ActionPrepareResponse> {
  const res = await fetch(`${API_BASE_URL}/api/actions/sweeper/prepare`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error("Failed to prepare sweeper configuration calldata");
  return res.json();
}

export interface SweeperConfig {
  token: Address;
  reserveThreshold: string;
  destination: Address;
  enabled: boolean;
}

export async function fetchSweeperConfig(machineId: string): Promise<SweeperConfig | null> {
  const res = await fetch(
    `${API_BASE_URL}/api/actions/sweeper/config?machineId=${encodeURIComponent(machineId)}`,
  );
  if (!res.ok) throw new Error("Failed to fetch sweeper configuration");
  const json = await res.json();
  return (json.data as SweeperConfig | null) ?? null;
}

export function useSweeperConfig(machineId?: string) {
  return useQuery({
    queryKey: ["sweeperConfig", machineId],
    queryFn: () => fetchSweeperConfig(machineId!),
    enabled: isApiReachable() && Boolean(machineId),
    staleTime: 15_000,
  });
}

export async function prepareAllowlistAction(params: {
  machineId: Hash;
  asset: Address;
  allowed?: boolean;
}): Promise<ActionPrepareResponse> {
  const res = await fetch(`${API_BASE_URL}/api/actions/allowlist/prepare`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to prepare allowlist calldata");
  }
  return res.json();
}

export function backendMachineToMachine(bm: BackendMachine): Machine {
  const tierMap: Record<number, "Bronze" | "Silver" | "Gold"> = {
    0: "Bronze",
    1: "Silver",
    2: "Gold",
  };
  const tierName = tierMap[bm.tier] ?? "Bronze";
  const ptx = Math.max(1, Math.round(Number(BigInt(bm.maxUsdgOutPerSwap || "0") / 1_000_000n)));
  const cap = Math.max(1, Math.round(Number(BigInt(bm.dailyUsdgOutCap || "0") / 1_000_000n)));

  const rawId = (bm.id || bm.machineId || "").trim();
  const displayId = rawId
    ? rawId.length > 14
      ? `${rawId.slice(0, 6)}…${rawId.slice(-4)}`
      : rawId
    : "node-unknown";

  // Deterministic coordinate based on machine ID hash for UI rendering
  let hashNum = 0;
  for (let i = 0; i < rawId.length; i++) {
    hashNum = (hashNum << 5) - hashNum + rawId.charCodeAt(i);
    hashNum |= 0;
  }
  const lat = 37.77 + ((Math.abs(hashNum) % 1000) / 1000 - 0.5) * 0.15;
  const lon = -122.42 + (((Math.abs(hashNum) >> 3) % 1000) / 1000 - 0.5) * 0.15;
  const regAt = Number(bm.registeredAt || Math.floor(Date.now() / 1000));
  const mappedType = MACHINE_TYPES[Math.abs(hashNum) % MACHINE_TYPES.length];

  return {
    id: displayId,
    fullId: rawId || undefined,
    type: mappedType,
    tier: tierName,
    lat,
    lon,
    e: toUsdg(bm.totals?.totalUsdgOut ?? bm.totalUsdgOut),
    s: toUsdg(bm.totalFacilitatorSpent),
    days: Math.max(1, Math.floor((Date.now() / 1000 - regAt) / 86400)),
    viol: Number(bm.violations ?? 0),
    ptx: ptx || 10,
    cap: cap || 50,
    used: toUsdg(bm.usedToday),
    allow: "·",
    frozen: Boolean(bm.frozen),
    revoked: false,
    addr: bm.account || "0x0000000000000000000000000000000000000000",
    pk: bm.signer || "0x0000000000000000000000000000000000000000",
    att: bm.attestationHash ?? null,
    peaq: null,
    fleet: true,
    tx: [],
  };
}

/** Computes the deterministic on-chain machine ID: keccak256(abi.encode(operator, account)) */
export function computeMachineId(operator: Address, account: Address): Hash {
  try {
    return keccak256(
      encodeAbiParameters(parseAbiParameters("address, address"), [operator, account]),
    );
  } catch {
    return "0x0000000000000000000000000000000000000000000000000000000000000000";
  }
}

/** Canonical ID for on-chain / API calls: fullId if present, computed via keccak if addr/op exist, fallback to id. */
export function fullIdOf(
  m: (Pick<Machine, "id"> & Partial<Pick<Machine, "fullId" | "addr">>) | undefined | null,
  fallbackOperator?: string,
): string {
  if (m?.fullId && m.fullId.startsWith("0x") && m.fullId.length === 66) {
    return m.fullId;
  }
  if (m?.addr && fallbackOperator && isAddress(m.addr) && isAddress(fallbackOperator)) {
    return computeMachineId(fallbackOperator as Address, m.addr as Address);
  }
  return m?.fullId || m?.id || "";
}

/** Reads the operator machine list stored locally in the browser per chain. */
export function getLocalFleet(opAddress?: string, chainId?: number): Machine[] {
  if (typeof window === "undefined" || !opAddress) return [];
  const effectiveChainId = chainId || getActiveChain().id;
  try {
    // Check the chain-scoped storage first
    let raw = localStorage.getItem(`heph_fleet_${effectiveChainId}_${opAddress.toLowerCase()}`);
    // Fallback: on testnet (46630), if the legacy key exists, read the legacy key
    if (!raw && effectiveChainId === 46630) {
      raw = localStorage.getItem(`heph_fleet_${opAddress.toLowerCase()}`);
    }
    if (raw) {
      const parsed: Machine[] = JSON.parse(raw);
      return parsed.map((item) => {
        if (!item.fullId && item.addr && isAddress(item.addr) && isAddress(opAddress)) {
          return {
            ...item,
            fullId: computeMachineId(opAddress as Address, item.addr as Address),
          };
        }
        return item;
      });
    }
    // Pre-seed known machines only for Robinhood Testnet (46630), MUST NOT happen on mainnet (4663)
    if (
      effectiveChainId === 46630 &&
      opAddress.toLowerCase() === "0x9720e0b6eac667904847b576c84073a4c355188e"
    ) {
      const initialMachine: Machine = {
        id: "MAC-3B11-E63E",
        fullId: "0x70425dfaf76426e2f465e38bedd97f8f88732c8fd8ff2818027659a929e4b1a5",
        type: "Autonomous Node",
        tier: "Bronze",
        lat: 37.77,
        lon: -122.42,
        e: 0,
        s: 0,
        days: 1,
        viol: 0,
        ptx: 10,
        cap: 50,
        used: 0,
        allow: "USDG, WETH",
        frozen: false,
        revoked: false,
        addr: "0x3b113D111672F8cc2e060F028EF4fF0B886dE63E",
        pk: "0x3b113D111672F8cc2e060F028EF4fF0B886dE63E",
        att: null,
        peaq: null,
        fleet: true,
        tx: [],
      };
      localStorage.setItem(
        `heph_fleet_${effectiveChainId}_${opAddress.toLowerCase()}`,
        JSON.stringify([initialMachine]),
      );
      return [initialMachine];
    }
    return [];
  } catch {
    return [];
  }
}

/** Stores the operator machine list locally in the browser per chain. */
export function saveLocalFleet(opAddress: string, machines: Machine[], chainId?: number): void {
  if (typeof window === "undefined" || !opAddress) return;
  const effectiveChainId = chainId || getActiveChain().id;
  try {
    localStorage.setItem(
      `heph_fleet_${effectiveChainId}_${opAddress.toLowerCase()}`,
      JSON.stringify(machines),
    );
  } catch (err) {
    console.warn("Failed to persist local fleet cache:", err);
  }
}

/** Raw 6-decimal USDG (string/number/bigint pg) → whole USDG for display. */
function toUsdg(raw: unknown): number {
  const n = Number(raw ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, n / 1_000_000);
}

// --- React Query Hooks ---

export function useEcosystemStats() {
  return useQuery({
    queryKey: ["ecosystemStats"],
    queryFn: fetchEcosystemStats,
    enabled: isApiReachable(),
    staleTime: 15_000,
  });
}

export function useMachinesList(page = 1, limit = 20, operator?: string) {
  return useQuery({
    queryKey: ["machinesList", page, limit, operator],
    queryFn: () => fetchMachinesList(page, limit, operator),
    enabled: isApiReachable(),
    staleTime: 10_000,
  });
}

export function useMachineDetail(machineId?: string) {
  return useQuery({
    queryKey: ["machineDetail", machineId],
    queryFn: () => fetchMachineDetail(machineId!),
    enabled: isApiReachable() && Boolean(machineId),
    staleTime: 10_000,
  });
}

export function useFleetSummary(operator?: string) {
  return useQuery({
    queryKey: ["fleetSummary", operator],
    queryFn: () => fetchFleetSummary(operator!),
    enabled: isApiReachable() && Boolean(operator),
    staleTime: 10_000,
  });
}

export function useBurnEvents() {
  return useQuery({
    queryKey: ["burnEvents"],
    queryFn: fetchBurnEvents,
    enabled: isApiReachable(),
    staleTime: 30_000,
  });
}

export function useBillingSubscription(operator?: string) {
  return useQuery({
    queryKey: ["billingSubscription", operator],
    queryFn: () => fetchBillingSubscription(operator!),
    enabled: isApiReachable() && Boolean(operator),
    staleTime: 20_000,
  });
}

export function useBillingQuota(operator?: string) {
  return useQuery({
    queryKey: ["billingQuota", operator],
    queryFn: () => fetchBillingQuota(operator!),
    enabled: isApiReachable() && Boolean(operator),
    staleTime: 20_000,
  });
}

export function getStoredSessionToken(): string | null {
  if (typeof window === "undefined") return null;
  return (
    localStorage.getItem("heph_session_token") ||
    sessionStorage.getItem("heph_session_token") ||
    null
  );
}

export function setStoredSessionToken(token: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem("heph_session_token", token);
  } catch {
    // Ignore if storage is disabled in the browser
  }
  try {
    sessionStorage.setItem("heph_session_token", token);
  } catch {
    // Ignore if storage is disabled in the browser
  }
}

export function clearStoredSessionToken(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem("heph_session_token");
  } catch {
    // Ignore if storage is disabled in the browser
  }
  try {
    sessionStorage.removeItem("heph_session_token");
  } catch {
    // Ignore if storage is disabled in the browser
  }
}

export function getAuthHeaders(): Record<string, string> {
  const token = getStoredSessionToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

// --- SIWE Authentication API Functions ---

export async function fetchSiweNonce(): Promise<string> {
  const res = await fetch(`${API_BASE_URL}/api/auth/nonce`);
  if (!res.ok) throw new Error("Failed to fetch authentication nonce from server");
  const json = await res.json();
  return json.nonce;
}

export async function verifySiwe(
  message: string,
  signature: string,
): Promise<{ status: string; address: string; token?: string }> {
  const res = await fetch(`${API_BASE_URL}/api/auth/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ message, signature }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "SIWE signature verification failed");
  }
  const data = await res.json();
  if (data.token) {
    setStoredSessionToken(data.token);
  }
  return data;
}

export async function fetchAuthMe(): Promise<{ authenticated: boolean; address?: string }> {
  try {
    const headers = getAuthHeaders();

    const res = await fetch(`${API_BASE_URL}/api/auth/me`, {
      credentials: "include",
      headers,
    });
    if (!res.ok) return { authenticated: false };
    return res.json();
  } catch {
    return { authenticated: false };
  }
}

export async function logoutAuth(): Promise<void> {
  try {
    const headers = getAuthHeaders();
    await fetch(`${API_BASE_URL}/api/auth/logout`, {
      method: "POST",
      credentials: "include",
      headers,
    });
  } catch {
    // ignore
  } finally {
    clearStoredSessionToken();
  }
}
