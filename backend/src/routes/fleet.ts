import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { getSessionUser } from "./auth";
import {
  exportFleetCsv,
  getFleetMachineActivity,
  getFleetMachineDetail,
  getFleetMachines,
  getFleetSettings,
  getFleetSummary,
  setDynamicMachineFreeze,
  setDynamicMachinePolicy,
  updateFleetSettings,
  ForbiddenOperatorError,
  MachineNotFoundError,
} from "../services/fleet";
import { isLocalEnvironment } from "../lib/environment";

const fleetRoute = new Hono();

// The simulate endpoints change what the dashboard shows without any transaction, so they
// exist only for local demos and tests.
fleetRoute.use("/simulate/*", async (c, next) => {
  if (!isLocalEnvironment()) return c.json({ error: "Not found" }, 404);
  await next();
});

/**
 * Middleware helper to extract and authenticate the operator from SIWE session cookie or Bearer token.
 */
function getAuthenticatedOperator(c: any): string | null {
  const token =
    getCookie(c, "heph_session") ?? c.req.header("Authorization")?.replace(/^Bearer\s+/i, "");
  return getSessionUser(token);
}

/** Only the machine's own operator may change what the dashboard shows for it. */
async function refuseUnlessOwner(c: any, operator: string, machineId: string) {
  try {
    await getFleetMachineDetail(operator, machineId);
    return null;
  } catch (error) {
    if (error instanceof ForbiddenOperatorError) return c.json({ error: error.message }, 403);
    if (error instanceof MachineNotFoundError) return c.json({ error: error.message }, 404);
    throw error;
  }
}

/**
 * GET /v1/fleet/summary
 * Returns the 4 key summary metrics for the logged-in operator.
 */
fleetRoute.get("/summary", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const summary = await getFleetSummary(operator);
  return c.json({ data: summary });
});

/**
 * GET /v1/fleet/machines
 * Returns the list of machines owned by the logged-in operator.
 */
fleetRoute.get("/machines", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const machines = await getFleetMachines(operator);
  return c.json({ data: machines, count: machines.length });
});

/**
 * GET /v1/fleet/machines/:id
 * Returns deep details of a machine. Strictly enforces ownership: returns 403 Forbidden if not owner.
 */
fleetRoute.get("/machines/:id", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const machineId = c.req.param("id");
  try {
    const detail = await getFleetMachineDetail(operator, machineId);
    return c.json({ data: detail });
  } catch (err) {
    if (err instanceof ForbiddenOperatorError) {
      return c.json({ error: "Forbidden: You are not the operator of this machine" }, 403);
    }
    if (err instanceof MachineNotFoundError) {
      return c.json({ error: "Machine not found" }, 404);
    }
    return c.json({ error: "Internal server error" }, 500);
  }
});

/**
 * GET /v1/fleet/machines/:id/activity
 * Returns paginated & filtered activity history for a machine. Enforces ownership.
 */
fleetRoute.get("/machines/:id/activity", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const machineId = c.req.param("id");
  const type = c.req.query("type") ?? "all";
  const limit = Math.min(Math.max(1, Number(c.req.query("limit") ?? 25)), 100);

  try {
    const { data, count } = await getFleetMachineActivity(operator, machineId, type, limit);
    return c.json({ data, count });
  } catch (err) {
    if (err instanceof ForbiddenOperatorError) {
      return c.json({ error: "Forbidden: You are not the operator of this machine" }, 403);
    }
    if (err instanceof MachineNotFoundError) {
      return c.json({ error: "Machine not found" }, 404);
    }
    return c.json({ error: "Internal server error" }, 500);
  }
});

/**
 * GET /v1/fleet/export.csv
 * Streams / downloads a CSV file containing fleet transaction records.
 */
fleetRoute.get("/export.csv", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const from = c.req.query("from");
  const to = c.req.query("to");
  const machines = c.req.query("machines")
    ? c.req
        .query("machines")!
        .split(",")
        .map((m) => m.trim().toLowerCase())
    : undefined;

  const csv = await exportFleetCsv(operator, from, to, machines);

  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="fleet-activity-export.csv"',
      "Cache-Control": "no-cache",
    },
  });
});

/**
 * GET /v1/fleet/settings
 * Reads notification and guardian settings for the authenticated operator.
 */
fleetRoute.get("/settings", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const settings = await getFleetSettings(operator);
  return c.json({ data: settings });
});

/**
 * PUT /v1/fleet/settings
 * Updates notification and guardian settings for the authenticated operator.
 */
fleetRoute.put("/settings", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const body = await c.req.json();
  const updated = await updateFleetSettings(operator, body);
  return c.json({ data: updated });
});

/**
 * POST /v1/fleet/simulate/freeze
 * Allows simulation runner / demo to update in-memory freeze state for test scenarios (F5, F6, F7).
 */
fleetRoute.post("/simulate/freeze", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const body = await c.req.json<{ machineId: string; frozen: boolean; txHash?: string }>();
  if (!body.machineId || body.frozen === undefined) {
    return c.json({ error: "machineId and frozen boolean are required" }, 400);
  }

  const refused = await refuseUnlessOwner(c, operator, body.machineId);
  if (refused) return refused;

  setDynamicMachineFreeze(body.machineId, body.frozen, body.txHash);
  return c.json({ ok: true, machineId: body.machineId, frozen: body.frozen, txHash: body.txHash });
});

/**
 * POST /v1/fleet/simulate/policy
 * Allows simulation runner / demo to update in-memory policy state for test scenario F3.
 */
fleetRoute.post("/simulate/policy", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const body = await c.req.json<{
    machineId: string;
    dailyCap?: string;
    dailyCapUsdg?: string;
    maxPerSwap?: string;
    maxPerSwapUsdg?: string;
    txHash?: string;
  }>();
  const dailyCap = body.dailyCap || body.dailyCapUsdg;
  const maxPerSwap = body.maxPerSwap || body.maxPerSwapUsdg;

  if (!body.machineId || !dailyCap || !maxPerSwap) {
    return c.json({ error: "machineId, dailyCap, and maxPerSwap are required" }, 400);
  }

  const refused = await refuseUnlessOwner(c, operator, body.machineId);
  if (refused) return refused;

  setDynamicMachinePolicy(body.machineId, dailyCap, maxPerSwap, body.txHash);
  return c.json({
    ok: true,
    machineId: body.machineId,
    dailyCap,
    maxPerSwap,
    txHash: body.txHash,
  });
});

export default fleetRoute;
