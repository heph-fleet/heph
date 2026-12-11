import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  encodeAbiParameters,
  encodeEventTopics,
  erc20Abi,
  type Address,
  type Hex,
  type Log,
} from "viem";
import { findContractAddress, machineRegistryAbi } from "@heph/shared/contracts";
import { defaultChain } from "@heph/shared/chains";
import app from "../src/app";
import { pool } from "../src/db/connection";
import { createSignedSessionToken } from "../src/routes/auth";
import {
  exportFleetCsv,
  getDynamicMachineFreeze,
  getFleetMachineActivity,
  setDynamicMachineFreeze,
} from "../src/services/fleet";
import { evaluatePartnerEvidence, type EvidenceReceipt } from "../src/services/partner-evidence";
import { assertUsdgPayout, setPayoutReceiptReader } from "../src/services/payout-verification";

const MACHINE = `0x${"a".repeat(64)}` as Hex;
const OTHER_MACHINE = `0x${"b".repeat(64)}` as Hex;
const ACCOUNT = `0x${"1".repeat(40)}` as Address;
const OPERATOR = `0x${"2".repeat(40)}` as Address;
const MERCHANT = `0x${"3".repeat(40)}` as Address;
const REGISTRY = `0x${"4".repeat(40)}` as Address;
const USDG = findContractAddress(
  Number(process.env.CHAIN_ID ?? defaultChain.id),
  "USDG",
) as Address;

function transfer(from: Address, to: Address, value: bigint, token = USDG): Log {
  return {
    address: token,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }),
    data: encodeAbiParameters([{ type: "uint256" }], [value]),
  } as unknown as Log;
}

function registryLog(eventName: "MachineFrozen" | "MachineUnfrozen", machineId: Hex): Log {
  return {
    address: REGISTRY,
    topics: encodeEventTopics({
      abi: machineRegistryAbi,
      eventName,
      args: { machineId, by: OPERATOR },
    }),
    data: "0x",
  } as unknown as Log;
}

const receipt = (block: number, logs: Log[]): EvidenceReceipt => ({
  status: "success",
  blockNumber: BigInt(block),
  transactionIndex: 0,
  logs,
});

const genuine = () => ({
  paymentPre: receipt(1, [transfer(ACCOUNT, MERCHANT, 10n)]),
  freeze: receipt(2, [registryLog("MachineFrozen", MACHINE)]),
  unfreeze: receipt(3, [registryLog("MachineUnfrozen", MACHINE)]),
  paymentPost: receipt(4, [transfer(ACCOUNT, MERCHANT, 10n)]),
});

const evaluate = (receipts: ReturnType<typeof genuine>) =>
  evaluatePartnerEvidence({
    machineId: MACHINE,
    machine: { account: ACCOUNT, operator: OPERATOR },
    registry: REGISTRY,
    usdg: USDG,
    receipts,
  });

const passed = (result: ReturnType<typeof evaluate>) =>
  Object.values(result).every((check) => check.passed);

describe("Partner evidence", () => {
  it("accepts payment, freeze, unfreeze, payment of the submitted machine", () => {
    expect(passed(evaluate(genuine()))).toBe(true);
  });

  it("rejects successful transactions that prove nothing", () => {
    const empty = {
      paymentPre: receipt(1, []),
      freeze: receipt(2, []),
      unfreeze: receipt(3, []),
      paymentPost: receipt(4, []),
    };
    const result = evaluate(empty);
    expect(result.freezeValid.passed).toBe(false);
    expect(result.unfreezeValid.passed).toBe(false);
    expect(result.paymentsValid.passed).toBe(false);
  });

  it("rejects another machine's freeze, a foreign payer and a foreign token", () => {
    expect(
      evaluate({
        ...genuine(),
        freeze: receipt(2, [registryLog("MachineFrozen", OTHER_MACHINE)]),
      }).freezeValid.passed,
    ).toBe(false);
    for (const log of [
      transfer(OPERATOR, MERCHANT, 10n),
      transfer(ACCOUNT, MERCHANT, 10n, MERCHANT),
    ]) {
      expect(evaluate({ ...genuine(), paymentPre: receipt(1, [log]) }).paymentsValid.passed).toBe(
        false,
      );
    }
  });

  it("rejects the wrong order", () => {
    const wrong = genuine();
    wrong.paymentPost = receipt(2, [transfer(ACCOUNT, MERCHANT, 10n)]);
    expect(evaluate(wrong).timestampsValid.passed).toBe(false);
  });
});

