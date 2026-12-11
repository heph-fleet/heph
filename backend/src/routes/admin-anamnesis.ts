/**
 * Team-only Anamnesis corrections. Lets the team crypto-shred (EDPB Guidelines 02/2025) a
 * record's stored payload over HTTPS with the admin key, instead of a direct database
 * connection — the same `x-admin-key` already used by every other team-only route.
 */
import { Hono, type Context } from "hono";
import type { Hex } from "viem";
import { getAdminIdentity } from "../lib/admin-auth";
import { pool } from "../db/connection";
import {
  createPgMemoryWriterStore,
  shredMemoryRecord,
  type MemoryWriterStore,
} from "../services/memory-writer";

const MACHINE_ID = /^0x[0-9a-fA-F]{64}$/;

export function createAdminAnamnesisRoute(
  makeStore: () => MemoryWriterStore = () => createPgMemoryWriterStore(pool),
) {
  const route = new Hono();

  route.post("/shred", async (c: Context) => {
    c.header("Cache-Control", "no-store");
    if (!getAdminIdentity(c)) {
      return c.json({ error: { code: "UNAUTHORIZED", message: "Team only." } }, 401);
    }
    let body: any;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: { code: "INVALID_REQUEST", message: "Body must be JSON." } }, 400);
    }
    const machineId = typeof body?.machineId === "string" ? body.machineId.toLowerCase() : "";
    const seq = Number(body?.seq);
    const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason : undefined;
    if (!MACHINE_ID.test(machineId) || !Number.isInteger(seq) || seq < 1) {
      return c.json(
        {
          error: { code: "INVALID_REQUEST", message: "machineId (bytes32) and seq are required." },
        },
        400,
      );
    }
    try {
      const correction = await shredMemoryRecord(makeStore(), machineId as Hex, seq, reason);
      return c.json({ data: correction });
    } catch (error) {
      console.error("[admin-anamnesis] shred failed:", (error as Error).message);
      return c.json({ error: { code: "FAILED", message: (error as Error).message } }, 400);
    }
  });

  return route;
}

export default createAdminAnamnesisRoute();
