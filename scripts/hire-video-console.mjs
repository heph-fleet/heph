#!/usr/bin/env bun
/**
 * Numbered menu for recording the Hire video (RUN-034). Every action but "frozen" is a mainnet
 * transaction; the keystore passwords are asked by `cast`. This file reads no key and no password,
 * prints no signature, and removes local folder names from everything shown. The steps are the
 * ones of `scripts/hire.ts`, so the rules (simulate first, check the signer) are the same.
 *
 *   bun run demo:hire
 *
 * The refund needs a job funded two hours earlier: give its id in DEMO_REFUND_JOB.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { createPublicClient, encodeAbiParameters, formatUnits, http, keccak256 } from "viem";
import { findContractAddress } from "../shared/contracts/index.ts";
import { machineRegistryAbi } from "../shared/contracts/abis/index.ts";

const REPO = resolve(import.meta.dirname, "..");
const RPC = process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
const CHAIN_ID = 4663;
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const OFFER = process.env.DEMO_OFFER || "";
const BUYER = {
  id: "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e",
  account: "0x5f1d9B02222b3aa48Ec81aEb32bF4109EE7f4175",
  name: "HEPH-REF-001",
};
const PROVIDER = {
  id: "0x7a0917477fcc6b80204f24f012699f0994cb87917e1912df27616af3b91a98ad",
  account: "0x76658763b5b8B5F7aC251604835d1f3eD851a356",
  name: "HEPH-SIM-001",
};
const BUYER_KEYSTORE = process.env.HIRE_BUYER_KEYSTORE || "ref001-signer";
const WITNESS_KEYSTORE = process.env.HIRE_WITNESS_KEYSTORE || "hire-witness-sim001";
const SENDER_KEYSTORE = process.env.HIRE_SENDER_KEYSTORE || "deployer-robinhood";
const SENDER = process.env.HIRE_SENDER || "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad";
const ESCROW = findContractAddress(CHAIN_ID, "HireEscrow");
const REGISTRY = findContractAddress(CHAIN_ID, "MachineRegistry");
const RESULT_TEXT = "status report: all systems nominal";

const chain = createPublicClient({ transport: http(RPC) });
const erc20 = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
];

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
      env: { ...process.env, RPC_URL: RPC, SIMULATE_ONLY: "", ...env },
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

const hire = (...args) => run(process.execPath, [join("scripts", "hire.ts"), ...args]);
const sign = (file, keystore) =>
  run("cast", ["wallet", "sign", "--data", "--from-file", file, "--account", keystore]);

const usdg = (units) => `${formatUnits(units, 6)} USDG`;
const balance = (owner) =>
  chain.readContract({ address: USDG, abi: erc20, functionName: "balanceOf", args: [owner] });
const isFrozen = (id) =>
  chain.readContract({
    address: REGISTRY,
    abi: machineRegistryAbi,
    functionName: "isFrozen",
    args: [id],
  });
const short = (hash) => `${hash.slice(0, 10)}…${hash.slice(-8)}`;

/** The job the last hire made, and the result hash the buyer agreed to. */
let current = null;

const failed = (output) =>
  box("NOT CONFIRMED", [clean(output).replace(/\s+/g, " ").trim().slice(-300)], c.red);

const signatureOf = (output) => /0x[0-9a-fA-F]{130}/.exec(output)?.[0] ?? null;
const resultOf = (output) =>
  /^Transaction: (0x[0-9a-fA-F]{64}) \((\w+), block (\d+)\)/m.exec(output);
const eventsOf = (output) => [...output.matchAll(/^Event: (\w+)/gm)].map((m) => m[1]);

/** Prepares a hire and has the buyer machine's session key sign it. Nothing is sent yet. */
async function offerId() {
  if (OFFER) return OFFER;
  // The offer list is what an agent sees, so the video shows the same source.
  const api = process.env.HEPH_API_URL || "https://api.hephfleet.tech";
  const body = await (await fetch(`${api}/v1/hire/offers`)).json();
  const offer = body?.data?.offers?.find((entry) => entry.hireable);
  if (!offer) throw new Error("No hireable offer found. Set DEMO_OFFER to an offer id.");
  return offer.offerId;
}

