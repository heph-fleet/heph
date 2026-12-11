import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { getSessionUser } from "./auth";
import {
  clearMachineCooldown,
  clearSentinelHold,
  getFleetOperatorSentinelLogs,
  getMachineSentinelLogs,
  getMachineSentinelRules,
  isFleetSentinelGuarded,
  isMachineSentinelGuarded,
  isSentinelHeld,
  resetMachineSentinelRules,
  setFleetGuardedState,
  setMachineGuardedState,
  updateMachineSentinelRules,
  type SentinelRuleConfig,
  type SentinelRuleCode,
} from "../services/sentinel-detector";
import {
  getFleetMachineDetail,
  ForbiddenOperatorError,
  MachineNotFoundError,
} from "../services/fleet";

const sentinelRoute = new Hono();

const NOT_SAVED = "The Sentinel setting could not be saved. Please try again.";

/**
 * Middleware helper to extract authenticated operator.
 */
function getAuthenticatedOperator(c: any): string | null {
  const token =
    getCookie(c, "heph_session") ?? c.req.header("Authorization")?.replace(/^Bearer\s+/i, "");
  return getSessionUser(token);
}

/**
 * GET /v1/fleet/sentinel/fleet-status
 * Returns fleet-wide Sentinel status for the authenticated operator.
 */
sentinelRoute.get("/fleet-status", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const guarded = await isFleetSentinelGuarded(operator);
  return c.json({ data: { operator, guarded } });
});

/**
 * POST /v1/fleet/sentinel/fleet-toggle
 * Enables or disables Sentinel guarding for all machines of the authenticated operator.
 */
sentinelRoute.post("/fleet-toggle", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const body = await c.req.json<{ enabled: boolean }>();
  if (!(await setFleetGuardedState(operator, Boolean(body.enabled)))) {
    return c.json({ error: NOT_SAVED }, 503);
  }
  return c.json({
    success: true,
    operator,
    guarded: Boolean(body.enabled),
    message: body.enabled
      ? "Fleet-wide Sentinel autonomous guarding enabled."
      : "Fleet-wide Sentinel autonomous guarding disabled.",
  });
});

/**
 * GET /v1/fleet/sentinel/fleet-logs (and alias /v1/fleet/sentinel/logs)
 * Returns the incident audit log history for all machines under the operator's fleet.
 */
sentinelRoute.get("/fleet-logs", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const limit = Number(c.req.query("limit") ?? 50);
  const logs = await getFleetOperatorSentinelLogs(operator, limit);
  return c.json({ data: logs, count: logs.length });
});

sentinelRoute.get("/logs", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const limit = Number(c.req.query("limit") ?? 50);
  const logs = await getFleetOperatorSentinelLogs(operator, limit);
  return c.json({ data: logs, count: logs.length });
});

/**
 * GET /v1/fleet/sentinel/status/:machineId
 * Returns the current Sentinel watchdog status of a machine (hold state, guardian config).
 */
sentinelRoute.get("/status/:machineId", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const machineId = c.req.param("machineId");
  try {
    const detail = await getFleetMachineDetail(operator, machineId);
    const hold = isSentinelHeld(machineId);
    const rules = await getMachineSentinelRules(operator, machineId);
    const guarded = await isMachineSentinelGuarded(machineId, detail.operator);

    return c.json({
      data: {
        machineId,
        operator: detail.operator,
        guarded,
        held: hold.held,
        holdReason: hold.reasonCode ?? null,
        holdDetails: hold.details ?? null,
        holdTimestamp: hold.timestamp ?? null,
        frozenOnChain: detail.frozen,
        rules,
      },
    });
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
 * GET /v1/fleet/sentinel/rules/:machineId
 * Fetches the 5 deterministic rules and their current threshold configurations.
 */
sentinelRoute.get("/rules/:machineId", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const machineId = c.req.param("machineId");
  try {
    await getFleetMachineDetail(operator, machineId);
    const rules = await getMachineSentinelRules(operator, machineId);
    return c.json({ data: rules });
  } catch (err) {
    if (err instanceof ForbiddenOperatorError) {
      return c.json({ error: "Forbidden: You are not the operator of this machine" }, 403);
    }
    return c.json({ error: "Machine not found" }, 404);
  }
});

/**
 * POST /v1/fleet/sentinel/toggle/:machineId
 * Enables or disables Sentinel guarding for a machine (Opt-in toggle).
 */
sentinelRoute.post("/toggle/:machineId", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const machineId = c.req.param("machineId");
  const body = await c.req.json<{ enabled: boolean }>();

  try {
    await getFleetMachineDetail(operator, machineId);
    if (!(await setMachineGuardedState(machineId, Boolean(body.enabled)))) {
      return c.json({ error: NOT_SAVED }, 503);
    }
    return c.json({
      success: true,
      machineId,
      guarded: Boolean(body.enabled),
      message: body.enabled
        ? "Sentinel autonomous guarding enabled."
        : "Sentinel autonomous guarding disabled.",
    });
  } catch (err) {
    if (err instanceof ForbiddenOperatorError) {
      return c.json({ error: "Forbidden: You are not the operator of this machine" }, 403);
    }
    return c.json({ error: "Machine not found" }, 404);
  }
});

