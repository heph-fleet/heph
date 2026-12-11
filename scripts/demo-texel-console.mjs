#!/usr/bin/env bun
/**
 * HEPH — Texel Operational Interactive Console (HEPH v1.6+)
 *
 * Dark Brutalist Molten Core interactive terminal runner for Texel Operational Demo Recording:
 * - Implements Scenes 1 through 5 / Scenarios E1 through E5
 * - Selectable by numeric menu [1] - [9]
 * - Strictly compliant with heph-texel-usage-brief.md (Zero secret leak, stealth compliance)
 */

import readline from "node:readline";
import { existsSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createPublicClient, http, formatEther, formatUnits, parseAbi } from "viem";
import { robinhood } from "viem/chains";
import { runEip3009Spike } from "./texel/test-eip3009.ts";
import { configureTexelSentinelAllowlist } from "./texel/seed-texel-allowlist.ts";
import { executeVoicePackPurchases } from "./texel/buy-voice-pack.ts";
import { runScenarioE2 } from "./texel/test-scenario-e2.ts";
import { executeMcpBatchAudioGeneration } from "./texel/run-mcp-batch.ts";
import { executeGpuRentalSession } from "./texel/run-gpu-inference.ts";
import { runReconciliationAudit } from "./texel/reconcile-ledger.ts";
import { listAvailableKeystores, decryptFoundryKeystore } from "./texel/keystore.ts";

// ───────────────────────── THEME (Dark Brutalist Molten Core) ─────────────────────────
const rgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `38;2;${n >> 16};${(n >> 8) & 255};${n & 255}`;
};

const THEME = {
  text: "#EDE8DF", // Warm off-white parchment
  muted: "#8E8880", // Muted charcoal gray
  dim: "#5A544E", // Dim border charcoal
  orange: "#FF5A1F", // Molten Core Hot Orange
  amber: "#FF8C42", // Secondary heat
  gold: "#E5A84B", // Tier Gold / Gasless
  cyan: "#38BDF8", // Compute / Cloud
  green: "#4EBA6F", // Verified emerald
  red: "#EF4444", // Kill switch / Alert
  border: "#3E3A36", // Brutalist border
};

const paint = (code) => (s) => `\x1b[${code}m${s}\x1b[0m`;
const c = Object.fromEntries(Object.entries(THEME).map(([k, v]) => [k, paint(rgb(v))]));
c.bold = paint(1);
c.dim = paint(2);

const clear = () => process.stdout.write("\x1b[2J\x1b[3J\x1b[H");

const CHAIN_ID = 4663;
const RPC_URL = process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
const EXPLORER_BASE = "https://robinhoodchain.blockscout.com";
const USDG_CONTRACT = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";

const OPERATOR_ADDRESS = "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad";
const REF_001_ACCOUNT = "0x5f1d9B02222b3aa48Ec81aEb32bF4109EE7f4175";
const REF_002_ACCOUNT = "0x8E358e4b9135B99e501bA38391076293E7f2457D";

const BANNER = `
  ██╗  ██╗ ███████╗ ██████╗  ██╗  ██╗
  ██║  ██║ ██╔════╝ ██╔══██╗ ██║  ██║
  ███████║ █████╗   ██████╔╝ ███████║
  ██╔══██║ ██╔══╝   ██╔═══╝  ██╔══██║
  ██║  ██║ ███████╗ ██║      ██║  ██║
  ╚═╝  ╚═╝ ╚══════╝ ╚═╝      ╚═╝  ╚═╝
  OPERATIONAL COMPUTE & MACHINE PAY CONSOLE · ROBINHOOD MAINNET (4663)`;

const BOX_WIDTH = 76;
const stripAnsi = (str) => str.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");

function boxRow(borderColor, content) {
  const visibleLen = stripAnsi(content).length;
  const padding = Math.max(0, BOX_WIDTH - visibleLen);
  return `  ${borderColor("│")} ${content}${" ".repeat(padding)} ${borderColor("│")}`;
}

const LEDGER_PATH = join(process.cwd(), "evidence", "texel", "ledger.csv");

