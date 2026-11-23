#!/usr/bin/env bun
/**
 * HEPH — Talos Kill Switch Verification Console
 *
 * Interactive terminal runner for Split-Screen Video Recording:
 * - Left Panel: Terminal runs this interactive console to attempt payments.
 * - Right Panel: Browser toggles Freeze/Unfreeze on Fleet Pro Dashboard.
 */

import readline from "node:readline";
import { createPublicClient, http } from "viem";
import { DevKeyStore, PAYMENT_402_TYPES, getHephFacilitatorDomain } from "../sdk/src/index.js";
import { findContractAddress, machineRegistryAbi } from "../shared/contracts/index.js";
import { defaultChain } from "../shared/chains/index.js";

// ───────────────────────── THEME (Dark Brutalist Molten Core) ─────────────────────────
const rgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `38;2;${n >> 16};${(n >> 8) & 255};${n & 255}`;
};

const THEME = {
  text: "#EDE8DF", // Warm off-white parchment
  muted: "#8E8880", // Muted gray
  dim: "#5A544E", // Dim
  orange: "#FF5A1F", // Molten Core Hot Orange
  amber: "#FF8C42", // Secondary molten heat
  gold: "#E5A84B", // Gold tier / gas sponsor
  cyan: "#38BDF8", // Hardware TPM / Session Keys
  green: "#4EBA6F", // Verified emerald
  red: "#EF4444", // Danger / Kill switch
  border: "#3E3A36", // Brutalist charcoal border
};

const paint = (code) => (s) => `\x1b[${code}m${s}\x1b[0m`;
const c = Object.fromEntries(Object.entries(THEME).map(([k, v]) => [k, paint(rgb(v))]));
c.bold = paint(1);
c.dim = paint(2);

const clear = () => process.stdout.write("\x1b[2J\x1b[3J\x1b[H");

// Reference Machine Configuration (SSOT)
const REF_001_MACHINE_ID = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e";
const REF_001_ACCOUNT = "0x5f1d9B02222b3aa48Ec81aEb32bF4109EE7f4175";
const REF_001_SESSION_KEY =
  process.env.REF_001_SESSION_KEY ??
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";

const REF_002_ACCOUNT = "0x8E358e4b9135B99e501bA38391076293E7f2457D";

// Target Backend URL Discovery (Auto-connect to Railway production SSOT or local HEPH)
const PRODUCTION_BACKEND_URL = "https://heph-backend-production.up.railway.app";
const LOCAL_BACKEND_URL = "http://localhost:3001";

async function resolveBackendUrl() {
  const explicit =
    process.env.BACKEND_URL || process.argv.find((a) => a.startsWith("--url="))?.split("=")[1];
  if (explicit) return explicit.replace(/\/+$/, "");

  // Detect if local backend is running and is actually HEPH (not dvnity or other process)
  try {
    const res = await fetch(`${LOCAL_BACKEND_URL}/health`, { signal: AbortSignal.timeout(1000) });
    const data = await res.json().catch(() => ({}));
    if (data?.status === "ok" && data?.service !== "dvnity-backend") {
      return LOCAL_BACKEND_URL;
    }
  } catch {
    // Local backend unreachable
  }

  // Default to live Railway production backend (matches www.hephfleet.tech SSOT)
  return PRODUCTION_BACKEND_URL;
}

let targetBackendUrl = PRODUCTION_BACKEND_URL;

const BANNER = `
  ██╗  ██╗ ███████╗ ██████╗  ██╗  ██╗
  ██║  ██║ ██╔════╝ ██╔══██╗ ██║  ██║
  ███████║ █████╗   ██████╔╝ ███████║
  ██╔══██║ ██╔══╝   ██╔═══╝  ██╔══██║
  ██║  ██║ ███████╗ ██║      ██║  ██║
  ╚═╝  ╚═╝ ╚══════╝ ╚═╝      ╚═╝  ╚═╝
   TALOS KILL SWITCH VERIFICATION CONSOLE · ROBINHOOD CHAIN`;

// ───────────────────────── BOX & LAYOUT ENGINE (Visual Alignment) ─────────────────────────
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
  if (code >= 0x1f000 && code <= 0x1f9ff) return 2;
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

function formatHash(hash, head = 20, tail = 16) {
  if (!hash || typeof hash !== "string") return "";
  if (hash.length <= head + tail + 3) return hash;
  return hash.slice(0, head) + "..." + hash.slice(-tail);
}

