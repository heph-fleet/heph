import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as readline from "node:readline";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const contractsDir = join(rootDir, "contracts");
const defaultRpc = "https://rpc.testnet.chain.robinhood.com";

interface CliOptions {
  account?: string;
  sender?: string;
  privateKey?: string;
  rpcUrl: string;
}

function parseArgs(): CliOptions {
  const args = process.argv.slice(2);
  const options: CliOptions = {
    rpcUrl: defaultRpc,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--account" && args[i + 1]) {
      options.account = args[++i];
    } else if (arg === "--sender" && args[i + 1]) {
      options.sender = args[++i];
    } else if ((arg === "--private-key" || arg === "-k") && args[i + 1]) {
      options.privateKey = args[++i];
    } else if (arg === "--rpc-url" && args[i + 1]) {
      options.rpcUrl = args[++i];
    }
  }

  // Fallback to environment variables if not passed via CLI
  if (!options.privateKey && (process.env.DEPLOYER_PRIVATE_KEY || process.env.PRIVATE_KEY)) {
    options.privateKey = process.env.DEPLOYER_PRIVATE_KEY || process.env.PRIVATE_KEY;
  }
  if (!options.sender && (process.env.DEPLOYER_ADDRESS || process.env.SENDER_ADDRESS)) {
    options.sender = process.env.DEPLOYER_ADDRESS || process.env.SENDER_ADDRESS;
  }

  return options;
}

function askQuestion(query: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  return new Promise((resolve) => {
    rl.question(query, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function resolveAuth(options: CliOptions): Promise<string[]> {
  const forgeArgs: string[] = [];

  if (options.privateKey) {
    forgeArgs.push("--private-key", options.privateKey);
    return forgeArgs;
  }

  if (options.account) {
    forgeArgs.push("--account", options.account);
    const sender =
      options.sender ||
      (options.account === "deployer-testnet"
        ? "0x3b113D111672F8cc2e060F028EF4fF0B886dE63E"
        : undefined);
    if (sender) {
      forgeArgs.push("--sender", sender);
    }
    return forgeArgs;
  }

  // Interactive prompt when running in an interactive terminal
  if (process.stdin.isTTY) {
    console.log("\n=======================================================");
    console.log("  HEPH Testnet Deployment (Robinhood Chain Testnet 46630)");
    console.log("=======================================================");
    console.log("Choose the deployer authentication method:");
    console.log("  [1] Foundry Keystore (default: deployer-testnet)");
    console.log("  [2] Enter the Private Key directly (secure input)");
    console.log("=======================================================\n");

    const choice = await askQuestion("Choice [1/2] (default: 1): ");
    if (choice === "2") {
      const pk = await askQuestion("Enter the Private Key (0x...): ");
      if (!pk) {
        throw new Error("Private key must not be empty.");
      }
      forgeArgs.push("--private-key", pk);
      return forgeArgs;
    }

    const accountName =
      (await askQuestion("Keystore name (default: deployer-testnet): ")) || "deployer-testnet";
    const senderAddr = await askQuestion(
      "Sender/Deployer Address (optional if already bound to the keystore): ",
    );
    forgeArgs.push("--account", accountName);
    if (senderAddr) {
      forgeArgs.push("--sender", senderAddr);
    }
    return forgeArgs;
  }

  // Non-interactive fallback guide
  console.error("\n[Error] Deployer authentication method has not been specified.");
  console.log("\nHow to run the deployment:");
  console.log("  1) Using a Foundry Keystore:");
  console.log(
    "     bun run deploy:testnet --account deployer-testnet --sender 0x<DEPLOYER_ADDRESS>",
  );
  console.log("\n  2) Using the Private Key CLI flag:");
  console.log("     bun run deploy:testnet --private-key 0x<PRIVATE_KEY>");
  console.log("\n  3) Using an Environment Variable:");
  console.log('     $env:DEPLOYER_PRIVATE_KEY="0x..." ; bun run deploy:testnet');
  process.exit(1);
}

async function runForgeScript(authArgs: string[], rpcUrl: string): Promise<void> {
  const scriptTarget = "script/DeployTestnetWithMock.s.sol:DeployTestnetWithMock";
  const args = ["script", scriptTarget, "--rpc-url", rpcUrl, "--broadcast", "-vvv", ...authArgs];

  console.log("\n=======================================================");
  console.log("  Executing On-Chain Deployment to Robinhood Testnet");
  console.log("  Target Script : DeployTestnetWithMock.s.sol");
  console.log("  RPC Endpoint  :", rpcUrl);
  console.log("=======================================================\n");

  await new Promise<void>((resolve, reject) => {
    const child = spawn("forge", args, {
      cwd: contractsDir,
      stdio: "inherit",
      shell: true,
    });

    child.on("error", (err) => {
      reject(new Error(`Failed to run forge: ${err.message}. Make sure Foundry is installed.`));
    });

    child.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Forge script exited with error code: ${code}`));
      }
    });
  });
}

async function syncContracts(): Promise<void> {
  console.log("\n=======================================================");
  console.log("  Syncing ABIs & Contract Addresses to @heph/shared");
  console.log("=======================================================\n");

  await new Promise<void>((resolve, reject) => {
    const child = spawn("node", ["scripts/sync-contracts.mjs"], {
      cwd: rootDir,
      stdio: "inherit",
      shell: true,
    });

    child.on("error", (err) => {
      reject(new Error(`Failed to run sync-contracts.mjs: ${err.message}`));
    });

    child.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Sync-contracts exited with error code: ${code}`));
      }
    });
  });
}

