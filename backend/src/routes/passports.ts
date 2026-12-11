import { Hono, type Context } from "hono";
import { getActiveChain } from "@heph/shared/chains";
import { pool } from "../db/connection";
import {
  PassportError,
  createPassportService,
  parseReferenceConfig,
  setPassportDemoOverride,
  type ReferenceConfig,
} from "../services/passport";
import { createViemLiveReader } from "../services/passport-live";
import { createPgPassportStore } from "../services/passport-store";
import { createRateLimiter } from "../services/rate-limit";
import { isLocalEnvironment } from "../lib/environment";

/** GET /v1/passports, /v1/passports/:id, /v1/passports/:id/activity. Public, read-only. */
export function createPassportsRoute(deps?: {
  service?: ReturnType<typeof createPassportService>;
  limiter?: ReturnType<typeof createRateLimiter>;
}) {
  const route = new Hono();
  const defaultLimit = process.env.NODE_ENV === "production" ? 60 : 600;
  const limiter = deps?.limiter ?? createRateLimiter({ limit: defaultLimit, windowMs: 60_000 });
  const trustProxy = process.env.TRUST_PROXY === "true";

  let service = deps?.service;
  function getService() {
    if (service) return service;
    let config: ReferenceConfig;
    try {
      config = parseReferenceConfig(process.env.PASSPORT_REFERENCE_MACHINES);
    } catch {
      return null;
    }
    service = createPassportService({
      store: createPgPassportStore(pool),
      live: createViemLiveReader(process.env.RPC_URL),
      config,
      chainId: getActiveChain().id,
    });
    return service;
  }

  route.use("*", async (c, next) => {
    // Only trust X-Forwarded-For when TRUST_PROXY=true (behind the Railway proxy).
    const fwd = trustProxy ? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() : undefined;
    const verdict = limiter.hit(fwd || "direct");
    if (!verdict.ok) {
      c.header("Retry-After", String(verdict.retryAfterSec));
      c.header("Cache-Control", "no-store");
      return c.json({ error: { code: "RATE_LIMITED", message: "Too many requests" } }, 429);
    }
    await next();
    // Cache bust request from live dashboard / demo: bypass HTTP cache.
    const hasBust = c.req.query("_t") || c.req.header("cache-control")?.includes("no-cache");
    c.header(
      "Cache-Control",
      c.res.status === 200 ? (hasBust ? "no-store" : "public, max-age=10") : "no-store",
    );
  });

  function fail(c: Context, e: unknown) {
    if (e instanceof PassportError) {
      return c.json({ error: { code: e.code, message: e.message } }, e.status);
    }
    // Internal error details are not sent to the client.
    return c.json({ error: { code: "INTERNAL", message: "Passport service unavailable" } }, 503);
  }

  function notConfigured(c: Context) {
    return c.json(
      { error: { code: "CONFIG_INVALID", message: "Invalid Passport configuration" } },
      503,
    );
  }

  route.get("/", async (c) => {
    const svc = getService();
    if (!svc) return notConfigured(c);
    try {
      const { data, missing } = await svc.list();
      return c.json({ data, meta: { count: data.length, curated: true, missing } });
    } catch (e) {
      return fail(c, e);
    }
  });

  route.get("/:id", async (c) => {
    const svc = getService();
    if (!svc) return notConfigured(c);
    try {
      return c.json({ data: await svc.get(c.req.param("id")) });
    } catch (e) {
      return fail(c, e);
    }
  });

  route.get("/:id/chains", async (c) => {
    const svc = getService();
    if (!svc) return notConfigured(c);
    try {
      return c.json(await svc.omnichainStatus(c.req.param("id")));
    } catch (e) {
      return fail(c, e);
    }
  });

  route.get("/:id/activity", async (c) => {
    const svc = getService();
    if (!svc) return notConfigured(c);
    const limit = Number(c.req.query("limit") ?? 20);
    try {
      return c.json(
        await svc.activity(
          c.req.param("id"),
          Number.isFinite(limit) ? limit : 20,
          c.req.query("cursor") ?? null,
        ),
      );
    } catch (e) {
      return fail(c, e);
    }
  });

  if (isLocalEnvironment()) {
    route.post("/:id/demo-override", async (c) => {
      const id = c.req.param("id");
      const body = await c.req.json().catch(() => ({}));
      if (body.reset) {
        setPassportDemoOverride(id, null);
        return c.json({ status: "ok", override: null });
      }
      setPassportDemoOverride(id, {
        machineFrozen: body.machineFrozen,
        version: body.version,
      });
      return c.json({ status: "ok", override: body });
    });
  }

  return route;
}

export default createPassportsRoute();
