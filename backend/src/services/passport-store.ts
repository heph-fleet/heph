/**
 * Postgres adapter for `PassportStore` (reads the `ponder` schema, read-only).
 * The new Passport tables (machine_events, account_session_keys, machine_agents, account_activity)
 * only exist after the indexer is re-indexed; queries that depend on them are wrapped so core data
 * still shows and the missing parts come back empty, not as errors.
 */
import type { Pool } from "pg";
import type { ActivityItem, HistoryEntry, MachineSnapshot, PassportStore } from "./passport";
import { excludeSimSql } from "./sim/identity";

const SCHEMA_RE = /^[a-z_][a-z0-9_]*$/;

function getSchema(override?: string): string {
  const schema = override ?? process.env.PONDER_SCHEMA ?? "ponder";
  if (!SCHEMA_RE.test(schema)) throw new Error("PONDER_SCHEMA is invalid");
  return schema;
}

function getAppSchema(): string {
  const schema = process.env.DATABASE_SCHEMA ?? process.env.APP_SCHEMA ?? "app";
  if (!SCHEMA_RE.test(schema)) throw new Error("APP_SCHEMA is invalid");
  return schema;
}

function formatUsdgPlain(raw: string | null): string {
  if (!raw || !/^\d+$/.test(raw)) return "USDG";
  const v = BigInt(raw);
  const whole = v / 1_000_000n;
  const cents = (v % 1_000_000n) / 10_000n;
  return `${whole}.${cents.toString().padStart(2, "0")} USDG`;
}

function resolveEntityLabel(val: string | null): string {
  if (!val) return "Unknown";
  const lower = val.toLowerCase();
  if (
    lower === "0x8e358e4b9135b99e501ba38391076293e7f2457d" ||
    lower === "0x4af66fd69d3953f6e8c829f0c2d4e3f01dc5ad8c4c359297aa2dc6f2be9e6d4e"
  ) {
    return "HEPH-REF-002";
  }
  if (
    lower === "0x5f1d9b02222b3aa48ec81aeb32bf4109ee7f4175" ||
    lower === "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e"
  ) {
    return "HEPH-REF-001";
  }
  if (lower === "0x03335fa3fc66d354bb2a96cb77212b43ad5e8cdd00106c9ab6bfe2118304cf1e") {
    return "HEPH-REF-003";
  }
  return val.length > 14 ? `${val.slice(0, 6)}…${val.slice(-4)}` : val;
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
  const APP = getAppSchema();
  return {
    async getTodaySettledUsdg(machineId: string): Promise<bigint> {
      return optional(async () => {
        const { rows } = await pool.query(
          `select coalesce(sum(amount::numeric), 0) as total
             from ${APP}.facilitator_settlements
            where lower(machine_id) = lower($1)
              and status = 'settled'
              and created_at >= date_trunc('day', timezone('UTC', now()))`,
          [machineId],
        );
        const total = rows[0]?.total ?? "0";
        return BigInt(Math.floor(Number(total) || 0));
      }, 0n);
    },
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
            where ${excludeSimSql("m.id")}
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
        {
          sql: `select id, 'payment_sent' as kind, extract(epoch from created_at)::bigint as ts, coalesce(tx_hash, '0x0000000000000000000000000000000000000000000000000000000000000000') as tx_hash, amount::numeric as amount, recipient as counterparty, null::text as actor, null::text as note
                  from ${APP}.facilitator_settlements
                 where lower(machine_id) = lower($1)
                   and status = 'settled'`,
          params: [machineId],
        },
        {
          sql: `select id, 'payment_blocked' as kind, extract(epoch from created_at)::bigint as ts, coalesce(tx_hash, '0x0000000000000000000000000000000000000000000000000000000000000000') as tx_hash, amount::numeric as amount, recipient as counterparty, null::text as actor, 'Blocked by cap' as note
                  from ${APP}.facilitator_settlements
                 where lower(machine_id) = lower($1)
                   and status = 'blocked_by_cap'`,
          params: [machineId],
        },
        {
          sql: `select id, 'payment_received' as kind, extract(epoch from created_at)::bigint as ts, coalesce(tx_hash, '0x0000000000000000000000000000000000000000000000000000000000000000') as tx_hash, amount::numeric as amount, machine_id as counterparty, null::text as actor, null::text as note
                  from ${APP}.facilitator_settlements
                 where lower(recipient) = lower($1)
                   and status = 'settled'`,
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
          return rows.map((r): ActivityItem => {
            let note = r.note ?? null;
            if (r.kind === "payment_sent") {
              const cpName = resolveEntityLabel(r.counterparty);
              note = `Paid ${formatUsdgPlain(r.amount !== null ? String(r.amount) : null)} to ${cpName}`;
            } else if (r.kind === "payment_received") {
              const cpName = resolveEntityLabel(r.counterparty);
              note = `Received ${formatUsdgPlain(r.amount !== null ? String(r.amount) : null)} from ${cpName}`;
            } else if (r.kind === "payment_blocked") {
              note = "Blocked by cap";
            }
            return {
              id: r.id,
              kind: r.kind,
              timestamp: Number(r.ts),
              txHash: r.tx_hash,
              amountUsdg: r.amount === null ? null : String(r.amount),
              counterparty: r.counterparty ?? null,
              actor: r.actor ?? null,
              note,
            };
          });
        }, [] as ActivityItem[]);
        all.push(...part);
      }

      // Deduplicate: if an onchain account_activity exists with the same tx_hash, suppress generic account call/transfer
      const paymentTxHashes = new Set(
        all
          .filter(
            (item) =>
              (item.kind === "payment_sent" || item.kind === "payment_received") &&
              item.txHash &&
              item.txHash !== "0x0000000000000000000000000000000000000000000000000000000000000000",
          )
          .map((item) => item.txHash.toLowerCase()),
      );

      const deduplicated = all.filter((item) => {
        if (
          (item.kind === "call" || item.kind === "usdg_transfer") &&
          item.txHash &&
          paymentTxHashes.has(item.txHash.toLowerCase())
        ) {
          return false;
        }
        return true;
      });

      deduplicated.sort((a, b) => b.timestamp - a.timestamp || (a.id < b.id ? 1 : -1));
      return deduplicated.slice(0, limit);
    },
  };
}
