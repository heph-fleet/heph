#!/usr/bin/env bun
/**
 * Numbered menu for recording the OffRouter trial (RUN-029). It only runs the steps the runbook
 * already lists. Payments are simulations (read-only calls); freeze and unfreeze are real
 * mainnet transactions whose keystore password `cast` asks for. No key or password is read here,
 * and local folder names are removed from everything printed.
 *
 *   bun run demo:offrouter     (set OFFROUTER_WORK once and the folder is never asked or shown)
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { BaseError, ContractFunctionRevertedError, createPublicClient, http } from "viem";
import { findContractAddress } from "../shared/contracts/index.ts";
import { hephAccountV2Abi, machineRegistryAbi } from "../shared/contracts/abis/index.ts";
import { OFFROUTER_CONFIG, OFFROUTER_TRIAL } from "../shared/config/offrouter.ts";
import { OFFROUTER_EVIDENCE } from "../frontend/src/lib/offrouter-evidence.ts";

const REPO = resolve(import.meta.dirname, "..");
const RPC = process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
const API = process.env.HEPH_API_URL || "https://api.hephfleet.tech";
const ACCOUNT = OFFROUTER_EVIDENCE.account;
const MACHINE = OFFROUTER_EVIDENCE.machineId;
const KEY_ID = process.env.OFFROUTER_KEY_ID || "57bfd589-4115-466b-88ad-9dd4f809b7df";
const ENTRY_POINT = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";
const REGISTRY = findContractAddress(OFFROUTER_CONFIG.chainId, "MachineRegistry");
const KEYSTORE = process.env.OFFROUTER_OPERATOR_KEYSTORE || "offrouter-operator";
const EXPLORER = "https://robinhoodchain.blockscout.com";
const PURCHASE = `${EXPLORER}/tx/0x5152856ce1063e246340bbbdcdb2d9825f15d736ad628fbf7f9698625ba52144`;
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
let receiptId = "";

/** Removes local folder names from anything shown. */
function clean(text) {
  let out = text;
  for (const folder of [work, REPO, homedir()].filter(Boolean)) {
    for (const form of [folder, folder.replaceAll("\\", "/")]) out = out.replaceAll(form, "…");
  }
  return out;
}

/** Runs a command; the keyboard stays with it, so it can ask for a keystore password. */
function run(command, args, { show = false, env = {} } = {}) {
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
      if (show) process.stdout.write(clean(text));
      else if (/password/i.test(text)) process.stdout.write(faint("Keystore password: "));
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
    env: { OFFROUTER_BRIEF: "1", HEPH_API_URL: API },
  });
  const lines = clean(result.output)
    .split(/\r?\n/)
    .filter((line) => line.trim());
  const tint = (line) =>
    /^Refused|INVALID|failed|error:/.test(line)
      ? c.red
      : /^original: VALID|Signature valid: yes|resumed|Signed in/i.test(line)
        ? c.green
        : c.text;
  const failed = result.code !== 0 && file !== "offrouter-verify-receipt.ts";
  box(
    title,
    lines.map((line) => [line, tint(line)]),
    failed ? c.red : c.border,
  );
  return result;
}

