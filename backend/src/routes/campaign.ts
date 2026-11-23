import { Hono } from "hono";
import { generateSiweNonce } from "../lib/siwe";
import {
  getCampaignStatus,
  submitCampaignEntry,
  getCommunityMachines,
  getAdminSubmissions,
  reviewCampaignSubmission,
  type CampaignSubmitPayload,
} from "../services/campaign";

const campaignRoute = new Hono();

// Team admin authentication helper (Secret Key or Team Operator Wallet)
export function getTeamWallets(): Set<string> {
  const envAdminWallets = (process.env.HEPH_ADMIN_WALLETS || "")
    .toLowerCase()
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean);

  return new Set([
    "0x2222222222222222222222222222222222222222",
    "0x911bf0fd05a53ec2d06952ee2fca8b17cbea3bad",
    "0x883a333986124fbf2a66d9a2780a8b185a370d00",
    "0x1111111111111111111111111111111111111111",
    ...envAdminWallets,
  ]);
}

function checkAdminAuth(c: any): boolean {
  const adminKey = process.env.ADMIN_API_KEY ?? "heph_admin_local_secret";
  const authHeader = c.req.header("x-admin-key") || c.req.header("authorization");
  const adminWallet = c.req.header("x-admin-wallet")?.toLowerCase();

  const KNOWN_TEAM_WALLETS = getTeamWallets();

  if (adminWallet && KNOWN_TEAM_WALLETS.has(adminWallet)) {
    return true;
  }

  if (!authHeader) return false;
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  return token === adminKey;
}

/**
 * GET /v1/campaign/admin/is-team-wallet
 * Checks if a given wallet address is in the authorized team whitelist.
 */
campaignRoute.get("/admin/is-team-wallet", (c) => {
  const address = c.req.query("address")?.toLowerCase();
  if (!address || !/^0x[0-9a-f]{40}$/.test(address)) {
    return c.json({ ok: true, isTeam: false });
  }
  const isTeam = getTeamWallets().has(address);
  return c.json({ ok: true, isTeam });
});

/**
 * GET /v1/campaign/status
 * Public live status: slots remaining, waiting list, countdown, server time.
 */
campaignRoute.get("/status", async (c) => {
  try {
    const status = await getCampaignStatus();
    c.header("Cache-Control", "public, max-age=15, stale-while-revalidate=30");
    return c.json({ ok: true, data: status });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message }, 500);
  }
});

/**
 * GET /v1/campaign/nonce
 * Generates a cryptographic one-time nonce for SIWE signing.
 */
campaignRoute.get("/nonce", (c) => {
  const nonce = generateSiweNonce();
  return c.json({ ok: true, nonce });
});

/**
 * POST /v1/campaign/submit
 * Submits a participant machine entry with cryptographic SIWE verification and on-chain checks.
 */
campaignRoute.post("/submit", async (c) => {
  let body: CampaignSubmitPayload;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: "Invalid JSON request payload", code: "INVALID_JSON" }, 400);
  }

  // Extract client IP for rate limiting
  const clientIp =
    c.req.header("cf-connecting-ip") ||
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
    c.req.header("x-real-ip") ||
    "127.0.0.1";

  try {
    const result = await submitCampaignEntry(body, clientIp);
    return c.json(
      {
        ok: true,
        data: result,
      },
      201,
    );
  } catch (err: any) {
    const statusCode = err.status || 400;
    return c.json(
      {
        ok: false,
        error: err.message,
        code: err.code || "SUBMISSION_REJECTED",
      },
      statusCode,
    );
  }
});

/**
 * GET /v1/campaign/community
 * Public list of approved community machines.
 */
campaignRoute.get("/community", async (c) => {
  try {
    const machines = await getCommunityMachines();
    return c.json({ ok: true, data: machines });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message }, 500);
  }
});

/**
 * GET /v1/campaign/admin/submissions
 * Admin view: lists submissions with full detail for review.
 */
campaignRoute.get("/admin/submissions", async (c) => {
  if (!checkAdminAuth(c)) {
    return c.json({ ok: false, error: "Unauthorized admin access", code: "UNAUTHORIZED" }, 401);
  }

  const tier = c.req.query("tier");
  const status = c.req.query("status");

  try {
    const submissions = await getAdminSubmissions(tier, status);
    return c.json({ ok: true, data: submissions });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message }, 500);
  }
});

/**
 * POST /v1/campaign/admin/review
 * Admin action: approve, reject, or mark paid a submission.
 */
campaignRoute.post("/admin/review", async (c) => {
  if (!checkAdminAuth(c)) {
    return c.json({ ok: false, error: "Unauthorized admin access", code: "UNAUTHORIZED" }, 401);
  }

  let body: {
    id: number;
    action: "approve" | "reject" | "mark_paid";
    reason?: string;
    txHash?: string;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: "Invalid JSON request payload" }, 400);
  }

  try {
    const result = await reviewCampaignSubmission(body);
    return c.json({ ok: true, data: result });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message, code: err.code }, err.status || 500);
  }
});

export default campaignRoute;
