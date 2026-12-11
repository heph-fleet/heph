import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Hex } from "viem";
import { getSessionSameSite } from "../lib/origins";
import { generateSiweNonce, verifySiweAuth } from "../lib/siwe";
import {
  isRevocationListAvailable,
  isSessionRevoked,
  revokeSession,
} from "../services/session-revocation";

const authRoute = new Hono();

export function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  const isProd = process.env.NODE_ENV === "production";
  if (isProd) {
    if (!secret || secret.length < 32 || secret.includes("production-salt!")) {
      throw new Error(
        "FATAL SECURITY: In production mode, SESSION_SECRET environment variable must be set to a strong random key (at least 32 characters) and cannot use the development default.",
      );
    }
    return secret;
  }
  return secret || "heph-facilitator-session-secret-key-32b-production-salt!";
}

const SESSION_SECRET = getSessionSecret();

// Simple in-memory session cache: token -> { address, expiresAt }
const sessions = new Map<string, { address: string; expiresAt: number }>();

export function createSignedSessionToken(address: string, maxAgeSeconds: number): string {
  const expiresAt = Date.now() + maxAgeSeconds * 1000;
  const payload = Buffer.from(
    // The random id keeps two sign-ins distinct, so revoking one leaves the other.
    JSON.stringify({ address: address.toLowerCase(), expiresAt, id: randomUUID() }),
  ).toString("base64url");
  const hmac = createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  return `sess.${payload}.${hmac}`;
}

export function verifySignedSessionToken(
  token: string,
): { address: string; expiresAt: number } | null {
  if (!token.startsWith("sess.")) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [, payload, signature] = parts;
  const expectedHmac = createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  const given = Buffer.from(signature);
  const expected = Buffer.from(expectedHmac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf-8"));
    if (Date.now() > data.expiresAt) return null;
    return { address: data.address, expiresAt: data.expiresAt };
  } catch {
    return null;
  }
}

export function getSessionUser(token?: string): string | null {
  if (!token || !isRevocationListAvailable() || isSessionRevoked(token)) return null;
  const session = sessions.get(token);
  if (session) {
    if (Date.now() > session.expiresAt) {
      sessions.delete(token);
      return null;
    }
    return session.address;
  }

  // Verify the cryptographic HMAC token so the session survives container restarts
  const verified = verifySignedSessionToken(token);
  if (verified) {
    sessions.set(token, verified);
    return verified.address;
  }

  return null;
}

authRoute.get("/nonce", (c) => {
  const nonce = generateSiweNonce();
  return c.json({ nonce });
});

authRoute.post("/verify", async (c) => {
  const body = await c.req.json<{ message?: string; signature?: Hex }>();
  if (!body.message || !body.signature) {
    return c.json({ error: "message and signature parameters are required" }, 400);
  }

  const result = await verifySiweAuth(body.message, body.signature);
  if (!result.valid || !result.address) {
    return c.json({ error: result.error ?? "SIWE verification failed" }, 401);
  }

  // Create a secure HMAC session token that survives container restarts
  const maxAge = 12 * 60 * 60; // 12 jam
  const token = createSignedSessionToken(result.address, maxAge);

  sessions.set(token, {
    address: result.address.toLowerCase(),
    expiresAt: Date.now() + maxAge * 1000,
  });

  const isProd = process.env.NODE_ENV === "production";
  setCookie(c, "heph_session", token, {
    httpOnly: true,
    secure: isProd,
    sameSite: getSessionSameSite(),
    maxAge,
    path: "/",
  });

  return c.json({
    status: "ok",
    address: result.address,
    token,
    expiresIn: maxAge,
  });
});

authRoute.post("/logout", async (c) => {
  // A browser may present both a cookie and a bearer token; both are ended.
  const presented = [
    getCookie(c, "heph_session"),
    c.req.header("Authorization")?.replace(/^Bearer\s+/i, ""),
  ].filter((token): token is string => Boolean(token));

  let saved = true;
  for (const token of new Set(presented)) {
    // Only genuine tokens are stored, so arbitrary input cannot grow the list.
    const session = verifySignedSessionToken(token);
    sessions.delete(token);
    if (session) saved = (await revokeSession(token, session.expiresAt)) && saved;
  }

  deleteCookie(c, "heph_session", {
    path: "/",
    secure: process.env.NODE_ENV === "production",
    sameSite: getSessionSameSite(),
  });
  if (!saved) {
    return c.json(
      {
        error: "Signed out on this server, but the revocation could not be saved.",
        code: "REVOCATION_NOT_SAVED",
      },
      503,
    );
  }
  return c.json({ status: "logged_out" });
});

authRoute.get("/me", (c) => {
  const token =
    getCookie(c, "heph_session") ?? c.req.header("Authorization")?.replace(/^Bearer\s+/i, "");
  const address = getSessionUser(token);

  if (!address) {
    return c.json({ authenticated: false }, 401);
  }

  return c.json({
    authenticated: true,
    address,
  });
});

export default authRoute;