describe("Reward payouts", () => {
  const HASH = `0x${"c".repeat(64)}`;
  const originalQuery = pool.query.bind(pool);
  let recorded: { programme: string; id: number }[] = [];

  beforeAll(() => {
    (pool as unknown as { query: unknown }).query = async () => ({ rows: recorded });
  });
  afterAll(() => {
    (pool as unknown as { query: unknown }).query = originalQuery;
    setPayoutReceiptReader(null);
  });

  const check = () =>
    assertUsdgPayout({
      txHash: HASH,
      recipient: MERCHANT,
      rewardUsdg: "25.00",
      submission: { programme: "partner", id: 1 },
    });
  const chain = (logs: Log[] | null, status: "success" | "reverted" = "success") =>
    setPayoutReceiptReader(async () => (logs === null ? null : { status, logs }));

  it("accepts a transfer of the full reward to the payout wallet", async () => {
    recorded = [];
    chain([transfer(OPERATOR, MERCHANT, 25_000_000n)]);
    await expect(check()).resolves.toBeUndefined();
  });

  it("refuses a missing, failed, short or misdirected payout", async () => {
    recorded = [];
    chain(null);
    await expect(check()).rejects.toMatchObject({ code: "PAYOUT_NOT_FOUND" });
    chain([], "reverted");
    await expect(check()).rejects.toMatchObject({ code: "PAYOUT_FAILED" });
    chain([transfer(OPERATOR, MERCHANT, 24_999_999n)]);
    await expect(check()).rejects.toMatchObject({ code: "PAYOUT_MISMATCH" });
    chain([transfer(OPERATOR, ACCOUNT, 25_000_000n)]);
    await expect(check()).rejects.toMatchObject({ code: "PAYOUT_MISMATCH" });
  });

  it("refuses a transfer already recorded for another reward", async () => {
    recorded = [{ programme: "campaign", id: 1 }];
    chain([transfer(OPERATOR, MERCHANT, 25_000_000n)]);
    await expect(check()).rejects.toMatchObject({ code: "PAYOUT_ALREADY_USED" });
  });

  it("does not guess when the chain cannot be asked", async () => {
    setPayoutReceiptReader(async () => {
      throw new Error("rpc down");
    });
    await expect(check()).rejects.toMatchObject({ status: 503 });
  });
});

describe("Dashboard outside local environments", () => {
  const REFERENCE_OPERATOR = "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad";
  const REF_001 = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e";
  const originalMode = process.env.NODE_ENV;
  const originalQuery = pool.query.bind(pool);

  beforeAll(() => {
    setDynamicMachineFreeze(REF_001, true);
    process.env.NODE_ENV = "production";
    // An indexer that knows no machine: nothing may be invented to fill the gap.
    (pool as unknown as { query: unknown }).query = async () => ({ rows: [], rowCount: 0 });
  });
  afterAll(() => {
    process.env.NODE_ENV = originalMode;
    (pool as unknown as { query: unknown }).query = originalQuery;
    setDynamicMachineFreeze(REF_001, false);
  });

  const call = (path: string, init: RequestInit = {}) =>
    app.request(path, {
      ...init,
      headers: {
        Authorization: `Bearer ${createSignedSessionToken(REFERENCE_OPERATOR, 600)}`,
        "Content-Type": "application/json",
      },
    });

  it("has no simulate endpoints and ignores simulated state", async () => {
    for (const path of ["/v1/fleet/simulate/freeze", "/v1/fleet/simulate/policy"]) {
      const res = await call(path, {
        method: "POST",
        body: JSON.stringify({ machineId: REF_001, frozen: true }),
      });
      expect(res.status).toBe(404);
    }
    expect(getDynamicMachineFreeze(REF_001)).toBeUndefined();
  });

  it("shows no sample machines or figures", async () => {
    expect((await (await call("/v1/fleet/machines")).json()).data).toEqual([]);
    const summary = (await (await call("/v1/fleet/summary")).json()).data;
    expect(summary.totalMachines.total).toBe(0);
    expect(summary.spentToday.raw).toBe("0");
    expect((await call(`/v1/fleet/machines/${REF_001}`)).status).toBe(404);
  });
});

