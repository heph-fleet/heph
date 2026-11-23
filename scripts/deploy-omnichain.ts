import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as readline from "node:readline";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const contractsDir = join(rootDir, "contracts");

// SSOT Network Configurations
const NETWORKS = {
  mainnet: {
    name: "Mainnet",
    safeMultisig: "0x883A333986124fBF2A66D9a2780a8B185a370D00",
    src: {
      chainId: 4663,
      eid: 30416,
      name: "Robinhood Chain Mainnet",
      rpcUrl: "https://rpc.mainnet.chain.robinhood.com",
      endpoint: "0x6F475642a6e85809B1c36Fa62763669b1b48DD5B",
      registry: "0x45a173603b6b71b307ccf709bd0fb0723f715b31",
    },
    dst: {
      chainId: 42161,
      eid: 30110,
      name: "Arbitrum One",
      rpcUrl: "https://arb1.arbitrum.io/rpc",
      endpoint: "0x1a44076050125825900e736c501f859c50fE728c",
    },
  },
  testnet: {
    name: "Testnet",
    safeMultisig: "0x883A333986124fBF2A66D9a2780a8B185a370D00",
    src: {
      chainId: 46630,
      eid: 40300,
      name: "Robinhood Chain Testnet",
      rpcUrl: "https://rpc.testnet.chain.robinhood.com",
      endpoint: "0x6EDCE65403992e310A62460808c4b910D972f10f",
      registry: "0xb34eb2a65881a80e583de8912b8ca2735ceb44c4",
    },
    dst: {
      chainId: 421614,
      eid: 40231,
      name: "Arbitrum Sepolia",
      rpcUrl: "https://sepolia-rollup.arbitrum.io/rpc",
      endpoint: "0x6EDCE65403992e310A62460808c4b910D972f10f",
    },
  },
} as const;

interface CliOptions {
  network: "mainnet" | "testnet";
  account?: string;
  sender?: string;
  privateKey?: string;
  dryRun: boolean;
  skipSafeTransfer: boolean;
}

function parseArgs(): CliOptions {
  const args = process.argv.slice(2);
  const options: CliOptions = {
    network: "mainnet",
    dryRun: false,
    skipSafeTransfer: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--network" && args[i + 1]) {
      options.network = args[++i] === "testnet" ? "testnet" : "mainnet";
    } else if (arg === "--account" && args[i + 1]) {
      options.account = args[++i];
    } else if (arg === "--sender" && args[i + 1]) {
      options.sender = args[++i];
    } else if ((arg === "--private-key" || arg === "-k") && args[i + 1]) {
      options.privateKey = args[++i];
    } else if (arg === "--dry-run") {
      options.dryRun = true;
    } else if (arg === "--skip-safe-transfer") {
      options.skipSafeTransfer = true;
    }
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
      options.sender || (await askQuestion("Enter deployer sender wallet address (--sender): "));
    if (!sender) throw new Error("Sender address required when using keystore.");
    return {
      authArgs: ["--account", options.account, "--sender", sender],
      sender,
    };
  }

  if (process.stdin.isTTY) {
    console.log("\n=======================================================");
    console.log(`  HEPH Omnichain Deployment — ${options.network.toUpperCase()}`);
    console.log("=======================================================");
    console.log("Authentication Options:");
    console.log("  [1] Enter Private Key directly (practical)");
    console.log("  [2] Foundry Keystore (--account)");
    console.log("=======================================================\n");

    const choice = (await askQuestion("Choice [1/2] (default: 1): ")) || "1";
    if (choice === "1") {
      const pk = await askQuestion("Enter Deployer Private Key (0x...): ");
      if (!pk) throw new Error("Private key must not be empty.");
      const sender = await deriveSenderFromPk(pk);
      return {
        authArgs: ["--private-key", pk, ...(sender ? ["--sender", sender] : [])],
        sender: sender || "From Private Key",
      };
    } else {
      const accountName =
        (await askQuestion("Keystore name (e.g. deployer-mainnet): ")) || "deployer-mainnet";
      const senderAddr = await askQuestion("Wallet address (--sender 0x...): ");
      if (!senderAddr) throw new Error("Sender address required with keystore.");
      return {
        authArgs: ["--account", accountName, "--sender", senderAddr],
        sender: senderAddr,
      };
    }
  }

  throw new Error("Missing authentication credentials (--private-key or --account).");
}

