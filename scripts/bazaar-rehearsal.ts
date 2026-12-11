/**
 * Rehearses Bazaar scenarios Z1–Z8 on a local copy of Robinhood Chain mainnet. It starts its own
 * `anvil` fork, runs the same scripts that will run on mainnet, and sends nothing to the network.
 *
 *   bun scripts/bazaar-rehearsal.ts
 *
 * Run `forge build` in contracts/ first.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  getAddress,
  http,
  parseEther,
  type Address,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { robinhood } from "viem/chains";
import {
  findContractAddress,
  hephAccountV3Abi,
  machineRegistryAbi,
  mockUSDGAbi,
} from "@heph/shared/contracts";
import { VENDOR_ADDRESSES } from "../shared/contracts/vendors";
import { buildPayOp, ENTRY_POINT, handleOpsData, refusal } from "./lib/machine-op";

const FORK_FROM = process.env.FORK_RPC || "https://rpc.mainnet.chain.robinhood.com";
const PORT = 8546;
const RPC = `http://127.0.0.1:${PORT}`;
const root = join(import.meta.dir, "..");
const USDG = getAddress("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168");
const DEPLOYER = getAddress("0x4e59b44847b379578588920ca78fbf26c0b4956c");
const registry = getAddress(findContractAddress(robinhood.id, "MachineRegistry")!);
const paymaster = getAddress(findContractAddress(robinhood.id, "HephPaymaster")!);
const texel = VENDOR_ADDRESSES[robinhood.id]!.texel![0]!;
const offrouter = VENDOR_ADDRESSES[robinhood.id]!.offrouter![0]!;

const work = mkdtempSync(join(tmpdir(), "bazaar-rehearsal-"));
const env = { ...process.env, RPC_URL: RPC, FOUNDRY_BROADCAST: join(work, "broadcast") };

const transport = http(RPC);
const chain = createPublicClient({ chain: robinhood, transport });
const test = createTestClient({ chain: robinhood, mode: "anvil", transport });
const wallet = createWalletClient({ chain: robinhood, transport });

/** Addresses made for this run only; anvil signs for them by impersonation. */
const fresh = () => privateKeyToAccount(generatePrivateKey()).address;
const operator = fresh();
const relayer = fresh();
const stranger = fresh();
const robot = privateKeyToAccount(generatePrivateKey());

function run(command: string, args: string[], cwd = root): string {
  const done = spawnSync(command, args, { cwd, env, encoding: "utf8" });
  if (done.status !== 0) throw new Error(`${command} ${args[0]}: ${done.stdout}${done.stderr}`);
  return done.stdout;
}

const forgeScript = (name: string, signature: string, args: string[]) =>
  run(
    "forge",
    [
      "script",
      `script/${name}.s.sol`,
      "--rpc-url",
      RPC,
      "--sig",
      signature,
      ...args,
      "--sender",
      operator,
      "--unlocked",
      "--broadcast",
      "--slow",
    ],
    join(root, "contracts"),
  );

async function sendAs(from: Address, to: Address, data: Hex) {
  const hash = await wallet.sendTransaction({ account: from, to, data });
  const receipt = await chain.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`Transaction to ${to} reverted.`);
}

const balanceOf = (who: Address) =>
  chain.readContract({ address: USDG, abi: mockUSDGAbi, functionName: "balanceOf", args: [who] });

let account: Address;
let failures = 0;

