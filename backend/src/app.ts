import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { checkDatabase, PONDER_SQL, pool } from "./db/connection";
import { frontendUrlHasWildcard, getAllowedOrigins, isOriginAllowed } from "./lib/origins";
import actionsRoute from "./routes/actions";
import authRoute from "./routes/auth";
import billingRoute from "./routes/billing";
import burnsRoute from "./routes/burns";
import facilitatorRoute from "./routes/facilitator";
import fleetsRoute from "./routes/fleets";
import machinesRoute from "./routes/machines";
import passportsRoute from "./routes/passports";
import pilotRoute from "./routes/pilot";
import chargerRoute from "./routes/charger";
import campaignRoute from "./routes/campaign";
import fleetRoute from "./routes/fleet";
import sentinelRoute from "./routes/sentinel";
import partnersRoute from "./routes/partners";
import bazaarRoute from "./routes/bazaar";
import hireRoute from "./routes/hire";
import hireMcpRoute from "./routes/hire-mcp";
import statsRoute from "./routes/stats";
import simRoute from "./routes/sim";
import { excludeSimSql } from "./services/sim/identity";
import memoryRoute from "./routes/memory";
import historRoute from "./routes/histor";
import historMcpRoute from "./routes/histor-mcp";
import offrouterRoute from "./routes/offrouter";
import tensorgridRoute from "./routes/tensorgrid";
import adminAnamnesisRoute from "./routes/admin-anamnesis";

const app = new Hono();

/**
 * FRONTEND_URL lists the exact web origins allowed to call this API (comma separated).
 * No wildcard / suffix rules: every environment (staging, production) lists its own
 * frontend explicitly. Outside production, an unset FRONTEND_URL or "*" allows any origin
 * (local smoke tests only). See `lib/origins.ts`.
 */
if (process.env.NODE_ENV === "production") {
  if (!process.env.FRONTEND_URL) {
    throw new Error("[HEPH] FRONTEND_URL must be set explicitly in production.");
  }
  if (frontendUrlHasWildcard()) {
    throw new Error('[HEPH] FRONTEND_URL must not contain "*" in production.');
  }
  if (getAllowedOrigins().length === 0) {
    throw new Error(
      "[HEPH] FRONTEND_URL has no valid origin (expected https://host[,https://host2]).",
    );
  }
}

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

app.use("*", logger());
app.use(
  "*",
  cors({
    // An empty string omits the CORS headers, so browsers block untrusted origins.
    origin: (origin) => (origin && isOriginAllowed(origin) ? origin : ""),
    allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowHeaders: [
      "Content-Type",
      "Authorization",
      "X-PAYMENT",
      "x-admin-key",
      "x-forwarded-for",
      "Cache-Control",
      "Pragma",
    ],
    credentials: true,
  }),
);

/**
 * CSRF guard. Browsers always send `Origin` on cross-site POST/PUT/PATCH/DELETE, and a
 * cookie-bearing "simple" request can be sent without a CORS preflight. Reject any
 * state-changing request whose Origin is present but not trusted. Requests without Origin
 * (SDK, CLI, curl, server-side fetch) are not browser-driven and are unaffected.
 */
app.use("*", async (c, next) => {
  if (STATE_CHANGING_METHODS.has(c.req.method)) {
    const origin = c.req.header("origin");
    if (origin && !isOriginAllowed(origin)) {
      return c.json({ error: "Origin not allowed", code: "ORIGIN_NOT_ALLOWED" }, 403);
    }
  }
  await next();
});

// Health & Readiness Endpoints
app.get("/health", (c) => c.json({ status: "ok" }));

app.get("/ready", async (c) => {
  const database = await checkDatabase();
  const body = {
    status: database.ok ? "ready" : "not_ready",
    database,
    uptimeSeconds: Math.round(process.uptime()),
  };

  return c.json(body, database.ok ? 200 : 503);
});

// Ecosystem Stats Aggregate
app.get("/api/stats", async (c) => {
  try {
    const statsQuery = `
      select
        (select count(*) from ${PONDER_SQL}.machines
          where ${excludeSimSql("id")}) as "totalMachines",
        (select count(*) from ${PONDER_SQL}.machines
          where not frozen and ${excludeSimSql("id")}) as "activeMachines",
        (select coalesce(sum(usdg_out), 0) from ${PONDER_SQL}.swaps) as "totalUsdgSwapped",
        (select count(*) from ${PONDER_SQL}.swaps) as "totalSwaps",
        (select coalesce(sum(amount), 0) from ${PONDER_SQL}.protocol_fees) as "totalProtocolFees",
        (select count(distinct lower(operator)) from ${PONDER_SQL}.machines
          where ${excludeSimSql("id")}) as "totalOperators"
    `;
    const { rows } = await pool.query(statsQuery);

    return c.json({
      data: rows[0] ?? {
        totalMachines: 0,
        activeMachines: 0,
        totalUsdgSwapped: "0",
        totalSwaps: 0,
        totalProtocolFees: "0",
        totalOperators: 0,
      },
    });
  } catch (error) {
    // Do not hide the real cause (missing table / wrong schema / permissions) behind "empty".
    console.error(
      "[stats] indexer query failed:",
      error instanceof Error ? error.message : String(error),
    );
    return c.json({
      data: {
        totalMachines: 0,
        activeMachines: 0,
        totalUsdgSwapped: "0",
        totalSwaps: 0,
        totalProtocolFees: "0",
        totalOperators: 0,
        status: "indexer_unavailable",
      },
    });
  }
});

// Modular Routes
app.route("/api/auth", authRoute);
app.route("/v1/passports", passportsRoute);
app.route("/v1", facilitatorRoute);
app.route("/api/machines", machinesRoute);
app.route("/api/pilot", pilotRoute);
app.route("/api/fleets", fleetsRoute);
app.route("/api/actions", actionsRoute);
app.route("/api/burns", burnsRoute);
app.route("/api/billing", billingRoute);
app.route("/demo/charger", chargerRoute);
app.route("/v1/campaign", campaignRoute);
app.route("/v1/fleet", fleetRoute);
app.route("/v1/fleet/sentinel", sentinelRoute);
app.route("/api/sentinel", sentinelRoute);
app.route("/v1/partners", partnersRoute);
app.route("/api/partners", partnersRoute);
app.route("/v1/memory", memoryRoute);
app.route("/v1/histor", historRoute);
app.route("/v1/sim", simRoute);
app.route("/v1/offrouter", offrouterRoute);
app.route("/v1/tensorgrid", tensorgridRoute);
app.route("/v1/admin/anamnesis", adminAnamnesisRoute);
app.route("/v1/bazaar", bazaarRoute);
app.route("/v1/hire", hireRoute);
app.route("/v1/stats", statsRoute);
app.route("/mcp/histor", historMcpRoute);
app.route("/mcp/hire", hireMcpRoute);

export default app;
