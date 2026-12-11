import { Hono } from "hono";
import { getActiveChain } from "@heph/shared/chains";
import { vendors } from "@heph/shared/bazaar";
import { releases } from "@heph/shared/roadmap";
import { clientIp } from "../lib/client-ip";
import { bazaarChainId } from "../services/bazaar-stats";
import { parseReferenceConfig } from "../services/passport";
import { createRateLimiter } from "../services/rate-limit";
import { getSimMachineId } from "../services/sim/identity";
import { createStatsService } from "../services/stats/service";
import { createPgStatsSources } from "../services/stats/sources-pg";
import type { MachineKind } from "../services/stats/types";

const MAX_PAGE = 100;

/** Public figures. No key is needed; every figure links to the list behind it. */
export function createStatsRoute(deps: { service?: ReturnType<typeof createStatsService> } = {}) {
  const route = new Hono();
  const limiter = createRateLimiter({
    limit: process.env.NODE_ENV === "production" ? 60 : 600,
    windowMs: 60_000,
  });
  let created: ReturnType<typeof createStatsService> | null = deps.service ?? null;
  let origin = "";

  function service() {
    if (created) return created;
    const chainId = bazaarChainId();
    const explorerBase = (
      getActiveChain(chainId).blockExplorers?.default.url ?? "https://robinhoodchain.blockscout.com"
    ).replace(/\/$/, "");
    const site = (process.env.PUBLIC_SITE_URL ?? "https://www.hephfleet.tech").replace(/\/$/, "");
    const reference = new Set(
      parseReferenceConfig(process.env.PASSPORT_REFERENCE_MACHINES).machines.map((m) =>
        m.machineId.toLowerCase(),
      ),
    );
    created = createStatsService({
      sources: createPgStatsSources(),
      kindOf: (machineId): MachineKind => {
        const id = machineId.toLowerCase();
        if (id === getSimMachineId()) return "simulation";
        return reference.has(id) ? "reference" : "thirdParty";
      },
      simMachineId: getSimMachineId,
      explorer: (path, value) => `${explorerBase}/${path}/${value}`,
      siteUrl: (path) => `${site}${path}`,
      releases,
      vendors,
      hephDecimals: 18,
      sourceBase: () => (process.env.PUBLIC_API_URL ?? origin).replace(/\/$/, ""),
    });
    return created;
  }

  route.use("*", async (c, next) => {
    origin = new URL(c.req.url).origin;
    const hit = limiter.hit(clientIp(c));
    if (!hit.ok) {
      c.header("Retry-After", String(hit.retryAfterSec));
      return c.json({ ok: false, error: "Too many requests. Please try again later." }, 429);
    }
    c.header("Cache-Control", "public, max-age=60");
    await next();
  });

  route.onError((error, c) => {
    console.error("[stats] unavailable:", error.message);
    return c.json({ ok: false, error: "Figures are unavailable right now." }, 503);
  });

  route.get("/", async (c) => {
    try {
      return c.json({ ok: true, data: await service().snapshot() });
    } catch (error) {
      console.error("[stats] unavailable:", (error as Error).message);
      return c.json({ ok: false, error: "Figures are unavailable right now." }, 503);
    }
  });

  route.get("/history", async (c) => {
    const key = c.req.query("key") ?? "";
    const series = await service()
      .history(key)
      .catch(() => "unavailable" as const);
    if (series === null) return c.json({ ok: false, error: "No daily series for this key." }, 404);
    if (series === "unavailable") {
      return c.json({ ok: false, error: "Figures are unavailable right now." }, 503);
    }
    return c.json({ ok: true, data: { key, points: series } });
  });

  route.get("/:key/items", async (c) => {
    const offset = Math.max(0, Math.floor(Number(c.req.query("offset") ?? 0)) || 0);
    const asked = Math.floor(Number(c.req.query("limit") ?? 50)) || 50;
    const limit = Math.min(MAX_PAGE, Math.max(1, asked));
    const result = await service()
      .items(c.req.param("key"), offset, limit)
      .catch(() => ({ unavailable: true as const }));
    if (result === null) return c.json({ ok: false, error: "Unknown figure." }, 404);
    if (result.unavailable) {
      return c.json({ ok: false, error: "Figures are unavailable right now." }, 503);
    }
    return c.json({ ok: true, data: result });
  });

  return route;
}

export default createStatsRoute();
