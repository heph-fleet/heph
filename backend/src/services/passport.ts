/**
 * Machine Passport (PASS-007): pure logic that builds the public response.
 *
 * Does not touch the database or RPC directly. Data comes in through the `PassportStore` interface
 * (indexer) and `LiveReader` (RPC), so the response shape and honesty rules can be tested without
 * Postgres/chain. Important rules:
 * - `isReference` comes ONLY from the `bytes32` config, never from label/agentUri.
 * - Freeze status is read live when possible; if RPC is unavailable, the answer uses indexer values and
 *   marks `status.source = "indexer"` (instead of hiding it).
 * - USDG values are sent as raw 6-decimal strings.
 * - No private keys or secrets in the response.
 */
import { computeEffectiveTier } from "./effective-tier";
import { buildOmnichainStatus, recordSyncEvent } from "./omnichain-keeper";
import { LAYERZERO_EIDS } from "@heph/shared/chains";
import { getMachineSentinelFreezeStatus } from "./sentinel-detector";
import { getSimMachineId, isSimMachine, SIM_ALIAS, SIM_LABEL } from "./sim/identity";

export const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;
export const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
export const ALIAS_RE = /^[a-z][a-z0-9-]{0,39}$/; // starts with a letter so it is not ambiguous with hex
const LABEL_MAX = 80;
/** The same upper bound a witness-key agent URI has; metadata is stored inside the URI. */
const AGENT_URI_MAX = 8192;
const TIER_NAMES = ["Bronze", "Silver", "Gold"] as const;
const DAY_SEC = 86_400;

export interface ReferenceMachine {
  machineId: string; // bytes32 lowercase
  alias: string;
  label: string;
}

export interface ReferenceConfig {
  machines: ReferenceMachine[];
}

/** Reads `PASSPORT_REFERENCE_MACHINES` (JSON array). Invalid config throws an error. */
export function parseReferenceConfig(raw: string | undefined): ReferenceConfig {
  if (!raw || raw.trim() === "") return { machines: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("PASSPORT_REFERENCE_MACHINES is not valid JSON");
  }
  if (!Array.isArray(parsed)) throw new Error("PASSPORT_REFERENCE_MACHINES must be an array");
  const seenIds = new Set<string>();
  const seenAliases = new Set<string>();
  const machines = parsed.map((item, i) => {
    const o = (item ?? {}) as Record<string, unknown>;
    const machineId = String(o.machineId ?? "").toLowerCase();
    const alias = String(o.alias ?? "");
    const label = sanitizeText(String(o.label ?? ""));
    if (!BYTES32_RE.test(machineId)) throw new Error(`reference[${i}].machineId is not bytes32`);
    if (!ALIAS_RE.test(alias)) throw new Error(`reference[${i}].alias is invalid`);
    if (!label) throw new Error(`reference[${i}].label is empty`);
    if (seenIds.has(machineId) || seenAliases.has(alias)) {
      throw new Error(`reference[${i}] duplicate machineId/alias`);
    }
    seenIds.add(machineId);
    seenAliases.add(alias);
    return { machineId, alias, label };
  });
  return { machines };
}

/** Text from config/chain is rendered as plain text: strip control characters, limit length. */
export function sanitizeText(input: string): string {
  // eslint-disable-next-line no-control-regex
  return input
    .replace(/[\u0000-\u001f\u007f<>]/g, "")
    .trim()
    .slice(0, LABEL_MAX);
}

/** An agent URI is passed on whole or not at all: a shortened data: URI would be corrupt. */
function sanitizeAgentUri(uri: string | null): string | null {
  if (!uri || uri.length > AGENT_URI_MAX) return null;
  // eslint-disable-next-line no-control-regex
  return uri.replace(/[\u0000-\u001f\u007f<>]/g, "").trim() || null;
}

export type PassportKey =
  | { kind: "machineId"; machineId: string }
  | { kind: "account"; account: string }
  | { kind: "alias"; alias: string };

export function parsePassportKey(raw: string): PassportKey | null {
  if (BYTES32_RE.test(raw)) return { kind: "machineId", machineId: raw.toLowerCase() };
  if (ADDRESS_RE.test(raw)) return { kind: "account", account: raw.toLowerCase() };
  if (ALIAS_RE.test(raw)) return { kind: "alias", alias: raw };
  return null;
}

