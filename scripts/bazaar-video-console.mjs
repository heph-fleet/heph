#!/usr/bin/env bun
/**
 * Numbered menu for recording the Bazaar video (RUN-031). Every action is a mainnet transaction
 * whose keystore passwords `cast` asks for. "over" and "frozen" send a payment the account
 * refuses, so the refusal has a transaction hash and no USDG moves. No key or password is read
 * here, and local folder names are removed from everything printed.
 *
 *   bun run demo:bazaar
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  formatUnits,
  http,
} from "viem";
import { vendorKey } from "../shared/bazaar.ts";
import { findContractAddress } from "../shared/contracts/index.ts";
import { hephAccountV3Abi, machineRegistryAbi } from "../shared/contracts/abis/index.ts";
import { VENDOR_ADDRESSES } from "../shared/contracts/vendors.ts";

const REPO = resolve(import.meta.dirname, "..");
const RPC = process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
const CHAIN_ID = 4663;
const ACCOUNT = "0x21269fCBA3209119049F57E226CF265Baa054133";
const MACHINE = "0x4ecb144aa17c8ee641134d153e81d83f76c563a45617c020b3efcb13d9595f6f";
const RELAYER = process.env.BAZAAR_RELAYER || "0x5C61Fc0e1CadeEbd05C35EBC98776e2c48164840";
const ROBOT_KEYSTORE = process.env.BAZAAR_ROBOT_KEYSTORE || "offrouter-robot";
const RELAYER_KEYSTORE = process.env.BAZAAR_RELAYER_KEYSTORE || "offrouter-relayer";
const ENTRY_POINT = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";
const REGISTRY = findContractAddress(CHAIN_ID, "MachineRegistry");
const TEXEL = VENDOR_ADDRESSES[CHAIN_ID].texel[0];
const WITHIN = 10_000n;
const ABOVE = 30_000n;
// A frozen attempt stays signable until the next payment uses its nonce, so it is kept tiny.
const WHILE_FROZEN = 1_000n;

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

/** Removes local folder names from anything shown. */
function clean(text) {
  let out = text;
  for (const folder of [work, REPO, tmpdir(), homedir()].filter(Boolean)) {
    for (const form of [folder, folder.replaceAll("\\", "/")]) out = out.replaceAll(form, "…");
  }
  return out;
}

