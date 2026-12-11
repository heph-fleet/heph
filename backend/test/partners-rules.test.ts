/** Testing Partner Campaign rules: sign-in, dates, resubmission, review flow, anti-spam. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { PARTNER_CAMPAIGN_CONFIG, PARTNER_REVIEW_ITEMS } from "@heph/shared";
import app from "../src/app";
import { ensureSchemas, pool } from "../src/db/connection";
import { createSignedSessionToken } from "../src/routes/auth";
import { createPartnersRoute } from "../src/routes/partners";
import { evaluateCampaignWindow } from "../src/services/partner-evidence";
import {
  setMockAutoChecksOverride,
  setPartnerClock,
  validatePartnerInput,
} from "../src/services/partners";

const TEAM = "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad";
const OTHER = "0x4444444444444444444444444444444444444444";
const original = process.env.HEPH_ADMIN_WALLETS;
const session = (wallet: string) => ({
  authorization: `Bearer ${createSignedSessionToken(wallet, 600)}`,
});
const word = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const NOW = Date.parse("2026-12-05T12:00:00Z");

let route = createPartnersRoute();
async function call(
  method: string,
  path: string,
  wallet: string | null,
  body?: Record<string, unknown>,
  to: { request: typeof app.request } = route,
) {
  const res = await to.request(path, {
    method,
    headers: { "Content-Type": "application/json", ...(wallet ? session(wallet) : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
}
const getCode = async (wallet: string) =>
  (await call("POST", "/temp-code", wallet, { captchaToken: "local-captcha" })).body.data
    .code as string;

const form = (tempCode: string, base = 100) => ({
  projectName: "Rules Robotics",
  category: "robot_hardware",
  hardwareOrSimulator: "SO-101",
  machineId: word(base),
  txHashFreeze: word(base + 1),
  txHashUnfreeze: word(base + 2),
  txHashPaymentPre: word(base + 3),
  txHashPaymentPost: word(base + 4),
  videoUrl: "https://youtube.com/watch?v=rules",
  payoutWallet: OTHER,
  contact: "rules@example.test",
  agreedRules: true,
  showPublic: false,
  tempCode,
  captchaToken: "local-captcha",
});
const allChecked = Object.fromEntries(PARTNER_REVIEW_ITEMS.map((i) => [i.key, { passed: true }]));

beforeAll(async () => {
  process.env.HEPH_ADMIN_WALLETS = TEAM;
  await ensureSchemas();
});
beforeEach(async () => {
  await pool.query('DELETE FROM "app".partner_submissions');
  await pool.query('DELETE FROM "app".partner_temp_codes');
  setPartnerClock(() => NOW);
  setMockAutoChecksOverride({ overallPassed: true });
  route = createPartnersRoute({ now: () => NOW });
});
afterAll(() => {
  process.env.HEPH_ADMIN_WALLETS = original ?? "";
  setPartnerClock(null);
  setMockAutoChecksOverride(null);
});

describe("sign-in (PA-01)", () => {
  it("needs a session for a code and for a submission", async () => {
    const code = await call("POST", "/temp-code", null, { wallet: TEAM });
    expect([code.status, code.body.code]).toEqual([401, "SIGN_IN_REQUIRED"]);
    const sent = await call("POST", "/submissions", null, form("HTP-REC-AAAA"));
    expect(sent.status).toBe(403); // the pre-launch gate comes first for strangers
  });

  /** The status the programme will have once it is opened. */
  async function whenOpen(check: () => Promise<void>) {
    const status = PARTNER_CAMPAIGN_CONFIG.status;
    PARTNER_CAMPAIGN_CONFIG.status = "open";
    try {
      await check();
    } finally {
      PARTNER_CAMPAIGN_CONFIG.status = status;
    }
  }

  it("takes an entry from any signed-in wallet once the cohort is open", () =>
    whenOpen(async () => {
      const anonymous = await call("POST", "/submissions", null, form("HTP-REC-AAAA"));
      expect([anonymous.status, anonymous.body.code]).toEqual([401, "SIGN_IN_REQUIRED"]);
      const sent = await call("POST", "/submissions", OTHER, form(await getCode(OTHER)));
      expect(sent.status).toBe(201);
    }));

  it("keeps the public out while the programme is locked", async () => {
    expect(PARTNER_CAMPAIGN_CONFIG.status).toBe("opening_early_december");
    const sent = await call("POST", "/submissions", OTHER, form("HTP-REC-AAAA"));
    expect([sent.status, sent.body.code]).toEqual([403, "PRE_LAUNCH_LOCKED"]);
  });

  it("binds the code to the signed-in wallet, whatever the body says", async () => {
    const res = await call("POST", "/temp-code", TEAM, {
      wallet: OTHER,
      captchaToken: "local-captcha",
    });
    const row = await pool.query('select wallet from "app".partner_temp_codes where code = $1', [
      res.body.data.code,
    ]);
    expect(row.rows[0].wallet).toBe(TEAM.toLowerCase());
  });

  it("takes the participant from the session, not from the form", async () => {
    const sent = await call("POST", "/submissions", TEAM, {
      ...form(await getCode(TEAM)),
      participantWallet: OTHER,
    });
    expect(sent.status).toBe(201);
    expect(sent.body.data.participant_wallet).toBe(TEAM.toLowerCase());
  });
});