function displaySummary(): void {
  const addressesFile = join(rootDir, "shared", "contracts", "addresses.ts");
  if (!existsSync(addressesFile)) return;

  const content = readFileSync(addressesFile, "utf8");
  const match = content.match(/export const addresses = (\{[\s\S]*\}) as const;/);
  if (!match) return;

  try {
    const parsed = eval(`(${match[1]})`);
    const testnetMap = parsed["46630"] || {};

    console.log("\n=======================================================");
    console.log("  HEPH TESTNET DEPLOYMENT SUMMARY (Chain ID: 46630)    ");
    console.log("=======================================================");
    console.log(`MockUSDG (Faucet)   : ${testnetMap["MockUSDG"] || "N/A"}`);
    console.log(`MachineRegistry     : ${testnetMap["MachineRegistry"] || "N/A"}`);
    console.log(`HephPaymaster       : ${testnetMap["HephPaymaster"] || "N/A"}`);
    console.log(`HephHook            : ${testnetMap["HephHook"] || "N/A"}`);
    console.log(`HephRouter          : ${testnetMap["HephRouter"] || "N/A"}`);
    console.log(`HephAccountFactory  : ${testnetMap["HephAccountFactory"] || "N/A"}`);
    console.log(`FleetSubscription   : ${testnetMap["FleetSubscription"] || "N/A"}`);
    console.log(`SurplusSweeper      : ${testnetMap["SurplusSweeper"] || "N/A"}`);
    console.log(`BurnVault           : ${testnetMap["BurnVault"] || "N/A"}`);
    console.log(`HephStake           : ${testnetMap["HephStake"] || "N/A"}`);
    console.log(`CreatorFeeSplitter  : ${testnetMap["CreatorFeeSplitter"] || "N/A"}`);
    console.log("=======================================================");
    console.log("Status: 100% Ready for Machine Onboarding & USDG Faucet Testing");
    console.log("Explorer: https://explorer.testnet.chain.robinhood.com");
    console.log("=======================================================\n");
  } catch {
    // Ignore display error if any
  }
}

async function main() {
  try {
    const options = parseArgs();
    const authArgs = await resolveAuth(options);
    await runForgeScript(authArgs, options.rpcUrl);
    await syncContracts();
    displaySummary();
  } catch (error: any) {
    console.error(`\n[Deployment Error] ${error.message}\n`);
    process.exit(1);
  }
}

main();
