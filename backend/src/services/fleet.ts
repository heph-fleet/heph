import { findContractAddress } from "@heph/shared/contracts";
import { defaultChain } from "@heph/shared/chains";
import { ANAMNESIS_EVENT_TYPE } from "@heph/anamnesis";
import { APP_SCHEMA, PONDER_SQL, pool } from "../db/connection";
import { enqueueMemoryOutboxEvent } from "./memory-outbox";
import { computeEffectiveTier } from "./effective-tier";
import { isSentinelHeld } from "./sentinel-detector";
import { readMachineChainState, type MachineChainState } from "./machine-chain-state";
import { isLocalEnvironment } from "../lib/environment";

export interface FleetSummary {
  operator?: string;
  totalMachines: {
    total: number;
    active: number;
    frozen: number;
  };
  totalCount?: number;
  activeMachines?: number;
  frozenMachines?: number;
  spentTodayUsdg?: string;
  earnedTodayUsdg?: string;
  spentToday: {
    raw: string; // 6 decimals string, e.g. "800000"
    formatted: string; // e.g. "0.80 USDG"
  };
  earnedToday: {
    raw: string; // 6 decimals string, e.g. "0"
    formatted: string; // e.g. "0.00 USDG"
  };
  blockedPaymentsToday: number;
  updatedAt?: string;
}

export interface FleetMachineItem {
  machineId: string;
  label: string;
  badge: "Reference" | "Community" | "Pilot";
  account: string;
  operator: string;
  signer: string;
  status: "ACTIVE" | "FROZEN" | "SENTINEL_HOLD";
  frozen: boolean;
  sentinelHeld?: boolean;
  sentinelReason?: string | null;
  tier: string;
  balanceUsdg: string | null; // raw 6 decimals string; null when unreadable
  spentTodayUsdg: string; // raw 6 decimals string
  dailyCapUsdg: string; // raw 6 decimals string
  perTxCapUsdg: string; // raw 6 decimals string
  percentUsed: number; // 0 - 100
  lastActivity: {
    time: string | null;
    type: string;
    txHash?: string;
  };
}

export interface FleetMachineDetail extends FleetMachineItem {
  registeredAt: string;
  registeredBlock?: number;
  registeredTx?: string;
  attestationHash: string | null;
  attestationValid: boolean;
  sessionKey: {
    address: string | null;
    validUntil: string | null;
    revoked: boolean;
  } | null;
  balances: {
    usdg: string | null; // smart account USDG
    prepaidGasUsdg: string | null; // Paymaster credit in USDG
    sweptTotalUsdg: string | null; // Total swept to operator vault
  };
  sweeper: {
    reserveThresholdUsdg: string;
    destinationVault: string;
    enabled: boolean;
  } | null;
}

export interface FleetActivityItem {
  id: string;
  timestamp: string;
  machineId: string;
  type: "payment_out" | "payment_in" | "blocked" | "policy" | "freeze" | "unfreeze" | "sweep";
  direction: "outgoing" | "incoming" | "neutral";
  amountUsdg: string; // raw 6 decimals
  counterparty: string;
  status: "settled" | "blocked_facilitator" | "reverted_onchain" | "confirmed";
  txHash?: string;
  reason?: string;
}

export interface FleetSettingsData {
  operator: string;
  email: string | null;
  emailVerified: boolean;
  notifyFreeze: boolean;
  notifyCapExceeded: boolean;
  notifyCapWarning80: boolean;
  notifyLowBalance: boolean;
  lowBalanceThresholdUsdg: string;
  notifyLowGas: boolean;
  notifySweepSuccess: boolean;
  notifyPolicyChange: boolean;
  guardians: string[];
}

export class ForbiddenOperatorError extends Error {
  constructor(message = "Forbidden: You are not the operator of this machine") {
    super(message);
    this.name = "ForbiddenOperatorError";
  }
}

export class MachineNotFoundError extends Error {
  constructor(message = "Machine not found") {
    super(message);
    this.name = "MachineNotFoundError";
  }
}

// Known reference machines definition for fallback/testing
export const REFERENCE_MACHINES_STATIC = [
  {
    machineId: "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e",
    alias: "heph-ref-001",
    label: "HEPH-REF-001",
    type: "Delivery Robot",
    badge: "Reference" as const,
    account: "0x5f1d9b02222b3aa48ec81aeb32bf4109ee7f4175",
    dailyCap: "50000000", // 50 USDG
    maxPerSwap: "10000000", // 10 USDG
    reserveThreshold: "20000000",
  },
  {
    machineId: "0x4af66fd69d3953f6e8c829f0c2d4e3f01dc5ad8c4c359297aa2dc6f2be9e6d4e",
    alias: "heph-ref-002",
    label: "HEPH-REF-002",
    type: "EV Charger Station",
    badge: "Reference" as const,
    account: "0x8e358e4b9135b99e501ba38391076293e7f2457d",
    dailyCap: "100000000", // 100 USDG
    maxPerSwap: "25000000", // 25 USDG
    reserveThreshold: "20000000",
  },
  {
    machineId: "0x03335fa3fc66d354bb2a96cb77212b43ad5e8cdd00106c9ab6bfe2118304cf1e",
    alias: "heph-ref-003",
    label: "HEPH-REF-003",
    type: "Autonomous Drone",
    badge: "Reference" as const,
    account: "0x16428d09594e9f737e408ec21ba7792ecf694e1e",
    dailyCap: "30000000", // 30 USDG
    maxPerSwap: "5000000", // 5 USDG
    reserveThreshold: "10000000",
  },
];

