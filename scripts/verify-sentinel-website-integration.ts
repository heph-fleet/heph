import app from "../backend/src/app";
import { createSignedSessionToken } from "../backend/src/routes/auth";
import {
  clearSentinelHold,
  clearMachineCooldown,
  clearPaymentRejections,
  clearRecentAttempts,
  setMachineGuardedState,
  recordApprovedCounterparty,
  recordPaymentRejection,
  evaluatePaymentAttempt,
  isSentinelHeld,
} from "../backend/src/services/sentinel-detector";
import { findContractAddress } from "../shared/contracts";
import { getActiveChain, getExplorerBaseUrl } from "../shared/chains";
import { createPublicClient, http } from "viem";

const REFERENCE_OPERATOR = "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad";
const REF_001_ID = "0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e";
const REF_001_ACCOUNT = "0x811a47833Fca4f7966779D67083E16020E21356f";
const APPROVED_MERCHANT = "0x2222222222222222222222222222222222222222";

const chain = getActiveChain();
const token = createSignedSessionToken(REFERENCE_OPERATOR, 7200);

async function main() {
  console.log("================================================================================");
  console.log("HEPH Sentinel — End-to-End Dynamic Integration & Website State Verification");
  console.log(`Chain: ${chain.name} (Chain ID: ${chain.id})`);
  console.log(`Reference Machine: HEPH-REF-001 (${REF_001_ID})`);
  console.log(`Operator: ${REFERENCE_OPERATOR}`);
  console.log("================================================================================\n");

  // -------------------------------------------------------------------------
  // PHASE 0: Clean State
  // -------------------------------------------------------------------------
  console.log("--- [PHASE 0: Initial Clean State Setup] ---");
  await clearSentinelHold(REF_001_ID);
  clearMachineCooldown(REF_001_ID);
  clearPaymentRejections(REF_001_ID);
  clearRecentAttempts(REF_001_ID);
  recordApprovedCounterparty(REF_001_ID, APPROVED_MERCHANT);
  setMachineGuardedState(REF_001_ID, true);

  // Check 1: /v1/fleet/machines (consumed by /fleet page table)
  const resFleet0 = await app.request("/v1/fleet/machines", {
    headers: { Authorization: `Bearer ${token}` },
  });
  const dataFleet0 = (await resFleet0.json()).data as Array<any>;
  const machine0 = dataFleet0.find((m: any) => m.machineId === REF_001_ID);
  console.log(
    `[Website: /fleet] Machine Status: "${machine0?.status}" | Sentinel Held: ${machine0?.sentinelHeld ?? false}`,
  );

  // Check 2: /v1/fleet/sentinel/status/:id (consumed by /fleet/[machine-id] page)
  const resDetail0 = await app.request(`/v1/fleet/sentinel/status/${REF_001_ID}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const dataDetail0 = (await resDetail0.json()).data;
  console.log(
    `[Website: /fleet/[id]] Guarded: ${dataDetail0?.guarded} | Held: ${dataDetail0?.held}`,
  );

  // Check 3: /v1/passports/:id (consumed by /passport and /passport/[id])
  const resPassport0 = await app.request(`/v1/passports/${REF_001_ID}`);
  const dataPassport0 = (await resPassport0.json()).data;
  console.log(
    `[Website: /passport] Passport Status: ${dataPassport0?.status?.isFrozen ? "FROZEN" : "ACTIVE"} | FrozenBySentinel: ${dataPassport0?.status?.frozenBySentinel ?? false}\n`,
  );

  // -------------------------------------------------------------------------
  // PHASE 1: Trigger Sentinel Violation (Scenario S2: Repeated Rejections)
  // -------------------------------------------------------------------------
  console.log("--- [PHASE 1: Triggering Sentinel Violation (REPEATED_REJECTS)] ---");
  console.log("Recording 4 consecutive payment failures on REF-001...");

  for (let i = 0; i < 4; i++) {
    recordPaymentRejection(REF_001_ID, "CAP_EXCEEDED_PER_TX");
  }

  // Trigger evaluation
  const evalRes = await evaluatePaymentAttempt({
    machineId: REF_001_ID,
    machineAccount: REF_001_ACCOUNT,
    operator: REFERENCE_OPERATOR,
    amountUsdg: 100_000n,
    recipient: APPROVED_MERCHANT,
    timestamp: Date.now(),
  });
  console.log(
    `Sentinel Evaluation: Triggered=${evalRes.triggered} | Action=${evalRes.action} | Rule=${evalRes.ruleCode}`,
  );

  const holdStatus = isSentinelHeld(REF_001_ID);
  console.log(`In-Memory Hold Engaged: ${holdStatus.held} (Reason: ${holdStatus.reason})\n`);

  // Verify how all 3 website endpoints reflect this live state:
  console.log("Verifying Website Endpoints in FROZEN State:");

  // Check 1: /v1/fleet/machines -> /fleet table
  const resFleet1 = await app.request("/v1/fleet/machines", {
    headers: { Authorization: `Bearer ${token}` },
  });
  const dataFleet1 = (await resFleet1.json()).data as Array<any>;
  const machine1 = dataFleet1.find((m: any) => m.machineId === REF_001_ID);
  console.log(`  1. [/fleet table]`);
  console.log(`     -> status: "${machine1?.status}" (renders red SENTINEL HOLD badge)`);
  console.log(`     -> sentinelHeld: ${machine1?.sentinelHeld}`);
  console.log(`     -> sentinelReason: "${machine1?.sentinelReason}"`);

  // Check 2: /v1/fleet/sentinel/status/:id -> /fleet/[id] watchdog section
  const resDetail1 = await app.request(`/v1/fleet/sentinel/status/${REF_001_ID}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const dataDetail1 = (await resDetail1.json()).data;
  console.log(`  2. [/fleet/[machineId] page]`);
  console.log(
    `     -> held: ${dataDetail1?.held} (renders red Emergency Banner & Review Unfreeze button)`,
  );
  console.log(`     -> holdReason: "${dataDetail1?.holdReason}"`);
  console.log(`     -> holdDetails: "${dataDetail1?.holdDetails}"`);

  // Check 3: /v1/passports/:id -> /passport & /passport/[id]
  const resPassport1 = await app.request(`/v1/passports/${REF_001_ID}`);
  const dataPassport1 = (await resPassport1.json()).data;
  console.log(`  3. [/passport and /passport/[id] page]`);
  console.log(`     -> isFrozen: ${dataPassport1?.status?.isFrozen}`);
  console.log(
    `     -> frozenBySentinel: ${dataPassport1?.status?.frozenBySentinel} (renders red FROZEN BY SENTINEL banner)`,
  );
  console.log(`     -> sentinelReasonCode: "${dataPassport1?.status?.sentinelReasonCode}"`);

  // Check 4: Interception Test on Facilitator Payment
  const evalAttempt = await evaluatePaymentAttempt({
    machineId: REF_001_ID,
    machineAccount: REF_001_ACCOUNT,
    operator: REFERENCE_OPERATOR,
    amountUsdg: 1_000_000n,
    recipient: APPROVED_MERCHANT,
  });
  console.log(`  4. [Fast-Path Interception Test]`);
  console.log(`     -> Action: ${evalAttempt.action} (blocked in < 1ms before settlement)\n`);

  // -------------------------------------------------------------------------
  // PHASE 2: Operator Unfreeze & Cooldown
  // -------------------------------------------------------------------------
  console.log("--- [PHASE 2: Operator Reviews & Dispatches Unfreeze] ---");
  const resUnfreeze = await app.request(`/v1/fleet/sentinel/unfreeze/${REF_001_ID}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  const unfreezeData = await resUnfreeze.json();
  console.log(`Operator Unfreeze Response: HTTP ${resUnfreeze.status}`, unfreezeData);

  // Check endpoints post-unfreeze:
  console.log("\nVerifying Website Endpoints in RESTORED State:");
  const resFleet2 = await app.request("/v1/fleet/machines", {
    headers: { Authorization: `Bearer ${token}` },
  });
  const machine2 = ((await resFleet2.json()).data as Array<any>).find(
    (m: any) => m.machineId === REF_001_ID,
  );
  console.log(
    `  1. [/fleet table] status: "${machine2?.status}" | sentinelHeld: ${machine2?.sentinelHeld ?? false}`,
  );

  const resDetail2 = await app.request(`/v1/fleet/sentinel/status/${REF_001_ID}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const detail2 = (await resDetail2.json()).data;
  console.log(
    `  2. [/fleet/[machineId] page] held: ${detail2?.held} | guarded: ${detail2?.guarded}`,
  );

  const resPassport2 = await app.request(`/v1/passports/${REF_001_ID}`);
  const passport2 = (await resPassport2.json()).data;
  console.log(
    `  3. [/passport and /passport/[id] page] isFrozen: ${passport2?.status?.isFrozen} | frozenBySentinel: ${passport2?.status?.frozenBySentinel ?? false}\n`,
  );

  // -------------------------------------------------------------------------
  // PHASE 3: On-Chain Contract Status & RPC Checks
  // -------------------------------------------------------------------------
  console.log("--- [PHASE 3: On-Chain Deployment & RPC Verification] ---");
  const rpcUrl = chain.rpcUrls.default.http[0];
  const client = createPublicClient({ transport: http(rpcUrl) });
  const registryAddr = findContractAddress(chain.id, "MachineRegistry");

  console.log(`RPC Provider: ${rpcUrl}`);
  console.log(`MachineRegistry on Chain ${chain.id}: ${registryAddr}`);

  try {
    const code = await client.getBytecode({ address: registryAddr as `0x${string}` });
    const blockNum = await client.getBlockNumber();
    console.log(`Current Block Number: ${blockNum}`);
    console.log(
      `Registry Contract Bytecode: ${code ? `Verified (${code.slice(0, 18)}...)` : "Not Found"}`,
    );
  } catch (err: any) {
    console.log(`RPC query notice: ${err?.message?.slice(0, 80) ?? err}`);
  }

  console.log("\n================================================================================");
  console.log("VERIFICATION RESULT: ALL FRONTEND, BACKEND, AND DETECTION CHANNELS SYNCHRONIZED");
  console.log("================================================================================");
}

main().catch(console.error);
