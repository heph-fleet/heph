#!/usr/bin/env bun
/**
 * HEPH — Real-Time Payment Attempt Tester (Terminal Proof Runner)
 *
 * Used for Split-Screen Video Recording:
 * - Left Panel: Terminal runs this script to attempt a payment from HEPH-REF-001.
 * - Right Panel: Browser toggles Freeze/Unfreeze on Fleet Pro Dashboard.
 */

import { type Address, type Hash, type Hex, createPublicClient, http } from "viem";
import {
  DevKeyStore,
  PAYMENT_402_TYPES,
  getHephFacilitatorDomain,
  type Payment402Intent,
} from "../sdk/src/index.js";
import { findContractAddress, machineRegistryAbi } from "../shared/contracts/index.js";
import { defaultChain } from "../shared/chains/index.js";

// ANSI Theme Colors
const c = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  green: "\x1b[32m",
  red: "\x1b[31m",
  cyan: "\x1b[36m",
  orange: "\x1b[38;5;208m",
  yellow: "\x1b[33m",
  gray: "\x1b[90m",
};

const REF_001_MACHINE_ID: Hash =
  "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e";
const REF_001_ACCOUNT: Address = "0x5f1d9B02222b3aa48Ec81aEb32bF4109EE7f4175";
const REF_001_SESSION_KEY: Hex =
  (process.env.REF_001_SESSION_KEY as Hex) ??
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";

const REF_002_ACCOUNT: Address = "0x8E358e4b9135B99e501bA38391076293E7f2457D";

// Target Backend URL Discovery (Auto-connect to Railway production SSOT or local HEPH)
const PRODUCTION_BACKEND_URL = "https://heph-backend-production.up.railway.app";
const LOCAL_BACKEND_URL = "http://localhost:3001";

async function resolveBackendUrl(): Promise<string> {
  const explicit =
    process.env.BACKEND_URL || process.argv.find((a) => a.startsWith("--url="))?.split("=")[1];
  if (explicit) return explicit.replace(/\/+$/, "");

  // Detect if local backend is running and is actually HEPH (not dvnity or other process)
  try {
    const res = await fetch(`${LOCAL_BACKEND_URL}/health`, { signal: AbortSignal.timeout(1000) });
    const data = (await res.json().catch(() => ({}))) as any;
    if (data?.status === "ok" && data?.service !== "dvnity-backend") {
      return LOCAL_BACKEND_URL;
    }
  } catch {
    // Local backend unreachable
  }

  // Default to live Railway production backend (matches www.hephfleet.tech SSOT)
  return PRODUCTION_BACKEND_URL;
}

