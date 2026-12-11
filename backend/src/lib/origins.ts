/**
 * Single source of truth for which web origins / domains the backend trusts.
 *
 * Rules (fail-closed):
 *  - Allowed origins come ONLY from FRONTEND_URL (comma separated, exact match).
 *    There are no wildcard or suffix rules (no `*.vercel.app`, no `*.up.railway.app`).
 *  - `localhost` / `127.0.0.1` are accepted only outside production.
 *  - Every environment (staging, production) lists its own frontend in its own env.
 */

const LOCAL_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1)$/;

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

/** Normalizes an origin string to `scheme://host[:port]` in lowercase, or null when invalid. */
export function normalizeOrigin(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin.toLowerCase();
  } catch {
    return null;
  }
}

/** True when FRONTEND_URL contains the development-only wildcard `*`. */
export function frontendUrlHasWildcard(): boolean {
  return (process.env.FRONTEND_URL ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .includes("*");
}

/** Exact origins configured in FRONTEND_URL. */
export function getAllowedOrigins(): string[] {
  return (process.env.FRONTEND_URL ?? "")
    .split(",")
    .map(normalizeOrigin)
    .filter((origin): origin is string => origin !== null);
}

/**
 * Whether a browser `Origin` header value is trusted.
 * Outside production, an unset FRONTEND_URL or an explicit `*` allows any origin (local smoke tests).
 */
export function isOriginAllowed(origin: string): boolean {
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;

  if (!isProduction()) {
    if (LOCAL_ORIGIN_RE.test(normalized)) return true;
    if (!process.env.FRONTEND_URL || frontendUrlHasWildcard()) return true;
  }

  return getAllowedOrigins().includes(normalized);
}

/** Host (with port when present) of every origin in FRONTEND_URL. */
function getFrontendHosts(): string[] {
  return getAllowedOrigins().map((origin) => new URL(origin).host.toLowerCase());
}

/**
 * Domains accepted inside a SIWE message (`<domain> wants you to sign in ...`).
 * Union of ALLOWED_AUTH_DOMAINS and the hosts of FRONTEND_URL. When neither is configured,
 * fall back to the official production hosts.
 */
export function getAllowedAuthDomains(): string[] {
  const explicit = (process.env.ALLOWED_AUTH_DOMAINS ?? "")
    .split(",")
    .map((domain) => domain.trim().toLowerCase())
    .filter(Boolean);
  const merged = [...new Set([...explicit, ...getFrontendHosts()])];
  return merged.length > 0 ? merged : ["hephfleet.tech", "www.hephfleet.tech"];
}

/** Whether the domain from a SIWE message is trusted. */
export function isAuthDomainAllowed(domain: string): boolean {
  const full = domain.trim().toLowerCase();
  if (!full) return false;
  const host = full.split(":")[0] ?? "";

  if (!isProduction() && LOCAL_HOST_RE.test(host)) return true;

  const allowed = getAllowedAuthDomains();
  return allowed.includes(full) || allowed.includes(host);
}

/** Allowed `SameSite` values for the session cookie. */
export type SessionSameSite = "None" | "Lax" | "Strict";

/**
 * SameSite attribute of the session cookie.
 * Defaults to `None` in production (unchanged behavior, works across sites) and `Lax` elsewhere.
 * Set SESSION_COOKIE_SAMESITE=Lax once the frontend and API share one site
 * (e.g. www.hephfleet.tech + api.hephfleet.tech). State-changing requests are additionally
 * protected by the Origin check regardless of this value.
 */
export function getSessionSameSite(): SessionSameSite {
  const raw = (process.env.SESSION_COOKIE_SAMESITE ?? "").trim().toLowerCase();
  if (raw === "none") return "None";
  if (raw === "lax") return "Lax";
  if (raw === "strict") return "Strict";
  return isProduction() ? "None" : "Lax";
}

/**
 * Public base URL of this API as advertised to clients (e.g. in x402 `resource`).
 * Priority: PUBLIC_API_URL, then the request's own origin (honoring forwarded headers only
 * when TRUST_PROXY=true), so no domain is hardcoded in code.
 */
export function getPublicBaseUrl(request: Request): string {
  const configured = process.env.PUBLIC_API_URL
    ? normalizeOrigin(process.env.PUBLIC_API_URL)
    : null;
  if (configured) return configured;

  const url = new URL(request.url);
  if (process.env.TRUST_PROXY === "true") {
    const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
    const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    if (host) {
      const candidate = normalizeOrigin(`${proto === "http" ? "http" : "https"}://${host}`);
      if (candidate) return candidate;
    }
  }
  return url.origin.toLowerCase();
}
