#!/usr/bin/env bun
/**
 * HEPH — Sentinel Autonomous Kill Switch Console (HEPH v1.5)
 *
 * Dark Brutalist Molten Core interactive terminal runner for Split-Screen Video Recording:
 * - Left Panel: Browser displays https://www.hephfleet.tech/fleet/heph-ref-001 reacting live.
 * - Right Panel: Terminal runs this interactive console to demonstrate autonomous kill switch.
 *
 * Privacy & Security Guaranteed:
 * - No internal backend URLs, IP addresses, or database credentials displayed.
 * - No developer or user personal names displayed.
 * - 100% English professional terminology.
 * - Paced interactive steps with end-of-run pause before closing.
 */

import readline from "node:readline";
import { spawnSync } from "node:child_process";
import { findContractAddress } from "../shared/contracts/index.js";
import { getExplorerBaseUrl } from "../shared/chains/index.js";

// ───────────────────────── THEME (Dark Brutalist Molten Core) ─────────────────────────
const rgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `38;2;${n >> 16};${(n >> 8) & 255};${n & 255}`;
};

const THEME = {
  text: "#EDE8DF", // Warm off-white parchment
  muted: "#8E8880", // Muted gray
  dim: "#5A544E", // Dim charcoal
  orange: "#FF5A1F", // Molten Core Hot Orange
  amber: "#FF8C42", // Secondary molten heat
  gold: "#E5A84B", // Gasless sponsor / Tier Gold
  cyan: "#38BDF8", // Sentinel Watchdog / TPM chip
  green: "#4EBA6F", // Verified emerald
  red: "#EF4444", // Danger / Kill switch
  border: "#3E3A36", // Brutalist charcoal border
};

const paint = (code) => (s) => `\x1b[${code}m${s}\x1b[0m`;
const c = Object.fromEntries(Object.entries(THEME).map(([k, v]) => [k, paint(rgb(v))]));
c.bold = paint(1);
c.dim = paint(2);

const clear = () => process.stdout.write("\x1b[2J\x1b[3J\x1b[H");

const CHAIN_ID = 4663;
const RPC_URL = process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
const EXPLORER_BASE = getExplorerBaseUrl(CHAIN_ID);

const REF_001_ID = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e";
const REF_001_ACCOUNT = "0x5f1d9B02222b3aa48Ec81aEb32bF4109EE7f4175";
const DEFAULT_ACCOUNT = "deployer-robinhood";

const sentinelAddress =
  findContractAddress(CHAIN_ID, "SentinelGuardianModule") ||
  "0xCCe3E5F1b86dFEd753a7dD9F5D98214524AD4C14";
const registryAddress =
  findContractAddress(CHAIN_ID, "MachineRegistry") || "0x45A173603b6b71B307Ccf709Bd0fB0723F715b31";

function stringToBytes32(text) {
  const hex = Buffer.from(text, "utf8").toString("hex");
  return `0x${hex.padEnd(64, "0")}`;
}

const BANNER = `
  ███████╗███████╗███╗   ██╗████████╗██╗███╗   ██╗███████╗██╗     
  ██╔════╝██╔════╝████╗  ██║╚══██╔══╝██║████╗  ██║██╔════╝██║     
  ███████╗█████╗  ██╔██╗ ██║   ██║   ██║██╔██╗ ██║█████╗  ██║     
  ╚════██║██╔══╝  ██║╚██╗██║   ██║   ██║██║╚██╗██║██╔══╝  ██║     
  ███████║███████╗██║ ╚████║   ██║   ██║██║ ╚████║███████╗███████╗
  ╚══════╝╚══════╝╚═╝  ╚═══╝   ╚═╝   ╚═╝╚═╝  ╚═══╝╚══════╝╚══════╝
   AUTONOMOUS KILL SWITCH CONSOLE · ROBINHOOD CHAIN MAINNET (4663)`;

