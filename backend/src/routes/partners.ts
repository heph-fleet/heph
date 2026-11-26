import { Hono } from "hono";
import { PARTNER_CAMPAIGN_CONFIG } from "@heph/shared";
import { getSessionUser } from "./auth";
import {
  generateTempCode,
  getAdminPartnerSubmissions,
  getPartnerStats,
  getPartnerSubmissionById,
  getPublicAcceptedPartners,
  markPartnerSubmissionPaid,
  registerNotifyEmail,
  reviewPartnerSubmission,
  createPartnerSubmission,
  deletePartnerSubmission,
  type PartnerSubmissionInput,
} from "../services/partners";

const partnersRoute = new Hono();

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
  if (token === adminKey) return true;

  const sessionUser = getSessionUser(token);
  if (sessionUser && KNOWN_TEAM_WALLETS.has(sessionUser.toLowerCase())) {
    return true;
  }

  return false;
}

/**
 * GET /v1/partners/stats
 * Returns live campaign pool statistics, reserve status, and slots remaining.
 */
partnersRoute.get("/stats", async (c) => {
  try {
    const stats = await getPartnerStats();
    return c.json({ ok: true, data: stats });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message ?? "Failed to fetch partner stats" }, 500);
  }
});

/**
 * GET /v1/partners/accepted
 * Returns the list of public accepted submissions (sanitized).
 */
partnersRoute.get("/accepted", async (c) => {
  try {
    const list = await getPublicAcceptedPartners();
    return c.json({ ok: true, data: list });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message ?? "Failed to fetch accepted partners" }, 500);
  }
});

/**
 * POST /v1/partners/temp-code
 * Generates a temporary recording verification code (2-hour validity) for participant wallet.
 */
partnersRoute.post("/temp-code", async (c) => {
  try {
    const body = await c.req.json<{ wallet: string }>();
    if (!body.wallet || !/^0x[0-9a-fA-F]{40}$/.test(body.wallet)) {
      return c.json({ ok: false, error: "Valid EVM wallet address is required." }, 400);
    }
    const result = await generateTempCode(body.wallet);
    return c.json({ ok: true, data: result });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message ?? "Failed to generate temporary code" }, 500);
  }
});

/**
 * POST /v1/partners/notify
 * Registers participant email for opening notifications.
 */
partnersRoute.post("/notify", async (c) => {
  try {
    const body = await c.req.json<{ email: string }>();
    if (!body.email) {
      return c.json({ ok: false, error: "Email is required." }, 400);
    }
    await registerNotifyEmail(body.email);
    return c.json({ ok: true, message: "Subscribed to opening notification successfully." });
  } catch (err: any) {
    return c.json(
      { ok: false, error: err.message ?? "Failed to register notification email" },
      400,
    );
  }
});

/**
 * POST /v1/partners/submissions
 * Submits a new entry to the Testing Partner Campaign and executes auto-checks.
 * Protected during pre-launch period: only authorized team wallets can test.
 */
partnersRoute.post("/submissions", async (c) => {
  try {
    const body = await c.req.json<PartnerSubmissionInput>();

    // 1. Pre-launch gate check: restrict public submissions before cohort opens
    const config = PARTNER_CAMPAIGN_CONFIG;
    const cohortOpensTimestamp = new Date(config.cohortOpensAt || "2026-12-01T00:00:00Z").getTime();
    const isPreLaunch =
      config.status === "opening_early_december" || Date.now() < cohortOpensTimestamp;

    if (isPreLaunch) {
      const teamWallets = getTeamWallets();
      const adminHeaderWallet = c.req.header("x-admin-wallet")?.toLowerCase();
      const operatorHeaderWallet = c.req.header("x-operator-wallet")?.toLowerCase();
      const participantWallet = body.participantWallet?.toLowerCase();
      const payoutWallet = body.payoutWallet?.toLowerCase();

      const isTeamAuthorized =
        checkAdminAuth(c) ||
        (adminHeaderWallet && teamWallets.has(adminHeaderWallet)) ||
        (operatorHeaderWallet && teamWallets.has(operatorHeaderWallet)) ||
        (participantWallet && teamWallets.has(participantWallet)) ||
        (payoutWallet && teamWallets.has(payoutWallet));

      if (!isTeamAuthorized) {
        return c.json(
          {
            ok: false,
            error:
              "Submissions are closed during the pre-launch period. Submissions open early December.",
            code: "PRE_LAUNCH_LOCKED",
          },
          403,
        );
      }
    }

    const submission = await createPartnerSubmission(body);
    return c.json({ ok: true, data: submission }, 201);
  } catch (err: any) {
    const status =
      err.message?.includes("already used") || err.message?.includes("duplicate") ? 409 : 400;
    return c.json(
      { ok: false, error: err.message ?? "Failed to create partner submission" },
      status,
    );
  }
});

