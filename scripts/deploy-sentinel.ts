import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import * as readline from "node:readline";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const contractsDir = join(rootDir, "contracts");
const canonicalRpc = "https://rpc.mainnet.chain.robinhood.com";
const canonicalRegistry = "0x45A173603b6b71B307Ccf709Bd0fB0723F715b31";
const safeMultisigTreasury = "0x883A333986124fBF2A66D9a2780a8B185a370D00";

interface CliOptions {
  account?: string;
  sender?: string;
  privateKey?: string;
  rpcUrl: string;
  dryRun: boolean;
}

function parseArgs(): CliOptions {
  const args = process.argv.slice(2);
  const options: CliOptions = {
    rpcUrl: canonicalRpc,
    dryRun: false,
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
    } else if (arg === "--dry-run") {
      options.dryRun = true;
    }
  }

  if (
    !options.privateKey &&
    (process.env.DEPLOYER_PRIVATE_KEY ||
      process.env.OPERATOR_PRIVATE_KEY ||
      process.env.PRIVATE_KEY)
  ) {
    options.privateKey =
      process.env.DEPLOYER_PRIVATE_KEY ||
      process.env.OPERATOR_PRIVATE_KEY ||
      process.env.PRIVATE_KEY;
  }
  if (
    !options.sender &&
    (process.env.DEPLOYER_ADDRESS || process.env.OPERATOR_ADDRESS || process.env.SENDER_ADDRESS)
  ) {
    options.sender =
      process.env.DEPLOYER_ADDRESS || process.env.OPERATOR_ADDRESS || process.env.SENDER_ADDRESS;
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
  if (options.dryRun && !options.privateKey && !options.account) {
    const sender = options.sender || "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad";
    return {
      authArgs: ["--sender", sender],
      sender,
    };
  }

  if (options.privateKey) {
    const sender = options.sender || (await deriveSenderFromPk(options.privateKey));
    return {
      authArgs: ["--private-key", options.privateKey, ...(sender ? ["--sender", sender] : [])],
      sender: sender || "From Private Key",
    };
  }

  if (options.account) {
    const sender =
      options.sender || (await askQuestion("Enter deployer sender wallet address (--sender): "));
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
    console.log("  HEPH Sentinel Guardian Deployment                   ");
    console.log("  Network: Robinhood Chain Mainnet (Chain ID 4663)    ");
    console.log("=======================================================");
    console.log("Choose deployer authentication method:");
    console.log("  [1] Enter Private Key directly (practical)");
    console.log("  [2] Foundry Keystore (--account)");
    console.log("=======================================================\n");

    const choice = (await askQuestion("Choice [1/2] (default: 1): ")) || "1";
    if (choice === "1") {
      const pk = await askQuestion("Enter Deployer Private Key (0x...): ");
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
        (await askQuestion("Keystore name (default: deployer-robinhood): ")) ||
        "deployer-robinhood";
      const senderAddr =
        (await askQuestion(
          "Wallet address (default: 0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad): ",
        )) || "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad";
      return {
        authArgs: ["--account", accountName, "--sender", senderAddr],
        sender: senderAddr,
      };
    }
  }

  console.error("\n[Error] Deployer authentication method not specified.");
  console.log("\nUsage examples:");
  console.log("  1) Using Keystore (interactive password):");
  console.log(
    "     bun run deploy:sentinel --account deployer-robinhood --sender 0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad",
  );
  console.log("\n  2) Using Private Key:");
  console.log("     bun run deploy:sentinel --private-key 0x<PRIVATE_KEY>");
  console.log("\n  3) Dry run simulation:");
  console.log("     bun run deploy:sentinel --dry-run");
  process.exit(1);
}

async function runForgeScript(
  scriptTarget: string,
  authArgs: string[],
  rpcUrl: string,
  isDryRun: boolean,
): Promise<void> {
  const args = [
    "script",
    scriptTarget,
    "--rpc-url",
    rpcUrl,
    "-vvv",
    ...(isDryRun ? [] : ["--broadcast"]),
    ...authArgs,
  ];

  await new Promise<void>((resolve, reject) => {
    const child = spawn("forge", args, {
      cwd: contractsDir,
      stdio: "inherit",
      shell: true,
      env: {
        ...process.env,
        REGISTRY_ADDRESS: canonicalRegistry,
        SAFE_MULTISIG: safeMultisigTreasury,
      },
    });

    child.on("error", (err) => {
      reject(new Error(`Failed to run forge: ${err.message}`));
    });

    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Forge script exited with code ${code}`));
    });
  });
}

async function syncContracts(): Promise<void> {
  console.log("\n=======================================================");
  console.log("  Syncing ABIs & Contract Addresses to @heph/shared   ");
  console.log("=======================================================\n");

  await new Promise<void>((resolve, reject) => {
    const child = spawn("node", ["scripts/sync-contracts.mjs", "SentinelGuardianModule"], {
      cwd: rootDir,
      stdio: "inherit",
      shell: true,
    });

    child.on("error", (err) => {
      reject(new Error(`Failed to sync contracts: ${err.message}`));
    });

    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Sync exited with code ${code}`));
    });
  });
}

async function main() {
  const options = parseArgs();

  console.log("\n╔══════════════════════════════════════════════════════════════════════╗");
  console.log("║     HEPH — Sentinel Guardian Module Deployment (Mainnet 4663)        ║");
  console.log("╚══════════════════════════════════════════════════════════════════════╝\n");
  console.log("Target Network: Robinhood Chain Mainnet (4663)");
  console.log("Canonical RPC: ", options.rpcUrl);
  console.log("Mode:          ", options.dryRun ? "DRY-RUN (Simulation)" : "LIVE BROADCAST");

  const { authArgs, sender } = await resolveAuth(options);
  console.log("Broadcaster:   ", sender);
  console.log("----------------------------------------------------------------------\n");

  await runForgeScript(
    "script/DeploySentinel.s.sol:DeploySentinel",
    authArgs,
    options.rpcUrl,
    options.dryRun,
  );

  if (!options.dryRun) {
    await syncContracts();
    console.log("\n=======================================================");
    console.log("  ✅ SentinelGuardianModule Successfully Deployed & Synced!");
    console.log("=======================================================\n");
  } else {
    console.log("\n=======================================================");
    console.log("  ✅ Dry-run simulation finished successfully!");
    console.log("=======================================================\n");
  }
}

main().catch((err) => {
  console.error("\n[Error] Deployment failed:", err.message);
  process.exit(1);
});