async function deriveSenderFromPk(pk: string): Promise<string> {
  try {
    const { privateKeyToAccount } = await import("viem/accounts");
    const formattedPk = (pk.startsWith("0x") ? pk : `0x${pk}`) as `0x${string}`;
    return privateKeyToAccount(formattedPk).address;
  } catch {
    return "";
  }
}

async function runForgeScript(
  scriptTarget: string,
  authArgs: string[],
  rpcUrl: string,
  dryRun: boolean,
  envOverrides: Record<string, string> = {},
): Promise<void> {
  const args = [
    "script",
    scriptTarget,
    "--rpc-url",
    rpcUrl,
    ...(dryRun ? [] : ["--broadcast"]),
    "-vvv",
    ...authArgs,
  ];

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

    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`forge script failed with exit code ${code}`));
    });
  });
}

function extractContractAddress(chainId: number, contractName: string): string | null {
  const runLatestPath = join(
    contractsDir,
    "broadcast",
    "DeployOmnichainPassport.s.sol",
    String(chainId),
    "run-latest.json",
  );
  if (!existsSync(runLatestPath)) return null;

  try {
    const data = JSON.parse(readFileSync(runLatestPath, "utf-8"));
    const transactions = data.transactions || [];
    for (const tx of transactions) {
      if (tx.contractName === contractName && tx.contractAddress) {
        return tx.contractAddress;
      }
    }
  } catch (err) {
    console.warn(`Could not parse broadcast run-latest.json: ${err}`);
  }
  return null;
}