async function prepareHire(label) {
  const OFFER = await offerId();
  const spec = keccak256(Buffer.from(`HEPH warehouse status report | ${label}`));
  const expected = keccak256(Buffer.from(`${RESULT_TEXT} | ${label}`));
  console.log(faint("  Preparing the hire..."));
  const prepared = await hire("prepare-hire", OFFER, BUYER.id, spec, expected, work);
  if (prepared.code !== 0) return { error: prepared.output };
  console.log(
    `\n  ${c.gold(bold("1/2  THE BUYER MACHINE SIGNS"))} ${c.muted("(session key password)")}`,
  );
  const signed = await sign(join(work, "hire-typed.json"), BUYER_KEYSTORE);
  console.log();
  const signature = signatureOf(signed.output);
  if (!signature) return { error: "No signature; check the password." };
  return { signature, expected };
}

async function hireOffer() {
  const label = `demo ${new Date().toISOString().slice(0, 19)}Z`;
  const prep = await prepareHire(label);
  if (prep.error) return failed(prep.error);
  const before = await Promise.all([balance(BUYER.account), balance(ESCROW)]);

  console.log(`\n  ${c.gold(bold("2/2  SEND TO THE ESCROW"))} ${c.muted("(sender password)")}`);
  const sent = await hire("send-hire", work, prep.signature, SENDER_KEYSTORE, SENDER);
  console.log();
  const result = resultOf(sent.output);
  if (!result || result[2] !== "success") return failed(sent.output);

  const intent = JSON.parse(readFileSync(join(work, "hire-intent.json"), "utf8"));
  const jobId = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }],
      [intent.offerId, intent.buyerMachineId, BigInt(intent.nonce)],
    ),
  );
  current = { jobId, expected: intent.expectedResultHash, label };
  const after = await Promise.all([balance(BUYER.account), balance(ESCROW)]);
  box(
    "PAYMENT LOCKED IN ESCROW · MAINNET",
    [
      [`Buyer   : ${BUYER.name}  ${usdg(before[0])} → ${usdg(after[0])}`],
      [`Escrow  : ${usdg(before[1])} → ${usdg(after[1])}`, c.green],
      [`Event   : ${eventsOf(sent.output).join(", ") || "none read"}`],
      [`Block   : ${result[3]}`],
      ["Tx:", c.muted],
      [result[1]],
      ["Job:", c.muted],
      [jobId],
    ],
    c.green,
  );
}

async function deliverResult() {
  if (!current) {
    return box("NO JOB YET", ["Run [1] hire first, in this same window."], c.gold);
  }
  console.log(faint("  Preparing the delivery..."));
  const prepared = await hire("prepare-deliver", current.jobId, current.expected, work);
  if (prepared.code !== 0) return failed(prepared.output);
  console.log(
    `\n  ${c.gold(bold("1/2  THE PROVIDER MACHINE SIGNS"))} ${c.muted("(witness key password)")}`,
  );
  const signed = await sign(join(work, "deliver-typed.json"), WITNESS_KEYSTORE);
  console.log();
  const signature = signatureOf(signed.output);
  if (!signature) return box("NOT SENT", ["No signature; check the password."], c.red);

  const before = await Promise.all([balance(PROVIDER.account), balance(ESCROW)]);
  console.log(`\n  ${c.gold(bold("2/2  SEND THE RESULT"))} ${c.muted("(sender password)")}`);
  const sent = await hire("send-deliver", work, signature, SENDER_KEYSTORE, SENDER);
  console.log();
  const result = resultOf(sent.output);
  if (!result || result[2] !== "success") return failed(sent.output);
  const events = eventsOf(sent.output);
  const after = await Promise.all([balance(PROVIDER.account), balance(ESCROW)]);
  const released = events.includes("JobReleased");
  box(
    released ? "RESULT MATCHED · PAYMENT RELEASED · MAINNET" : "RESULT DID NOT MATCH · NOT PAID",
    [
      [
        `Provider : ${PROVIDER.name}  ${usdg(before[0])} → ${usdg(after[0])}`,
        released ? c.green : c.text,
      ],
      [`Escrow   : ${usdg(before[1])} → ${usdg(after[1])}`],
      [`Event    : ${events.join(", ") || "none read"}`],
      [`Block    : ${result[3]}`],
      ["Tx:", c.muted],
      [result[1]],
    ],
    released ? c.green : c.gold,
  );
}