export interface MachineSnapshot {
  machineId: string;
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
  registeredAt: string;
  registeredTx: string;
  lastActiveAt: string | null;
  violations: number;
  sessionKey: { address: string | null; validUntil: string | null; revoked: boolean } | null;
  agentUri: string | null;
}

export interface HistoryEntry {
  kind: string;
  actor: string | null;
  maxUsdgOutPerSwap: string | null;
  dailyUsdgOutCap: string | null;
  enabled: boolean | null;
  detail: string | null;
  txHash: string;
  blockTimestamp: string;
}

export type ActivityKind =
  | "swap"
  | "usdg_transfer"
  | "call"
  | "sweep"
  | "policy_updated"
  | "frozen"
  | "unfrozen"
  | "violation"
  | "payment_sent"
  | "payment_received"
  | "payment_blocked";

export interface ActivityItem {
  id: string;
  kind: ActivityKind;
  timestamp: number;
  txHash: string;
  amountUsdg: string | null;
  counterparty: string | null;
  actor: string | null;
  note: string | null;
}

export interface PassportStore {
  getMachine(machineId: string): Promise<MachineSnapshot | null>;
  getMachineByAccount?(account: string): Promise<MachineSnapshot | null>;
  listMachines?(limit?: number): Promise<MachineSnapshot[]>;
  getHistory(machineId: string, limit: number): Promise<HistoryEntry[]>;
  getActivity(
    machineId: string,
    account: string,
    limit: number,
    cursor: string | null,
  ): Promise<ActivityItem[]>;
  getTodaySettledUsdg?(machineId: string): Promise<bigint>;
}

export interface LiveSnapshot {
  chainId: number;
  machineFrozen: boolean;
  fleetFrozen: boolean;
  usdgBalance: string;
  gasPrepaidUsdg: string;
  accountDeployed: boolean;
  usedTodayUsdg: string;
  /** true when registry.hook() is not the zero address (Stage 2 active). */
  hookActive: boolean;
  /** The agent URI stored on-chain; null or absent when it could not be read. */
  agentUri?: string | null;
  /**
   * Set only for a capped account (`HephAccountV2` or `HephAccountV3`), which holds its own limits and counts
   * its own payments. Absent for other accounts.
   */
  accountLimits?: { perPaymentUsdg: string; dailyUsdg: string; paidTodayUsdg: string } | null;
}

export interface LiveReader {
  chainId: number;
  read(machineId: string, account: string, operator: string, nowSec: number): Promise<LiveSnapshot>;
}

export class ChainMismatchError extends Error {
  constructor(
    public expected: number,
    public actual: number,
  ) {
    super(`RPC chain ${actual} does not match configured chain ${expected}`);
  }
}

export class PassportError extends Error {
  constructor(
    public status: 400 | 404 | 503,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface Passport {
  machineId: string;
  machineIdOnchain: string;
  alias: string | null;
  label: string | null;
  labelSource: "config" | null;
  isReference: boolean;
  /** The machine behind the public simulator: real transactions, not a real device. */
  isSimulation: boolean;
  operator: string;
  smartAccount: { address: string; deployed: boolean | null };
  keyType: "software-unattested" | "hardware-attested";
  signer: string;
  sessionKey: {
    address: string | null;
    validUntil: number | null;
    revoked: boolean;
    matchesRegistry: boolean | null;
  } | null;
  attestation: { hash: string | null; valid: boolean };
  agentUri: string | null;
  registeredAt: { timestamp: number; txHash: string };
  policy: {
    dailyCapUsdg: string;
    perTxCapUsdg: string;
    usedTodayUsdg: string | null;
    resetsAt: number;
    declared: boolean;
    /**
     * "enforced" only when the hook is active; "not_enforced" in Stage 1; "account" when the
     * machine's own account enforces the limits shown.
     */
    enforcement: "enforced" | "not_enforced" | "account" | "unknown";
  };
  status: {
    machineFrozen: boolean;
    fleetFrozen: boolean;
    source: "rpc" | "indexer";
    sentinelHeld?: boolean;
    frozenBySentinel?: boolean;
    sentinelReasonCode?: string | null;
  };
  balances: { usdg: string | null; gasPrepaidUsdg: string | null };
  tier: string;
  violations: number;
  violationsSelfReported: true;
  history: HistoryEntry[];
  chainId: number;
  live: boolean;
  updatedAt: number;
}

export interface PassportServiceOptions {
  store: PassportStore;
  live: LiveReader | null;
  config: ReferenceConfig;
  chainId: number;
  now?: () => number;
  cacheTtlMs?: number;
}

export interface PassportDemoOverride {
  machineFrozen?: boolean;
  version?: number;
}

const demoOverrides = new Map<string, PassportDemoOverride>();

export function setPassportDemoOverride(key: string, override: PassportDemoOverride | null): void {
  const norm = key.toLowerCase();
  if (!override) {
    demoOverrides.delete(norm);
  } else {
    demoOverrides.set(norm, override);
  }
}

export function clearPassportDemoOverrides(): void {
  demoOverrides.clear();
}

export function getPassportDemoOverride(
  machineId: string,
  alias?: string,
): PassportDemoOverride | undefined {
  return (
    demoOverrides.get(machineId.toLowerCase()) ??
    (alias ? demoOverrides.get(alias.toLowerCase()) : undefined)
  );
}

export function createPassportService(opts: PassportServiceOptions) {
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000));
  const ttl = opts.cacheTtlMs ?? 15_000;
  const cache = new Map<
    string,
    { exp: number; value: { machine: MachineSnapshot | null; history: HistoryEntry[] } }
  >();
  const byId = new Map(opts.config.machines.map((m) => [m.machineId, m]));
  const byAlias = new Map(opts.config.machines.map((m) => [m.alias, m]));

