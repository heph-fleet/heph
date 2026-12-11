#!/usr/bin/env bun
/**
 * HEPH — Histor Robot Console (HEPH v1.7)
 *
 * Interactive runner for the split-screen acceptance video:
 * - One side: the browser on https://www.hephfleet.tech (passport and /anamnesis).
 * - Other side: this console, a software robot signing statements with its witness key.
 *
 * Privacy and honesty:
 * - No local file paths, key material or personal names are ever printed.
 * - Every response shown is the raw answer of the API or the chain. No scripted "PASS" text.
 *
 *   bun scripts/demo-histor-console.mjs             live: options 1 and 2 write permanent records
 *   bun scripts/demo-histor-console.mjs --practice  rehearsal: nothing is sent
 *
 * The witness key file is read from HISTOR_WITNESS_KEY_FILE, or from "witnessKeyFile" in
 * <home>/.heph/histor-demo.json. Both live outside the repository.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import readline from "node:readline";
import { createPublicClient, http, parseAbi } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { findContractAddress } from "../shared/contracts/index.js";
import {
  buildWitnessTypedData,
  computeWitnessPayloadHash,
  parseHistorReport,
} from "../packages/anamnesis-verifier/src/index";

// ───────────────────────── THEME (Dark Brutalist Molten Core) ─────────────────────────
const rgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `38;2;${n >> 16};${(n >> 8) & 255};${n & 255}`;
};
const THEME = {
  text: "#EDE8DF",
  muted: "#8E8880",
  orange: "#FF5A1F",
  gold: "#E5A84B",
  cyan: "#38BDF8",
  green: "#4EBA6F",
  red: "#EF4444",
  border: "#3E3A36",
};
const paint = (code) => (s) => `\x1b[${code}m${s}\x1b[0m`;
const c = Object.fromEntries(Object.entries(THEME).map(([k, v]) => [k, paint(rgb(v))]));
c.bold = paint(1);
c.faint = paint(2);

const CHAIN_ID = 4663;
const API = (process.env.HISTOR_API ?? "https://api.hephfleet.tech").replace(/\/+$/, "");
const RPC_URL = process.env.HISTOR_RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com";
const MACHINE = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e";
const ALIAS = "HEPH-REF-001";
const PRACTICE = process.argv.includes("--practice");
const WIDTH = 66;

const registry = findContractAddress(CHAIN_ID, "MachineRegistry");
const anchor = findContractAddress(CHAIN_ID, "AnamnesisAnchor");

const BANNER = `
  ██╗  ██╗██╗███████╗████████╗ ██████╗ ██████╗
  ██║  ██║██║██╔════╝╚══██╔══╝██╔═══██╗██╔══██╗
  ███████║██║███████╗   ██║   ██║   ██║██████╔╝
  ██╔══██║██║╚════██║   ██║   ██║   ██║██╔══██╗
  ██║  ██║██║███████║   ██║   ╚██████╔╝██║  ██║
  ╚═╝  ╚═╝╚═╝╚══════╝   ╚═╝    ╚═════╝ ╚═╝  ╚═╝
   EVERY MACHINE, ITS OWN WITNESS · ROBINHOOD CHAIN`;

const rule = () => console.log(`  ${c.border("─".repeat(WIDTH))}`);
const row = (label, value) => console.log(`  ${c.muted(label.padEnd(18))}${value}`);
const short = (hex) => `${hex.slice(0, 10)}…${hex.slice(-6)}`;

/** Wraps long values (JSON, hashes) to the console width. */
function printWrapped(text, color = c.text) {
  for (let i = 0; i < text.length; i += WIDTH) console.log(`  ${color(text.slice(i, i + WIDTH))}`);
}