async function refundJob() {
  const job = process.env.DEMO_REFUND_JOB;
  if (!job) {
    return box("NO JOB TO REFUND", ["Set DEMO_REFUND_JOB to a job funded two hours ago."], c.gold);
  }
  const before = await Promise.all([balance(BUYER.account), balance(ESCROW)]);
  console.log(`\n  ${c.gold(bold("SEND THE REFUND"))} ${c.muted("(sender password)")}`);
  const sent = await hire("call", "refund", job, SENDER_KEYSTORE, SENDER);
  console.log();
  const result = resultOf(sent.output);
  if (!result || result[2] !== "success") return failed(sent.output);
  const after = await Promise.all([balance(BUYER.account), balance(ESCROW)]);
  box(
    "TIMEOUT · BUYER REFUNDED · MAINNET",
    [
      [`Buyer  : ${BUYER.name}  ${usdg(before[0])} → ${usdg(after[0])}`, c.green],
      [`Escrow : ${usdg(before[1])} → ${usdg(after[1])}`],
      [`Event  : ${eventsOf(sent.output).join(", ") || "none read"}`],
      [`Block  : ${result[3]}`],
      ["Tx:", c.muted],
      [result[1]],
    ],
    c.green,
  );
}

/** A hire the chain refuses because a machine is frozen. Simulated only: nothing is sent. */
async function hireWhileFrozen() {
  if (!(await isFrozen(BUYER.id)) && !(await isFrozen(PROVIDER.id))) {
    return box("MACHINES ARE ACTIVE", ["Freeze one with [4] first."], c.gold);
  }
  const prep = await prepareHire(`frozen ${Date.now()}`);
  if (prep.error) return failed(prep.error);
  const checked = await run(
    process.execPath,
    [join("scripts", "hire.ts"), "send-hire", work, prep.signature, SENDER_KEYSTORE, SENDER],
    {
      SIMULATE_ONLY: "true",
    },
  );
  const reason = /refuses this call: (.+)/.exec(checked.output)?.[1]?.trim();
  if (!reason) return failed(checked.output);
  box(
    "REFUSED BY THE ESCROW",
    [
      ["The call was checked against the chain before sending.", c.muted],
      [`Reason : ${reason}`, c.red],
      ["Nothing was sent. No USDG moved."],
    ],
    c.red,
  );
}

/** What an agent does first: ask the Hire MCP for offers, then read the provider's record. */
async function searchOffers() {
  const api = process.env.HEPH_API_URL || "https://api.hephfleet.tech";
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StreamableHTTPClientTransport } =
    await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
  const text = async (url, name, args) => {
    const client = new Client({ name: "heph-hire-demo", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(url)));
    try {
      const result = await client.callTool({ name, arguments: args });
      if (result.isError) throw new Error(String(result.content?.[0]?.text ?? "MCP error"));
      return JSON.parse(result.content[0].text);
    } finally {
      await client.close();
    }
  };
  console.log(faint("  Asking the Hire MCP: who can produce a status report?"));
  const found = await text(`${api}/mcp/hire`, "search_offers", { jobType: "data.report" });
  const offer = found.offers?.find((entry) => entry.hireable);
  if (!offer) {
    return box("NO OFFER", ["No machine offers this job right now."], c.gold);
  }
  console.log(faint("  Reading the provider's record (Histor)..."));
  const record = await text(`${api}/mcp/histor`, "check_before_hire", {
    machine: offer.providerMachineId,
  });
  box(
    "AGENT FOUND AN OFFER · MCP",
    [
      [
        `Job      : ${offer.jobType}  ·  ${offer.priceUsdg} USDG  ·  ${offer.maxDurationSec}s to deliver`,
      ],
      [`Provider : ${PROVIDER.name}`],
      [`Proof    : ${offer.proof} (hash match only)`, c.gold],
      [
        `Record   : ${record.records?.count ?? "?"} records, history ${
          record.integrity?.intact ? "intact" : "NOT intact"
        }`,
        record.integrity?.intact ? c.green : c.red,
      ],
      [found.label ?? "", c.muted],
    ],
    c.cyan,
  );
}