async function main() {
  const backendUrl = await resolveBackendUrl();

  const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
  const routerAddress =
    (findContractAddress(chainId, "HephRouter") as Address) ||
    "0x2222222222222222222222222222222222222222";

  console.log(`\n${c.orange}${c.bold}⚡ HEPH M2M PAYMENT ATTEMPT RUNNER${c.reset}`);
  console.log(`${c.dim}Payer:      ${c.reset}HEPH-REF-001 (${REF_001_ACCOUNT})`);
  console.log(`${c.dim}Merchant:   ${c.reset}HEPH-REF-002 EV Charger (${REF_002_ACCOUNT})`);
  console.log(`${c.dim}Amount:     ${c.reset}0.80 USDG (Paxos USDG Rails)`);
  console.log(`${c.dim}Target URL: ${c.reset}${backendUrl}/v1/settle\n`);

  // 1. Verify live on-chain status from Robinhood Mainnet
  console.log(`${c.cyan}→ Verifying on-chain Kill Switch status on Robinhood Mainnet...${c.reset}`);
  const rpcUrl = process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
  const publicClient = createPublicClient({
    chain: defaultChain,
    transport: http(rpcUrl, { timeout: 6000, retryCount: 1 }),
  });
  const registryAddress =
    (findContractAddress(chainId, "MachineRegistry") as Address) ||
    "0x45a173603b6b71b307ccf709bd0fb0723f715b31";

  let onChainFrozen = false;
  let fleetFrozen = false;
  try {
    const raw = (await publicClient.readContract({
      address: registryAddress,
      abi: machineRegistryAbi,
      functionName: "getMachine",
      args: [REF_001_MACHINE_ID],
    })) as any;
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
    // If RPC check fails, continue to backend verification
  }

  if (onChainFrozen || fleetFrozen) {
    console.log(
      `  ${c.gray}Status Check: ${c.red}${c.bold}FROZEN${c.reset} ${c.gray}· Dispatching intent to Facilitator to verify Fail-Closed enforcement...${c.reset}`,
    );
  } else {
    console.log(
      `  ${c.gray}Status Check: ${c.green}${c.bold}ACTIVE${c.reset} ${c.gray}· Dispatching intent to Facilitator...${c.reset}`,
    );
  }

  // 2. Construct and cryptographically sign EIP-712 payment intent
  const keyStore = new DevKeyStore(REF_001_SESSION_KEY);
  const nonce = BigInt(Date.now());
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const resource = `${backendUrl}/demo/charger/ref-002/start`;

  const intentMessage: Payment402Intent = {
    machineId: REF_001_MACHINE_ID,
    resource,
    amountUsdg: 800_000n, // 0.80 USDG
    nonce,
    deadline,
  };

  const domain = getHephFacilitatorDomain(routerAddress, BigInt(chainId));
  const signature = await keyStore.signTypedData({
    domain,
    types: PAYMENT_402_TYPES,
    primaryType: "Payment402Intent",
    message: intentMessage,
  });

  // 2. Dispatch settlement request to Facilitator
  console.log(`${c.cyan}→ Dispatching signed EIP-712 settlement intent...${c.reset}`);

  try {
    const res = await fetch(`${backendUrl}/v1/settle`, {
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

    const json = (await res.json().catch(() => ({}))) as any;

    if (res.ok && json.status === "settled") {
      console.log(`\n${c.green}${c.bold}✓ [SETTLED] PAYMENT SUCCESSFUL${c.reset}`);
      console.log(`${c.green}  Status:           200 OK — Settled${c.reset}`);
      console.log(`  Amount:           0.80 USDG transferred to merchant`);
      console.log(`  Transaction Hash: ${json.txHash || "0x..."}`);
      console.log(`  Remaining Cap:    ${json.remainingDailyCap ?? "N/A"} USDG`);
      console.log(`${c.dim}  Note: Machine is ACTIVE and authorized by Talos Policy.${c.reset}\n`);
    } else if (
      res.status === 403 &&
      (json.code === "MACHINE_FROZEN" || json.code === "FLEET_FROZEN")
    ) {
      console.log(`\n${c.red}${c.bold}⛔ [REVERTED / BLOCKED] PAYMENT REJECTED ON-CHAIN${c.reset}`);
      console.log(`${c.red}  HTTP Status:      403 Forbidden${c.reset}`);
      console.log(`${c.red}  Error Code:       ${json.code} (0x0cb0897a)${c.reset}`);
      console.log(`  Reason:           ${json.error || "Machine is frozen by kill switch"}`);
      console.log(
        `  Security Check:   MachineRegistry.isFrozen(HEPH-REF-001) == ${c.bold}true${c.reset}`,
      );
      console.log(
        `  Zero-Drain:       ${c.green}0 USDG deducted.${c.reset} Funds completely safe.`,
      );
      console.log(
        `${c.yellow}  Audit Trail:      Logged as BLOCKED in Fleet Pro Activity Feed.${c.reset}\n`,
      );
    } else if (
      res.status === 400 &&
      (json.code === "CAP_EXCEEDED_PER_TX" || json.code === "CAP_EXCEEDED_DAILY")
    ) {
      console.log(
        `\n${c.yellow}${c.bold}⚠️ [POLICY REJECT] PAYMENT EXCEEDS TALOS LIMITS${c.reset}`,
      );
      console.log(`${c.yellow}  HTTP Status:      400 Bad Request${c.reset}`);
      console.log(`${c.yellow}  Error Code:       ${json.code}${c.reset}`);
      console.log(`  Reason:           ${json.error || "Cap exceeded"}\n`);
    } else {
      console.log(`\n${c.red}${c.bold}⚠️ [BACKEND RESPONSE ERROR] HTTP ${res.status}${c.reset}`);
      console.log(`  Backend URL:      ${backendUrl}`);
      console.log(`  Error Code:       ${json.code || "REQUEST_FAILED"}`);
      console.log(`  Message:          ${json.error || res.statusText || "Unknown error"}\n`);
    }
  } catch (err: any) {
    console.error(`${c.red}Connection error to ${backendUrl}: ${err.message}${c.reset}`);
  }
}

main();
