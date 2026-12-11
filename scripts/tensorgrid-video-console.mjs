#!/usr/bin/env bun
/**
 * Numbered menu for recording the TensorGrid trial (RUN-030). It only runs the steps the
 * runbook already lists. Draw/receipt/status/resume call the real production backend; freeze
 * and unfreeze are real mainnet transactions whose keystore password `cast` asks for. No key or
 * password is read here, and local folder names are removed from everything printed.
 *
 *   bun run demo:tensorgrid     (set TENSORGRID_WORK once and the folder is never asked or shown)
 */
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { createPublicClient, http } from "viem";
import { findContractAddress } from "../shared/contracts/index.ts";
import { machineRegistryAbi } from "../shared/contracts/abis/index.ts";
import { TENSORGRID_CONFIG } from "../shared/config/tensorgrid.ts";
import { TENSORGRID_EVIDENCE } from "../frontend/src/lib/tensorgrid-evidence.ts";

const REPO = resolve(import.meta.dirname, "..");
const RPC = process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
const API = process.env.HEPH_API_URL || "https://api.hephfleet.tech";
const ACCOUNT = TENSORGRID_EVIDENCE.account;
const MACHINE = TENSORGRID_EVIDENCE.machineId;
const REGISTRY = findContractAddress(TENSORGRID_CONFIG.chainId, "MachineRegistry");
const KEYSTORE = process.env.TENSORGRID_OPERATOR_KEYSTORE || "offrouter-operator";
const EXPLORER = "https://robinhoodchain.blockscout.com";
const FUNDING_TX = `${EXPLORER}/tx/0xd590a53dc84f0178eadc176bb409493bf77defb3dcc7b1da3c1653b75d093344`;
const BAZAAR = "https://hephfleet.tech/bazaar/tensorgrid";
const STATS = "https://hephfleet.tech/stats";
const PASSPORT = `https://hephfleet.tech/passport/${MACHINE}`;

const chain = createPublicClient({ transport: http(RPC) });

// Dark Brutalist theme, the same as the other HEPH demo consoles.
const rgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `38;2;${n >> 16};${(n >> 8) & 255};${n & 255}`;
};
const paint = (code) => (text) => `\x1b[${code}m${text}\x1b[0m`;
const c = Object.fromEntries(
  Object.entries({
    text: "#EDE8DF",
    muted: "#8E8880",
    orange: "#FF5A1F",
    gold: "#E5A84B",
    cyan: "#38BDF8",
    green: "#4EBA6F",
    red: "#EF4444",
    border: "#3E3A36",
  }).map(([name, hex]) => [name, paint(rgb(hex))]),
);
const bold = paint(1);
const faint = paint(2);
const clear = () => process.stdout.write("\x1b[2J\x1b[3J\x1b[H");

