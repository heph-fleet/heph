/** The pre-flight decisions, and its limits against the setup script. No network. */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OFFROUTER_TRIAL as TRIAL } from "@heph/shared/config/offrouter";
import {
  checkBackend,
  evaluateChain,
  PAYMENT_GAS,
  paymentFee,
  type ChainFacts,
} from "../src/services/offrouter/preflight";

const BASE_FEE = 20_000_000n;
const ready = (): ChainFacts => ({
  chainId: 4663,
  baseFeeWei: BASE_FEE,
  now: 1_000_000n,
  operator: { usdg: 2_750_000n, eth: 500_000_000_000_000n },
  relayerEth: 200_000_000_000_000n,
  registrationFee: 2_000_000n,
  paymasterDepositWei: 800_000_000_000_000n,
  factory: null,
  account: null,
});
const machine = (): NonNullable<ChainFacts["account"]> => ({
  address: "0x1111111111111111111111111111111111111111",
  owner: TRIAL.operator,
  sessionKey: TRIAL.robot,
  validUntil: 1_000_000n + 13n * 86_400n,
  treasuryAllowed: true,
  perPayment: 50_000n,
  dailyLimit: 150_000n,
  paidToday: 0n,
  usdg: 200_000n,
  credit: 500_000n,
  gasBudgetWei: TRIAL.gasBudgetWei,
  registeredTo: TRIAL.operator,
  frozen: false,
  guarded: true,
});
const levels = (facts: ChainFacts, level: string) =>
  evaluateChain(facts)
    .filter((check) => check.level === level)
    .map((check) => check.name);

describe("pre-flight", () => {
  it("is ready with the planned funding, before and after setup", () => {
    expect(levels(ready(), "fail")).toEqual([]);
    expect(levels(ready(), "warn")).toEqual([]);
    expect(levels({ ...ready(), account: machine() }, "fail")).toEqual([]);
  });

  it("names every shortfall before setup", () => {
    const empty = { ...ready(), operator: { usdg: 0n, eth: 0n }, relayerEth: 0n };
    expect(levels(empty, "fail")).toEqual(["owner ETH", "relayer ETH", "owner USDG"]);
    expect(levels({ ...ready(), chainId: 1 }, "fail")).toEqual(["chain"]);
    expect(levels({ ...ready(), registrationFee: 3_000_000n }, "fail")).toContain(
      "registration fee",
    );
    expect(levels({ ...ready(), paymasterDepositWei: 0n }, "fail")).toEqual(["paymaster deposit"]);
  });

  it("warns, then fails, when expensive gas shrinks the budget", () => {
    const at = (payments: bigint) => {
      const facts = { ...ready(), account: machine() };
      facts.account.gasBudgetWei = payments * PAYMENT_GAS * paymentFee(BASE_FEE);
      return evaluateChain(facts).find((check) => check.name === "gas budget")!.level;
    };
    expect([at(3n), at(2n), at(1n)]).toEqual(["ok", "warn", "fail"]);
  });

  it("names everything wrong with a machine", () => {
    const facts = {
      ...ready(),
      account: {
        ...machine(),
        sessionKey: TRIAL.relayer,
        validUntil: 1_000_000n,
        treasuryAllowed: false,
        perPayment: 60_000n,
        paidToday: 150_000n,
        usdg: 0n,
        credit: 0n,
        registeredTo: null,
        frozen: true,
        guarded: false,
      },
    };
    expect(levels(facts, "fail")).toEqual([
      "registration",
      "session key",
      "session key time",
      "treasury allowed",
      "limits",
      "daily room",
      "account USDG",
      "gas credit",
      "not frozen",
      "sentinel",
    ]);
  });

  it("tells a disabled backend from an enabled one without a credential", async () => {
    const sent: Array<RequestInit | undefined> = [];
    const backend = (route: number) => async (url: string, init?: RequestInit) => {
      sent.push(init);
      return new Response("{}", { status: url.endsWith("/health") ? 200 : route });
    };
    expect((await checkBackend("http://x/", backend(401))).map((c) => c.level)).toEqual([
      "ok",
      "ok",
    ]);
    expect((await checkBackend("http://x", backend(404)))[1].detail).toContain("OFFROUTER_ENABLED");
    expect(sent.every((init) => !init?.headers)).toBe(true);
  });

  it("uses the same limits as the setup script", () => {
    const script = readFileSync(
      join(import.meta.dir, "../../contracts/script/SetupOffRouterMachine.s.sol"),
      "utf8",
    );
    const value = (name: string) =>
      BigInt(script.match(new RegExp(`${name} = ([0-9_]+);`))![1].replaceAll("_", ""));
    expect(value("PER_PAYMENT")).toBe(TRIAL.perPayment);
    expect(value("DAILY")).toBe(TRIAL.dailyLimit);
    expect(value("ACCOUNT_FLOAT")).toBe(TRIAL.accountFloat);
    expect(value("CREDIT_TARGET")).toBe(TRIAL.creditTarget);
    expect(value("MAX_REGISTRATION_FEE")).toBe(TRIAL.maxRegistrationFee);
    expect(script).toContain("GAS_BUDGET = 0.0001 ether;");
    expect(TRIAL.gasBudgetWei).toBe(10n ** 14n);
  });
});