async function main() {
  const options = parseArgs();
  const net = NETWORKS[options.network];

  console.log("\n=======================================================");
  console.log(`  HEPH Omnichain Machine Passport Deployment           `);
  console.log(`  Target Network:   ${net.name.toUpperCase()}         `);
  console.log(`  Source Chain:     ${net.src.name} (EID: ${net.src.eid})`);
  console.log(`  Destination Chain:${net.dst.name} (EID: ${net.dst.eid})`);
  console.log(`  Mode:             ${options.dryRun ? "SIMULATION (DRY RUN)" : "LIVE BROADCAST"}`);
  console.log("=======================================================\n");

  const { authArgs, sender } = await resolveAuth(options);
  console.log(`Deployer Address: ${sender}\n`);

  // Step 1: Deploy Broadcaster on Source Chain
  console.log("▶ [Step 1/5] Deploying PassportBroadcaster on Source Chain...");
  await runForgeScript(
    "script/DeployOmnichainPassport.s.sol:DeployOmnichainPassport",
    authArgs,
    net.src.rpcUrl,
    options.dryRun,
    {
      ACTION: "deploy-broadcaster",
      DEPLOYER_ADDRESS: sender,
      INITIAL_OWNER: sender,
      LZ_ENDPOINT_ADDRESS: net.src.endpoint,
      MACHINE_REGISTRY_ADDRESS: net.src.registry,
      SAFE_MULTISIG_ADDRESS: net.safeMultisig,
    },
  );

  let broadcasterAddress = extractContractAddress(net.src.chainId, "PassportBroadcaster");
  if (!broadcasterAddress && !options.dryRun) {
    broadcasterAddress = await askQuestion("Enter deployed PassportBroadcaster address: ");
  }
  console.log(`✔ Broadcaster Address: ${broadcasterAddress || "simulated"}\n`);

  // Step 2: Deploy Mirror on Destination Chain
  console.log("▶ [Step 2/5] Deploying PassportMirror on Destination Chain...");
  await runForgeScript(
    "script/DeployOmnichainPassport.s.sol:DeployOmnichainPassport",
    authArgs,
    net.dst.rpcUrl,
    options.dryRun,
    {
      ACTION: "deploy-mirror",
      DEPLOYER_ADDRESS: sender,
      INITIAL_OWNER: sender,
      LZ_ENDPOINT_ADDRESS: net.dst.endpoint,
      SAFE_MULTISIG_ADDRESS: net.safeMultisig,
      STALENESS_LIMIT: "86400", // 24 hours
    },
  );

  let mirrorAddress = extractContractAddress(net.dst.chainId, "PassportMirror");
  if (!mirrorAddress && !options.dryRun) {
    mirrorAddress = await askQuestion("Enter deployed PassportMirror address: ");
  }
  console.log(`✔ Mirror Address: ${mirrorAddress || "simulated"}\n`);

  if (!options.dryRun && broadcasterAddress && mirrorAddress) {
    // Step 3: Wire Broadcaster Peer
    console.log("▶ [Step 3/5] Wiring Broadcaster Peer (Robinhood -> Arbitrum)...");
    await runForgeScript(
      "script/DeployOmnichainPassport.s.sol:DeployOmnichainPassport",
      authArgs,
      net.src.rpcUrl,
      false,
      {
        ACTION: "wire-broadcaster",
        DEPLOYER_ADDRESS: sender,
        BROADCASTER_ADDRESS: broadcasterAddress,
        PEER_ADDRESS: mirrorAddress,
        PEER_EID: String(net.dst.eid),
      },
    );

    // Step 4: Wire Mirror Peer
    console.log("▶ [Step 4/5] Wiring Mirror Peer (Arbitrum -> Robinhood)...");
    await runForgeScript(
      "script/DeployOmnichainPassport.s.sol:DeployOmnichainPassport",
      authArgs,
      net.dst.rpcUrl,
      false,
      {
        ACTION: "wire-mirror",
        DEPLOYER_ADDRESS: sender,
        MIRROR_ADDRESS: mirrorAddress,
        PEER_ADDRESS: broadcasterAddress,
        PEER_EID: String(net.src.eid),
      },
    );

    // Step 5: Safe Multisig Ownership Handover
    if (!options.skipSafeTransfer) {
      console.log("▶ [Step 5/5] Transferring ownership to Safe Multisig...");
      await runForgeScript(
        "script/DeployOmnichainPassport.s.sol:DeployOmnichainPassport",
        authArgs,
        net.src.rpcUrl,
        false,
        {
          ACTION: "transfer-broadcaster-to-safe",
          DEPLOYER_ADDRESS: sender,
          BROADCASTER_ADDRESS: broadcasterAddress,
          SAFE_MULTISIG_ADDRESS: net.safeMultisig,
        },
      );

      await runForgeScript(
        "script/DeployOmnichainPassport.s.sol:DeployOmnichainPassport",
        authArgs,
        net.dst.rpcUrl,
        false,
        {
          ACTION: "transfer-mirror-to-safe",
          DEPLOYER_ADDRESS: sender,
          MIRROR_ADDRESS: mirrorAddress,
          SAFE_MULTISIG_ADDRESS: net.safeMultisig,
        },
      );
      console.log(`✔ Ownership transferred to Safe Multisig: ${net.safeMultisig}\n`);
    } else {
      console.log("ℹ Skipping Safe Multisig handover (--skip-safe-transfer active).\n");
    }

    // Sync contracts
    console.log("▶ Syncing contract ABIs & addresses to @heph/shared...");
    await new Promise<void>((resolve, reject) => {
      const child = spawn("node", ["scripts/sync-contracts.mjs"], {
        cwd: rootDir,
        stdio: "inherit",
        shell: true,
      });
      child.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`sync-contracts failed with code ${code}`));
      });
    });
  }

  console.log("\n=======================================================");
  console.log("  ✅ Omnichain Machine Passport Deployment Complete!   ");
  console.log("=======================================================\n");
}

main().catch((err) => {
  console.error("\n[Error] Deployment failed:", err.message);
  process.exit(1);
});
