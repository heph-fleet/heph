import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import { PARTNER_CAMPAIGN_CONFIG } from "@heph/shared";
import { getAdminIdentity, getTeamWallets } from "../lib/admin-auth";
import { clientIp } from "../lib/client-ip";
import { createRateLimiter } from "../services/rate-limit";
import { createCaptchaVerifier, type CaptchaVerifier } from "../services/sim/session";
import { getSessionUser } from "./auth";
import {
  generateTempCode,
  getAdminPartnerSubmissions,
  getPartnerStats,
  getPartnerSubmissionById,
  getPublicAcceptedPartners,
  toPublicSubmissionStatus,
  markPartnerSubmissionPaid,
  registerNotifyEmail,
  reviewPartnerSubmission,
  createPartnerSubmission,
  deletePartnerSubmission,
  assertCampaignNotClosed,
  PartnerError,
  type ReviewChecklist,
  type PartnerSubmissionInput,
} from "../services/partners";

const HOUR = 60 * 60_000;

/** The wallet that signed in, from the bearer token or the session cookie. */
function signedInWallet(c: Context): string | null {
  const bearer = c.req
    .header("authorization")
    ?.replace(/^Bearer\s+/i, "")
    .trim();
  for (const token of [bearer, getCookie(c, "heph_session")]) {
    const wallet = token ? getSessionUser(token) : null;
    if (wallet) return wallet.toLowerCase();
  }
  return null;
}

const signInRequired = (c: Context) =>
  c.json({ ok: false, error: "Sign in with your wallet first.", code: "SIGN_IN_REQUIRED" }, 401);

/** Our own messages are shown; anything else, such as a database error, is only logged. */
function failure(c: Context, error: unknown, what: string) {
  if (error instanceof PartnerError) {
    return c.json({ ok: false, error: error.message, code: error.code }, error.status);
  }
  console.error(`[partners] ${what} failed:`, error instanceof Error ? error.message : error);
  return c.json({ ok: false, error: "Something went wrong. Please try again." }, 500);
}

