/**
 * Postgres adapter for `PassportStore` (reads the `ponder` schema, read-only).
 * The new Passport tables (machine_events, account_session_keys, machine_agents, account_activity)
 * only exist after the indexer is re-indexed; queries that depend on them are wrapped so core data
 * still shows and the missing parts come back empty, not as errors.
 */
import type { Pool } from "pg";
import type { ActivityItem, HistoryEntry, MachineSnapshot, PassportStore } from "./passport";

const SCHEMA_RE = /^[a-z_][a-z0-9_]*$/;

function getSchema(override?: string): string {
  const schema = override ?? process.env.PONDER_SCHEMA ?? "ponder";
  if (!SCHEMA_RE.test(schema)) throw new Error("PONDER_SCHEMA is invalid");
  return schema;
}

async function optional<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

export function createPgPassportStore(
  pool: Pick<Pool, "query">,
  schemaOverride?: string,
): PassportStore {
  const PONDER = getSchema(schemaOverride);
  return {
    async getMachine(machineId) {
      const { rows } = await pool.query(
        `select m.id, m.account, m.operator, m.signer, m.attestation_hash, m.attestation_valid,
                m.tier, m.frozen, m.max_usdg_out_per_swap, m.daily_usdg_out_cap, m.policy_enabled,
                m.registered_at, m.registered_tx, m.last_active_at,
                (select count(*) from ${PONDER}.policy_violations v where v.machine_id = m.id) as violations
           from ${PONDER}.machines m where m.id = $1`,
        [machineId],
      );
      const r = rows[0];
      if (!r) return null;

      const sessionKey = await optional(async () => {
        const { rows: k } = await pool.query(
          `select session_key, valid_until, revoked from ${PONDER}.account_session_keys where id = $1`,
          [String(r.account).toLowerCase()],
        );
        const row = k[0];
        return row
          ? {
              address: row.session_key as string | null,
              validUntil: row.valid_until === null ? null : String(row.valid_until),
              revoked: Boolean(row.revoked),
            }
          : null;
      }, null);

      const agentUri = await optional(async () => {
        const { rows: a } = await pool.query(
          `select agent_uri from ${PONDER}.machine_agents where id = $1`,
          [machineId],
        );
        return (a[0]?.agent_uri as string | undefined) ?? null;
      }, null);

      const snap: MachineSnapshot = {
        machineId: r.id,
        account: String(r.account).toLowerCase(),
        operator: String(r.operator).toLowerCase(),
        signer: String(r.signer).toLowerCase(),
        attestationHash: r.attestation_hash ?? null,
        attestationValid: Boolean(r.attestation_valid),
        tier: Number(r.tier),
        frozen: Boolean(r.frozen),
        maxUsdgOutPerSwap: String(r.max_usdg_out_per_swap),
        dailyUsdgOutCap: String(r.daily_usdg_out_cap),
        policyEnabled: Boolean(r.policy_enabled),
        registeredAt: String(r.registered_at),
        registeredTx: r.registered_tx,
        lastActiveAt: r.last_active_at === null ? null : String(r.last_active_at),
        violations: Number(r.violations),
        sessionKey,
        agentUri,
      };
      return snap;
    },

    async getMachineByAccount(account) {
      return optional(async () => {
        const { rows } = await pool.query(
          `select m.id from ${PONDER}.machines m where lower(m.account) = $1 limit 1`,
          [account.toLowerCase()],
        );
        const r = rows[0];
        if (!r) return null;
        return this.getMachine(r.id);
      }, null);
    },

    async listMachines(limit = 20) {
      return optional(async () => {
        const { rows } = await pool.query(
          `select m.id, m.account, m.operator, m.signer, m.attestation_hash, m.attestation_valid,
                  m.tier, m.frozen, m.max_usdg_out_per_swap, m.daily_usdg_out_cap, m.policy_enabled,
                  m.registered_at, m.registered_tx, m.last_active_at,
                  (select count(*) from ${PONDER}.policy_violations v where v.machine_id = m.id) as violations
             from ${PONDER}.machines m
            order by m.registered_at desc
            limit $1`,
          [limit],
        );
        return rows.map((r): MachineSnapshot => ({
          machineId: r.id,
          account: String(r.account).toLowerCase(),
          operator: String(r.operator).toLowerCase(),
          signer: String(r.signer).toLowerCase(),
          attestationHash: r.attestation_hash ?? null,
          attestationValid: Boolean(r.attestation_valid),
          tier: Number(r.tier),
          frozen: Boolean(r.frozen),
          maxUsdgOutPerSwap: String(r.max_usdg_out_per_swap),
          dailyUsdgOutCap: String(r.daily_usdg_out_cap),
          policyEnabled: Boolean(r.policy_enabled),
          registeredAt: String(r.registered_at),
          registeredTx: r.registered_tx,
          lastActiveAt: r.last_active_at === null ? null : String(r.last_active_at),
          violations: Number(r.violations),
          sessionKey: null,
          agentUri: null,
        }));
      }, [] as MachineSnapshot[]);
    },

    async getHistory(machineId, limit) {
      return optional(async () => {
        const { rows } = await pool.query(
          `select kind, actor, max_usdg_out_per_swap, daily_usdg_out_cap, enabled, detail, tx_hash, block_timestamp
             from ${PONDER}.machine_events where machine_id = $1
            order by block_timestamp desc, id desc limit $2`,
          [machineId, limit],
        );
        return rows.map((r): HistoryEntry => ({
          kind: r.kind,
          actor: r.actor ?? null,
          maxUsdgOutPerSwap:
            r.max_usdg_out_per_swap === null ? null : String(r.max_usdg_out_per_swap),
          dailyUsdgOutCap: r.daily_usdg_out_cap === null ? null : String(r.daily_usdg_out_cap),
          enabled: r.enabled ?? null,
          detail: r.detail ?? null,
          txHash: r.tx_hash,
          blockTimestamp: String(r.block_timestamp),
        }));
      }, [] as HistoryEntry[]);
    },

    async getActivity(machineId, account, limit, cursor) {
      let curTs: string | null = null;
      let curId: string | null = null;
      if (cursor) {
        const [ts, ...rest] = cursor.split("|");
        if (!ts || !/^\d{1,12}$/.test(ts) || rest.length === 0) throw new Error("invalid cursor");
        curTs = ts;
        curId = rest.join("|");
      }
      // Union of several sources; sources whose tables do not exist yet are ignored (reindex not finished).
      const sources: Array<{ sql: string; params: unknown[] }> = [
        {
          sql: `select id, 'swap' as kind, block_timestamp as ts, tx_hash, usdg_out as amount, null::text as counterparty, null::text as actor, null::text as note
                  from ${PONDER}.swaps where machine_id = $1`,
          params: [machineId],
        },
        {
          sql: `select id, 'sweep' as kind, block_timestamp as ts, tx_hash, amount, destination as counterparty, null::text as actor, null::text as note
                  from ${PONDER}.sweeps where machine_id = $1`,
          params: [machineId],
        },
        {
          sql: `select id, kind, block_timestamp as ts, tx_hash, null::numeric as amount, null::text as counterparty, actor, detail as note
                  from ${PONDER}.machine_events where machine_id = $1`,
          params: [machineId],
        },
        {
          sql: `select id, kind, block_timestamp as ts, tx_hash, amount, counterparty, null::text as actor, selector as note
                  from ${PONDER}.account_activity where account = $1`,
          params: [account.toLowerCase()],
        },
      ];
      const all: ActivityItem[] = [];
      for (const src of sources) {
        const part = await optional(async () => {
          const params = [...src.params];
          let where = "";
          if (curTs !== null && curId !== null) {
            params.push(curTs, curId);
            where = ` where (ts, id collate "C") < ($${params.length - 1}::numeric, $${params.length})`;
          }
          params.push(limit);
          const { rows } = await pool.query(
            `select * from (${src.sql}) q${where} order by ts desc, id collate "C" desc limit $${params.length}`,
            params,
          );
          return rows.map((r): ActivityItem => ({
            id: r.id,
            kind: r.kind,
            timestamp: Number(r.ts),
            txHash: r.tx_hash,
            amountUsdg: r.amount === null ? null : String(r.amount),
            counterparty: r.counterparty ?? null,
            actor: r.actor ?? null,
            note: r.note ?? null,
          }));
        }, [] as ActivityItem[]);
        all.push(...part);
      }
      all.sort((a, b) => b.timestamp - a.timestamp || (a.id < b.id ? 1 : -1));
      return all.slice(0, limit);
    },
  };
}