describe("Fleet activity", () => {
  const originalQuery = pool.query.bind(pool);
  const machineAccount = ACCOUNT.toLowerCase();
  const paid = `0x${"d".repeat(64)}`;
  const settledTx = `0x${"e".repeat(64)}`;
  const row = (id: string, account: string, counterparty: string, tx: string) => ({
    id,
    account,
    counterparty,
    amount: "10000",
    tx_hash: tx,
    block_timestamp: "1795000000",
  });

  beforeAll(() => {
    (pool as unknown as { query: unknown }).query = async (text: string) => {
      if (text.includes("facilitator_settlements") && text.includes("order by created_at")) {
        return {
          rows: [
            {
              id: "settlement",
              recipient: MERCHANT,
              amount: "10000",
              status: "settled",
              tx_hash: settledTx,
              created_at: "2026-11-29T00:00:00Z",
            },
          ],
        };
      }
      if (text.includes("kind = 'usdg_transfer'") && text.includes("order by block_timestamp")) {
        return {
          rows: [
            row("sent", machineAccount, MERCHANT, paid),
            row("received", MERCHANT, machineAccount, `0x${"f".repeat(64)}`),
            row("settled-twice", machineAccount, MERCHANT, settledTx),
          ],
        };
      }
      if (text.includes(".machines m")) {
        return {
          rows: [
            {
              machineId: MACHINE,
              account: machineAccount,
              operator: OPERATOR,
              signer: MERCHANT,
              tier: 0,
              frozen: false,
              maxUsdgOutPerSwap: "5000000",
              dailyUsdgOutCap: "40000000",
              registeredAt: "1795000000",
              spentTodayUsdg: "20000",
            },
          ],
        };
      }
      return { rows: [] };
    };
  });
  afterAll(() => {
    (pool as unknown as { query: unknown }).query = originalQuery;
  });

  it("lists the account's USDG transfers once, with their direction", async () => {
    const { data } = await getFleetMachineActivity(OPERATOR, MACHINE, "all", 50);
    expect(data.map((a) => [a.id, a.type]).sort()).toEqual([
      ["received:in", "payment_in"],
      ["sent", "payment_out"],
      ["settlement", "payment_out"],
    ]);
    expect(data.find((a) => a.id === "sent")?.txHash).toBe(paid);
  });

  it("includes them in the CSV export", async () => {
    const csv = await exportFleetCsv(OPERATOR);
    expect(csv).toContain(paid);
    expect(csv).toContain("USDG received from another machine account");
  });
});

describe("Machine ownership outside local environments", () => {
  // Anvil account #0: its private key is public.
  const PUBLIC_TEST_WALLET = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
  const REFERENCE_OPERATOR = "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad";
  const originalMode = process.env.NODE_ENV;
  const originalQuery = pool.query.bind(pool);

  beforeAll(() => {
    process.env.NODE_ENV = "production";
    (pool as unknown as { query: unknown }).query = async (text: string) =>
      text.includes(".machines m")
        ? {
            rows: [
              {
                machineId: MACHINE,
                account: ACCOUNT,
                operator: REFERENCE_OPERATOR.toLowerCase(),
                signer: MERCHANT,
                tier: 0,
                frozen: false,
                maxUsdgOutPerSwap: "1",
                dailyUsdgOutCap: "1",
                registeredAt: "1",
                spentTodayUsdg: "0",
              },
            ],
          }
        : { rows: [], rowCount: 0 };
  });
  afterAll(() => {
    process.env.NODE_ENV = originalMode;
    (pool as unknown as { query: unknown }).query = originalQuery;
  });

  const routes = [
    ["GET", "/v1/fleet/machines/" + MACHINE],
    ["GET", "/v1/fleet/machines/" + MACHINE + "/activity"],
    ["GET", "/v1/fleet/sentinel/status/" + MACHINE],
    ["GET", "/v1/fleet/sentinel/rules/" + MACHINE],
    ["GET", "/v1/fleet/sentinel/logs/" + MACHINE],
    ["PUT", "/v1/fleet/sentinel/rules/" + MACHINE],
    ["POST", "/v1/fleet/sentinel/toggle/" + MACHINE],
    ["POST", "/v1/fleet/sentinel/unfreeze/" + MACHINE],
    ["POST", "/v1/fleet/sentinel/reset/" + MACHINE],
  ] as const;

  const call = (wallet: string, method: string, path: string) =>
    app.request(path, {
      method,
      headers: {
        Authorization: "Bearer " + createSignedSessionToken(wallet, 600),
        "Content-Type": "application/json",
      },
      body: method === "GET" ? undefined : JSON.stringify({ enabled: false, rules: [] }),
    });

  it("refuses a publicly known test wallet on a reference machine", async () => {
    for (const [method, path] of routes) {
      expect([path, (await call(PUBLIC_TEST_WALLET, method, path)).status]).toEqual([path, 403]);
    }
  });

  it("still lets the machine operator in", async () => {
    const res = await call(REFERENCE_OPERATOR, "GET", "/v1/fleet/machines/" + MACHINE);
    expect(res.status).toBe(200);
  });
});