/** Runs a command; the keyboard stays with it, so it can ask for a keystore password. */
function run(command, args, env = {}) {
  return new Promise((done) => {
    const child = spawn(command, args, {
      cwd: REPO,
      env: { ...process.env, RPC_URL: RPC, SIMULATE_ONLY: "", EXPECT_REFUSAL: "", ...env },
      stdio: ["inherit", "pipe", "pipe"],
    });
    let output = "";
    const take = (chunk) => {
      const text = chunk.toString();
      output += text;
      if (/password/i.test(text)) process.stdout.write(faint("  Keystore password: "));
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("error", () => done({ code: 1, output: `${command} could not be started.` }));
    child.on("close", (code) => done({ code, output }));
  });
}

const usdg = (units) => `${formatUnits(units, 6)} USDG`;

const read = (functionName, args) =>
  chain.readContract({ address: ACCOUNT, abi: hephAccountV3Abi, functionName, args });

const isFrozen = () =>
  chain.readContract({
    address: REGISTRY,
    abi: machineRegistryAbi,
    functionName: "isFrozen",
    args: [MACHINE],
  });

async function texelLimits() {
  const day = BigInt(Math.floor(Date.now() / 86_400_000));
  const [[perPayment, daily], paid] = await Promise.all([
    read("vendorLimits", [vendorKey("texel")]),
    read("vendorPaidOnDay", [vendorKey("texel"), day]),
  ]);
  return { perPayment, daily, left: daily > paid ? daily - paid : 0n };
}

/** Why the account would refuse this payment, or null. A read-only call: nothing is sent. */
async function refusalOf(units) {
  try {
    await chain.simulateContract({
      address: ACCOUNT,
      abi: hephAccountV3Abi,
      functionName: "pay",
      args: [TEXEL, units],
      account: ENTRY_POINT,
    });
    return null;
  } catch (error) {
    const revert =
      error instanceof BaseError
        ? error.walk((cause) => cause instanceof ContractFunctionRevertedError)
        : null;
    if (!revert?.data?.errorName) throw error;
    return revert.data.errorName;
  }
}

async function payOver() {
  await attempt(ABOVE, "AmountOutsideLimit");
}

async function payWhileFrozen() {
  if (!(await isFrozen())) {
    return box("MACHINE IS ACTIVE", ["Freeze it on the website first."], c.gold);
  }
  await attempt(WHILE_FROZEN, "MachineFrozen");
}

/**
 * One payment: the robot's key signs, the relayer sends. With `expected`, it is sent only if the
 * account refuses it for that reason.
 */
async function attempt(units, expected = null) {
  const refused = await refusalOf(units);
  if (refused !== expected) {
    return box(
      "NOT SENT",
      [
        refused
          ? [`The account would refuse: ${refused}`, c.red]
          : ["The account would allow this payment.", c.gold],
      ],
      c.red,
    );
  }
  work = mkdtempSync(join(tmpdir(), "heph-pay-"));
  try {
    const script = join("scripts", "machine-pay.ts");
    console.log(faint("  Preparing the payment..."));
    const prepared = await run(
      process.execPath,
      [script, "prepare", ACCOUNT, TEXEL, String(units), work],
      { EXPECT_REFUSAL: expected ?? "" },
    );
    const hash = /^0x[0-9a-fA-F]{64}$/m.exec(prepared.output)?.[0];
    if (prepared.code !== 0 || !hash) return failed(prepared.output);

    console.log(`\n  ${c.gold(bold("1/2  THE ROBOT SIGNS"))} ${c.muted("(robot key password)")}`);
    const signed = await run("cast", ["wallet", "sign", hash, "--account", ROBOT_KEYSTORE]);
    const signature = /0x[0-9a-fA-F]{130}/.exec(signed.output)?.[0];
    console.log();
    if (!signature) return box("NOT SENT", ["No signature; check the password."], c.red);

    console.log(`\n  ${c.gold(bold("2/2  THE RELAYER SENDS"))} ${c.muted("(relayer password)")}`);
    const sent = await run(
      process.execPath,
      [script, "send", work, signature, RELAYER_KEYSTORE, RELAYER],
      { EXPECT_REFUSAL: expected ?? "" },
    );
    console.log();
    const result = /^Transaction: (0x[0-9a-fA-F]{64}) \((\w+), block (\d+)\)/m.exec(sent.output);
    const paid = /^Payment: paid/m.test(sent.output);
    if (!result || paid === Boolean(expected)) return failed(sent.output);

    const texel = await texelLimits();
    box(
      expected ? "REFUSED BY THE ACCOUNT · MAINNET" : "PAID · MAINNET",
      [
        [`${expected ? "Attempt" : "Amount "}  : ${usdg(units)} to Texel`],
        ...(expected ? [[`Reason   : ${expected}`, c.red], ["USDG     : none moved"]] : []),
        [`Block    : ${result[3]}`],
        ["Tx:", c.muted],
        [result[1]],
        [`Texel left today : ${usdg(texel.left)}`, expected ? c.text : c.green],
      ],
      expected ? c.red : c.green,
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const failed = (output) =>
  box("NOT CONFIRMED", [clean(output).replace(/\s+/g, " ").trim().slice(-300)], c.red);

const MENU = [
  ["1", "pay", `Robot pays Texel ${usdg(WITHIN)}`, () => attempt(WITHIN)],
  ["2", "over", `Robot tries ${usdg(ABOVE)}, above the limit`, payOver],
  ["3", "frozen", "Robot tries to pay while frozen", payWhileFrozen],
];

const BANNER = `
  ██╗  ██╗███████╗██████╗ ██╗  ██╗
  ██║  ██║██╔════╝██╔══██╗██║  ██║
  ███████║█████╗  ██████╔╝███████║
  ██╔══██║██╔══╝  ██╔═══╝ ██╔══██║
  ██║  ██║███████╗██║     ██║  ██║
  ╚═╝  ╚═╝╚══════╝╚═╝     ╚═╝  ╚═╝
   BAZAAR MACHINE CONSOLE · ROBINHOOD CHAIN MAINNET (4663)`;

async function renderHeader() {
  const [frozen, texel] = await Promise.all([
    isFrozen().catch(() => null),
    texelLimits().catch(() => null),
  ]);
  const line = `  ${c.border("─".repeat(WIDTH + 2))}`;
  clear();
  console.log(c.orange(bold(BANNER)));
  console.log(line);
  console.log(
    `  ${c.green("●")} ${bold(c.text("ROBINHOOD MAINNET"))}  ` +
      `${c.cyan("●")} ${bold(c.cyan("MACHINE ACCOUNT"))}  ` +
      `${c.gold("●")} ${bold(c.gold("VENDOR LIMITS"))}`,
  );
  console.log(`  ${c.muted("Machine ID      :")} ${c.text(`${MACHINE.slice(0, 22)}...`)}`);
  console.log(`  ${c.muted("Machine Account :")} ${c.text(ACCOUNT)}`);
  console.log(`  ${c.muted("Registry        :")} ${c.cyan(REGISTRY)}`);
  console.log(
    `  ${c.muted("Status          :")} ${
      frozen === null ? c.muted("not read") : frozen ? c.red("● FROZEN") : c.green("● ACTIVE")
    }`,
  );
  console.log(
    `  ${c.muted("Texel           :")} ${
      !texel
        ? c.muted("not read")
        : texel.daily === 0n
          ? c.muted("not enabled")
          : c.text(
              `${usdg(texel.perPayment)} per payment · ${usdg(texel.left)} left of ${usdg(texel.daily)} today`,
            )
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

const PROMPT = `${c.cyan(bold("operator@heph-machine"))}${c.muted(":")}${c.orange(bold("~/bazaar"))}${c.muted("$ ")}`;

const ask = async (question) => {
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await input.question(question);
  input.close();
  return answer.trim().toLowerCase();
};

// The window title would otherwise show the command and its folder.
process.title = "HEPH Bazaar Console";

await renderHeader();
for (;;) {
  const choice = await ask(PROMPT);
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
    box("ERROR", [clean(String(error?.shortMessage ?? error?.message ?? error))], c.red);
  }
}

if (await isFrozen().catch(() => false)) {
  box("THE MACHINE IS STILL FROZEN", ["Unfreeze it on the website."], c.red);
}
