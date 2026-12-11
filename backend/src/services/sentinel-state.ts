import { APP_SCHEMA, pool } from "../db/connection";
import type { SentinelRuleCode } from "./sentinel-detector";

/**
 * Sentinel holds and opt-ins must survive a restart: a held machine would otherwise be allowed
 * to pay again. They live in memory (read on every payment) and in PostgreSQL. This assumes a
 * single backend instance, as deployed.
 */

export interface SentinelHoldRecord {
  held: true;
  reasonCode: SentinelRuleCode;
  details: string;
  timestamp: number;
}

export type SentinelOptInScope = "machine" | "fleet";

export const sentinelHolds = new Map<string, SentinelHoldRecord>();
export const guardedMachines = new Set<string>();
export const guardedOperators = new Set<string>();

/** False only while persisted state is expected but has not been read yet. */
let stateAvailable = true;

/** Call before serving when a database is configured: payments wait until the state is read. */
export function requireSentinelState(): void {
  stateAvailable = false;
}

export function isSentinelStateAvailable(): boolean {
  return stateAvailable;
}

async function save(what: string, query: string, params: unknown[]): Promise<boolean> {
  try {
    await pool.query(query, params);
    return true;
  } catch (err) {
    console.error(
      `[sentinel] could not save ${what}:`,
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}

export function saveHold(
  machineId: string,
  operator: string,
  hold: SentinelHoldRecord,
): Promise<boolean> {
  return save(
    "a hold",
    `insert into "${APP_SCHEMA}".sentinel_holds
       (machine_id, operator, reason_code, details, held_at)
     values ($1, $2, $3, $4, $5)
     on conflict (machine_id) do update
       set operator = excluded.operator, reason_code = excluded.reason_code,
           details = excluded.details, held_at = excluded.held_at`,
    [
      machineId,
      operator.toLowerCase(),
      hold.reasonCode,
      hold.details,
      new Date(hold.timestamp).toISOString(),
    ],
  );
}

export function deleteHold(machineId: string): Promise<boolean> {
  return save(
    "a released hold",
    `delete from "${APP_SCHEMA}".sentinel_holds where machine_id = $1`,
    [machineId],
  );
}

/** Applies an opt-in change at once in memory. Resolves to false when it could not be saved. */
export function saveOptIn(
  scope: SentinelOptInScope,
  subject: string,
  enabled: boolean,
): Promise<boolean> {
  const key = subject.toLowerCase();
  const set = scope === "machine" ? guardedMachines : guardedOperators;
  if (enabled) {
    set.add(key);
    return save(
      "an opt-in",
      `insert into "${APP_SCHEMA}".sentinel_opt_ins (scope, subject)
       values ($1, $2)
       on conflict (scope, subject) do nothing`,
      [scope, key],
    );
  }
  set.delete(key);
  return save(
    "an opt-out",
    `delete from "${APP_SCHEMA}".sentinel_opt_ins where scope = $1 and subject = $2`,
    [scope, key],
  );
}

/** Reads the saved holds and opt-ins. Throws when the database cannot be read. */
export async function loadSentinelState(): Promise<{ holds: number; optIns: number }> {
  const holds = await pool.query<{
    machine_id: string;
    reason_code: string;
    details: string;
    held_at: Date | string;
  }>(`select machine_id, reason_code, details, held_at from "${APP_SCHEMA}".sentinel_holds`);
  const optIns = await pool.query<{ scope: string; subject: string }>(
    `select scope, subject from "${APP_SCHEMA}".sentinel_opt_ins`,
  );
  for (const row of holds.rows) {
    sentinelHolds.set(row.machine_id, {
      held: true,
      reasonCode: row.reason_code as SentinelRuleCode,
      details: row.details,
      timestamp: new Date(row.held_at).getTime(),
    });
  }
  for (const row of optIns.rows) {
    (row.scope === "machine" ? guardedMachines : guardedOperators).add(row.subject);
  }
  stateAvailable = true;
  return { holds: holds.rows.length, optIns: optIns.rows.length };
}

/** Forgets the in-memory state, as a restart would. For tests. */
export function resetSentinelState(): void {
  sentinelHolds.clear();
  guardedMachines.clear();
  guardedOperators.clear();
  stateAvailable = true;
}
