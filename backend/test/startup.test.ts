import { afterEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ensureSchemas, pool } from "../src/db/connection";
import { retryUntilDone } from "../src/services/startup";

describe("Startup", () => {
  const originalConnect = pool.connect.bind(pool);
  const originalError = console.error;
  afterEach(() => {
    (pool as unknown as { connect: unknown }).connect = originalConnect;
    console.error = originalError;
  });

  /** A database connection that records its statements and can fail on one of them. */
  function fakeConnection(failOn?: string) {
    const statements: string[] = [];
    const released: unknown[] = [];
    (pool as unknown as { connect: unknown }).connect = async () => ({
      query: async (text: string) => {
        statements.push(text);
        if (failOn && text.includes(failOn)) throw new Error("deadlock detected");
        return { rows: [], rowCount: 0 };
      },
      release: (destroy?: boolean) => released.push(destroy),
    });
    return { statements, released };
  }

  it("repeats a failed step until it succeeds", async () => {
    const messages: string[] = [];
    console.error = (...args: unknown[]) => messages.push(args.join(" "));
    let attempts = 0;
    await retryUntilDone(
      "prepare the database schema",
      async () => {
        if (++attempts < 3) throw new Error("deadlock detected");
      },
      1,
    );
    expect(attempts).toBe(3);
    expect(messages).toEqual([
      "Could not prepare the database schema; retrying: deadlock detected",
      "Could not prepare the database schema; retrying: deadlock detected",
    ]);
  });

  it("changes the schema only while holding the lock", async () => {
    const { statements, released } = fakeConnection();
    await ensureSchemas();
    expect(statements[0]).toContain("pg_advisory_lock(");
    expect(statements.at(-1)).toContain("pg_advisory_unlock(");
    expect(statements.length).toBeGreaterThan(3);
    expect(released).toEqual([false]);
  });

  it("releases the lock when a statement fails", async () => {
    const { statements, released } = fakeConnection("revoked_sessions");
    await expect(ensureSchemas()).rejects.toThrow("deadlock detected");
    expect(statements.at(-1)).toContain("pg_advisory_unlock(");
    expect(released).toEqual([false]);
  });

  it("closes a connection that could not release the lock", async () => {
    const { released } = fakeConnection("pg_advisory_unlock");
    await expect(ensureSchemas()).rejects.toThrow();
    expect(released).toEqual([true]);
  });

  it("retries the schema step in the server entry point", () => {
    const entry = readFileSync(join(import.meta.dir, "..", "src", "index.ts"), "utf8");
    expect(entry).toContain('retryUntilDone("prepare the database schema", ensureSchemas)');
  });
});
