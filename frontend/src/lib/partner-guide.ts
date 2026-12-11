/**
 * What a testing partner needs: the registration values and the Machine Pay script.
 * Every address comes from the shared source of truth.
 */
import { PARTNER_CAMPAIGN_CONFIG } from "@heph/shared";
import { robinhood } from "@heph/shared/chains";
import { findContractAddress, machineRegistryAbi } from "@heph/shared/contracts";
import { encodePacked, keccak256, type Address } from "viem";

const contract = (name: string) => findContractAddress(robinhood.id, name) as Address;

export const ENTRY_POINT_V07: Address = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";

export const PARTNER_CONTRACTS = {
  chainId: robinhood.id,
  rpcUrl: robinhood.rpcUrls.default.http[0],
  explorer: robinhood.blockExplorers!.default.url,
  registry: contract("MachineRegistry"),
  factory: contract("HephAccountFactory"),
  paymaster: contract("HephPaymaster"),
  usdg: contract("USDG"),
} as const;

/** Registration fee in USDG base units (6 decimals): 2 USDG. */
export const REGISTRATION_FEE = BigInt(PARTNER_CAMPAIGN_CONFIG.passportFeeUsdg) * 1_000_000n;

/** The limits declared with the registration. */
export const PARTNER_POLICY = {
  maxUsdgOutPerSwap: 1_000_000n,
  dailyUsdgOutCap: 5_000_000n,
  enabled: true,
} as const;

/**
 * The constructor values of a partner's machine account. They depend only on the two
 * addresses, so an interrupted registration continues with the same account. The machine
 * key stops working when the campaign closes.
 */
export function partnerAccountArgs(operator: Address, machineKey: Address) {
  const validUntil = Math.floor(Date.parse(PARTNER_CAMPAIGN_CONFIG.campaignClosesAt) / 1000);
  const salt = BigInt(keccak256(encodePacked(["address", "address"], [operator, machineKey])));
  return [operator, machineKey, validUntil, 0, salt] as const;
}

const getMachineAbi = machineRegistryAbi.filter(
  (item) => item.type === "function" && item.name === "getMachine",
);

/** The script a participant downloads. It needs Node.js 18 or newer and `viem`. */
export function machinePayScript(): string {
  const c = PARTNER_CONTRACTS;
  const header = [
    "// HEPH Machine Pay for testing partners.",
    "//",
    "//   npm install viem",
    "//   node machine-pay.mjs new-key                          creates machine.key",
    "//   node machine-pay.mjs status MACHINE_ID                shows what is missing",
    "//   node machine-pay.mjs pay MACHINE_ID RECIPIENT [USDG]  the machine pays",
    "//",
    "// The machine key stays on this computer. Never show or share machine.key.",
    'import { existsSync, readFileSync, writeFileSync } from "node:fs";',
    "import {",
    "  concat, createPublicClient, createWalletClient, defineChain, encodeFunctionData,",
    "  formatEther, formatUnits, http, isAddress, keccak256, pad, parseAbi, parseEventLogs,",
    "  parseUnits, toHex,",
    '} from "viem";',
    'import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";',
    "",
    `const RPC = process.env.RPC_URL || ${JSON.stringify(c.rpcUrl)};`,
    `const EXPLORER = ${JSON.stringify(c.explorer)};`,
    `const REGISTRY = ${JSON.stringify(c.registry)};`,
    `const PAYMASTER = ${JSON.stringify(c.paymaster)};`,
    `const USDG = ${JSON.stringify(c.usdg)};`,
    `const ENTRY_POINT = ${JSON.stringify(ENTRY_POINT_V07)};`,
    `const CHAIN_ID = ${c.chainId};`,
    `const registryAbi = ${JSON.stringify(getMachineAbi)};`,
  ];
  return header.join("\n") + "\n" + SCRIPT_BODY;
}

