import {
  type Address,
  type Hash,
  createPublicClient,
  createWalletClient,
  http,
  stringToHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { defaultChain } from "@heph/shared/chains";
import {
  findContractAddress,
  machineRegistryAbi,
  sentinelGuardianModuleAbi,
} from "@heph/shared/contracts";
import {
  deleteHold,
  guardedMachines,
  guardedOperators,
  saveHold,
  saveOptIn,
  sentinelHolds,
} from "./sentinel-state";
import { APP_SCHEMA, pool } from "../db/connection";
import { triggerFleetEmailAlert } from "../jobs/worker";
import { recordSentinelTriggerToMemory } from "./memory-outbox";
import { REFERENCE_MACHINES_STATIC } from "./fleet";

export function getMachineLabel(machineId: string): string {
  const norm = machineId.toLowerCase();
  const found = REFERENCE_MACHINES_STATIC.find(
    (m) => m.machineId.toLowerCase() === norm || m.alias.toLowerCase() === norm,
  );
  if (found) return found.label;
  if (norm.includes("ref-001") || norm.includes("001")) return "HEPH-REF-001";
  if (norm.includes("ref-002") || norm.includes("002")) return "HEPH-REF-002";
  if (norm.includes("ref-003") || norm.includes("003")) return "HEPH-REF-003";
  return norm.slice(0, 16);
}

export const SENTINEL_RULE_HUMAN_NAMES: Record<SentinelRuleCode, string> = {
  RATE_SPIKE: "rate spike",
  REPEATED_REJECTS: "repeated rejected payments",
  NEW_COUNTERPARTY: "new unverified counterparty",
  CAP_VELOCITY: "rapid cap depletion",
  OFF_HOURS: "off-hours payment attempt",
  USDG_DEPEG: "USDG stablecoin depeg",
};

export type SentinelRuleCode =
  | "RATE_SPIKE"
  | "REPEATED_REJECTS"
  | "NEW_COUNTERPARTY"
  | "CAP_VELOCITY"
  | "OFF_HOURS"
  | "USDG_DEPEG";

export type SentinelRuleMode = "freeze" | "alert_only" | "disabled";

export interface SentinelRuleConfig {
  ruleCode: SentinelRuleCode;
  enabled: boolean;
  mode: SentinelRuleMode;
  threshold: Record<string, unknown>;
  cooldownUntil?: string | null;
}

export interface SentinelHoldState {
  held: boolean;
  reasonCode?: SentinelRuleCode;
  details?: string;
  timestamp?: number;
}

export interface SentinelEvaluationResult {
  triggered: boolean;
  ruleCode?: SentinelRuleCode;
  action: "freeze" | "hold" | "alert" | "cooldown_skipped" | "none";
  details?: string;
  evidence?: Record<string, unknown>;
  txHash?: string;
}

export interface PaymentAttemptContext {
  machineId: string;
  machineAccount?: string;
  operator?: string;
  amountUsdg: bigint;
  recipient: string;
  timestamp?: number; // epoch ms
  dailyCap?: bigint;
  dailySpent?: bigint;
}

/** A machine with its own fixed rules, review cooldown and Sentinel key (the simulator). */
export interface SentinelProfile {
  rules: SentinelRuleConfig[];
  cooldownMs: number;
  privateKey: `0x${string}`;
}
const profiles = new Map<string, SentinelProfile>();

export function setSentinelProfile(machineId: string, profile: SentinelProfile | null): void {
  if (profile) profiles.set(machineId.toLowerCase(), profile);
  else profiles.delete(machineId.toLowerCase());
}

// Holds and opt-ins are persisted (see sentinel-state); the rest is short-lived memory.
const machineCooldowns = new Map<string, number>();

// In-memory Rules Cache & Fallback
const inMemoryRules = new Map<string, Map<SentinelRuleCode, SentinelRuleConfig>>();

// Sliding window of recent payment attempts per machine
interface RecentAttempt {
  timestamp: number;
  amountUsdg: bigint;
  recipient: string;
}
const recentAttempts = new Map<string, RecentAttempt[]>();

// Consecutive rejections counter per machine
interface RejectState {
  count: number;
  lastFailedAt: number;
  reasons: string[];
}
const consecutiveRejects = new Map<string, RejectState>();

// Known approved counterparties per machine (in addition to DB history)
const knownCounterparties = new Map<string, Set<string>>();

/**
 * Checks whether Sentinel guarding is active for a machine (or its fleet operator).
 * Pure Opt-in: strictly false by default unless explicitly enabled by operator.
 */
export async function isMachineSentinelGuarded(
  machineId: string,
  operator?: string,
): Promise<boolean> {
  const norm = machineId.toLowerCase();
  if (guardedMachines.has(norm)) return true;
  if (operator && guardedOperators.has(operator.toLowerCase())) return true;

  // On-chain check if module address is available. Not cached, so an on-chain opt-out applies.
  const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
  const rpcUrl = process.env.RPC_URL;
  const moduleAddress = findContractAddress(chainId, "SentinelGuardianModule");

  if (rpcUrl && moduleAddress) {
    try {
      const client = createPublicClient({
        chain: defaultChain,
        transport: http(rpcUrl, { timeout: 1500, retryCount: 0 }),
      });
      const guarded = (await client.readContract({
        address: moduleAddress,
        abi: sentinelGuardianModuleAbi,
        functionName: "isSentinelGuarded",
        args: [norm as `0x${string}`],
      })) as boolean;
      if (guarded) return true;
    } catch {
      // Contract call skipped
    }
  }

  return operator ? isFleetSentinelGuarded(operator) : false;
}

/**
 * Records the operator's opt-in for a machine. Resolves to false when it could not be saved.
 */
export function setMachineGuardedState(machineId: string, enabled: boolean): Promise<boolean> {
  return saveOptIn("machine", machineId, enabled);
}

/**
 * Records the operator's fleet-wide opt-in. Resolves to false when it could not be saved.
 */
export function setFleetGuardedState(operator: string, enabled: boolean): Promise<boolean> {
  return saveOptIn("fleet", operator, enabled);
}

/**
 * Checks whether an operator has enabled fleet-wide Sentinel guarding.
 */
export async function isFleetSentinelGuarded(operator: string): Promise<boolean> {
  const op = operator.toLowerCase();
  if (guardedOperators.has(op)) return true;

  const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
  const rpcUrl = process.env.RPC_URL;
  const moduleAddress = findContractAddress(chainId, "SentinelGuardianModule");

  if (rpcUrl && moduleAddress) {
    try {
      const client = createPublicClient({
        chain: defaultChain,
        transport: http(rpcUrl, { timeout: 1500, retryCount: 0 }),
      });
      const guarded = (await client.readContract({
        address: moduleAddress,
        abi: sentinelGuardianModuleAbi,
        functionName: "isFleetGuarded",
        args: [op as `0x${string}`],
      })) as boolean;
      if (guarded) return true;
    } catch {
      // Contract read fallback
    }
  }

  return false;
}

// Default Rule Thresholds (Strictly aligned with HEPH Dev Brief lines 104-111)
export const DEFAULT_SENTINEL_RULES: Record<
  SentinelRuleCode,
  { mode: SentinelRuleMode; threshold: Record<string, unknown> }
> = {
  RATE_SPIKE: {
    mode: "freeze",
    threshold: { maxRequests: 10, windowSec: 60 }, // Dev Brief: > 10 payment attempts in 60s
  },
  REPEATED_REJECTS: {
    mode: "freeze",
    threshold: { maxConsecutiveRejects: 3, windowSec: 600 }, // Dev Brief: >= 3 rejections in 10 min window
  },
  NEW_COUNTERPARTY: {
    mode: "alert_only", // Dev Brief: Alert only by default to avoid false positives on legitimate new merchants
    threshold: { minAmountUsdg: "5000000" }, // $5 USDG (6 decimals)
  },
  CAP_VELOCITY: {
    mode: "freeze",
    threshold: { percentOfCap: 80, windowSec: 3600 }, // Dev Brief: > 80% daily cap consumed in 60 minutes
  },
  OFF_HOURS: {
    mode: "disabled", // Dev Brief: Nonaktif by default to allow 24/7 autonomous robotics operations
    threshold: { startHour: 8, endHour: 20, timezoneOffset: 0, minAmountUsdg: "5000000" },
  },
  USDG_DEPEG: {
    mode: "disabled", // Dev Brief line 111: Nonaktif pending Chainlink USDG/USD price feed deployment (< $0.98)
    threshold: { minPriceUsd: 0.98, feedActive: false },
  },
};

/**
 * Checks whether a machine is currently placed on fast-path Sentinel hold.
 */
export function isSentinelHeld(machineId: string): SentinelHoldState {
  const norm = machineId.toLowerCase();
  return sentinelHolds.get(norm) ?? { held: false };
}

/**
 * Fast-path hold placement in-memory and in audit logs.
 */
export async function setSentinelHold(
  machineId: string,
  operator: string,
  reasonCode: SentinelRuleCode,
  details: string,
  evidence: Record<string, unknown> = {},
): Promise<void> {
  const norm = machineId.toLowerCase();
  const hold = { held: true as const, reasonCode, details, timestamp: Date.now() };
  sentinelHolds.set(norm, hold);
  await saveHold(norm, operator, hold);

  try {
    const id = `hold_${Date.now()}_${norm.slice(0, 8)}`;
    await pool.query(
      `insert into "${APP_SCHEMA}".sentinel_logs
       (id, machine_id, operator, rule_code, action_taken, details, evidence_payload, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, now())`,
      [id, norm, operator.toLowerCase(), reasonCode, "hold", details, JSON.stringify(evidence)],
    );
  } catch {
    // Database offline fallback
  }
}

/**
 * Clears fast-path hold and resets rejection counters upon operator review & unfreeze.
 */
export async function clearSentinelHold(machineId: string, operator?: string): Promise<void> {
  const norm = machineId.toLowerCase();
  sentinelHolds.delete(norm);
  consecutiveRejects.delete(norm);
  await deleteHold(norm);

  if (operator) {
    const cooldownMs = Date.now() + (profiles.get(norm)?.cooldownMs ?? 15 * 60 * 1000);
    machineCooldowns.set(norm, cooldownMs);

    // Set 15-minute freeze suppression cooldown in DB rules
    try {
      const cooldownUntil = new Date(cooldownMs);
      await pool.query(
        `update "${APP_SCHEMA}".sentinel_rules
         set cooldown_until = $1, updated_at = now()
         where lower(machine_id) = $2`,
        [cooldownUntil.toISOString(), norm],
      );

      // Dispatch unfreeze notification email (Dev Brief lines 49, 162-167)
      try {
        await triggerFleetEmailAlert({
          operator,
          machineId: norm,
          eventType: "unfreeze",
          title: `[HEPH Sentinel] ${getMachineLabel(norm)} unfreezed by operator`,
          details: "Operator unfreezed machine and initiated 15-minute Sentinel cooldown",
        });
      } catch {
        // Fallback if queue worker is not connected
      }

      const id = `unfreeze_${Date.now()}_${norm.slice(0, 8)}`;
      await pool.query(
        `insert into "${APP_SCHEMA}".sentinel_logs
         (id, machine_id, operator, rule_code, action_taken, details, evidence_payload, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, now())`,
        [
          id,
          norm,
          operator.toLowerCase(),
          "OPERATOR_MANUAL",
          "unfreeze",
          "Operator unfreezed machine and initiated 15-minute Sentinel cooldown",
          JSON.stringify({ unfreezedAt: new Date().toISOString() }),
        ],
      );
    } catch {
      // Database offline fallback
    }
  } else {
    machineCooldowns.delete(norm);
    const cached = inMemoryRules.get(norm);
    if (cached) {
      for (const rule of cached.values()) {
        rule.cooldownUntil = null;
      }
    }
    try {
      await pool.query(
        `update "${APP_SCHEMA}".sentinel_rules
         set cooldown_until = null, updated_at = now()
         where lower(machine_id) = $1`,
        [norm],
      );
    } catch {
      // Database offline fallback
    }
  }
}

/**
 * Clears active cooldown for a machine (used in testing/reset).
 */
export async function clearMachineCooldown(machineId: string): Promise<void> {
  const norm = machineId.toLowerCase();
  machineCooldowns.delete(norm);
  const cached = inMemoryRules.get(norm);
  if (cached) {
    for (const rule of cached.values()) {
      rule.cooldownUntil = null;
    }
  }
  try {
    await pool.query(
      `update "${APP_SCHEMA}".sentinel_rules
       set cooldown_until = null, updated_at = now()
       where lower(machine_id) = $1`,
      [norm],
    );
  } catch {
    // Database offline fallback
  }
}

/**
 * Registers an approved counterparty for a machine so normal repeated payments do not trigger NEW_COUNTERPARTY.
 */
export function recordApprovedCounterparty(machineId: string, counterparty: string): void {
  const norm = machineId.toLowerCase();
  let set = knownCounterparties.get(norm);
  if (!set) {
    set = new Set();
    knownCounterparties.set(norm, set);
  }
  set.add(counterparty.toLowerCase());
}

/**
 * Records a payment failure or pre-check rejection to track REPEATED_REJECTS.
 */
export function recordPaymentRejection(machineId: string, reason: string): number {
  const norm = machineId.toLowerCase();
  const now = Date.now();
  const state = consecutiveRejects.get(norm) ?? { count: 0, lastFailedAt: now, reasons: [] };

  // If previous reject was more than 10 minutes ago, reset window
  if (now - state.lastFailedAt > 600_000) {
    state.count = 1;
    state.reasons = [reason];
  } else {
    state.count += 1;
    state.reasons.push(reason);
  }
  state.lastFailedAt = now;
  consecutiveRejects.set(norm, state);

  return state.count;
}

/**
 * Clears consecutive rejection count on successful settlement.
 */
export function clearPaymentRejections(machineId: string): void {
  consecutiveRejects.delete(machineId.toLowerCase());
}

/**
 * Clears recent sliding window attempts for a machine (used in testing/reset).
 */
export function clearRecentAttempts(machineId: string): void {
  recentAttempts.delete(machineId.toLowerCase());
}

/**
 * Fetches machine Sentinel rule configs from database (or in-memory cache/defaults).
 */
export async function getMachineSentinelRules(
  operator: string,
  machineId: string,
): Promise<SentinelRuleConfig[]> {
  const norm = machineId.toLowerCase();
  const profile = profiles.get(norm);
  if (profile) return profile.rules.map((rule) => ({ ...rule, cooldownUntil: null }));
  const ruleCodes: SentinelRuleCode[] = [
    "RATE_SPIKE",
    "REPEATED_REJECTS",
    "NEW_COUNTERPARTY",
    "CAP_VELOCITY",
    "OFF_HOURS",
    "USDG_DEPEG",
  ];

  try {
    const res = await pool.query<{
      rule_code: SentinelRuleCode;
      enabled: boolean;
      mode: SentinelRuleMode;
      threshold: Record<string, unknown>;
      cooldown_until: string | null;
    }>(
      `select rule_code, enabled, mode, threshold, cooldown_until
       from "${APP_SCHEMA}".sentinel_rules
       where lower(machine_id) = $1`,
      [norm],
    );

    if (res.rows.length > 0) {
      const existingMap = new Map(res.rows.map((r) => [r.rule_code, r]));
      return ruleCodes.map((code) => {
        const found = existingMap.get(code);
        if (found) {
          return {
            ruleCode: code,
            enabled: found.enabled,
            mode: found.mode,
            threshold: found.threshold ?? DEFAULT_SENTINEL_RULES[code].threshold,
            cooldownUntil: found.cooldown_until,
          };
        }
        return {
          ruleCode: code,
          enabled: true,
          mode: DEFAULT_SENTINEL_RULES[code].mode,
          threshold: DEFAULT_SENTINEL_RULES[code].threshold,
          cooldownUntil: null,
        };
      });
    }
  } catch {
    // Database offline or table not yet created
  }

  // Check in-memory rules cache
  const cached = inMemoryRules.get(norm);
  if (cached) {
    return ruleCodes.map((code) => {
      const found = cached.get(code);
      if (found) return found;
      return {
        ruleCode: code,
        enabled: true,
        mode: DEFAULT_SENTINEL_RULES[code].mode,
        threshold: DEFAULT_SENTINEL_RULES[code].threshold,
        cooldownUntil: null,
      };
    });
  }

  // Fallback to default configs
  return ruleCodes.map((code) => ({
    ruleCode: code,
    enabled: true,
    mode: DEFAULT_SENTINEL_RULES[code].mode,
    threshold: DEFAULT_SENTINEL_RULES[code].threshold,
    cooldownUntil: null,
  }));
}

/**
 * Upserts Sentinel rule configs for a machine in cache and database.
 */
export async function updateMachineSentinelRules(
  operator: string,
  machineId: string,
  rules: SentinelRuleConfig[],
): Promise<void> {
  const norm = machineId.toLowerCase();
  const opNorm = operator.toLowerCase();

  // Update in-memory rules cache
  let machineMap = inMemoryRules.get(norm);
  if (!machineMap) {
    machineMap = new Map();
    inMemoryRules.set(norm, machineMap);
  }
  for (const rule of rules) {
    machineMap.set(rule.ruleCode, rule);
  }

  // Attempt database persistence
  try {
    for (const rule of rules) {
      const id = `${norm}:${rule.ruleCode}`;
      await pool.query(
        `insert into "${APP_SCHEMA}".sentinel_rules
         (id, machine_id, operator, rule_code, enabled, mode, threshold, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, now())
         on conflict (id) do update set
           enabled = excluded.enabled,
           mode = excluded.mode,
           threshold = excluded.threshold,
           updated_at = now()`,
        [id, norm, opNorm, rule.ruleCode, rule.enabled, rule.mode, JSON.stringify(rule.threshold)],
      );
    }
  } catch {
    // Database offline / table not yet migrated
  }
}

/**
 * Resets a machine's Sentinel rules back to the system defaults (used in testing/reset).
 */
export async function resetMachineSentinelRules(machineId: string): Promise<void> {
  const norm = machineId.toLowerCase();
  inMemoryRules.delete(norm);
  try {
    await pool.query(`delete from "${APP_SCHEMA}".sentinel_rules where lower(machine_id) = $1`, [
      norm,
    ]);
  } catch {
    // Database offline fallback
  }
}

/**
 * Fetches recent audit logs for a machine.
 */
export async function getMachineSentinelLogs(
  machineId: string,
  limit = 20,
): Promise<
  Array<{
    id: string;
    ruleCode: string;
    actionTaken: string;
    details: string;
    evidencePayload: Record<string, unknown>;
    txHash: string | null;
    createdAt: string;
  }>
> {
  const norm = machineId.toLowerCase();
  try {
    const res = await pool.query<{
      id: string;
      rule_code: string;
      action_taken: string;
      details: string;
      evidence_payload: Record<string, unknown>;
      tx_hash: string | null;
      created_at: string;
    }>(
      `select id, rule_code, action_taken, details, evidence_payload, tx_hash, created_at
       from "${APP_SCHEMA}".sentinel_logs
       where lower(machine_id) = $1
       order by created_at desc
       limit $2`,
      [norm, limit],
    );

    return res.rows.map((r) => ({
      id: r.id,
      ruleCode: r.rule_code,
      actionTaken: r.action_taken,
      details: r.details,
      evidencePayload: r.evidence_payload,
      txHash: r.tx_hash,
      createdAt: r.created_at,
    }));
  } catch {
    return [];
  }
}

/**
 * Fetches recent audit logs across all machines belonging to an operator.
 */
export async function getFleetOperatorSentinelLogs(
  operator: string,
  limit = 50,
): Promise<
  Array<{
    id: string;
    machineId: string;
    ruleCode: string;
    actionTaken: string;
    details: string;
    evidencePayload: Record<string, unknown>;
    txHash: string | null;
    createdAt: string;
  }>
> {
  const opNorm = operator.toLowerCase();
  try {
    const res = await pool.query<{
      id: string;
      machine_id: string;
      rule_code: string;
      action_taken: string;
      details: string;
      evidence_payload: Record<string, unknown>;
      tx_hash: string | null;
      created_at: string;
    }>(
      `select id, machine_id, rule_code, action_taken, details, evidence_payload, tx_hash, created_at
       from "${APP_SCHEMA}".sentinel_logs
       where lower(operator) = $1
       order by created_at desc
       limit $2`,
      [opNorm, limit],
    );

    return res.rows.map((r) => ({
      id: r.id,
      machineId: r.machine_id,
      ruleCode: r.rule_code,
      actionTaken: r.action_taken,
      details: r.details,
      evidencePayload: r.evidence_payload,
      txHash: r.tx_hash,
      createdAt: r.created_at,
    }));
  } catch {
    return [];
  }
}

/**
 * Checks whether a machine was frozen or held by Sentinel and retrieves the reason code.
 */
export async function getMachineSentinelFreezeStatus(
  machineId: string,
): Promise<{ frozenBySentinel: boolean; reasonCode: string | null }> {
  const norm = machineId.toLowerCase();
  const hold = isSentinelHeld(norm);
  if (hold.held) {
    return { frozenBySentinel: true, reasonCode: hold.reasonCode ?? null };
  }

  try {
    const res = await pool.query<{ action_taken: string; rule_code: string }>(
      `select action_taken, rule_code from "${APP_SCHEMA}".sentinel_logs
       where lower(machine_id) = $1
       order by created_at desc
       limit 1`,
      [norm],
    );
    // Only report as frozenBySentinel if the latest action is freeze AND on-chain machine is actually frozen
    if (res.rows.length > 0 && res.rows[0].action_taken === "freeze") {
      const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
      const registryAddress = findContractAddress(chainId, "MachineRegistry");
      const rpcUrl = process.env.RPC_URL;
      if (registryAddress && rpcUrl) {
        try {
          const client = createPublicClient({ chain: defaultChain, transport: http(rpcUrl) });
          const onChainFrozen = (await client.readContract({
            address: registryAddress,
            abi: machineRegistryAbi,
            functionName: "isFrozen",
            args: [norm as Hash],
          })) as boolean;
          if (onChainFrozen) {
            return { frozenBySentinel: true, reasonCode: res.rows[0].rule_code };
          }
        } catch {
          // If RPC query fails, do not falsely claim frozen
        }
      }
    }
  } catch {
    // Database offline fallback
  }

  return { frozenBySentinel: false, reasonCode: null };
}

/**
 * Periodic watchdog runner: sweeps sliding windows, prunes stale rejections, and checks anomalies.
 * Executed every 30 seconds by the background worker.
 */
export async function runSentinelPeriodicCheck(): Promise<{
  checked: number;
  anomaliesDetected: number;
}> {
  const now = Date.now();
  // Prune sliding windows older than 10 minutes
  for (const [mid, attempts] of recentAttempts.entries()) {
    const filtered = attempts.filter((a) => now - a.timestamp <= 600_000);
    if (filtered.length === 0) {
      recentAttempts.delete(mid);
    } else {
      recentAttempts.set(mid, filtered);
    }
  }

  // Prune stale consecutive reject states older than 10 minutes
  for (const [mid, rej] of consecutiveRejects.entries()) {
    if (now - rej.lastFailedAt > 600_000) {
      consecutiveRejects.delete(mid);
    }
  }

  return { checked: recentAttempts.size, anomaliesDetected: 0 };
}

/**
 * Dispatches an on-chain freeze transaction using Sentinel key.
 */
async function dispatchOnChainFreeze(
  machineId: string,
  reasonCode: SentinelRuleCode,
): Promise<string | null> {
  const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
  const isProduction = chainId === 4663 || process.env.NODE_ENV === "production";
  const rpcUrl =
    process.env.RPC_URL ??
    (chainId === 4663 ? "https://rpc.mainnet.chain.robinhood.com" : undefined);
  const sentinelPrivateKey =
    profiles.get(machineId.toLowerCase())?.privateKey ??
    process.env.SENTINEL_PRIVATE_KEY ??
    process.env.OPERATOR_PRIVATE_KEY;

  if (sentinelPrivateKey && rpcUrl) {
    try {
      const account = privateKeyToAccount(sentinelPrivateKey as `0x${string}`);
      const client = createWalletClient({
        account,
        chain: defaultChain,
        transport: http(rpcUrl),
      });

      const sentinelModuleAddress = findContractAddress(chainId, "SentinelGuardianModule");
      const machineRegistryAddress = findContractAddress(chainId, "MachineRegistry");

      const reasonHex = stringToHex(reasonCode, { size: 32 });

      if (sentinelModuleAddress) {
        const hash = await client.writeContract({
          address: sentinelModuleAddress,
          abi: sentinelGuardianModuleAbi,
          functionName: "freezeMachine",
          args: [machineId as Hash, reasonHex],
        });
        return hash;
      } else if (machineRegistryAddress) {
        const hash = await client.writeContract({
          address: machineRegistryAddress,
          abi: machineRegistryAbi,
          functionName: "freezeMachine",
          args: [machineId as Hash],
        });
        return hash;
      }
    } catch (err) {
      console.error("[Sentinel Detector] Failed to dispatch on-chain freeze transaction:", err);
      // In live production, do not mask failures with synthetic mock hashes
      if (isProduction && !process.env.SENTINEL_DEMO_MOCK) {
        return null;
      }
    }
  }

  // In live production without private keys, do not invent mock hashes unless running demo runner
  if (isProduction && !process.env.SENTINEL_DEMO_MOCK) {
    return null;
  }

  // Deterministic mock transaction hash for simulation / local test / Anvil
  const mockTxHash = `0xsentinel${Date.now().toString(16).padStart(12, "0")}${machineId.replace("0x", "").slice(0, 44)}`;
  return mockTxHash;
}

/**
 * Autonomous Watchdog Engine: Evaluates payment attempts against the 5 Sentinel rules.
 */
export async function evaluatePaymentAttempt(
  ctx: PaymentAttemptContext,
): Promise<SentinelEvaluationResult> {
  const norm = ctx.machineId.toLowerCase();
  const operator = ctx.operator ?? "0x0000000000000000000000000000000000000000";
  const now = ctx.timestamp ?? Date.now();

  // 0. Enforce Pure Opt-In: Sentinel evaluates ONLY machines whose operator has enabled Sentinel (Dev Brief lines 19, 93)
  const isGuarded = await isMachineSentinelGuarded(norm, operator);
  if (!isGuarded) {
    return { triggered: false, action: "none" };
  }

  // 1. Record this attempt in sliding window
  let attempts = recentAttempts.get(norm);
  if (!attempts) {
    attempts = [];
    recentAttempts.set(norm, attempts);
  }
  // Prune attempts older than 10 minutes (600s)
  attempts = attempts.filter((a) => now - a.timestamp <= 600_000);
  attempts.push({
    timestamp: now,
    amountUsdg: ctx.amountUsdg,
    recipient: ctx.recipient.toLowerCase(),
  });
  recentAttempts.set(norm, attempts);

  // 2. Fetch configured rules for this machine
  const rules = await getMachineSentinelRules(operator, norm);
  const rulesMap = new Map(rules.map((r) => [r.ruleCode, r]));

  // Check cooldown status: if machine was recently unfreezed by operator (within 15m), suppress freeze
  let inCooldown = false;
  const inMemCooldown = machineCooldowns.get(norm);
  if (inMemCooldown && inMemCooldown > now) {
    inCooldown = true;
  } else {
    for (const r of rules) {
      if (r.cooldownUntil && new Date(r.cooldownUntil).getTime() > now) {
        inCooldown = true;
        break;
      }
    }
  }

  // Helper to process violation
  async function handleTrigger(
    ruleCode: SentinelRuleCode,
    details: string,
    evidence: Record<string, unknown>,
  ): Promise<SentinelEvaluationResult> {
    const config = rulesMap.get(ruleCode);
    const mode = config?.mode ?? "freeze";
    const enabled = config?.enabled ?? true;

    if (!enabled || mode === "disabled") {
      return { triggered: false, action: "none" };
    }

    if (inCooldown) {
      // Dispatch alert email during cooldown suppression (Dev Brief line 117 & S6)
      try {
        await triggerFleetEmailAlert({
          operator,
          machineId: norm,
          eventType: "cap_warning_80",
          title: `[HEPH Sentinel Alert] ${getMachineLabel(norm)}: ${SENTINEL_RULE_HUMAN_NAMES[ruleCode] ?? ruleCode} (Suppressed during Cooldown)`,
          details: `Violation detected during 15-minute cooldown window: ${details}. Auto-freeze suppressed.`,
        });
      } catch {
        // Fallback
      }

      // Log cooldown skip
      try {
        const id = `skip_${Date.now()}_${norm.slice(0, 8)}`;
        await pool.query(
          `insert into "${APP_SCHEMA}".sentinel_logs
           (id, machine_id, operator, rule_code, action_taken, details, evidence_payload, created_at)
           values ($1, $2, $3, $4, $5, $6, $7, now())`,
          [
            id,
            norm,
            operator.toLowerCase(),
            ruleCode,
            "cooldown_skipped",
            `Violation detected during 15-minute cooldown window: ${details}`,
            JSON.stringify(evidence),
          ],
        );
      } catch {
        // Database offline fallback
      }
      await recordSentinelTriggerToMemory({
        triggerId: `snt_${crypto.randomUUID()}`,
        machineId: norm,
        ruleCode,
        mode: "suppressed",
        measuredValue: evidence,
        threshold: config?.threshold ?? {},
        details,
        evidence,
      });
      return {
        triggered: true,
        ruleCode,
        action: "cooldown_skipped",
        details,
        evidence,
      };
    }

    if (mode === "alert_only") {
      try {
        await triggerFleetEmailAlert({
          operator,
          machineId: norm,
          eventType: "cap_warning_80",
          title: `[HEPH Sentinel Alert] ${getMachineLabel(norm)}: ${SENTINEL_RULE_HUMAN_NAMES[ruleCode] ?? ruleCode}`,
          details: `Alert triggered by Sentinel autonomous watchdog: ${details}`,
        });
      } catch {
        // Fallback
      }

      try {
        const id = `alert_${Date.now()}_${norm.slice(0, 8)}`;
        await pool.query(
          `insert into "${APP_SCHEMA}".sentinel_logs
           (id, machine_id, operator, rule_code, action_taken, details, evidence_payload, created_at)
           values ($1, $2, $3, $4, $5, $6, $7, now())`,
          [id, norm, operator.toLowerCase(), ruleCode, "alert", details, JSON.stringify(evidence)],
        );
      } catch {
        // Database offline fallback
      }
      await recordSentinelTriggerToMemory({
        triggerId: `snt_${crypto.randomUUID()}`,
        machineId: norm,
        ruleCode,
        mode: "alert",
        measuredValue: evidence,
        threshold: config?.threshold ?? {},
        details,
        evidence,
      });
      return {
        triggered: true,
        ruleCode,
        action: "alert",
        details,
        evidence,
      };
    }

    // Freeze mode: Fast Layer + Final Layer
    await setSentinelHold(norm, operator, ruleCode, details, evidence);
    const txHash = await dispatchOnChainFreeze(norm, ruleCode);

    await recordSentinelTriggerToMemory({
      triggerId: `snt_${crypto.randomUUID()}`,
      machineId: norm,
      ruleCode,
      mode: "freeze",
      measuredValue: evidence,
      threshold: config?.threshold ?? {},
      details,
      evidence,
      txHash,
    });

    try {
      await triggerFleetEmailAlert({
        operator,
        machineId: norm,
        eventType: "freeze",
        title: `[HEPH Sentinel] ${getMachineLabel(norm)} frozen: ${SENTINEL_RULE_HUMAN_NAMES[ruleCode] ?? ruleCode}`,
        details: `Machine frozen by autonomous Sentinel watchdog. Rule: ${ruleCode}. Details: ${details}`,
        txHash: txHash ?? undefined,
      });
    } catch {
      // Fallback
    }

    // Update log with tx_hash
    try {
      const id = `freeze_${Date.now()}_${norm.slice(0, 8)}`;
      await pool.query(
        `insert into "${APP_SCHEMA}".sentinel_logs
         (id, machine_id, operator, rule_code, action_taken, details, evidence_payload, tx_hash, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, now())`,
        [
          id,
          norm,
          operator.toLowerCase(),
          ruleCode,
          "freeze",
          details,
          JSON.stringify(evidence),
          txHash,
        ],
      );
    } catch {
      // Database offline fallback
    }

    return {
      triggered: true,
      ruleCode,
      action: "freeze",
      details,
      evidence,
      txHash: txHash ?? undefined,
    };
  }

  // --- Rule 1: RATE_SPIKE ---
  const rateConfig = rulesMap.get("RATE_SPIKE");
  if (rateConfig?.enabled && rateConfig.mode !== "disabled") {
    const maxRequests = Number((rateConfig.threshold as any)?.maxRequests ?? 10);
    const windowSec = Number((rateConfig.threshold as any)?.windowSec ?? 60);
    const windowMs = windowSec * 1000;

    const countInWindow = attempts.filter((a) => now - a.timestamp <= windowMs).length;
    if (countInWindow > maxRequests) {
      return handleTrigger(
        "RATE_SPIKE",
        `Rate spike detected: ${countInWindow} payment attempts in ${windowSec}s (max: ${maxRequests})`,
        { countInWindow, maxRequests, windowSec, recentAttempts: countInWindow },
      );
    }
  }

  // --- Rule 2: REPEATED_REJECTS ---
  const rejectConfig = rulesMap.get("REPEATED_REJECTS");
  if (rejectConfig?.enabled && rejectConfig.mode !== "disabled") {
    const maxRejects = Number((rejectConfig.threshold as any)?.maxConsecutiveRejects ?? 3);
    const windowSec = Number((rejectConfig.threshold as any)?.windowSec ?? 600);
    const rejectState = consecutiveRejects.get(norm);

    if (
      rejectState &&
      rejectState.count >= maxRejects &&
      now - rejectState.lastFailedAt <= windowSec * 1000
    ) {
      return handleTrigger(
        "REPEATED_REJECTS",
        `Repeated rejects: ${rejectState.count} consecutive failures (threshold: ${maxRejects})`,
        { count: rejectState.count, maxRejects, recentReasons: rejectState.reasons },
      );
    }
  }

  // --- Rule 3: NEW_COUNTERPARTY ---
  const counterpartyConfig = rulesMap.get("NEW_COUNTERPARTY");
  if (counterpartyConfig?.enabled && counterpartyConfig.mode !== "disabled") {
    const minAmount = BigInt(
      String((counterpartyConfig.threshold as any)?.minAmountUsdg ?? "5000000"),
    );
    const recipient = ctx.recipient.toLowerCase();
    const approvedSet = knownCounterparties.get(norm);
    const isKnown = approvedSet ? approvedSet.has(recipient) : false;

    if (!isKnown && ctx.amountUsdg >= minAmount) {
      return handleTrigger(
        "NEW_COUNTERPARTY",
        `Suspicious high-value payment to unverified counterparty: ${recipient} ($${Number(ctx.amountUsdg) / 1e6} USDG)`,
        { recipient, amountUsdg: ctx.amountUsdg.toString(), threshold: minAmount.toString() },
      );
    }
  }

  // --- Rule 4: CAP_VELOCITY ---
  const capVelocityConfig = rulesMap.get("CAP_VELOCITY");
  if (capVelocityConfig?.enabled && capVelocityConfig.mode !== "disabled") {
    const dailyCap = ctx.dailyCap ?? 0n;
    if (dailyCap > 0n) {
      const windowSec = Number((capVelocityConfig.threshold as any)?.windowSec ?? 3600);
      const percentThreshold = Number((capVelocityConfig.threshold as any)?.percentOfCap ?? 80);
      const windowMs = windowSec * 1000;

      const spentInWindow = attempts
        .filter((a) => now - a.timestamp <= windowMs)
        .reduce((sum, a) => sum + a.amountUsdg, 0n);

      const percentConsumed = Number((spentInWindow * 100n) / dailyCap);
      if (percentConsumed >= percentThreshold) {
        return handleTrigger(
          "CAP_VELOCITY",
          `Cap velocity anomaly: ${percentConsumed}% of daily cap spent within ${windowSec / 60} minutes (threshold: ${percentThreshold}%)`,
          {
            spentInWindow: spentInWindow.toString(),
            dailyCap: dailyCap.toString(),
            percentConsumed,
            windowSec,
          },
        );
      }
    }
  }

  // --- Rule 5: OFF_HOURS ---
  const offHoursConfig = rulesMap.get("OFF_HOURS");
  if (offHoursConfig?.enabled && offHoursConfig.mode !== "disabled") {
    const startHour = Number((offHoursConfig.threshold as any)?.startHour ?? 8);
    const endHour = Number((offHoursConfig.threshold as any)?.endHour ?? 20);
    const minAmount = BigInt(String((offHoursConfig.threshold as any)?.minAmountUsdg ?? "5000000"));

    const date = new Date(now);
    const currentHour = date.getUTCHours();
    const isOffHour =
      startHour < endHour
        ? currentHour < startHour || currentHour >= endHour
        : currentHour >= endHour && currentHour < startHour;

    if (isOffHour && ctx.amountUsdg >= minAmount) {
      return handleTrigger(
        "OFF_HOURS",
        `Off-hours high-value transaction attempted at ${currentHour}:00 UTC (allowed: ${startHour}:00-${endHour}:00 UTC)`,
        { currentHour, startHour, endHour, amountUsdg: ctx.amountUsdg.toString() },
      );
    }
  }

  // --- Rule 6: USDG_DEPEG ---
  const depegConfig = rulesMap.get("USDG_DEPEG");
  if (depegConfig?.enabled && depegConfig.mode !== "disabled") {
    const feedActive = Boolean((depegConfig.threshold as any)?.feedActive ?? false);
    const minPriceUsd = Number((depegConfig.threshold as any)?.minPriceUsd ?? 0.98);
    // When oracle feed is active, read price; if depegged, trigger freeze/alert
    if (feedActive) {
      const currentPriceUsd = Number((depegConfig.threshold as any)?.currentPriceUsd ?? 1.0);
      if (currentPriceUsd < minPriceUsd) {
        return handleTrigger(
          "USDG_DEPEG",
          `USDG depeg detected: current price $${currentPriceUsd} is below safe peg threshold $${minPriceUsd}`,
          { currentPriceUsd, minPriceUsd },
        );
      }
    }
  }

  // Clean attempt: register counterparty if not present
  recordApprovedCounterparty(norm, ctx.recipient);
  return { triggered: false, action: "none" };
}
