import { Hono } from "hono";
import { APP_SCHEMA, PONDER_SQL, pool } from "../db/connection";
import { computeEffectiveTier } from "../services/effective-tier";
import { excludeSimSql } from "../services/sim/identity";

const machinesRoute = new Hono();

/**
 * GET /api/machines
 * Fetches the machine list from the ponder indexer schema with optional filters (tier, frozen, operator).
 */
machinesRoute.get("/", async (c) => {
  const tier = c.req.query("tier");
  const frozen = c.req.query("frozen");
  const operator = c.req.query("operator");
  const limit = Math.min(Number(c.req.query("limit") ?? 50), 100);

  try {
    const conditions: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    if (tier !== undefined) {
      conditions.push(`tier = $${idx++}`);
      values.push(Number(tier));
    }
    if (frozen !== undefined) {
      conditions.push(`frozen = $${idx++}`);
      values.push(frozen === "true");
    }
    if (operator !== undefined) {
      conditions.push(`operator = $${idx++}`);
      values.push(operator.toLowerCase());
    }

    conditions.push(excludeSimSql("m.id"));
    const whereClause = `where ${conditions.join(" and ")}`;

    const query = `
      select
        m.id as "machineId",
        m.account,
        m.operator,
        m.signer,
        m.attestation_hash as "attestationHash",
        m.attestation_valid as "attestationValid",
        m.tier,
        m.frozen,
        m.max_usdg_out_per_swap as "maxUsdgOutPerSwap",
        m.daily_usdg_out_cap as "dailyUsdgOutCap",
        m.policy_enabled as "policyEnabled",
        m.registered_at as "registeredAt",
        m.registered_block as "registeredBlock",
        m.registered_tx as "registeredTx",
        m.last_active_at as "lastActiveAt",
        coalesce((
          select count(*) from ${PONDER_SQL}.policy_violations v where v.machine_id = m.id
        ), 0) as "violations",
        coalesce((
          select total_today from ${PONDER_SQL}.daily_machine_spend d
          where d.id = m.id || ':' || (extract(epoch from now())::bigint / 86400)
        ), 0) as "usedToday",
        coalesce((
          select sum(usdg_out) from ${PONDER_SQL}.swaps s where s.machine_id = m.id
        ), 0) as "totalUsdgOut",
        coalesce((
          select count(*) from ${PONDER_SQL}.swaps s where s.machine_id = m.id
        ), 0) as "totalSwaps",
        coalesce((
          select sum(amount::numeric) from "${APP_SCHEMA}".facilitator_settlements f
          where f.machine_id = lower(m.id) and f.status = 'settled'
        ), 0) as "totalFacilitatorSpent"
      from ${PONDER_SQL}.machines m
      ${whereClause}
      order by m.registered_at desc
      limit $${idx}
    `;
    values.push(limit);

    const { rows } = await pool.query(query, values);

    const enrichedRows = rows.map((row) => ({
      ...row,
      tier: computeEffectiveTier(row),
    }));

    return c.json({
      data: enrichedRows,
      meta: {
        count: enrichedRows.length,
        limit,
      },
    });
  } catch (error) {
    // Log the real cause instead of reporting every failure as "empty".
    console.error(
      "[machines] indexer query failed:",
      error instanceof Error ? error.message : String(error),
    );
    return c.json({
      data: [],
      meta: {
        count: 0,
        status: "indexer_unavailable",
      },
    });
  }
});

/**
 * GET /api/machines/:machineId
 * Fetches the details of a specific machine along with swap volume aggregates.
 */