function renderHeader() {
  process.stdout.write("\x1b[2J\x1b[3J\x1b[H");
  console.log(c.orange(c.bold(BANNER)));
  rule();
  console.log(
    `  ${c.green("●")} ${c.bold(c.text("MAINNET 4663"))}  ${c.cyan("●")} ${c.bold(c.cyan("HISTOR v1.7"))}  ` +
      `${c.gold("●")} ${c.bold(c.gold("ROBOT SIMULATOR · SOFTWARE KEY"))}`,
  );
  row("Machine", c.text(ALIAS));
  row("Machine id", c.text(short(MACHINE)));
  row("API", c.text(API.replace(/^https?:\/\//, "")));
  if (PRACTICE) console.log(`  ${c.gold(c.bold("PRACTICE MODE: options 1 and 2 send nothing."))}`);
  rule();
  console.log(
    `  ${c.green("[1]")} ${c.bold(c.text("Send health report"))}        ${c.muted("signed by the witness key")}\n` +
      `  ${c.green("[2]")} ${c.bold(c.text("Send with a WRONG key"))}     ${c.muted("must be rejected")}\n` +
      `  ${c.green("[3]")} ${c.bold(c.text("Read epoch root onchain"))}   ${c.muted("AnamnesisAnchor")}\n` +
      `  ${c.green("[4]")} ${c.bold(c.text("Machine record"))}            ${c.muted("what the API reports")}\n` +
      `  ${c.green("[c]")} ${c.text("clear")}    ${c.green("[q]")} ${c.text("exit")}\n`,
  );
}

async function getJson(path, init) {
  let lastError;
  for (let attempt = 0; attempt < (init ? 1 : 4); attempt++) {
    try {
      const response = await fetch(`${API}${path}`, {
        ...init,
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      });
      return { status: response.status, body: await response.json().catch(() => null) };
    } catch (error) {
      lastError = error;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw new Error(`Cannot reach the API (${lastError?.name ?? "network error"})`);
}

async function readRecord() {
  const { status, body } = await getJson(`/v1/histor/${MACHINE}/record`);
  if (status !== 200 || !body?.data) throw new Error(`Record unavailable (HTTP ${status})`);
  return body.data;
}

/** Newest accepted witnessSeq found in the machine's attested records. */
function lastWitnessSeq(record) {
  const seqs = Object.values(record.proofs ?? {})
    .map((bundle) => bundle.record)
    .filter((r) => r.evidence === "attested")
    .map((r) => Number(r.canonicalPayload?.witnessSeq))
    .filter(Number.isInteger);
  return seqs.length ? Math.max(...seqs) : 0;
}

let expectedSeq = 0;

/** Loads the witness key. Errors never mention where it is stored. */
function loadWitness() {
  try {
    const file =
      process.env.HISTOR_WITNESS_KEY_FILE ??
      JSON.parse(readFileSync(join(homedir(), ".heph", "histor-demo.json"), "utf8")).witnessKeyFile;
    return privateKeyToAccount(readFileSync(file, "utf8").trim());
  } catch {
    throw new Error("Witness key is not configured. See the header of this script.");
  }
}

async function sendReport({ wrongKey }) {
  const record = await readRecord();
  const registered = record.witnessKey?.address?.toLowerCase();
  const account = wrongKey ? privateKeyToAccount(generatePrivateKey()) : loadWitness();
  if (!wrongKey && account.address.toLowerCase() !== registered) {
    throw new Error("The configured key is not the registered witness key. Nothing was sent.");
  }

  const witnessSeq = Math.max(lastWitnessSeq(record) + 1, expectedSeq);
  const report = parseHistorReport("HEALTH_REPORT", {
    status: "ok",
    uptimeSeconds: Math.max(1, Math.floor(process.uptime())),
  });
  const statement = {
    machineId: MACHINE,
    witnessSeq,
    timestamp: Math.floor(Date.now() / 1000),
    kind: "HEALTH_REPORT",
    payloadHash: computeWitnessPayloadHash(report),
  };

  console.log(
    `\n  ${c.muted("$")} ${c.text(`histor-robot HEALTH_REPORT --seq ${witnessSeq}${wrongKey ? " --key wrong" : ""}`)}\n`,
  );
  row("Registered key", c.text(registered ?? "none"));
  row("Signing key", (wrongKey ? c.red : c.green)(account.address));
  row("Report", c.text(`status ${report.status} · uptime ${report.uptimeSeconds}s`));
  row("EIP-712", c.text(`witnessSeq ${witnessSeq} · time ${statement.timestamp}`));

  if (PRACTICE) {
    console.log(`\n  ${c.gold("PRACTICE: nothing was signed or sent.")}\n`);
    return;
  }

  const signature = await account.signTypedData(
    buildWitnessTypedData({ chainId: CHAIN_ID, machineRegistry: registry, statement }),
  );
  const { status, body } = await getJson("/v1/histor/witness", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...statement, payload: report, signature }),
  });
  if (Number.isInteger(body?.error?.expectedSeq)) expectedSeq = body.error.expectedSeq;
  else if (status === 202) expectedSeq = witnessSeq + 1;

  console.log();
  console.log(`  ${(status < 300 ? c.green : c.red)(c.bold(`HTTP ${status}`))}`);
  printWrapped(JSON.stringify(body), c.text);
  console.log();
}

async function readRoot() {
  const record = await readRecord();
  const epoch = record.latestAnchor?.epoch;
  if (!epoch) throw new Error("This machine has no anchored epoch yet");
  const client = createPublicClient({
    transport: http(RPC_URL, { retryCount: 4, retryDelay: 1200, timeout: 20_000 }),
  });
  const onchain = await client.readContract({
    address: anchor,
    abi: parseAbi([
      "function epochs(uint64) view returns ((bytes32 root, bytes32 prevRoot, uint64 anchoredAt, uint32 machineCount, uint32 recordCount))",
    ]),
    functionName: "epochs",
    args: [BigInt(epoch)],
  });
  console.log(`\n  ${c.muted("$")} ${c.text(`AnamnesisAnchor.epochs(${epoch})`)}\n`);
  row("Contract", c.cyan(anchor));
  console.log(`  ${c.muted("Root onchain")}`);
  printWrapped(onchain.root, c.green);
  console.log(`  ${c.muted("Root from the HEPH API")}`);
  printWrapped(record.latestAnchor.root, c.text);
  row(
    "Match",
    onchain.root === record.latestAnchor.root ? c.green("identical") : c.red("DIFFERENT"),
  );
  console.log();
}

async function showRecord() {
  const record = await readRecord();
  const e = record.enforced;
  const health = record.attested.latestHealth;
  console.log(`\n  ${c.muted("$")} ${c.text(`GET /v1/histor/${short(MACHINE)}/record`)}\n`);
  row("Records", c.text(`${record.records.count} (${record.records.anchoredCount} anchored)`));
  row("Chain", record.integrity.intact ? c.green("intact") : c.red("broken"));
  row(
    "Payments",
    c.text(`${e.paymentsSettled.count} settled · ${e.paymentsRejected.count} rejected`),
  );
  row("Freezes", c.text(`${e.freezes.count} · unfreezes ${e.unfreezes.count}`));
  row("Sentinel", c.text(`${e.sentinelTriggers.count} triggers`));
  row("Rejected reports", c.text(String(e.witnessRejections.count)));
  row(
    "Latest health",
    health
      ? c.text(
          `#${health.seq} ${health.report?.status} · ${health.report?.uptimeSeconds}s · ${health.anchored ? "anchored" : "pending anchor"}`,
        )
      : c.muted("none"),
  );
  row("Latest epoch", c.text(record.latestAnchor ? `#${record.latestAnchor.epoch}` : "none"));
  console.log();
}

const ACTIONS = {
  1: () => sendReport({ wrongKey: false }),
  2: () => sendReport({ wrongKey: true }),
  3: readRoot,
  4: showRecord,
};

async function main() {
  renderHeader();
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: `${c.cyan(c.bold("robot@heph-ref-001"))}${c.muted(":")}${c.orange(c.bold("~/histor"))}${c.muted("$ ")}`,
  });
  rl.prompt();

  for await (const rawLine of rl) {
    const line = rawLine.trim().toLowerCase();
    if (line === "q" || line === "exit" || line === "quit") break;
    if (line === "c" || line === "clear" || line === "cls") renderHeader();
    else if (ACTIONS[line]) {
      try {
        await ACTIONS[line]();
      } catch (error) {
        // Only the message is printed: stack traces would show local paths.
        console.log(`\n  ${c.red(String(error.shortMessage ?? error.message))}\n`);
      }
    } else if (line !== "") console.log(`  ${c.muted("Type 1, 2, 3, 4, c or q.")}`);
    rl.prompt();
  }
  rl.close();
}

main().catch(() => {
  console.log("The console stopped unexpectedly.");
  process.exit(1);
});
