#!/usr/bin/env bun
/**
 * HEPH — Live Sentinel Guardian On-Chain Trigger Runner (Robinhood Mainnet 4663)
 *
 * Dispatches real on-chain freeze/unfreeze transactions for the live Sentinel demo video
 * on https://www.hephfleet.tech using the operator/sentinel encrypted keystore.
 *
 * Usage:
 *   bun scripts/trigger-sentinel-live.ts --action freeze [--account deployer-robinhood]
 *   bun scripts/trigger-sentinel-live.ts --action unfreeze [--account deployer-robinhood]
 *   bun scripts/trigger-sentinel-live.ts --action status
 */

import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { findContractAddress } from "../shared/contracts";
import { getExplorerBaseUrl } from "../shared/chains";

const CHAIN_ID = 4663;
const RPC_URL = process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
const EXPLORER_BASE = getExplorerBaseUrl(CHAIN_ID);

const REF_001_ID = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e";
const DEFAULT_REASON = "REPEATED_REJECTS";
const DEFAULT_ACCOUNT = "deployer-robinhood";

// Formats a short reason string as a 32-byte hex string (bytes32)
function stringToBytes32(text: string): string {
  const hex = Buffer.from(text, "utf8").toString("hex");
  return `0x${hex.padEnd(64, "0")}`;
}

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    action: { type: "string", default: "freeze" }, // freeze | unfreeze | status
    account: { type: "string", default: DEFAULT_ACCOUNT },
    machine: { type: "string", default: REF_001_ID },
    reason: { type: "string", default: DEFAULT_REASON },
    help: { type: "boolean", default: false },
  },
  strict: false,
  allowPositionals: true,
});

if (values.help) {
  console.log(`
HEPH — Live Sentinel Guardian Trigger Runner
Commands:
  --action freeze    Execute freezeMachine on SentinelGuardianModule (Mainnet 4663)
  --action unfreeze  Execute unfreezeMachine on MachineRegistry (Mainnet 4663)
  --action status    Inspect live on-chain status of machine and guardian contracts
Options:
  --account <name>   Foundry keystore name (default: ${DEFAULT_ACCOUNT})
  --machine <id>     Target machine ID bytes32 (default: REF-001)
  --reason <string>  Incident reason code (default: ${DEFAULT_REASON})
`);
  process.exit(0);
}

const action = (values.action ?? "freeze").toLowerCase();
const account = values.account ?? DEFAULT_ACCOUNT;
const machineId = values.machine ?? REF_001_ID;
const reasonCode = values.reason ?? DEFAULT_REASON;
const reasonBytes32 = stringToBytes32(reasonCode);

const sentinelAddress = findContractAddress(CHAIN_ID, "SentinelGuardianModule");
const registryAddress = findContractAddress(CHAIN_ID, "MachineRegistry");

if (!sentinelAddress || !registryAddress) {
  console.error(
    "❌ Error: Contract addresses for SentinelGuardianModule or MachineRegistry not found in SSOT.",
  );
  process.exit(1);
}

console.log("\n╔══════════════════════════════════════════════════════════════════════╗");
console.log("║     HEPH — Live Sentinel Guardian Mainnet Trigger Runner             ║");
console.log("╚══════════════════════════════════════════════════════════════════════╝\n");
console.log(`Target Network:   Robinhood Chain Mainnet (4663)`);
console.log(`Action:           ${action.toUpperCase()}`);
console.log(`Target Machine:   ${machineId} (HEPH-REF-001)`);
console.log(`Sentinel Module:  ${sentinelAddress}`);
console.log(`Machine Registry: ${registryAddress}`);
console.log(`Keystore Account: ${account}`);
console.log("──────────────────────────────────────────────────────────────────────\n");

function checkStatus() {
  console.log("🔍 Checking on-chain machine and guardian status...");

  const isFrozenRes = spawnSync(
    "cast",
    ["call", registryAddress!, "isFrozen(bytes32)(bool)", machineId, "--rpc-url", RPC_URL],
    { encoding: "utf8" },
  );
  const isGuardedRes = spawnSync(
    "cast",
    ["call", sentinelAddress!, "isSentinelGuarded(bytes32)(bool)", machineId, "--rpc-url", RPC_URL],
    { encoding: "utf8" },
  );

  const frozen = isFrozenRes.stdout?.trim() === "true";
  const guarded = isGuardedRes.stdout?.trim() === "true";

  console.log(`  • Is Machine Guarded on Sentinel: ${guarded ? "✅ YES" : "❌ NO"}`);
  console.log(`  • Is Machine Frozen on Registry:  ${frozen ? "🔴 FROZEN" : "🟢 ACTIVE / NORMAL"}`);
  console.log(`  • Explorer Link:                  ${EXPLORER_BASE}/address/${machineId}`);
  return { frozen, guarded };
}

if (action === "status") {
  checkStatus();
  process.exit(0);
}

if (action === "freeze") {
  console.log(`🚨 Triggering Autonomous On-Chain Freeze (Reason: ${reasonCode})...\n`);

  const args = [
    "send",
    sentinelAddress,
    "freezeMachine(bytes32,bytes32)",
    machineId,
    reasonBytes32,
    "--rpc-url",
    RPC_URL,
    "--account",
    account,
  ];

  console.log(`> cast ${args.join(" ")}\n`);
  const proc = spawnSync("cast", args, { stdio: "inherit" });

  if (proc.status !== 0) {
    console.error("\n❌ Transaction dispatch failed or was cancelled.");
    process.exit(proc.status ?? 1);
  }

  console.log("\n✅ Freeze transaction confirmed on Robinhood Chain Mainnet!");
  checkStatus();
  console.log(
    "\n👉 Now check https://www.hephfleet.tech/fleet/heph-ref-001 — the status is now FROZEN BY SENTINEL.",
  );
} else if (action === "unfreeze") {
  console.log(`🔓 Triggering Operator On-Chain Unfreeze...\n`);

  const args = [
    "send",
    registryAddress,
    "unfreezeMachine(bytes32)",
    machineId,
    "--rpc-url",
    RPC_URL,
    "--account",
    account,
  ];

  console.log(`> cast ${args.join(" ")}\n`);
  const proc = spawnSync("cast", args, { stdio: "inherit" });

  if (proc.status !== 0) {
    console.error("\n❌ Transaction dispatch failed or was cancelled.");
    process.exit(proc.status ?? 1);
  }

  console.log("\n✅ Unfreeze transaction confirmed on Robinhood Chain Mainnet!");
  checkStatus();
  console.log(
    "\n👉 Now check https://www.hephfleet.tech/fleet/heph-ref-001 — the status has returned to ACTIVE.",
  );
} else {
  console.error(`❌ Unknown action: ${action}. Use 'freeze', 'unfreeze', or 'status'.`);
  process.exit(1);
}
