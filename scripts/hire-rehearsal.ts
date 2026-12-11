/**
 * Rehearses Hire (HEPH v2.1a) on a local copy of Robinhood Chain mainnet. It starts its own `anvil`
 * fork, deploys the Hire contracts with the real deploy script (the Safe is impersonated), makes two
 * fresh machines, and runs the flow through `scripts/hire.ts`, the same commands that run on mainnet.
 * It sends nothing to the network.
 *
 *   bun scripts/hire-rehearsal.ts
 *
 * Run `forge build` in contracts/ first. Time is moved forward on the local copy only.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeErrorResult,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  http,
  keccak256,
  parseEther,
  stringToHex,
  type Address,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { robinhood } from "viem/chains";
import {
  findContractAddress,
  hephAccountV3Abi,
  hireEscrowAbi,
  hireRegistryAbi,
  machineRegistryAbi,
  mockUSDGAbi,
} from "@heph/shared/contracts";
import { typedFromFile } from "./lib/hire-flow";

const FORK_FROM = process.env.FORK_RPC || "https://rpc.mainnet.chain.robinhood.com";
const PORT = 8547;
const RPC = `http://127.0.0.1:${PORT}`;
const root = join(import.meta.dir, "..");
const USDG = getAddress("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168");
const registry = getAddress(findContractAddress(robinhood.id, "MachineRegistry")!);
const paymaster = getAddress(findContractAddress(robinhood.id, "HephPaymaster")!);
const factory = getAddress(findContractAddress(robinhood.id, "HephAccountFactoryV3")!);
// The HEPH Safe (docs/plans/contracts/07-deployments.md). The fork signs for it; the real one is never touched.
const SAFE = getAddress("0x883A333986124fBF2A66D9a2780a8B185a370D00");

const work = mkdtempSync(join(tmpdir(), "hire-rehearsal-"));
const transport = http(RPC);
const chain = createPublicClient({ chain: robinhood, transport });
const test = createTestClient({ chain: robinhood, mode: "anvil", transport });
const wallet = createWalletClient({ chain: robinhood, transport });

const fresh = () => privateKeyToAccount(generatePrivateKey());
const deployer = fresh().address;
const buyerOperator = fresh().address;
const providerOperator = fresh().address;
const buyerRobot = fresh();
const providerRobot = fresh();
const witness = fresh();
const sender = fresh().address; // anyone: sends intents and deliveries and pays the gas
const stranger = fresh().address;

const PRICE = 100_000n; // 0.10 USDG
const hash = (text: string) => keccak256(stringToHex(text));
const BAD = hash("a result nobody agreed to");

let failures = 0;
function report(id: string, what: string, passed: boolean, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${id}  ${what}${detail ? `  [${detail}]` : ""}`);
}

function run(command: string, args: string[], cwd: string, env: Record<string, string> = {}) {
  const done = spawnSync(command, args, {
    cwd,
    env: { ...process.env, RPC_URL: RPC, FOUNDRY_BROADCAST: join(work, "broadcast"), ...env },
    encoding: "utf8",
  });
  return { ok: done.status === 0, out: `${done.stdout}${done.stderr}` };
}

function forgeScript(
  name: string,
  args: string[],
  sender: Address,
  env: Record<string, string> = {},
) {
  const done = run(
    "forge",
    [
      "script",
      `script/${name}.s.sol`,
      "--rpc-url",
      RPC,
      ...args,
      "--sender",
      sender,
      "--unlocked",
      "--broadcast",
      "--slow",
    ],
    join(root, "contracts"),
    env,
  );
  if (!done.ok) throw new Error(`${name}: ${done.out}`);
  return done.out;
}

/** `scripts/hire.ts` exactly as it runs on mainnet, pointed at the local fork. */
let hireEnv: Record<string, string> = {};
const hireCli = (...args: string[]) => run("bun", ["scripts/hire.ts", ...args], root, hireEnv);

async function sendAs(from: Address, to: Address, data: Hex) {
  const tx = await wallet.sendTransaction({ account: from, to, data });
  const receipt = await chain.waitForTransactionReceipt({ hash: tx });
  if (receipt.status !== "success") throw new Error(`Transaction to ${to} reverted.`);
  return receipt;
}

