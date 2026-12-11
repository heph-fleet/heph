import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import app from "../src/app";
import {
  getAllowedAuthDomains,
  getPublicBaseUrl,
  getSessionSameSite,
  isAuthDomainAllowed,
  isOriginAllowed,
  normalizeOrigin,
} from "../src/lib/origins";

const ENV_KEYS = [
  "NODE_ENV",
  "FRONTEND_URL",
  "ALLOWED_AUTH_DOMAINS",
  "SESSION_COOKIE_SAMESITE",
  "PUBLIC_API_URL",
  "TRUST_PROXY",
] as const;

const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

function useProduction(frontendUrl: string) {
  process.env.NODE_ENV = "production";
  process.env.FRONTEND_URL = frontendUrl;
  delete process.env.ALLOWED_AUTH_DOMAINS;
}

describe("origin allowlist (production, exact match only)", () => {
  it("accepts only origins listed in FRONTEND_URL", () => {
    useProduction("https://www.hephfleet.tech, https://hephfleet.tech/");

    expect(isOriginAllowed("https://www.hephfleet.tech")).toBe(true);
    expect(isOriginAllowed("https://hephfleet.tech")).toBe(true);
    expect(isOriginAllowed("HTTPS://WWW.HEPHFLEET.TECH")).toBe(true);
  });

  it("rejects wildcard-style hosts that used to be trusted", () => {
    useProduction("https://www.hephfleet.tech");

    expect(isOriginAllowed("https://attacker-demo.vercel.app")).toBe(false);
    expect(isOriginAllowed("https://anything.up.railway.app")).toBe(false);
    expect(isOriginAllowed("https://heph.network")).toBe(false);
    expect(isOriginAllowed("https://random.heph.network")).toBe(false);
    expect(isOriginAllowed("https://other.hephfleet.tech")).toBe(false);
  });

  it("rejects look-alike, scheme-downgraded, localhost and null origins", () => {
    useProduction("https://www.hephfleet.tech");

    expect(isOriginAllowed("https://www.hephfleet.tech.evil.com")).toBe(false);
    expect(isOriginAllowed("http://www.hephfleet.tech")).toBe(false);
    expect(isOriginAllowed("http://localhost:3000")).toBe(false);
    expect(isOriginAllowed("null")).toBe(false);
    expect(isOriginAllowed("")).toBe(false);
  });

  it("allows localhost and unset FRONTEND_URL only outside production", () => {
    process.env.NODE_ENV = "test";
    process.env.FRONTEND_URL = "https://staging.hephfleet.tech";
    expect(isOriginAllowed("http://localhost:3000")).toBe(true);
    expect(isOriginAllowed("https://evil.example")).toBe(false);

    delete process.env.FRONTEND_URL;
    expect(isOriginAllowed("https://anything.example")).toBe(true);
  });

  it("normalizes origins and rejects invalid values", () => {
    expect(normalizeOrigin("https://Www.HephFleet.tech/path?x=1")).toBe(
      "https://www.hephfleet.tech",
    );
    expect(normalizeOrigin("ftp://hephfleet.tech")).toBeNull();
    expect(normalizeOrigin("not a url")).toBeNull();
  });
});

describe("SIWE domain allowlist", () => {
  it("accepts the frontend hosts and rejects heph.network / vercel.app in production", () => {
    useProduction("https://www.hephfleet.tech,https://hephfleet.tech");

    expect(isAuthDomainAllowed("www.hephfleet.tech")).toBe(true);
    expect(isAuthDomainAllowed("hephfleet.tech")).toBe(true);
    expect(isAuthDomainAllowed("heph.network")).toBe(false);
    expect(isAuthDomainAllowed("app.heph.network")).toBe(false);
    expect(isAuthDomainAllowed("attacker.vercel.app")).toBe(false);
    expect(isAuthDomainAllowed("localhost:3000")).toBe(false);
  });

  it("merges ALLOWED_AUTH_DOMAINS with FRONTEND_URL hosts", () => {
    useProduction("https://staging.hephfleet.tech");
    process.env.ALLOWED_AUTH_DOMAINS = "extra.hephfleet.tech";

    expect(getAllowedAuthDomains().sort()).toEqual([
      "extra.hephfleet.tech",
      "staging.hephfleet.tech",
    ]);
    expect(isAuthDomainAllowed("extra.hephfleet.tech")).toBe(true);
    expect(isAuthDomainAllowed("www.hephfleet.tech")).toBe(false);
  });

  it("falls back to the official hosts only when nothing is configured, localhost only in dev", () => {
    process.env.NODE_ENV = "test";
    delete process.env.FRONTEND_URL;
    delete process.env.ALLOWED_AUTH_DOMAINS;

    expect(isAuthDomainAllowed("www.hephfleet.tech")).toBe(true);
    expect(isAuthDomainAllowed("localhost:3000")).toBe(true);
    expect(isAuthDomainAllowed("heph.network")).toBe(false);
  });
});