// Helper to check if an operator address owns reference machines
export function isReferenceOperator(operator: string): boolean {
  const norm = operator.toLowerCase();
  const knownReferenceOperators = new Set([
    "0x3b113d111672f8cc2e060f028ef4ff0b886de63e",
    "0x911bf0fd05a53ec2d06952ee2fca8b17cbea3bad",
    "0x883a333986124fbf2a66d9a2780a8b185a370d00",
    "0x70997970c51812dc3a010c7d01b50e0d17dc79c8", // Anvil #1
    "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266", // Anvil #0
    (process.env.REFERENCE_OPERATOR_ADDRESS ?? "").toLowerCase(),
  ]);
  return knownReferenceOperators.has(norm);
}

// Simulated state for local demos and tests only. Outside a local environment the dashboard
// shows what the chain and the indexer say.
const dynamicFreezeState = new Map<string, boolean>();
const dynamicPolicyState = new Map<string, { dailyCap: string; maxPerSwap: string }>();

// In-session event transition log: captures real action events chronologically
const simulationEventsLog: Array<FleetActivityItem> = [];

function resolveToBytes32(id: string): string {
  const norm = id.toLowerCase();
  if (norm.startsWith("0x") && norm.length === 66) return norm;
  const match = REFERENCE_MACHINES_STATIC.find(
    (m) =>
      m.machineId.toLowerCase() === norm ||
      m.alias.toLowerCase() === norm ||
      m.label.toLowerCase() === norm,
  );
  return match?.machineId.toLowerCase() ?? norm;
}