/** Asks the account contract, as the EntryPoint would call it. Nothing is sent. */
async function tryPay(units) {
  const lines = [
    [`Attempt  : pay ${Number(units) / 1e6} USDG to OffRouter from the machine account`],
    ["Method   : read-only call, no transaction is sent", c.muted],
  ];
  let refused = null;
  try {
    await chain.simulateContract({
      address: ACCOUNT,
      abi: hephAccountV2Abi,
      functionName: "pay",
      args: [OFFROUTER_CONFIG.treasury, units],
      account: ENTRY_POINT,
    });
  } catch (error) {
    const revert =
      error instanceof BaseError
        ? error.walk((cause) => cause instanceof ContractFunctionRevertedError)
        : null;
    refused = revert?.data?.errorName ?? "UNREADABLE";
  }
  if (refused === "UNREADABLE") {
    return box("SIMULATED PAYMENT", [...lines, ["The call failed; no reason was read.", c.red]]);
  }
  lines.push(
    refused
      ? [`Result   : REFUSED BY THE ACCOUNT · ${refused}`, c.red]
      : ["Result   : the account would allow this payment", c.green],
  );
  box("SIMULATED PAYMENT", lines, refused ? c.red : c.green);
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

async function signIn() {
  const first = await script("OPERATOR SIGN-IN · CHALLENGE (ARC)", "offrouter-signin.ts", [
    "challenge-arc",
    ACCOUNT,
    work,
  ]);
  if (first.code !== 0) return;
  console.log(
    faint("  Signing the typed-data sign-in challenge. Prompting keystore authentication..."),
  );
  const { output } = await run("cast", [
    "wallet",
    "sign",
    "--data",
    "--from-file",
    join(work, "sign-arc.json"),
    "--account",
    KEYSTORE,
  ]);
  const signature = /0x[0-9a-fA-F]{130}/.exec(output)?.[0];
  console.log();
  if (!signature) return box("SIGN-IN", ["No signature; check the password."], c.red);
  await script("OPERATOR SIGN-IN (ARC)", "offrouter-signin.ts", ["login-arc", work, signature]);
}

const open = (title, url) => {
  spawn("cmd", ["/c", "start", "", url], { stdio: "ignore", detached: true }).unref();
  box(title, [
    ["Opened in the browser:", c.muted],
    [url, c.orange],
  ]);
};

const MENU = [
  ["1", "cap", "Pay above the cap (simulation)", () => tryPay(OFFROUTER_TRIAL.perPayment + 1n)],
  ["2", "purchase", "Show the key purchase onchain", () => open("KEY PURCHASE", PURCHASE)],
  [
    "3",
    "ask-text",
    "Ask the model (plain text, no picture)",
    async () => {
      const { output } = await script("QUESTION AND RECEIPT · TEXT", "offrouter-run.ts", [
        "ask-text",
        work,
        MACHINE,
      ]);
      receiptId = /^Receipt: (\S+)/m.exec(output)?.[1] ?? receiptId;
    },
  ],
  [
    "e",
    "ask-image",
    "Ask the model (E2EE, with a picture: put shelf.jpg in the work folder)",
    async () => {
      const picture = join(work, "shelf.jpg");
      if (!existsSync(picture)) {
        return box("QUESTION AND RECEIPT · E2EE", [
          ["Put a picture named shelf.jpg (an object, no faces) in the work folder first.", c.red],
        ]);
      }
      const { output } = await script("QUESTION AND RECEIPT · E2EE", "offrouter-run.ts", [
        "ask",
        work,
        MACHINE,
        picture,
      ]);
      receiptId = /^Receipt: (\S+)/m.exec(output)?.[1] ?? receiptId;
    },
  ],
  [
    "4",
    "verify",
    "Verify the last receipt",
    () =>
      receiptId
        ? script("RECEIPT VERIFICATION", "offrouter-verify-receipt.ts", [receiptId])
        : box("RECEIPT VERIFICATION", ["Ask first."]),
  ],
  ["5", "passport", "Open the machine passport", () => open("MACHINE PASSPORT", PASSPORT)],
  ["6", "freeze", "Freeze the machine (password)", () => send("freezeMachine(bytes32)")],
  [
    "7",
    "status",
    "Key status",
    () => script("KEY STATUS", "offrouter-run.ts", ["status", work, MACHINE]),
  ],
  ["8", "pay", "Pay within the cap (simulation)", () => tryPay(OFFROUTER_TRIAL.perPayment)],
  ["9", "unfreeze", "Unfreeze the machine (password)", () => send("unfreezeMachine(bytes32)")],
  ["s", "signin", "Operator sign-in (password, before recording)", signIn],
  [
    "r",
    "resume",
    "Resume the key",
    () => script("RESUME KEY", "offrouter-run.ts", ["resume", work, MACHINE, KEY_ID]),
  ],
];

const BANNER = `
  ██╗  ██╗███████╗██████╗ ██╗  ██╗
  ██║  ██║██╔════╝██╔══██╗██║  ██║
  ███████║█████╗  ██████╔╝███████║
  ██╔══██║██╔══╝  ██╔═══╝ ██╔══██║
  ██║  ██║███████╗██║     ██║  ██║
  ╚═╝  ╚═╝╚══════╝╚═╝     ╚═╝  ╚═╝
   OFFROUTER TRIAL CONSOLE · ROBINHOOD CHAIN MAINNET (4663)`;

async function renderHeader() {
  const frozen = await isFrozen().catch(() => null);
  const line = `  ${c.border("─".repeat(WIDTH + 2))}`;
  clear();
  console.log(c.orange(bold(BANNER)));
  console.log(line);
  console.log(
    `  ${c.green("●")} ${bold(c.text("ROBINHOOD MAINNET"))}  ` +
      `${c.cyan("●")} ${bold(c.cyan("MACHINE ACCOUNT"))}  ` +
      `${c.gold("●")} ${bold(c.gold("TEXT + IMAGE (E2EE)"))}`,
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

const PROMPT = `${c.cyan(bold("operator@heph-machine"))}${c.muted(":")}${c.orange(bold("~/offrouter"))}${c.muted("$ ")}`;

const ask = async (question) => {
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await input.question(question);
  input.close();
  return answer.trim();
};

// The window title would otherwise show the command and its folder.
process.title = "HEPH Trial Console";
work = process.argv[2] || process.env.OFFROUTER_WORK || "";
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

if (await isFrozen().catch(() => false)) {
  box("THE MACHINE IS STILL FROZEN", ["Run the console again: 9, then s and r."], c.red);
}
