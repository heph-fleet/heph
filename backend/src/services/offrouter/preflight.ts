/**
 * Read-only checks to run before each mainnet step of the OffRouter trial, so that nothing is
 * spent while something is not ready. It signs and sends nothing.
 */
import { stringToHex, type Address, type PublicClient } from "viem";
import { OFFROUTER_CONFIG, OFFROUTER_TRIAL as TRIAL } from "@heph/shared/config/offrouter";
import {
  findContractAddress,
  hephAccountV2Abi,
  hephAccountV3Abi,
  hephPaymasterAbi,
  machineRegistryAbi,
  sentinelGuardianModuleAbi,
} from "@heph/shared/contracts";

/** The vendor id `SetBazaarVendor.s.sol` registers this trial under: ASCII, not a hash. */
const VENDOR_ID = stringToHex("offrouter", { size: 32 });
import { createOffRouterClient } from "./client";
import { DEFAULT_MODEL } from "./inference";
import { createReceiptVerifier, type VerifierDeps } from "./receipt";

export type Level = "ok" | "warn" | "fail";
export interface Check {
  name: string;
  level: Level;
  detail: string;
}

/** All gas limits of one machine payment, as `PayFromMachine` sets them. */
export const PAYMENT_GAS = 560_000n;
/** Gas of the owner's scripts, measured on a fork: deploy, then setup, then returning funds. */
const DEPLOY_GAS = 3_400_000n;
const SETUP_GAS = 3_400_000n;
const LATER_GAS = 1_000_000n;
/** The trial pays twice (scenarios O5 and O13); a third payment is spare. */
const NEEDED_PAYMENTS = 2n;
const COMFORTABLE_PAYMENTS = 3n;
const MIN_CREDIT = 150_000n;
const ZERO_ID = `0x${"0".repeat(64)}`;

export interface ChainFacts {
  chainId: number;
  baseFeeWei: bigint;
  now: bigint;
  operator: { usdg: bigint; eth: bigint };
  relayerEth: bigint;
  registrationFee: bigint;
  paymasterDepositWei: bigint;
  factory: Address | null;
  account: null | {
    address: Address;
    owner: Address;
    sessionKey: Address;
    validUntil: bigint;
    treasuryAllowed: boolean;
    perPayment: bigint;
    dailyLimit: bigint;
    paidToday: bigint;
    usdg: bigint;
    credit: bigint;
    gasBudgetWei: bigint;
    registeredTo: Address | null;
    frozen: boolean;
    guarded: boolean;
  };
}

const usdg = (units: bigint) => `${Number(units) / 1e6} USDG`;
const eth = (wei: bigint) => `${Number(wei) / 1e18} ETH`;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The fee `PayFromMachine` signs: twice the base fee plus a tenth of it. */
export const paymentFee = (baseFeeWei: bigint) => baseFeeWei * 2n + baseFeeWei / 10n;

