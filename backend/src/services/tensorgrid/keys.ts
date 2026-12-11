/**
 * TensorGrid API keys at rest: AES-256-GCM in the database, opened only with
 * `TENSORGRID_KEY_ENCRYPTION_KEY`, which lives outside the database. The machine id is bound
 * into the ciphertext, so a row cannot be moved to another machine. Mirrors
 * `offrouter/keys.ts`, minus the push-pause bookkeeping: TensorGrid reads the machine registry
 * itself before every spend, so HEPH does not push a pause call here.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { APP_SCHEMA, pool } from "../../db/connection";
import { TensorGridError } from "./client";

export function readEncryptionKey(value = process.env.TENSORGRID_KEY_ENCRYPTION_KEY): Buffer {
  const text = value?.trim() ?? "";
  if (!/^[0-9a-fA-F]{64}$/.test(text)) {
    throw new TensorGridError(
      "NO_ENCRYPTION_KEY",
      "TENSORGRID_KEY_ENCRYPTION_KEY must be 64 hex characters.",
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
    throw new TensorGridError("KEY_UNREADABLE", "A stored TensorGrid key cannot be opened.");
  }
}

export interface KeyRecord {
  machineId: string;
  apiKey: string;
  /** TensorGrid's own id for this API key (needed to disable or revoke it by itself). */
  keyId: string;
  /** The deposit this key's credit came from, for the record. */
  depositTx: string;
  frozenDetectedAt: string | null;
  /** First call TensorGrid refused with `account_stopped` or `machine_frozen`. */
  refusedAt: string | null;
}

export function createPgKeyStore(secret = readEncryptionKey()) {
  const table = `"${APP_SCHEMA}".tensorgrid_keys`;
  return {
    /** Stores or replaces the machine's key; it starts as running. */
    async save(machineId: string, apiKey: string, keyId: string, depositTx = ""): Promise<void> {
      const id = machineId.toLowerCase();
      await pool.query(
        `insert into ${table} (machine_id, sealed_key, key_id, deposit_tx)
         values ($1, $2, $3, $4)
         on conflict (machine_id) do update set sealed_key = excluded.sealed_key,
           key_id = excluded.key_id, deposit_tx = excluded.deposit_tx,
           frozen_detected_at = null, refused_at = null, updated_at = now()`,
        [id, seal(apiKey, id, secret), keyId, depositTx.toLowerCase()],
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
        keyId: row.key_id,
        depositTx: row.deposit_tx,
        frozenDetectedAt: time(row.frozen_detected_at),
        refusedAt: time(row.refused_at),
      };
    },
    async remove(machineId: string): Promise<void> {
      await pool.query(`delete from ${table} where machine_id = $1`, [machineId.toLowerCase()]);
    },
    async markFrozenSeen(machineId: string, at: Date): Promise<void> {
      await pool.query(
        `update ${table} set frozen_detected_at = coalesce(frozen_detected_at, $2)
         where machine_id = $1`,
        [machineId.toLowerCase(), at.toISOString()],
      );
    },
    async markRefused(machineId: string, at: Date): Promise<void> {
      await pool.query(
        `update ${table} set refused_at = coalesce(refused_at, $2) where machine_id = $1`,
        [machineId.toLowerCase(), at.toISOString()],
      );
    },
    /** Only after the operator resumed from a signed-in session; nothing resumes by itself. */
    async markResumed(machineId: string): Promise<void> {
      await pool.query(
        `update ${table} set frozen_detected_at = null, refused_at = null, updated_at = now()
         where machine_id = $1`,
        [machineId.toLowerCase()],
      );
    },
  };
}
