import { APP_SCHEMA, pool } from "../../db/connection";

export type SimActionKind =
  "payment" | "hijack" | "freeze" | "unfreeze" | "sentinel_freeze" | "recycle";

/**
 * `sending` is reserved before broadcast and counts against the limits, so a crash or a lost
 * receipt can never let the demo spend more than its budget.
 */
export type SimActionStatus = "sending" | "pending" | "confirmed" | "failed";

export interface SimActionRecord {
  id: number;
  kind: SimActionKind;
  status: SimActionStatus;
  amountUsdg: string;
  txHash: string | null;
  createdAt: string;
}

export interface SimStore {
  reserve(kind: SimActionKind, amountUsdg: bigint): Promise<number>;
  finish(
    id: number,
    result: { status: SimActionStatus; txHash?: string; gasWei?: bigint },
  ): Promise<void>;
  /** USDG paid by the robot and gas spent by all actions since 00:00 UTC. */
  today(): Promise<{ spentUsdg: bigint; gasWei: bigint }>;
  /** When the latest action of a kind was started, in epoch milliseconds. */
  lastAt(kind: SimActionKind): Promise<number | null>;
  recent(limit: number): Promise<SimActionRecord[]>;
  /** Sent transactions whose result is still unknown, oldest first. */
  pending(limit: number): Promise<{ id: number; txHash: string }[]>;
}

const TABLE = () => `"${APP_SCHEMA}".sim_actions`;
const DAY_START = `(date_trunc('day', now() at time zone 'UTC') at time zone 'UTC')`;

export function createPgSimStore(): SimStore {
  return {
    async reserve(kind, amountUsdg) {
      const { rows } = await pool.query<{ id: number }>(
        `insert into ${TABLE()} (kind, status, amount_usdg) values ($1, 'sending', $2) returning id`,
        [kind, amountUsdg.toString()],
      );
      return Number(rows[0].id);
    },
    async finish(id, result) {
      await pool.query(
        `update ${TABLE()} set status = $2, tx_hash = $3, gas_wei = $4 where id = $1`,
        [id, result.status, result.txHash ?? null, (result.gasWei ?? 0n).toString()],
      );
    },
    async today() {
      const { rows } = await pool.query<{ spent: string; gas: string }>(
        `select
           coalesce(sum(amount_usdg) filter (where kind = 'payment' and status <> 'failed'), 0) as spent,
           coalesce(sum(gas_wei), 0) as gas
         from ${TABLE()} where created_at >= ${DAY_START}`,
      );
      return { spentUsdg: BigInt(rows[0]?.spent ?? 0), gasWei: BigInt(rows[0]?.gas ?? 0) };
    },
    async lastAt(kind) {
      const { rows } = await pool.query<{ created_at: Date | string }>(
        `select created_at from ${TABLE()}
          where kind = $1 and status <> 'failed' order by created_at desc limit 1`,
        [kind],
      );
      return rows[0] ? new Date(rows[0].created_at).getTime() : null;
    },
    async pending(limit) {
      const { rows } = await pool.query<{ id: number; tx_hash: string }>(
        `select id, tx_hash from ${TABLE()}
          where status = 'pending' and tx_hash is not null order by id limit $1`,
        [limit],
      );
      return rows.map((r) => ({ id: Number(r.id), txHash: r.tx_hash }));
    },
    async recent(limit) {
      const { rows } = await pool.query(
        `select id, kind, status, amount_usdg, tx_hash, created_at from ${TABLE()}
          where tx_hash is not null order by created_at desc, id desc limit $1`,
        [limit],
      );
      return rows.map((r) => ({
        id: Number(r.id),
        kind: r.kind as SimActionKind,
        status: r.status as SimActionStatus,
        amountUsdg: String(r.amount_usdg),
        txHash: r.tx_hash,
        createdAt: new Date(r.created_at).toISOString(),
      }));
    },
  };
}
