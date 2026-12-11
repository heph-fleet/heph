import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { getHephFacilitatorDomain, PAYMENT_402_TYPES } from "@heph/forge-sdk";
import { findContractAddress } from "@heph/shared/contracts";
import app from "../src/app";
import { createSignedSessionToken, getSessionUser } from "../src/routes/auth";
import {
  loadRevokedSessions,
  requireRevocationList,
  resetRevocationState,
} from "../src/services/session-revocation";
import { clearInMemoryOutbox, getInMemoryOutbox } from "../src/services/memory-outbox";
import { pool } from "../src/db/connection";
import { PARTNER_CAMPAIGN_CONFIG } from "@heph/shared";
import { toPublicSubmissionStatus } from "../src/services/partners";
import {
  isMockSettlementEnabled,
  isPaymentNonceSettled,
  setMachineKeyReader,
  setMockPreCheckOverride,
  type MachineKeys,
} from "../src/services/payment-rails";

const ENV_KEYS = [
  "NODE_ENV",
  "PAYMENT_SETTLEMENT_MODE",
  "ADMIN_API_KEY",
  "HEPH_ADMIN_WALLETS",
  "FACILITATOR_MERCHANT_ADDRESS",
  "BUNDLER_RPC_URL",
] as const;
const original = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
function restoreEnv() {
  for (const key of ENV_KEYS) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
}

const MACHINE = `0x${"7a".repeat(32)}` as Hex;
const ACCOUNT: Address = "0x5f1d9B02222b3aa48Ec81aEb32bF4109EE7f4175";
const OPERATOR: Address = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";
const MERCHANT: Address = "0x8E358e4b9135B99e501bA38391076293E7f2457D";
const chainId = Number(process.env.CHAIN_ID ?? 46630);
const router = (findContractAddress(chainId, "HephRouter") ??
  "0x000000000000000000000000000000000000dEaD") as Address;

const signer = privateKeyToAccount(generatePrivateKey());
const sessionKey = privateKeyToAccount(generatePrivateKey());
const stranger = privateKeyToAccount(generatePrivateKey());
const now = () => Math.floor(Date.now() / 1000);

function keys(overrides: Partial<MachineKeys> = {}): MachineKeys {
  return { account: ACCOUNT, operator: OPERATOR, signer: signer.address, ...overrides };
}

let nonceSeed = Date.now() * 1000;
async function request(
  path: "/v1/charge" | "/v1/verify" | "/v1/settle",
  by: typeof signer,
  extra: Record<string, unknown> = {},
  amountUsdg = 100_000n,
) {
  const intent = {
    machineId: MACHINE,
    resource: "https://example.test/resource",
    amountUsdg,
    nonce: BigInt(++nonceSeed),
    deadline: BigInt(now() + 300),
  };
  const signature = await by.signTypedData({
    domain: getHephFacilitatorDomain(router, BigInt(chainId)),
    types: PAYMENT_402_TYPES,
    primaryType: "Payment402Intent",
    message: intent,
  });
  const res = await app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      intent: {
        ...intent,
        amountUsdg: amountUsdg.toString(),
        nonce: intent.nonce.toString(),
        deadline: intent.deadline.toString(),
      },
      signature,
      merchantAddress: MERCHANT,
      ...extra,
    }),
  });
  return { status: res.status, body: (await res.json()) as any, nonce: intent.nonce };
}