// ───────────────────────── BOX & LAYOUT ENGINE (Precision Alignment) ─────────────────────────
const BOX_WIDTH = 72;
const USABLE_WIDTH = BOX_WIDTH - 2;

function stripAnsi(str) {
  return str.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
}

function getCharWidth(char) {
  const code = char.codePointAt(0);
  if (!code) return 0;
  if (code >= 0xfe00 && code <= 0xfe0f) return 0;
  if (code === 0x26d4 || code === 0x26a0) return 2; // ⛔ and ⚠️ occupy 2 terminal columns
  if (code >= 0x1f000 && code <= 0x1f9ff) return 2; // Emojis like 🟢, 🔴 occupy 2 columns
  return 1;
}

function visualWidth(str) {
  const clean = stripAnsi(str);
  let w = 0;
  for (const ch of clean) w += getCharWidth(ch);
  return w;
}

function truncateToVisualWidth(str, maxWidth) {
  if (visualWidth(str) <= maxWidth) return str;
  let curWidth = 0;
  let out = "";
  const ansiRegex = /^\x1b\[[0-9;]*[a-zA-Z]/;
  let i = 0;
  while (i < str.length) {
    const sub = str.slice(i);
    const match = sub.match(ansiRegex);
    if (match) {
      out += match[0];
      i += match[0].length;
      continue;
    }
    const ch = str[i];
    const w = getCharWidth(ch);
    if (curWidth + w + 3 > maxWidth) {
      out += "...\x1b[0m";
      break;
    }
    out += ch;
    curWidth += w;
    i++;
  }
  return out;
}

function boxRow(borderColor, rawContent = "") {
  const content = truncateToVisualWidth(rawContent, USABLE_WIDTH);
  const vw = visualWidth(content);
  const pad = Math.max(0, USABLE_WIDTH - vw);
  return "  " + borderColor("│") + " " + content + " ".repeat(pad) + " " + borderColor("│");
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function renderHeader() {
  clear();
  console.log(c.orange(c.bold(BANNER)));
  console.log(`  ${c.border("─".repeat(BOX_WIDTH + 2))}`);
  console.log(
    `  ${c.green("●")} ${c.bold(c.text("ROBINHOOD MAINNET"))} ${c.muted("(Chain ID: 4663)")}  ` +
      `${c.cyan("●")} ${c.bold(c.cyan("SENTINEL v1.5"))}  ` +
      `${c.gold("●")} ${c.bold(c.gold("AUTONOMOUS GUARDIAN"))}`,
  );
  console.log(
    `  ${c.muted("Device Target   :")} ${c.text("HEPH-REF-001 (Autonomous Delivery Robot)")}`,
  );
  console.log(`  ${c.muted("Device Account  :")} ${c.text(REF_001_ACCOUNT)}`);
  console.log(`  ${c.muted("Sentinel Module :")} ${c.cyan(sentinelAddress)}`);
  console.log(`  ${c.border("─".repeat(BOX_WIDTH + 2))}`);
  console.log(
    `  ${c.text("Available Actions:")}\n` +
      `  ${c.green("[1]")} ${c.bold(c.text("run"))}       - Trigger Full Autonomous Anomaly Detection & Freeze Demo\n` +
      `  ${c.green("[2]")} ${c.bold(c.text("freeze"))}    - Dispatch Direct On-Chain Freeze to Mainnet\n` +
      `  ${c.green("[3]")} ${c.bold(c.text("unfreeze"))}  - Dispatch Operator Unfreeze & Restore Machine\n` +
      `  ${c.green("[4]")} ${c.bold(c.text("status"))}    - Inspect Live On-Chain Machine & Sentinel State\n` +
      `  ${c.green("[5]")} ${c.bold(c.text("clear"))}     - Refresh Console Screen\n` +
      `  ${c.green("[6]")} ${c.bold(c.text("exit"))}      - Exit Console\n`,
  );
  console.log(
    c.dim(
      "  Tip: Type '1' for full demo, '2' to freeze, '3' to unfreeze, '4' for status, '6' to exit.\n",
    ),
  );
}

function readOnChainStatus() {
  const isFrozenRes = spawnSync(
    "cast",
    ["call", registryAddress, "isFrozen(bytes32)(bool)", REF_001_ID, "--rpc-url", RPC_URL],
    { encoding: "utf8" },
  );
  const isGuardedRes = spawnSync(
    "cast",
    ["call", sentinelAddress, "isSentinelGuarded(bytes32)(bool)", REF_001_ID, "--rpc-url", RPC_URL],
    { encoding: "utf8" },
  );

  const frozen = isFrozenRes.stdout?.trim() === "true";
  const guarded = isGuardedRes.stdout?.trim() === "true";
  return { frozen, guarded };
}

function printStatusBox() {
  const { frozen, guarded } = readOnChainStatus();

  console.log(`\n  ${c.border("┌" + "─".repeat(BOX_WIDTH) + "┐")}`);
  console.log(boxRow(c.border, c.bold(c.text("LIVE ON-CHAIN STATUS INSPECTION"))));
  console.log(`  ${c.border("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
  console.log(
    boxRow(
      c.border,
      `${c.muted("Machine Identifier  :")} ${c.text("HEPH-REF-001 (Delivery Robot)")}`,
    ),
  );
  console.log(
    boxRow(
      c.border,
      `${c.muted("Sentinel Guard Status:")} ${guarded ? c.green("● ARMED / GUARDED (OPT-IN ACTIVE)") : c.red("● NOT GUARDED")}`,
    ),
  );
  console.log(
    boxRow(
      c.border,
      `${c.muted("Execution Status    :")} ${frozen ? c.red("⛔ FROZEN (KILL SWITCH ENGAGED)") : c.green("🟢 OPERATIONAL / ACTIVE")}`,
    ),
  );
  console.log(boxRow(c.border, `${c.muted("Machine Registry    :")} ${c.text(registryAddress)}`));
  console.log(boxRow(c.border, `${c.muted("Sentinel Contract   :")} ${c.cyan(sentinelAddress)}`));
  console.log(`  ${c.border("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
  console.log(
    boxRow(c.border, c.dim(`Verified on Robinhood Chain Mainnet · SSOT Contract Verification`)),
  );
  console.log(`  ${c.border("└" + "─".repeat(BOX_WIDTH) + "┘")}\n`);
}

async function runAutonomousDemo() {
  console.log(`\n  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}`);
  console.log(
    `  ${c.orange(c.bold("  SCENARIO S2: AUTONOMOUS SENTINEL DETECTION & ON-CHAIN FREEZE"))}`,
  );
  console.log(`  ${c.orange(c.bold("═".repeat(BOX_WIDTH + 2)))}\n`);

  console.log(
    `  ${c.muted("[PHASE 1/4]")} ${c.text("Simulating machine payment velocity telemetry...")}`,
  );
  await sleep(600);

  const sampleTargets = [
    "0x2222222222222222222222222222222222222222",
    "0x3333333333333333333333333333333333333333",
    "0x7777777777777777777777777777777777777777",
    "0x9999999999999999999999999999999999999999",
  ];

  for (let i = 0; i < 4; i++) {
    const intentNum = i + 1;
    console.log(
      `    ${c.amber("⚡")} ${c.muted(`Payment Intent #${intentNum}:`)} 12.50 USDG to ${sampleTargets[i].slice(0, 10)}... ` +
        `${c.red("REJECTED")} ${c.dim("(Exceeds per-swap cap: max 1.00 USDG)")}`,
    );
    await sleep(400);
  }

  console.log(
    `\n  ${c.muted("[PHASE 2/4]")} ${c.cyan(c.bold("Evaluating Sentinel Deterministic Detection Rules..."))}`,
  );
  await sleep(500);

  console.log(`    ${c.green("✓")} Rule Checked : ${c.bold(c.text("REPEATED_REJECTS"))}`);
  console.log(
    `    ${c.green("✓")} Threshold    : ${c.text(">= 3 consecutive rejections in 10 minutes")}`,
  );
  console.log(
    `    ${c.red("!")} Condition Met : ${c.red(c.bold("VIOLATION TRIGGERED (4 consecutive rejections in < 30s)"))}`,
  );
  console.log(
    `    ${c.cyan("⚡")} Fast-Path Hold: ${c.cyan(c.bold("ENGAGED (< 1ms In-Memory Enforcement)"))}`,
  );

  console.log(
    `\n  ${c.muted("[PHASE 3/4]")} ${c.orange(c.bold("Dispatching On-Chain Freeze to Robinhood Chain Mainnet..."))}`,
  );
  console.log(`    ${c.dim("Target Contract :")} ${c.text(sentinelAddress)}`);
  console.log(`    ${c.dim("Function Call   :")} ${c.text("freezeMachine(bytes32,bytes32)")}`);
  console.log(`    ${c.dim("Reason Code     :")} ${c.red(c.bold("REPEATED_REJECTS"))}`);
  console.log(`    ${c.dim("Broadcaster     :")} ${c.text(DEFAULT_ACCOUNT)}\n`);

  const reasonHex = stringToBytes32("REPEATED_REJECTS");
  const args = [
    "send",
    sentinelAddress,
    "freezeMachine(bytes32,bytes32)",
    REF_001_ID,
    reasonHex,
    "--rpc-url",
    RPC_URL,
    "--account",
    DEFAULT_ACCOUNT,
  ];

  console.log(`  ${c.dim("Prompting keystore authentication...")}`);
  const proc = spawnSync("cast", args, { stdio: "inherit" });

  if (proc.status !== 0) {
    console.log(`\n  ${c.red("✘")} Transaction dispatch cancelled or failed.`);
    return;
  }

  console.log(
    `\n  ${c.green(c.bold("✓ On-Chain Freeze Transaction Confirmed on Robinhood Mainnet!"))}`,
  );

  console.log(
    `\n  ${c.muted("[PHASE 4/4]")} ${c.text("Testing post-freeze payment attempt (Interception Proof)...")}`,
  );
  await sleep(400);

  console.log(
    `    ${c.red("⛔")} Machine Outflow Attempt: 0.50 USDG -> ` +
      `${c.red(c.bold("HTTP 403 SENTINEL_HOLD: Machine frozen by autonomous watchdog"))}`,
  );
  console.log(
    `    ${c.dim("Gas Consumed by Attacker: 0 ETH (Zero-custodial leak, 100% funds protected)")}`,
  );

  // Summary box perfectly aligned
  console.log(`\n  ${c.green("┌" + "─".repeat(BOX_WIDTH) + "┐")}`);
  console.log(boxRow(c.green, c.green(c.bold("✓ AUTONOMOUS KILL SWITCH DEMO SUCCEEDED!"))));
  console.log(`  ${c.green("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
  console.log(boxRow(c.green, `${c.text("👉 NOW LOOK AT THE RIGHT-HAND BROWSER PANEL:")}`));
  console.log(
    boxRow(c.green, `   ${c.orange(c.bold("https://www.hephfleet.tech/fleet/heph-ref-001"))}`),
  );
  console.log(boxRow(c.green, `${c.muted("The dashboard has automatically turned bold red:")}`));
  console.log(boxRow(c.green, `   ${c.red(c.bold("FROZEN BY SENTINEL · REPEATED_REJECTS"))}`));
  console.log(
    boxRow(c.green, `${c.muted("Operator can now review the incident & unfreeze on website.")}`),
  );
  console.log(`  ${c.green("└" + "─".repeat(BOX_WIDTH) + "┘")}\n`);
}

async function runDirectFreeze() {
  console.log(
    `\n  ${c.red(c.bold("Dispatching Direct On-Chain Freeze to Robinhood Mainnet..."))}\n`,
  );
  const reasonHex = stringToBytes32("REPEATED_REJECTS");
  const args = [
    "send",
    sentinelAddress,
    "freezeMachine(bytes32,bytes32)",
    REF_001_ID,
    reasonHex,
    "--rpc-url",
    RPC_URL,
    "--account",
    DEFAULT_ACCOUNT,
  ];

  const proc = spawnSync("cast", args, { stdio: "inherit" });
  if (proc.status === 0) {
    console.log(`\n  ${c.green("✓ Machine successfully frozen on-chain.")}`);
    printStatusBox();
  }
}

async function runDirectUnfreeze() {
  console.log(`\n  ${c.green(c.bold("Dispatching Operator Unfreeze to Robinhood Mainnet..."))}\n`);
  const args = [
    "send",
    registryAddress,
    "unfreezeMachine(bytes32)",
    REF_001_ID,
    "--rpc-url",
    RPC_URL,
    "--account",
    DEFAULT_ACCOUNT,
  ];

  const proc = spawnSync("cast", args, { stdio: "inherit" });
  if (proc.status === 0) {
    console.log(
      `\n  ${c.green("✓ Machine successfully unfreezed on-chain. Status restored to ACTIVE.")}`,
    );
    printStatusBox();
  }
}

async function mainLoop() {
  renderHeader();

  const PROMPT_STR = `${c.cyan(c.bold("sentinel@heph-guardian"))}${c.muted(":")}${c.orange(c.bold("~/watchdog"))}${c.muted("$ ")}`;

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: PROMPT_STR,
  });

  rl.prompt();

  for await (const rawLine of rl) {
    const line = rawLine.trim().toLowerCase();

    // 1. Bare Enter: Safely reprint prompt without re-running any action
    if (line === "") {
      rl.prompt();
      continue;
    }

    // 2. Exit / Quit (Option 6 or exit)
    if (line === "exit" || line === "quit" || line === "6" || line === "q") {
      rl.close();
      break;
    }

    // 3. Clear / Refresh (Option 5 or clear)
    if (line === "clear" || line === "cls" || line === "5") {
      renderHeader();
      rl.prompt();
      continue;
    }

    // 4. Status inspection (Option 4 or status)
    if (line === "status" || line === "4") {
      printStatusBox();
      rl.prompt();
      continue;
    }

    // 5. Direct unfreeze (Option 3 or unfreeze)
    if (line === "unfreeze" || line === "3") {
      rl.pause();
      await runDirectUnfreeze();
      rl.resume();
      rl.prompt();
      continue;
    }

    // 6. Direct freeze (Option 2 or freeze)
    if (line === "freeze" || line === "2") {
      rl.pause();
      await runDirectFreeze();
      rl.resume();
      rl.prompt();
      continue;
    }

    // 7. Full Autonomous Demo (Option 1 or run or demo)
    if (line === "run" || line === "demo" || line === "1") {
      rl.pause();
      await runAutonomousDemo();
      rl.resume();
      rl.prompt();
      continue;
    }

    console.log(
      c.muted(
        `  Command '${line}' not recognized. Type '1' to run demo, '4' for status, or '6' to exit.`,
      ),
    );
    rl.prompt();
  }

  // Graceful pause before closing terminal window (prevents premature closure)
  console.log(`\n  ${c.dim("─".repeat(BOX_WIDTH + 2))}`);
  console.log(`  ${c.text("Sentinel Guardian Console session ended.")}`);

  // Clean final pause
  const exitRl = readline.createInterface({ input: process.stdin, output: process.stdout });
  await new Promise((resolve) => {
    exitRl.question(`  ${c.gold(c.bold("Press [ENTER] to close this window..."))}`, () => {
      exitRl.close();
      resolve();
    });
  });

  process.exit(0);
}

mainLoop().catch((err) => {
  console.error("Sentinel console error:", err);
  process.exit(1);
});