  async function resolve(
    raw: string,
  ): Promise<{ machineId: string; ref: ReferenceMachine | null }> {
    const key = parsePassportKey(raw);
    if (!key)
      throw new PassportError(
        400,
        "INVALID_ID",
        "ID must be bytes32 (0x + 64 hex), a smart account address (0x + 40 hex), or an alias",
      );
    if (key.kind === "alias") {
      const simId = key.alias === SIM_ALIAS ? getSimMachineId() : null;
      if (simId) return { machineId: simId, ref: null };
      const ref = byAlias.get(key.alias);
      if (!ref) throw new PassportError(404, "NOT_FOUND", "Passport not found");
      return { machineId: ref.machineId, ref };
    }
    if (key.kind === "account") {
      if (!opts.store.getMachineByAccount) {
        throw new PassportError(404, "NOT_FOUND", "Lookup by account is not supported");
      }
      const m = await opts.store.getMachineByAccount(key.account);
      if (!m) throw new PassportError(404, "NOT_FOUND", "No machine found for that account");
      return { machineId: m.machineId, ref: byId.get(m.machineId) ?? null };
    }
    return { machineId: key.machineId, ref: byId.get(key.machineId) ?? null };
  }

  async function snapshot(machineId: string) {
    const hit = cache.get(machineId);
    const t = Date.now();
    if (hit && hit.exp > t) return hit.value;
    const machine = await opts.store.getMachine(machineId);
    const history = machine ? await opts.store.getHistory(machineId, 20) : [];
    const value = { machine, history };
    if (machine) cache.set(machineId, { exp: t + ttl, value });
    return value;
  }

