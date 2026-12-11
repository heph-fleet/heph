// Copy-paste snippets for /docs/quickstart. Addresses and the RPC come from the shared SSOT.
import { robinhood } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";

const contract = (name: string) => findContractAddress(robinhood.id, name) as string;

export const QUICKSTART = {
  rpcUrl: robinhood.rpcUrls.default.http[0],
  registry: contract("MachineRegistry"),
  factory: contract("HephAccountFactory"),
  usdg: contract("USDG"),
  /** Registration fee in USDG base units (6 decimals): 2 USDG. */
  feeUnits: "2000000",
} as const;

export const INSTALL_COMMANDS = `mkdir my-machine && cd my-machine
npm init -y
npm install @heph/forge-sdk

# A new key for the machine. Keep the private key secret.
cast wallet new`;

export const CREATE_MACHINE_SCRIPT = `// create-machine.mjs
import { Forge } from "@heph/forge-sdk";

const operator = "0xYourWalletAddress";
const NOT_DEPLOYED = "0x0000000000000000000000000000000000000000";

const forge = await Forge.connect({
  chain: "robinhood",
  rpcUrl: "${QUICKSTART.rpcUrl}",
  registryAddress: "${QUICKSTART.registry}",
  factoryAddress: "${QUICKSTART.factory}",
  usdgAddress: "${QUICKSTART.usdg}",
  routerAddress: NOT_DEPLOYED, // machine swaps are a later stage
  hookAddress: NOT_DEPLOYED,
  keyStore: { type: "file-dev-only", privateKey: process.env.MACHINE_KEY },
});

const machine = await forge.machines.create({ name: "Autonomous-Delivery-Drone", operator });
// Without a salt the account address was not predicted: stop instead of registering a wrong one.
if (machine.salt === undefined) throw new Error("Could not reach the account factory. Try again.");

const signer = await machine.keyStore.getAddress();
const registration = forge.machines.buildRegistrationTx({
  account: machine.account,
  signer,
  policy: { dailyUsdgOutCap: 50_000_000n, maxUsdgOutPerSwap: 10_000_000n, enabled: true },
});

console.log("MACHINE_ID=" + machine.machineId);
console.log("ACCOUNT=" + machine.account);
console.log("SIGNER=" + signer);
console.log("SALT=" + machine.salt);
console.log("REGISTER_DATA=" + registration.data);`;

export const CREATE_MACHINE_COMMANDS = `# bash. In PowerShell use: $env:MACHINE_KEY="0x..."
export MACHINE_KEY=0xTheNewMachinePrivateKey
node create-machine.mjs`;

export const CREATE_MACHINE_OUTPUT = `MACHINE_ID=0x8a9143fe53d08cbb3111b22e1b1d3d6396e987920ab6a88b56d35ee4bf5820a1
ACCOUNT=0xYourPredictedMachineAccount
SIGNER=0xYourMachineKeyAddress
SALT=1234567890...
REGISTER_DATA=0x593c7151...`;

export const REGISTER_COMMANDS = `# Replace OPERATOR, ACCOUNT, SIGNER, SALT and REGISTER_DATA with your values.
# "operator" is your wallet in an encrypted keystore:
cast wallet import operator --interactive
RPC=${QUICKSTART.rpcUrl}

# 1. Deploy the machine account
cast send ${QUICKSTART.factory} \\
  "createAccount(address,address,uint48,uint48,uint256)" OPERATOR SIGNER 0 0 SALT \\
  --rpc-url $RPC --account operator

# 2. Stop the machine key from calling anything you have not allowed
cast send ACCOUNT "setEnforceAllowlist(bool)" true --rpc-url $RPC --account operator

# 3. Approve the 2 USDG registration fee
cast send ${QUICKSTART.usdg} \\
  "approve(address,uint256)" ${QUICKSTART.registry} ${QUICKSTART.feeUnits} \\
  --rpc-url $RPC --account operator

# 4. Register the machine and its spend policy
cast send ${QUICKSTART.registry} --data REGISTER_DATA --rpc-url $RPC --account operator`;
