import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import app from "../src/app";
import { pool } from "../src/db/connection";
import { createPassportService, parseReferenceConfig } from "../src/services/passport";
import { excludeSimSql, getSimMachineId } from "../src/services/sim/identity";

const SIM = `0x${"5".repeat(64)}`;

describe("Simulation machine identity", () => {
  const originalId = process.env.SIM_MACHINE_ID;
  const originalQuery = pool.query.bind(pool);
  const queries: string[] = [];

  beforeAll(() => {
    (pool as unknown as { query: unknown }).query = async (text: string) => {
      queries.push(text);
      return { rows: [], rowCount: 0 };
    };
  });
  afterAll(() => {
    process.env.SIM_MACHINE_ID = originalId;
    (pool as unknown as { query: unknown }).query = originalQuery;
  });

  it("excludes nothing without a configured machine and never accepts other text", () => {
    process.env.SIM_MACHINE_ID = "";
    expect(excludeSimSql("m.id")).toBe("true");
    process.env.SIM_MACHINE_ID = "' or 1=1 --";
    expect(getSimMachineId()).toBeNull();
    expect(excludeSimSql("m.id")).toBe("true");
  });

  it("leaves the simulator out of public counts and lists", async () => {
    process.env.SIM_MACHINE_ID = SIM.toUpperCase().replace("0X", "0x");
    for (const path of ["/api/stats", "/api/machines", `/api/fleets/0x${"1".repeat(40)}/summary`]) {
      queries.length = 0;
      await app.request(path);
      expect([path, queries.some((q) => q.includes(`<> '${SIM}'`))]).toEqual([path, true]);
    }
  });

  it("labels its passport and finds it by name, never as a reference device", async () => {
    process.env.SIM_MACHINE_ID = SIM;
    const service = createPassportService({
      config: parseReferenceConfig(
        JSON.stringify([{ machineId: SIM, alias: "heph-ref-009", label: "Reference Device" }]),
      ),
      chainId: 4663,
      live: null,
      store: {
        getHistory: async () => [],
        getActivity: async () => [],
        getMachine: async (id) => ({
          machineId: id,
          account: `0x${"a".repeat(40)}`,
          operator: `0x${"b".repeat(40)}`,
          signer: `0x${"c".repeat(40)}`,
          attestationHash: null,
          attestationValid: false,
          tier: 0,
          frozen: false,
          maxUsdgOutPerSwap: "20000",
          dailyUsdgOutCap: "3000000",
          policyEnabled: true,
          registeredAt: "1795000000",
          registeredTx: `0x${"d".repeat(64)}`,
          lastActiveAt: null,
          violations: 0,
          sessionKey: null,
          agentUri: null,
        }),
      },
    });
    const passport = await service.get("heph-sim-001");
    expect(passport.machineIdOnchain).toBe(SIM);
    expect(passport.label).toBe("Simulation machine · HEPH-SIM-001");
    expect(passport.isSimulation).toBe(true);
    expect(passport.isReference).toBe(false);
    const other = await service.get(`0x${"9".repeat(64)}`);
    expect(other.isSimulation).toBe(false);
  });
});
