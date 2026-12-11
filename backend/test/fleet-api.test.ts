import { clearInMemoryOutbox, getInMemoryOutbox } from "../src/services/memory-outbox";
import { describe, expect, it } from "bun:test";
import app from "../src/app";
import { createSignedSessionToken } from "../src/routes/auth";
import { triggerFleetEmailAlert } from "../src/jobs/worker";

const REFERENCE_OPERATOR = "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad";
const STRANGER_WALLET = "0x1111111111111111111111111111111111111111";
const REF_001_ID = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e";
const REF_003_ID = "0x03335fa3fc66d354bb2a96cb77212b43ad5e8cdd00106c9ab6bfe2118304cf1e";

// Create test HMAC session tokens
const validOperatorToken = createSignedSessionToken(REFERENCE_OPERATOR, 3600);
const validStrangerToken = createSignedSessionToken(STRANGER_WALLET, 3600);

describe("Fleet Pro API Suite (Phase 11 — FPRO-001 & FPRO-002)", () => {
  describe("1. SIWE Authentication Enforcement (401 Unauthorized)", () => {
    it("should reject GET /v1/fleet/summary without session token", async () => {
      const res = await app.request("/v1/fleet/summary");
      expect(res.status).toBe(401);
      const json = await res.json();
      expect(json.error).toContain("Active SIWE operator session required");
    });

    it("should reject GET /v1/fleet/machines without session token", async () => {
      const res = await app.request("/v1/fleet/machines");
      expect(res.status).toBe(401);
    });

    it("should reject GET /v1/fleet/machines/:id without session token", async () => {
      const res = await app.request(`/v1/fleet/machines/${REF_001_ID}`);
      expect(res.status).toBe(401);
    });

    it("should reject GET /v1/fleet/machines/:id/activity without session token", async () => {
      const res = await app.request(`/v1/fleet/machines/${REF_001_ID}/activity`);
      expect(res.status).toBe(401);
    });

    it("should reject GET /v1/fleet/export.csv without session token", async () => {
      const res = await app.request("/v1/fleet/export.csv");
      expect(res.status).toBe(401);
    });

    it("should reject GET & PUT /v1/fleet/settings without session token", async () => {
      const getRes = await app.request("/v1/fleet/settings");
      expect(getRes.status).toBe(401);

      const putRes = await app.request("/v1/fleet/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notifyFreeze: false }),
      });
      expect(putRes.status).toBe(401);
    });
  });

  describe("2. Authenticated Operator Access (Reference Operator)", () => {
    it("should return 4 KPI cards data on GET /v1/fleet/summary", async () => {
      const res = await app.request("/v1/fleet/summary", {
        headers: { Authorization: `Bearer ${validOperatorToken}` },
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data).toBeDefined();
      expect(json.data.totalMachines).toBeDefined();
      expect(json.data.totalMachines.total).toBeGreaterThanOrEqual(3);
      expect(json.data.spentToday.raw).toBeDefined();
      expect(json.data.spentToday.formatted).toContain("USDG");
      expect(json.data.earnedToday).toBeDefined();
      expect(json.data.blockedPaymentsToday).toBeDefined();
    });

    it("should return machine list on GET /v1/fleet/machines", async () => {
      const res = await app.request("/v1/fleet/machines", {
        headers: { Authorization: `Bearer ${validOperatorToken}` },
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data).toBeDefined();
      expect(Array.isArray(json.data)).toBe(true);
      expect(json.data.length).toBeGreaterThanOrEqual(3);

      const m1 = json.data.find((m: any) => m.machineId.toLowerCase() === REF_001_ID.toLowerCase());
      expect(m1).toBeDefined();
      expect(m1.status).toBe("ACTIVE");
      expect(m1.badge).toBe("Reference");
      expect(m1.dailyCapUsdg).toBeDefined();
      expect(m1.percentUsed).toBeDefined();
    });

    it("should return detailed machine data on GET /v1/fleet/machines/:id", async () => {
      const res = await app.request(`/v1/fleet/machines/${REF_001_ID}`, {
        headers: { Authorization: `Bearer ${validOperatorToken}` },
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data).toBeDefined();
      expect(json.data.machineId.toLowerCase()).toBe(REF_001_ID.toLowerCase());
      expect(json.data.operator.toLowerCase()).toBe(REFERENCE_OPERATOR.toLowerCase());
      expect(json.data.balances).toBeDefined();
      expect(json.data.balances.usdg).toBeDefined();
      expect(json.data.sweeper).toBeDefined();
      expect(json.data.sessionKey).toBeDefined();
    });

    it("should return machine activities on GET /v1/fleet/machines/:id/activity", async () => {
      const res = await app.request(`/v1/fleet/machines/${REF_001_ID}/activity?limit=10`, {
        headers: { Authorization: `Bearer ${validOperatorToken}` },
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data).toBeDefined();
      expect(Array.isArray(json.data)).toBe(true);
      expect(json.data.length).toBeGreaterThan(0);
      expect(json.data[0].amountUsdg).toBeDefined();
      expect(json.data[0].status).toBeDefined();
    });

    it("should export CSV on GET /v1/fleet/export.csv", async () => {
      const res = await app.request("/v1/fleet/export.csv", {
        headers: { Authorization: `Bearer ${validOperatorToken}` },
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toContain("text/csv");
      expect(res.headers.get("Content-Disposition")).toContain("fleet-activity-export.csv");

      const csvText = await res.text();
      expect(csvText).toContain(
        "timestamp_utc,machine_id,type,direction,amount_usdg,counterparty,status,tx_hash,reason",
      );
      expect(csvText.split("\n").length).toBeGreaterThan(1);
    });

    it("should read and update operator settings on /v1/fleet/settings", async () => {
      // 1. Read settings
      const getRes = await app.request("/v1/fleet/settings", {
        headers: { Authorization: `Bearer ${validOperatorToken}` },
      });
      expect(getRes.status).toBe(200);
      const getJson = await getRes.json();
      expect(getJson.data.operator.toLowerCase()).toBe(REFERENCE_OPERATOR.toLowerCase());
      expect(getJson.data.notifyFreeze).toBeDefined();

      // 2. Update settings (set to true)
      const putRes = await app.request("/v1/fleet/settings", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${validOperatorToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: "operator@fleet.test",
          notifyFreeze: true,
          notifyCapExceeded: true,
          lowBalanceThresholdUsdg: "25.00",
        }),
      });
      expect(putRes.status).toBe(200);
      const putJson = await putRes.json();
      expect(putJson.data.email).toBe("operator@fleet.test");
      expect(putJson.data.notifyFreeze).toBe(true);
      expect(putJson.data.lowBalanceThresholdUsdg).toBe("25.00");
    });
  });

  describe("3. Strict Ownership & Anti-Spill Guard (Scenario F2 — 403 Forbidden)", () => {
    it("should return 0 machines for non-operator on GET /v1/fleet/machines", async () => {
      const res = await app.request("/v1/fleet/machines", {
        headers: { Authorization: `Bearer ${validStrangerToken}` },
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data).toEqual([]);
      expect(json.count).toBe(0);
    });

    it("should return 0 totals for non-operator on GET /v1/fleet/summary", async () => {
      const res = await app.request("/v1/fleet/summary", {
        headers: { Authorization: `Bearer ${validStrangerToken}` },
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.totalMachines.total).toBe(0);
      expect(json.data.spentToday.raw).toBe("0");
    });

    it("should strictly return 403 Forbidden when stranger tries to read REF-001 detail", async () => {
      const res = await app.request(`/v1/fleet/machines/${REF_001_ID}`, {
        headers: { Authorization: `Bearer ${validStrangerToken}` },
      });
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error).toContain("Forbidden: You are not the operator of this machine");
    });

    it("should strictly return 403 Forbidden when stranger tries to read REF-001 activity", async () => {
      const res = await app.request(`/v1/fleet/machines/${REF_001_ID}/activity`, {
        headers: { Authorization: `Bearer ${validStrangerToken}` },
      });
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error).toContain("Forbidden: You are not the operator of this machine");
    });
  });

  describe("4. Dynamic Simulation & State Updating (Scenarios F3, F5, F6, F7)", () => {
    it("refuses state changes without a session or from another operator", async () => {
      for (const [path, body] of [
        ["/v1/fleet/simulate/freeze", { machineId: REF_001_ID, frozen: true }],
        [
          "/v1/fleet/simulate/policy",
          { machineId: REF_001_ID, dailyCap: "1000000", maxPerSwap: "1000000" },
        ],
      ] as const) {
        const send = (headers: Record<string, string>) =>
          app.request(path, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...headers },
            body: JSON.stringify(body),
          });
        expect((await send({})).status).toBe(401);
        expect((await send({ Authorization: `Bearer ${validStrangerToken}` })).status).toBe(403);
      }
    });

    it("never writes Anamnesis records from the dashboard path", async () => {
      clearInMemoryOutbox();
      await app.request("/v1/fleet/simulate/freeze", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${validOperatorToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ machineId: REF_001_ID, frozen: false }),
      });
      expect(getInMemoryOutbox()).toEqual([]);
    });

    it("should simulate freeze / unfreeze for REF-001 (F5 & F6)", async () => {
      // 1. Freeze REF-001
      const freezeRes = await app.request("/v1/fleet/simulate/freeze", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${validOperatorToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ machineId: REF_001_ID, frozen: true }),
      });
      expect(freezeRes.status).toBe(200);

      // 2. Verify machine detail reflects FROZEN
      const detailRes = await app.request(`/v1/fleet/machines/${REF_001_ID}`, {
        headers: { Authorization: `Bearer ${validOperatorToken}` },
      });
      const detailJson = await detailRes.json();
      expect(detailJson.data.status).toBe("FROZEN");
      expect(detailJson.data.frozen).toBe(true);

      // 3. Unfreeze REF-001
      const unfreezeRes = await app.request("/v1/fleet/simulate/freeze", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${validOperatorToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ machineId: REF_001_ID, frozen: false }),
      });
      expect(unfreezeRes.status).toBe(200);

      // 4. Verify machine detail reflects ACTIVE
      const activeRes = await app.request(`/v1/fleet/machines/${REF_001_ID}`, {
        headers: { Authorization: `Bearer ${validOperatorToken}` },
      });
      const activeJson = await activeRes.json();
      expect(activeJson.data.status).toBe("ACTIVE");
      expect(activeJson.data.frozen).toBe(false);
    });

    it("should simulate updating daily cap for REF-003 from $30 to $40 (F3)", async () => {
      const policyRes = await app.request("/v1/fleet/simulate/policy", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${validOperatorToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          machineId: REF_003_ID,
          dailyCap: "40000000", // $40 USDG
          maxPerSwap: "5000000", // $5 USDG
        }),
      });
      expect(policyRes.status).toBe(200);

      // Verify detail reflects updated $40 cap
      const detailRes = await app.request(`/v1/fleet/machines/${REF_003_ID}`, {
        headers: { Authorization: `Bearer ${validOperatorToken}` },
      });
      const detailJson = await detailRes.json();
      expect(detailJson.data.dailyCapUsdg).toBe("40000000");
    });

    it("should trigger fleet email alert job via pg-boss worker helper", async () => {
      const res = await triggerFleetEmailAlert({
        operator: REFERENCE_OPERATOR,
        machineId: REF_001_ID,
        eventType: "freeze",
        title: "Machine Frozen Alert",
        details: "HEPH-REF-001 was frozen via Talos Kill Switch.",
        txHash: "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
      });
      expect(res).toBeDefined();
    });
  });
});