// Plain JavaScript without template literals, so it can live inside this module.
const SCRIPT_BODY = String.raw`const KEY_FILE = "machine.key";

const entryPointAbi = parseAbi([
  "struct PackedUserOperation { address sender; uint256 nonce; bytes initCode; bytes callData; bytes32 accountGasLimits; uint256 preVerificationGas; bytes32 gasFees; bytes paymasterAndData; bytes signature; }",
  "function getUserOpHash(PackedUserOperation userOp) view returns (bytes32)",
  "function getNonce(address sender, uint192 key) view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
  "function handleOps(PackedUserOperation[] ops, address beneficiary)",
  "event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)",
  "error FailedOp(uint256 opIndex, string reason)",
  "error FailedOpWithRevert(uint256 opIndex, string reason, bytes inner)",
]);
const tokenAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
]);
const accountAbi = parseAbi([
  "function execute(address dest, uint256 value, bytes data) returns (bytes)",
  "function sessionKey() view returns (address)",
  "function isAllowedTarget(address) view returns (bool)",
  "function enforceAllowlist() view returns (bool)",
]);
const paymasterAbi = parseAbi(["function creditOf(address) view returns (uint256)"]);

const GAS = {
  verification: 150000n,
  call: 120000n,
  preVerification: 60000n,
  paymasterVerification: 120000n,
  paymasterPostOp: 80000n,
};

function stop(message) {
  console.error(message);
  process.exit(1);
}

const [command, machineId, recipient, amountText = "0.01"] = process.argv.slice(2);

if (command === "new-key") {
  if (existsSync(KEY_FILE)) stop(KEY_FILE + " already exists. It is not overwritten.");
  const key = generatePrivateKey();
  writeFileSync(KEY_FILE, key, { mode: 0o600 });
  console.log("Machine key saved in " + KEY_FILE + ". Do not show or share that file.");
  console.log("Machine key address: " + privateKeyToAccount(key).address);
  process.exit(0);
}
if (command !== "pay" && command !== "status") {
  stop("Use: new-key | status MACHINE_ID | pay MACHINE_ID RECIPIENT [USDG]");
}
if (!/^0x[0-9a-fA-F]{64}$/.test(machineId || "")) stop("MACHINE_ID must be 0x and 64 hex characters.");
if (!existsSync(KEY_FILE)) stop("No " + KEY_FILE + " here. Run: node machine-pay.mjs new-key");

const machineKey = privateKeyToAccount(readFileSync(KEY_FILE, "utf8").trim());
const chain = defineChain({
  id: CHAIN_ID,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});
const client = createPublicClient({ chain, transport: http(RPC) });
const wallet = createWalletClient({ account: machineKey, chain, transport: http(RPC) });
const read = (address, abi, functionName, args) => client.readContract({ address, abi, functionName, args });

const machine = await read(REGISTRY, registryAbi, "getMachine", [machineId]).catch(() => null);
if (!machine || /^0x0{40}$/.test(machine.account)) stop("This machine is not registered.");
const account = machine.account;
const [usdg, credit, ether, sessionKey, enforced, allowed] = await Promise.all([
  read(USDG, tokenAbi, "balanceOf", [account]),
  read(PAYMASTER, paymasterAbi, "creditOf", [account]),
  client.getBalance({ address: machineKey.address }),
  read(account, accountAbi, "sessionKey"),
  read(account, accountAbi, "enforceAllowlist"),
  read(account, accountAbi, "isAllowedTarget", [USDG]),
]);

console.log("Machine account : " + account);
console.log("USDG balance    : " + formatUnits(usdg, 6));
console.log("Gas credit      : " + formatUnits(credit, 6) + " USDG (added by the HEPH team)");
console.log("Machine key ETH : " + formatEther(ether) + " (it sends the transaction and is paid back)");
console.log("Status          : " + (machine.frozen ? "FROZEN" : "active"));

if (sessionKey.toLowerCase() !== machineKey.address.toLowerCase()) {
  stop("machine.key is not the key of this machine account (" + sessionKey + ").");
}
if (enforced && !allowed) stop("USDG is not allowed on the account. Finish the registration page first.");
if (command === "status") process.exit(0);

if (!isAddress(recipient || "")) stop("RECIPIENT must be an address.");
const amount = parseUnits(amountText, 6);
if (amount <= 0n) stop("The amount must be above zero.");
if (usdg < amount) stop("Not enough USDG on the machine account.");

const pack = (high, low) => concat([pad(toHex(high), { size: 16 }), pad(toHex(low), { size: 16 })]);
const block = await client.getBlock();
const baseFee = block.baseFeePerGas || (await client.getGasPrice());
const priority = baseFee / 10n;
const maxFee = baseFee * 2n + priority;
const operation = {
  sender: account,
  nonce: await read(ENTRY_POINT, entryPointAbi, "getNonce", [account, 0n]),
  initCode: "0x",
  callData: encodeFunctionData({
    abi: accountAbi,
    functionName: "execute",
    args: [USDG, 0n, encodeFunctionData({ abi: tokenAbi, functionName: "transfer", args: [recipient, amount] })],
  }),
  accountGasLimits: pack(GAS.verification, GAS.call),
  preVerificationGas: GAS.preVerification,
  gasFees: pack(priority, maxFee),
  // The paymaster pays the gas and refuses a frozen machine.
  paymasterAndData: concat([PAYMASTER, pack(GAS.paymasterVerification, GAS.paymasterPostOp)]),
  signature: "0x",
};
const hash = await read(ENTRY_POINT, entryPointAbi, "getUserOpHash", [operation]);
operation.signature = await machineKey.signMessage({ message: { raw: hash } });

const call = {
  address: ENTRY_POINT,
  abi: entryPointAbi,
  functionName: "handleOps",
  args: [[operation], machineKey.address],
  account: machineKey,
};

let gas;
try {
  gas = await client.estimateContractGas(call);
} catch (error) {
  const found = error.walk && error.walk((e) => Boolean(e.data));
  const data = found && found.data;
  if (!data || !String(data.errorName).startsWith("FailedOp")) {
    stop("The payment could not be checked: " + (error.shortMessage || error.message) +
      "\nIf the machine key has no ETH, send it a little (about 0.0001 ETH).");
  }
  const reason = String(data.args[1]);
  const inner = String(data.args[2] || "").slice(0, 10);
  const is = (signature) => inner === keccak256(toHex(signature)).slice(0, 10);
  if (is("MachineFrozen()")) {
    console.log("\nPAYMENT REJECTED: " + reason + " MachineFrozen()");
    console.log("The machine is frozen. No transaction was sent and no USDG moved.");
    process.exit(2);
  }
  if (is("InsufficientCredit()")) {
    stop("PAYMENT REJECTED: " + reason + " (no gas credit left; ask the HEPH team)");
  }
  if (reason.startsWith("AA31")) {
    stop("PAYMENT REJECTED: " + reason + " (the HEPH paymaster has no ETH deposit; tell the HEPH team)");
  }
  stop("PAYMENT REJECTED: " + reason);
}

// The machine key must be able to cover the worst case; the paymaster pays it back.
const gasLimit = (gas * 15n) / 10n + 100000n;
const needed = gasLimit * maxFee;
if (ether < needed) {
  stop("The machine key needs about " + formatEther(needed) + " ETH to send this payment and holds " +
    formatEther(ether) + ". Send more ETH to " + machineKey.address + ".");
}
const txHash = await wallet.writeContract({
  ...call,
  gas: gasLimit,
  maxFeePerGas: maxFee,
  maxPriorityFeePerGas: priority,
});
const receipt = await client.waitForTransactionReceipt({ hash: txHash });
const [event] = parseEventLogs({ abi: entryPointAbi, eventName: "UserOperationEvent", logs: receipt.logs });
if (receipt.status !== "success" || !event || !event.args.success) {
  stop("The payment failed. Transaction: " + EXPLORER + "/tx/" + txHash);
}
console.log("\nPAYMENT SENT: " + amountText + " USDG to " + recipient);
console.log("Transaction hash: " + txHash);
console.log(EXPLORER + "/tx/" + txHash);
`;