describe("Machine signer authorisation", () => {
  beforeAll(() => {
    setMockPreCheckOverride(null);
  });
  beforeEach(() => {
    process.env.NODE_ENV = "test";
    process.env.PAYMENT_SETTLEMENT_MODE = "mock";
    process.env.FACILITATOR_MERCHANT_ADDRESS = MERCHANT;
    delete process.env.BUNDLER_RPC_URL;
    setMachineKeyReader(async () => keys());
    clearInMemoryOutbox();
  });
  afterAll(() => {
    setMachineKeyReader(null);
    setMockPreCheckOverride(null);
    clearInMemoryOutbox();
    restoreEnv();
  });

  for (const path of ["/v1/charge", "/v1/verify", "/v1/settle"] as const) {
    it(`${path} refuses a stranger's signature and records nothing`, async () => {
      // An amount above any cap would otherwise write a permanent rejection record.
      const res = await request(path, stranger, {}, 999_000_000n);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("SIGNER_NOT_AUTHORIZED");
      expect(res.body.accessToken).toBeUndefined();
      expect(getInMemoryOutbox()).toHaveLength(0);
      expect(isPaymentNonceSettled(MACHINE, res.nonce)).toBe(false);
    });
  }

  it("accepts the registry signer", async () => {
    const res = await request("/v1/verify", signer);
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(true);
  });

  it("accepts the account's session key only inside its validity window", async () => {
    const session = (validAfter: number, validUntil: number) => async () =>
      keys({ sessionKey: { address: sessionKey.address, validAfter, validUntil } });

    setMachineKeyReader(session(0, now() + 600));
    expect((await request("/v1/verify", sessionKey)).status).toBe(200);
    setMachineKeyReader(session(0, 0));
    expect((await request("/v1/verify", sessionKey)).status).toBe(200);
    setMachineKeyReader(session(0, now() - 60));
    expect((await request("/v1/verify", sessionKey)).status).toBe(403);
    setMachineKeyReader(session(now() + 600, now() + 1200));
    expect((await request("/v1/verify", sessionKey)).status).toBe(403);
  });

  it("refuses an account that is not the registered one", async () => {
    const res = await request("/v1/settle", signer, { machineAccount: stranger.address });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("ACCOUNT_MISMATCH");
  });

  it("refuses unregistered machines", async () => {
    setMachineKeyReader(async () => null);
    const res = await request("/v1/charge", signer);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("NOT_REGISTERED");
  });

  it("fails closed when the chain cannot be read", async () => {
    setMachineKeyReader(async () => {
      throw new Error("rpc down");
    });
    for (const path of ["/v1/charge", "/v1/verify", "/v1/settle"] as const) {
      const res = await request(path, signer);
      expect(res.status).toBe(503);
      expect(res.body.accessToken).toBeUndefined();
    }
    expect(getInMemoryOutbox()).toHaveLength(0);
  });

  it("ignores a transaction hash supplied by the caller", async () => {
    const forged = `0x${"ab".repeat(32)}`;
    const res = await request("/v1/settle", signer, { txHash: forged });
    expect(res.status).toBe(200);
    expect(res.body.mock).toBe(true);
    expect(res.body.txHash).not.toBe(forged);

    delete process.env.PAYMENT_SETTLEMENT_MODE;
    // The test machine exists on no chain, so its checks pass here and the settlement is reached.
    setMockPreCheckOverride({});
    const real = await request("/v1/settle", signer, { txHash: forged });
    expect(real.status).toBe(503);
    expect(real.body.accessToken).toBeUndefined();
    expect(real.body.code).toBe("SETTLEMENT_UNAVAILABLE");
    setMockPreCheckOverride(null);
  });

  it("never mocks unless the environment is explicitly local", () => {
    for (const mode of [undefined, "production", "staging", ""]) {
      if (mode === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = mode;
      expect(isMockSettlementEnabled()).toBe(false);
    }
    process.env.NODE_ENV = "development";
    expect(isMockSettlementEnabled()).toBe(true);
  });
});

describe("Campaign admin access", () => {
  const TEAM = privateKeyToAccount(generatePrivateKey()).address;
  const routes = [
    ["GET", "/v1/campaign/admin/submissions"],
    ["GET", "/v1/partners/admin/submissions"],
    ["DELETE", "/v1/partners/admin/submissions/not-a-number"],
    ["POST", "/v1/campaign/admin/review"],
    ["POST", "/v1/partners/admin/review"],
    ["POST", "/v1/partners/admin/pay"],
  ] as const;

  beforeEach(() => {
    process.env.HEPH_ADMIN_WALLETS = TEAM;
    process.env.ADMIN_API_KEY = "access-test-admin-key";
  });
  afterAll(restoreEnv);

  const call = (method: string, path: string, headers: Record<string, string>) =>
    app.request(path, { method, headers, body: method === "POST" ? "{}" : undefined });

  it("never trusts a wallet address sent in a header", async () => {
    for (const wallet of [
      TEAM,
      "0x1111111111111111111111111111111111111111",
      "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad",
    ]) {
      for (const [method, path] of routes) {
        const res = await call(method, path, {
          "x-admin-wallet": wallet,
          "x-operator-wallet": wallet,
        });
        expect(res.status).toBe(401);
      }
    }
  });

  it("has no default admin key", async () => {
    delete process.env.ADMIN_API_KEY;
    for (const [method, path] of routes) {
      const res = await call(method, path, { "x-admin-key": "heph_admin_local_secret" });
      expect(res.status).toBe(401);
    }
  });

  it("refuses sessions of wallets outside the team", async () => {
    const token = createSignedSessionToken(stranger.address, 60);
    const res = await call("GET", "/v1/partners/admin/submissions", {
      authorization: `Bearer ${token}`,
    });
    expect(res.status).toBe(401);
  });

  it("accepts the admin key or a team session (bearer or cookie)", async () => {
    // A non-numeric id is rejected after authentication and before any query.
    const path = "/v1/partners/admin/submissions/not-a-number";
    const token = createSignedSessionToken(TEAM, 60);
    for (const headers of [
      { "x-admin-key": "access-test-admin-key" },
      { authorization: `Bearer ${token}` },
      { cookie: `heph_session=${token}` },
    ] as Record<string, string>[]) {
      expect((await call("DELETE", path, headers)).status).toBe(400);
    }
  });

  it("does not unlock pre-launch submissions with a team address in the body", async () => {
    const status = PARTNER_CAMPAIGN_CONFIG.status;
    PARTNER_CAMPAIGN_CONFIG.status = "opening_early_december";
    const res = await app.request("/v1/partners/submissions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-admin-wallet": TEAM },
      body: JSON.stringify({ participantWallet: TEAM, payoutWallet: TEAM }),
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as any).code).toBe("PRE_LAUNCH_LOCKED");
    PARTNER_CAMPAIGN_CONFIG.status = status;
  });
});

