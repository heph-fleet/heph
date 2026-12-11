/**
 * Deploys `HephAccountFactoryV3` from a Safe, as one call to the deterministic deployer. This
 * script holds no key and sends nothing.
 *
 *   bun scripts/bazaar-factory.ts prepare <folder>
 *     writes <folder>/factory-v3.txt (the call data) and shows the address it will give
 *   bun scripts/bazaar-factory.ts check
 *     after the transaction: the code at that address and its four settings
 *
 * Run `forge build` in contracts/ first. RPC_URL may point at a fork for a rehearsal.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  concat,
  createPublicClient,
  encodeAbiParameters,
  getAddress,
  getContractAddress,
  http,
  keccak256,
  parseAbi,
  toBytes,
  type Hex,
} from "viem";
import { robinhood } from "viem/chains";
import { findContractAddress } from "@heph/shared/contracts";

const DEPLOYER = getAddress("0x4e59b44847b379578588920ca78fbf26c0b4956c");
const SALT = keccak256(toBytes("HEPH_ACCOUNT_FACTORY_V3"));
const chain = createPublicClient({
  chain: robinhood,
  transport: http(process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com"),
});

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

const known = (name: string) => {
  const address = findContractAddress(robinhood.id, name);
  if (!address) stop(`No address for ${name}.`);
  return getAddress(address);
};

const settings = {
  entryPoint: getAddress("0x0000000071727De22E5E9d8BAf0edAc6f37da032"),
  registry: known("MachineRegistry"),
  usdg: getAddress("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168"),
  paymaster: known("HephPaymaster"),
};

const artifact = JSON.parse(
  readFileSync(
    join(import.meta.dir, "../contracts/out/HephAccountFactoryV3.sol/HephAccountFactoryV3.json"),
    "utf8",
  ),
);
const initCode = concat([
  artifact.bytecode.object as Hex,
  encodeAbiParameters(
    [{ type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }],
    [settings.entryPoint, settings.registry, settings.usdg, settings.paymaster],
  ),
]);
const factory = getContractAddress({
  opcode: "CREATE2",
  from: DEPLOYER,
  salt: SALT,
  bytecode: initCode,
});
const data = concat([SALT, initCode]);
const deployed = async () => ((await chain.getCode({ address: factory })) ?? "0x") !== "0x";

const [command, folder] = process.argv.slice(2);

if (command === "prepare") {
  if (!folder) stop("Use: prepare <folder>");
  if (await deployed()) stop(`Already deployed at ${factory}.`);
  await chain.call({ to: DEPLOYER, data });
  mkdirSync(resolve(folder), { recursive: true });
  writeFileSync(join(resolve(folder), "factory-v3.txt"), data);
  console.log("Simulation passed. In the Safe, make one custom transaction:");
  console.log(`  To:    ${DEPLOYER}\n  Value: 0\n  Data:  the whole line in factory-v3.txt`);
  console.log(`The factory will be at ${factory}`);
  console.log(`Data hash: ${keccak256(data)}`);
} else if (command === "check") {
  if (!(await deployed())) stop(`Nothing at ${factory} yet.`);
  const abi = parseAbi([
    "function entryPoint() view returns (address)",
    "function registry() view returns (address)",
    "function usdg() view returns (address)",
    "function paymaster() view returns (address)",
  ]);
  for (const [name, expected] of Object.entries(settings)) {
    const actual = await chain.readContract({
      address: factory,
      abi,
      functionName: name as keyof typeof settings,
    });
    if (actual !== expected) stop(`${name} is ${actual}, expected ${expected}.`);
    console.log(`${name}: ${actual}`);
  }
  console.log(`HephAccountFactoryV3 is at ${factory}`);
} else {
  stop("Use: prepare <folder> | check");
}