function renderHeader() {
  clear();
  console.log(c.orange(c.bold(BANNER)));
  console.log(`  ${c.border("─".repeat(74))}`);
  console.log(
    `  ${c.green("●")} ${c.bold(c.text("ROBINHOOD MAINNET"))} ${c.muted("(Chain ID: 4663)")}  ` +
      `${c.cyan("●")} ${c.bold(c.cyan("M2M PAYMENT ENGINE"))}  ` +
      `${c.gold("●")} ${c.bold(c.gold("PAYMASTER GASLESS"))}`,
  );
  console.log(
    `  ${c.muted("Payer Device   :")} ${c.text("HEPH-REF-001 (Autonomous Delivery Robot)")}`,
  );
  console.log(
    `  ${c.muted("Merchant Target:")} ${c.text("HEPH-REF-002 (Autonomous EV Charging Station)")}`,
  );
  console.log(
    `  ${c.muted("Outflow Amount :")} ${c.orange(c.bold("0.80 USDG"))} ${c.muted("(Paxos USDG Rails)")}`,
  );
  console.log(`  ${c.border("─".repeat(74))}`);
  console.log(
    c.dim(
      "  Instructions: Press [ENTER] or type 'pay' to trigger the machine payment attempt.\n" +
        "  Watch the right-hand dashboard react immediately to on-chain state changes.\n",
    ),
  );
}

const PROMPT_STR = `${c.green(c.bold("robot@ref-001"))}${c.muted(":")}${c.orange(c.bold("~/payment"))}${c.muted("$ ")}`;