describe("session cookie SameSite", () => {
  it("defaults to None in production and Lax elsewhere", () => {
    delete process.env.SESSION_COOKIE_SAMESITE;
    process.env.NODE_ENV = "production";
    expect(getSessionSameSite()).toBe("None");
    process.env.NODE_ENV = "test";
    expect(getSessionSameSite()).toBe("Lax");
  });

  it("can be overridden and ignores invalid values", () => {
    process.env.NODE_ENV = "production";
    process.env.SESSION_COOKIE_SAMESITE = "lax";
    expect(getSessionSameSite()).toBe("Lax");
    process.env.SESSION_COOKIE_SAMESITE = "strict";
    expect(getSessionSameSite()).toBe("Strict");
    process.env.SESSION_COOKIE_SAMESITE = "banana";
    expect(getSessionSameSite()).toBe("None");
  });
});

describe("public API base URL (no hardcoded domain)", () => {
  it("prefers PUBLIC_API_URL", () => {
    process.env.PUBLIC_API_URL = "https://api.hephfleet.tech/";
    const request = new Request("http://internal:3000/v1/charge/x");
    expect(getPublicBaseUrl(request)).toBe("https://api.hephfleet.tech");
  });

  it("uses forwarded headers only when TRUST_PROXY=true", () => {
    delete process.env.PUBLIC_API_URL;
    const headers = {
      "x-forwarded-host": "api-staging.hephfleet.tech",
      "x-forwarded-proto": "https",
    };

    process.env.TRUST_PROXY = "true";
    expect(getPublicBaseUrl(new Request("http://internal:3000/x", { headers }))).toBe(
      "https://api-staging.hephfleet.tech",
    );

    process.env.TRUST_PROXY = "false";
    expect(getPublicBaseUrl(new Request("http://internal:3000/x", { headers }))).toBe(
      "http://internal:3000",
    );
  });
});

describe("HTTP behavior (CORS + Origin guard)", () => {
  const GOOD = "https://staging.hephfleet.tech";
  const BAD = "https://attacker-demo.vercel.app";

  beforeEach(() => {
    process.env.NODE_ENV = "test";
    process.env.FRONTEND_URL = GOOD;
  });

  it("answers CORS only for trusted origins", async () => {
    const good = await app.request("/health", { headers: { Origin: GOOD } });
    expect(good.headers.get("access-control-allow-origin")).toBe(GOOD);
    expect(good.headers.get("access-control-allow-credentials")).toBe("true");

    const bad = await app.request("/health", { headers: { Origin: BAD } });
    expect(bad.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("blocks state-changing requests from untrusted origins (CSRF guard)", async () => {
    const blocked = await app.request("/api/auth/logout", {
      method: "POST",
      headers: { Origin: BAD, "Content-Type": "text/plain" },
      body: "{}",
    });
    expect(blocked.status).toBe(403);
    expect((await blocked.json()).code).toBe("ORIGIN_NOT_ALLOWED");

    const nullOrigin = await app.request("/api/auth/logout", {
      method: "POST",
      headers: { Origin: "null" },
    });
    expect(nullOrigin.status).toBe(403);
  });

  it("lets trusted origins and non-browser clients (no Origin) through", async () => {
    const trusted = await app.request("/api/auth/logout", {
      method: "POST",
      headers: { Origin: GOOD },
    });
    expect(trusted.status).not.toBe(403);

    const noOrigin = await app.request("/api/auth/logout", { method: "POST" });
    expect(noOrigin.status).not.toBe(403);
  });

  it("does not block GET requests from other origins (read-only, no CORS headers)", async () => {
    const res = await app.request("/health", { headers: { Origin: BAD } });
    expect(res.status).toBe(200);
  });

  it("advertises the configured public API URL in the 402 resource", async () => {
    process.env.PUBLIC_API_URL = "https://api-staging.hephfleet.tech";
    const res = await app.request(
      "/v1/charge/dock-1?payTo=0x8E358e4b9135B99e501bA38391076293E7f2457D",
    );
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.accepts[0].resource).toBe("https://api-staging.hephfleet.tech/v1/charge/dock-1");
    expect(JSON.stringify(body)).not.toContain("heph.network");
  });
});