/** The operator freezes or unfreezes the buyer machine. Only its own operator can. */
async function setFrozen(freeze) {
  const now = await isFrozen(BUYER.id);
  if (now === freeze) {
    return box(
      freeze ? "ALREADY FROZEN" : "ALREADY ACTIVE",
      [`${BUYER.name} is already ${freeze ? "frozen" : "active"}.`],
      c.gold,
    );
  }
  console.log(
    `\n  ${c.gold(bold(freeze ? "FREEZE THE BUYER MACHINE" : "UNFREEZE"))} ${c.muted("(operator password)")}`,
  );
  const sent = await run("cast", [
    "send",
    REGISTRY,
    freeze ? "freezeMachine(bytes32)" : "unfreezeMachine(bytes32)",
    BUYER.id,
    "--account",
    SENDER_KEYSTORE,
    "--rpc-url",
    RPC,
    "--json",
  ]);
  console.log();
  const hash = /"transactionHash"\s*:\s*"(0x[0-9a-fA-F]{64})"/.exec(sent.output)?.[1];
  if (!hash || !/"status"\s*:\s*"0x1"|"status"\s*:\s*"success"/.test(sent.output)) {
    return failed(sent.output);
  }
  box(
    freeze ? "MACHINE FROZEN · MAINNET" : "MACHINE ACTIVE AGAIN · MAINNET",
    [
      [`Machine : ${BUYER.name}`],
      [`State   : ${(await isFrozen(BUYER.id)) ? "FROZEN" : "ACTIVE"}`, freeze ? c.red : c.green],
      ["Tx:", c.muted],
      [hash],
    ],
    freeze ? c.red : c.green,
  );
}

const MENU = [
  ["s", "search", "An agent asks the MCP for a machine that can do the job", searchOffers],
  ["1", "hire", "Buyer machine hires the offer; USDG goes into escrow", hireOffer],
  ["2", "deliver", "Provider delivers the result; the escrow checks it", deliverResult],
  ["3", "refund", "Timeout passed: the buyer takes the money back", refundJob],
  ["4", "freeze", "The operator freezes the buyer machine", () => setFrozen(true)],
  ["5", "frozen", "Try to hire while a machine is frozen", hireWhileFrozen],
  ["6", "unfreeze", "The operator unfreezes the buyer machine", () => setFrozen(false)],
];

const BANNER = `
  ██╗  ██╗███████╗██████╗ ██╗  ██╗
  ██║  ██║██╔════╝██╔══██╗██║  ██║
  ███████║█████╗  ██████╔╝███████║
  ██╔══██║██╔══╝  ██╔═══╝ ██╔══██║
  ██║  ██║███████╗██║     ██║  ██║
  ╚═╝  ╚═╝╚══════╝╚═╝     ╚═╝  ╚═╝
   HIRE MACHINE CONSOLE · ROBINHOOD CHAIN MAINNET (4663)`;

const state = (frozen) =>
  frozen === null ? c.muted("not read") : frozen ? c.red("● FROZEN") : c.green("● ACTIVE");

async function renderHeader() {
  const [buyerFrozen, providerFrozen, escrowUsdg] = await Promise.all([
    isFrozen(BUYER.id).catch(() => null),
    isFrozen(PROVIDER.id).catch(() => null),
    balance(ESCROW).catch(() => null),
  ]);
  const line = `  ${c.border("─".repeat(WIDTH + 2))}`;
  clear();
  console.log(c.orange(bold(BANNER)));
  console.log(line);
  console.log(`  ${c.muted("Buyer    :")} ${c.text(BUYER.name)}  ${state(buyerFrozen)}`);
  console.log(`  ${c.muted("Provider :")} ${c.text(PROVIDER.name)}  ${state(providerFrozen)}`);
  console.log(`  ${c.muted("Escrow   :")} ${c.cyan(ESCROW)}`);
  console.log(
    `  ${c.muted("Held     :")} ${c.text(escrowUsdg === null ? "not read" : usdg(escrowUsdg))}`,
  );
  console.log(line);
  console.log(`  ${c.text("Available Actions:")}`);
  for (const [key, name, title] of MENU) {
    console.log(`  ${c.green(`[${key}]`)} ${bold(c.text(name.padEnd(9)))} - ${title}`);
  }
  console.log(`  ${c.green("[c]")} ${bold(c.text("clear".padEnd(9)))} - Refresh the screen`);
  console.log(`  ${c.green("[0]")} ${bold(c.text("exit".padEnd(9)))} - Exit the console\n`);
}

const PROMPT = `${c.cyan(bold("operator@heph-machine"))}${c.muted(":")}${c.orange(bold("~/hire"))}${c.muted("$ ")}`;

const ask = async (question) => {
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await input.question(question);
  input.close();
  return answer.trim().toLowerCase();
};

// The window title would otherwise show the command and its folder.
process.title = "HEPH Hire Console";

work = mkdtempSync(join(tmpdir(), "heph-hire-"));
await renderHeader();
try {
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
} finally {
  rmSync(work, { recursive: true, force: true });
}
