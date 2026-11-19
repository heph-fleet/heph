#!/usr/bin/env bun
/**
 * HEPH — Reference Machines Passport Verification Script
 *
 * Runs the Ponder indexer to capture events from the reference machine transactions,
 * verifies the data in the PostgreSQL database, then tests the backend service responses
 * (PassportService) to make sure the end-to-end integration works 100%.
 */

import { spawn, type ChildProcess } from "node:child_process";
import pg from "pg";
import { createPublicClient, http, type Address } from "viem";
import { createPgPassportStore } from "../backend/src/services/passport-store.js";
import { createPassportService, parseReferenceConfig } from "../backend/src/services/passport.js";
import { createViemLiveReader } from "../backend/src/services/passport-live.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// ANSI colors
const c = {
  reset: "\x1b[0m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  cyan: "\x1b[36m",
  bold: "\x1b[1m",
};

const RPC_URL = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const DB_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.PONDER_DATABASE_URL ??
  "postgres://heph:heph_local_dev@localhost:5433/heph";
const TEST_SCHEMA = "public";
const PONDER_PORT = 42080;

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  console.log(
    `${c.bold}${c.cyan}=== HEPH — Reference Machine & Passport API Verification ===${c.reset}\n`,
  );

  // 1. Read the reference-machines.json artifact
  const artifactPath = join(process.cwd(), "docs/plans/machine-passport/reference-machines.json");
  const artifact = JSON.parse(readFileSync(artifactPath, "utf8"));
  console.log(
    `Loaded reference machine artifact: ${artifact.machines.length} machines registered.`,
  );

  // 2. Connect to the PostgreSQL Database
  console.log(`Connecting to PostgreSQL: ${DB_URL}...`);
  const pool = new pg.Pool({ connectionString: DB_URL });
  await pool.query("SELECT 1");
  console.log(`${c.green}✓ PostgreSQL connected.${c.reset}`);

  // 3. Run the Ponder indexer in the background to index events
  console.log(`Running the Ponder indexer on port ${PONDER_PORT}...`);
  const ponderDbUrl = `${DB_URL}${DB_URL.includes("?") ? "&" : "?"}search_path=${TEST_SCHEMA}`;
  const ponderEnv = {
    ...process.env,
    DATABASE_URL: ponderDbUrl,
    PONDER_SCHEMA: TEST_SCHEMA,
    RPC_URL,
    CHAIN_ID: String(artifact.chainId),
    START_BLOCK: "0",
    PONDER_PORT: String(PONDER_PORT),
  };

  const ponderProc = spawn(
    process.platform === "win32" ? "bun.cmd" : "bun",
    ["run", "--cwd", "indexer", "ponder", "start", "--port", String(PONDER_PORT)],
    { env: ponderEnv, stdio: "pipe" },
  );

  let ponderHealthy = false;
  ponderProc.stdout?.on("data", (d) => {
    const s = d.toString();
    if (s.includes("Started responding as healthy") || s.includes("Created view")) {
      ponderHealthy = true;
    }
  });

  // Wait for Ponder to boot and index
  console.log("Waiting for Ponder to sync with Anvil...");
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    if (ponderHealthy) break;
  }
  await sleep(3000); // Give extra time for block processing

  try {
    // 4. Verify Data in the PostgreSQL Database
    console.log(`\n${c.bold}Checking the indexer tables in PostgreSQL...${c.reset}`);

    const machinesRes = await pool.query(
      `SELECT id, account, operator, signer, frozen FROM ${TEST_SCHEMA}.machines`,
    );
    console.log(`- Indexed machine count: ${machinesRes.rows.length}`);
    for (const m of artifact.machines) {
      const row = machinesRes.rows.find((r) => r.id.toLowerCase() === m.machineId.toLowerCase());
      if (!row)
        throw new Error(`Machine ${m.name} (${m.machineId}) not found in the machines table!`);
      console.log(`  ${c.green}✓ Machine ${m.name} (${m.alias}) recorded.${c.reset}`);
    }

    const agentsRes = await pool.query(`SELECT id, agent_uri FROM ${TEST_SCHEMA}.machine_agents`);
    console.log(`- Indexed agent metadata count: ${agentsRes.rows.length}`);
    for (const m of artifact.machines) {
      const row = agentsRes.rows.find((r) => r.id.toLowerCase() === m.machineId.toLowerCase());
      if (!row || row.agent_uri !== m.agentUri) {
        throw new Error(`Agent URI for ${m.name} does not match or is not indexed yet!`);
      }
      console.log(`  ${c.green}✓ Agent URI for ${m.name} matches: ${row.agent_uri}${c.reset}`);
    }

    const sweepsRes = await pool.query(
      `SELECT id, machine_id, amount, destination FROM ${TEST_SCHEMA}.sweeps`,
    );
    console.log(`- Sweep record count: ${sweepsRes.rows.length}`);
    const ref2Sweep = sweepsRes.rows.find(
      (r) => r.machine_id.toLowerCase() === artifact.machines[1].machineId.toLowerCase(),
    );
    if (!ref2Sweep) throw new Error("Sweep for HEPH-REF-002 not found in the sweeps table!");
    console.log(
      `  ${c.green}✓ Sweep HEPH-REF-002 recorded: ${ref2Sweep.amount} token (${ref2Sweep.destination})${c.reset}`,
    );

    const activityRes = await pool.query(
      `SELECT id, account, kind, amount, counterparty FROM ${TEST_SCHEMA}.account_activity`,
    );
    console.log(`- Account activity count: ${activityRes.rows.length}`);
    const transferAct = activityRes.rows.find((r) => r.kind === "usdg_transfer");
    if (!transferAct) throw new Error("usdg_transfer activity not found in account_activity!");
    console.log(
      `  ${c.green}✓ USDG transfer recorded: ${transferAct.amount} to ${transferAct.counterparty}${c.reset}`,
    );

    // 5. Verify through PassportService (Backend Business Logic)
    console.log(`\n${c.bold}Verifying the PassportService response...${c.reset}`);
    const store = createPgPassportStore(pool, TEST_SCHEMA);
    const live = createViemLiveReader(RPC_URL);
    const config = parseReferenceConfig(artifact.envConfig);

    const service = createPassportService({
      store,
      live,
      config,
      chainId: artifact.chainId,
    });

    // Test list()
    const { data: listData, missing } = await service.list();
    console.log(
      `- service.list(): ${listData.length} machines returned, missing: ${missing.length}`,
    );
    if (listData.length !== 3) throw new Error(`Expected 3 machines, but got ${listData.length}`);
    for (const item of listData) {
      console.log(
        `  ${c.green}✓ [${item.alias}] ${item.label} — machineFrozen: ${item.status.machineFrozen} (source: ${item.status.source})${c.reset}`,
      );
    }

    // Test get() per alias
    for (const m of artifact.machines) {
      const detail = await service.get(m.alias);
      if (!detail.isReference) throw new Error(`isReference for ${m.alias} must be true!`);
      if (detail.alias !== m.alias)
        throw new Error(`Alias mismatch: ${detail.alias} != ${m.alias}`);
      console.log(
        `  ${c.green}✓ service.get("${m.alias}") valid: machineId=${detail.machineId}${c.reset}`,
      );
    }

    // Test activity for REF-002
    const ref2Activity = await service.activity("heph-ref-002", 10, null);
    console.log(`- HEPH-REF-002 activity: ${ref2Activity.data.length} events found.`);
    const hasSweepActivity = ref2Activity.data.some((a) => a.kind === "sweep");
    if (!hasSweepActivity)
      throw new Error("Sweep activity does not appear in the HEPH-REF-002 history!");
    console.log(
      `  ${c.green}✓ The sweep event appears in the machine activity timeline (${ref2Activity.data.length} events).${c.reset}`,
    );

    console.log(
      `\n${c.bold}${c.green}=== ALL VERIFICATION COMPLETED 100% SUCCESSFULLY ===${c.reset}\n`,
    );
  } finally {
    // 6. Cleanup
    console.log("Stopping Ponder and closing the database pool...");
    ponderProc.kill();
    await pool.end();
    process.exit(0);
  }
}

main().catch((err) => {
  console.error(`${c.red}Verification Failed:${c.reset}`, err);
  process.exit(1);
});