describe("campaign dates (PA-04)", () => {
  const window = (registered: string, tx: string) =>
    evaluateCampaignWindow({
      opensAt: Date.parse("2026-12-01T00:00:00Z"),
      closesAt: Date.parse("2026-12-24T23:59:00Z"),
      registeredAt: BigInt(Date.parse(registered) / 1000),
      blockTimes: [BigInt(Date.parse(tx) / 1000)],
    }).passed;

  it("accepts only evidence from inside the campaign", () => {
    expect(window("2026-12-02T00:00:00Z", "2026-12-03T00:00:00Z")).toBe(true);
    expect(window("2026-11-30T23:59:59Z", "2026-12-03T00:00:00Z")).toBe(false);
    expect(window("2026-12-02T00:00:00Z", "2026-11-30T00:00:00Z")).toBe(false);
    expect(window("2026-12-02T00:00:00Z", "2026-12-25T00:00:00Z")).toBe(false);
  });

  it("fails when a date cannot be read", () => {
    const result = evaluateCampaignWindow({
      opensAt: 0,
      closesAt: NOW,
      registeredAt: 1n,
      blockTimes: [null],
    });
    expect(result.passed).toBe(false);
  });

  it("takes nothing after the deadline, not even from the team", async () => {
    const code = await getCode(TEAM);
    setPartnerClock(() => Date.parse("2026-12-25T00:00:00Z"));
    for (const [path, body] of [
      ["/temp-code", { captchaToken: "local-captcha" }],
      ["/submissions", form(code)],
    ] as const) {
      const res = await call("POST", path, TEAM, body);
      expect([res.status, res.body.code]).toEqual([403, "CAMPAIGN_CLOSED"]);
    }
  });
});

describe("fixing an entry (PA-05)", () => {
  it("keeps the code after a failure and updates the same entry", async () => {
    const code = await getCode(TEAM);
    setMockAutoChecksOverride({ overallPassed: false });
    const failed = await call("POST", "/submissions", TEAM, form(code));
    expect(failed.body.data.status).toBe("auto_checks_failed");

    // Expired meanwhile: still good for the entry it was first sent with.
    await pool.query(`update "app".partner_temp_codes set expires_at = now() - interval '1 hour'`);
    setMockAutoChecksOverride(null);
    setMockAutoChecksOverride({ overallPassed: true });
    const fixed = await call("POST", "/submissions", TEAM, {
      ...form(code),
      txHashFreeze: word(999),
    });
    expect(fixed.status).toBe(201);
    expect(fixed.body.data.submission_number).toBe(failed.body.data.submission_number);
    expect(fixed.body.data.status).toBe("auto_checks_passed");
    const count = await pool.query('select count(*)::int as n from "app".partner_submissions');
    expect(count.rows[0].n).toBe(1);
  });

  it("does not let a failed entry claim a machine or a transaction", async () => {
    setMockAutoChecksOverride({ overallPassed: false });
    await call("POST", "/submissions", TEAM, form(await getCode(TEAM)));
    setMockAutoChecksOverride({ overallPassed: true });
    route = createPartnersRoute({ now: () => NOW });
    process.env.HEPH_ADMIN_WALLETS = `${TEAM},${OTHER}`;
    const owner = await call("POST", "/submissions", OTHER, form(await getCode(OTHER)));
    process.env.HEPH_ADMIN_WALLETS = TEAM;
    expect(owner.status).toBe(201);
  });

  it("rejects a second claim on a passed entry", async () => {
    await call("POST", "/submissions", TEAM, form(await getCode(TEAM)));
    const index = await pool
      .query(
        `insert into "app".partner_submissions (submission_number, project_name, category,
        hardware_or_simulator, machine_id, tx_hash_freeze, tx_hash_unfreeze,
        tx_hash_payment_pre, tx_hash_payment_post, video_url, payout_wallet, contact, temp_code,
        status) values ('HTP-X', 'x', 'other', 'x', $1, 'a', 'b', 'c', 'd', 'v', 'w', 'c', 't',
        'auto_checks_passed') returning id`,
        [word(100)],
      )
      .catch((error: { code?: string }) => error.code);
    expect(index).toBe("23505");
  });
});