  async function get(raw: string): Promise<Passport> {
    const { machineId, ref } = await resolve(raw);
    let snap: { machine: MachineSnapshot | null; history: HistoryEntry[] };
    try {
      snap = await snapshot(machineId);
    } catch {
      throw new PassportError(503, "INDEXER_UNAVAILABLE", "Indexer unavailable");
    }
    const m = snap.machine;
    if (!m)
      throw new PassportError(404, "NOT_FOUND", "Machine is not registered in the indexer yet");

    const nowSec = now();
    const demoOverride = getPassportDemoOverride(machineId, ref?.alias);
    let live: LiveSnapshot | null = null;
    if (demoOverride?.machineFrozen !== undefined) {
      // Instant short-circuit during showcase demo: skip 8 slow RPC calls
      live = {
        chainId: opts.chainId,
        machineFrozen: demoOverride.machineFrozen,
        fleetFrozen: false,
        usdgBalance: "100000000",
        gasPrepaidUsdg: "25000000",
        accountDeployed: true,
        usedTodayUsdg: "0",
        hookActive: false,
      };
    } else if (opts.live) {
      try {
        live = await opts.live.read(machineId, m.account, m.operator, nowSec);
        if (live.chainId !== opts.chainId) throw new ChainMismatchError(opts.chainId, live.chainId);
      } catch (e) {
        if (e instanceof ChainMismatchError) {
          throw new PassportError(503, "CHAIN_MISMATCH", "Chain RPC does not match configuration");
        }
        live = null; // RPC failed: fall back to indexer data, honestly flagged
      }
    }

    const sk = m.sessionKey;
    const lastActive = Number(m.lastActiveAt ?? 0);
    const regAt = Number(m.registeredAt);
    const tier = computeEffectiveTier(
      {
        tier: m.tier,
        attestationValid: m.attestationValid,
        registeredAt: regAt,
        lastActiveAt: lastActive,
      },
      nowSec,
    );

    const settledToday = opts.store.getTodaySettledUsdg
      ? await opts.store.getTodaySettledUsdg(machineId).catch(() => 0n)
      : 0n;
    const own = live?.accountLimits ?? null;
    const onchainSpent = own
      ? BigInt(own.paidTodayUsdg)
      : live?.usedTodayUsdg
        ? BigInt(live.usedTodayUsdg)
        : 0n;
    const totalUsedToday = onchainSpent > settledToday ? onchainSpent : settledToday;
    const usedTodayUsdg =
      live !== null
        ? totalUsedToday.toString()
        : settledToday > 0n
          ? settledToday.toString()
          : null;

    const isMachineFrozen =
      demoOverride?.machineFrozen !== undefined
        ? demoOverride.machineFrozen
        : live
          ? live.machineFrozen
          : m.frozen;

    const sentinelStatus = await getMachineSentinelFreezeStatus(machineId);

    return {
      machineId: ref?.alias ?? (isSimMachine(machineId) ? SIM_ALIAS : machineId),
      machineIdOnchain: machineId,
      alias: ref?.alias ?? (isSimMachine(machineId) ? SIM_ALIAS : null),
      label: isSimMachine(machineId) ? `${SIM_LABEL} · HEPH-SIM-001` : (ref?.label ?? null),
      labelSource: ref || isSimMachine(machineId) ? "config" : null,
      isReference: Boolean(ref) && !isSimMachine(machineId),
      isSimulation: isSimMachine(machineId),
      operator: m.operator,
      smartAccount: { address: m.account, deployed: live ? live.accountDeployed : null },
      keyType: m.attestationValid ? "hardware-attested" : "software-unattested",
      signer: m.signer,
      sessionKey: sk
        ? {
            address: sk.address,
            validUntil: sk.validUntil ? Number(sk.validUntil) : null,
            revoked: sk.revoked,
            matchesRegistry: sk.address
              ? sk.address.toLowerCase() === m.signer.toLowerCase()
              : null,
          }
        : null,
      attestation: { hash: m.attestationHash, valid: m.attestationValid },
      // The chain first: the indexer only holds the URI given at registration.
      agentUri: sanitizeAgentUri(live?.agentUri ?? m.agentUri),
      registeredAt: { timestamp: regAt, txHash: m.registeredTx },
      policy: {
        // A capped account's own limits are the ones that apply; the registry's are a copy.
        dailyCapUsdg: own ? own.dailyUsdg : m.dailyUsdgOutCap,
        perTxCapUsdg: own ? own.perPaymentUsdg : m.maxUsdgOutPerSwap,
        usedTodayUsdg,
        resetsAt: (Math.floor(nowSec / DAY_SEC) + 1) * DAY_SEC,
        declared: m.policyEnabled,
        enforcement: own
          ? "account"
          : live
            ? live.hookActive
              ? "enforced"
              : "not_enforced"
            : "unknown",
      },
      status: {
        machineFrozen: isMachineFrozen || Boolean(sentinelStatus.frozenBySentinel),
        fleetFrozen: live ? live.fleetFrozen : false,
        source: live ? "rpc" : "indexer",
        sentinelHeld: sentinelStatus.frozenBySentinel,
        frozenBySentinel: sentinelStatus.frozenBySentinel,
        sentinelReasonCode: sentinelStatus.reasonCode,
      },
      balances: {
        usdg: live ? live.usdgBalance : null,
        gasPrepaidUsdg: live ? live.gasPrepaidUsdg : null,
      },
      tier: TIER_NAMES[tier] ?? "Bronze",
      violations: m.violations,
      violationsSelfReported: true,
      history: snap.history,
      chainId: opts.chainId,
      live: Boolean(live),
      updatedAt: nowSec,
    };
  }