describe("Partner submission lookup", () => {
  const row = {
    id: 7,
    submission_number: "HTP-0007",
    project_name: "Private Robotics",
    machine_id: MACHINE,
    video_url: "https://video.example/private",
    payout_wallet: stranger.address,
    contact: "person@example.test",
    temp_code: "HTP-REC-ABCD",
    auto_check_details: { note: "internal" },
    rejection_reason: "internal note",
    status: "in_review",
    auto_check_passed: true,
    submitted_at: "2026-11-29T00:00:00Z",
    reviewed_at: null,
    paid_at: null,
  };
  const originalQuery = pool.query.bind(pool);
  beforeAll(() => {
    process.env.ADMIN_API_KEY = "lookup-test-admin-key";
    // Only this lookup is answered from the fixture; no database is needed.
    (pool as any).query = async () => ({ rows: [row], rowCount: 1 });
  });
  afterAll(() => {
    (pool as any).query = originalQuery;
    restoreEnv();
  });

  const publicFields = [
    "autoCheckPassed",
    "paidAt",
    "reviewedAt",
    "status",
    "submissionNumber",
    "submittedAt",
  ];

  it("lists public fields explicitly", () => {
    expect(Object.keys(toPublicSubmissionStatus(row)).sort()).toEqual(publicFields);
  });

  it("gives anonymous callers progress only, by id or by number", async () => {
    for (const id of ["7", "HTP-0007"]) {
      const res = await app.request(`/v1/partners/submissions/${id}`, {
        headers: { "x-admin-wallet": stranger.address },
      });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(Object.keys(JSON.parse(text).data).sort()).toEqual(publicFields);
      for (const secret of [row.contact, row.payout_wallet, row.video_url, row.temp_code]) {
        expect(text).not.toContain(secret);
      }
    }
  });

  it("gives an authenticated admin the full record", async () => {
    const res = await app.request("/v1/partners/submissions/7", {
      headers: { "x-admin-key": "lookup-test-admin-key" },
    });
    expect(((await res.json()) as any).data.contact).toBe(row.contact);
  });
});