/** The name of the error a call would revert with, or null when it would go through. */
async function refusalOf(from: Address, to: Address, data: Hex): Promise<string | null> {
  try {
    await chain.call({ account: from, to, data });
    return null;
  } catch (error) {
    // viem nests the revert data a few levels down.
    let raw: Hex | undefined;
    for (let e = error as { data?: unknown; cause?: unknown } | undefined; e && !raw;) {
      if (typeof e.data === "string" && e.data.startsWith("0x")) raw = e.data as Hex;
      e = e.cause as typeof e;
    }
    if (raw) {
      for (const abi of [hireEscrowAbi, hireRegistryAbi, machineRegistryAbi]) {
        try {
          return decodeErrorResult({ abi, data: raw }).errorName;
        } catch {
          /* try the next ABI */
        }
      }
    }
    return (error as Error).message.split("\n")[0] ?? "reverted";
  }
}

const balanceOf = (who: Address) =>
  chain.readContract({ address: USDG, abi: erc20Abi, functionName: "balanceOf", args: [who] });

const advance = async (seconds: number) => {
  await test.increaseTime({ seconds });
  await test.mine({ blocks: 1 });
};

let escrow!: Address;
let hireRegistry!: Address;
let buyerAccount!: Address;
let providerAccount!: Address;
let buyerId!: Hex;
let providerId!: Hex;
let offerId!: Hex;
let forkBlock = 0n;

async function machineOf(account: Address): Promise<Hex> {
  return chain.readContract({
    address: registry,
    abi: machineRegistryAbi,
    functionName: "machineIdOf",
    args: [account],
  });
}

const call = (abi: readonly unknown[], address: Address, functionName: string, args: unknown[]) =>
  ({ abi, address, functionName, args }) as never;

async function write(
  from: Address,
  address: Address,
  abi: readonly unknown[],
  functionName: string,
  args: unknown[],
) {
  const { request } = await chain.simulateContract({
    account: from,
    ...call(abi, address, functionName, args),
  });
  await chain.waitForTransactionReceipt({ hash: await wallet.writeContract(request) });
}

const jobState = async (jobId: Hex) =>
  Number(
    (
      await chain.readContract({
        address: escrow,
        abi: hireEscrowAbi,
        functionName: "getJob",
        args: [jobId],
      })
    ).state,
  );
// none, funded, delivered, released, refunded, disputed, resolved
const JOB = { funded: 1, delivered: 2, released: 3, refunded: 4, disputed: 5, resolved: 6 };

async function latestJob(): Promise<Hex> {
  const events = await chain.getContractEvents({
    address: escrow,
    abi: hireEscrowAbi,
    eventName: "JobFunded",
    fromBlock: forkBlock,
  });
  return (events.at(-1)!.args as { jobId: Hex }).jobId;
}

/** Hire an offer through `hire.ts`: prepare, sign with the buyer's session key, send as anyone. */
async function hire(spec: string, expected: Hex, folderName: string) {
  const folder = join(work, folderName);
  const prepared = hireCli("prepare-hire", offerId, buyerId, hash(spec), expected, folder);
  if (!prepared.ok) return { ok: false as const, why: prepared.out.trim() };
  const typed = typedFromFile(JSON.parse(readFileSync(join(folder, "hire-typed.json"), "utf8")));
  const signature = await buyerRobot.signTypedData(typed as never);
  const sent = hireCli("send-hire", folder, signature, "-", sender);
  if (!sent.ok)
    return {
      ok: false as const,
      why:
        sent.out
          .trim()
          .split("\n")
          .find((l) => l.includes("refuses")) ?? sent.out.trim(),
    };
  return { ok: true as const, jobId: await latestJob() };
}

