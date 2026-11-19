import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as readline from "node:readline";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const contractsDir = join(rootDir, "contracts");
const canonicalRpc = "https://rpc.mainnet.chain.robinhood.com";
const safeMultisigTreasury = "0x883A333986124fBF2A66D9a2780a8B185a370D00";
const officialUsdg = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";

interface CliOptions {
  account?: string;
  sender?: string;
  privateKey?: string;
  rpcUrl: string;
}

function parseArgs(): CliOptions {
  const args = process.argv.slice(2);
  const options: CliOptions = {
    rpcUrl: canonicalRpc,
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

  // Fall back to environment variables if not passed via CLI arguments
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

async function resolveAuth(options: CliOptions): Promise<{ authArgs: string[]; sender: string }> {
  if (options.privateKey) {
    const sender = options.sender || (await deriveSenderFromPk(options.privateKey));
    return {
      authArgs: ["--private-key", options.privateKey, ...(sender ? ["--sender", sender] : [])],
      sender: sender || "From Private Key",
    };
  }

  if (options.account) {
    const sender =
      options.sender || (await askQuestion("Enter the sender wallet address (--sender): "));
    if (!sender) {
      throw new Error("Sender address is required when using a keystore on mainnet.");
    }
    return {
      authArgs: ["--account", options.account, "--sender", sender],
      sender,
    };
  }

  // Interactive prompt when run directly in a terminal
  if (process.stdin.isTTY) {
    console.log("\n=======================================================");
    console.log("  HEPH Mainnet Deployment — Stage 1 (Core Infra)       ");
    console.log("  Network: Robinhood Chain Mainnet (Chain ID 4663)    ");
    console.log("=======================================================");
    console.log("Choose the deployer authentication method:");
    console.log("  [1] Enter the Private Key directly (recommended & practical)");
    console.log("  [2] Foundry Keystore (--account)");
    console.log("=======================================================\n");

    const choice = (await askQuestion("Choice [1/2] (default: 1): ")) || "1";
    if (choice === "1") {
      const pk = await askQuestion("Enter the Deployer Private Key (0x...): ");
      if (!pk) {
        throw new Error("Private key must not be empty.");
      }
      const sender = await deriveSenderFromPk(pk);
      return {
        authArgs: ["--private-key", pk, ...(sender ? ["--sender", sender] : [])],
        sender: sender || "From Private Key",
      };
    } else {
      const accountName =
        (await askQuestion("Keystore name (e.g. deployer-mainnet): ")) || "deployer-mainnet";
      const senderAddr = await askQuestion("Your Wallet Address (--sender 0x...): ");
      if (!senderAddr) {
        throw new Error("Sender address is required when using a keystore on mainnet.");
      }
      return {
        authArgs: ["--account", accountName, "--sender", senderAddr],
        sender: senderAddr,
      };
    }
  }

  console.error("\n[Error] Deployer authentication method has not been specified.");
  console.log("\nHow to run the deployment:");
  console.log("  1) Using the Private Key CLI flag:");
  console.log("     bun run deploy:mainnet:stage1 --private-key 0x<PRIVATE_KEY>");
  console.log("\n  2) Using a Keystore:");
  console.log("     bun run deploy:mainnet:stage1 --account <keystore_name> --sender 0x<ADDRESS>");
  console.log("\n  3) Using an Environment Variable:");
  console.log('     $env:DEPLOYER_PRIVATE_KEY="0x..." ; bun run deploy:mainnet:stage1');
  process.exit(1);
}

async function deriveSenderFromPk(pk: string): Promise<string> {
  try {
    const { privateKeyToAccount } = await import("viem/accounts");
    const formattedPk = (pk.startsWith("0x") ? pk : `0x${pk}`) as `0x${string}`;
    const account = privateKeyToAccount(formattedPk);
    return account.address;
  } catch {
    return "";
  }
}

async function runForgeScript(
  scriptTarget: string,
  authArgs: string[],
  rpcUrl: string,
  envOverrides: Record<string, string> = {},
): Promise<void> {
  const args = ["script", scriptTarget, "--rpc-url", rpcUrl, "--broadcast", "-vvv", ...authArgs];

  await new Promise<void>((resolve, reject) => {
    const child = spawn("forge", args, {
      cwd: contractsDir,
      stdio: "inherit",
      shell: true,
      env: {
        ...process.env,
        ...envOverrides,
      },
    });

    child.on("error", (err) => {
      reject(new Error(`Failed to run forge: ${err.message}. Make sure Foundry is installed.`));
    });

    child.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Forge script (${scriptTarget}) exited with error code: ${code}`));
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
    const mainnetMap = parsed["4663"] || {};

    console.log("\n=======================================================");
    console.log("  MAINNET DEPLOYMENT SUMMARY STAGE 1 (Chain ID: 4663)");
    console.log("=======================================================");
    console.log(`PoolManager Uniswap v4 : ${mainnetMap["PoolManager"] || "Recorded in broadcast"}`);
    console.log(
      `MachineRegistry        : ${mainnetMap["MachineRegistry"] || "Recorded in broadcast"}`,
    );
    console.log(
      `HephAccountFactory     : ${mainnetMap["HephAccountFactory"] || "Recorded in broadcast"}`,
    );
    console.log(
      `HephPaymaster          : ${mainnetMap["HephPaymaster"] || "Recorded in broadcast"}`,
    );
    console.log(
      `SurplusSweeper         : ${mainnetMap["SurplusSweeper"] || "Recorded in broadcast"}`,
    );
    console.log(`Official USDG        : ${officialUsdg}`);
    console.log(`Safe Multisig Treasury : ${safeMultisigTreasury}`);
    console.log("=======================================================");
    console.log("STATUS: STAGE 1 100% COMPLETE!");
    console.log("Next Steps:");
    console.log("1. Tell your Team Lead to launch the $HEPH token on Pons V2.");
    console.log("2. Once the CA is received, run Stage 2:");
    console.log("   bun run deploy:mainnet:stage2 --token 0x<CA_DARI_TEAM_LEAD>");
    console.log("=======================================================\n");
  } catch {
    // Ignore if display parsing fails
  }
}

async function main() {
  try {
    const options = parseArgs();
    const { authArgs, sender } = await resolveAuth(options);

    console.log("\nStarting the Stage 1 deployment process...");
    console.log("Sender / Deployer :", sender);
    console.log("RPC Endpoint      :", options.rpcUrl);
    console.log("Safe Multisig     :", safeMultisigTreasury);
    console.log("Official USDG   :", officialUsdg);

    // Step 1: Deploy the Uniswap v4 PoolManager
    console.log("\n[1/2] Men-deploy PoolManager Uniswap v4 (Initial Owner -> Safe Multisig)...");
    await runForgeScript(
      "script/DeployPoolManager.s.sol:DeployPoolManager",
      authArgs,
      options.rpcUrl,
      {
        TREASURY_ADDRESS: safeMultisigTreasury,
        DEPLOYER_ADDRESS: sender,
      },
    );

    // Step 2: Deploy Core Infrastructure (Registry, Factory, Paymaster, Sweeper)
    console.log(
      "\n[2/2] Men-deploy Core Infrastructure (MachineRegistry, Paymaster, Factory, Sweeper)...",
    );
    await runForgeScript("script/DeployCore.s.sol:DeployCore", authArgs, options.rpcUrl, {
      TREASURY_ADDRESS: safeMultisigTreasury,
      USDG_ADDRESS: officialUsdg,
      DEPLOYER_ADDRESS: sender,
    });

    // Step 3: Sync addresses to @heph/shared
    await syncContracts();

    // Show the summary
    displaySummary();
  } catch (error: any) {
    console.error(`\n[Deployment Error] ${error.message}\n`);
    process.exit(1);
  }
}

main();
