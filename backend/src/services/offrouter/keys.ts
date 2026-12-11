/**
 * OffRouter API keys at rest: AES-256-GCM in the database, opened only with
 * `OFFROUTER_KEY_ENCRYPTION_KEY`, which lives outside the database. The machine id is bound
 * into the ciphertext, so a row cannot be moved to another machine.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { APP_SCHEMA, pool } from "../../db/connection";
import { OffRouterError } from "./client";

export function readEncryptionKey(value = process.env.OFFROUTER_KEY_ENCRYPTION_KEY): Buffer {
  const text = value?.trim() ?? "";
  if (!/^[0-9a-fA-F]{64}$/.test(text)) {
    throw new OffRouterError(
      "NO_ENCRYPTION_KEY",
      "OFFROUTER_KEY_ENCRYPTION_KEY must be 64 hex characters.",
    );
  }
  return Buffer.from(text, "hex");
}

export function seal(secret: string, machineId: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(machineId.toLowerCase()));
  const body = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), body]
    .map((part) => (typeof part === "string" ? part : part.toString("base64url")))
    .join(".");
}

export function open(sealed: string, machineId: string, key: Buffer): string {
  const [version, iv, tag, body] = sealed.split(".");
  try {
    if (version !== "v1") throw new Error("version");
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    decipher.setAAD(Buffer.from(machineId.toLowerCase()));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(body, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new OffRouterError("KEY_UNREADABLE", "A stored OffRouter key cannot be opened.");
  }
}

export interface StoredKey {
  machineId: string;
  apiKey: string;
  pausedAt: string | null;
}

export interface KeyStore {
  /** Keys that may still spend and therefore must be paused on a freeze. */
  list(): Promise<StoredKey[]>;
  markPaused(machineId: string, detectedAt: Date, pausedAt: Date): Promise<void>;
}

export interface KeyRecord extends StoredKey {
  /** The transfer the key was created from. */
  claimTx: string;
  /** USDG units credited to this key through HEPH. */
  creditedUnits: bigint;
  frozenDetectedAt: string | null;
  /** First call the paused key refused. */
  refusedAt: string | null;
}

export function createPgKeyStore(secret = readEncryptionKey()) {
  const table = `"${APP_SCHEMA}".offrouter_keys`;
  return {
    /** Stores or replaces the machine's key; it starts as running. */
    async save(machineId: string, apiKey: string, claimTx = "", units = 0n): Promise<void> {
      const id = machineId.toLowerCase();
      await pool.query(
        `insert into ${table} (machine_id, sealed_key, claim_tx, credited_units)
         values ($1, $2, $3, $4)
         on conflict (machine_id) do update set sealed_key = excluded.sealed_key,
           claim_tx = excluded.claim_tx, credited_units = excluded.credited_units,
           frozen_detected_at = null, paused_at = null, refused_at = null, updated_at = now()`,
        [id, seal(apiKey, id, secret), claimTx.toLowerCase(), units.toString()],
      );
    },
    async get(machineId: string): Promise<KeyRecord | null> {
      const id = machineId.toLowerCase();
      const { rows } = await pool.query(`select * from ${table} where machine_id = $1`, [id]);
      const row = rows[0];
      if (!row) return null;
      const time = (value: Date | null) => value?.toISOString() ?? null;
      return {
        machineId: id,
        apiKey: open(row.sealed_key, id, secret),
        claimTx: row.claim_tx,
        creditedUnits: BigInt(row.credited_units),
        frozenDetectedAt: time(row.frozen_detected_at),
        pausedAt: time(row.paused_at),
        refusedAt: time(row.refused_at),
      };
    },
    /** Forgets a key that OffRouter has closed. */
    async remove(machineId: string): Promise<void> {
      await pool.query(`delete from ${table} where machine_id = $1`, [machineId.toLowerCase()]);
    },
    async addCredit(machineId: string, units: bigint): Promise<void> {
      await pool.query(
        `update ${table} set credited_units = credited_units + $2, updated_at = now()
         where machine_id = $1`,
        [machineId.toLowerCase(), units.toString()],
      );
    },
    async markRefused(machineId: string, at: Date): Promise<void> {
      await pool.query(
        `update ${table} set refused_at = coalesce(refused_at, $2) where machine_id = $1`,
        [machineId.toLowerCase(), at.toISOString()],
      );
    },
    async list(): Promise<StoredKey[]> {
      const { rows } = await pool.query<{
        machine_id: string;
        sealed_key: string;
        paused_at: string | null;
      }>(`select machine_id, sealed_key, paused_at from ${table}`);
      // One unreadable row must not leave the other machines unguarded.
      return rows.flatMap((row) => {
        try {
          const apiKey = open(row.sealed_key, row.machine_id, secret);
          return [{ machineId: row.machine_id, apiKey, pausedAt: row.paused_at }];
        } catch {
          console.error(`[ALERT:HIGH] [offrouter] the key of ${row.machine_id} cannot be opened`);
          return [];
        }
      });
    },
    async markPaused(machineId: string, detectedAt: Date, pausedAt: Date): Promise<void> {
      // One statement: the key is marked and the pause is logged together, or neither is.
      await pool.query(
        `with updated as (
           update ${table} set frozen_detected_at = $2, paused_at = $3, updated_at = now()
           where machine_id = $1 returning machine_id
         )
         insert into "${APP_SCHEMA}".offrouter_pauses (machine_id, detected_at, paused_at)
         select machine_id, $2, $3 from updated`,
        [machineId.toLowerCase(), detectedAt.toISOString(), pausedAt.toISOString()],
      );
    },
    /** Only after the operator resumed the key; nothing resumes by itself. */
    async markResumed(machineId: string): Promise<void> {
      await pool.query(
        `update ${table} set frozen_detected_at = null, paused_at = null, refused_at = null,
           updated_at = now() where machine_id = $1`,
        [machineId.toLowerCase()],
      );
    },
  };
}