describe("Logout", () => {
  const WALLET = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
  const saved: { token_hash: string; expires_at: string }[] = [];
  const originalQuery = pool.query.bind(pool);
  let failInsert = false;

  beforeAll(() => {
    // Stands in for the revoked_sessions table.
    (pool as any).query = async (sql: string, params: any[] = []) => {
      if (sql.includes("insert into") && sql.includes("revoked_sessions")) {
        if (failInsert) throw new Error("database down");
        saved.push({ token_hash: params[0], expires_at: params[1] });
      }
      const rows = sql.trimStart().startsWith("select") ? saved : [];
      return { rows, rowCount: rows.length };
    };
  });
  beforeEach(() => {
    failInsert = false;
    saved.length = 0;
    resetRevocationState();
  });
  afterAll(() => {
    (pool as any).query = originalQuery;
    resetRevocationState();
  });

  const me = (headers: Record<string, string>) => app.request("/api/auth/me", { headers });
  const logout = (headers: Record<string, string>) =>
    app.request("/api/auth/logout", { method: "POST", headers });
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

  it("ends the session for bearer and cookie, and leaves other sessions alone", async () => {
    const first = createSignedSessionToken(WALLET, 600);
    const second = createSignedSessionToken(WALLET, 600);
    expect(first).not.toBe(second);
    expect((await me(bearer(first))).status).toBe(200);

    expect((await logout({ cookie: `heph_session=${first}` })).status).toBe(200);
    expect((await me(bearer(first))).status).toBe(401);
    expect((await me({ cookie: `heph_session=${first}` })).status).toBe(401);
    expect((await me(bearer(second))).status).toBe(200);
  });

  it("ends both tokens when a request carries two", async () => {
    const cookie = createSignedSessionToken(WALLET, 600);
    const header = createSignedSessionToken(WALLET, 600);
    await logout({ cookie: `heph_session=${cookie}`, ...bearer(header) });
    expect(getSessionUser(cookie)).toBeNull();
    expect(getSessionUser(header)).toBeNull();
  });

  it("still holds after a restart, and stores hashes only", async () => {
    const token = createSignedSessionToken(WALLET, 600);
    await logout(bearer(token));
    expect(saved).toHaveLength(1);
    expect(JSON.stringify(saved)).not.toContain(token);

    resetRevocationState();
    requireRevocationList();
    // Nothing is accepted before the saved list has been read.
    expect(getSessionUser(createSignedSessionToken(WALLET, 600))).toBeNull();
    await loadRevokedSessions();
    expect(getSessionUser(token)).toBeNull();
    expect(getSessionUser(createSignedSessionToken(WALLET, 600))).toBe(WALLET);
  });

  it("does not store tokens it did not issue", async () => {
    expect((await logout(bearer("sess.forged.value"))).status).toBe(200);
    expect(saved).toHaveLength(0);
  });

  it("reports when the revocation cannot be saved, and still revokes in memory", async () => {
    failInsert = true;
    const token = createSignedSessionToken(WALLET, 600);
    const res = await logout(bearer(token));
    expect(res.status).toBe(503);
    expect(((await res.json()) as any).code).toBe("REVOCATION_NOT_SAVED");
    expect(getSessionUser(token)).toBeNull();
  });
});

describe("Production bundle", () => {
  it("keeps environment checks for run time", () => {
    const backend = resolve(import.meta.dir, "..");
    const script: string = JSON.parse(readFileSync(join(backend, "package.json"), "utf8")).scripts
      .build;
    const bundle = script.split("&&").at(-1)!.trim().split(/\s+/);
    expect(bundle.slice(0, 2)).toEqual(["bun", "build"]);

    const out = mkdtempSync(join(tmpdir(), "heph-bundle-"));
    try {
      bundle[bundle.indexOf("--outdir") + 1] = out;
      const run = Bun.spawnSync([process.execPath, ...bundle.slice(1)], { cwd: backend });
      expect(run.exitCode).toBe(0);
      const code = readFileSync(join(out, "index.js"), "utf8");
      expect(code).toContain('process.env.NODE_ENV === "production"');
      // The bundler may rename the local variable, so only the runtime read is asserted.
      expect(code).toMatch(
        /function isLocalEnvironment\(\) \{\s*const \w+ = process\.env\.NODE_ENV/,
      );
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 60_000);
});
