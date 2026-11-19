import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const APP_SCHEMA = process.env.DATABASE_SCHEMA ?? "app";
const PONDER_SCHEMA = process.env.PONDER_SCHEMA ?? "ponder";

/**
 * `search_path` points to the `app` schema so queries without a prefix still
 * stay in the backend-owned schema. Indexer tables are always accessed with the
 * `ponder.` prefix and read-only.
 */
export const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ?? "postgres://heph:heph_local_dev@localhost:5433/heph",
  max: Number(process.env.DATABASE_POOL_MAX ?? 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  application_name: "heph-backend",
  options: `-c search_path=${APP_SCHEMA},public`,
});

export const db = drizzle(pool);

export type DatabaseStatus = {
  ok: boolean;
  latencyMs: number;
  schemas: {
    app: boolean;
    ponder: boolean;
  };
  error?: string;
};

export async function ensureSchemas(): Promise<void> {
  await pool.query(`create schema if not exists "${APP_SCHEMA}"`);
  await pool.query(`
    create table if not exists "${APP_SCHEMA}".fleet_subscriptions (
      operator text primary key,
      plan text not null default 'free',
      max_machines integer not null default 5,
      monthly_quota_usdg text not null default '100.00',
      features jsonb not null default '[]'::jsonb,
      renews_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create table if not exists "${APP_SCHEMA}".facilitator_settlements (
      id text primary key,
      machine_id text not null,
      nonce text not null,
      recipient text not null,
      amount text not null,
      rail text not null,
      tx_hash text,
      status text not null default 'settled',
      created_at timestamptz not null default now()
    );
    create unique index if not exists settlements_machine_nonce_idx
      on "${APP_SCHEMA}".facilitator_settlements (machine_id, nonce);
    create table if not exists "${APP_SCHEMA}".pilot_applications (
      id serial primary key,
      operator_name text not null,
      machine_type text not null,
      device_count integer not null,
      email text not null,
      status text not null default 'new',
      created_at timestamptz not null default now()
    );
  `);
}

export async function checkDatabase(): Promise<DatabaseStatus> {
  const startedAt = Date.now();

  try {
    await pool.query("select 1");

    const { rows } = await pool.query<{ schema_name: string }>(
      "select schema_name from information_schema.schemata where schema_name = any($1::text[])",
      [[APP_SCHEMA, PONDER_SCHEMA]],
    );
    const found = new Set(rows.map((row) => row.schema_name));
    const schemas = {
      app: found.has(APP_SCHEMA),
      ponder: found.has(PONDER_SCHEMA),
    };
    const requirePonder = process.env.RUN_INDEXER === "true";

    return {
      ok: schemas.app && (!requirePonder || schemas.ponder),
      latencyMs: Date.now() - startedAt,
      schemas,
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      schemas: { app: false, ponder: false },
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function closeDatabase(): Promise<void> {
  await pool.end();
}

export { APP_SCHEMA, PONDER_SCHEMA };