describe("review flow (PA-06)", () => {
  const review = (id: number, body: Record<string, unknown>) =>
    call("POST", "/admin/review", TEAM, { id, ...body });
  const submit = async () =>
    (await call("POST", "/submissions", TEAM, form(await getCode(TEAM)))).body.data.id as number;

  it("accepts only with a complete checklist, and only a passed entry", async () => {
    const id = await submit();
    const bare = await review(id, { action: "accept" });
    expect([bare.status, bare.body.code]).toEqual([400, "CHECKLIST_INCOMPLETE"]);
    // A simulation reward does not need the physical reaction.
    const { hardwarePhysicalReaction: _, ...software } = allChecked;
    expect((await review(id, { action: "accept", checklist: software })).status).toBe(400);
    const ok = await review(id, {
      action: "accept",
      rewardCategory: "simulation",
      checklist: software,
    });
    expect([ok.status, ok.body.data.status]).toEqual([200, "accepted"]);
    expect(Number(ok.body.data.reward_amount_usdg)).toBe(25);
    expect(ok.body.data.review_checklist.oneTakeNoCuts).toEqual({ passed: true });
    const again = await review(id, { action: "accept", checklist: allChecked });
    expect([again.status, again.body.code]).toEqual([409, "WRONG_STATUS"]);
  });

  it("needs a reason for every failed item when rejecting", async () => {
    const id = await submit();
    const silent = await review(id, {
      action: "reject",
      rejectionReason: "Video was cut",
      checklist: { oneTakeNoCuts: { passed: false } },
    });
    expect(silent.body.code).toBe("REASON_REQUIRED");
    const ok = await review(id, {
      action: "reject",
      rejectionReason: "Video was cut",
      checklist: { oneTakeNoCuts: { passed: false, note: "Cut at 01:10" } },
    });
    expect(ok.body.data.status).toBe("rejected");
    expect((await review(id, { action: "accept", checklist: allChecked })).status).toBe(409);
  });

  it("never changes or deletes a paid entry", async () => {
    const id = await submit();
    await pool.query(`update "app".partner_submissions set status = 'paid' where id = $1`, [id]);
    for (const body of [
      { action: "accept", checklist: allChecked },
      { action: "reject", rejectionReason: "late" },
    ]) {
      expect((await review(id, body)).body.code).toBe("WRONG_STATUS");
    }
    const removed = await call("DELETE", `/admin/submissions/${id}`, TEAM);
    expect([removed.status, removed.body.code]).toEqual([409, "ALREADY_PAID"]);
  });
});

describe("captcha and rate limits (PA-09)", () => {
  it("needs a passed captcha for a code, a submission and Notify me", async () => {
    const code = await getCode(TEAM);
    for (const [path, body] of [
      ["/temp-code", {}],
      ["/submissions", { ...form(code), captchaToken: "" }],
      ["/notify", { email: "a@example.test" }],
    ] as const) {
      const res = await call("POST", path, TEAM, body);
      expect([res.status, res.body.code]).toEqual([400, "CAPTCHA_REQUIRED"]);
    }
    const wrong = await call("POST", "/temp-code", TEAM, { captchaToken: "nope" });
    expect(wrong.body.code).toBe("CAPTCHA_FAILED");
  });

  it("limits how often one wallet gets a code and one address signs up", async () => {
    let last = 0;
    for (let i = 0; i < 11; i++) {
      last = (await call("POST", "/temp-code", TEAM, { captchaToken: "local-captcha" })).status;
    }
    expect(last).toBe(429);
    for (let i = 0; i < 6; i++) {
      last = (
        await call("POST", "/notify", null, {
          email: `n${i}@example.test`,
          captchaToken: "local-captcha",
        })
      ).status;
    }
    expect(last).toBe(429);
  });
});

describe("validation and numbering (PA-15)", () => {
  const input = { ...form("HTP-REC-AAAA"), participantWallet: TEAM } as any;

  it("requires every field and the agreement to the rules", () => {
    expect(() => validatePartnerInput(input)).not.toThrow();
    for (const [key, value] of [
      ["agreedRules", undefined],
      ["machineId", "0x12"],
      ["contact", undefined],
      ["videoUrl", "https://evil.example/v"],
      ["txHashUnfreeze", input.txHashFreeze],
      ["payoutWallet", 5],
    ] as const) {
      expect(() => validatePartnerInput({ ...input, [key]: value })).toThrow();
    }
  });

  it("does not reuse a number after a deletion", async () => {
    const first = await call("POST", "/submissions", TEAM, form(await getCode(TEAM), 200));
    const second = await call("POST", "/submissions", TEAM, form(await getCode(TEAM), 300));
    await call("DELETE", `/admin/submissions/${first.body.data.id}`, TEAM);
    const third = await call("POST", "/submissions", TEAM, form(await getCode(TEAM), 400));
    expect(third.status).toBe(201);
    expect(third.body.data.submission_number).not.toBe(second.body.data.submission_number);
  });
});
