import { beforeEach, afterAll, afterEach, describe, expect, it } from "bun:test";
import { privateKeyToAccount } from "viem/accounts";
import { DevKeyStore, Forge, getHephFacilitatorDomain, PAYMENT_402_TYPES } from "@heph/forge-sdk";
import { findContractAddress } from "@heph/shared/contracts";
import app from "../src/app";
import { pool } from "../src/db/connection";
import { setMachineKeyReader, setMockPreCheckOverride } from "../src/services/payment-rails";

const TEST_PRIVATE_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const EXPECTED_ADDRESS = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const ROUTER_ADDRESS =
  findContractAddress(46630, "HephRouter") ?? "0x2222222222222222222222222222222222222222";

describe("Backend API & Facilitator — Integration Test Suite", () => {
  describe("Health & System Status", () => {
    it("should respond 200 OK on /health", async () => {
      const res = await app.request("/health");
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.status).toBe("ok");
    });

    it("should return ecosystem stats on /api/stats", async () => {
      const res = await app.request("/api/stats");
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data).toBeDefined();
      expect(json.data.totalMachines).toBeDefined();
    });
  });

  describe("Operator SIWE Authentication (BCK-004)", () => {
    it("should issue random nonce on /api/auth/nonce", async () => {
      const res = await app.request("/api/auth/nonce");
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.nonce).toBeDefined();
      expect(json.nonce.length).toBeGreaterThanOrEqual(16);
    });

    it("should verify valid SIWE message and issue session cookie", async () => {
      // 1. Get the nonce
      const nonceRes = await app.request("/api/auth/nonce");
      const { nonce } = await nonceRes.json();

      // 2. Build the SIWE message
      const account = privateKeyToAccount(TEST_PRIVATE_KEY);
      const issuedAt = new Date().toISOString();
      const message =
        `localhost wants you to sign in with your Ethereum account:\n` +
        `${account.address}\n\n` +
        `Sign in to the HEPH Fleet Pro Dashboard.\n\n` +
        `URI: http://localhost:3000\n` +
        `Version: 1\n` +
        `Chain ID: 46630\n` +
        `Nonce: ${nonce}\n` +
        `Issued At: ${issuedAt}`;

      // 3. Sign the message
      const signature = await account.signMessage({ message });

      // 4. Verify against the backend
      const verifyRes = await app.request("/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, signature }),
      });

      expect(verifyRes.status).toBe(200);
      const verifyJson = await verifyRes.json();
      expect(verifyJson.status).toBe("ok");
      expect(verifyJson.address.toLowerCase()).toBe(EXPECTED_ADDRESS.toLowerCase());

      // Check Set-Cookie
      const cookie = verifyRes.headers.get("Set-Cookie");
      expect(cookie).toBeDefined();
      expect(cookie?.includes("heph_session=")).toBe(true);
    });

    it("should reject expired or reused nonce", async () => {
      const account = privateKeyToAccount(TEST_PRIVATE_KEY);
      const message =
        `localhost wants you to sign in with your Ethereum account:\n` +
        `${account.address}\n\n` +
        `Sign in to HEPH.\n\n` +
        `URI: http://localhost:3000\n` +
        `Version: 1\n` +
        `Chain ID: 46630\n` +
        `Nonce: FAKE_OR_EXPIRED_NONCE\n` +
        `Issued At: ${new Date().toISOString()}`;

      const signature = await account.signMessage({ message });

      const res = await app.request("/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, signature }),
      });

      expect(res.status).toBe(401);
      const json = await res.json();
      expect(json.error).toBeDefined();
    });
  });

  describe("HEPH Facilitator x402 Protocol (BCK-005 & BCK-006)", () => {
    // Valid test merchant (not a forbidden address). No merchant fallback.
    const MERCHANT = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";

    afterAll(() => setMachineKeyReader(null));

    beforeEach(() => {
      // The test key is the machine's registered signer; signer checks have their own tests.
      setMachineKeyReader(async () => ({
        account: EXPECTED_ADDRESS,
        operator: "0x2222222222222222222222222222222222222222",
        signer: EXPECTED_ADDRESS,
      }));
      // Mock mode must be explicit; the facilitator is fail-closed by default.
      process.env.PAYMENT_SETTLEMENT_MODE = "mock";
      process.env.FACILITATOR_MERCHANT_ADDRESS = MERCHANT;
      delete process.env.BUNDLER_RPC_URL;
    });

    it("should respond HTTP 402 with x402 requirements on /v1/charge/:id", async () => {
      const res = await app.request("/v1/charge/dock-001?amount=250000");
      expect(res.status).toBe(402);

      const json = await res.json();
      expect(json.x402Version).toBe(1);
      expect(json.error).toBe("Payment required");
      expect(json.accepts).toBeDefined();
      expect(json.accepts.length).toBeGreaterThan(0);
      expect(json.accepts[0].maxAmountRequired).toBe("250000");
      expect(json.accepts[0].network).toBe("robinhood-chain");
    });

    it("should return capability detection on /v1/capability", async () => {
      const res = await app.request("/v1/capability");
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.rail).toBeDefined();
      expect(json.chainId).toBe(Number(process.env.CHAIN_ID ?? 46630));
    });

    it("should verify and settle valid Payment402Intent signed by machine keystore", async () => {
      const keystore = new DevKeyStore(TEST_PRIVATE_KEY);
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);
      const nonce = BigInt(Date.now() * 1000 + 1);
      const machineId = "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef";
      const resource = "https://api.hephfleet.tech/v1/charge/dock-001";
      const amountUsdg = 100_000n;

      const intent = {
        machineId,
        resource,
        amountUsdg,
        nonce,
        deadline,
      };

      const testChainId = BigInt(process.env.CHAIN_ID ?? 46630);
      const signature = await keystore.signTypedData({
        domain: getHephFacilitatorDomain(ROUTER_ADDRESS, testChainId),
        types: PAYMENT_402_TYPES,
        primaryType: "Payment402Intent",
        message: intent,
      });

      // 1. Verify
      const verifyRes = await app.request("/v1/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: {
            ...intent,
            amountUsdg: amountUsdg.toString(),
            nonce: nonce.toString(),
            deadline: deadline.toString(),
          },
          signature,
        }),
      });

      expect(verifyRes.status).toBe(200);
      const verifyJson = await verifyRes.json();
      expect(verifyJson.valid).toBe(true);
      expect(verifyJson.signer.toLowerCase()).toBe(EXPECTED_ADDRESS.toLowerCase());

      // 2. Settlement
      const settleRes = await app.request("/v1/settle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: {
            ...intent,
            amountUsdg: amountUsdg.toString(),
            nonce: nonce.toString(),
            deadline: deadline.toString(),
          },
          signature,
        }),
      });

      expect(settleRes.status).toBe(200);
      const settleJson = await settleRes.json();
      expect(settleJson.status).toBe("settled");
      expect(settleJson.txHash).toBeDefined();
      expect(settleJson.accessToken).toBeDefined();
      expect(settleJson.facilitatorFee).toBeDefined();
      expect(settleJson.netMerchantAmount).toBeDefined();

      // 3. Replay attack rejection test
      const replayRes = await app.request("/v1/settle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: {
            ...intent,
            amountUsdg: amountUsdg.toString(),
            nonce: nonce.toString(),
            deadline: deadline.toString(),
          },
          signature,
        }),
      });

      expect(replayRes.status).toBe(409);
      const replayJson = await replayRes.json();
      expect(replayJson.code).toBe("NONCE_REPLAYED");
    });

    it("should settle via ERC-4337 paymaster fallback rail with valid PackedUserOperation (GAP-ECO-02)", async () => {
      const keystore = new DevKeyStore(TEST_PRIVATE_KEY);
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);
      const nonce = BigInt(Date.now() * 1000 + 4337);
      const machineId = "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef";
      const resource = "https://api.hephfleet.tech/v1/charge/dock-002";
      const amountUsdg = 500_000n; // $0.50 USDG

      const intent = {
        machineId,
        resource,
        amountUsdg,
        nonce,
        deadline,
      };

      const signature = await keystore.signTypedData({
        domain: getHephFacilitatorDomain(ROUTER_ADDRESS, 46630n),
        types: PAYMENT_402_TYPES,
        primaryType: "Payment402Intent",
        message: intent,
      });

      const settleRes = await app.request("/v1/settle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: {
            ...intent,
            amountUsdg: amountUsdg.toString(),
            nonce: nonce.toString(),
            deadline: deadline.toString(),
          },
          signature,
          rail: "erc4337-paymaster",
          machineAccount: EXPECTED_ADDRESS,
          merchantAddress: MERCHANT,
        }),
      });

      expect(settleRes.status).toBe(200);
      const json = await settleRes.json();
      expect(json.status).toBe("settled");
      expect(json.rail).toBe("erc4337-paymaster");
      expect(json.userOp).toBeDefined();
      expect(json.userOp.sender.toLowerCase()).toBe(EXPECTED_ADDRESS.toLowerCase());
      expect(json.userOp.callData).toBeDefined();
      expect(json.userOp.paymasterAndData).toBeDefined();
      expect(json.txHash).toBeDefined();
      expect(json.accessToken).toBeDefined();
      expect(json.mock).toBe(true);
    });

    describe("fail-closed settlement", () => {
      async function settleRequest(
        seed: number,
        extra: Record<string, unknown> = {},
        nodeEnv?: string,
      ): Promise<Response> {
        const keystore = new DevKeyStore(TEST_PRIVATE_KEY);
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);
        const nonce = BigInt(Date.now() * 1000 + seed);
        const intent = {
          machineId: "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef" as const,
          resource: "https://api.hephfleet.tech/v1/charge/dock-fc",
          amountUsdg: 100_000n,
          nonce,
          deadline,
        };
        const signature = await keystore.signTypedData({
          domain: getHephFacilitatorDomain(ROUTER_ADDRESS, 46630n),
          types: PAYMENT_402_TYPES,
          primaryType: "Payment402Intent",
          message: intent,
        });
        // NODE_ENV is switched after signing: DevKeyStore rejects production.
        const prevEnv = process.env.NODE_ENV;
        if (nodeEnv) process.env.NODE_ENV = nodeEnv;
        try {
          return await app.request("/v1/settle", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              intent: {
                ...intent,
                amountUsdg: intent.amountUsdg.toString(),
                nonce: nonce.toString(),
                deadline: deadline.toString(),
              },
              signature,
              ...extra,
            }),
          });
        } finally {
          process.env.NODE_ENV = prevEnv;
        }
      }

      it("rejects settlement with HTTP 503 and no accessToken when mock mode is off and no rail is configured", async () => {
        delete process.env.PAYMENT_SETTLEMENT_MODE;
        const res = await settleRequest(9001);
        expect(res.status).toBe(503);
        const json = await res.json();
        expect(json.status).toBe("failed");
        expect(json.code).toBe("SETTLEMENT_UNAVAILABLE");
        expect(json.accessToken).toBeUndefined();
      });

      it("rejects ERC-4337 settlement with HTTP 502 when the bundler is unreachable", async () => {
        delete process.env.PAYMENT_SETTLEMENT_MODE;
        process.env.BUNDLER_RPC_URL = "http://127.0.0.1:1";
        process.env.BUNDLER_TIMEOUT_MS = "1000";
        try {
          const res = await settleRequest(9002, {
            rail: "erc4337-paymaster",
            machineAccount: EXPECTED_ADDRESS,
          });
          expect(res.status).toBe(502);
          const json = await res.json();
          expect(json.code).toBe("BUNDLER_REJECTED");
          expect(json.accessToken).toBeUndefined();
          expect(json.txHash).toBeUndefined();
        } finally {
          delete process.env.BUNDLER_TIMEOUT_MS;
          delete process.env.BUNDLER_RPC_URL;
        }
      }, 10000);

      it("does not consume the nonce when settlement fails, so a retry can succeed", async () => {
        delete process.env.PAYMENT_SETTLEMENT_MODE;
        const keystore = new DevKeyStore(TEST_PRIVATE_KEY);
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);
        const nonce = BigInt(Date.now() * 1000 + 9003);
        const intent = {
          machineId: "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef" as const,
          resource: "https://api.hephfleet.tech/v1/charge/dock-retry",
          amountUsdg: 100_000n,
          nonce,
          deadline,
        };
        const signature = await keystore.signTypedData({
          domain: getHephFacilitatorDomain(ROUTER_ADDRESS, 46630n),
          types: PAYMENT_402_TYPES,
          primaryType: "Payment402Intent",
          message: intent,
        });
        const body = JSON.stringify({
          intent: {
            ...intent,
            amountUsdg: intent.amountUsdg.toString(),
            nonce: nonce.toString(),
            deadline: deadline.toString(),
          },
          signature,
        });
        const send = () =>
          app.request("/v1/settle", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
          });

        const failed = await send();
        expect(failed.status).toBe(503);

        process.env.PAYMENT_SETTLEMENT_MODE = "mock";
        const retried = await send();
        expect(retried.status).toBe(200);
      });

      it("never enables mock mode in production", async () => {
        const res = await settleRequest(9004, {}, "production");
        expect(res.status).toBe(503);
        const json = await res.json();
        expect(json.code).toBe("SETTLEMENT_UNAVAILABLE");
      });

      it("requires an explicit merchant address (no hardcoded fallback)", async () => {
        delete process.env.FACILITATOR_MERCHANT_ADDRESS;
        const res = await settleRequest(9005);
        expect(res.status).toBe(400);
        const json = await res.json();
        expect(json.code).toBe("MERCHANT_REQUIRED");
        expect(json.accessToken).toBeUndefined();
      });

      it("rejects the unsupported eip3009 rail with HTTP 501, even in mock mode", async () => {
        const res = await settleRequest(9008, { rail: "eip3009" });
        expect(res.status).toBe(501);
        const json = await res.json();
        expect(json.code).toBe("RAIL_NOT_SUPPORTED");
        expect(json.accessToken).toBeUndefined();
      });

      it("defaults to the erc4337-paymaster rail when none is requested", async () => {
        const res = await settleRequest(9009);
        expect(res.status).toBe(200);
        const json = await res.json();
        expect(json.rail).toBe("erc4337-paymaster");
        expect(json.mock).toBe(true);
      });

      it("rejects the Hardhat test account and zero address as merchant", async () => {
        const hardhat = await settleRequest(9006, {
          merchantAddress: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
        });
        expect(hardhat.status).toBe(400);
        expect((await hardhat.json()).code).toBe("MERCHANT_FORBIDDEN");

        const zero = await settleRequest(9007, {
          merchantAddress: "0x0000000000000000000000000000000000000000",
        });
        expect(zero.status).toBe(400);
        expect((await zero.json()).code).toBe("MERCHANT_FORBIDDEN");
      }, 15000);

      it("rejects /v1/charge/:id without payTo or configured merchant", async () => {
        delete process.env.FACILITATOR_MERCHANT_ADDRESS;
        const res = await app.request("/v1/charge/dock-001?amount=250000");
        expect(res.status).toBe(400);
        const json = await res.json();
        expect(json.code).toBe("MERCHANT_REQUIRED");
      });

      describe("Talos Policy & Machine Pre-checks", () => {
        beforeEach(() => {
          process.env.PAYMENT_SETTLEMENT_MODE = "mock";
          process.env.FACILITATOR_MERCHANT_ADDRESS = MERCHANT;
          delete process.env.BUNDLER_RPC_URL;
        });

        afterEach(() => {
          setMockPreCheckOverride(null);
        });

        it("rejects settlement when machine is not registered (NOT_REGISTERED)", async () => {
          setMockPreCheckOverride({ registered: false });
          const res = await settleRequest(9101);
          expect(res.status).toBe(400);
          const json = await res.json();
          expect(json.code).toBe("NOT_REGISTERED");
        });

        it("rejects settlement when machine is frozen (MACHINE_FROZEN)", async () => {
          setMockPreCheckOverride({ frozen: true });
          const res = await settleRequest(9102);
          expect(res.status).toBe(403);
          const json = await res.json();
          expect(json.code).toBe("MACHINE_FROZEN");
        });

        it("rejects settlement when fleet is frozen (FLEET_FROZEN)", async () => {
          setMockPreCheckOverride({ fleetFrozen: true });
          const res = await settleRequest(9103);
          expect(res.status).toBe(403);
          const json = await res.json();
          expect(json.code).toBe("FLEET_FROZEN");
        });

        it("rejects settlement when payment exceeds per-tx cap (CAP_EXCEEDED_PER_TX)", async () => {
          setMockPreCheckOverride({
            policy: {
              maxUsdgOutPerSwap: 50_000n, // $0.05 cap, but settleRequest sends 100,000 ($0.10)
              dailyUsdgOutCap: 500_000n,
              enabled: true,
            },
          });
          const res = await settleRequest(9104);
          expect(res.status).toBe(400);
          const json = await res.json();
          expect(json.code).toBe("CAP_EXCEEDED_PER_TX");
        });

        it("rejects settlement when payment exceeds daily cap (CAP_EXCEEDED_DAILY)", async () => {
          setMockPreCheckOverride({
            dailySpent: 450_000n,
            policy: {
              maxUsdgOutPerSwap: 200_000n,
              dailyUsdgOutCap: 500_000n, // already spent 450k + 100k = 550k > 500k
              enabled: true,
            },
          });
          const res = await settleRequest(9105);
          expect(res.status).toBe(400);
          const json = await res.json();
          expect(json.code).toBe("CAP_EXCEEDED_DAILY");
        });

        it("rejects settlement when USDG balance is insufficient (INSUFFICIENT_BALANCE)", async () => {
          setMockPreCheckOverride({
            usdgBalance: 10_000n, // 0.01 USDG, but intent is 100_000 ($0.10)
          });
          const res = await settleRequest(9106);
          expect(res.status).toBe(400);
          const json = await res.json();
          expect(json.code).toBe("INSUFFICIENT_BALANCE");
        });

        it("supports POST /v1/charge to verify intent and pre-check status before execution", async () => {
          const keystore = new DevKeyStore(TEST_PRIVATE_KEY);
          const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);
          const nonce = 9107n;
          const machineId = "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef";
          const resource = "https://api.hephfleet.tech/v1/charge/dock-001";
          const amountUsdg = 100_000n;

          const intent = { machineId, resource, amountUsdg, nonce, deadline };
          const signature = await keystore.signTypedData({
            domain: getHephFacilitatorDomain(ROUTER_ADDRESS, 46630n),
            types: PAYMENT_402_TYPES,
            primaryType: "Payment402Intent",
            message: intent,
          });

          const res = await app.request("/v1/charge", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              intent: {
                ...intent,
                amountUsdg: amountUsdg.toString(),
                nonce: nonce.toString(),
                deadline: deadline.toString(),
              },
              signature,
              merchantAddress: MERCHANT,
            }),
          });

          expect(res.status).toBe(200);
          const json = await res.json();
          expect(json.valid).toBe(true);
          expect(json.status).toBe("authorized");
          expect(json.remainingDailyCap).toBeDefined();
        });
      });
    });
  });

  describe("Operator Action Preparation (BCK-007)", () => {
    it("should prepare valid registration calldata", async () => {
      const res = await app.request("/api/actions/register/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account: EXPECTED_ADDRESS,
          signer: EXPECTED_ADDRESS,
          maxUsdgOutPerSwap: "10000000",
          dailyUsdgOutCap: "50000000",
        }),
      });

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.to).toBeDefined();
      expect(json.data.startsWith("0x")).toBe(true);
      expect(json.chainId).toBe(46630);
    });

    it("should handle 20-byte address passed as attestationHash without size mismatch", async () => {
      const res = await app.request("/api/actions/register/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account: EXPECTED_ADDRESS,
          signer: EXPECTED_ADDRESS,
          attestationHash: "0x9720E0b6eac667904847b576c84073A4c355188E",
          maxUsdgOutPerSwap: "10000000",
          dailyUsdgOutCap: "50000000",
        }),
      });

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.to).toBeDefined();
      expect(json.data.startsWith("0x")).toBe(true);
    });

    it("should reject registration prepare when maxUsdgOutPerSwap exceeds dailyUsdgOutCap", async () => {
      const res = await app.request("/api/actions/register/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account: EXPECTED_ADDRESS,
          signer: EXPECTED_ADDRESS,
          maxUsdgOutPerSwap: "60000000",
          dailyUsdgOutCap: "50000000",
        }),
      });

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toContain("maxUsdgOutPerSwap cannot exceed dailyUsdgOutCap");
    });

    it("should reject policy prepare when maxUsdgOutPerSwap exceeds dailyUsdgOutCap", async () => {
      const res = await app.request("/api/actions/policy/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          machineId: "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
          maxUsdgOutPerSwap: "100000000",
          dailyUsdgOutCap: "50000000",
          enabled: true,
        }),
      });

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toContain("maxUsdgOutPerSwap cannot exceed dailyUsdgOutCap");
    });

    it("should prepare valid freeze machine and fleet kill switch calldata", async () => {
      // Individual freeze
      const machineRes = await app.request("/api/actions/freeze/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          machineId: "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
        }),
      });
      expect(machineRes.status).toBe(200);
      const machineJson = await machineRes.json();
      expect(machineJson.data.startsWith("0x")).toBe(true);

      // Fleet kill switch
      const fleetRes = await app.request("/api/actions/freeze/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ freezeFleet: true }),
      });
      expect(fleetRes.status).toBe(200);
      const fleetJson = await fleetRes.json();
      expect(fleetJson.data.startsWith("0x")).toBe(true);
    });
  });

  describe("Machines & Fleets Query Endpoints", () => {
    it("should return machine list envelope on /api/machines", async () => {
      const res = await app.request("/api/machines");
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data).toBeDefined();
      expect(Array.isArray(json.data)).toBe(true);
      expect(json.meta).toBeDefined();
    });

    it("should return fleet summary envelope on /api/fleets/:operator/summary", async () => {
      const res = await app.request(`/api/fleets/${EXPECTED_ADDRESS}/summary`);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.operator.toLowerCase()).toBe(EXPECTED_ADDRESS.toLowerCase());
      expect(json.data.fleet).toBeDefined();
      expect(json.data.volume).toBeDefined();
    });
  });

  describe("Fleet Pro Billing & Quota Service (BCK-008)", () => {
    beforeEach(async () => {
      try {
        await pool.query(`delete from app.fleet_subscriptions where operator = $1`, [
          EXPECTED_ADDRESS.toLowerCase(),
        ]);
      } catch {}
    });

    it("should return starter subscription status for operator", async () => {
      const res = await app.request(`/api/billing/subscription/${EXPECTED_ADDRESS}`);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.data.operator).toBe(EXPECTED_ADDRESS);
      expect(json.data.plan).toBe("free");
      expect(json.data.maxMachines).toBe(5);
      expect(json.data.features).toContain("x402_payments");
      expect(json.data.renewsAt).toBeDefined();
    });

    it("should reject invalid operator address on billing endpoints", async () => {
      const res = await app.request("/api/billing/subscription/not-an-address");
      expect(res.status).toBe(400);
    });

    it("should return monthly quota tracking envelope", async () => {
      const res = await app.request(`/api/billing/quota/${EXPECTED_ADDRESS}`);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(parseFloat(json.data.monthlyCapUsdg)).toBeGreaterThan(0);
      expect(parseFloat(json.data.remainingUsdg)).toBeGreaterThanOrEqual(0);
      expect(json.data.resetsAt).toBeDefined();
    });

    it("should allow operator to upgrade plan to Fleet Pro", async () => {
      const upgradeRes = await app.request("/api/billing/upgrade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operator: EXPECTED_ADDRESS,
          plan: "pro",
        }),
      });

      expect(upgradeRes.status).toBe(200);
      const upgradeJson = await upgradeRes.json();
      expect(upgradeJson.success).toBe(true);
      expect(upgradeJson.data.plan).toBe("pro");
      expect(upgradeJson.data.maxMachines).toBe(50);

      // Verify query reflects new plan
      const subRes = await app.request(`/api/billing/subscription/${EXPECTED_ADDRESS}`);
      const subJson = await subRes.json();
      expect(subJson.data.plan).toBe("pro");
      expect(subJson.data.maxMachines).toBe(50);
      expect(subJson.data.features).toContain("fleet_kill_switch");
    });

    it("should reject authenticated operator upgrading other fleet", async () => {
      // 1. Authenticate as EXPECTED_ADDRESS
      const nonceRes = await app.request("/api/auth/nonce");
      const { nonce } = await nonceRes.json();
      const account = privateKeyToAccount(TEST_PRIVATE_KEY);
      const issuedAt = new Date().toISOString();
      const message =
        `localhost wants you to sign in with your Ethereum account:\n` +
        `${account.address}\n\n` +
        `Sign in to the HEPH Fleet Pro Dashboard.\n\n` +
        `URI: http://localhost:3000\n` +
        `Version: 1\n` +
        `Chain ID: 46630\n` +
        `Nonce: ${nonce}\n` +
        `Issued At: ${issuedAt}`;
      const signature = await account.signMessage({ message });
      const verifyRes = await app.request("/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, signature }),
      });
      const cookieHeader = verifyRes.headers.get("set-cookie") ?? "";

      // 2. Try to upgrade someone else's fleet
      const strangerAddress = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
      const upgradeRes = await app.request("/api/billing/upgrade", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookieHeader,
        },
        body: JSON.stringify({
          operator: strangerAddress,
          plan: "enterprise",
        }),
      });

      expect(upgradeRes.status).toBe(403);
    });
  });

  describe("Pilot Program Applications (P1-P3)", () => {
    it("should reject application without operator name", async () => {
      const res = await app.request("/api/pilot/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          machineType: "Charging stations",
          deviceCount: 10,
          email: "fleet@example.com",
        }),
      });

      expect(res.status).toBe(400);
    });

    it("should reject application with invalid email", async () => {
      const res = await app.request("/api/pilot/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operatorName: "Aurora Logistics",
          machineType: "Delivery robots",
          deviceCount: 10,
          email: "not-an-email",
        }),
      });

      expect(res.status).toBe(400);
    });

    it("should reject application with unknown machine type or zero devices", async () => {
      const badType = await app.request("/api/pilot/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operatorName: "Aurora Logistics",
          machineType: "Submarine",
          deviceCount: 10,
          email: "fleet@example.com",
        }),
      });
      expect(badType.status).toBe(400);

      const zeroDevices = await app.request("/api/pilot/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operatorName: "Aurora Logistics",
          machineType: "Drones",
          deviceCount: 0,
          email: "fleet@example.com",
        }),
      });
      expect(zeroDevices.status).toBe(400);
    });
  });

  describe("Allowlist & Sweeper Prepare (HON)", () => {
    it("should prepare setAssetAllowed calldata for a valid asset", async () => {
      const res = await app.request("/api/actions/allowlist/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          machineId: `0x${"ab".repeat(32)}`,
          asset: "0x2222222222222222222222222222222222222222",
          allowed: true,
        }),
      });

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.to).toBeDefined();
      expect(json.data).toMatch(/^0x/);
      expect(json.description).toContain("allowlist");
    });

    it("should reject allowlist prepare with invalid asset address", async () => {
      const res = await app.request("/api/actions/allowlist/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          machineId: `0x${"ab".repeat(32)}`,
          asset: "REWARD, USDG",
        }),
      });

      expect(res.status).toBe(400);
    });

    it("should prepare sweeper config calldata for a machine", async () => {
      const res = await app.request("/api/actions/sweeper/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          machineId: `0x${"ab".repeat(32)}`,
          reserveThreshold: "500000000",
          destination: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
          enabled: true,
        }),
      });

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.to).toBeDefined();
      expect(json.data).toMatch(/^0x/);
    });
  });
});