const WIDTH = 74;
const visible = (text) => text.replace(/\x1b\[[0-9;]*m/g, "").length;
const rule = (left, right, colour) => `  ${colour(left + "─".repeat(WIDTH) + right)}`;
const row = (colour, text) =>
  `  ${colour("│")} ${text}${" ".repeat(Math.max(0, WIDTH - 2 - visible(text)))} ${colour("│")}`;

/** Breaks a plain line so it stays inside a box. */
function wrap(line, width = WIDTH - 2) {
  const out = [];
  let rest = line;
  while (rest.length > width) {
    const space = rest.lastIndexOf(" ", width);
    const cut = space > width / 2 ? space : width;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  return [...out, rest];
}

/** A titled result box. `lines` are plain strings or [text, colour] pairs. */
function box(title, lines, colour = c.border) {
  console.log(`\n${rule("┌", "┐", colour)}`);
  console.log(row(colour, bold(c.text(title))));
  console.log(rule("├", "┤", colour));
  for (const entry of lines) {
    const [line, tint = c.text] = Array.isArray(entry) ? entry : [entry];
    for (const part of wrap(line)) console.log(row(colour, tint(part)));
  }
  console.log(`${rule("└", "┘", colour)}\n`);
}

let work = "";
let jobId = "";

/** Removes local folder names from anything shown. */
function clean(text) {
  let out = text;
  for (const folder of [work, REPO, homedir()].filter(Boolean)) {
    for (const form of [folder, folder.replaceAll("\\", "/")]) out = out.replaceAll(form, "…");
  }
  return out;
}

/** Runs a command; the keyboard stays with it, so it can ask for a keystore password. */
function run(command, args, { env = {} } = {}) {
  return new Promise((done) => {
    const child = spawn(command, args, {
      cwd: REPO,
      env: { ...process.env, ...env },
      stdio: ["inherit", "pipe", "pipe"],
    });
    let output = "";
    const take = (chunk) => {
      const text = chunk.toString();
      output += text;
      if (/password/i.test(text)) process.stdout.write(faint("Keystore password: "));
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("error", () => done({ code: 1, output: `${command} could not be started.` }));
    child.on("close", (code) => done({ code, output }));
  });
}

/** Runs one of the trial scripts and shows what it printed in a box. */
async function script(title, file, args) {
  console.log(faint("  Working..."));
  const result = await run(process.execPath, [join("scripts", file), ...args], {
    env: { TENSORGRID_BRIEF: "1", HEPH_API_URL: API },
  });
  const lines = clean(result.output)
    .split(/\r?\n/)
    .filter((line) => line.trim());
  const tint = (line) =>
    /^Refused|INVALID|failed|error:/.test(line)
      ? c.red
      : /valid: yes|Machine frozen: no|resumed|job_/i.test(line)
        ? c.green
        : c.text;
  const failed = result.code !== 0;
  box(
    title,
    lines.map((line) => [line, tint(line)]),
    failed ? c.red : c.border,
  );
  return result;
}

const isFrozen = () =>
  chain.readContract({
    address: REGISTRY,
    abi: machineRegistryAbi,
    functionName: "isFrozen",
    args: [MACHINE],
  });

async function send(signature) {
  console.log(faint("  Mainnet transaction. Prompting keystore authentication..."));
  const { code, output } = await run("cast", [
    "send",
    REGISTRY,
    signature,
    MACHINE,
    "--rpc-url",
    RPC,
    "--account",
    KEYSTORE,
    "--json",
  ]);
  const hash = /"transactionHash"\s*:\s*"(0x[0-9a-fA-F]{64})"/.exec(output)?.[1];
  console.log();
  if (code !== 0 || !/"status"\s*:\s*"0x1"/.test(output)) {
    return box("NOT CONFIRMED", wrap(clean(output).slice(-300).replace(/\s+/g, " ")), c.red);
  }
  const freeze = signature.startsWith("freeze");
  box(
    freeze ? "MACHINE FROZEN ON ROBINHOOD CHAIN" : "MACHINE UNFROZEN ON ROBINHOOD CHAIN",
    [["Tx:", c.muted], [hash]],
    freeze ? c.red : c.green,
  );
}

const open = (title, url) => {
  spawn("cmd", ["/c", "start", "", url], { stdio: "ignore", detached: true }).unref();
  box(title, [
    ["Opened in the browser:", c.muted],
    [url, c.orange],
  ]);
};

// For a split-screen recording: print the URL instead of launching a browser tab, so the
// operator opens it themselves on the other side of the screen, on their own cue.
const show = (title, url) => {
  box(title, [
    ["Open this yourself:", c.muted],
    [url, c.orange],
  ]);
};

const MENU = [
  ["1", "funding", "Show the funding transaction onchain", () => open("FUNDING TX", FUNDING_TX)],
  ["2", "bazaar", "Open the public Bazaar listing", () => show("BAZAAR · TENSORGRID", BAZAAR)],
  ["3", "stats", "Open the public stats page", () => show("STATS", STATS)],
  [
    "4",
    "draw",
    "Run a paid job (draw)",
    async () => {
      const { output } = await script("JOB · DRAW", "tensorgrid-run.ts", [
        "draw",
        work,
        MACHINE,
        JSON.stringify({ mode: "coin", count: 1, backend: "simulator" }),
      ]);
      jobId = /^Job id: (\S+)/m.exec(clean(output))?.[1] ?? jobId;
    },
  ],
  [
    "5",
    "receipt",
    "Verify the last job's receipt",
    () =>
      jobId
        ? script("RECEIPT CHECK", "tensorgrid-run.ts", ["receipt", work, MACHINE, jobId])
        : box("RECEIPT CHECK", ["Run a draw first."]),
  ],
  ["6", "passport", "Open the machine passport", () => show("MACHINE PASSPORT", PASSPORT)],
  ["7", "freeze", "Freeze the machine (password)", () => send("freezeMachine(bytes32)")],
  [
    "8",
    "status",
    "Account + freeze status",
    () => script("STATUS", "tensorgrid-run.ts", ["status", work, MACHINE]),
  ],
  ["9", "unfreeze", "Unfreeze the machine (password)", () => send("unfreezeMachine(bytes32)")],
  [
    "r",
    "resume",
    "Resume (operator session)",
    () => script("RESUME", "tensorgrid-run.ts", ["resume", work, MACHINE]),
  ],
];

const BANNER = `
  ██╗  ██╗███████╗██████╗ ██╗  ██╗
  ██║  ██║██╔════╝██╔══██╗██║  ██║
  ███████║█████╗  ██████╔╝███████║
  ██╔══██║██╔══╝  ██╔═══╝ ██╔══██║
  ██║  ██║███████╗██║     ██║  ██║
  ╚═╝  ╚═╝╚══════╝╚═╝     ╚═╝  ╚═╝
   TENSORGRID TRIAL CONSOLE · ROBINHOOD CHAIN MAINNET (4663)`;

async function renderHeader() {
  const frozen = await isFrozen().catch(() => null);
  const line = `  ${c.border("─".repeat(WIDTH + 2))}`;
  clear();
  console.log(c.orange(bold(BANNER)));
  console.log(line);
  console.log(
    `  ${c.green("●")} ${bold(c.text("ROBINHOOD MAINNET"))}  ` +
      `${c.cyan("●")} ${bold(c.cyan("MACHINE ACCOUNT"))}  ` +
      `${c.gold("●")} ${bold(c.gold("GPU / AI / QUANTUM JOBS"))}`,
  );
  console.log(`  ${c.muted("Machine ID      :")} ${c.text(`${MACHINE.slice(0, 22)}...`)}`);
  console.log(`  ${c.muted("Machine Account :")} ${c.text(ACCOUNT)}`);
  console.log(`  ${c.muted("Registry        :")} ${c.cyan(REGISTRY)}`);
  console.log(
    `  ${c.muted("Status          :")} ${
      frozen === null ? c.muted("not read") : frozen ? c.red("● FROZEN") : c.green("● ACTIVE")
    }`,
  );
  console.log(line);
  console.log(`  ${c.text("Available Actions:")}`);
  for (const [key, name, title] of MENU) {
    console.log(`  ${c.green(`[${key}]`)} ${bold(c.text(name.padEnd(9)))} - ${title}`);
  }
  console.log(`  ${c.green("[c]")} ${bold(c.text("clear".padEnd(9)))} - Refresh the screen`);
  console.log(`  ${c.green("[0]")} ${bold(c.text("exit".padEnd(9)))} - Exit the console\n`);
}

const PROMPT = `${c.cyan(bold("operator@heph-machine"))}${c.muted(":")}${c.orange(bold("~/tensorgrid"))}${c.muted("$ ")}`;

// One interface for the whole session: closing and recreating it on every question is unreliable
// once stdin is not a live terminal (a pipe, for a rehearsal), and even then it is simpler.
const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (question) => (await rl.question(question)).trim();

// The window title would otherwise show the command and its folder.
process.title = "HEPH Trial Console";
work = process.argv[2] || process.env.TENSORGRID_WORK || "";
if (!work) {
  clear();
  work = (await ask("Work folder (the screen is cleared right after): ")).replace(/^"|"$/g, "");
}
work = resolve(work);

await renderHeader();
for (;;) {
  const choice = (await ask(PROMPT)).toLowerCase();
  if (choice === "0" || choice === "exit") break;
  if (choice === "c" || choice === "clear") {
    await renderHeader();
    continue;
  }
  const item = MENU.find(([key, name]) => key === choice || name === choice);
  if (!item) continue;
  console.log(`\n  ${c.orange(bold(item[2].toUpperCase()))}`);
  try {
    await item[3]();
  } catch (error) {
    box("ERROR", wrap(clean(String(error?.shortMessage ?? error?.message ?? error))), c.red);
  }
}

rl.close();
if (await isFrozen().catch(() => false)) {
  box("THE MACHINE IS STILL FROZEN", ["Run the console again: 9, then r."], c.red);
}
