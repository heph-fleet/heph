import type { Context } from "hono";

/** The visitor's address as the trusted proxy reports it; one shared name without a proxy. */
export function clientIp(c: Context): string {
  const forwarded =
    process.env.TRUST_PROXY === "true"
      ? c.req.header("x-forwarded-for")?.split(",")[0]?.trim()
      : undefined;
  return forwarded || "direct";
}
