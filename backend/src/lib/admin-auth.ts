import { createHash, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { getSessionUser } from "../routes/auth";

/** Wallets allowed to administer campaigns, from HEPH_ADMIN_WALLETS (comma separated). */
export function getTeamWallets(): Set<string> {
  return new Set(
    (process.env.HEPH_ADMIN_WALLETS ?? "")
      .split(",")
      .map((wallet) => wallet.trim().toLowerCase())
      .filter((wallet) => /^0x[0-9a-f]{40}$/.test(wallet)),
  );
}

function sameSecret(a: string, b: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/**
 * Returns who is administering, or null.
 *
 * Only proof of possession counts: the ADMIN_API_KEY secret (there is no default), or a
 * signed-in (SIWE) session of a team wallet. A wallet address sent by the client proves
 * nothing, because team addresses are public.
 */
export function getAdminIdentity(c: Context): string | null {
  const bearer = c.req
    .header("authorization")
    ?.replace(/^Bearer\s+/i, "")
    .trim();
  const adminKey = process.env.ADMIN_API_KEY;
  const providedKey = c.req.header("x-admin-key")?.trim() || bearer;
  if (adminKey && providedKey && sameSecret(providedKey, adminKey)) return "admin-key";

  const team = getTeamWallets();
  for (const token of [bearer, getCookie(c, "heph_session")]) {
    const wallet = token ? getSessionUser(token) : null;
    if (wallet && team.has(wallet.toLowerCase())) return wallet.toLowerCase();
  }
  return null;
}