machinesRoute.get("/:machineId", async (c) => {
  const machineId = c.req.param("machineId");

  try {
    const machineQuery = `
      select
        id as "machineId",
        account,
        operator,
        signer,
        attestation_hash as "attestationHash",
        attestation_valid as "attestationValid",
        tier,
        frozen,
        max_usdg_out_per_swap as "maxUsdgOutPerSwap",
        daily_usdg_out_cap as "dailyUsdgOutCap",
        policy_enabled as "policyEnabled",
        registered_at as "registeredAt",
        registered_block as "registeredBlock",
        registered_tx as "registeredTx",
        last_active_at as "lastActiveAt"
      from ${PONDER_SQL}.machines
      where id = $1
    `;
    const { rows: machineRows } = await pool.query(machineQuery, [machineId]);

    if (machineRows.length === 0) {
      return c.json({ error: "Machine not found in indexer" }, 404);
    }

    const machine = {
      ...machineRows[0],
      tier: computeEffectiveTier(machineRows[0]),
    };

    // Swap aggregate
    const statsQuery = `
      select
        coalesce(sum(amount_in), 0) as "totalVolumeIn",
        coalesce(sum(usdg_out), 0) as "totalUsdgOut",
        count(*) as "totalSwaps"
      from ${PONDER_SQL}.swaps
      where machine_id = $1
    `;
    const { rows: statsRows } = await pool.query(statsQuery, [machineId]);

    // Policy violations & today's usage (Talos)
    const auxQuery = `
      select
        (select count(*) from ${PONDER_SQL}.policy_violations v where v.machine_id = $1) as "violations",
        coalesce((
          select total_today from ${PONDER_SQL}.daily_machine_spend d
          where d.id = $1 || ':' || (extract(epoch from now())::bigint / 86400)
        ), 0) as "usedToday",
        coalesce((
          select sum(amount::numeric) from "${APP_SCHEMA}".facilitator_settlements f
          where f.machine_id = lower($1) and f.status = 'settled'
        ), 0) as "totalFacilitatorSpent"
    `;
    const { rows: auxRows } = await pool.query(auxQuery, [machineId]);

    return c.json({
      data: {
        ...machine,
        totals: statsRows[0] ?? {
          totalVolumeIn: "0",
          totalUsdgOut: "0",
          totalSwaps: 0,
        },
        violations: Number(auxRows[0]?.violations ?? 0),
        usedToday: String(auxRows[0]?.usedToday ?? "0"),
        totalFacilitatorSpent: String(auxRows[0]?.totalFacilitatorSpent ?? "0"),
      },
    });
  } catch {
    return c.json({ error: "Indexer service unavailable" }, 503);
  }
});

/**
 * GET /api/machines/:machineId/activity
 * Fetches the machine's swap and payment history.
 */
machinesRoute.get("/:machineId/activity", async (c) => {
  const machineId = c.req.param("machineId");
  const limit = Math.min(Number(c.req.query("limit") ?? 20), 50);

  try {
    const query = `
      select
        id,
        machine_id as "machineId",
        account,
        token_in as "tokenIn",
        token_out as "tokenOut",
        amount_in as "amountIn",
        amount_out as "amountOut",
        usdg_out as "usdgOut",
        protocol_fee as "protocolFee",
        tx_hash as "txHash",
        block_number as "blockNumber",
        block_timestamp as "blockTimestamp"
      from ${PONDER_SQL}.swaps
      where machine_id = $1
      order by block_timestamp desc
      limit $2
    `;
    const { rows } = await pool.query(query, [machineId, limit]);

    return c.json({
      data: rows,
      meta: { count: rows.length },
    });
  } catch {
    return c.json({
      data: [],
      meta: { count: 0, status: "unavailable" },
    });
  }
});

/**
 * GET /api/machines/:machineId/passport
 * Fetches the public identity passport data and device reputation.
 */
machinesRoute.get("/:machineId/passport", async (c) => {
  const machineId = c.req.param("machineId");

  try {
    const query = `
      select
        m.id as "machineId",
        m.account,
        m.operator,
        m.signer,
        m.attestation_hash as "attestationHash",
        m.attestation_valid as "attestationValid",
        m.tier,
        m.frozen,
        m.registered_at as "registeredAt",
        m.registered_block as "registeredBlock",
        m.registered_tx as "registeredTx",
        m.last_active_at as "lastActiveAt",
        coalesce(sum(s.usdg_out), 0) as "lifetimeUsdgOut",
        count(s.id) as "totalSuccessfulSwaps"
      from ${PONDER_SQL}.machines m
      left join ${PONDER_SQL}.swaps s on s.machine_id = m.id
      where m.id = $1
      group by m.id
    `;
    const { rows } = await pool.query(query, [machineId]);

    if (rows.length === 0) {
      return c.json({ error: "Machine passport not found" }, 404);
    }

    const row = rows[0];
    const tierNames = ["Bronze", "Silver", "Gold"];

    return c.json({
      data: {
        passportVersion: 1,
        machineId: row.machineId,
        account: row.account,
        operator: row.operator,
        signer: row.signer,
        tierName: tierNames[row.tier] ?? "Bronze",
        tier: row.tier,
        hardwareAttestation: {
          hash: row.attestationHash,
          valid: row.attestationValid,
        },
        status: row.frozen ? "FROZEN" : "ACTIVE",
        registeredAt: row.registeredAt,
        registeredBlock: row.registeredBlock,
        registeredTx: row.registeredTx,
        lastActiveAt: row.lastActiveAt,
        metrics: {
          lifetimeUsdgOut: row.lifetimeUsdgOut,
          totalSuccessfulSwaps: Number(row.totalSuccessfulSwaps),
        },
      },
    });
  } catch (error) {
    console.error(
      "[machines] passport query failed:",
      error instanceof Error ? error.message : String(error),
    );
    return c.json({ error: "Passport service unavailable" }, 503);
  }
});

export default machinesRoute;
