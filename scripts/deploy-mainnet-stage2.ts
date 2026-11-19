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
  token?: string;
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
    } else if ((arg === "--token" || arg === "-t") && args[i + 1]) {
      options.token = args[++i];
    }
  }

  if (!options.token && process.env.HEPH_TOKEN_ADDRESS) {
    options.token = process.env.HEPH_TOKEN_ADDRESS;
  }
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

  if (process.stdin.isTTY) {
    console.log("\n=======================================================");
    console.log("  HEPH Mainnet Deployment — Stage 2 (Tokenomics & Hook)");
    console.log("  Network: Robinhood Chain Mainnet (Chain ID 4663)    ");
    console.log("=======================================================");
    console.log("Choose the deployer authentication method:");
    console.log("  [1] Enter the Private Key directly");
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
  console.log("\nHow to run the Stage 2 deployment:");
  console.log("  1) Using the Private Key CLI flag:");
  console.log(
    "     bun run deploy:mainnet:stage2 --token 0x<CA_TOKEN> --private-key 0x<PRIVATE_KEY>",
  );
  console.log("\n  2) Using a Keystore:");
  console.log(
    "     bun run deploy:mainnet:stage2 --token 0x<CA_TOKEN> --account <keystore_name> --sender 0x<ADDRESS>",
  );
  console.log("\n  3) Using an Environment Variable:");
  console.log(
    '     $env:DEPLOYER_PRIVATE_KEY="0x..." ; bun run deploy:mainnet:stage2 --token 0x<CA_TOKEN>',
  );
  process.exit(1);
}

function getDeployedAddress(contractName: string): string {
  const addressesFile = join(rootDir, "shared", "contracts", "addresses.ts");
  if (!existsSync(addressesFile)) return "";
  const content = readFileSync(addressesFile, "utf8");
  const match = content.match(/export const addresses = (\{[\s\S]*\}) as const;/);
  if (!match) return "";
  try {
    const parsed = eval(`(${match[1]})`);
    return parsed["4663"]?.[contractName] || "";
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
      reject(new Error(`Failed to run forge: ${err.message}`));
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

function displayFinalSummary(): void {
  const addressesFile = join(rootDir, "shared", "contracts", "addresses.ts");
  if (!existsSync(addressesFile)) return;

  const content = readFileSync(addressesFile, "utf8");
  const match = content.match(/export const addresses = (\{[\s\S]*\}) as const;/);
  if (!match) return;

  try {
    const parsed = eval(`(${match[1]})`);
    const mainnetMap = parsed["4663"] || {};

    console.log("\n=======================================================");
    console.log("  THE ENTIRE HEPH ECOSYSTEM IS LIVE ON MAINNET (4663)!       ");
    console.log("=======================================================");
    console.log(`PoolManager Uniswap v4 : ${mainnetMap["PoolManager"] || "N/A"}`);
    console.log(`MachineRegistry        : ${mainnetMap["MachineRegistry"] || "N/A"}`);
    console.log(`HephPaymaster          : ${mainnetMap["HephPaymaster"] || "N/A"}`);
    console.log(`HephHook (v4 Flags)    : ${mainnetMap["HephHook"] || "N/A"}`);
    console.log(`HephRouter             : ${mainnetMap["HephRouter"] || "N/A"}`);
    console.log(`HephAccountFactory     : ${mainnetMap["HephAccountFactory"] || "N/A"}`);
    console.log(`BurnVault              : ${mainnetMap["BurnVault"] || "N/A"}`);
    console.log(`CreatorFeeSplitter     : ${mainnetMap["CreatorFeeSplitter"] || "N/A"}`);
    console.log(`HephStake (Gold Tier)  : ${mainnetMap["HephStake"] || "N/A"}`);
    console.log(`FleetSubscription      : ${mainnetMap["FleetSubscription"] || "N/A"}`);
    console.log(`SurplusSweeper         : ${mainnetMap["SurplusSweeper"] || "N/A"}`);
    console.log("=======================================================");
    console.log("STATUS: OWNERSHIP HAS BEEN TRANSFERRED TO THE SAFE MULTISIG:");
    console.log(`Safe Multisig Treasury : ${safeMultisigTreasury}`);
    console.log("=======================================================\n");
  } catch {
    // Ignore
  }
}

async function main() {
  try {
    const options = parseArgs();
    const { authArgs, sender } = await resolveAuth(options);

    let tokenAddress = options.token;
    if (!tokenAddress && process.stdin.isTTY) {
      tokenAddress = await askQuestion(
        "Enter the $HEPH token Contract Address (CA) from the Team Lead (0x...): ",
      );
    }
    if (!tokenAddress || !tokenAddress.startsWith("0x") || tokenAddress.length !== 42) {
      throw new Error(
        "The $HEPH token Contract Address (CA) is invalid. Format must be 0x... (42 characters).",
      );
    }

    const registryAddress = getDeployedAddress("MachineRegistry") || process.env.REGISTRY_ADDRESS;
    const poolManagerAddress = getDeployedAddress("PoolManager") || process.env.POOL_MANAGER;
    const paymasterAddress = getDeployedAddress("HephPaymaster") || process.env.PAYMASTER_ADDRESS;

    if (!registryAddress) {
      throw new Error(
        "MachineRegistry address not found in addresses.ts. Make sure Stage 1 is complete.",
      );
    }
    if (!poolManagerAddress) {
      throw new Error(
        "PoolManager address not found in addresses.ts. Make sure Stage 1 is complete.",
      );
    }

    console.log("\nStarting the Stage 2 deployment process...");
    console.log("Token $HEPH (Pons V2) :", tokenAddress);
    console.log("MachineRegistry       :", registryAddress);
    console.log("PoolManager           :", poolManagerAddress);
    console.log("Safe Multisig         :", safeMultisigTreasury);

    await runForgeScript(
      "script/DeployExtensionsAndHook.s.sol:DeployExtensionsAndHook",
      authArgs,
      options.rpcUrl,
      {
        HEPH_TOKEN_ADDRESS: tokenAddress,
        REGISTRY_ADDRESS: registryAddress,
        POOL_MANAGER: poolManagerAddress,
        PAYMASTER_ADDRESS: paymasterAddress || "",
        TREASURY_ADDRESS: safeMultisigTreasury,
        USDG_ADDRESS: officialUsdg,
        DEPLOYER_ADDRESS: sender,
      },
    );

    await syncContracts();
    displayFinalSummary();
  } catch (error: any) {
    console.error(`\n[Deployment Error] ${error.message}\n`);
    process.exit(1);
  }
}

main();
