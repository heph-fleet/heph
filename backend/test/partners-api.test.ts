import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { PARTNER_CAMPAIGN_CONFIG } from "@heph/shared";
import app from "../src/app";
import { ensureSchemas, pool } from "../src/db/connection";
import { createSignedSessionToken } from "../src/routes/auth";

describe("Testing Partner Campaign API Routes (/v1/partners)", () => {
  const testWallet = "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad";
  let generatedCode: string = "";
  const original = process.env.HEPH_ADMIN_WALLETS;
  const asTeam = () => ({ authorization: `Bearer ${createSignedSessionToken(testWallet, 60)}` });
  afterAll(() => {
    process.env.HEPH_ADMIN_WALLETS = original ?? "";
  });

  beforeAll(async () => {
    process.env.HEPH_ADMIN_WALLETS = testWallet;
    try {
      await ensureSchemas();
      await pool.query('DELETE FROM "app".partner_submissions');
      await pool.query('DELETE FROM "app".partner_temp_codes');
      await pool.query('DELETE FROM "app".partner_notify_subscribers');
    } catch {}
  });

  it("GET /v1/partners/stats returns pool stats and reserve status", async () => {
    const res = await app.request("/v1/partners/stats");
    expect(res.status).toBe(200);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.data).toBeDefined();
    expect(body.data.totalPoolUsdg).toBe(1000);
    expect(body.data.status).toBeDefined();
    expect(body.data.slotsLeft).toBeDefined();
  });

  it("POST /v1/partners/temp-code generates a 2-hour code for connected wallet", async () => {
    const res = await app.request("/v1/partners/temp-code", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...asTeam() },
      body: JSON.stringify({ captchaToken: "local-captcha" }),
    });
    expect(res.status).toBe(200);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.data.code).toMatch(/^HTP-REC-[A-Z0-9]{4}$/);
    expect(body.data.expiresAt).toBeDefined();

    generatedCode = body.data.code;
  });

  it("POST /v1/partners/temp-code refuses a wallet that did not sign in", async () => {
    const res = await app.request("/v1/partners/temp-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet: testWallet, captchaToken: "local-captcha" }),
    });
    expect(res.status).toBe(401);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(false);
  });

  it("POST /v1/partners/notify registers email for opening notifications", async () => {
    const res = await app.request("/v1/partners/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "builder@robotics.edu", captchaToken: "local-captcha" }),
    });
    expect(res.status).toBe(200);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
  });

  it("POST /v1/partners/notify rejects invalid email", async () => {
    const res = await app.request("/v1/partners/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "invalid-email", captchaToken: "local-captcha" }),
    });
    expect(res.status).toBe(400);
  });

  it("GET /v1/partners/accepted returns empty list initially", async () => {
    const res = await app.request("/v1/partners/accepted");
    expect(res.status).toBe(200);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
  });

  it("POST /v1/partners/submissions rejects invalid inputs (short project name)", async () => {
    const res = await app.request("/v1/partners/submissions", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...asTeam() },
      body: JSON.stringify({
        projectName: "A", // too short
        category: "robot_hardware",
        hardwareOrSimulator: "SO-101",
        machineId: "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e",
        txHashFreeze: "0x1111111111111111111111111111111111111111111111111111111111111111",
        txHashUnfreeze: "0x2222222222222222222222222222222222222222222222222222222222222222",
        txHashPaymentPre: "0x3333333333333333333333333333333333333333333333333333333333333333",
        txHashPaymentPost: "0x4444444444444444444444444444444444444444444444444444444444444444",
        videoUrl: "https://youtube.com/watch?v=demo",
        payoutWallet: testWallet,
        contact: "test@domain.com",
        tempCode: generatedCode,
        participantWallet: testWallet,
        agreedRules: true,
        captchaToken: "local-captcha",
      }),
    });
    expect(res.status).toBe(400);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(false);
  });

  it("GET /v1/partners/admin/is-team-wallet identifies team wallets", async () => {
    const res = await app.request(`/v1/partners/admin/is-team-wallet?address=${testWallet}`);
    expect(res.status).toBe(200);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.isTeam).toBe(true);
  });

  it("GET /v1/partners/admin/submissions blocks unauthorized access", async () => {
    const res = await app.request("/v1/partners/admin/submissions");
    expect(res.status).toBe(401);
  });

  it("GET /v1/partners/admin/submissions allows team wallet access", async () => {
    const res = await app.request("/v1/partners/admin/submissions", {
      headers: asTeam(),
    });
    expect(res.status).toBe(200);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
  });

  it("POST /v1/partners/submissions blocks non-team wallet during pre-launch period", async () => {
    const status = PARTNER_CAMPAIGN_CONFIG.status;
    PARTNER_CAMPAIGN_CONFIG.status = "opening_early_december";
    const publicRandomWallet = "0x4444444444444444444444444444444444444444";
    const res = await app.request("/v1/partners/submissions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectName: "Public Robotics Team",
        category: "robot_hardware",
        hardwareOrSimulator: "SO-101",
        machineId: "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e",
        txHashFreeze: "0x1111111111111111111111111111111111111111111111111111111111111111",
        txHashUnfreeze: "0x2222222222222222222222222222222222222222222222222222222222222222",
        txHashPaymentPre: "0x3333333333333333333333333333333333333333333333333333333333333333",
        txHashPaymentPost: "0x4444444444444444444444444444444444444444444444444444444444444444",
        videoUrl: "https://youtube.com/watch?v=demo",
        payoutWallet: publicRandomWallet,
        contact: "test@public.com",
        tempCode: generatedCode,
        participantWallet: publicRandomWallet,
      }),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.ok).toBe(false);
    expect(body.code).toBe("PRE_LAUNCH_LOCKED");
    PARTNER_CAMPAIGN_CONFIG.status = status;
  });

  it("DELETE /v1/partners/admin/submissions/:id deletes submission for admin", async () => {
    // Attempt delete non-existent ID 999999 as admin
    const res = await app.request("/v1/partners/admin/submissions/999999", {
      method: "DELETE",
      headers: asTeam(),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
  });
});
