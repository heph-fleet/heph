import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import app from "../src/app";
import { ensureSchemas, pool } from "../src/db/connection";
import { createSignedSessionToken } from "../src/routes/auth";

describe("Campaign API Routes (/v1/campaign)", () => {
  const ADMIN_KEY = "campaign-test-admin-key";
  const TEAM_WALLET = "0x911bf0fd05a53ec2d06952ee2fca8b17cbea3bad";
  const original = { key: process.env.ADMIN_API_KEY, team: process.env.HEPH_ADMIN_WALLETS };
  afterAll(() => {
    process.env.ADMIN_API_KEY = original.key ?? "";
    process.env.HEPH_ADMIN_WALLETS = original.team ?? "";
  });

  beforeAll(async () => {
    process.env.ADMIN_API_KEY = ADMIN_KEY;
    process.env.HEPH_ADMIN_WALLETS = TEAM_WALLET;
    try {
      await ensureSchemas();
      await pool.query('DELETE FROM "app".campaign_submissions');
    } catch {}
  });
  it("GET /v1/campaign/status returns slot allocation and server time", async () => {
    const res = await app.request("/v1/campaign/status");
    expect(res.status).toBe(200);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.data).toBeDefined();
    expect(body.data.slots).toBeDefined();
    expect(body.data.slots.real_machine.total).toBe(3);
    expect(body.data.slots.passport.total).toBe(20);
    expect(body.data.serverTime).toBeDefined();
    expect(body.data.opensAt).toBeDefined();
    expect(body.data.closesAt).toBeDefined();
  });

  it("GET /v1/campaign/nonce issues a 16-character cryptographic nonce", async () => {
    const res = await app.request("/v1/campaign/nonce");
    expect(res.status).toBe(200);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(typeof body.nonce).toBe("string");
    expect(body.nonce.length).toBe(16);
  });

  it("POST /v1/campaign/submit rejects invalid tier", async () => {
    const res = await app.request("/v1/campaign/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tier: "invalid_tier",
      }),
    });
    expect(res.status).toBe(400);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(false);
    expect(body.code).toBe("INVALID_TIER");
  });

  it("POST /v1/campaign/submit rejects missing nonce or signature", async () => {
    const res = await app.request("/v1/campaign/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tier: "passport",
        machineId: "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e",
        operatorWallet: "0x5f1d9B02222b3aa48Ec81aEb32bF4109EE7f4175",
        name: "Test Operator",
        email: "operator@example.com",
        xHandle: "@operator_test",
      }),
    });
    expect(res.status).toBe(400);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(false);
    expect(body.code).toBe("INVALID_NONCE");
  });

  it("POST /v1/campaign/submit rejects reserved tim operator wallets", async () => {
    // Generate valid nonce
    const nonceRes = await app.request("/v1/campaign/nonce");
    const { nonce } = (await nonceRes.json()) as any;

    const res = await app.request("/v1/campaign/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tier: "passport",
        machineId: "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e",
        operatorWallet: "0x2222222222222222222222222222222222222222", // Reserved Reference Operator
        name: "Core Tim",
        email: "core@heph.network",
        xHandle: "@heph_core",
        nonce,
        signature: "0x1234",
        message:
          "Sign in to HEPH Machine Passport Campaign:\nCampaign: heph-passport-2026-11\nMachine ID: 0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e",
      }),
    });
    expect(res.status).toBe(403);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(false);
    expect(body.code).toBe("RESERVED_OPERATOR");
  });

  it("GET /v1/campaign/community returns public approved community machines list", async () => {
    const res = await app.request("/v1/campaign/community");
    expect(res.status).toBe(200);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
  });

  it("GET /v1/campaign/admin/submissions allows a signed-in team wallet", async () => {
    const res = await app.request("/v1/campaign/admin/submissions", {
      headers: { authorization: `Bearer ${createSignedSessionToken(TEAM_WALLET, 60)}` },
    });
    expect(res.status).toBe(200);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
  });

  it("GET /v1/campaign/admin/is-team-wallet checks team whitelist status", async () => {
    const resAuth = await app.request(
      "/v1/campaign/admin/is-team-wallet?address=0x911bf0fd05a53ec2d06952ee2fca8b17cbea3bad",
    );
    expect(resAuth.status).toBe(200);
    const bodyAuth = (await resAuth.json()) as any;
    expect(bodyAuth.ok).toBe(true);
    expect(bodyAuth.isTeam).toBe(true);

    const resUnauth = await app.request(
      "/v1/campaign/admin/is-team-wallet?address=0x0000000000000000000000000000000000000001",
    );
    expect(resUnauth.status).toBe(200);
    const bodyUnauth = (await resUnauth.json()) as any;
    expect(bodyUnauth.ok).toBe(true);
    expect(bodyUnauth.isTeam).toBe(false);
  });

  it("POST /v1/campaign/submit rejects bot submissions when honeypot is filled", async () => {
    const res = await app.request("/v1/campaign/submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "10.0.0.99",
      },
      body: JSON.stringify({
        tier: "passport",
        machineId: "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e",
        operatorWallet: "0x5f1d9B02222b3aa48Ec81aEb32bF4109EE7f4175",
        honeypot: "https://spam-bot-link.com",
      }),
    });
    expect(res.status).toBe(400);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(false);
    expect(body.code).toBe("BOT_DETECTED");
  });

  it("GET /v1/campaign/admin/submissions blocks unauthorized access", async () => {
    const res = await app.request("/v1/campaign/admin/submissions");
    expect(res.status).toBe(401);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(false);
    expect(body.code).toBe("UNAUTHORIZED");
  });

  it("GET /v1/campaign/admin/submissions allows access with valid admin key", async () => {
    const res = await app.request("/v1/campaign/admin/submissions", {
      headers: {
        "x-admin-key": ADMIN_KEY,
      },
    });
    expect(res.status).toBe(200);

    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
  });

  it("POST /v1/campaign/admin/review enforces rejection reason and tx hash requirements", async () => {
    // 1. Missing rejection reason
    const res1 = await app.request("/v1/campaign/admin/review", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-key": ADMIN_KEY,
      },
      body: JSON.stringify({
        id: 999999,
        action: "reject",
      }),
    });
    expect(res1.status).toBe(400);
    const body1 = (await res1.json()) as any;
    expect(body1.code).toBe("REASON_REQUIRED");

    // 2. Missing payout tx hash
    const res2 = await app.request("/v1/campaign/admin/review", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-key": ADMIN_KEY,
      },
      body: JSON.stringify({
        id: 999999,
        action: "mark_paid",
      }),
    });
    expect(res2.status).toBe(400);
    const body2 = (await res2.json()) as any;
    expect(body2.code).toBe("TX_HASH_REQUIRED");
  });

  it("POST /v1/campaign/submit completes end-to-end cryptographic SIWE submission and enforces anti-sybil & duplication", async () => {
    // 1. Setup local testing signer with unique test data per run
    const testPrivateKey = generatePrivateKey();
    const testAccount = privateKeyToAccount(testPrivateKey);
    const runSuffix = Date.now().toString(16).padStart(12, "0");
    const machineId =
      `0x4444444444444444444444444444444444444444444444444444${runSuffix}` as `0x${string}`;
    const testEmail = `student_${runSuffix}@mit.edu`;
    const testHandle = `@robo_${runSuffix.slice(-6)}`;

    process.env.MOCK_ONCHAIN_CAMPAIGN = "true";
    process.env.MOCK_VALID_OPERATOR = testAccount.address;

    // 2. Fetch fresh nonce
    const nonceRes = await app.request("/v1/campaign/nonce");
    expect(nonceRes.status).toBe(200);
    const { nonce } = (await nonceRes.json()) as any;

    // 3. Assemble SIWE message & sign with testAccount
    const issuedAt = new Date().toISOString();
    const message = [
      "Sign in to HEPH Machine Passport Campaign:",
      "Campaign: heph-passport-2026-11",
      `Machine ID: ${machineId}`,
      `Operator: ${testAccount.address.toLowerCase()}`,
      `Nonce: ${nonce}`,
      `Issued At: ${issuedAt}`,
    ].join("\n");

    const signature = await testAccount.signMessage({ message });

    // 4. Submit valid entry with unique IP
    const uniqueIp = `192.168.100.${Math.floor(Math.random() * 200) + 10}`;
    const submitRes = await app.request("/v1/campaign/submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": uniqueIp,
      },
      body: JSON.stringify({
        tier: "real_machine",
        machineId,
        operatorWallet: testAccount.address,
        name: "Test Robo Team",
        email: testEmail,
        xHandle: testHandle,
        videoUrl: `https://x.com/${testHandle.replace("@", "")}/status/1234567890`,
        machineType: "robot",
        machineDescription: "Autonomous rover with LiDAR",
        showPublic: true,
        signature,
        message,
        nonce,
      }),
    });

    expect(submitRes.status).toBe(201);
    const submitBody = (await submitRes.json()) as any;
    expect(submitBody.ok).toBe(true);
    expect(submitBody.data).toBeDefined();
    expect(typeof submitBody.data.id).toBe("number");
    expect(typeof submitBody.data.queuePosition).toBe("number");
    expect(submitBody.data.message).toContain("Submission received");

    // 5. Test Anti-Duplication: Submitting duplicate entry should fail with 409
    const nonceRes2 = await app.request("/v1/campaign/nonce");
    const { nonce: nonce2 } = (await nonceRes2.json()) as any;

    const message2 = [
      "Sign in to HEPH Machine Passport Campaign:",
      "Campaign: heph-passport-2026-11",
      `Machine ID: ${machineId}`,
      `Operator: ${testAccount.address.toLowerCase()}`,
      `Nonce: ${nonce2}`,
      `Issued At: ${new Date().toISOString()}`,
    ].join("\n");
    const signature2 = await testAccount.signMessage({ message: message2 });

    const dupRes = await app.request("/v1/campaign/submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": uniqueIp,
      },
      body: JSON.stringify({
        tier: "real_machine",
        machineId,
        operatorWallet: testAccount.address,
        name: "Test Robo Team",
        email: testEmail,
        xHandle: testHandle,
        videoUrl: `https://x.com/${testHandle.replace("@", "")}/status/1234567890`,
        machineType: "robot",
        signature: signature2,
        message: message2,
        nonce: nonce2,
      }),
    });

    expect(dupRes.status).toBe(409);
    const dupBody = (await dupRes.json()) as any;
    expect(dupBody.ok).toBe(false);
    expect(dupBody.code).toBe("DUPLICATE_ENTRY");
  });

  it("POST /v1/campaign/submit validates Real Machine video requirement and machine type", async () => {
    const testAccount = privateKeyToAccount(
      "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
    );
    const machineId = "0x5555555555555555555555555555555555555555555555555555555555555555";

    const nonceRes = await app.request("/v1/campaign/nonce");
    const { nonce } = (await nonceRes.json()) as any;

    const message = [
      "Sign in to HEPH Machine Passport Campaign:",
      "Campaign: heph-passport-2026-11",
      `Machine ID: ${machineId}`,
      `Operator: ${testAccount.address.toLowerCase()}`,
      `Nonce: ${nonce}`,
      `Issued At: ${new Date().toISOString()}`,
    ].join("\n");
    const signature = await testAccount.signMessage({ message });

    // Missing video URL
    const res = await app.request("/v1/campaign/submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "192.168.100.2",
      },
      body: JSON.stringify({
        tier: "real_machine",
        machineId,
        operatorWallet: testAccount.address,
        name: "Drone Team",
        email: "drone@test.com",
        xHandle: "@drone_unit",
        signature,
        message,
        nonce,
      }),
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.code).toBe("VIDEO_REQUIRED");
  });
});
