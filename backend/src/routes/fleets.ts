import { Hono } from "hono";
import { PONDER_SQL, pool } from "../db/connection";
import { excludeSimSql } from "../services/sim/identity";

const fleetsRoute = new Hono();

/**
 * GET /api/fleets/:operator/summary
 * Fetches the fleet metrics summary for a given operator.
 */
fleetsRoute.get("/:operator/summary", async (c) => {
  const operator = c.req.param("operator").toLowerCase();

  try {
    // Info operator
    const operatorQuery = `
      select
        id as "operator",
        guardian,
        fleet_frozen as "fleetFrozen",
        display_name as "displayName",
        created_at as "createdAt"
      from ${PONDER_SQL}.operators
      where id = $1
    `;
    const { rows: opRows } = await pool.query(operatorQuery, [operator]);

    // Fleet machine summary
    const machinesQuery = `
      select
        count(*) as "totalMachines",
        count(*) filter (where not frozen) as "activeMachines",
        count(*) filter (where frozen) as "frozenMachines",
        count(*) filter (where tier = 0) as "bronzeCount",
        count(*) filter (where tier = 1) as "silverCount",
        count(*) filter (where tier = 2) as "goldCount"
      from ${PONDER_SQL}.machines
      where operator = $1 and ${excludeSimSql("id")}
    `;
    const { rows: mRows } = await pool.query(machinesQuery, [operator]);

    // Total fleet swap volume
    const swapQuery = `
      select
        coalesce(sum(s.usdg_out), 0) as "totalUsdgOut",
        count(s.id) as "totalSwaps"
      from ${PONDER_SQL}.swaps s
      join ${PONDER_SQL}.machines m on m.id = s.machine_id
      where m.operator = $1
    `;
    const { rows: sRows } = await pool.query(swapQuery, [operator]);

    return c.json({
      data: {
        operator,
        profile: opRows[0] ?? {
          operator,
          guardian: null,
          fleetFrozen: false,
          displayName: `Operator ${operator.slice(0, 6)}`,
          createdAt: "0",
        },
        fleet: mRows[0] ?? {
          totalMachines: 0,
          activeMachines: 0,
          frozenMachines: 0,
          bronzeCount: 0,
          silverCount: 0,
          goldCount: 0,
        },
        volume: sRows[0] ?? {
          totalUsdgOut: "0",
          totalSwaps: 0,
        },
      },
    });
  } catch {
    return c.json({
      data: {
        operator,
        profile: {
          operator,
          guardian: null,
          fleetFrozen: false,
          displayName: `Operator ${operator.slice(0, 6)}`,
          createdAt: "0",
        },
        fleet: {
          totalMachines: 0,
          activeMachines: 0,
          frozenMachines: 0,
          bronzeCount: 0,
          silverCount: 0,
          goldCount: 0,
        },
        volume: { totalUsdgOut: "0", totalSwaps: 0 },
      },
    });
  }
});

/**
 * GET /api/fleets/:operator/violations
 * Fetches the list of policy violation incidents for the operator fleet.
 */
fleetsRoute.get("/:operator/violations", async (c) => {
  const operator = c.req.param("operator").toLowerCase();

  try {
    const query = `
      select
        v.id,
        v.machine_id as "machineId",
        v.evidence_hash as "evidenceHash",
        v.reported_by as "reportedBy",
        v.tx_hash as "txHash",
        v.block_timestamp as "blockTimestamp"
      from ${PONDER_SQL}.policy_violations v
      join ${PONDER_SQL}.machines m on m.id = v.machine_id
      where m.operator = $1
      order by v.block_timestamp desc
      limit 50
    `;
    const { rows } = await pool.query(query, [operator]);

    return c.json({
      data: rows,
      meta: { count: rows.length },
    });
  } catch {
    return c.json({ data: [], meta: { count: 0 } });
  }
});

export default fleetsRoute;
