import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";

const APP_SCHEMA = process.env.DATABASE_SCHEMA ?? "app";
const PONDER_SCHEMA = process.env.PONDER_SCHEMA ?? "ponder";

// The schema name is interpolated into SQL text (identifiers cannot be bound as
// parameters), so it must be a plain lowercase identifier. Fail fast otherwise.
if (!/^[a-z_][a-z0-9_]*$/.test(PONDER_SCHEMA)) {
  throw new Error(`PONDER_SCHEMA is invalid: "${PONDER_SCHEMA}"`);
}

/**
 * Quoted, validated indexer schema for SQL templates, e.g. `from ${PONDER_SQL}.machines`.
 * The indexer (Ponder) writes into the schema named by `PONDER_SCHEMA` (Railway production
 * uses `public`; Ponder 0.7.17 creates its tables there). Never hardcode `ponder.` in queries.
 */
export const PONDER_SQL = `"${PONDER_SCHEMA}"`;

/**
 * Keeps the process alive when a connection drops. `pg` reports it as an `error` event, and an
 * unheard `error` event stops the process. The pool discards the broken connection and opens a
 * new one on the next query; a query that was running fails and is handled by its caller.
 */
export function guardPool(target: Pool, label: string): Pool {
  // Idle connections report to the pool.
  target.on("error", (error) => {
    console.error(`[DB] ${label}: a database connection was lost: ${error.message}`);
  });
  // Checked out connections (transactions, locks) report to the client itself.
  target.on("connect", (client) => {
    client.on("error", () => {});
  });
  return target;
}

/**
 * `search_path` points to the `app` schema so queries without a prefix still
 * stay in the backend-owned schema. Indexer tables are always accessed with the
 * `PONDER_SQL` prefix and read-only.
 */
export const pool = guardPool(
  new Pool({
    connectionString:
      process.env.DATABASE_URL ?? "postgres://heph:heph_local_dev@localhost:5433/heph",
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: "heph-backend",
    options: `-c search_path=${APP_SCHEMA},public`,
  }),
  "backend",
);

/**
 * Dedicated least-privilege pool factory for the standalone Memory Writer process.
 * Uses MEMORY_WRITER_DATABASE_URL in production so DB permissions are restricted to memory tables only.
 */
export function createMemoryWriterPool(): Pool {
  return guardPool(
    new Pool({
      connectionString:
        process.env.MEMORY_WRITER_DATABASE_URL ??
        process.env.DATABASE_URL ??
        "postgres://heph:heph_local_dev@localhost:5433/heph",
      max: Number(process.env.MEMORY_WRITER_POOL_MAX ?? 5),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      application_name: "heph-memory-writer",
      options: `-c search_path=${APP_SCHEMA},public`,
    }),
    "memory writer",
  );
}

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

const SCHEMA_LOCK = "heph:ensure-schemas";

/**
 * Creates the backend tables. The backend and the Memory Writer both call this when the
 * container starts, so an advisory lock lets only one of them change the schema at a time.
 */
export async function ensureSchemas(): Promise<void> {
  const client = await pool.connect();
  let unlocked = false;
  try {
    await client.query("select pg_advisory_lock(hashtext($1))", [SCHEMA_LOCK]);
    try {
      await createSchemaObjects(client);
    } finally {
      await client.query("select pg_advisory_unlock(hashtext($1))", [SCHEMA_LOCK]);
      unlocked = true;
    }
  } finally {
    // A connection that may still hold the lock is closed instead of reused.
    client.release(!unlocked);
  }
}

