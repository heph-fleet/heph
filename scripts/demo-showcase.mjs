#!/usr/bin/env node
/**
 * HEPH — Machine Pay Terminal Showcase Console
 * Dark Brutalist Molten Core interactive terminal runner.
 *
 * Cleans the screen completely to protect operator privacy (no Windows paths/usernames)
 * and provides a professional recording environment for the M2M autonomous payments demo.
 */

import readline from "node:readline";
import { spawn } from "node:child_process";

// ───────────────────────── THEME (Molten Core) ─────────────────────────
const rgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `38;2;${n >> 16};${(n >> 8) & 255};${n & 255}`;
};

const THEME = {
  text: "#EDE8DF", // Warm off-white parchment
  muted: "#8E8880", // Muted warm gray
  orange: "#FF5A1F", // Molten Core Hot Orange
  amber: "#FF8C42", // Secondary molten heat
  gold: "#E5A84B", // Gold tier / gas sponsor
  cyan: "#38BDF8", // Hardware TPM / Session Keys
  green: "#4EBA6F", // Verified emerald
  red: "#EF4444", // Danger / Kill switch
  border: "#3E3A36", // Brutalist dark charcoal border
};

const paint = (code) => (s) => `\x1b[${code}m${s}\x1b[0m`;
const c = Object.fromEntries(Object.entries(THEME).map(([k, v]) => [k, paint(rgb(v))]));
c.bold = paint(1);
c.dim = paint(2);

const clear = () => process.stdout.write("\x1b[2J\x1b[3J\x1b[H");

const BANNER = `
  ██╗  ██╗ ███████╗ ██████╗  ██╗  ██╗
  ██║  ██║ ██╔════╝ ██╔══██╗ ██║  ██║
  ███████║ █████╗   ██████╔╝ ███████║
  ██╔══██║ ██╔══╝   ██╔═══╝  ██╔══██║
  ██║  ██║ ███████╗ ██║      ██║  ██║
  ╚═╝  ╚═╝ ╚══════╝ ╚═╝      ╚═╝  ╚═╝
   HOOK FOR EMBODIED PHYSICAL HARDWARE · ROBINHOOD CHAIN`;

function renderHeader() {
  clear();
  console.log(c.orange(c.bold(BANNER)));
  console.log(c.border("─".repeat(74)));
  console.log(
    `  ${c.green("●")} ${c.bold(c.text("ROBINHOOD MAINNET"))} ${c.muted("(Chain ID: 4663)")}  ` +
      `${c.cyan("●")} ${c.bold(c.cyan("TPM HARDWARE KEY"))} ${c.muted("(Enclave Active)")}  ` +
      `${c.gold("●")} ${c.bold(c.gold("PAYMASTER"))} ${c.muted("(Gasless USDG)")}`,
  );
  console.log(
    `  ${c.muted("Autonomous x402 Payment Session")} · ${c.text("REF-001 (Robot)")} ──▶ ${c.text("REF-002 (Supercharger)")}`,
  );
  console.log(c.border("─".repeat(74)));
  console.log(c.dim("  [Privacy Mode: System paths and local directories sanitized]\n"));
}

const PROMPT_STR = `${c.green(c.bold("operator@heph-core"))}${c.muted(":")}${c.cyan(c.bold("~/fleet"))}${c.muted("$")} `;

function runDemoScript() {
  return new Promise((resolve) => {
    // Run the demo script with --no-clear so the prompt and header remain visible
    const proc = spawn("bun", ["scripts/demo-machine-pay.ts", "--no-clear"], {
      stdio: "inherit",
      shell: true,
      env: { ...process.env, FORCE_COLOR: "1" },
    });

    proc.on("close", (code) => {
      resolve(code);
    });

    proc.on("error", (err) => {
      console.error(c.red(`Failed to start demo: ${err.message}`));
      resolve(1);
    });
  });
}

async function promptLoop() {
  renderHeader();

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: PROMPT_STR,
  });

  rl.prompt();

  for await (const rawLine of rl) {
    const line = rawLine.trim();

    if (line === "exit" || line === "quit") {
      console.log(c.muted("\nExiting HEPH Fleet Console..."));
      rl.close();
      process.exit(0);
    }

    if (line === "clear" || line === "cls") {
      renderHeader();
      rl.prompt();
      continue;
    }

    if (line === "help") {
      console.log(c.muted("\nAvailable Commands:"));
      console.log(
        `  ${c.green("bun run demo:machine-pay")}  Run autonomous M2M charging demo (Scenarios M1–M5)`,
      );
      console.log(`  ${c.green("demo")}                      Short alias for demo runner`);
      console.log(`  ${c.green("clear")}                     Clear the console screen`);
      console.log(`  ${c.green("exit")}                      Exit console\n`);
      rl.prompt();
      continue;
    }

    if (line === "") {
      // Empty enter -> behave exactly like a real terminal (show fresh prompt, don't execute)
      rl.prompt();
      continue;
    }

    if (
      line === "bun run demo:machine-pay" ||
      line === "bun run demo" ||
      line === "demo" ||
      line === "run" ||
      line.startsWith("forge pay")
    ) {
      console.log();
      rl.pause(); // Pause readline during execution

      await runDemoScript();

      console.log(c.border("\n" + "─".repeat(74)));
      console.log(c.green("✓ Demo execution completed.\n"));

      rl.resume();
      rl.prompt();
    } else {
      console.log(c.muted(`heph: command not found: '${line}'. Type 'demo' or 'help'.`));
      rl.prompt();
    }
  }
}

promptLoop().catch((err) => {
  console.error("Showcase error:", err);
  process.exit(1);
});