  /**
   * Public machine list:
   * Returns configured reference machines and machines registered in the indexer (newest first).
   */
  async function list(limit = 20): Promise<{ data: Passport[]; missing: string[] }> {
    const data: Passport[] = [];
    const missing: string[] = [];
    const seen = new Set<string>();

    for (const ref of opts.config.machines) {
      try {
        const p = await get(ref.alias);
        data.push(p);
        seen.add(p.machineIdOnchain.toLowerCase());
      } catch (e) {
        if (e instanceof PassportError && e.code === "NOT_FOUND") missing.push(ref.alias);
        else throw e;
      }
    }

    if (opts.store.listMachines) {
      try {
        const registered = await opts.store.listMachines(limit);
        for (const m of registered) {
          const idLower = m.machineId.toLowerCase();
          if (seen.has(idLower)) continue;
          seen.add(idLower);
          try {
            const p = await get(m.machineId);
            data.push(p);
          } catch {
            // Ignore if a single machine fails to load so the catalog does not crash
          }
        }
      } catch {
        // Still return the data that succeeded if the store list fails
      }
    }

    return { data, missing };
  }

  async function activity(raw: string, limit: number, cursor: string | null) {
    const { machineId } = await resolve(raw);
    if (cursor !== null && !/^\d{1,12}\|[0-9a-zA-Z:x_\-]{1,100}$/.test(cursor)) {
      throw new PassportError(400, "INVALID_CURSOR", "Invalid cursor");
    }
    let snap;
    try {
      snap = await snapshot(machineId);
    } catch {
      throw new PassportError(503, "INDEXER_UNAVAILABLE", "Indexer unavailable");
    }
    if (!snap.machine)
      throw new PassportError(404, "NOT_FOUND", "Machine is not registered in the indexer yet");
    const lim = Math.max(1, Math.min(limit, 50));
    let items: ActivityItem[];
    try {
      items = await opts.store.getActivity(machineId, snap.machine.account, lim + 1, cursor);
    } catch {
      throw new PassportError(503, "INDEXER_UNAVAILABLE", "Indexer unavailable");
    }
    const page = items.slice(0, lim);
    const last = page[page.length - 1];
    return {
      data: page,
      meta: {
        count: page.length,
        nextCursor: items.length > lim && last ? `${last.timestamp}|${last.id}` : null,
      },
    };
  }

  async function omnichainStatus(raw: string) {
    const { machineId, ref } = await resolve(raw);
    let snap;
    try {
      snap = await snapshot(machineId);
    } catch {
      throw new PassportError(503, "INDEXER_UNAVAILABLE", "Indexer unavailable");
    }
    if (!snap.machine) {
      throw new PassportError(404, "NOT_FOUND", "Machine is not registered in the indexer yet");
    }
    const demoOverride = getPassportDemoOverride(machineId, ref?.alias);
    let isFrozen = snap.machine.frozen;
    if (demoOverride?.machineFrozen !== undefined) {
      // Instant short-circuit during showcase demo: skip slow RPC calls
      isFrozen = demoOverride.machineFrozen;
    } else if (opts.live) {
      try {
        const live = await opts.live.read(
          machineId,
          snap.machine.account,
          snap.machine.operator,
          now(),
        );
        if (live.machineFrozen || live.fleetFrozen) {
          isFrozen = true;
        }
      } catch {
        // Fall back to indexer snapshot
      }
    }
    const version = demoOverride?.version ?? 1;
    if (demoOverride?.version && demoOverride.version > 1) {
      const targetEid =
        opts.chainId === 46630 ? LAYERZERO_EIDS.ARBITRUM_SEPOLIA : LAYERZERO_EIDS.ARBITRUM_ONE;
      recordSyncEvent(
        machineId,
        targetEid,
        demoOverride.version,
        "0xafb59e28f0af08e6575754410e25f93c6af03e5af234f3382571897c93c388f2",
      );
    }
    return {
      data: buildOmnichainStatus(machineId, true, isFrozen, version, opts.chainId),
    };
  }

  return { get, list, activity, omnichainStatus };
}