async function createSchemaObjects(client: PoolClient): Promise<void> {
  await client.query(`create schema if not exists "${APP_SCHEMA}"`);
  await client.query(`
    create table if not exists "${APP_SCHEMA}".revoked_sessions (
      token_hash text primary key,
      expires_at timestamptz not null,
      revoked_at timestamptz not null default now()
    );
  `);
  await client.query(`
    create table if not exists "${APP_SCHEMA}".sim_actions (
      id serial primary key,
      kind text not null,
      status text not null,
      amount_usdg numeric(30, 0) not null default 0,
      gas_wei numeric(30, 0) not null default 0,
      tx_hash text,
      created_at timestamptz not null default now()
    );
    create index if not exists sim_actions_created_idx
      on "${APP_SCHEMA}".sim_actions (created_at desc);
  `);
  await client.query(`
    create table if not exists "${APP_SCHEMA}".sentinel_holds (
      machine_id text primary key,
      operator text not null,
      reason_code text not null,
      details text not null,
      held_at timestamptz not null default now()
    );
  `);
  await client.query(`
    create table if not exists "${APP_SCHEMA}".sentinel_opt_ins (
      scope text not null,
      subject text not null,
      created_at timestamptz not null default now(),
      primary key (scope, subject)
    );
  `);
  await client.query(`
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

    -- Cleanup legacy mock test hashes from facilitator_settlements so onchain activity stream only contains verified mainnet transactions
    delete from "${APP_SCHEMA}".facilitator_settlements
     where status = 'settled'
       and (tx_hash is null or tx_hash in (
         '0x22b5206e2a519b94732b0471901f434f17c2c8d7a8b477fd7cf6b6b6005bc9b0',
         '0x0353cb65199b0cd5548a1052e575f9e5c1d563d4ca3c401661a1a0df61d66620',
         '0xd20a9c209bb7589043ac907811e3a80593168f1f573b1b3c81406cf17c150dd8',
         '0x9cb9409de01c38167976bd779f6d5b8e925f53ade646cff588d4c31eee055539',
         '0x325c106587ed3e9da499c7809aff43607a0e91cc1319a47557885392dac698aa',
         '0x8604fe8cc62e54f4b6e4222f686b8f9f980dad7e53c9a5a4533c19a8b035fa7d',
         '0x21dcd39eb414f22d4e3c02f1c37b3899ca5c0ba61730d85307c4c1fb217ebf95',
         '0x2cbe0f434692c3e7d68c50290934f2dec6665666c0805270f028b5a1a897bd03',
         '0xb511dc21d42aaf18e6c44ad970999f6e5ccbcf342bb410ac63c8330f662eba38',
         '0xee4c054b2183c837f5db537836451d6bda4aeb2d50c9c8cd9c6b1b0d2d06d9f1',
         '0xc4ff43fc9319210e1eacc9fe08805163f767517c03ad533e77c45ed3abe44f54',
         '0xedbeea709da40983cc7da589a4a913a50c0e7fc103997557302536c78499822a',
         '0x55aa66bb77cc88dd99ee00ff11aa22bb33cc44dd55ee66ff77aa88bb99cc00dd'
       ));

    create table if not exists "${APP_SCHEMA}".pilot_applications (
      id serial primary key,
      operator_name text not null,
      machine_type text not null,
      device_count integer not null,
      email text not null,
      status text not null default 'new',
      created_at timestamptz not null default now()
    );

    create table if not exists "${APP_SCHEMA}".campaign_submissions (
      id serial primary key,
      tier text not null,
      machine_id text not null,
      operator_wallet text not null,
      payout_wallet text not null,
      name text not null,
      email text not null,
      is_student boolean not null default false,
      x_handle text not null,
      video_url text,
      machine_type text,
      machine_description text,
      show_public boolean not null default false,
      status text not null default 'pending',
      rejection_reason text,
      payout_tx_hash text,
      registration_tx_hash text,
      queue_position integer not null default 1,
      submitted_at timestamptz not null default now(),
      reviewed_at timestamptz,
      paid_at timestamptz
    );

    create unique index if not exists campaign_machine_idx
      on "${APP_SCHEMA}".campaign_submissions (lower(machine_id));
    create unique index if not exists campaign_operator_idx
      on "${APP_SCHEMA}".campaign_submissions (lower(operator_wallet));
    create unique index if not exists campaign_email_idx
      on "${APP_SCHEMA}".campaign_submissions (lower(email));
    create unique index if not exists campaign_x_handle_idx
      on "${APP_SCHEMA}".campaign_submissions (lower(x_handle));
    create unique index if not exists campaign_payout_idx
      on "${APP_SCHEMA}".campaign_submissions (lower(payout_wallet));
    create index if not exists campaign_tier_status_idx
      on "${APP_SCHEMA}".campaign_submissions (tier, status, submitted_at);

    create table if not exists "${APP_SCHEMA}".fleet_settings (
      operator text primary key,
      email text,
      email_verified boolean not null default false,
      verification_token text,
      notify_freeze boolean not null default true,
      notify_cap_exceeded boolean not null default true,
      notify_cap_warning_80 boolean not null default true,
      notify_low_balance boolean not null default true,
      low_balance_threshold_usdg text not null default '10.00',
      notify_low_gas boolean not null default true,
      notify_sweep_success boolean not null default false,
      notify_policy_change boolean not null default true,
      guardians jsonb not null default '[]'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );

    create table if not exists "${APP_SCHEMA}".sentinel_rules (
      id text primary key,
      machine_id text not null,
      operator text not null,
      rule_code text not null,
      enabled boolean not null default true,
      mode text not null default 'freeze',
      threshold jsonb not null default '{}'::jsonb,
      cooldown_until timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create index if not exists sentinel_rules_machine_idx
      on "${APP_SCHEMA}".sentinel_rules (lower(machine_id));

    create table if not exists "${APP_SCHEMA}".sentinel_logs (
      id text primary key,
      machine_id text not null,
      operator text not null,
      rule_code text not null,
      action_taken text not null,
      details text not null,
      evidence_payload jsonb not null default '{}'::jsonb,
      tx_hash text,
      created_at timestamptz not null default now()
    );
    create index if not exists sentinel_logs_machine_idx
      on "${APP_SCHEMA}".sentinel_logs (lower(machine_id), created_at desc);

    create table if not exists "${APP_SCHEMA}".partner_submissions (
      id serial primary key,
      submission_number text not null unique,
      project_name text not null,
      category text not null,
      hardware_or_simulator text not null,
      machine_id text not null,
      tx_hash_freeze text not null,
      tx_hash_unfreeze text not null,
      tx_hash_payment_pre text not null,
      tx_hash_payment_post text not null,
      video_url text not null,
      payout_wallet text not null,
      contact text not null,
      show_public boolean not null default false,
      agreed_rules boolean not null default true,
      temp_code text not null,
      status text not null default 'received',
      auto_check_passed boolean not null default false,
      auto_check_details jsonb not null default '{}'::jsonb,
      rejection_reason text,
      reward_amount_usdg numeric(10, 2) not null default 0,
      payout_tx_hash text,
      submitted_at timestamptz not null default now(),
      reviewed_at timestamptz,
      paid_at timestamptz
    );
    alter table "${APP_SCHEMA}".partner_submissions
      add column if not exists participant_wallet text,
      add column if not exists review_checklist jsonb;
    -- A failed or rejected entry claims nothing, so it can be fixed and sent again.
    drop index if exists "${APP_SCHEMA}".partner_machine_idx;
    create unique index if not exists partner_machine_live_idx
      on "${APP_SCHEMA}".partner_submissions (lower(machine_id))
      where status not in ('auto_checks_failed', 'rejected');
    drop index if exists "${APP_SCHEMA}".partner_tx_freeze_idx;
    create unique index if not exists partner_tx_freeze_live_idx
      on "${APP_SCHEMA}".partner_submissions (lower(tx_hash_freeze))
      where status not in ('auto_checks_failed', 'rejected');
    drop index if exists "${APP_SCHEMA}".partner_tx_unfreeze_idx;
    create unique index if not exists partner_tx_unfreeze_live_idx
      on "${APP_SCHEMA}".partner_submissions (lower(tx_hash_unfreeze))
      where status not in ('auto_checks_failed', 'rejected');
    drop index if exists "${APP_SCHEMA}".partner_tx_pay_pre_idx;
    create unique index if not exists partner_tx_pay_pre_live_idx
      on "${APP_SCHEMA}".partner_submissions (lower(tx_hash_payment_pre))
      where status not in ('auto_checks_failed', 'rejected');
    drop index if exists "${APP_SCHEMA}".partner_tx_pay_post_idx;
    create unique index if not exists partner_tx_pay_post_live_idx
      on "${APP_SCHEMA}".partner_submissions (lower(tx_hash_payment_post))
      where status not in ('auto_checks_failed', 'rejected');
    create index if not exists partner_status_idx
      on "${APP_SCHEMA}".partner_submissions (status, submitted_at);

    create table if not exists "${APP_SCHEMA}".partner_temp_codes (
      code text primary key,
      wallet text not null,
      created_at timestamptz not null default now(),
      expires_at timestamptz not null,
      used boolean not null default false
    );
    create index if not exists partner_temp_wallet_idx
      on "${APP_SCHEMA}".partner_temp_codes (lower(wallet), expires_at);

    create table if not exists "${APP_SCHEMA}".partner_notify_subscribers (
      id serial primary key,
      email text not null unique,
      created_at timestamptz not null default now()
    );

    -- OffRouter POC: API keys, encrypted by the backend before they reach the database.
    create table if not exists "${APP_SCHEMA}".offrouter_keys (
      machine_id text primary key,
      sealed_key text not null,
      frozen_detected_at timestamptz,
      paused_at timestamptz,
      updated_at timestamptz not null default now()
    );
    alter table "${APP_SCHEMA}".offrouter_keys
      add column if not exists claim_tx text not null default '',
      add column if not exists credited_units bigint not null default 0,
      add column if not exists refused_at timestamptz;

    -- Every time HEPH paused a machine's key after a freeze. Appended once, never rewritten, so a
    -- later resume does not erase it.
    create table if not exists "${APP_SCHEMA}".offrouter_pauses (
      id serial primary key,
      machine_id text not null,
      detected_at timestamptz not null,
      paused_at timestamptz not null,
      created_at timestamptz not null default now()
    );
    create index if not exists offrouter_pauses_machine_idx
      on "${APP_SCHEMA}".offrouter_pauses (machine_id, paused_at desc);

    -- TensorGrid POC: API keys, encrypted by the backend before they reach the database.
    -- TensorGrid itself reads the machine registry before every spend, so there is no
    -- equivalent of offrouter_pauses here: HEPH never pushes a pause call to it.
    create table if not exists "${APP_SCHEMA}".tensorgrid_keys (
      machine_id text primary key,
      sealed_key text not null,
      key_id text not null default '',
      deposit_tx text not null default '',
      frozen_detected_at timestamptz,
      refused_at timestamptz,
      updated_at timestamptz not null default now()
    );

    -- Bazaar: vendor applications, read by the team only.
    create table if not exists "${APP_SCHEMA}".bazaar_applications (
      id text primary key,
      application jsonb not null,
      created_at timestamptz not null default now()
    );

    -- HEPH v1.6 Anamnesis: Strictly Append-Only Machine Memory Tables
    create table if not exists "${APP_SCHEMA}".memory_records (
      id text primary key,
      version integer not null default 1,
      machine_id text not null,
      seq integer not null check (seq >= 1),
      prev_hash text not null,
      record_hash text not null,
      timestamp integer not null,
      type integer not null,
      type_name text not null,
      evidence integer not null default 1,
      source_ref text not null,
      payload_hash text not null,
      summary text not null,
      tx_hash text,
      log_index integer,
      block_number integer,
      created_at timestamptz not null default now()
    );
    create unique index if not exists memory_records_machine_seq_idx
      on "${APP_SCHEMA}".memory_records (machine_id, seq);
    -- One on-chain log can be a record on each machine it concerns (a Hire job has two), so a
    -- record is unique per machine and source, not per source. The new index is made before the
    -- old one is dropped, so uniqueness is never missing.
    create unique index if not exists memory_records_machine_source_ref_idx
      on "${APP_SCHEMA}".memory_records (machine_id, source_ref);
    drop index if exists "${APP_SCHEMA}".memory_records_source_ref_idx;
    create index if not exists memory_records_machine_ts_idx
      on "${APP_SCHEMA}".memory_records (machine_id, timestamp desc);

    create table if not exists "${APP_SCHEMA}".memory_salts (
      record_id text primary key references "${APP_SCHEMA}".memory_records(id),
      canonical_payload text,
      salt text,
      is_public boolean not null default true,
      shredded boolean not null default false,
      shredded_at timestamptz
    );

    create table if not exists "${APP_SCHEMA}".memory_epochs (
      epoch integer primary key,
      root text not null,
      prev_root text not null,
      machine_count integer not null,
      record_count integer not null,
      urgent boolean not null default false,
      status text not null default 'Recorded',
      tx_hash text,
      block_number integer,
      gas_used text,
      gas_cost_usd text,
      anchored_at timestamptz,
      l1_posted_at timestamptz,
      finalized_at timestamptz,
      retry_count integer not null default 0,
      last_error text,
      archive_cid text,
      created_at timestamptz not null default now()
    );

    create table if not exists "${APP_SCHEMA}".memory_machine_epochs (
      id text primary key,
      epoch integer not null references "${APP_SCHEMA}".memory_epochs(epoch),
      machine_id text not null,
      from_seq integer not null,
      to_seq integer not null,
      machine_root text not null,
      last_record_hash text not null,
      machine_proof jsonb not null default '[]'::jsonb,
      record_proofs jsonb not null default '{}'::jsonb
    );
    create unique index if not exists memory_machine_epochs_machine_epoch_idx
      on "${APP_SCHEMA}".memory_machine_epochs (machine_id, epoch);

    create table if not exists "${APP_SCHEMA}".memory_outbox (
      id text primary key,
      machine_id text not null,
      event_type integer not null,
      event_name text not null,
      source_ref text not null,
      event_timestamp integer not null,
      payload jsonb not null default '{}'::jsonb,
      summary text not null,
      tx_hash text,
      processed_at timestamptz,
      created_at timestamptz not null default now()
    );
    create unique index if not exists memory_outbox_source_ref_idx
      on "${APP_SCHEMA}".memory_outbox (source_ref);
    create index if not exists memory_outbox_pending_idx
      on "${APP_SCHEMA}".memory_outbox (processed_at, event_timestamp asc)
      where processed_at is null;

    create table if not exists "${APP_SCHEMA}".memory_writer_cursors (
      cursor_key text primary key,
      block_number integer not null default 0,
      updated_at timestamptz not null default now()
    );

    -- Histor (v1.7): witness keys registered by operators; at most one active key per machine.
    create table if not exists "${APP_SCHEMA}".histor_witness_keys (
      id text primary key,
      machine_id text not null,
      witness_address text not null,
      status text not null default 'active' check (status in ('active', 'revoked')),
      registered_tx text not null,
      registered_block integer,
      registered_at integer not null,
      revoked_tx text,
      revoked_at integer,
      created_at timestamptz not null default now()
    );
    create unique index if not exists histor_witness_keys_active_idx
      on "${APP_SCHEMA}".histor_witness_keys (machine_id) where status = 'active';

    -- Last accepted witnessSeq per machine. Kept across key rotation so old statements cannot replay.
    create table if not exists "${APP_SCHEMA}".histor_witness_state (
      machine_id text primary key,
      last_witness_seq integer not null default 0 check (last_witness_seq >= 0),
      updated_at timestamptz not null default now()
    );

    create or replace function "${APP_SCHEMA}".prevent_memory_record_mutation()
    returns trigger as $$
    begin
      raise exception '${APP_SCHEMA}.memory_records is strictly append-only; % is forbidden', tg_op;
    end;
    $$ language plpgsql;

    do $$
    begin
      if not exists (
        select 1 from pg_trigger
        where tgname = 'trg_memory_records_append_only'
          and tgrelid = '"${APP_SCHEMA}".memory_records'::regclass
      ) then
        create trigger trg_memory_records_append_only
        before update or delete on "${APP_SCHEMA}".memory_records
        for each row execute function "${APP_SCHEMA}".prevent_memory_record_mutation();
      end if;
    end $$;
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