export function createPartnersRoute(
  deps: { captcha?: CaptchaVerifier | null; now?: () => number } = {},
) {
  const limiter = (limit: number) =>
    createRateLimiter({ limit, windowMs: HOUR, now: deps.now ?? Date.now });
  const limits = {
    code: { ip: limiter(20), wallet: limiter(10) },
    submit: { ip: limiter(20), wallet: limiter(10) },
    notify: { ip: limiter(5) },
  };

  const tooMany = (c: Context, ...hits: ReturnType<ReturnType<typeof limiter>["hit"]>[]) => {
    const limited = hits.find((hit) => !hit.ok);
    if (!limited || limited.ok) return null;
    c.header("Retry-After", String(limited.retryAfterSec));
    return c.json(
      { ok: false, error: "Too many requests. Please try again later.", code: "RATE_LIMITED" },
      429,
    );
  };

  /** Null when the visitor passed the captcha. */
  async function captchaProblem(c: Context, token: unknown) {
    const verify = deps.captcha === undefined ? createCaptchaVerifier() : deps.captcha;
    if (!verify) return c.json({ ok: false, error: "The captcha is not set up." }, 503);
    if (typeof token !== "string" || !token || token.length > 2_048) {
      return c.json(
        { ok: false, error: "Complete the captcha first.", code: "CAPTCHA_REQUIRED" },
        400,
      );
    }
    try {
      if (await verify(token, clientIp(c))) return null;
    } catch {
      return c.json({ ok: false, error: "The captcha could not be checked. Try again." }, 503);
    }
    return c.json({ ok: false, error: "Captcha failed. Try again.", code: "CAPTCHA_FAILED" }, 400);
  }

  const partnersRoute = new Hono();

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
   * Generates a temporary recording code (valid 2 hours) bound to the signed-in wallet.
   */
  partnersRoute.post("/temp-code", async (c) => {
    try {
      assertCampaignNotClosed();
      const wallet = signedInWallet(c);
      if (!wallet) return signInRequired(c);
      const limited = tooMany(c, limits.code.ip.hit(clientIp(c)), limits.code.wallet.hit(wallet));
      if (limited) return limited;
      const body = await c.req.json<{ captchaToken?: unknown }>().catch(() => null);
      const problem = await captchaProblem(c, body?.captchaToken);
      if (problem) return problem;
      return c.json({ ok: true, data: await generateTempCode(wallet) });
    } catch (error) {
      return failure(c, error, "temporary code");
    }
  });

  /**
   * POST /v1/partners/notify
   * Registers participant email for opening notifications.
   */
  partnersRoute.post("/notify", async (c) => {
    try {
      const limited = tooMany(c, limits.notify.ip.hit(clientIp(c)));
      if (limited) return limited;
      const body = await c.req
        .json<{ email?: unknown; captchaToken?: unknown }>()
        .catch(() => null);
      if (typeof body?.email !== "string" || !body.email || body.email.length > 254) {
        return c.json({ ok: false, error: "Email is required." }, 400);
      }
      const problem = await captchaProblem(c, body.captchaToken);
      if (problem) return problem;
      await registerNotifyEmail(body.email);
      return c.json({ ok: true, message: "Subscribed to opening notification successfully." });
    } catch (error) {
      return failure(c, error, "notify sign-up");
    }
  });

  /**
   * POST /v1/partners/submissions
   * Submits a new entry, or fixes a failed or rejected one, and runs the auto-checks.
   * Protected during pre-launch period: only an authenticated admin can test.
   */
  partnersRoute.post("/submissions", async (c) => {
    try {
      // 1. Pre-launch gate check: restrict public submissions before cohort opens
      const config = PARTNER_CAMPAIGN_CONFIG;
      const cohortOpensTimestamp = Date.parse(config.cohortOpensAt);
      const isPreLaunch =
        config.status === "opening_early_december" ||
        (deps.now ?? Date.now)() < cohortOpensTimestamp;

      if (isPreLaunch && !getAdminIdentity(c)) {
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

      assertCampaignNotClosed();
      const wallet = signedInWallet(c);
      if (!wallet) return signInRequired(c);
      const limited = tooMany(
        c,
        limits.submit.ip.hit(clientIp(c)),
        limits.submit.wallet.hit(wallet),
      );
      if (limited) return limited;
      const body = await c.req
        .json<PartnerSubmissionInput & { captchaToken?: unknown }>()
        .catch(() => null);
      if (!body) return c.json({ ok: false, error: "The form is empty." }, 400);
      const problem = await captchaProblem(c, body.captchaToken);
      if (problem) return problem;

      const submission = await createPartnerSubmission({ ...body, participantWallet: wallet });
      return c.json({ ok: true, data: submission }, 201);
    } catch (error) {
      return failure(c, error, "submission");
    }
  });

  /**
   * GET /v1/partners/submissions/:id
   * Progress of one submission. Public callers get status fields only; an authenticated admin
   * gets the full record.
   */
  partnersRoute.get("/submissions/:id", async (c) => {
    try {
      const id = c.req.param("id");
      const submission = await getPartnerSubmissionById(id);
      if (!submission) {
        return c.json({ ok: false, error: "Submission not found" }, 404);
      }
      c.header("Cache-Control", "no-store");
      const data = getAdminIdentity(c) ? submission : toPublicSubmissionStatus(submission);
      return c.json({ ok: true, data });
    } catch (err) {
      // Database messages are logged, not returned to an anonymous caller.
      console.error(
        "[partners] submission lookup failed:",
        err instanceof Error ? err.message : String(err),
      );
      return c.json({ ok: false, error: "Failed to retrieve submission" }, 500);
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
    if (!getAdminIdentity(c)) {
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
    if (!getAdminIdentity(c)) {
      return c.json({ ok: false, error: "Unauthorized: Admin access required." }, 401);
    }
    try {
      const body = await c.req.json<{
        id: number;
        action: "accept" | "reject";
        rejectionReason?: string;
        rewardCategory?: "hardware" | "simulation";
        checklist?: ReviewChecklist;
      }>();

      const reviewer = getAdminIdentity(c) ?? "admin";
      const result = await reviewPartnerSubmission(body.id, body.action, reviewer, {
        rejectionReason: body.rejectionReason,
        rewardCategory: body.rewardCategory,
        checklist: body.checklist,
      });
      return c.json({ ok: true, data: result });
    } catch (error) {
      return failure(c, error, "review");
    }
  });

  /**
   * POST /v1/partners/admin/pay
   * Protected by admin auth. Marks an accepted submission as paid with payout tx hash.
   */
  partnersRoute.post("/admin/pay", async (c) => {
    if (!getAdminIdentity(c)) {
      return c.json({ ok: false, error: "Unauthorized: Admin access required." }, 401);
    }
    try {
      const body = await c.req.json<{
        id: number;
        payoutTxHash: string;
      }>();

      const reviewer = getAdminIdentity(c) ?? "admin";
      const result = await markPartnerSubmissionPaid(body.id, body.payoutTxHash, reviewer);
      return c.json({ ok: true, data: result });
    } catch (err: any) {
      return c.json(
        { ok: false, error: err.message ?? "Failed to record payout", code: err.code },
        err.status ?? 400,
      );
    }
  });

  /**
   * DELETE /v1/partners/admin/submissions/:id
   * Protected by admin auth. Deletes a test or duplicate submission from database.
   */
  partnersRoute.delete("/admin/submissions/:id", async (c) => {
    if (!getAdminIdentity(c)) {
      return c.json({ ok: false, error: "Unauthorized: Admin access required." }, 401);
    }
    try {
      const id = Number(c.req.param("id"));
      if (isNaN(id) || id <= 0) {
        return c.json({ ok: false, error: "Invalid submission ID" }, 400);
      }
      await deletePartnerSubmission(id);
      return c.json({ ok: true, message: `Submission #${id} deleted successfully.` });
    } catch (error) {
      return failure(c, error, "delete");
    }
  });

  return partnersRoute;
}

export const partnersRoute = createPartnersRoute();
export default partnersRoute;
