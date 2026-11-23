import { describe, expect, test } from "bun:test";
import {
  checkKeeperBalance,
  processPassportSyncJob,
  buildOmnichainStatus,
} from "../src/services/omnichain-keeper";
import { createPassportsRoute } from "../src/routes/passports";
import { createPassportService, type PassportStore } from "../src/services/passport";

const DUMMY_STORE: PassportStore = {
  async getMachine() {
    return {
      machineId: "0x1111111111111111111111111111111111111111111111111111111111111111",
      account: "0x2222222222222222222222222222222222222222",
      operator: "0x3333333333333333333333333333333333333333",
      signer: "0x4444444444444444444444444444444444444444",
      registeredAt: "1700000000",
      registeredTx: "0xregtx",
      attestationHash: null,
      attestationValid: true,
      tier: 0,
      frozen: false,
      lastActiveAt: null,
      violations: 0,
      maxUsdgOutPerSwap: "50000000",
      dailyUsdgOutCap: "200000000",
      policyEnabled: true,
      sessionKey: null,
      agentUri: null,
    };
  },
  async getHistory() {
    return [];
  },
  async getActivity() {
    return [];
  },
  async listAllMachines() {
    return [];
  },
};

describe("Omnichain Keeper & API Tests", () => {
  test("Keeper balance alert triggers when ETH < 0.005", async () => {
    const lowBalanceRes = await checkKeeperBalance("0xkeeper", async () => 4000000000000000n);
    expect(lowBalanceRes.isLowBalance).toBe(true);
    expect(lowBalanceRes.warning).toBeDefined();
    expect(lowBalanceRes.warning).toContain("[ALERT]");

    const normalBalanceRes = await checkKeeperBalance("0xkeeper", async () => 50000000000000000n);
    expect(normalBalanceRes.isLowBalance).toBe(false);
    expect(normalBalanceRes.warning).toBeUndefined();

    // Fail-closed test: RPC failure triggers alert
    const rpcFailRes = await checkKeeperBalance("0xkeeper", async () => {
      throw new Error("RPC timeout");
    });
    expect(rpcFailRes.isLowBalance).toBe(true);
    expect(rpcFailRes.warning).toContain("[ALERT] Failed to query keeper balance");
  });

  test("processPassportSyncJob increments version and supports freeze priority", async () => {
    const machineId = "0x1111111111111111111111111111111111111111111111111111111111111111";
    const res1 = await processPassportSyncJob({ machineId });
    expect(res1.success).toBe(true);
    expect(res1.version).toBeGreaterThan(0);

    const res2 = await processPassportSyncJob({
      machineId,
      isFreezePriority: true,
      reason: "Emergency kill-switch",
    });
    expect(res2.success).toBe(true);
    expect(res2.version).toBe(res1.version + 1);
  });

  test("buildOmnichainStatus returns expected multi-chain payload structure", () => {
    const machineId = "0x1111111111111111111111111111111111111111111111111111111111111111";
    const status = buildOmnichainStatus(machineId, true, false, 2);

    expect(status.machineId).toBe(machineId.toLowerCase());
    expect(status.sourceChain.chainId).toBe(4663);
    expect(status.sourceChain.name).toContain("Robinhood Chain");
    expect(status.sourceChain.broadcaster).toBeDefined();

    expect(status.mirrors.length).toBeGreaterThan(0);
    const arb = status.mirrors[0];
    expect(arb.name).toBe("Arbitrum One");
    expect(arb.contractAddress).toBeDefined();
    expect(arb.status).toBe("synced");
    expect(arb.isActive).toBe(true);
    expect(arb.explorerUrl).toContain("arbiscan.io");
    expect(arb.layerZeroScanUrl).toContain("layerzeroscan.com");
  });

  test("GET /v1/passports/:id/chains returns 200 with omnichain status", async () => {
    const svc = createPassportService({
      store: DUMMY_STORE,
      config: {
        machines: [
          {
            machineId: "0x1111111111111111111111111111111111111111111111111111111111111111",
            alias: "ref-001",
            label: "Reference Unit 1",
          },
        ],
      },
      chainId: 4663,
    });

    const app = createPassportsRoute({ service: svc });
    const res = await app.request("/ref-001/chains");
    expect(res.status).toBe(200);

    const json = (await res.json()) as any;
    expect(json.data).toBeDefined();
    expect(json.data.sourceChain).toBeDefined();
    expect(json.data.mirrors.length).toBe(1);
    expect(json.data.mirrors[0].name).toBe("Arbitrum One");
  });

  test("GET /v1/passports/:id/chains returns 400 for invalid id format", async () => {
    const svc = createPassportService({
      store: DUMMY_STORE,
      config: { machines: [] },
      chainId: 4663,
    });

    const app = createPassportsRoute({ service: svc });
    const res = await app.request("/INVALID_CHARS!/chains");
    expect(res.status).toBe(400);
  });

  test("omnichainStatus evaluates live fleetFrozen flag", async () => {
    const svc = createPassportService({
      store: DUMMY_STORE,
      live: {
        async read() {
          return {
            chainId: 4663,
            machineFrozen: false,
            fleetFrozen: true, // Fleet is frozen on-chain
            usdgBalance: "100000000",
            gasPrepaidUsdg: "5000000",
            accountDeployed: true,
            usedTodayUsdg: "0",
            hookActive: true,
          };
        },
      },
      config: {
        machines: [
          {
            machineId: "0x1111111111111111111111111111111111111111111111111111111111111111",
            alias: "ref-001",
            label: "Reference Unit 1",
          },
        ],
      },
      chainId: 4663,
    });

    const res = await svc.omnichainStatus("ref-001");
    expect(res.data.sourceChain.isFrozen).toBe(true);
    expect(res.data.mirrors[0].isActive).toBe(false);
  });
});
