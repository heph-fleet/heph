import { ANAMNESIS_EVENT_TYPE } from "@heph/anamnesis";
import { Hono } from "hono";
import { getAdminIdentity } from "../lib/admin-auth";
import { clientIp } from "../lib/client-ip";
import { createRateLimiter } from "../services/rate-limit";
import { createCaptchaVerifier, type CaptchaVerifier } from "../services/sim/session";
import {
  createPgApplicationStore,
  parseApplication,
  type ApplicationStore,
} from "../services/bazaar-applications";
import {
  bazaarChainId,
  createPgBazaarStore,
  machineVendors,
  vendorStats,
  type BazaarStore,
} from "../services/bazaar-stats";

const HOUR = 60 * 60_000;

export function createBazaarRoute(
  deps: {
    captcha?: CaptchaVerifier | null;
    store?: ApplicationStore;
    records?: BazaarStore;
    chainId?: number;
    now?: () => number;
  } = {},
) {
  const store = deps.store ?? createPgApplicationStore();
  const limit = createRateLimiter({ limit: 5, windowMs: HOUR, now: deps.now ?? Date.now });
  const records = deps.records ?? createPgBazaarStore();
  const chainId = () => deps.chainId ?? bazaarChainId();
  const route = new Hono();

  /** Machine purchases per vendor, counted from Anamnesis records. */
  route.get("/stats", async (c) => {
    try {
      const rows = await records.records([
        ANAMNESIS_EVENT_TYPE.VENDOR_PURCHASE,
        ANAMNESIS_EVENT_TYPE.VENDOR_RECEIPT,
      ]);
      c.header("Cache-Control", "public, max-age=15");
      return c.json({ ok: true, data: { vendors: vendorStats(rows, chainId()) } });
    } catch (error) {
      console.error("[bazaar] stats unavailable:", (error as Error).message);
      return c.json({ ok: false, error: "Bazaar figures are unavailable." }, 503);
    }
  });

  /** One machine's enabled vendors and recent purchases. */
  route.get("/machines/:machineId", async (c) => {
    const machineId = c.req.param("machineId").toLowerCase();
    if (!/^0x[0-9a-f]{64}$/.test(machineId)) {
      return c.json({ ok: false, error: "Not a machine id." }, 400);
    }
    try {
      const rows = await records.records(
        [
          ANAMNESIS_EVENT_TYPE.VENDOR_ENABLED,
          ANAMNESIS_EVENT_TYPE.VENDOR_UPDATED,
          ANAMNESIS_EVENT_TYPE.VENDOR_DISABLED,
          ANAMNESIS_EVENT_TYPE.VENDOR_PURCHASE,
        ],
        machineId,
      );
      return c.json({ ok: true, data: machineVendors(rows, chainId()) });
    } catch (error) {
      console.error("[bazaar] machine figures unavailable:", (error as Error).message);
      return c.json({ ok: false, error: "Bazaar figures are unavailable." }, 503);
    }
  });

  /** Sends a vendor application to the team. Nothing is published from it. */
  route.post("/apply", async (c) => {
    const hit = limit.hit(clientIp(c));
    if (!hit.ok) {
      c.header("Retry-After", String(hit.retryAfterSec));
      return c.json({ ok: false, error: "Too many requests. Please try again later." }, 429);
    }
    const body = await c.req.json<Record<string, unknown>>().catch(() => null);
    const verify = deps.captcha === undefined ? createCaptchaVerifier() : deps.captcha;
    if (!verify) return c.json({ ok: false, error: "The captcha is not set up." }, 503);
    const token = body?.captchaToken;
    if (typeof token !== "string" || !token || token.length > 2_048) {
      return c.json({ ok: false, error: "Complete the captcha first." }, 400);
    }
    try {
      if (!(await verify(token, clientIp(c)))) {
        return c.json({ ok: false, error: "Captcha failed. Try again." }, 400);
      }
    } catch {
      return c.json({ ok: false, error: "The captcha could not be checked. Try again." }, 503);
    }
    const parsed = parseApplication(body);
    if (!parsed.ok) {
      return c.json({ ok: false, error: `Check the field: ${parsed.field}.` }, 400);
    }
    try {
      return c.json({ ok: true, data: { id: await store.add(parsed.value) } });
    } catch (error) {
      console.error("[bazaar] application not stored:", (error as Error).message);
      return c.json({ ok: false, error: "Something went wrong. Please try again." }, 500);
    }
  });

  /** The team's list of applications. */
  route.get("/applications", async (c) => {
    if (!getAdminIdentity(c)) return c.json({ ok: false, error: "Not authorized." }, 401);
    c.header("Cache-Control", "no-store");
    return c.json({ ok: true, data: await store.list() });
  });

  return route;
}

export default createBazaarRoute();
