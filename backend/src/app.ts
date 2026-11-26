import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { checkDatabase, pool } from "./db/connection";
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
import memoryRoute from "./routes/memory";

const app = new Hono();

/**
 * FRONTEND_URL may contain several origins, separated by commas.
 * The default "*" lets the server still start without configuration
 * (useful for local smoke tests). Do not use "*" in production when
 * allowCredentials is enabled, because browsers reject that combination.
 * In production, FRONTEND_URL must be explicit (fail-closed).
 */
if (process.env.NODE_ENV === "production" && !process.env.FRONTEND_URL) {
  throw new Error("[HEPH] FRONTEND_URL must be set explicitly in production.");
}
const allowedOrigins = (process.env.FRONTEND_URL ?? "*")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use("*", logger());
app.use(
  "*",
  cors({
    origin: (origin) => {
      if (!origin) return "*";
      // Allow all localhost and 127.0.0.1 on any port in development/testing
      if (
        process.env.NODE_ENV !== "production" &&
        /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
      ) {
        return origin;
      }
      if (allowedOrigins.includes("*") || allowedOrigins.includes(origin)) {
        return origin;
      }
      // Allow Vercel preview subdomains, Railway deployments, heph.network, and hephfleet.tech
      if (
        /^https:\/\/([a-z0-9-.]+(\.vercel\.app|\.up\.railway\.app)|([a-z0-9-.]*\.)?(heph\.network|hephfleet\.tech))$/.test(
          origin,
        )
      ) {
        return origin;
      }
      return allowedOrigins[0] !== "*" ? allowedOrigins[0] : origin;
    },
    allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowHeaders: [
      "Content-Type",
      "Authorization",
      "X-PAYMENT",
      "x-admin-key",
      "x-admin-wallet",
      "x-forwarded-for",
      "Cache-Control",
      "Pragma",
    ],
    credentials: true,
  }),
);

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
        (select count(*) from ponder.machines) as "totalMachines",
        (select count(*) from ponder.machines where not frozen) as "activeMachines",
        (select coalesce(sum(usdg_out), 0) from ponder.swaps) as "totalUsdgSwapped",
        (select count(*) from ponder.swaps) as "totalSwaps",
        (select coalesce(sum(amount), 0) from ponder.protocol_fees) as "totalProtocolFees",
        (select count(*) from ponder.operators) as "totalOperators"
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
  } catch {
    return c.json({
      data: {
        totalMachines: 0,
        activeMachines: 0,
        totalUsdgSwapped: "0",
        totalSwaps: 0,
        totalProtocolFees: "0",
        totalOperators: 0,
        status: "indexer_syncing_or_empty",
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

export default app;
