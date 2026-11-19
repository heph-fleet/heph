import { Hono } from "hono";
import { APP_SCHEMA, pool } from "../db/connection";

const pilotRoute = new Hono();

const MACHINE_TYPES = new Set([
  "Charging stations",
  "Delivery robots",
  "Drones",
  "Sensors",
  "Other",
]);

/**
 * POST /api/pilot/applications
 * Accepts real fleet pilot sign-ups (F0-001). Data is persisted
 * in PostgreSQL so the business team can follow up — not a UI dead end.
 */
pilotRoute.post("/applications", async (c) => {
  const body = await c.req.json<{
    operatorName?: string;
    machineType?: string;
    deviceCount?: number;
    email?: string;
  }>();

  const operatorName = (body.operatorName ?? "").trim();
  const machineType = (body.machineType ?? "Charging stations").trim();
  const deviceCount = Number(body.deviceCount ?? 0);
  const email = (body.email ?? "").trim().toLowerCase();

  if (!operatorName) {
    return c.json({ error: "Operator name is required" }, 400);
  }
  if (!MACHINE_TYPES.has(machineType)) {
    return c.json({ error: "Unknown machine type" }, 400);
  }
  if (!Number.isInteger(deviceCount) || deviceCount < 1) {
    return c.json({ error: "Device count must be at least 1" }, 400);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return c.json({ error: "Invalid contact email" }, 400);
  }

  try {
    const { rows } = await pool.query(
      `insert into "${APP_SCHEMA}".pilot_applications
        (operator_name, machine_type, device_count, email, status)
        values ($1, $2, $3, $4, 'new')
        returning id, created_at as "createdAt"`,
      [operatorName, machineType, deviceCount, email],
    );
    return c.json({ status: "received", data: rows[0] }, 201);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : "Failed to record pilot application" },
      500,
    );
  }
});

export default pilotRoute;
