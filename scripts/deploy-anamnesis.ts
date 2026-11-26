#!/usr/bin/env bun
/**
 * HEPH v1.6 AnamnesisAnchor Deployment Runner
 *
 * Supports safe `--dry-run` simulation (no broadcast, no gas spent) and live `--broadcast`
 * deployment to Robinhood Testnet (46630), Robinhood Mainnet (4663), or Local Anvil (31337).
 *
 * Examples:
 *   bun run deploy:anamnesis:testnet:dry-run
 *   bun run deploy:anamnesis:mainnet:dry-run
 *   bun run deploy:anamnesis:mainnet --account deployer-mainnet --sender 0x... --anchorer 0x...
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as readline from "node:readline";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const contractsDir = join(rootDir, "contracts");

const TESTNET_RPC = "https://rpc.testnet.chain.robinhood.com";
const MAINNET_RPC = "https://rpc.mainnet.chain.robinhood.com";
const LOCAL_RPC = "http://127.0.0.1:8545";
const SAFE_MULTISIG_TREASURY = "0x883A333986124fBF2A66D9a2780a8B185a370D00";
const DEFAULT_ANVIL_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

interface CliOptions {
  account?: string;
  sender?: string;
  privateKey?: string;
  anchorer?: string;
  rpcUrl: string;
  chainId: number;
  explorerBaseUrl: string;
  networkLabel: string;
  dryRun: boolean;
  verify: boolean;
}

function parseArgs(): CliOptions {
  const args = process.argv.slice(2);
  let rpcUrl = TESTNET_RPC;
  let chainId = 46630;
  let explorerBaseUrl = "https://explorer.testnet.chain.robinhood.com";
  let networkLabel = "Robinhood Chain Testnet (46630)";
  const options: CliOptions = {
    rpcUrl,
    chainId,
    explorerBaseUrl,
    networkLabel,
    dryRun: false,
    verify: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--mainnet") {
      rpcUrl = MAINNET_RPC;
      chainId = 4663;
      explorerBaseUrl = "https://robinhoodchain.blockscout.com";
      networkLabel = "Robinhood Chain Mainnet (4663)";
    } else if (arg === "--testnet") {
      rpcUrl = TESTNET_RPC;
      chainId = 46630;
      explorerBaseUrl = "https://explorer.testnet.chain.robinhood.com";
      networkLabel = "Robinhood Chain Testnet (46630)";
    } else if (arg === "--local") {
      rpcUrl = LOCAL_RPC;
      chainId = 31337;
      explorerBaseUrl = "";
      networkLabel = "Local Anvil (31337)";
    } else if (arg === "--rpc-url" && args[i + 1]) {
      rpcUrl = args[++i];
      networkLabel = `Custom RPC (${rpcUrl})`;
    } else if (arg === "--account" && args[i + 1]) {
      options.account = args[++i];
    } else if (arg === "--sender" && args[i + 1]) {
      options.sender = args[++i];
    } else if ((arg === "--private-key" || arg === "-k") && args[i + 1]) {
      options.privateKey = args[++i];
    } else if (arg === "--anchorer" && args[i + 1]) {
      options.anchorer = args[++i];
    } else if (arg === "--dry-run" || arg === "--simulate") {
      options.dryRun = true;
    } else if (arg === "--verify") {
      options.verify = true;
    }
  }

  options.rpcUrl = rpcUrl;
  options.chainId = chainId;
  options.explorerBaseUrl = explorerBaseUrl;
  options.networkLabel = networkLabel;
  options.anchorer = options.anchorer ?? process.env.ANAMNESIS_ANCHORER;
  options.privateKey =
    options.privateKey ?? process.env.DEPLOYER_PRIVATE_KEY ?? process.env.PRIVATE_KEY;
  options.sender = options.sender ?? process.env.DEPLOYER_ADDRESS ?? process.env.SENDER_ADDRESS;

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
    const formatted = (pk.startsWith("0x") ? pk : `0x${pk}`) as `0x${string}`;
    return privateKeyToAccount(formatted).address;
  } catch {
    return "";
  }
}

async function resolveAuth(options: CliOptions): Promise<{ authArgs: string[]; sender: string }> {
  if (options.dryRun) {
    const sender =
      options.sender ||
      (options.privateKey ? await deriveSenderFromPk(options.privateKey) : "") ||
      "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad";
    return { authArgs: ["--sender", sender], sender };
  }

  if (options.privateKey) {
    const formattedPk = options.privateKey.startsWith("0x")
      ? options.privateKey.toLowerCase()
      : `0x${options.privateKey.toLowerCase()}`;
    if (options.chainId === 4663 && formattedPk === DEFAULT_ANVIL_PK) {
      throw new Error("Forbidden default Anvil private key on Mainnet (4663).");
    }
    const derived = options.sender || (await deriveSenderFromPk(options.privateKey));
    return {
      authArgs: ["--private-key", options.privateKey, ...(derived ? ["--sender", derived] : [])],
      sender: derived || "From Private Key",
    };
  }

  if (options.account) {
    const sender = options.sender || (await askQuestion("Enter deployer sender address: "));
    if (!sender) {
      throw new Error("Deployer sender address (--sender) is required when using a keystore.");
    }
    return {
      authArgs: ["--account", options.account, "--sender", sender],
      sender,
    };
  }

  if (process.stdin.isTTY) {
    const defaultAccount = options.chainId === 4663 ? "deployer-mainnet" : "deployer-testnet";
    const accountName =
      (await askQuestion(`Foundry keystore name (default: ${defaultAccount}): `)) || defaultAccount;
    const sender =
      options.sender ||
      (await askQuestion(
        "Deployer address (default: 0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad): ",
      )) ||
      "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad";
    return { authArgs: ["--account", accountName, "--sender", sender], sender };
  }

  throw new Error("Specify --account <keystore> --sender <addr>, --private-key, or use --dry-run.");
}

async function runCommand(cmd: string, args: string[], cwd: string, env: Record<string, string>) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: "inherit", env });
    child.on("error", (err) => reject(err));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args[0]} exited with code ${code}`));
    });
  });
}

function readBroadcastDeployResult(chainId: number): {
  contractAddress?: string;
  txHash?: string;
} {
  const latestPath = join(
    contractsDir,
    "broadcast",
    "DeployAnamnesisAnchor.s.sol",
    String(chainId),
    "run-latest.json",
  );
  if (!existsSync(latestPath)) return {};
  try {
    const data = JSON.parse(readFileSync(latestPath, "utf8")) as {
      transactions?: Array<{
        transactionType?: string;
        contractName?: string;
        contractAddress?: string;
        hash?: string;
      }>;
    };
    const createTx = data.transactions?.find(
      (t) =>
        t.transactionType === "CREATE" ||
        t.contractName === "AnamnesisAnchor" ||
        Boolean(t.contractAddress),
    );
    return {
      contractAddress: createTx?.contractAddress,
      txHash: createTx?.hash,
    };
  } catch {
    return {};
  }
}

async function main() {
  const options = parseArgs();
  const { authArgs, sender } = await resolveAuth(options);

  console.log("\n==============================================================");
  console.log("  HEPH v1.6 AnamnesisAnchor Deployment");
  console.log("==============================================================");
  console.log("  Network:  ", options.networkLabel);
  console.log("  RPC:      ", options.rpcUrl);
  console.log(
    "  Mode:     ",
    options.dryRun ? "DRY-RUN SIMULATION (no tx broadcast)" : "LIVE BROADCAST",
  );
  console.log("  Sender:   ", sender);
  console.log("  Safe Ref: ", SAFE_MULTISIG_TREASURY);
  if (options.anchorer) console.log("  Anchorer: ", options.anchorer);
  console.log("==============================================================\n");

  const forgeArgs = [
    "script",
    "script/DeployAnamnesisAnchor.s.sol:DeployAnamnesisAnchor",
    "--rpc-url",
    options.rpcUrl,
    "-vvv",
    ...(options.dryRun ? [] : ["--broadcast"]),
    ...(options.verify ? ["--verify"] : []),
    ...authArgs,
  ];

  await runCommand("forge", forgeArgs, contractsDir, {
    ...process.env,
    ...(options.anchorer ? { ANAMNESIS_ANCHORER: options.anchorer } : {}),
  } as Record<string, string>);

  if (options.dryRun) {
    console.log("\n[Dry-Run Complete] Simulation succeeded cleanly. No on-chain transaction sent.");
    return;
  }

  console.log("\nSyncing AnamnesisAnchor ABI & address to @heph/shared...");
  await runCommand(
    "node",
    ["scripts/sync-contracts.mjs", "AnamnesisAnchor"],
    rootDir,
    process.env as Record<string, string>,
  );

  const deployed = readBroadcastDeployResult(options.chainId);
  console.log("\n==============================================================");
  console.log("  Deployment Summary");
  console.log("==============================================================");
  if (deployed.contractAddress) {
    console.log("  Contract Address:", deployed.contractAddress);
    if (options.explorerBaseUrl) {
      console.log(
        "  Explorer:        ",
        `${options.explorerBaseUrl}/address/${deployed.contractAddress}`,
      );
    }
  }
  if (deployed.txHash) {
    console.log("  Deploy Tx Hash:  ", deployed.txHash);
  }
  if (options.chainId === 4663) {
    console.log(
      "  Next Step (Safe):",
      `Execute setAnchorer(<anchorerAddress>, true) from Safe ${SAFE_MULTISIG_TREASURY}`,
    );
  }
  console.log("==============================================================\n");
}

main().catch((err) => {
  console.error("\n[Error] Deployment failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
