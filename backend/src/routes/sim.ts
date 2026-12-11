import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { clientIp } from "../lib/client-ip";
import { createRateLimiter } from "../services/rate-limit";
import { SIM_LIMITS } from "../services/sim/config";
import { getSimService } from "../services/sim/runtime";
import {
  ONCHAIN_ACTIONS,
  SIM_ACTIONS,
  SimError,
  type SimActionName,
  type SimEvent,
} from "../services/sim/service";
import {
  createCaptchaVerifier,
  createSimToken,
  readSimToken,
  type CaptchaVerifier,
} from "../services/sim/session";

const MAX_STREAMS = 200;
const HEARTBEAT_MS = 15_000;

/** REST and SSE API of the public simulator (`/v1/sim/*`). */
export function createSimRoute(
  deps: { captcha?: CaptchaVerifier | null; now?: () => number } = {},
) {
  const now = deps.now ?? Date.now;
  const limiter = (limit: number) =>
    createRateLimiter({ limit, windowMs: SIM_LIMITS.actionWindowMs, now });
  const perIp = limiter(SIM_LIMITS.actionsPerWindow);
  const perSession = limiter(SIM_LIMITS.actionsPerWindow);
  const sessions = limiter(20);
  /** Requests that send nothing still need a bound. */
  const reads = limiter(60);

  const route = new Hono();

  // A disabled simulator does not exist for the public.
  route.use("*", async (c, next) => {
    if (!getSimService()) return c.json({ error: "Not found" }, 404);
    c.header("Cache-Control", "no-store");
    await next();
  });

  const tooMany = (c: Context, retryAfterSec: number) => {
    c.header("Retry-After", String(retryAfterSec));
    return c.json(
      { error: "Too many actions. Please wait a moment.", code: "RATE_LIMITED", retryAfterSec },
      429,
    );
  };

  route.post("/session", async (c) => {
    const verify = deps.captcha === undefined ? createCaptchaVerifier() : deps.captcha;
    if (!verify) return c.json({ error: "The simulator is not available." }, 503);
    const ip = clientIp(c);
    const limit = sessions.hit(ip);
    if (!limit.ok) return tooMany(c, limit.retryAfterSec);
    const body = await c.req.json<{ captchaToken?: unknown }>().catch(() => null);
    const token = typeof body?.captchaToken === "string" ? body.captchaToken : "";
    if (!token || token.length > 2_048) {
      return c.json({ error: "Complete the captcha first.", code: "CAPTCHA_REQUIRED" }, 401);
    }
    let passed = false;
    try {
      passed = await verify(token, ip);
    } catch {
      return c.json({ error: "The captcha could not be checked. Try again." }, 503);
    }
    if (!passed) {
      return c.json({ error: "Captcha failed. Try again.", code: "CAPTCHA_FAILED" }, 401);
    }
    return c.json(createSimToken(now()), 201);
  });

  route.post("/action", async (c) => {
    const bearer = c.req
      .header("authorization")
      ?.replace(/^Bearer\s+/i, "")
      .trim();
    const session = readSimToken(bearer, now());
    if (!session) {
      return c.json({ error: "Start a session first.", code: "SESSION_REQUIRED" }, 401);
    }
    const body = await c.req.json<{ action?: unknown }>().catch(() => null);
    const action = body?.action as SimActionName;
    if (!SIM_ACTIONS.includes(action)) {
      return c.json({ error: "Unknown action.", code: "UNKNOWN_ACTION" }, 400);
    }
    const ip = clientIp(c);
    const hits = ONCHAIN_ACTIONS.includes(action)
      ? [perIp.hit(ip), perSession.hit(session)]
      : [reads.hit(ip)];
    const limited = hits.find((hit) => !hit.ok);
    if (limited && !limited.ok) return tooMany(c, limited.retryAfterSec);

    try {
      return c.json({ data: await getSimService()!.perform(action) });
    } catch (error) {
      if (error instanceof SimError) {
        if (error.retryAfterSec) c.header("Retry-After", String(error.retryAfterSec));
        return c.json(
          { error: error.message, code: error.code, retryAfterSec: error.retryAfterSec },
          error.status,
        );
      }
      console.error("[sim] action failed:", error instanceof Error ? error.message : error);
      return c.json({ error: "Chain busy, try again.", code: "CHAIN_BUSY" }, 503);
    }
  });

  route.get("/state", async (c) => {
    try {
      return c.json({ data: await getSimService()!.state() });
    } catch (error) {
      console.error("[sim] state failed:", error instanceof Error ? error.message : error);
      return c.json({ error: "Chain busy, try again.", code: "CHAIN_BUSY" }, 503);
    }
  });

  route.get("/events", (c) => {
    const service = getSimService()!;
    if (service.listenerCount() >= MAX_STREAMS) {
      return c.json({ error: "Too many viewers. Try again shortly." }, 503);
    }
    return streamSSE(c, async (stream) => {
      const queue: SimEvent[] = [];
      let wake: () => void = () => {};
      const unsubscribe = service.subscribe((event) => {
        queue.push(event);
        wake();
      });
      stream.onAbort(() => {
        unsubscribe();
        wake();
      });
      try {
        await stream.writeSSE({ event: "ready", data: "{}" });
        while (!stream.aborted && !stream.closed) {
          if (!queue.length) {
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, HEARTBEAT_MS);
              wake = () => {
                clearTimeout(timer);
                resolve();
              };
            });
          }
          const event = queue.shift();
          await stream.writeSSE(
            event
              ? { event: event.type, data: JSON.stringify(event) }
              : { event: "ping", data: "{}" },
          );
        }
      } finally {
        unsubscribe();
      }
    });
  });

  return route;
}

export default createSimRoute();
