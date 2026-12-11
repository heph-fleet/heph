import { describe, expect, it, spyOn } from "bun:test";
import { Pool, type PoolClient } from "pg";
import { EventEmitter } from "node:events";
import { guardPool } from "../src/db/connection";
import { reportQueueError } from "../src/jobs/worker";

describe("lost database connections", () => {
  it("do not stop the process, for idle and for checked out connections", () => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    // No connection is opened: only the event wiring is exercised.
    const pool = guardPool(new Pool(), "test");
    const client = new EventEmitter() as unknown as PoolClient;
    pool.emit("connect", client);
    expect(() => pool.emit("error", new Error("idle gone"), client)).not.toThrow();
    expect(() => client.emit("error", new Error("busy gone"))).not.toThrow();
    expect(String(logged.mock.calls[0]?.[0])).toContain("test: a database connection was lost");
    logged.mockRestore();
  });

  it("are reported by the queue instead of thrown", () => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    const queue = new EventEmitter();
    queue.on("error", reportQueueError);
    expect(() => queue.emit("error", new Error("fetch failed"))).not.toThrow();
    expect(() => queue.emit("error", { message: "plain object" })).not.toThrow();
    expect(logged.mock.calls.map((call) => call[1])).toEqual(["fetch failed", "plain object"]);
    logged.mockRestore();
  });
});
