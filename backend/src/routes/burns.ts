import { Hono } from "hono";
import { pool } from "../db/connection";

const burnsRoute = new Hono();

/**
 * GET /api/burns
 * Fetches the $HEPH burn (Forged) event history from the indexer.
 */
burnsRoute.get("/", async (c) => {
  const limit = Math.min(Number(c.req.query("limit") ?? 50), 100);

  try {
    const query = `
      select 
        id,
        source,
        amount_heph as "amountHeph",
        tx_hash as "txHash",
        block_timestamp as "blockTimestamp"
      from ponder.burns
      order by block_timestamp desc
      limit $1
    `;
    const { rows } = await pool.query(query, [limit]);

    return c.json({
      data: rows,
      meta: { count: rows.length, limit },
    });
  } catch {
    return c.json({ data: [], meta: { count: 0, status: "empty_or_unavailable" } });
  }
});

/**
 * GET /api/burns/summary
 * Fetches the total accumulated $HEPH that has been permanently burned.
 */
burnsRoute.get("/summary", async (c) => {
  try {
    const query = `
      select 
        coalesce(sum(amount_heph), 0) as "totalHephBurned",
        count(*) as "totalBurnEvents"
      from ponder.burns
    `;
    const { rows } = await pool.query(query);

    return c.json({
      data: rows[0] ?? {
        totalHephBurned: "0",
        totalBurnEvents: 0,
      },
    });
  } catch {
    return c.json({
      data: {
        totalHephBurned: "0",
        totalBurnEvents: 0,
        status: "empty_or_unavailable",
      },
    });
  }
});

export default burnsRoute;