export function evaluateChain(facts: ChainFacts): Check[] {
  const checks: Check[] = [];
  const add = (name: string, level: Level, detail: string) => checks.push({ name, level, detail });
  const must = (name: string, ok: boolean, detail: string) => add(name, ok ? "ok" : "fail", detail);

  must("chain", facts.chainId === OFFROUTER_CONFIG.chainId, `chain id ${facts.chainId}`);
  const fee = paymentFee(facts.baseFeeWei);
  const paymentCost = PAYMENT_GAS * fee;
  const { account, factory } = facts;

  // The owner's ETH for the steps still ahead, and the relayer's for the payments.
  const ownerGas = (factory ? 0n : DEPLOY_GAS) + (account ? 0n : SETUP_GAS) + LATER_GAS;
  const ownerNeeds = ownerGas * fee;
  must(
    "owner ETH",
    facts.operator.eth >= ownerNeeds,
    `${eth(facts.operator.eth)}, needs about ${eth(ownerNeeds)}`,
  );
  const relayerNeeds = COMFORTABLE_PAYMENTS * paymentCost;
  must(
    "relayer ETH",
    facts.relayerEth >= relayerNeeds,
    `${eth(facts.relayerEth)}, needs about ${eth(relayerNeeds)}`,
  );
  must(
    "paymaster deposit",
    facts.paymasterDepositWei >= 10n * paymentCost,
    `${eth(facts.paymasterDepositWei)} at the EntryPoint`,
  );

  const budget = account ? account.gasBudgetWei : TRIAL.gasBudgetWei;
  const fits = fee > 0n ? budget / paymentCost : 0n;
  add(
    "gas budget",
    fits >= COMFORTABLE_PAYMENTS ? "ok" : fits >= NEEDED_PAYMENTS ? "warn" : "fail",
    `room for ${fits} payments at today's gas price (${Number(facts.baseFeeWei) / 1e9} gwei)`,
  );

  if (!account) {
    must(
      "registration fee",
      facts.registrationFee <= TRIAL.maxRegistrationFee,
      usdg(facts.registrationFee),
    );
    const needed = facts.registrationFee + TRIAL.accountFloat + TRIAL.creditTarget;
    must(
      "owner USDG",
      facts.operator.usdg >= needed,
      `${usdg(facts.operator.usdg)}, setup needs ${usdg(needed)}`,
    );
    return checks;
  }

  must("account owner", same(account.owner, TRIAL.operator), account.owner);
  must(
    "registration",
    !!account.registeredTo && same(account.registeredTo, TRIAL.operator),
    account.registeredTo ?? "not registered",
  );
  must("session key", same(account.sessionKey, TRIAL.robot), account.sessionKey);
  const hours = (account.validUntil - facts.now) / 3600n;
  add(
    "session key time",
    hours >= 48n ? "ok" : hours >= 2n ? "warn" : "fail",
    `${hours > 0n ? hours : 0n} hours left`,
  );
  must("treasury allowed", account.treasuryAllowed, OFFROUTER_CONFIG.treasury);
  must(
    "limits",
    account.perPayment === TRIAL.perPayment && account.dailyLimit === TRIAL.dailyLimit,
    `${usdg(account.perPayment)} per payment, ${usdg(account.dailyLimit)} per day`,
  );
  const room = account.dailyLimit - account.paidToday;
  must("daily room", room >= TRIAL.perPayment, `${usdg(room > 0n ? room : 0n)} left today (UTC)`);
  must("account USDG", account.usdg >= TRIAL.perPayment, usdg(account.usdg));
  must("gas credit", account.credit >= MIN_CREDIT, usdg(account.credit));
  must("not frozen", !account.frozen, account.frozen ? "the machine is frozen" : "running");
  must("sentinel", account.guarded, account.guarded ? "guarded" : "not guarded");
  return checks;
}

export async function readChainFacts(
  client: PublicClient,
  options: {
    factory?: Address | null;
    account?: Address | null;
    /** `HephAccountV2` (flat, single vendor) or `HephAccountV3` (per-vendor caps). */
    version?: "v2" | "v3";
  } = {},
): Promise<ChainFacts> {
  const version = options.version ?? "v2";
  const chainId = OFFROUTER_CONFIG.chainId;
  const at = (name: string) => findContractAddress(chainId, name) as Address;
  const token = at("USDG");
  const registry = at("MachineRegistry");
  const paymaster = at("HephPaymaster");
  const read = (address: Address, abi: any, functionName: string, args: unknown[] = []) =>
    client.readContract({ address, abi, functionName, args } as any) as Promise<any>;
  const balanceAbi = [
    {
      type: "function",
      name: "balanceOf",
      stateMutability: "view",
      inputs: [{ type: "address" }],
      outputs: [{ type: "uint256" }],
    },
  ] as const;
  const tokenOf = (who: Address) => read(token, balanceAbi, "balanceOf", [who]);

  const block = await client.getBlock();
  const facts: ChainFacts = {
    chainId: await client.getChainId(),
    baseFeeWei: block.baseFeePerGas ?? (await client.getGasPrice()),
    now: block.timestamp,
    operator: {
      usdg: await tokenOf(TRIAL.operator),
      eth: await client.getBalance({ address: TRIAL.operator }),
    },
    relayerEth: await client.getBalance({ address: TRIAL.relayer }),
    registrationFee: await read(registry, machineRegistryAbi, "registrationFee"),
    paymasterDepositWei: await read(at("EntryPoint"), balanceAbi, "balanceOf", [paymaster]),
    factory:
      options.factory ??
      findContractAddress(
        chainId,
        version === "v3" ? "HephAccountFactoryV3" : "HephAccountFactoryV2",
      ) ??
      null,
    account: null,
  };
  const address = options.account;
  if (!address) return facts;

  const machineId = await read(registry, machineRegistryAbi, "machineIdOf", [address]);
  const registered = machineId !== ZERO_ID;
  const registeredTo = registered
    ? (await read(registry, machineRegistryAbi, "getMachine", [machineId])).operator
    : null;
  const frozen = registered
    ? await read(registry, machineRegistryAbi, "isFrozen", [machineId])
    : false;
  const guarded = registered
    ? await read(at("SentinelGuardianModule"), sentinelGuardianModuleAbi, "isSentinelGuarded", [
        machineId,
      ])
    : false;

  if (version === "v3") {
    const own = (functionName: string, args: unknown[] = []) =>
      read(address, hephAccountV3Abi, functionName, args);
    const [vendorPerPayment, vendorDaily] = await own("vendorLimits", [VENDOR_ID]);
    facts.account = {
      address,
      owner: await own("owner"),
      sessionKey: await own("sessionKey"),
      validUntil: BigInt(await own("sessionKeyValidUntil")),
      // No single allow-list bit in V3: the treasury must be registered under this vendor.
      treasuryAllowed: (await own("vendorOf", [OFFROUTER_CONFIG.treasury])) === VENDOR_ID,
      perPayment: vendorPerPayment,
      dailyLimit: vendorDaily,
      // The vendor's own spend today, not the account-wide total: each vendor has its own cap.
      paidToday: await own("vendorPaidOnDay", [VENDOR_ID, block.timestamp / 86_400n]),
      usdg: await tokenOf(address),
      credit: await read(paymaster, hephPaymasterAbi, "creditOf", [address]),
      gasBudgetWei: await own("sessionGasBudget"),
      registeredTo,
      frozen,
      guarded,
    };
    return facts;
  }

  const own = (functionName: string, args: unknown[] = []) =>
    read(address, hephAccountV2Abi, functionName, args);
  facts.account = {
    address,
    owner: await own("owner"),
    sessionKey: await own("sessionKey"),
    validUntil: BigInt(await own("sessionKeyValidUntil")),
    treasuryAllowed: await own("isRecipient", [OFFROUTER_CONFIG.treasury]),
    perPayment: await own("perPaymentLimit"),
    dailyLimit: await own("dailyLimit"),
    paidToday: await own("paidOnDay", [block.timestamp / 86_400n]),
    usdg: await tokenOf(address),
    credit: await read(paymaster, hephPaymasterAbi, "creditOf", [address]),
    gasBudgetWei: await own("sessionGasBudget"),
    registeredTo,
    frozen,
    guarded,
  };
  return facts;
}