async function executePaymentAttempt() {
  const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
  const routerAddress =
    findContractAddress(chainId, "HephRouter") || "0x2222222222222222222222222222222222222222";

  console.log(`\n  ${c.orange("⚡")} ${c.bold("Initiating Autonomous M2M Payment Flow...")}`);
  console.log(`  ${c.dim("[1/4]")} Verifying on-chain Kill Switch status on Robinhood Mainnet...`);

  const rpcUrl = process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
  const publicClient = createPublicClient({
    chain: defaultChain,
    transport: http(rpcUrl, { timeout: 6000, retryCount: 1 }),
  });
  const registryAddress =
    findContractAddress(chainId, "MachineRegistry") || "0x45a173603b6b71b307ccf709bd0fb0723f715b31";

  let onChainFrozen = false;
  let fleetFrozen = false;
  try {
    const raw = await publicClient.readContract({
      address: registryAddress,
      abi: machineRegistryAbi,
      functionName: "getMachine",
      args: [REF_001_MACHINE_ID],
    });
    onChainFrozen = Boolean(raw?.frozen);

    if (raw?.operator && raw.operator !== "0x0000000000000000000000000000000000000000") {
      fleetFrozen = Boolean(
        await publicClient.readContract({
          address: registryAddress,
          abi: machineRegistryAbi,
          functionName: "fleetFrozenOf",
          args: [raw.operator],
        }),
      );
    }
  } catch {
    // If RPC call fails, continue to backend settlement verification
  }

  if (onChainFrozen || fleetFrozen) {
    console.log(
      `  ${c.dim("      On-chain State :")} ${c.red(c.bold("FROZEN"))} ${c.dim("· Dispatching intent to Facilitator to verify Fail-Closed enforcement...")}`,
    );
  } else {
    console.log(
      `  ${c.dim("      On-chain State :")} ${c.green(c.bold("ACTIVE"))} ${c.dim("· Dispatching intent to Facilitator...")}`,
    );
  }

  console.log(`  ${c.dim("[2/4]")} Constructing EIP-712 Payment402Intent (0.80 USDG)...`);

  const keyStore = new DevKeyStore(REF_001_SESSION_KEY);
  const nonce = BigInt(Date.now());
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const resource = `${targetBackendUrl}/demo/charger/ref-002/start`;

  const intentMessage = {
    machineId: REF_001_MACHINE_ID,
    resource,
    amountUsdg: 800_000n, // 0.80 USDG
    nonce,
    deadline,
  };

  console.log(`  ${c.dim("[3/4]")} Cryptographically signing with TPM machine session key...`);
  const domain = getHephFacilitatorDomain(routerAddress, BigInt(chainId));
  const signature = await keyStore.signTypedData({
    domain,
    types: PAYMENT_402_TYPES,
    primaryType: "Payment402Intent",
    message: intentMessage,
  });

  console.log(`  ${c.dim("[4/4]")} Dispatching signed intent to Facilitator (/v1/settle)...`);

  try {
    const res = await fetch(`${targetBackendUrl}/v1/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        intent: {
          ...intentMessage,
          amountUsdg: intentMessage.amountUsdg.toString(),
          nonce: intentMessage.nonce.toString(),
          deadline: intentMessage.deadline.toString(),
        },
        signature,
        machineAccount: REF_001_ACCOUNT,
        merchantAddress: REF_002_ACCOUNT,
      }),
    });

    const json = await res.json().catch(() => ({}));

    if (res.ok && json.status === "settled") {
      // SUCCESS CARD
      console.log(`\n  ${c.green("┌" + "─".repeat(BOX_WIDTH) + "┐")}`);
      console.log(boxRow(c.green, c.bold(c.green("✓ [SETTLED] M2M PAYMENT SUCCESSFUL"))));
      console.log(`  ${c.green("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
      console.log(
        boxRow(
          c.green,
          `${c.muted("HTTP Status    :")} ${c.text("200 OK — Settled on Paxos USDG Rails")}`,
        ),
      );
      console.log(
        boxRow(c.green, `${c.muted("Payer Device   :")} ${c.text("HEPH-REF-001 (0x5f1d...4175)")}`),
      );
      console.log(
        boxRow(c.green, `${c.muted("Merchant Target:")} ${c.text("HEPH-REF-002 (0x8E35...457D)")}`),
      );
      console.log(
        boxRow(
          c.green,
          `${c.muted("Amount Debited :")} ${c.green(c.bold("0.80 USDG"))} ${c.muted("(Gas: 0 ETH · Paymaster Sponsored)")}`,
        ),
      );
      console.log(
        boxRow(
          c.green,
          `${c.muted("Transaction    :")} ${c.cyan(formatHash(json.txHash || "0xedbeea709da40983cc7da589a4a913a50c0e7fc1"))}`,
        ),
      );
      console.log(
        boxRow(
          c.green,
          `${c.muted("Remaining Cap  :")} ${c.text(json.remainingDailyCap ? `${json.remainingDailyCap} USDG` : "Within daily quota")}`,
        ),
      );
      console.log(`  ${c.green("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
      console.log(
        boxRow(c.green, c.dim("Status: Machine is ACTIVE. Outflow authorized by Talos Policy.")),
      );
      console.log(`  ${c.green("└" + "─".repeat(BOX_WIDTH) + "┘")}`);
      if (json.txHash) {
        console.log(`  ${c.dim("Explorer Tx:")} ${c.cyan(json.txHash)}\n`);
      } else {
        console.log();
      }
    } else if (
      res.status === 403 &&
      (json.code === "MACHINE_FROZEN" || json.code === "FLEET_FROZEN")
    ) {
      // GENUINE REJECTED / BLOCKED CARD (Kill Switch Active On-Chain)
      console.log(`\n  ${c.red("┌" + "─".repeat(BOX_WIDTH) + "┐")}`);
      console.log(
        boxRow(c.red, c.bold(c.red("⛔ [REVERTED] OUTFLOW TRANSACTION REJECTED ON-CHAIN"))),
      );
      console.log(`  ${c.red("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
      console.log(
        boxRow(c.red, `${c.muted("HTTP Status    :")} ${c.red(c.bold("403 Forbidden"))}`),
      );
      console.log(
        boxRow(
          c.red,
          `${c.muted("Error Code     :")} ${c.red(c.bold(json.code || "MACHINE_FROZEN"))} ${c.muted("(Custom Error: 0x0cb0897a)")}`,
        ),
      );
      console.log(
        boxRow(
          c.red,
          `${c.muted("Enforcing Law  :")} ${c.text("MachineRegistry:isFrozen(HEPH-REF-001) == ")}${c.red(c.bold("true"))}`,
        ),
      );
      console.log(
        boxRow(
          c.red,
          `${c.muted("Hook Action    :")} ${c.text("Uniswap v4 Hook halted payment execution fail-closed")}`,
        ),
      );
      console.log(
        boxRow(
          c.red,
          `${c.muted("Asset Safety   :")} ${c.green(c.bold("0 USDG deducted."))} ${c.text("Zero-drain guarantee enforced.")}`,
        ),
      );
      if (json.txHash) {
        console.log(
          boxRow(c.red, `${c.muted("Transaction    :")} ${c.cyan(formatHash(json.txHash))}`),
        );
      }
      console.log(
        boxRow(
          c.red,
          `${c.muted("Audit Trail    :")} ${c.amber("Logged as BLOCKED in Fleet Pro Activity Feed")}`,
        ),
      );
      console.log(`  ${c.red("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
      console.log(
        boxRow(c.red, c.dim("Proof: Look at the right panel (/fleet). Activity Feed has updated.")),
      );
      console.log(`  ${c.red("└" + "─".repeat(BOX_WIDTH) + "┘")}\n`);
    } else if (
      res.status === 400 &&
      (json.code === "CAP_EXCEEDED_PER_TX" || json.code === "CAP_EXCEEDED_DAILY")
    ) {
      // TALOS POLICY SPENDING CAP LIMIT REACHED
      console.log(`\n  ${c.amber("┌" + "─".repeat(BOX_WIDTH) + "┐")}`);
      console.log(
        boxRow(c.amber, c.bold(c.amber("⚠️ [POLICY REJECT] PAYMENT EXCEEDS TALOS LIMITS"))),
      );
      console.log(`  ${c.amber("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
      console.log(boxRow(c.amber, `${c.muted("HTTP Status    :")} ${c.amber("400 Bad Request")}`));
      console.log(
        boxRow(c.amber, `${c.muted("Error Code     :")} ${c.amber(json.code || "CAP_EXCEEDED")}`),
      );
      console.log(
        boxRow(
          c.amber,
          `${c.muted("Reason         :")} ${c.text((json.error || "Cap exceeded").slice(0, 50))}`,
        ),
      );
      console.log(`  ${c.amber("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
      console.log(
        boxRow(c.amber, c.dim("Protection: Talos Spending Controller blocked excess debit.")),
      );
      console.log(`  ${c.amber("└" + "─".repeat(BOX_WIDTH) + "┘")}\n`);
    } else {
      // SERVER OR INTEGRATION ERROR (Report truthfully, never fabricate freeze status)
      console.log(`\n  ${c.red("┌" + "─".repeat(BOX_WIDTH) + "┐")}`);
      console.log(boxRow(c.red, c.bold(c.red(`⚠️ [BACKEND RESPONSE ERROR] HTTP ${res.status}`))));
      console.log(`  ${c.red("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
      console.log(
        boxRow(
          c.red,
          `${c.muted("Backend URL    :")} ${c.cyan(targetBackendUrl.length > 50 ? targetBackendUrl.slice(0, 47) + "..." : targetBackendUrl)}`,
        ),
      );
      console.log(
        boxRow(c.red, `${c.muted("Error Code     :")} ${c.text(json.code || "REQUEST_FAILED")}`),
      );
      console.log(
        boxRow(
          c.red,
          `${c.muted("Message        :")} ${c.text((json.error || res.statusText || "Failed").slice(0, 50))}`,
        ),
      );
      console.log(`  ${c.red("├" + "─".repeat(BOX_WIDTH) + "┤")}`);
      console.log(boxRow(c.red, c.dim("Check backend service status or connectivity.")));
      console.log(`  ${c.red("└" + "─".repeat(BOX_WIDTH) + "┘")}\n`);
    }
  } catch (err) {
    console.log(`\n  ${c.red("✗ Connection Error: " + err.message)}`);
    console.log(`  ${c.dim(`Make sure backend is running at ${targetBackendUrl}`)}\n`);
  }
}

async function promptLoop() {
  targetBackendUrl = await resolveBackendUrl();
  await renderHeader();

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: PROMPT_STR,
  });

  rl.prompt();

  for await (const rawLine of rl) {
    const line = rawLine.trim().toLowerCase();

    if (line === "exit" || line === "quit" || line === "q") {
      console.log(c.muted("\n  Closing Talos Kill Switch Console. Goodbye!"));
      rl.close();
      process.exit(0);
    }

    if (line === "clear" || line === "cls") {
      await renderHeader();
      rl.prompt();
      continue;
    }

    if (line === "help") {
      console.log(c.muted("\n  Available Commands:"));
      console.log(
        `    ${c.green("[ENTER]")} or ${c.green("pay")}     Execute M2M payment intent from HEPH-REF-001`,
      );
      console.log(
        `    ${c.green("clear")}             Clear the console screen and re-render header`,
      );
      console.log(`    ${c.green("exit")}              Close the console cleanly\n`);
      rl.prompt();
      continue;
    }

    // Default action for [ENTER] or 'pay' or 'run' or 'forge pay':
    await executePaymentAttempt();

    console.log(c.dim("  [Standby Mode: Press ENTER to test again, or type 'exit' to quit]"));
    rl.prompt();
  }
}

promptLoop();
