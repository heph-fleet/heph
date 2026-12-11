import { isHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

/** Limits of the public simulator (dev brief §4 and the owner decisions in docs/plans/19). */
export const SIM_LIMITS = {
  paymentUsdg: 10_000n, // 0.01 USDG
  perTxCapUsdg: 20_000n, // 0.02 USDG
  dailyCapUsdg: 3_000_000n, // 3 USDG
  maxBalanceUsdg: 10_000_000n, // 10 USDG
  actionsPerWindow: 5,
  actionWindowMs: 10 * 60_000,
  freezeCooldownMs: 2 * 60_000,
  hijackCooldownMs: 5 * 60_000,
  hijackAttempts: 12,
  /** Sentinel review cooldown for the simulator, so the next hijack can still be stopped. */
  sentinelCooldownMs: 30_000,
  sessionTtlMs: 30 * 60_000,
} as const;

export interface SimConfig {
  machineId: Hex;
  keys: {
    session: Hex;
    operator: Hex;
    relayer: Hex;
    charger: Hex;
    sentinel: Hex;
  };
  dailyGasBudgetWei: bigint;
  unfreezeDelayMs: number;
  /** The daily USDG cap in base units. Test runs may lower it, never raise it. */
  dailyCapUsdg: bigint;
}

const KEY_ENV = {
  session: "SIM_SESSION_KEY",
  operator: "SIM_OPERATOR_KEY",
  relayer: "SIM_RELAYER_KEY",
  charger: "SIM_CHARGER_KEY",
  sentinel: "SIM_SENTINEL_KEY",
} as const;

/** Keys the simulator must never share (ADR-007). */
const OTHER_KEY_ENV = [
  "OPERATOR_PRIVATE_KEY",
  "SENTINEL_PRIVATE_KEY",
  "ANAMNESIS_ANCHORER_KEY",
  "FACILITATOR_PRIVATE_KEY",
] as const;

export class SimConfigError extends Error {}

export function isSimEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.SIM_ENABLED === "true";
}

const isPrivateKey = (value: string | undefined): value is Hex =>
  Boolean(value) && isHex(value) && value!.length === 66;

/** Reads the configuration. Error messages name variables, never their values. */
export function loadSimConfig(env: Record<string, string | undefined> = process.env): SimConfig {
  const machineId = env.SIM_MACHINE_ID?.toLowerCase();
  if (!machineId || !/^0x[0-9a-f]{64}$/.test(machineId)) {
    throw new SimConfigError("SIM_MACHINE_ID must be a bytes32 machine id");
  }

  const keys = {} as SimConfig["keys"];
  const owners = new Map<string, string>();
  for (const [role, name] of Object.entries(KEY_ENV) as [keyof SimConfig["keys"], string][]) {
    const value = env[name]?.trim();
    if (!isPrivateKey(value)) throw new SimConfigError(`${name} must be a 32-byte private key`);
    const address = privateKeyToAccount(value).address;
    const sharedWith = owners.get(address);
    if (sharedWith) throw new SimConfigError(`${name} must differ from ${sharedWith}`);
    owners.set(address, name);
    keys[role] = value;
  }
  for (const name of OTHER_KEY_ENV) {
    const value = env[name]?.trim();
    if (!isPrivateKey(value)) continue;
    const sharedWith = owners.get(privateKeyToAccount(value).address);
    if (sharedWith) throw new SimConfigError(`${sharedWith} must differ from ${name}`);
  }

  const budget = env.SIM_DAILY_GAS_BUDGET_WEI ?? "500000000000000"; // 0.0005 ETH
  if (!/^\d+$/.test(budget)) throw new SimConfigError("SIM_DAILY_GAS_BUDGET_WEI must be a number");
  const delay = Number(env.SIM_UNFREEZE_DELAY_MS ?? 120_000);
  if (!Number.isFinite(delay) || delay < 1_000) {
    throw new SimConfigError("SIM_UNFREEZE_DELAY_MS must be at least 1000");
  }

  const cap = env.SIM_DAILY_CAP_UNITS?.trim() || String(SIM_LIMITS.dailyCapUsdg);
  if (
    !/^\d+$/.test(cap) ||
    BigInt(cap) < SIM_LIMITS.paymentUsdg ||
    BigInt(cap) > SIM_LIMITS.dailyCapUsdg
  ) {
    throw new SimConfigError(
      `SIM_DAILY_CAP_UNITS must be between ${SIM_LIMITS.paymentUsdg} and ${SIM_LIMITS.dailyCapUsdg}`,
    );
  }

  return {
    machineId: machineId as Hex,
    keys,
    dailyCapUsdg: BigInt(cap),
    dailyGasBudgetWei: BigInt(budget),
    unfreezeDelayMs: delay,
  };
}
