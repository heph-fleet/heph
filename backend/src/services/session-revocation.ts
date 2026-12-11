import { createHash } from "node:crypto";
import { APP_SCHEMA, pool } from "../db/connection";

/**
 * Session tokens are self-contained and survive restarts, so logging out has to be
 * remembered. Only a hash of each revoked token is kept, until the token would expire.
 * The list lives in memory (checked on every request) and in PostgreSQL (survives
 * restarts). It assumes a single backend instance, as deployed.
 */
const revoked = new Map<string, number>();

/** False only while a persisted list is expected but has not been read yet. */
let listAvailable = true;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Call before serving when a database is configured: sessions wait until the list is read. */
export function requireRevocationList(): void {
  listAvailable = false;
}

export function isRevocationListAvailable(): boolean {
  return listAvailable;
}

export function isSessionRevoked(token: string): boolean {
  const key = hashToken(token);
  const expiresAt = revoked.get(key);
  if (expiresAt === undefined) return false;
  if (Date.now() > expiresAt) {
    revoked.delete(key);
    return false;
  }
  return true;
}

/** Revokes at once in memory. Resolves to false when the revocation could not be saved. */
export async function revokeSession(token: string, expiresAt: number): Promise<boolean> {
  const key = hashToken(token);
  revoked.set(key, expiresAt);
  try {
    await pool.query(
      `insert into "${APP_SCHEMA}".revoked_sessions (token_hash, expires_at)
       values ($1, $2)
       on conflict (token_hash) do nothing`,
      [key, new Date(expiresAt).toISOString()],
    );
    return true;
  } catch (err) {
    console.error(
      "[auth] could not save a session revocation:",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}

/** Reads the saved list and drops expired rows. Throws when the database cannot be read. */
export async function loadRevokedSessions(): Promise<number> {
  await pool.query(`delete from "${APP_SCHEMA}".revoked_sessions where expires_at <= now()`);
  const { rows } = await pool.query<{ token_hash: string; expires_at: Date | string }>(
    `select token_hash, expires_at from "${APP_SCHEMA}".revoked_sessions`,
  );
  for (const row of rows) revoked.set(row.token_hash, new Date(row.expires_at).getTime());
  listAvailable = true;
  return rows.length;
}

/** Forgets the in-memory state, as a restart would. For tests. */
export function resetRevocationState(): void {
  revoked.clear();
  listAvailable = true;
}