/** OffRouter's side: payment address, model, and the enclave. Reads only; nothing is charged. */
export async function checkVendor(deps: VerifierDeps = {}): Promise<Check[]> {
  const send = deps.fetch ?? fetch;
  const base = deps.baseUrl ?? OFFROUTER_CONFIG.baseUrl;
  const checks: Check[] = [];
  const run = async (name: string, work: () => Promise<[Level, string]>) => {
    try {
      const [level, detail] = await work();
      checks.push({ name, level, detail });
    } catch (error) {
      checks.push({
        name,
        level: "fail",
        detail: error instanceof Error ? error.message : "failed",
      });
    }
  };
  await run("treasury", async () => ["ok", await createOffRouterClient(deps).treasury()]);
  await run("model", async () => {
    const response = await send(`${base}/v1/models`, { signal: AbortSignal.timeout(20_000) });
    const entry = ((await response.json()) as any)?.data?.find((m: any) => m.id === DEFAULT_MODEL);
    const usable = !!entry?.e2ee?.model && !!entry.input_modalities?.includes("image");
    return [usable ? "ok" : "fail", `${DEFAULT_MODEL}${usable ? "" : " cannot take pictures"}`];
  });
  await run("enclave", async () => {
    const enclave = await createReceiptVerifier(deps).establish();
    return [
      enclave.knownRelease ? "ok" : "warn",
      `verified; release ${enclave.composeHash}${enclave.knownRelease ? "" : " not seen before"}`,
    ];
  });
  return checks;
}

/** The HEPH backend is up and the OffRouter routes are switched on. Sends no credential. */
export async function checkBackend(
  url: string,
  send: (url: string, init?: RequestInit) => Promise<Response> = fetch,
): Promise<Check[]> {
  const base = url.replace(/\/$/, "");
  const status = async (path: string, init?: RequestInit) =>
    (await send(base + path, { ...init, signal: AbortSignal.timeout(20_000) }).catch(() => null))
      ?.status ?? 0;
  const health = await status("/health");
  // Without a credential an enabled route answers 401, an absent one 404.
  const route = await status("/v1/offrouter/status", { method: "POST", body: "{}" });
  return [
    { name: "backend", level: health === 200 ? "ok" : "fail", detail: `health HTTP ${health}` },
    {
      name: "backend OffRouter routes",
      level: route === 401 ? "ok" : "fail",
      detail:
        route === 401
          ? "switched on"
          : route === 404
            ? "not there: deploy the code and set OFFROUTER_ENABLED=true"
            : `HTTP ${route}`,
    },
  ];
}
