import { Hono } from "hono";
import { BURN_ADDRESS, createDefaultBurnReader, type BurnReader } from "../services/burn-reader";

/** $HEPH burn API. Figures come from the chain; unavailable is reported as such, never as 0. */
export function createBurnsRoute(reader: BurnReader | null = createDefaultBurnReader()) {
  const route = new Hono();

  const unavailable = {
    error: { code: "BURN_DATA_UNAVAILABLE", message: "Burn data is unavailable right now" },
  };

  async function snapshot() {
    if (!reader) return null;
    return reader.read().catch(() => null);
  }

  /** GET /api/burns — burn transfers, newest first. */
  route.get("/", async (c) => {
    const requested = Number(c.req.query("limit") ?? 50);
    const limit = Number.isInteger(requested) && requested > 0 ? Math.min(requested, 100) : 50;
    const data = await snapshot();
    if (!data) return c.json(unavailable, 503);
    const events = data.events.slice(0, limit);
    return c.json({
      data: events,
      meta: {
        count: events.length,
        limit,
        asOfBlock: data.asOfBlock,
        historyComplete: data.historyComplete,
      },
    });
  });

  /** GET /api/burns/summary — total $HEPH held by the burn address. */
  route.get("/summary", async (c) => {
    const data = await snapshot();
    if (!data) return c.json(unavailable, 503);
    return c.json({
      data: {
        totalHephBurned: data.totalHephBurned,
        totalBurnEvents: data.events.length,
        bySource: data.bySource,
        historyComplete: data.historyComplete,
        asOfBlock: data.asOfBlock,
        token: data.token,
        burnAddress: BURN_ADDRESS,
      },
    });
  });

  return route;
}

export default createBurnsRoute();