function report(id: string, what: string, passed: boolean, detail: string) {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${id}  ${what}${detail ? `  [${detail}]` : ""}`);
}

async function prepare(recipient: Address, units: bigint) {
  const { op, hash } = await buildPayOp(chain, account, recipient, units);
  op.signature = await robot.signMessage({ message: { raw: hash } });
  return op;
}

async function paid(id: string, what: string, recipient: Address, units: bigint) {
  const op = await prepare(recipient, units);
  const reason = await refusal(chain, op, relayer);
  if (reason) return report(id, what, false, reason);
  const before = await balanceOf(recipient);
  await sendAs(relayer, ENTRY_POINT, handleOpsData(op, relayer));
  report(id, what, (await balanceOf(recipient)) - before === units, "");
}

async function refused(
  id: string,
  what: string,
  recipient: Address,
  units: bigint,
  expected: string,
) {
  const reason = await refusal(chain, await prepare(recipient, units), relayer);
  report(id, what, reason?.includes(expected) ?? false, reason ?? "it would go through");
}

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
  console.log(`Local fork at block ${await chain.getBlockNumber()}\n`);

  for (const who of [operator, relayer, paymaster]) {
    await test.impersonateAccount({ address: who });
    await test.setBalance({ address: who, value: parseEther("1") });
  }
  // Test funds on the local copy only: 3 USDG for the new operator.
  const transfer = await chain.simulateContract({
    account: paymaster,
    address: USDG,
    abi: mockUSDGAbi,
    functionName: "transfer",
    args: [operator, 3_000_000n],
  });
  await chain.waitForTransactionReceipt({ hash: await wallet.writeContract(transfer.request) });

  // The factory, deployed with the same bytes the Safe will send.
  run("bun", ["scripts/bazaar-factory.ts", "prepare", work]);
  const data = readFileSync(join(work, "factory-v3.txt"), "utf8") as Hex;
  await sendAs(operator, DEPLOYER, data);
  const factory = getAddress(
    run("bun", ["scripts/bazaar-factory.ts", "check"]).match(/is at (0x[0-9a-fA-F]{40})/)![1]!,
  );

  const setup = forgeScript("SetupBazaarMachine", "run(address,address,address)", [
    factory,
    operator,
    robot.address,
  ]);
  account = getAddress(setup.match(/Account: (0x[0-9a-fA-F]{40})/)![1]!);
  console.log(`Factory ${factory}\nMachine account ${account}\n`);

  const vendor = (id: string, recipient: Address, perPayment: bigint, daily: bigint) =>
    forgeScript("SetBazaarVendor", "run(address,string,address,uint256,uint256)", [
      account,
      id,
      recipient,
      String(perPayment),
      String(daily),
    ]);

  await refused("Z1", "no vendor enabled yet", texel, 10_000n, "RecipientNotAllowed");

  vendor("texel", texel, 20_000n, 50_000n);
  vendor("offrouter", offrouter, 20_000n, 50_000n);
  report("Z2", "operator enables Texel at 0.05 a day", true, "");

  await paid("Z3", "robot pays Texel 0.01", texel, 10_000n);
  await refused("Z4", "more than the per-payment limit", texel, 30_000n, "AmountOutsideLimit");
  await refused("Z5", "an address no vendor owns", stranger, 1n, "RecipientNotAllowed");

  await paid("Z6", "Texel up to 0.03 today", texel, 20_000n);
  await paid("Z6", "Texel up to 0.05 today", texel, 20_000n);
  await refused(
    "Z6",
    "Texel cannot use OffRouter's unused limit",
    texel,
    1n,
    "VendorDailyLimitExceeded",
  );

  const machineId = await chain.readContract({
    address: registry,
    abi: machineRegistryAbi,
    functionName: "machineIdOf",
    args: [account],
  });
  const freeze = async (name: "freezeMachine" | "unfreezeMachine") => {
    const { request } = await chain.simulateContract({
      account: operator,
      address: registry,
      abi: machineRegistryAbi,
      functionName: name,
      args: [machineId],
    });
    await chain.waitForTransactionReceipt({ hash: await wallet.writeContract(request) });
  };
  await freeze("freezeMachine");
  await refused("Z7", "frozen machine pays nobody", offrouter, 10_000n, "MachineFrozen");
  await freeze("unfreezeMachine");

  vendor("texel", texel, 0n, 0n);
  await refused("Z8", "disabled vendor is refused at once", texel, 1n, "AmountOutsideLimit");
  await paid("Z8", "the other vendor still works", offrouter, 10_000n);

  const day = (await chain.getBlock()).timestamp / 86_400n;
  const total = await chain.readContract({
    address: account,
    abi: hephAccountV3Abi,
    functionName: "paidOnDay",
    args: [day],
  });
  console.log(`\nPaid today by the account: ${total} units`);
} finally {
  anvil.kill();
  rmSync(work, { recursive: true, force: true });
}

console.log(failures === 0 ? "All scenarios passed." : `${failures} scenario(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