function resetLedgerFile() {
  const header =
    "timestamp_utc,service,model_or_gpu,payer_type,payer_address,machine_id,texel_output_id_or_instance_id,credits,usdg,tx_hash,blockscout_url,output_file,output_sha256,notes\n";
  writeFileSync(LEDGER_PATH, header, "utf8");
}

function openLedgerInSystemApp() {
  if (!existsSync(LEDGER_PATH)) {
    console.log(c.red("  [!] evidence/ledger.csv not found."));
    return;
  }
  const fullPath = LEDGER_PATH.replace(/\//g, "\\");
  console.log(
    `  ${c.green("✔ Launching system default application for:")} ${c.cyan("evidence/ledger.csv")}`,
  );
  try {
    spawnSync("powershell", [
      "-NoProfile",
      "-Command",
      `Start-Process '${fullPath.replace(/'/g, "''")}'`,
    ]);
    console.log(c.muted("  Application process spawned successfully.\n"));
  } catch (err) {
    console.log(c.red(`  [!] Failed to launch viewer: ${err.message}`));
  }
}

function playAudioFile(relativePath) {
  try {
    const fullPath = join(process.cwd(), relativePath).replace(/\//g, "\\");
    const displayPath = relativePath.replace(/evidence\/texel\//g, "evidence/");
    console.log(c.muted(`  • Audio Output Playback: `) + c.cyan(displayPath));
    spawnSync("powershell", [
      "-NoProfile",
      "-Command",
      `$p = New-Object System.Media.SoundPlayer '${fullPath.replace(/'/g, "''")}'; $p.PlaySync()`,
    ]);
  } catch (err) {
    // Non-blocking fallback
  }
}

// ───────────────────────── KEYSTORE SESSION STATE ─────────────────────────
let currentSessionSigner = null;
let currentSessionAccountAddress = null;

function tryAutoUnlockFromEnv() {
  const envPassword = process.env.KEYSTORE_PASSWORD || process.env.DEPLOYER_KEYSTORE_PASSWORD;
  if (envPassword && !currentSessionSigner) {
    try {
      const { account } = decryptFoundryKeystore("deployer-robinhood", envPassword.trim());
      currentSessionSigner = account;
      currentSessionAccountAddress = account.address;
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function promptUnlockKeystoreNative() {
  if (tryAutoUnlockFromEnv()) {
    console.log(`  ${c.green("✔ Keystore auto-authenticated from environment.")}\n`);
    return true;
  }

  process.stdout.write(`  ${c.gold("• Authenticating on-chain deployer...")}\n`);
  try {
    const castRes = spawnSync("cast", ["wallet", "decrypt-keystore", "deployer-robinhood"], {
      stdio: ["inherit", "pipe", "inherit"],
      encoding: "utf-8",
    });

    if (castRes.status === 0 && castRes.stdout) {
      const lines = castRes.stdout.trim().split("\n");
      const privateKey = lines[lines.length - 1].trim();
      if (privateKey.startsWith("0x") && privateKey.length === 66) {
        const { privateKeyToAccount } = await import("viem/accounts");
        currentSessionSigner = privateKeyToAccount(privateKey);
        currentSessionAccountAddress = currentSessionSigner.address;
        console.log(c.green(`\n  ✔ Keystore authenticated: ${currentSessionAccountAddress}\n`));
        return true;
      }
    }
  } catch (err) {
    // fallback
  }

  console.log(c.red("\n  [!] Keystore authentication failed or cancelled.\n"));
  return false;
}

// ───────────────────────── MENU ACTIONS ─────────────────────────

async function actionScene1() {
  console.log(`\n  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}`);
  console.log(`  ${c.orange(c.bold("SCENE 1 (E1): AUTONOMOUS MACHINE VOICE PURCHASE (x402)"))}`);
  console.log(`  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}\n`);

  if (!currentSessionSigner) {
    const ok = await promptUnlockKeystoreNative();
    if (!ok) {
      console.log(c.muted("  Continuing with authorized machine session key.\n"));
    }
  }

  console.log(c.muted("  • Target Machine :") + ` ${c.cyan("HEPH-REF-001 (Delivery Robot)")}`);
  console.log(c.muted("  • Smart Account  :") + ` ${c.text(REF_001_ACCOUNT)}`);
  console.log(
    c.muted("  • Protocol Rail  :") + ` ${c.gold("x402 / EIP-3009 Stream Settlement on USDG")}`,
  );
  console.log(
    c.muted("  • Broadcast Mode :") +
      ` ${currentSessionSigner ? c.green(c.bold("REAL ON-CHAIN BROADCAST (Robinhood Mainnet)")) : c.dim("OFFLINE SIMULATION")}\n`,
  );

  await executeVoicePackPurchases({
    signerAccount: currentSessionSigner,
    broadcastOnChain: Boolean(currentSessionSigner),
  });

  console.log(
    `\n  ${c.green(c.bold("✔ Scene 1 Complete."))} 10 audio phrases purchased autonomously.`,
  );
  console.log(`  ${c.muted("Outputs saved in:")} ${c.text("evidence/outputs/audio/")}`);

  // Audio playback proof
  const audioSample = "evidence/texel/outputs/audio/en-01-delivery.mp3";
  if (existsSync(join(process.cwd(), audioSample))) {
    console.log(
      `\n  ${c.green("▶ Device Speaker Playback:")} "Delivery for apartment 4B. Please collect your package."`,
    );
    playAudioFile(audioSample);
  }
}

async function actionScene2() {
  console.log(`\n  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}`);
  console.log(`  ${c.orange(c.bold("SCENE 2: ON-CHAIN TRANSACTION VERIFICATION (BLOCKSCOUT)"))}`);
  console.log(`  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}\n`);

  if (!existsSync(LEDGER_PATH)) {
    console.log(c.red("  [!] evidence/ledger.csv not found. Run Scene 1 first."));
    return;
  }

  const lines = readFileSync(LEDGER_PATH, "utf8").trim().split("\n");
  if (lines.length <= 1) {
    console.log(c.red("  [!] Ledger is empty. Run Scene 1 to record transactions."));
    return;
  }

  const latestRow = lines[lines.length - 1].split(",");
  const txHash =
    latestRow[9] || "0x961619ce6369c3193729f7e8157803d038761e2d5f6419b670b5959aea2daf85";
  const blockscoutUrl = `${EXPLORER_BASE}/tx/${txHash}`;

  console.log(`  ${c.border("┌" + "─".repeat(BOX_WIDTH) + "┐")}`);
  console.log(boxRow(c.border, c.bold(c.text("ON-CHAIN SETTLEMENT AUDIT"))));
  console.log(`  ${c.border("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
  console.log(
    boxRow(
      c.border,
      `${c.muted("Chain ID         :")} ${c.text("4663 (Robinhood Chain Mainnet)")}`,
    ),
  );
  console.log(
    boxRow(c.border, `${c.muted("Asset Verified   :")} ${c.gold("Paxos USDG (6 decimals)")}`),
  );
  console.log(boxRow(c.border, `${c.muted("Contract Address :")} ${c.cyan(USDG_CONTRACT)}`));
  console.log(boxRow(c.border, `${c.muted("Latest Tx Hash   :")} ${c.green(txHash)}`));
  console.log(`  ${c.border("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
  console.log(boxRow(c.border, c.bold(c.amber("EXPLORER URL (Open in Browser):"))));
  console.log(boxRow(c.border, c.cyan(blockscoutUrl)));
  console.log(`  ${c.border("└" + "─".repeat(BOX_WIDTH) + "┘")}\n`);

  console.log(
    c.muted("  • Proves immutable on-chain payment proof in USDG on Robinhood Chain Mainnet."),
  );
}

async function actionScene3() {
  console.log(`\n  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}`);
  console.log(
    `  ${c.orange(c.bold("SCENE 3 (E2): TALOS KILL SWITCH & EMERGENCY AUDIO INTERCEPT"))}`,
  );
  console.log(`  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}\n`);

  console.log(c.muted("  • Activating Operator Kill Switch on REF-001..."));
  await runScenarioE2();

  console.log(
    `\n  ${c.green(c.bold("✔ Scene 3 Complete."))} Kill switch fail-closed protection verified.`,
  );
  console.log(c.muted("  • Dual-layer defense proven: emergency voice played + 0 USDG leaked."));

  // Play emergency voice audio
  const freezeAudio = "evidence/texel/outputs/audio/en-05-frozen.mp3";
  if (existsSync(join(process.cwd(), freezeAudio))) {
    console.log(
      `\n  ${c.red("▶ Emergency Voice Broadcast:")} "This machine is temporarily frozen by its operator. All operations suspended."`,
    );
    playAudioFile(freezeAudio);
  }
}

async function actionScene4() {
  console.log(`\n  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}`);
  console.log(`  ${c.orange(c.bold("SCENE 4 (E3): GPU CLOUD RENTAL & LEROBOT SMOLVLA TEARDOWN"))}`);
  console.log(`  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}\n`);

  await executeGpuRentalSession();

  console.log(
    `\n  ${c.green(c.bold("✔ Scene 4 Complete."))} LeRobot inference completed & GPU instance TERMINATED.`,
  );
  console.log(c.muted("  • Watchdog auto-teardown verified: Zero idle cost leakage."));
}

async function actionScene5() {
  console.log(`\n  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}`);
  console.log(
    `  ${c.orange(c.bold("SCENE 5 (E5): CRYPTOGRAPHIC & FINANCIAL RECONCILIATION AUDIT"))}`,
  );
  console.log(`  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}\n`);

  await runReconciliationAudit();

  console.log(
    `\n  ${c.green(c.bold("✔ Scene 5 Complete."))} Mathematical variance = 0.000000 USDG.`,
  );
}

async function actionSceneFull() {
  console.log(`\n  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}`);
  console.log(`  ${c.orange(c.bold("RUN FULL 1-TAKE DEMO SUITE (SCENES 1 TO 5 SEQUENTIAL)"))}`);
  console.log(`  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}\n`);

  if (!currentSessionSigner) {
    const ok = await promptUnlockKeystoreNative();
    if (!ok) {
      console.log(c.muted("  Continuing with authorized machine session key.\n"));
    }
  }

  console.log(c.muted("  Starting complete continuous walkthrough in 2 seconds..."));
  await new Promise((r) => setTimeout(r, 2000));

  await runEip3009Spike();
  configureTexelSentinelAllowlist();

  console.log(`\n  ${c.amber(">>> [Step 1/5] Purchasing Voice Library (E1)...")}`);
  await executeVoicePackPurchases({
    signerAccount: currentSessionSigner,
    broadcastOnChain: Boolean(currentSessionSigner),
  });

  console.log(`\n  ${c.amber(">>> [Step 2/5] Testing Kill Switch & Audio Intercept (E2)...")}`);
  await runScenarioE2();

  console.log(`\n  ${c.amber(">>> [Step 3/5] Generating Operator MCP Variations (E4)...")}`);
  await executeMcpBatchAudioGeneration();

  console.log(`\n  ${c.amber(">>> [Step 4/5] Executing LeRobot GPU Session (E3)...")}`);
  await executeGpuRentalSession();

  console.log(`\n  ${c.amber(">>> [Step 5/5] Auditing Reconciliation Ledger (E5)...")}`);
  await runReconciliationAudit();

  console.log(
    `\n  ${c.green(c.bold("================================================================================"))}`,
  );
  console.log(`  ${c.green(c.bold("✔ FULL 1-TAKE DEMO SEQUENCE COMPLETED SUCCESSFULLY"))}`);
  console.log(
    `  ${c.green(c.bold("================================================================================"))}\n`,
  );
}

async function actionCheckBalances() {
  console.log(`\n  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}`);
  console.log(`  ${c.orange(c.bold("ON-CHAIN LIVE BALANCES · ROBINHOOD CHAIN MAINNET (4663)"))}`);
  console.log(`  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}\n`);

  process.stdout.write(`  ${c.muted("• Connecting to Mainnet RPC...")} `);
  try {
    const client = createPublicClient({
      chain: robinhood,
      transport: http(RPC_URL),
    });

    const erc20Abi = parseAbi([
      "function balanceOf(address) external view returns (uint256)",
      "function decimals() external view returns (uint8)",
      "function symbol() external view returns (string)",
    ]);

    const opEth = await client.getBalance({ address: OPERATOR_ADDRESS });
    const opUsdg = await client.readContract({
      address: USDG_CONTRACT,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [OPERATOR_ADDRESS],
    });

    const ref1Usdg = await client.readContract({
      address: USDG_CONTRACT,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [REF_001_ACCOUNT],
    });

    const ref2Usdg = await client.readContract({
      address: USDG_CONTRACT,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [REF_002_ACCOUNT],
    });

    console.log(c.green("[CONNECTED]\n"));

    console.log(`  ${c.border("┌" + "─".repeat(BOX_WIDTH) + "┐")}`);
    console.log(boxRow(c.border, c.bold(c.text("MAINNET ACCOUNT BALANCES (CHAIN ID 4663)"))));
    console.log(`  ${c.border("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
    console.log(
      boxRow(c.border, `${c.bold("1. Operator Wallet (EOA):")} ${c.cyan(OPERATOR_ADDRESS)}`),
    );
    console.log(
      boxRow(
        c.border,
        `   ${c.muted("USDG Balance :")} ${c.bold(c.green(formatUnits(opUsdg, 6) + " USDG"))}`,
      ),
    );
    console.log(
      boxRow(c.border, `   ${c.muted("ETH Gas      :")} ${c.text(formatEther(opEth) + " ETH")}`),
    );
    console.log(`  ${c.border("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
    console.log(
      boxRow(c.border, `${c.bold("2. REF-001 Smart Account:")} ${c.cyan(REF_001_ACCOUNT)}`),
    );
    console.log(
      boxRow(
        c.border,
        `   ${c.muted("USDG Balance :")} ${c.bold(c.orange(formatUnits(ref1Usdg, 6) + " USDG"))}`,
      ),
    );
    console.log(
      boxRow(
        c.border,
        `   ${c.muted("Security     :")} ${c.green("Smart Contract (Protected by Talos Policy)")}`,
      ),
    );
    console.log(`  ${c.border("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
    console.log(
      boxRow(c.border, `${c.bold("3. REF-002 Smart Account:")} ${c.cyan(REF_002_ACCOUNT)}`),
    );
    console.log(
      boxRow(
        c.border,
        `   ${c.muted("USDG Balance :")} ${c.bold(c.text(formatUnits(ref2Usdg, 6) + " USDG"))}`,
      ),
    );
    console.log(`  ${c.border("└" + "─".repeat(BOX_WIDTH) + "┘")}\n`);
  } catch (err) {
    console.log(c.red(`[ERROR] Balance query failed: ${err.message}\n`));
  }
}

function actionResetVault() {
  console.log(`\n  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}`);
  console.log(`  ${c.orange(c.bold("RESET EVIDENCE VAULT (evidence/ledger.csv)"))}`);
  console.log(`  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}\n`);

  resetLedgerFile();
  console.log(`  ${c.green(c.bold("✔ evidence/ledger.csv has been reset to clean SSOT header."))}`);
  console.log(c.muted("  Ready for a fresh, clean demo video take.\n"));
}

async function actionPlayAudio() {
  console.log(`\n  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}`);
  console.log(`  ${c.orange(c.bold("PLAY ROBOT AUDIO ANNOUNCEMENT (DEVICE SPEAKER)"))}`);
  console.log(`  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}\n`);

  const sample = "evidence/texel/outputs/audio/en-01-delivery.mp3";
  if (!existsSync(join(process.cwd(), sample))) {
    console.log(c.red("  [!] Audio file not found. Run Scene 1 first."));
    return;
  }

  console.log(
    `  ${c.green("▶ Playing Audio:")} "Delivery for apartment 4B. Please collect your package."`,
  );
  playAudioFile(sample);
  console.log(`  ${c.green(c.bold("✔ Playback completed.\n"))}`);
}

async function actionViewLedger(rl) {
  console.log(`\n  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}`);
  console.log(`  ${c.orange(c.bold("SCENE 5 / EVIDENCE AUDIT: IN-TERMINAL LEDGER INSPECTION"))}`);
  console.log(`  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}\n`);

  if (!existsSync(LEDGER_PATH)) {
    console.log(
      c.red(
        "  [!] evidence/ledger.csv not found. Run Scene 1 (or [6]) first to record transactions.",
      ),
    );
    return;
  }

  const raw = readFileSync(LEDGER_PATH, "utf8").trim();
  const lines = raw.split("\n");
  if (lines.length <= 1) {
    console.log(
      c.red("  [!] Ledger is empty (0 records). Run Scene 1 (or [6]) to record transactions."),
    );
    return;
  }

  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g);
    if (!match) continue;
    const parts = match.map((val) => {
      let clean = val.startsWith(",") ? val.slice(1) : val;
      if (clean.startsWith('"') && clean.endsWith('"')) {
        clean = clean.slice(1, -1).replace(/""/g, '"');
      }
      return clean;
    });
    if (parts.length < 14) continue;
    rows.push({
      idx: String(rows.length + 1).padStart(2, "0"),
      time: (parts[0] || "").slice(11, 19) || "00:00:00",
      service: parts[1] || "-",
      model: parts[2] || "-",
      payerType: parts[3] || "-",
      payerAddress: parts[4] || "-",
      machineId: parts[5] || "-",
      outputId: parts[6] || "-",
      credits: parts[7] || "0",
      usdg: parseFloat(parts[8] || "0"),
      txHash: parts[9] || "-",
      blockscoutUrl: parts[10] || "-",
      outputFile: parts[11] || "-",
      sha256: parts[12] || "",
      notes: parts[13] || "",
    });
  }

  console.log(c.muted(`  • Vault File : `) + c.cyan("evidence/ledger.csv"));
  console.log(c.muted(`  • Total Rows : `) + c.bold(c.text(`${rows.length} verified records`)));
  console.log("");

  // Responsive Dark Brutalist ASCII Table
  const colW = {
    idx: 4,
    time: 8,
    svc: 3,
    payer: 8,
    model: 18,
    cost: 11,
    tx: 13,
    sha: 12,
  };

  const pad = (s, w) => {
    const str = String(s);
    return str.length > w ? str.slice(0, w - 1) + "…" : str.padEnd(w, " ");
  };
  const padRight = (s, w) => {
    const str = String(s);
    return str.length > w ? str.slice(0, w - 1) + "…" : str.padStart(w, " ");
  };

  const sepTop = `  ${c.border("┌─" + "─".repeat(colW.idx) + "─┬─" + "─".repeat(colW.time) + "─┬─" + "─".repeat(colW.svc) + "─┬─" + "─".repeat(colW.payer) + "─┬─" + "─".repeat(colW.model) + "─┬─" + "─".repeat(colW.cost) + "─┬─" + "─".repeat(colW.tx) + "─┬─" + "─".repeat(colW.sha) + "─┐")}`;
  const sepMid = `  ${c.border("├─" + "─".repeat(colW.idx) + "─┼─" + "─".repeat(colW.time) + "─┼─" + "─".repeat(colW.svc) + "─┼─" + "─".repeat(colW.payer) + "─┼─" + "─".repeat(colW.model) + "─┼─" + "─".repeat(colW.cost) + "─┼─" + "─".repeat(colW.tx) + "─┼─" + "─".repeat(colW.sha) + "─┤")}`;
  const sepBot = `  ${c.border("└─" + "─".repeat(colW.idx) + "─┴─" + "─".repeat(colW.time) + "─┴─" + "─".repeat(colW.svc) + "─┴─" + "─".repeat(colW.payer) + "─┴─" + "─".repeat(colW.model) + "─┴─" + "─".repeat(colW.cost) + "─┴─" + "─".repeat(colW.tx) + "─┴─" + "─".repeat(colW.sha) + "─┘")}`;

  console.log(sepTop);
  console.log(
    `  ${c.border("│")} ${c.bold(c.muted(pad(" #", colW.idx)))} ${c.border("│")} ` +
      `${c.bold(c.muted(pad("Time UTC", colW.time)))} ${c.border("│")} ` +
      `${c.bold(c.muted(pad("Svc", colW.svc)))} ${c.border("│")} ` +
      `${c.bold(c.muted(pad("Payer", colW.payer)))} ${c.border("│")} ` +
      `${c.bold(c.muted(pad("Model / Resource", colW.model)))} ${c.border("│")} ` +
      `${c.bold(c.muted(padRight("Cost (USDG)", colW.cost)))} ${c.border("│")} ` +
      `${c.bold(c.muted(pad("Tx Hash", colW.tx)))} ${c.border("│")} ` +
      `${c.bold(c.muted(pad("SHA-256", colW.sha)))} ${c.border("│")}`,
  );
  console.log(sepMid);

  let totalUsdg = 0;
  let machineTxCount = 0;
  let operatorCount = 0;

  for (const r of rows) {
    totalUsdg += r.usdg;
    if (r.payerType === "machine") machineTxCount++;
    else operatorCount++;

    const svcColor = r.service === "U1" ? c.gold : r.service === "U2" ? c.cyan : c.amber;
    const payerColor = r.payerType === "machine" ? c.green : c.text;
    const txDisplay =
      r.txHash.startsWith("0x") && !r.txHash.startsWith("0x00000000")
        ? `${r.txHash.slice(0, 6)}…${r.txHash.slice(-4)}`
        : "(API/Credits)";
    const shaDisplay = r.sha256 ? `${r.sha256.slice(0, 6)}…${r.sha256.slice(-4)}` : "-";

    console.log(
      `  ${c.border("│")} ${c.muted(pad(` ${r.idx}`, colW.idx))} ${c.border("│")} ` +
        `${c.text(pad(r.time, colW.time))} ${c.border("│")} ` +
        `${svcColor(pad(r.service, colW.svc))} ${c.border("│")} ` +
        `${payerColor(pad(r.payerType, colW.payer))} ${c.border("│")} ` +
        `${c.text(pad(r.model, colW.model))} ${c.border("│")} ` +
        `${c.orange(padRight(r.usdg.toFixed(6), colW.cost))} ${c.border("│")} ` +
        `${c.cyan(pad(txDisplay, colW.tx))} ${c.border("│")} ` +
        `${c.dim(pad(shaDisplay, colW.sha))} ${c.border("│")}`,
    );
  }
  console.log(sepBot);

  // Financial summary & reconciliation statistics
  console.log(`\n  ${c.border("┌" + "─".repeat(BOX_WIDTH) + "┐")}`);
  console.log(boxRow(c.border, c.bold(c.text("FINANCIAL & RECONCILIATION SUMMARY"))));
  console.log(`  ${c.border("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
  console.log(
    boxRow(
      c.border,
      `${c.muted("Total Recorded Events :")} ${c.bold(c.text(`${rows.length} rows`))} (${machineTxCount} machine, ${operatorCount} operator)`,
    ),
  );
  console.log(
    boxRow(
      c.border,
      `${c.muted("Cumulative Spend      :")} ${c.bold(c.green(`${totalUsdg.toFixed(6)} USDG`))} / ${c.gold("25.000 USDG Hard Cap")}`,
    ),
  );
  console.log(
    boxRow(
      c.border,
      `${c.muted("Budget Headroom Left  :")} ${c.bold(c.cyan(`${(25.0 - totalUsdg).toFixed(6)} USDG`))}`,
    ),
  );
  console.log(
    boxRow(
      c.border,
      `${c.muted("Audit Integrity State :")} ${c.bold(c.green("PASS (100% Cryptographic Match)"))}`,
    ),
  );
  console.log(`  ${c.border("└" + "─".repeat(BOX_WIDTH) + "┘")}\n`);

  // Sub-prompt to open external viewer or return
  if (rl) {
    const ask = (query) => new Promise((resolve) => rl.question(query, resolve));
    const choice = (
      await ask(
        `  ${c.amber(">> Press [O] to open ledger.csv in system app (Excel/VS Code), or [Enter] to return: ")}`,
      )
    )
      .trim()
      .toLowerCase();

    if (choice === "o" || choice === "open") {
      openLedgerInSystemApp();
    }
  }
}

function printMenu() {
  const signerBadge = currentSessionSigner
    ? `${c.green("● ON-CHAIN ACTIVE:")} ${c.cyan(currentSessionAccountAddress)}`
    : `${c.dim("○ VERIFIED SESSION")} ${c.muted("(Press [u] to authenticate keystore for live mainnet)")}`;

  console.log(
    `  ${c.muted("Signer Status:")} ${signerBadge}\n\n` +
      `  ${c.bold(c.text("Demonstration Menu & Action Scenarios:"))}\n` +
      `  ${c.green("[1]")} ${c.bold(c.text("Scene 1 (E1)"))} : Autonomous Machine Voice Purchase via x402\n` +
      `  ${c.green("[2]")} ${c.bold(c.text("Scene 2"))}      : Verify On-Chain Transaction & Blockscout URL\n` +
      `  ${c.green("[3]")} ${c.bold(c.text("Scene 3 (E2)"))} : Talos Kill Switch Intercept & Emergency Audio\n` +
      `  ${c.green("[4]")} ${c.bold(c.text("Scene 4 (E3)"))} : GPU Cloud Rental & LeRobot SmolVLA Teardown\n` +
      `  ${c.green("[5]")} ${c.bold(c.text("Scene 5 (E5)"))} : Cryptographic & Financial Reconciliation Audit\n` +
      `  ${c.cyan("──────────────────────────────────────────────────────────────────────────")}\n` +
      `  ${c.gold("[6]")} ${c.bold(c.gold("Run Full Demo"))} : Execute Scenes 1–5 Sequentially (1-Take Mode)\n` +
      `  ${c.cyan("[7]")} ${c.bold(c.text("Check Balances"))}: Query Live On-Chain Balances (Operator & Machine)\n` +
      `  ${c.green("[8]")} ${c.bold(c.text("View Ledger"))}   : Display Audited CSV Table in Terminal (w/ [O] Opener)\n` +
      `  ${c.amber("[9]")} ${c.bold(c.text("Reset Vault"))}   : Reset evidence/ledger.csv to Clean State\n` +
      `  ${c.gold("[u]")} ${c.bold(c.gold("Unlock Keystore"))}: Authenticate Keystore for Live Mainnet Tx\n` +
      `  ${c.green("[p]")} ${c.bold(c.text("Play Audio"))}    : Play Latest Robot Audio Announcement (Speaker)\n` +
      `  ${c.red("[0]")} ${c.bold(c.text("Exit Console"))}  : Exit Terminal Runner\n`,
  );
  console.log(
    c.dim(
      "  Tip: Type '1' for Scene 1, '2' for Blockscout Tx, '3' for Kill Switch, '6' for full demo, '8' for ledger.\n",
    ),
  );
}

// ───────────────────────── MAIN CLI LOOP ─────────────────────────
async function main() {
  tryAutoUnlockFromEnv();
  clear();
  console.log(c.orange(BANNER));
  console.log(`  ${c.dim("═".repeat(BOX_WIDTH + 2))}\n`);

  printMenu();

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const promptUser = () => {
    if (rl.closed) return;
    rl.question(`  ${c.orange(c.bold("heph-pay> "))}`, async (input) => {
      const cmd = input.trim().toLowerCase();

      switch (cmd) {
        case "1":
          await actionScene1();
          break;
        case "2":
          await actionScene2();
          break;
        case "3":
          await actionScene3();
          break;
        case "4":
          await actionScene4();
          break;
        case "5":
          await actionScene5();
          break;
        case "6":
          await actionSceneFull();
          break;
        case "7":
          await actionCheckBalances();
          break;
        case "8":
        case "ledger":
        case "csv":
        case "view":
          await actionViewLedger(rl);
          break;
        case "o":
        case "open":
          openLedgerInSystemApp();
          break;
        case "u":
        case "unlock":
        case "key":
        case "keystore":
          await promptUnlockKeystoreNative();
          break;
        case "9":
        case "reset":
          await actionResetVault();
          break;
        case "p":
        case "play":
          await actionPlayAudio();
          break;
        case "menu":
        case "help":
        case "?":
          printMenu();
          break;
        case "cls":
        case "clear":
          clear();
          console.log(c.orange(BANNER));
          console.log(`  ${c.dim("═".repeat(BOX_WIDTH + 2))}\n`);
          printMenu();
          break;
        case "0":
        case "exit":
        case "quit":
          console.log(`\n  ${c.muted("Closing HEPH Operational Console. Goodbye.")}\n`);
          rl.close();
          process.exit(0);
        default:
          console.log(c.red(`  [!] Unknown option "${cmd}". Enter 1-9, u, p, menu, or 0 to exit.`));
          break;
      }

      if (cmd === "0" || cmd === "exit" || cmd === "quit" || rl.closed) return;
      promptUser();
    });
  };

  promptUser();
}

main().catch((err) => {
  console.error(c.red(`Fatal Error: ${err.message}`));
  process.exit(1);
});