/** Deliver through `hire.ts`, signed by the provider's witness key. */
async function deliver(jobId: Hex, resultHash: Hex, folderName: string) {
  const folder = join(work, folderName);
  const prepared = hireCli("prepare-deliver", jobId, resultHash, folder);
  if (!prepared.ok) return { ok: false as const, why: prepared.out.trim() };
  const typed = typedFromFile(JSON.parse(readFileSync(join(folder, "deliver-typed.json"), "utf8")));
  const signature = await witness.signTypedData(typed as never);
  const sent = hireCli("send-deliver", folder, signature, "-", sender);
  if (!sent.ok)
    return {
      ok: false as const,
      why:
        sent.out
          .trim()
          .split("\n")
          .find((l) => l.includes("refuses")) ?? sent.out.trim(),
    };
  return { ok: true as const };
}

const refund = (jobId: Hex) => hireCli("call", "refund", jobId, "-", sender);

const anvil = spawn("anvil", ["--fork-url", FORK_FROM, "--port", String(PORT), "--silent"], {
  stdio: "ignore",
});

try {
  for (let i = 0; ; i++) {
    try {
      await chain.getBlockNumber();
      break;
    } catch (error) {
      if (i > 60) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  forkBlock = await chain.getBlockNumber();
  console.log(`Local fork at block ${forkBlock}\n`);

  for (const who of [
    deployer,
    buyerOperator,
    providerOperator,
    sender,
    stranger,
    SAFE,
    paymaster,
  ]) {
    await test.impersonateAccount({ address: who });
    await test.setBalance({ address: who, value: parseEther("1") });
  }
  // Test funds on the local copy only, from the Safe (the fork signs for it); 8 of its 12 USDG.
  for (const [to, units] of [
    [buyerOperator, 3_000_000n],
    [providerOperator, 3_000_000n],
  ] as const) {
    await write(SAFE, USDG, mockUSDGAbi, "transfer", [to, units]);
  }

  // The real deploy script, with the Safe as admin and arbiter.
  const deployed = forgeScript("DeployHire", [], deployer, {
    HIRE_ADMIN: SAFE,
    HIRE_ARBITER: SAFE,
  });
  hireRegistry = getAddress(deployed.match(/HireRegistry:\s+(0x[0-9a-fA-F]{40})/)![1]!);
  escrow = getAddress(deployed.match(/HireEscrow:\s+(0x[0-9a-fA-F]{40})/)![1]!);
  hireEnv = { HIRE_ESCROW: escrow, HIRE_REGISTRY: hireRegistry, HIRE_UNLOCKED: "true" };
  console.log(`HireRegistry ${hireRegistry}\nHireEscrow   ${escrow}\n`);

  const setup = (operator: Address, robot: Address) =>
    getAddress(
      forgeScript(
        "SetupBazaarMachine",
        ["--sig", "run(address,address,address)", factory, operator, robot],
        operator,
      ).match(/Account: (0x[0-9a-fA-F]{40})/)![1]!,
    );
  buyerAccount = setup(buyerOperator, buyerRobot.address);
  providerAccount = setup(providerOperator, providerRobot.address);
  buyerId = await machineOf(buyerAccount);
  providerId = await machineOf(providerAccount);
  await write(SAFE, USDG, mockUSDGAbi, "transfer", [buyerAccount, 2_000_000n]);
  console.log(`Buyer account    ${buyerAccount}\nProvider account ${providerAccount}\n`);

  // H1: allowlist (Safe), witness key and offer (provider operator).
  const allowStranger = await refusalOf(
    stranger,
    hireRegistry,
    encodeCall(hireRegistryAbi, "setAllowed", [providerId, true]),
  );
  await write(SAFE, hireRegistry, hireRegistryAbi, "setAllowed", [buyerId, true]);
  await write(SAFE, hireRegistry, hireRegistryAbi, "setAllowed", [providerId, true]);
  const noWitness = await refusalOf(
    providerOperator,
    hireRegistry,
    encodeCall(hireRegistryAbi, "createOffer", [providerId, hash("data.report"), PRICE, 3600, 1]),
  );
  await write(providerOperator, hireRegistry, hireRegistryAbi, "setWitnessKey", [
    providerId,
    witness.address,
  ]);
  const jobType = hash("data.report");
  await write(providerOperator, hireRegistry, hireRegistryAbi, "createOffer", [
    providerId,
    jobType,
    PRICE,
    3600,
    1,
  ]);
  const offers = await chain.getContractEvents({
    address: hireRegistry,
    abi: hireRegistryAbi,
    eventName: "OfferCreated",
    fromBlock: forkBlock,
  });
  offerId = (offers.at(-1)!.args as { offerId: Hex }).offerId;
  report(
    "H1",
    "only the Safe allows machines; an offer needs a witness key; offer is listed",
    allowStranger === "OwnableUnauthorizedAccount" &&
      noWitness === "NoWitnessKey" &&
      offerId !== undefined,
    `${allowStranger}, ${noWitness}`,
  );

  // Funding option C: allowance from the machine's account, daily cap in the escrow.
  const approve = encodeCall(erc20Abi, "approve", [escrow, 2_000_000n]);
  await write(buyerOperator, buyerAccount, hephAccountV3Abi, "execute", [USDG, 0n, approve]);
  await write(buyerOperator, escrow, hireEscrowAbi, "setBuyerDailyCap", [buyerId, 1_000_000n]);

  // H3: hire locks the price.
  const buyerBefore = await balanceOf(buyerAccount);
  const escrowBefore = await balanceOf(escrow);
  const first = await hire("job one", hash("result one"), "job1");
  const locked =
    first.ok &&
    (await jobState(first.jobId)) === JOB.funded &&
    buyerBefore - (await balanceOf(buyerAccount)) === PRICE &&
    (await balanceOf(escrow)) - escrowBefore === PRICE;
  report(
    "H3",
    "anyone sends the buyer's signed intent; the price is locked in escrow",
    locked,
    first.ok ? "" : first.why,
  );

  // H4: a matching hash pays the provider at once.
  if (first.ok) {
    const providerBefore = await balanceOf(providerAccount);
    const done = await deliver(first.jobId, hash("result one"), "deliver1");
    const paid =
      done.ok &&
      (await balanceOf(providerAccount)) - providerBefore === PRICE &&
      (await jobState(first.jobId)) === JOB.released;
    report(
      "H4",
      "matching hash: provider paid at once, job released",
      paid,
      done.ok ? "" : done.why,
    );

    // H10: no second payout, no refund after release.
    const again = await deliver(first.jobId, hash("result one"), "deliver1b");
    const refundAfter = refund(first.jobId);
    report(
      "H10",
      "a released job cannot be delivered again or refunded",
      !again.ok && !refundAfter.ok && (await balanceOf(escrow)) === escrowBefore,
      again.ok ? "second delivery went through" : "",
    );
  }

  // H5: no delivery, refund only after duration + grace.
  const lateJob = await hire("job two", hash("result two"), "job2");
  if (lateJob.ok) {
    const early = refund(lateJob.jobId);
    await advance(3600 + 3600 + 60);
    const before = await balanceOf(buyerAccount);
    const late = refund(lateJob.jobId);
    report(
      "H5",
      "refund refused before the time, paid back in full after",
      !early.ok &&
        late.ok &&
        (await balanceOf(buyerAccount)) - before === PRICE &&
        (await jobState(lateJob.jobId)) === JOB.refunded,
      early.ok ? "early refund went through" : late.ok ? "" : late.out.slice(0, 200),
    );
  } else report("H5", "refund after timeout", false, lateJob.why);

  // H6 and H11: a wrong hash is not paid; the buyer disputes; only the Safe decides.
  const wrong = await hire("job three", hash("result three"), "job3");
  if (wrong.ok) {
    const delivered = await deliver(wrong.jobId, BAD, "deliver3");
    const heldBack = delivered.ok && (await jobState(wrong.jobId)) === JOB.delivered;
    const disputed = hireCli(
      "call",
      "dispute",
      wrong.jobId,
      hash("it is not what I asked for"),
      "-",
      buyerOperator,
    );
    report(
      "H6",
      "a wrong hash is not paid; the buyer's operator opens a dispute",
      heldBack && disputed.ok && (await jobState(wrong.jobId)) === JOB.disputed,
      disputed.ok ? "" : disputed.out.slice(0, 200),
    );

    const byStranger = await refusalOf(
      stranger,
      escrow,
      encodeCall(hireEscrowAbi, "resolve", [wrong.jobId, 5000]),
    );
    const providerBefore = await balanceOf(providerAccount);
    const buyerBefore2 = await balanceOf(buyerAccount);
    await write(SAFE, escrow, hireEscrowAbi, "resolve", [wrong.jobId, 7000]);
    const split =
      (await balanceOf(providerAccount)) - providerBefore === 70_000n &&
      (await balanceOf(buyerAccount)) - buyerBefore2 === 30_000n;
    report(
      "H11",
      "only the arbiter resolves; the price is split 70/30 and nothing else moves",
      byStranger === "NotArbiter" && split && (await jobState(wrong.jobId)) === JOB.resolved,
      byStranger ?? "stranger resolved",
    );
  } else report("H6", "wrong hash", false, wrong.why);

  // H7: a frozen machine cannot hire.
  await write(buyerOperator, registry, machineRegistryAbi, "freezeMachine", [buyerId]);
  const frozenHire = await hire("job four", hash("result four"), "job4");
  await write(buyerOperator, registry, machineRegistryAbi, "unfreezeMachine", [buyerId]);
  report(
    "H7",
    "a frozen buyer cannot hire",
    !frozenHire.ok,
    frozenHire.ok ? "hire went through" : "",
  );

  // H8: a frozen provider cannot deliver, and the refund works while both are frozen.
  const stuck = await hire("job five", hash("result five"), "job5");
  if (stuck.ok) {
    await write(providerOperator, registry, machineRegistryAbi, "freezeMachine", [providerId]);
    await write(buyerOperator, registry, machineRegistryAbi, "freezeMachine", [buyerId]);
    const blocked = await deliver(stuck.jobId, hash("result five"), "deliver5");
    await advance(3600 + 3600 + 60);
    const before = await balanceOf(buyerAccount);
    const back = refund(stuck.jobId);
    await write(providerOperator, registry, machineRegistryAbi, "unfreezeMachine", [providerId]);
    await write(buyerOperator, registry, machineRegistryAbi, "unfreezeMachine", [buyerId]);
    report(
      "H8",
      "a frozen provider cannot deliver; refund still works while both are frozen",
      !blocked.ok && back.ok && (await balanceOf(buyerAccount)) - before === PRICE,
      blocked.ok ? "delivery went through" : back.ok ? "" : back.out.slice(0, 200),
    );
  } else report("H8", "frozen provider", false, stuck.why);

  // H9: the price limit is checked when the offer is made.
  const tooDear = await refusalOf(
    providerOperator,
    hireRegistry,
    encodeCall(hireRegistryAbi, "createOffer", [providerId, jobType, 600_000n, 3600, 1]),
  );
  report(
    "H9",
    "an offer above 0.50 USDG is refused",
    tooDear === "PriceOutOfRange",
    tooDear ?? "accepted",
  );

  // H12: the daily cap, and it resets the next day.
  await advance(86_400);
  await write(buyerOperator, escrow, hireEscrowAbi, "setBuyerDailyCap", [buyerId, PRICE]);
  const withinCap = await hire("job six", hash("result six"), "job6");
  const overCap = await hire("job seven", hash("result seven"), "job7");
  await advance(86_400);
  const nextDay = await hire("job eight", hash("result eight"), "job8");
  report(
    "H12",
    "second hire over the daily cap is refused; the cap resets the next day",
    withinCap.ok && !overCap.ok && nextDay.ok,
    `${withinCap.ok}, ${overCap.ok ? "over-cap went through" : "refused"}, ${nextDay.ok}`,
  );

  const holds = await balanceOf(escrow);
  console.log(`\nEscrow holds ${holds} units (open jobs only).`);
  console.log(
    "H2 (check_before_hire) and H13 (events against Anamnesis records) are not covered here.",
  );
} finally {
  anvil.kill();
  rmSync(work, { recursive: true, force: true });
}

console.log(failures === 0 ? "All scenarios passed." : `${failures} scenario(s) failed.`);
process.exit(failures === 0 ? 0 : 1);

function encodeCall(abi: readonly unknown[], functionName: string, args: unknown[]): Hex {
  return encodeFunctionData({ abi, functionName, args } as never);
}