/**
 * GET /v1/partners/submissions/:id
 * Fetches status of an individual submission for a participant.
 */
partnersRoute.get("/submissions/:id", async (c) => {
  try {
    const id = c.req.param("id");
    const submission = await getPartnerSubmissionById(id);
    if (!submission) {
      return c.json({ ok: false, error: "Submission not found" }, 404);
    }
    return c.json({ ok: true, data: submission });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message ?? "Failed to retrieve submission" }, 500);
  }
});

/**
 * GET /v1/partners/admin/is-team-wallet
 */
partnersRoute.get("/admin/is-team-wallet", (c) => {
  const address = c.req.query("address")?.toLowerCase();
  if (!address || !/^0x[0-9a-f]{40}$/.test(address)) {
    return c.json({ ok: true, isTeam: false });
  }
  const isTeam = getTeamWallets().has(address);
  return c.json({ ok: true, isTeam });
});

/**
 * GET /v1/partners/admin/submissions
 * Protected by admin auth. Returns all partner submissions for review.
 */
partnersRoute.get("/admin/submissions", async (c) => {
  if (!checkAdminAuth(c)) {
    return c.json({ ok: false, error: "Unauthorized: Admin access required." }, 401);
  }
  try {
    const list = await getAdminPartnerSubmissions();
    return c.json({ ok: true, data: list });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message ?? "Failed to fetch admin submissions" }, 500);
  }
});

/**
 * POST /v1/partners/admin/review
 * Protected by admin auth. Accepts or rejects a submission.
 */
partnersRoute.post("/admin/review", async (c) => {
  if (!checkAdminAuth(c)) {
    return c.json({ ok: false, error: "Unauthorized: Admin access required." }, 401);
  }
  try {
    const body = await c.req.json<{
      id: number;
      action: "accept" | "reject";
      rejectionReason?: string;
      rewardCategory?: "hardware" | "simulation";
    }>();

    const reviewer = c.req.header("x-admin-wallet") || "admin";
    const result = await reviewPartnerSubmission(body.id, body.action, reviewer, {
      rejectionReason: body.rejectionReason,
      rewardCategory: body.rewardCategory,
    });
    return c.json({ ok: true, data: result });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message ?? "Failed to review partner submission" }, 400);
  }
});

/**
 * POST /v1/partners/admin/pay
 * Protected by admin auth. Marks an accepted submission as paid with payout tx hash.
 */
partnersRoute.post("/admin/pay", async (c) => {
  if (!checkAdminAuth(c)) {
    return c.json({ ok: false, error: "Unauthorized: Admin access required." }, 401);
  }
  try {
    const body = await c.req.json<{
      id: number;
      payoutTxHash: string;
    }>();

    const reviewer = c.req.header("x-admin-wallet") || "admin";
    const result = await markPartnerSubmissionPaid(body.id, body.payoutTxHash, reviewer);
    return c.json({ ok: true, data: result });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message ?? "Failed to record payout" }, 400);
  }
});

/**
 * DELETE /v1/partners/admin/submissions/:id
 * Protected by admin auth. Deletes a test or duplicate submission from database.
 */
partnersRoute.delete("/admin/submissions/:id", async (c) => {
  if (!checkAdminAuth(c)) {
    return c.json({ ok: false, error: "Unauthorized: Admin access required." }, 401);
  }
  try {
    const id = Number(c.req.param("id"));
    if (isNaN(id) || id <= 0) {
      return c.json({ ok: false, error: "Invalid submission ID" }, 400);
    }
    await deletePartnerSubmission(id);
    return c.json({ ok: true, message: `Submission #${id} deleted successfully.` });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message ?? "Failed to delete submission" }, 500);
  }
});

export { partnersRoute };
export default partnersRoute;
