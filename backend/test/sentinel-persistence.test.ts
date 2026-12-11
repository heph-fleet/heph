import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { pool } from "../src/db/connection";
import {
  clearSentinelHold,
  isMachineSentinelGuarded,
  isSentinelHeld,
  setMachineGuardedState,
  setSentinelHold,
} from "../src/services/sentinel-detector";
import {
  isSentinelStateAvailable,
  loadSentinelState,
  requireSentinelState,
  resetSentinelState,
} from "../src/services/sentinel-state";
import { setMockPreCheckOverride, verifyMachinePreChecks } from "../src/services/payment-rails";

const MACHINE = `0x${"7".repeat(64)}` as const;
const OPERATOR = `0x${"8".repeat(40)}`;

/** Just enough of the two Sentinel tables to survive a simulated restart. */
const holds = new Map<string, Record<string, unknown>>();
const optIns = new Set<string>();
let databaseDown = false;
const originalQuery = pool.query.bind(pool);
const originalRpc = process.env.RPC_URL;

async function fakeQuery(text: string, params: unknown[] = []) {
  if (databaseDown) throw new Error("database offline");
  const sql = text.replace(/\s+/g, " ");
  if (sql.includes(".sentinel_holds")) {
    if (sql.startsWith("insert")) {
      const [machine_id, , reason_code, details, held_at] = params as string[];
      holds.set(machine_id, { machine_id, reason_code, details, held_at });
    } else if (sql.startsWith("delete")) holds.delete(params[0] as string);
    else return { rows: [...holds.values()], rowCount: holds.size };
  } else if (sql.includes(".sentinel_opt_ins")) {
    if (sql.startsWith("insert")) optIns.add(`${params[0]}:${params[1]}`);
    else if (sql.startsWith("delete")) optIns.delete(`${params[0]}:${params[1]}`);
    else {
      const rows = [...optIns].map((key) => {
        const [scope, subject] = key.split(":");
        return { scope, subject };
      });
      return { rows, rowCount: rows.length };
    }
  } else if (sql.includes(".sentinel_rules") && sql.startsWith("select count")) {
    // Saved rules exist for the machine; they must not count as an opt-in.
    return { rows: [{ count: "6" }], rowCount: 1 };
  }
  return { rows: [], rowCount: 0 };
}

describe("Sentinel state", () => {
  beforeAll(() => {
    process.env.RPC_URL = "";
    (pool as unknown as { query: unknown }).query = fakeQuery;
  });
  beforeEach(() => {
    holds.clear();
    optIns.clear();
    databaseDown = false;
    setMockPreCheckOverride(null);
    resetSentinelState();
  });
  afterAll(() => {
    (pool as unknown as { query: unknown }).query = originalQuery;
    process.env.RPC_URL = originalRpc;
    resetSentinelState();
  });

  it("keeps a hold across a restart until the operator releases it", async () => {
    await setSentinelHold(MACHINE, OPERATOR, "REPEATED_REJECTS", "3 rejects");
    resetSentinelState();
    expect(isSentinelHeld(MACHINE).held).toBe(false);
    await loadSentinelState();
    expect(isSentinelHeld(MACHINE)).toMatchObject({ held: true, reasonCode: "REPEATED_REJECTS" });

    await clearSentinelHold(MACHINE, OPERATOR);
    resetSentinelState();
    await loadSentinelState();
    expect(isSentinelHeld(MACHINE).held).toBe(false);
  });

  it("keeps an opt-in across a restart and honours the opt-out despite saved rules", async () => {
    expect(await setMachineGuardedState(MACHINE, true)).toBe(true);
    resetSentinelState();
    await loadSentinelState();
    expect(await isMachineSentinelGuarded(MACHINE, OPERATOR)).toBe(true);

    expect(await setMachineGuardedState(MACHINE, false)).toBe(true);
    expect(await isMachineSentinelGuarded(MACHINE, OPERATOR)).toBe(false);
  });

  it("reports an opt-in that could not be saved", async () => {
    databaseDown = true;
    expect(await setMachineGuardedState(MACHINE, true)).toBe(false);
  });

  it("authorizes no payment before the saved holds are read", async () => {
    requireSentinelState();
    setMockPreCheckOverride({ registered: true });
    await expect(
      verifyMachinePreChecks({ machineId: MACHINE, amountUsdg: 1n }),
    ).rejects.toMatchObject({ code: "SETTLEMENT_UNAVAILABLE", httpStatus: 503 });
    await loadSentinelState();
    expect(isSentinelStateAvailable()).toBe(true);
    await expect(
      verifyMachinePreChecks({ machineId: MACHINE, amountUsdg: 1n }),
    ).resolves.toBeDefined();
    setMockPreCheckOverride(null);
  });
});