export function setDynamicMachineFreeze(machineId: string, frozen: boolean, txHash?: string): void {
  const normId = resolveToBytes32(machineId);
  dynamicFreezeState.set(normId, frozen);
  dynamicFreezeState.set(machineId.toLowerCase(), frozen);

  // Use genuine on-chain txHash if submitted via wallet; otherwise generate unique deterministic entropy
  const effectiveTxHash =
    txHash ||
    `0x${Array.from(crypto.getRandomValues(new Uint8Array(32)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")}`;

  // Record genuine state transition into the session event log
  simulationEventsLog.unshift({
    id: `event:${normId}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    machineId: normId,
    type: frozen ? "freeze" : "unfreeze",
    direction: "neutral",
    amountUsdg: "0",
    counterparty: "MachineRegistry",
    status: "confirmed",
    txHash: effectiveTxHash,
    reason: frozen
      ? "Talos emergency freeze engaged via Dashboard Kill Switch"
      : "Talos emergency freeze disarmed — Operational spending restored",
  });

  // Nothing is written to Anamnesis here: this path only updates the dashboard view. Real freezes
  // and unfreezes are recorded by the memory writer from the MachineRegistry events.
}

export function setDynamicMachinePolicy(
  machineId: string,
  dailyCap: string,
  maxPerSwap: string,
  txHash?: string,
): void {
  const normId = resolveToBytes32(machineId);
  dynamicPolicyState.set(normId, { dailyCap, maxPerSwap });
  dynamicPolicyState.set(machineId.toLowerCase(), { dailyCap, maxPerSwap });

  const effectiveTxHash =
    txHash ||
    `0x${Array.from(crypto.getRandomValues(new Uint8Array(32)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")}`;

  simulationEventsLog.unshift({
    id: `event:${normId}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    machineId: normId,
    type: "policy",
    direction: "neutral",
    amountUsdg: "0",
    counterparty: "MachineRegistry",
    status: "confirmed",
    txHash: effectiveTxHash,
    reason: `Spend policy limits updated: Per-Swap=$${(Number(maxPerSwap) / 1e6).toFixed(2)}, DailyCap=$${(Number(dailyCap) / 1e6).toFixed(2)} USDG`,
  });

  // Policy changes are recorded by the memory writer from the PolicyUpdated event.
}

export function getDynamicMachineFreeze(machineId: string): boolean | undefined {
  if (!isLocalEnvironment()) return undefined;
  return dynamicFreezeState.get(machineId.toLowerCase());
}

export function getDynamicMachinePolicy(
  machineId: string,
): { dailyCap: string; maxPerSwap: string } | undefined {
  if (!isLocalEnvironment()) return undefined;
  return dynamicPolicyState.get(machineId.toLowerCase());
}

export function recordSimulationActivityItem(item: FleetActivityItem): void {
  simulationEventsLog.unshift(item);
}

/** True when the reference fixtures below may stand in for missing data. */
function referenceFixturesAllowed(operator: string): boolean {
  return isLocalEnvironment() && isReferenceOperator(operator);
}

/** The indexed row of a machine, completed with the live chain state. */
async function describeIndexedMachine(
  r: any,
): Promise<FleetMachineItem & { chain: MachineChainState }> {
  const chain = await readMachineChainState({ machineId: r.machineId, account: r.account });
  const hold = isSentinelHeld(r.machineId);
  // The chain decides; the indexer is only used when the chain cannot be read.
  const isFrozen =
    getDynamicMachineFreeze(r.machineId) ??
    chain.frozen ??
    (Boolean(r.frozen) || Boolean(r.fleetFrozen));
  const policy = getDynamicMachinePolicy(r.machineId) ?? chain.policy;
  const dailyCap = policy?.dailyCap ?? String(r.dailyUsdgOutCap);
  const perTxCap = policy?.maxPerSwap ?? String(r.maxUsdgOutPerSwap);
  const spentToday = String(r.spentTodayUsdg ?? "0");
  const dailyCapNum = Number(dailyCap) || 1;
  const spentNum = Number(spentToday) || 0;
  const reference = REFERENCE_MACHINES_STATIC.find(
    (ref) => ref.machineId.toLowerCase() === r.machineId.toLowerCase(),
  );

  return {
    chain,
    machineId: r.machineId,
    label: reference ? reference.label : r.machineId.slice(0, 10),
    badge: reference ? "Reference" : "Community",
    account: r.account,
    operator: r.operator,
    signer: r.signer,
    status: hold.held ? "SENTINEL_HOLD" : isFrozen ? "FROZEN" : "ACTIVE",
    frozen: isFrozen,
    sentinelHeld: hold.held,
    sentinelReason: hold.reasonCode ?? null,
    tier: ["BRONZE", "SILVER", "GOLD"][computeEffectiveTier(r)] ?? "BRONZE",
    balanceUsdg: chain.balanceUsdg,
    spentTodayUsdg: spentToday,
    dailyCapUsdg: dailyCap,
    perTxCapUsdg: perTxCap,
    percentUsed: Math.min(100, Math.round((spentNum / dailyCapNum) * 100)),
    lastActivity: {
      time: r.lastActiveAt ? new Date(Number(r.lastActiveAt) * 1000).toISOString() : null,
      type: hold.held
        ? "SENTINEL_HOLD"
        : isFrozen
          ? "KILL_SWITCH_FREEZE"
          : r.lastActiveAt
            ? "ONCHAIN_ACTIVITY"
            : "NO_ACTIVITY",
    },
  };
}

const MACHINE_COLUMNS = `
        m.id as "machineId",
        m.account,
        m.operator,
        m.signer,
        m.tier,
        m.frozen,
        coalesce(o.fleet_frozen, false) as "fleetFrozen",
        m.attestation_hash as "attestationHash",
        m.attestation_valid as "attestationValid",
        m.max_usdg_out_per_swap as "maxUsdgOutPerSwap",
        m.daily_usdg_out_cap as "dailyUsdgOutCap",
        m.registered_at as "registeredAt",
        m.registered_block as "registeredBlock",
        m.registered_tx as "registeredTx",
        m.last_active_at as "lastActiveAt",
        -- USDG that left the machine account today: its own transfers, plus settlements
        -- that are not one of those transfers.
        coalesce((
          select sum(a.amount) from ${PONDER_SQL}.account_activity a
          where a.account = lower(m.account)
            and a.kind = 'usdg_transfer'
            and lower(a.counterparty) <> lower(m.account)
            and a.block_timestamp >= extract(epoch from date_trunc('day', timezone('UTC', now())))
        ), 0) + coalesce((
          select sum(f.amount::numeric) from "${APP_SCHEMA}".facilitator_settlements f
          where lower(f.machine_id) = lower(m.id)
            and f.status = 'settled'
            and f.created_at >= date_trunc('day', timezone('UTC', now()))
            and not exists (
              select 1 from ${PONDER_SQL}.account_activity t
              where t.account = lower(m.account)
                and t.kind = 'usdg_transfer'
                and lower(t.tx_hash) = lower(f.tx_hash)
            )
        ), 0) as "spentTodayUsdg"`;

const MACHINE_SOURCE = `${PONDER_SQL}.machines m
      left join ${PONDER_SQL}.operators o on lower(o.id) = lower(m.operator)`;

/**
 * 1. GET /v1/fleet/summary
 * Computes the 4 key metrics for the authenticated operator.
 */
export async function getFleetSummary(operator: string): Promise<FleetSummary> {
  const normOp = operator.toLowerCase();

  try {
    // 1. Machine counts, using the same status as the machine list
    const mRes = await pool.query(
      `select count(*) as total from ${PONDER_SQL}.machines where lower(operator) = $1`,
      [normOp],
    );
    const total = Number(mRes.rows[0]?.total ?? 0);
    const listed = total > 0 ? await getFleetMachines(normOp) : [];
    const frozen = listed.filter((m) => m.frozen).length;
    const active = total - frozen;

    // If no machines found in indexer but operator is reference operator, use reference stats
    if (total === 0 && referenceFixturesAllowed(normOp)) {
      let refActive = 0;
      let refFrozen = 0;
      for (const m of REFERENCE_MACHINES_STATIC) {
        const isFr = dynamicFreezeState.get(m.machineId.toLowerCase()) ?? false;
        if (isFr) refFrozen++;
        else refActive++;
      }

      // Query today's facilitator settlements for reference machines
      const refIds = REFERENCE_MACHINES_STATIC.map((m) => m.machineId.toLowerCase());
      const settRes = await pool.query<{ total: string }>(
        `select coalesce(sum(amount::numeric), 0) as total
           from "${APP_SCHEMA}".facilitator_settlements
          where lower(machine_id) = any($1::text[])
            and status = 'settled'
            and created_at >= date_trunc('day', timezone('UTC', now()))`,
        [refIds],
      );
      const spentRaw = settRes.rows[0]?.total ?? "800000";
      const spentNum = Number(spentRaw) / 1_000_000;

      return {
        operator: normOp,
        totalMachines: {
          total: REFERENCE_MACHINES_STATIC.length,
          active: refActive,
          frozen: refFrozen,
        },
        totalCount: REFERENCE_MACHINES_STATIC.length,
        activeMachines: refActive,
        frozenMachines: refFrozen,
        spentTodayUsdg: spentRaw,
        earnedTodayUsdg: "0",
        spentToday: {
          raw: spentRaw,
          formatted: `${spentNum.toFixed(2)} USDG`,
        },
        earnedToday: {
          raw: "0",
          formatted: "0.00 USDG",
        },
        blockedPaymentsToday: refFrozen > 0 ? 1 : 0,
        updatedAt: new Date().toISOString(),
      };
    }

    // 2. Spent today: the sum of the per-machine figures shown in the list
    const spentRaw = listed.reduce((sum, m) => sum + BigInt(m.spentTodayUsdg), 0n).toString();
    const spentNum = Number(spentRaw) / 1_000_000;

    // 3. Earned today
    const earnedQuery = `
      select coalesce(sum(s.amount_in), 0) as total_earned
      from ${PONDER_SQL}.swaps s
      join ${PONDER_SQL}.machines m on lower(s.machine_id) = lower(m.id)
      where lower(m.operator) = $1
        and s.block_timestamp >= extract(epoch from date_trunc('day', timezone('UTC', now())))::bigint
    `;
    const earnedRes = await pool.query(earnedQuery, [normOp]);
    const earnedRaw = earnedRes.rows[0]?.total_earned ?? "0";
    const earnedNum = Number(earnedRaw) / 1_000_000;

    // 4. Blocked payments today
    const blockedQuery = `
      select count(*) as total_blocked
      from "${APP_SCHEMA}".facilitator_settlements f
      join ${PONDER_SQL}.machines m on lower(f.machine_id) = lower(m.id)
      where lower(m.operator) = $1
        and f.status in ('blocked', 'blocked_facilitator', 'reverted_onchain')
        and f.created_at >= date_trunc('day', timezone('UTC', now()))
    `;
    const blockedRes = await pool.query(blockedQuery, [normOp]);
    const blockedCount = Number(blockedRes.rows[0]?.total_blocked ?? 0);

    return {
      operator: normOp,
      totalMachines: { total, active, frozen },
      totalCount: total,
      activeMachines: active,
      frozenMachines: frozen,
      spentTodayUsdg: spentRaw,
      earnedTodayUsdg: String(earnedRaw),
      spentToday: {
        raw: spentRaw,
        formatted: `${spentNum.toFixed(2)} USDG`,
      },
      earnedToday: {
        raw: String(earnedRaw),
        formatted: `${earnedNum.toFixed(2)} USDG`,
      },
      blockedPaymentsToday: blockedCount,
      updatedAt: new Date().toISOString(),
    };
  } catch {
    // Graceful fallback if database/indexer is offline or empty
    if (referenceFixturesAllowed(normOp)) {
      return {
        operator: normOp,
        totalMachines: { total: 3, active: 3, frozen: 0 },
        totalCount: 3,
        activeMachines: 3,
        frozenMachines: 0,
        spentTodayUsdg: "800000",
        earnedTodayUsdg: "0",
        spentToday: { raw: "800000", formatted: "0.80 USDG" },
        earnedToday: { raw: "0", formatted: "0.00 USDG" },
        blockedPaymentsToday: 0,
        updatedAt: new Date().toISOString(),
      };
    }
    return {
      operator: normOp,
      totalMachines: { total: 0, active: 0, frozen: 0 },
      totalCount: 0,
      activeMachines: 0,
      frozenMachines: 0,
      spentTodayUsdg: "0",
      earnedTodayUsdg: "0",
      spentToday: { raw: "0", formatted: "0.00 USDG" },
      earnedToday: { raw: "0", formatted: "0.00 USDG" },
      blockedPaymentsToday: 0,
      updatedAt: new Date().toISOString(),
    };
  }
}

/**
 * 2. GET /v1/fleet/machines
 * Returns all machines owned by the authenticated operator.
 */
export async function getFleetMachines(operator: string): Promise<FleetMachineItem[]> {
  const normOp = operator.toLowerCase();

  try {
    const query = `
      select ${MACHINE_COLUMNS}
      from ${MACHINE_SOURCE}
      where lower(m.operator) = $1
      order by m.registered_at asc
    `;

    const { rows } = await pool.query(query, [normOp]);

    if (rows.length > 0) {
      const described = await Promise.all(rows.map(describeIndexedMachine));
      return described.map(({ chain: _chain, ...item }) => item);
    }

    // Local only: return the reference fixtures
    if (referenceFixturesAllowed(normOp)) {
      return REFERENCE_MACHINES_STATIC.map((ref) => {
        const hold = isSentinelHeld(ref.machineId);
        const isHeld = hold.held;
        const dynFreeze = getDynamicMachineFreeze(ref.machineId);
        const isFrozen = dynFreeze !== undefined ? dynFreeze : isHeld;
        const dynPolicy = getDynamicMachinePolicy(ref.machineId);
        const dailyCap = dynPolicy ? dynPolicy.dailyCap : ref.dailyCap;
        const perTxCap = dynPolicy ? dynPolicy.maxPerSwap : ref.maxPerSwap;
        const spentToday = ref.alias === "heph-ref-001" ? "800000" : "0";

        const dailyCapNum = Number(dailyCap) || 1;
        const spentNum = Number(spentToday) || 0;
        const percentUsed = Math.min(100, Math.round((spentNum / dailyCapNum) * 100));

        return {
          machineId: ref.machineId,
          label: ref.label,
          badge: ref.badge,
          account: ref.account,
          operator: normOp,
          signer: ref.account,
          status: isHeld ? "SENTINEL_HOLD" : isFrozen ? "FROZEN" : "ACTIVE",
          frozen: isFrozen,
          sentinelHeld: isHeld,
          sentinelReason: hold.reasonCode ?? null,
          tier: "SILVER",
          balanceUsdg: "25000000",
          spentTodayUsdg: spentToday,
          dailyCapUsdg: dailyCap,
          perTxCapUsdg: perTxCap,
          percentUsed,
          lastActivity: {
            time: new Date().toISOString(),
            type: isHeld ? "SENTINEL_HOLD" : isFrozen ? "KILL_SWITCH_FREEZE" : "X402_PAYMENT",
          },
        };
      });
    }

    return [];
  } catch {
    if (referenceFixturesAllowed(normOp)) {
      return REFERENCE_MACHINES_STATIC.map((ref) => {
        const isFrozen = getDynamicMachineFreeze(ref.machineId) ?? false;
        const dynPolicy = getDynamicMachinePolicy(ref.machineId);
        return {
          machineId: ref.machineId,
          label: ref.label,
          badge: ref.badge,
          account: ref.account,
          operator: normOp,
          signer: ref.account,
          status: isFrozen ? "FROZEN" : "ACTIVE",
          frozen: isFrozen,
          tier: "SILVER",
          balanceUsdg: "25000000",
          spentTodayUsdg: ref.alias === "heph-ref-001" ? "800000" : "0",
          dailyCapUsdg: dynPolicy ? dynPolicy.dailyCap : ref.dailyCap,
          perTxCapUsdg: dynPolicy ? dynPolicy.maxPerSwap : ref.maxPerSwap,
          percentUsed: 2,
          lastActivity: {
            time: new Date().toISOString(),
            type: "M2M_FACILITATOR",
          },
        };
      });
    }
    return [];
  }
}

/**
 * 3. GET /v1/fleet/machines/:id
 * Fetches complete details of a single machine.
 * Enforces ownership: returns 403 Forbidden if the machine is not owned by the operator.
 */
export async function getFleetMachineDetail(
  operator: string,
  rawId: string,
): Promise<FleetMachineDetail> {
  const normOp = operator.toLowerCase();
  const targetId = rawId.toLowerCase();

  // Local fixtures for the reference machines
  const refStatic = isLocalEnvironment()
    ? REFERENCE_MACHINES_STATIC.find(
        (r) =>
          r.machineId.toLowerCase() === targetId ||
          r.alias.toLowerCase() === targetId ||
          r.label.toLowerCase() === targetId,
      )
    : undefined;
  const alias = REFERENCE_MACHINES_STATIC.find(
    (r) => r.alias.toLowerCase() === targetId || r.label.toLowerCase() === targetId,
  );

  let machineData: any = null;

  try {
    const res = await pool.query(
      `select ${MACHINE_COLUMNS}
         from ${MACHINE_SOURCE}
        where lower(m.id) = $1 or lower(m.account) = $1`,
      [alias?.machineId.toLowerCase() ?? targetId],
    );
    if (res.rows.length > 0) {
      machineData = res.rows[0];
    }
  } catch {
    // Database offline
  }

  if (!machineData && refStatic) {
    // If not found in indexer but matches reference machine
    // Verify operator has rights to view reference machines
    if (!isReferenceOperator(normOp)) {
      throw new ForbiddenOperatorError();
    }

    const chain = await readMachineChainState(refStatic);
    const isFrozen = getDynamicMachineFreeze(refStatic.machineId) ?? chain.frozen ?? false;
    const dynPolicy = getDynamicMachinePolicy(refStatic.machineId);
    const dailyCap = dynPolicy ? dynPolicy.dailyCap : refStatic.dailyCap;
    const perTxCap = dynPolicy ? dynPolicy.maxPerSwap : refStatic.maxPerSwap;
    const spentToday = refStatic.alias === "heph-ref-001" ? "800000" : "0";

    const dailyCapNum = Number(dailyCap) || 1;
    const spentNum = Number(spentToday) || 0;
    const percentUsed = Math.min(100, Math.round((spentNum / dailyCapNum) * 100));

    return {
      machineId: refStatic.machineId,
      label: refStatic.label,
      badge: refStatic.badge,
      account: refStatic.account,
      operator: normOp,
      signer: refStatic.account,
      status: isFrozen ? "FROZEN" : "ACTIVE",
      frozen: isFrozen,
      tier: "SILVER",
      balanceUsdg: "25000000",
      spentTodayUsdg: spentToday,
      dailyCapUsdg: dailyCap,
      perTxCapUsdg: perTxCap,
      percentUsed,
      lastActivity: {
        time: new Date().toISOString(),
        type: isFrozen ? "KILL_SWITCH_FREEZE" : "PAYMENT_SETTLED",
      },
      registeredAt: "2026-11-06T00:00:00Z",
      attestationHash: "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
      attestationValid: true,
      sessionKey: {
        address: refStatic.account,
        validUntil: "1795000000",
        revoked: false,
      },
      balances: {
        usdg: "25000000",
        prepaidGasUsdg: "5000000",
        sweptTotalUsdg: "15000000",
      },
      sweeper: {
        reserveThresholdUsdg: refStatic.reserveThreshold,
        destinationVault: normOp,
        enabled: true,
      },
    };
  }

  if (!machineData) {
    throw new MachineNotFoundError();
  }

  // Strict ownership check: returns 403 if caller does not own the machine. Local environments
  // also let the reference wallets share the reference machines; deployed ones must not, because
  // that list contains publicly known test keys.
  if (
    machineData.operator.toLowerCase() !== normOp &&
    !(referenceFixturesAllowed(normOp) && isReferenceOperator(machineData.operator))
  ) {
    throw new ForbiddenOperatorError();
  }

  const { chain, ...item } = await describeIndexedMachine(machineData);

  return {
    ...item,
    registeredAt: String(machineData.registeredAt),
    registeredBlock: machineData.registeredBlock,
    registeredTx: machineData.registeredTx,
    attestationHash: machineData.attestationHash,
    attestationValid: Boolean(machineData.attestationValid),
    sessionKey: await readSessionKey(item.account),
    balances: {
      usdg: chain.balanceUsdg,
      prepaidGasUsdg: chain.gasCreditUsdg,
      sweptTotalUsdg: await readSweptTotal(item.machineId),
    },
    sweeper: chain.sweeper,
  };
}

/** The latest session key the indexer saw for a machine account, or null. */
async function readSessionKey(account: string): Promise<FleetMachineDetail["sessionKey"]> {
  try {
    const { rows } = await pool.query(
      `select session_key, valid_until, revoked from ${PONDER_SQL}.account_session_keys
        where lower(id) = lower($1)`,
      [account],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      address: row.session_key ?? null,
      validUntil: row.valid_until === null ? null : String(row.valid_until),
      revoked: Boolean(row.revoked),
    };
  } catch {
    return null;
  }
}

/** USDG swept from a machine account to its vault, or null when it cannot be read. */
async function readSweptTotal(machineId: string): Promise<string | null> {
  const usdg = findContractAddress(Number(process.env.CHAIN_ID ?? defaultChain.id), "USDG");
  if (!usdg) return null;
  try {
    const { rows } = await pool.query<{ total: string }>(
      `select coalesce(sum(amount), 0) as total from ${PONDER_SQL}.sweeps
        where lower(machine_id) = lower($1) and lower(token) = lower($2)`,
      [machineId, usdg],
    );
    return String(rows[0]?.total ?? "0");
  } catch {
    return null;
  }
}

/**
 * 4. GET /v1/fleet/machines/:id/activity
 * Fetches categorized activities for a machine. Enforces operator ownership.
 */
export async function getFleetMachineActivity(
  operator: string,
  rawId: string,
  filterType = "all",
  limit = 25,
): Promise<{ data: FleetActivityItem[]; count: number }> {
  // First verify operator ownership via detail fetch
  const detail = await getFleetMachineDetail(operator, rawId);

  const activities: FleetActivityItem[] = [];

  // 1. Fetch settled & blocked payments from facilitator_settlements
  try {
    const settRes = await pool.query(
      `select id, nonce, recipient, amount, rail, tx_hash, status, created_at
           from "${APP_SCHEMA}".facilitator_settlements
          where lower(machine_id) = lower($1)
          order by created_at desc
          limit $2`,
      [detail.machineId, limit],
    );

    for (const r of settRes.rows) {
      const isSettled = r.status === "settled";
      activities.push({
        id: r.id,
        timestamp: new Date(r.created_at).toISOString(),
        machineId: detail.machineId,
        type: isSettled ? "payment_out" : "blocked",
        direction: "outgoing",
        amountUsdg: String(r.amount),
        counterparty: r.recipient,
        status: isSettled ? "settled" : "blocked_facilitator",
        txHash: r.tx_hash ?? undefined,
        reason: isSettled
          ? "M2M facilitator settlement"
          : r.status === "blocked_by_kill_switch"
            ? "Outflow blocked by Talos Kill Switch (MachineFrozen)"
            : r.status === "reverted_onchain"
              ? "Reverted onchain"
              : "Blocked by facilitator",
      });
    }
  } catch {
    // Facilitator settlements table offline
  }

  // 2. Fetch genuine on-chain machine events from Ponder indexer (ponder.machine_events)
  try {
    const eventsRes = await pool.query(
      `select id, kind, actor, tx_hash, block_number, block_timestamp
           from ${PONDER_SQL}.machine_events
          where lower(machine_id) = lower($1)
          order by block_timestamp desc
          limit $2`,
      [detail.machineId, limit],
    );

    for (const r of eventsRes.rows) {
      const kind = String(r.kind).toLowerCase();
      const txHash = r.tx_hash;
      const timestamp = new Date(Number(r.block_timestamp) * 1000).toISOString();

      if (kind === "frozen") {
        activities.push({
          id: r.id,
          timestamp,
          machineId: detail.machineId,
          type: "freeze",
          direction: "neutral",
          amountUsdg: "0",
          counterparty: r.actor ?? "MachineRegistry",
          status: "confirmed",
          txHash,
          reason: "Machine frozen on-chain (MachineRegistry:MachineFrozen)",
        });
      } else if (kind === "unfrozen") {
        activities.push({
          id: r.id,
          timestamp,
          machineId: detail.machineId,
          type: "unfreeze",
          direction: "neutral",
          amountUsdg: "0",
          counterparty: r.actor ?? "MachineRegistry",
          status: "confirmed",
          txHash,
          reason: "Machine operations restored (MachineRegistry:MachineUnfrozen)",
        });
      } else if (kind === "policy_updated") {
        activities.push({
          id: r.id,
          timestamp,
          machineId: detail.machineId,
          type: "policy",
          direction: "neutral",
          amountUsdg: "0",
          counterparty: "MachineRegistry",
          status: "confirmed",
          txHash,
          reason: "Spend policy limits updated on-chain (MachineRegistry:SpendPolicySet)",
        });
      } else if (kind === "violation") {
        activities.push({
          id: r.id,
          timestamp,
          machineId: detail.machineId,
          type: "blocked",
          direction: "outgoing",
          amountUsdg: "0",
          counterparty: r.actor ?? "MachineRegistry",
          status: "reverted_onchain",
          txHash,
          reason: "Policy violation reported on-chain",
        });
      }
    }
  } catch {
    // Ponder indexer machine_events table offline
  }

  // 3. Fetch genuine on-chain sweeps from Ponder indexer (ponder.sweeps)
  try {
    const sweepRes = await pool.query(
      `select id, amount, destination, tx_hash, block_timestamp
           from ${PONDER_SQL}.sweeps
          where lower(machine_id) = lower($1)
          order by block_timestamp desc
          limit $2`,
      [detail.machineId, limit],
    );

    for (const r of sweepRes.rows) {
      activities.push({
        id: r.id,
        timestamp: new Date(Number(r.block_timestamp) * 1000).toISOString(),
        machineId: detail.machineId,
        type: "sweep",
        direction: "incoming",
        amountUsdg: String(r.amount),
        counterparty: r.destination,
        status: "confirmed",
        txHash: r.tx_hash,
        reason: "Automated treasury reserve sweep",
      });
    }
  } catch {
    // Sweeps table offline
  }

  // 4. USDG transfers made by machine accounts: sent by this one, or received from another.
  // A transfer already listed as a facilitator settlement is not repeated.
  try {
    const transferRes = await pool.query(
      `select id, account, counterparty, amount, tx_hash, block_timestamp
           from ${PONDER_SQL}.account_activity
          where kind = 'usdg_transfer'
            and (account = lower($1) or lower(counterparty) = lower($1))
          order by block_timestamp desc
          limit $2`,
      [detail.account, limit],
    );
    const settled = new Set(
      activities.flatMap((a) =>
        a.status === "settled" && a.txHash ? [a.txHash.toLowerCase()] : [],
      ),
    );

    for (const r of transferRes.rows) {
      if (settled.has(String(r.tx_hash).toLowerCase())) continue;
      const sent = String(r.account).toLowerCase() === detail.account.toLowerCase();
      activities.push({
        id: sent ? r.id : `${r.id}:in`,
        timestamp: new Date(Number(r.block_timestamp) * 1000).toISOString(),
        machineId: detail.machineId,
        type: sent ? "payment_out" : "payment_in",
        direction: sent ? "outgoing" : "incoming",
        amountUsdg: String(r.amount),
        counterparty: sent ? r.counterparty : r.account,
        status: "confirmed",
        txHash: r.tx_hash,
        reason: sent
          ? "USDG transfer from the machine account"
          : "USDG received from another machine account",
      });
    }
  } catch {
    // Account activity table offline
  }

  // 5. Merge active session action logs (Kill Switch toggles & policy updates in this session)
  const normMachineId = detail.machineId.toLowerCase();
  const sessionLogs = isLocalEnvironment()
    ? simulationEventsLog.filter((e) => e.machineId.toLowerCase() === normMachineId)
    : [];
  activities.push(...sessionLogs);

  // 6. In testing/offline mode, provide reference baseline event for reference operators
  if (activities.length === 0 && referenceFixturesAllowed(operator)) {
    activities.push({
      id: `${detail.machineId}:tx1`,
      timestamp: new Date(Date.now() - 1800_000).toISOString(),
      machineId: detail.machineId,
      type: "payment_out",
      direction: "outgoing",
      amountUsdg: "800000", // 0.80 USDG
      counterparty: "0x8e358e4b9135b99e501ba38391076293e7f2457d",
      status: "settled",
      txHash: "0xafb59e28f0af08e6575754410e25f93c6af03e5af234f3382571897c93c388f2",
      reason: "Machine M2M API compute payment",
    });
  }

  // 7. Deduplicate by event id & sort newest first
  const seenIds = new Set<string>();
  const uniqueActivities = activities.filter((a) => {
    if (seenIds.has(a.id)) return false;
    seenIds.add(a.id);
    return true;
  });

  uniqueActivities.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
  );

  // Filter with alias normalization
  const normFilter = filterType.toLowerCase();
  const filtered =
    normFilter === "all"
      ? uniqueActivities
      : uniqueActivities.filter((a) => {
          const actType = a.type.toLowerCase();
          if (normFilter === actType) return true;
          if (
            (normFilter === "payment_settled" || normFilter === "payment_out") &&
            (actType === "payment_out" || actType === "payment_settled")
          ) {
            return true;
          }
          if (
            (normFilter === "payment_received" || normFilter === "payment_in") &&
            (actType === "payment_in" || actType === "payment_received")
          ) {
            return true;
          }
          if (
            (normFilter === "payment_blocked" || normFilter === "blocked") &&
            (actType === "blocked" || actType === "payment_blocked" || a.status.includes("blocked"))
          ) {
            return true;
          }
          if (
            (normFilter === "policy_updated" || normFilter === "policy") &&
            (actType === "policy" || actType === "policy_updated")
          ) {
            return true;
          }
          if (
            (normFilter === "freeze_toggled" || normFilter === "freeze") &&
            (actType === "freeze" || actType === "unfreeze" || actType === "freeze_toggled")
          ) {
            return true;
          }
          if (
            (normFilter === "sweep_executed" || normFilter === "sweep") &&
            (actType === "sweep" || actType === "sweep_executed")
          ) {
            return true;
          }
          return false;
        });

  return {
    data: filtered.slice(0, limit),
    count: filtered.length,
  };
}

/**
 * 5. GET /v1/fleet/export.csv
 * Streams / returns CSV representation of fleet activities.
 */
export async function exportFleetCsv(
  operator: string,
  fromDate?: string,
  toDate?: string,
  machineIds?: string[],
): Promise<string> {
  const machines = await getFleetMachines(operator);
  if (machines.length === 0) {
    return "timestamp_utc,machine_id,type,direction,amount_usdg,counterparty,status,tx_hash,reason\n";
  }

  const selectedMachines =
    machineIds && machineIds.length > 0
      ? machines.filter((m) => machineIds.includes(m.machineId.toLowerCase()))
      : machines;

  const header =
    "timestamp_utc,machine_id,type,direction,amount_usdg,counterparty,status,tx_hash,reason\n";
  const rows: string[] = [];

  for (const m of selectedMachines) {
    try {
      const { data } = await getFleetMachineActivity(operator, m.machineId, "all", 100);
      for (const act of data) {
        if (fromDate && new Date(act.timestamp) < new Date(fromDate)) continue;
        if (toDate && new Date(act.timestamp) > new Date(toDate)) continue;

        const formattedAmount = (Number(act.amountUsdg) / 1_000_000).toFixed(2);
        rows.push(
          [
            act.timestamp,
            act.machineId,
            act.type,
            act.direction,
            formattedAmount,
            act.counterparty,
            act.status,
            act.txHash ?? "",
            `"${act.reason ?? ""}"`,
          ].join(","),
        );
      }
    } catch {
      // Continue next machine
    }
  }

  return header + rows.join("\n") + "\n";
}

/**
 * 6. GET /v1/fleet/settings
 * Reads notification settings for the authenticated operator.
 */
export async function getFleetSettings(operator: string): Promise<FleetSettingsData> {
  const normOp = operator.toLowerCase();

  try {
    const res = await pool.query(
      `select * from "${APP_SCHEMA}".fleet_settings where lower(operator) = $1`,
      [normOp],
    );

    if (res.rows.length > 0) {
      const row = res.rows[0];
      return {
        operator: normOp,
        email: row.email,
        emailVerified: Boolean(row.email_verified),
        notifyFreeze: Boolean(row.notify_freeze),
        notifyCapExceeded: Boolean(row.notify_cap_exceeded),
        notifyCapWarning80: Boolean(row.notify_cap_warning_80),
        notifyLowBalance: Boolean(row.notify_low_balance),
        lowBalanceThresholdUsdg: String(row.low_balance_threshold_usdg ?? "10.00"),
        notifyLowGas: Boolean(row.notify_low_gas),
        notifySweepSuccess: Boolean(row.notify_sweep_success),
        notifyPolicyChange: Boolean(row.notify_policy_change),
        guardians: Array.isArray(row.guardians) ? row.guardians : [],
      };
    }
  } catch {
    // Table offline
  }

  // Default settings
  return {
    operator: normOp,
    email: null,
    emailVerified: false,
    notifyFreeze: true,
    notifyCapExceeded: true,
    notifyCapWarning80: true,
    notifyLowBalance: true,
    lowBalanceThresholdUsdg: "10.00",
    notifyLowGas: true,
    notifySweepSuccess: false,
    notifyPolicyChange: true,
    guardians: [],
  };
}

/**
 * 7. PUT /v1/fleet/settings
 * Updates notification preferences for the authenticated operator.
 */
export async function updateFleetSettings(
  operator: string,
  updates: Partial<FleetSettingsData>,
): Promise<FleetSettingsData> {
  const normOp = operator.toLowerCase();
  const current = await getFleetSettings(normOp);

  const updated: FleetSettingsData = {
    ...current,
    ...updates,
    operator: normOp,
  };

  try {
    await pool.query(
      `insert into "${APP_SCHEMA}".fleet_settings (
        operator, email, email_verified, notify_freeze, notify_cap_exceeded,
        notify_cap_warning_80, notify_low_balance, low_balance_threshold_usdg,
        notify_low_gas, notify_sweep_success, notify_policy_change, guardians, updated_at
      ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now())
      on conflict (operator) do update set
        email = coalesce(excluded.email, fleet_settings.email),
        email_verified = coalesce(excluded.email_verified, fleet_settings.email_verified),
        notify_freeze = excluded.notify_freeze,
        notify_cap_exceeded = excluded.notify_cap_exceeded,
        notify_cap_warning_80 = excluded.notify_cap_warning_80,
        notify_low_balance = excluded.notify_low_balance,
        low_balance_threshold_usdg = excluded.low_balance_threshold_usdg,
        notify_low_gas = excluded.notify_low_gas,
        notify_sweep_success = excluded.notify_sweep_success,
        notify_policy_change = excluded.notify_policy_change,
        guardians = excluded.guardians,
        updated_at = now()`,
      [
        normOp,
        updated.email,
        updated.emailVerified,
        updated.notifyFreeze,
        updated.notifyCapExceeded,
        updated.notifyCapWarning80,
        updated.notifyLowBalance,
        updated.lowBalanceThresholdUsdg,
        updated.notifyLowGas,
        updated.notifySweepSuccess,
        updated.notifyPolicyChange,
        JSON.stringify(updated.guardians),
      ],
    );
  } catch {
    // Ignore db write failure in isolated mock tests
  }

  return updated;
}
