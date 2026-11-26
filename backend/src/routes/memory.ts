import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import { getSessionUser } from "./auth";
import { pool } from "../db/connection";
import { createPgMemoryReadStore, type MemoryReadStore } from "../services/memory-store";
import { createRateLimiter } from "../services/rate-limit";

function getAuthenticatedOperator(c: Context): string | null {
  const token =
    getCookie(c, "heph_session") ?? c.req.header("Authorization")?.replace(/^Bearer\s+/i, "");
  return getSessionUser(token);
}

/**
 * REST API for HEPH v1.6 Anamnesis (`/v1/memory/*`).
 * Public endpoints are read-only, rate-limited, and cache-controlled.
 * Full operator JSONL exports and fleet-wide timelines require SIWE authentication.
 */
export function createMemoryRoute(deps?: {
  store?: MemoryReadStore;
  limiter?: ReturnType<typeof createRateLimiter>;
}) {
  const route = new Hono();
  const defaultLimit = process.env.NODE_ENV === "production" ? 300 : 600;
  const limiter = deps?.limiter ?? createRateLimiter({ limit: defaultLimit, windowMs: 60_000 });
  const trustProxy = process.env.TRUST_PROXY === "true";

  const getStore = () => deps?.store ?? createPgMemoryReadStore(pool);

  route.use("*", async (c, next) => {
    const fwd = trustProxy ? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() : undefined;
    const verdict = limiter.hit(fwd || "direct");
    if (!verdict.ok) {
      c.header("Retry-After", String(verdict.retryAfterSec));
      c.header("Cache-Control", "no-store");
      return c.json({ error: { code: "RATE_LIMITED", message: "Too many requests" } }, 429);
    }
    await next();
    const hasBust = c.req.query("_t") || c.req.header("cache-control")?.includes("no-cache");
    if (!c.res.headers.has("Cache-Control")) {
      c.header(
        "Cache-Control",
        c.res.status === 200 ? (hasBust ? "no-store" : "public, max-age=10") : "no-store",
      );
    }
  });

  /**
   * GET /v1/memory/stats
   * Aggregate counters + last 20 epochs + verified contract metadata.
   */
  route.get("/stats", async (c) => {
    try {
      const stats = await getStore().getStats();
      return c.json({ data: stats });
    } catch (err) {
      return c.json(
        {
          error: {
            code: "MEMORY_UNAVAILABLE",
            message: err instanceof Error ? err.message : "Failed to fetch Anamnesis stats",
          },
        },
        503,
      );
    }
  });

  /**
   * GET /v1/memory/roots
   * Epoch root index formatted for CLI offline verification (`--offline-roots roots.json`).
   */
  route.get("/roots", async (c) => {
    try {
      const roots = await getStore().getAllEpochRoots();
      return c.json({ data: roots });
    } catch {
      return c.json({ error: { code: "MEMORY_UNAVAILABLE", message: "Roots unavailable" } }, 503);
    }
  });

  /**
   * GET /v1/memory/epochs
   * Recent anchored epochs list.
   */
  route.get("/epochs", async (c) => {
    try {
      const stats = await getStore().getStats();
      return c.json({ data: stats.recentEpochs });
    } catch {
      return c.json({ error: { code: "MEMORY_UNAVAILABLE", message: "Epochs unavailable" } }, 503);
    }
  });

  /**
   * GET /v1/memory/epochs/:epoch
   * Detailed epoch record including finality ladder status.
   */
  route.get("/epochs/:epoch", async (c) => {
    const epochNum = Number(c.req.param("epoch"));
    if (!Number.isInteger(epochNum) || epochNum < 1) {
      return c.json({ error: { code: "INVALID_EPOCH", message: "Epoch must be >= 1" } }, 400);
    }
    try {
      const epoch = await getStore().getEpochDetail(epochNum);
      if (!epoch) {
        return c.json(
          { error: { code: "NOT_FOUND", message: `Epoch ${epochNum} not found` } },
          404,
        );
      }
      return c.json({ data: epoch });
    } catch {
      return c.json({ error: { code: "MEMORY_UNAVAILABLE", message: "Epoch unavailable" } }, 503);
    }
  });

  /**
   * GET /v1/memory/fleet
   * Authenticated operator fleet-wide memory feed for Anvil dashboard (`/fleet`).
   */
  route.get("/fleet", async (c) => {
    const operator = getAuthenticatedOperator(c);
    if (!operator) {
      return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
    }
    c.header("Cache-Control", "no-store");

    const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? 50) || 50));
    const cursor = c.req.query("cursor") ?? null;
    const typeFilter = c.req.query("type") ?? null;

    try {
      const data = await getStore().listFleetRecords({ operator, limit, cursor, typeFilter });
      return c.json({ data });
    } catch {
      return c.json({ error: { code: "MEMORY_UNAVAILABLE", message: "Fleet memory error" } }, 503);
    }
  });

  /**
   * GET /v1/memory/:machineId/export
   * Operator-authenticated JSONL + cryptographic proof export (SIWE required per Brief section 7).
   */
  route.get("/:machineId/export", async (c) => {
    const operator = getAuthenticatedOperator(c);
    if (!operator) {
      return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
    }
    c.header("Cache-Control", "no-store");

    const store = getStore();
    const resolved = await store.resolveMachineIdentifier(c.req.param("machineId"));
    if (!resolved) {
      return c.json({ error: { code: "INVALID_MACHINE", message: "Invalid machine ID" } }, 400);
    }
    if (!resolved.operator || resolved.operator.toLowerCase() !== operator.toLowerCase()) {
      return c.json({ error: "Forbidden: You are not the verified operator of this machine" }, 403);
    }

    const lines: string[] = [];
    for await (const line of store.exportMachineJsonlLines(resolved.machineId)) {
      lines.push(line);
    }

    c.header("Content-Type", "application/x-ndjson; charset=utf-8");
    c.header(
      "Content-Disposition",
      `attachment; filename="export-${resolved.alias ?? resolved.machineId.slice(0, 12)}.jsonl"`,
    );
    return c.body(lines.join(""));
  });

  /**
   * GET /v1/memory/:machineId/bundles?afterSeq=&limit=
   * Paginated bulk proof bundles (ascending seq) to avoid HTTP 429 during full-machine verification.
   */
  route.get("/:machineId/bundles", async (c) => {
    const store = getStore();
    if (!store.listMachineProofBundles) {
      return c.json(
        { error: { code: "NOT_IMPLEMENTED", message: "Bulk proof bundles unsupported" } },
        501,
      );
    }

    const resolved = await store.resolveMachineIdentifier(c.req.param("machineId"));
    if (!resolved) {
      return c.json({ error: { code: "INVALID_MACHINE", message: "Invalid machine ID" } }, 400);
    }

    const limit = Math.min(200, Math.max(1, Number(c.req.query("limit") ?? 200) || 200));
    const afterRaw = c.req.query("afterSeq");
    const afterSeq = afterRaw ? Number(afterRaw) : null;
    if (afterRaw && (!Number.isInteger(afterSeq) || (afterSeq as number) < 0)) {
      return c.json({ error: { code: "INVALID_CURSOR", message: "Invalid afterSeq cursor" } }, 400);
    }

    const operator = getAuthenticatedOperator(c);
    const isOperator = Boolean(
      operator && resolved.operator && operator.toLowerCase() === resolved.operator.toLowerCase(),
    );

    try {
      const data = await store.listMachineProofBundles({
        machineId: resolved.machineId,
        afterSeq,
        limit,
        includeSecretSalt: isOperator,
      });
      return c.json({ data });
    } catch {
      return c.json(
        { error: { code: "MEMORY_UNAVAILABLE", message: "Bulk proof lookup failed" } },
        503,
      );
    }
  });

  /**
   * GET /v1/memory/:machineId/:seq/proof
   * Full cryptographic proof bundle for CLI and in-browser verification.
   */
  route.get("/:machineId/:seq/proof", async (c) => {
    const store = getStore();
    const resolved = await store.resolveMachineIdentifier(c.req.param("machineId"));
    if (!resolved) {
      return c.json({ error: { code: "INVALID_MACHINE", message: "Invalid machine ID" } }, 400);
    }

    const seq = Number(c.req.param("seq"));
    if (!Number.isInteger(seq) || seq < 1) {
      return c.json({ error: { code: "INVALID_SEQ", message: "seq must be >= 1" } }, 400);
    }

    const operator = getAuthenticatedOperator(c);
    const isOperator = Boolean(
      operator && resolved.operator && operator.toLowerCase() === resolved.operator.toLowerCase(),
    );

    try {
      const proof = await store.getRecordProof(resolved.machineId, seq, isOperator);
      if (!proof) {
        return c.json({ error: { code: "NOT_FOUND", message: "Memory record not found" } }, 404);
      }
      return c.json({ data: proof });
    } catch {
      return c.json({ error: { code: "MEMORY_UNAVAILABLE", message: "Proof lookup failed" } }, 503);
    }
  });

  /**
   * GET /v1/memory/:machineId/:seq
   * Single record full details.
   */
  route.get("/:machineId/:seq", async (c) => {
    const store = getStore();
    const resolved = await store.resolveMachineIdentifier(c.req.param("machineId"));
    if (!resolved) {
      return c.json({ error: { code: "INVALID_MACHINE", message: "Invalid machine ID" } }, 400);
    }

    const seq = Number(c.req.param("seq"));
    if (!Number.isInteger(seq) || seq < 1) {
      return c.json({ error: { code: "INVALID_SEQ", message: "seq must be >= 1" } }, 400);
    }

    const operator = getAuthenticatedOperator(c);
    const isOperator = Boolean(
      operator && resolved.operator && operator.toLowerCase() === resolved.operator.toLowerCase(),
    );

    try {
      const detail = await store.getRecordDetail(resolved.machineId, seq, isOperator);
      if (!detail) {
        return c.json({ error: { code: "NOT_FOUND", message: "Memory record not found" } }, 404);
      }
      return c.json({ data: detail });
    } catch {
      return c.json(
        { error: { code: "MEMORY_UNAVAILABLE", message: "Record lookup failed" } },
        503,
      );
    }
  });

  /**
   * GET /v1/memory/:machineId?cursor=&limit=&type=
   * Paginated machine memory timeline & integrity status summary.
   */
  route.get("/:machineId", async (c) => {
    const store = getStore();
    const resolved = await store.resolveMachineIdentifier(c.req.param("machineId"));
    if (!resolved) {
      return c.json({ error: { code: "INVALID_MACHINE", message: "Invalid machine ID" } }, 400);
    }

    const limit = Math.min(200, Math.max(1, Number(c.req.query("limit") ?? 50) || 50));
    const cursorRaw = c.req.query("cursor");
    const cursor = cursorRaw ? Number(cursorRaw) : null;
    const typeFilter = c.req.query("type") ?? null;

    try {
      const data = await store.listMachineRecords({
        machineId: resolved.machineId,
        cursor,
        limit,
        typeFilter,
      });
      return c.json({ data });
    } catch {
      return c.json(
        { error: { code: "MEMORY_UNAVAILABLE", message: "Memory feed unavailable" } },
        503,
      );
    }
  });

  return route;
}

export default createMemoryRoute();
