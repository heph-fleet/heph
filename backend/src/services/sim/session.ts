/** A visitor passes one captcha and receives a short-lived token for the simulator actions. */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isLocalEnvironment } from "../../lib/environment";
import { SIM_LIMITS } from "./config";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export type CaptchaVerifier = (token: string, ip: string) => Promise<boolean>;

/** Null when no captcha can be checked, in which case the simulator stays closed. */
export function createCaptchaVerifier(
  env: Record<string, string | undefined> = process.env,
): CaptchaVerifier | null {
  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  if (secret) {
    return async (token, ip) => {
      const body = new URLSearchParams({ secret, response: token });
      if (ip !== "direct") body.set("remoteip", ip);
      const res = await fetch(VERIFY_URL, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(8_000),
      });
      const json = (await res.json()) as { success?: boolean };
      return json.success === true;
    };
  }
  // Local development and tests only.
  return isLocalEnvironment() ? async (token) => token === "local-captcha" : null;
}

const secretKey = () => {
  const secret = process.env.SESSION_SECRET;
  if (secret) return secret;
  if (isLocalEnvironment()) return "local-simulator-secret";
  throw new Error("SESSION_SECRET is required");
};

const sign = (payload: string) =>
  createHmac("sha256", secretKey()).update(`sim:${payload}`).digest("base64url");

export function createSimToken(now = Date.now()): { token: string; expiresAt: number } {
  const expiresAt = now + SIM_LIMITS.sessionTtlMs;
  const payload = `${randomBytes(12).toString("base64url")}.${expiresAt}`;
  return { token: `${payload}.${sign(payload)}`, expiresAt };
}

/** The session id, or null for a missing, altered, or expired token. */
export function readSimToken(token: string | undefined, now = Date.now()): string | null {
  const parts = token?.split(".");
  if (parts?.length !== 3) return null;
  const [id, expiresAt, signature] = parts;
  const expected = Buffer.from(sign(`${id}.${expiresAt}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return Number(expiresAt) > now ? id : null;
}