/**
 * PUT /v1/fleet/sentinel/rules/:machineId
 * Updates rule modes (freeze | alert_only | disabled) and thresholds.
 */
sentinelRoute.put("/rules/:machineId", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const machineId = c.req.param("machineId");
  const body = await c.req.json<{ rules: SentinelRuleConfig[] }>();

  if (!body.rules || !Array.isArray(body.rules)) {
    return c.json({ error: "Invalid payload: rules array is required" }, 400);
  }

  try {
    await getFleetMachineDetail(operator, machineId);
    await updateMachineSentinelRules(operator, machineId, body.rules);
    setMachineGuardedState(machineId, true);
    const updated = await getMachineSentinelRules(operator, machineId);
    return c.json({ data: updated, success: true });
  } catch (err) {
    if (err instanceof ForbiddenOperatorError) {
      return c.json({ error: "Forbidden: You are not the operator of this machine" }, 403);
    }
    return c.json({ error: "Failed to update rules" }, 500);
  }
});

/**
 * GET /v1/fleet/sentinel/logs/:machineId
 * Returns the incident audit log history for a machine.
 */
sentinelRoute.get("/logs/:machineId", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const machineId = c.req.param("machineId");
  const limit = Number(c.req.query("limit") ?? 50);

  try {
    await getFleetMachineDetail(operator, machineId);
    const logs = await getMachineSentinelLogs(machineId, limit);
    return c.json({ data: logs, count: logs.length });
  } catch (err) {
    if (err instanceof ForbiddenOperatorError) {
      return c.json({ error: "Forbidden: You are not the operator of this machine" }, 403);
    }
    return c.json({ error: "Machine not found" }, 404);
  }
});

/**
 * POST /v1/fleet/sentinel/unfreeze/:machineId
 * Review & Unfreeze endpoint: clears fast-path hold, resets rejections, and sets 15-minute cooldown.
 */
sentinelRoute.post("/unfreeze/:machineId", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const machineId = c.req.param("machineId");
  try {
    await getFleetMachineDetail(operator, machineId);
    await clearSentinelHold(machineId, operator);

    return c.json({
      success: true,
      message:
        "Machine unfreezed from Sentinel hold. 15-minute freeze suppression cooldown active.",
      cooldownUntil: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    });
  } catch (err) {
    if (err instanceof ForbiddenOperatorError) {
      return c.json({ error: "Forbidden: You are not the operator of this machine" }, 403);
    }
    return c.json({ error: "Failed to unfreeze machine" }, 500);
  }
});

/**
 * POST /v1/fleet/sentinel/reset/:machineId
 * Resets a machine's Sentinel rules back to system defaults.
 */
sentinelRoute.post("/reset/:machineId", async (c) => {
  const operator = getAuthenticatedOperator(c);
  if (!operator) {
    return c.json({ error: "Unauthorized: Active SIWE operator session required" }, 401);
  }

  const machineId = c.req.param("machineId");
  try {
    await getFleetMachineDetail(operator, machineId);
    await resetMachineSentinelRules(machineId);
    await clearMachineCooldown(machineId);
    const defaults = await getMachineSentinelRules(operator, machineId);
    return c.json({
      success: true,
      message: "Sentinel rules successfully reset to system defaults.",
      data: defaults,
    });
  } catch (err) {
    if (err instanceof ForbiddenOperatorError) {
      return c.json({ error: "Forbidden: You are not the operator of this machine" }, 403);
    }
    return c.json({ error: "Failed to reset rules" }, 500);
  }
});

export default sentinelRoute;
