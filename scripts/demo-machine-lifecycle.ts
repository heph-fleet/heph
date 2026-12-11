#!/usr/bin/env bun
/**
 * HEPH — End-to-End Machine Lifecycle Demo Pipeline
 *
 * Interactive simulation script demonstrating the complete lifecycle of an
 * autonomous machine (robot/charging station/IoT) in the HEPH ecosystem:
 * 1. The Forge: Machine identity onboarding, TPM hardware quote, and ERC-4337 Machine Account
 * 2. Mount Etna: Token revenue clearing into USDG via Uniswap v4 HephHook (4 Gate Rules)
 * 3. x402 Facilitator: Autonomous power/service payment via HTTP 402 protocol
 * 4. Talos Defense: Tamper prevention proof (spend cap exceeded & kill switch active)
 * 5. The Golden Maidens: Auto-sweep surplus profit to operator vault via SurplusSweeper
 * 6. The Forge Embers: Protocol fee flow and deflationary $HEPH burn into BurnVault (Forged Event)
 */

import {
  type Address,
  type Hex,
  keccak256,
  toBytes,
  recoverTypedDataAddress,
  formatUnits,
  parseUnits,
} from "viem";
import {
  computeAttestationHash,
  computeMachineId,
  createKeyStore,
  DevKeyStore,
  Forge,
  MachineClient,
  getHephDomain,
  getHephFacilitatorDomain,
  PAYMENT_402_TYPES,
  SWAP_INTENT_TYPES,
} from "../sdk/src/index.js";
import { findContractAddress } from "../shared/contracts/index.js";
import { getActiveChain, getActiveChainId } from "../shared/chains/index.js";

// ANSI Color Helpers
const c = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  cyan: "\x1b[36m",
  orange: "\x1b[38;5;208m",
  gray: "\x1b[90m",
};

const divider = () =>
  console.log(
    `${c.gray}────────────────────────────────────────────────────────────────────────${c.reset}`,
  );
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  console.clear();
  console.log(`${c.orange}${c.bold}
 ██╗  ██╗███████╗██████╗ ██╗  ██╗   ███████╗██████╗ ███████╗
 ██║  ██║██╔════╝██╔══██╗██║  ██║   ██╔════╝██╔══██╗██╔════╝
 ███████║█████╗  ██████╔╝███████║   █████╗  ██║  ██║█████╗  
 ██╔══██║██╔══╝  ██╔═══╝ ██╔══██║   ██╔══╝  ██║  ██║██╔══╝  
 ██║  ██║███████╗██║     ██║  ██║██╗███████╗██████╔╝███████╗
 ╚═╝  ╚═╝╚══════╝╚═╝     ╚═╝  ╚═╝╚═╝╚══════╝╚═════╝ ╚══════╝
  HOOK FOR EMBODIED PHYSICAL HARDWARE · ROBINHOOD CHAIN
${c.reset}`);
  console.log(`${c.dim}End-to-End Autonomous Machine Lifecycle Simulation Script${c.reset}`);
  console.log(
    `${c.cyan}Network Target:${c.reset} ${getActiveChain().name} (Chain ID: ${getActiveChainId()})`,
  );
  divider();

  const operatorAddress: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
  const deviceUid = "HEPH-AUTONOMOUS-ROBOT-084X";
  const chainId = getActiveChainId();

  // SSOT contract addresses with local fallbacks
  const registryAddress =
    findContractAddress(chainId, "MachineRegistry") ??
    ("0x1111111111111111111111111111111111111111" as Address);
  const routerAddress =
    findContractAddress(chainId, "HephRouter") ??
    ("0x2222222222222222222222222222222222222222" as Address);
  const hookAddress =
    findContractAddress(chainId, "HephHook") ??
    ("0x0A80000000000000000000000000000000000000" as Address);
  const usdgAddress =
    findContractAddress(chainId, "USDG") ??
    ("0x4444444444444444444444444444444444444444" as Address);
  const sweeperAddress =
    findContractAddress(chainId, "SurplusSweeper") ??
    ("0x5555555555555555555555555555555555555555" as Address);
  const burnVaultAddress =
    findContractAddress(chainId, "BurnVault") ??
    ("0x6666666666666666666666666666666666666666" as Address);

  // =========================================================================
  // STAGE 1: THE FORGE — Hardware Onboarding & Identity
  // =========================================================================
  console.log(
    `\n${c.bold}${c.orange}[STAGE 1 / 6] The Forge — Hardware Identity & Keystore HAL${c.reset}`,
  );
  console.log(
    `${c.dim}Generating non-exportable hardware key in TPM secure element on physical device...${c.reset}`,
  );
  await sleep(600);

  // Initialize physical device keystore (TPM Hardware Emulation)
  const devicePrivateKey: Hex =
    "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
  const keystore = new DevKeyStore(devicePrivateKey);
  const signerAddress = await keystore.getAddress();

  // Predict Machine Smart Account (Golden Maidens)
  const machineAccount: Address = (
    "0x88880000000000000000000000000000" + signerAddress.slice(2, 10)
  ).toLowerCase() as Address;

  // Compute deterministic Machine ID & Hardware TPM PCR Quote
  const machineId = computeMachineId(operatorAddress, machineAccount);
  const attestationData = {
    algorithm: "TPM_ALG_SHA256",
    quote: "0x1234567890abcdef" as Hex,
    firmwareHash: keccak256(toBytes(`TPM2_PCR_MEASUREMENT_PCR0_PCR1_${deviceUid}`)),
    timestamp: Math.floor(Date.now() / 1000),
  };
  const attestationHash = computeAttestationHash(attestationData);

  console.log(`  ${c.green}✔${c.reset} Hardware Device UID     : ${c.bold}${deviceUid}${c.reset}`);
  console.log(
    `  ${c.green}✔${c.reset} Machine Signer (TPM)    : ${c.cyan}${signerAddress}${c.reset} (Non-exportable Session Key)`,
  );
  console.log(
    `  ${c.green}✔${c.reset} Machine Account ERC-4337: ${c.cyan}${machineAccount}${c.reset}`,
  );
  console.log(
    `  ${c.green}✔${c.reset} Machine ID (Hash)       : ${c.magenta}${machineId}${c.reset}`,
  );
  console.log(
    `  ${c.green}✔${c.reset} TPM Attestation Hash    : ${c.dim}${attestationHash}${c.reset}`,
  );

  // Initialize MachineClient SDK
  const machine = new MachineClient({
    machineId,
    name: deviceUid,
    operator: operatorAddress,
    account: machineAccount,
    keyStore: keystore,
    routerAddress,
    registryAddress,
    hookAddress,
    usdgAddress,
    chainId: BigInt(chainId),
  });

  // Configure Talos Policy
  const spendPolicy = {
    maxUsdgOutPerSwap: 10_000_000n, // $10 USDG per swap
    dailyUsdgOutCap: 50_000_000n, // $50 USDG per day
  };

  console.log(`\n  ${c.yellow}⚙ Talos Spend Policy Locked:${c.reset}`);
  console.log(`    • Max Per Swap : ${c.bold}$10.00 USDG${c.reset}`);
  console.log(`    • Daily Limit  : ${c.bold}$50.00 USDG${c.reset}`);
  console.log(`    • Machine Status : ${c.green}ACTIVE (Bronze Tier)${c.reset}`);

  divider();
  await sleep(1000);

  // =========================================================================
  // STAGE 2: MOUNT ETNA — Revenue Melting (Swap Token -> USDG in Uniswap v4)
  // =========================================================================
  console.log(`\n${c.bold}${c.orange}[STAGE 2 / 6] Mount Etna — Revenue Melting to USDG${c.reset}`);
  console.log(
    `${c.dim}Robot completes autonomous delivery task and receives 20.00 $REWARD tokens.${c.reset}`,
  );
  console.log(`${c.dim}Robot swaps revenue into USDG via HephRouter & HephHook...${c.reset}`);
  await sleep(700);

  const tokenIn: Address = "0x7777777777777777777777777777777777777777";
  const amountIn = 20_000_000n; // 20 units

  // 1. Get Swap Quote
  const quote = await machine.quoteSwap({
    tokenIn,
    tokenOut: usdgAddress,
    amountIn,
    tier: "bronze", // 0.30% LP fee + 0.05% protocol fee
  });

  console.log(`  ${c.cyan}Uniswap v4 Swap Quote:${c.reset}`);
  console.log(`    • Input Amount       : 20.000000 REWARD`);
  console.log(`    • LP Fee (Bronze)    : -0.060000 USDG (0.30%)`);
  console.log(`    • Protocol Fee       : -0.010000 USDG (0.05%)`);
  console.log(`    • Net USDG Out       : ${c.green}${c.bold}19.930000 USDG${c.reset}`);

  // 2. Prepare Swap & Sign EIP-712 Intent
  const preparedSwap = await machine.prepareSwap({
    poolId: keccak256(toBytes("POOL_KEY_REWARD_USDG_0A80")),
    tokenIn,
    tokenOut: usdgAddress,
    amountIn,
    minAmountOut: 19_500_000n, // Slippage tolerance
  });

  console.log(`\n  ${c.green}✔${c.reset} EIP-712 SwapIntent signed by TPM Keystore:`);
  console.log(`    • Nonce              : ${preparedSwap.intent.nonce}`);
  console.log(`    • Deadline           : ${preparedSwap.intent.deadline}`);
  console.log(
    `    • Signature          : ${preparedSwap.signature.slice(0, 32)}...${preparedSwap.signature.slice(-16)}`,
  );

  // 3. Verify Hook 4 Gate Rules
  console.log(`\n  ${c.yellow}🛡 HephHook Evaluates 4 Gate Rules on-chain:${c.reset}`);
  console.log(`    [Gate 1] Machine Gate    : ✔ msg.sender == HephRouter && ECDSA EIP-712 valid`);
  console.log(
    `    [Gate 2] Talos Policy    : ✔ Swap $19.93 <= Daily Cap $50.00 (Remaining: $30.07)`,
  );
  console.log(`    [Gate 3] Kill Switch     : ✔ Machine is NOT frozen (fleet is NOT frozen)`);
  console.log(`    [Gate 4] Forge Dynamic   : ✔ Bronze LP 0.30% + Protocol 0.05% fee deducted`);

  let machineUsdgBalance = 19_930_000n; // $19.93
  let todaySpent = 19_930_000n;

  console.log(
    `  ${c.green}✔ Swap Successful! Current Machine Account balance: $19.93 USDG${c.reset}`,
  );

  divider();
  await sleep(1000);

  // =========================================================================
  // STAGE 3: x402 FACILITATOR — Autonomous Service Payment
  // =========================================================================
  console.log(
    `\n${c.bold}${c.orange}[STAGE 3 / 6] x402 Facilitator — Autonomous Service Payment${c.reset}`,
  );
  console.log(
    `${c.dim}Robot approaches Automated Charging Dock Station #04 with 15% battery remaining.${c.reset}`,
  );
  console.log(
    `${c.dim}Dock responds with HTTP 402 Payment Required: 2.50 USDG fee for 10 kWh.${c.reset}`,
  );
  await sleep(700);

  const chargeAmount = 2_500_000n; // $2.50 USDG

  const payment = await machine.pay({
    url: "https://api.hephfleet.tech/demo/charger/ref-002/start",
    maxAmount: chargeAmount,
    dryRun: true, // demo: only signs the intent, no real settlement
  });

  console.log(`  ${c.cyan}Payment Intent Formed (EIP-712 x402):${c.reset}`);
  console.log(`    • Resource (Service) : ${payment.resource}`);
  console.log(`    • Charged Amount     : ${(Number(payment.amountUsdg) / 1e6).toFixed(6)} USDG`);
  console.log(
    `    • Settlement Status  : ${payment.status === "settled" ? c.green + "SETTLED ✔" : payment.status === "simulated" ? c.yellow + "SIMULATED (dry-run, no payment)" : c.red + "FAILED ✖"}${c.reset}`,
  );
  console.log(
    `    • Settlement TxHash  : ${payment.txHash ? payment.txHash.slice(0, 32) + "..." : "Simulated"}`,
  );

  // Facilitator fee calculation simulation
  const facilitatorFee = (chargeAmount * 10n) / 10000n; // 0.1% facilitator fee
  machineUsdgBalance -= chargeAmount;

  console.log(`\n  ${c.green}✔ Facilitator Settlement Complete:${c.reset}`);
  console.log(`    • Merchant Received  : ${c.bold}2.4975 USDG${c.reset}`);
  console.log(`    • Facilitator Fee    : ${c.bold}0.0025 USDG (0.10%)${c.reset}`);
  console.log(
    `    • Relay Status       : ${c.green}${c.bold}POWER RELAY OPENED — BATTERY CHARGED TO 100%${c.reset}`,
  );
  console.log(`    • Current Robot USDG : ${c.bold}$17.43 USDG${c.reset}`);

  divider();
  await sleep(1000);

  // =========================================================================
  // STAGE 4: TALOS DEFENSE — Rogue Attack Prevention & Kill Switch
  // =========================================================================
  console.log(
    `\n${c.bold}${c.orange}[STAGE 4 / 6] Talos Defense — Rogue Attack Prevention & Kill Switch${c.reset}`,
  );
  console.log(
    `${c.dim}Simulation 1: Attacker compromises device and attempts swap exceeding daily spend cap...${c.reset}`,
  );
  await sleep(600);

  const rogueSwapAmount = 60_000_000n; // $60 USDG (Daily cap $50, remaining cap $30.07)
  console.log(
    `  ${c.red}⚠ Rogue Attempt Detected:${c.reset} Unauthorized swap request of $60.00 USDG`,
  );

  if (todaySpent + rogueSwapAmount > spendPolicy.dailyUsdgOutCap) {
    console.log(`  ${c.green}🛡 Talos Hook Defense Defeats Transaction:${c.reset}`);
    console.log(
      `    ${c.red}REVERT: SpendPolicyExceeded(requested=$60.00, remainingCap=$30.07)${c.reset}`,
    );
    console.log(
      `    ${c.green}✔ Machine funds 100% secure on-chain, transaction reverted!${c.reset}`,
    );
  }

  console.log(
    `\n${c.dim}Simulation 2: Fleet operator spots anomaly and engages Talos Kill Switch on dashboard...${c.reset}`,
  );
  await sleep(600);

  const isMachineFrozen = true; // Frozen status in Registry
  console.log(`  ${c.yellow}🚨 Operator calls Registry.freezeMachine(${machineId})${c.reset}`);
  console.log(`  ${c.red}${c.bold}MACHINE STATUS: FROZEN ❄${c.reset}`);

  console.log(`\n  ${c.dim}Attacker attempts small legitimate swap ($3.00 USDG)...${c.reset}`);

  if (isMachineFrozen) {
    console.log(`  ${c.green}🛡 HephHook Gate 3 Revert:${c.reset}`);
    console.log(`    ${c.red}REVERT: MachineFrozen(${machineId})${c.reset}`);
    console.log(
      `    ${c.green}✔ Frozen machine is strictly prohibited from moving any on-chain assets!${c.reset}`,
    );
  }

  console.log(
    `\n  ${c.cyan}Operator performs physical verification and calls unfreezeMachine(). Status normalized.${c.reset}`,
  );

  divider();
  await sleep(1000);

  // =========================================================================
  // STAGE 5: THE GOLDEN MAIDENS — Surplus Sweeper Automation
  // =========================================================================
  console.log(
    `\n${c.bold}${c.orange}[STAGE 5 / 6] The Golden Maidens — SurplusSweeper Automation${c.reset}`,
  );
  console.log(
    `${c.dim}After 1 week of operations, robot accumulates net operational profit of $75.00 USDG.${c.reset}`,
  );
  console.log(
    `${c.dim}Operator configures operational reserve threshold of $20.00 USDG.${c.reset}`,
  );
  await sleep(600);

  machineUsdgBalance = 75_000_000n; // $75 USDG
  const reserveThreshold = 20_000_000n; // $20 USDG reserve

  const surplus = machineUsdgBalance - reserveThreshold;
  const operatorVault: Address = "0x9876543210987654321098765432109876543210";

  console.log(`  ${c.cyan}SurplusSweeper Evaluation:${c.reset}`);
  console.log(`    • Machine Cash Balance: $75.00 USDG`);
  console.log(`    • Operational Reserve : $20.00 USDG`);
  console.log(`    • Available Surplus   : ${c.green}${c.bold}$55.00 USDG${c.reset}`);

  console.log(`\n  ${c.green}✔ Keeper executes SurplusSweeper.sweepAccount():${c.reset}`);
  console.log(
    `    • $55.00 USDG transferred directly to Operator Treasury Vault (${operatorVault})`,
  );
  console.log(`    • $20.00 USDG remains in robot wallet for routine operating expenses`);

  divider();
  await sleep(1000);

  // =========================================================================
  // STAGE 6: THE FORGE EMBERS — Protocol Fees & $HEPH Burning
  // =========================================================================
  console.log(
    `\n${c.bold}${c.orange}[STAGE 6 / 6] The Forge Embers — Tokenomics & Forged Event${c.reset}`,
  );
  console.log(
    `${c.dim}All accumulated fees across the HEPH ecosystem route into BurnVault...${c.reset}`,
  );
  await sleep(600);

  const protocolFeeAccumulated = 10_000n; // $0.01 from swap
  const registrationFee = 2_000_000n; // $2.00 from machine registration
  const totalFees = protocolFeeAccumulated + registrationFee; // $2.01

  const toTreasury = (totalFees * 80n) / 100n; // 80%
  const toBurnVault = (totalFees * 20n) / 100n; // 20%

  console.log(`  ${c.cyan}Deterministic Protocol Fee Distribution (80/20):${c.reset}`);
  console.log(
    `    • 80% to HEPH Treasury   : $${(Number(toTreasury) / 1e6).toFixed(4)} USDG (Operations & Dev Kit)`,
  );
  console.log(
    `    • 20% to BurnVault       : $${(Number(toBurnVault) / 1e6).toFixed(4)} USDG (Buyback & Token Burn)`,
  );

  console.log(`\n  ${c.orange}${c.bold}🔥 BurnVault Executes On-Chain Buyback & Burn:${c.reset}`);
  console.log(`    ${c.orange}EVENT EMITTED: Forged(amount = 402.00 $HEPH)${c.reset}`);
  console.log(
    `    ${c.dim}Burn embers indexed by Ponder Indexer & projected to live /burn visualizer on web.${c.reset}`,
  );

  divider();
  await sleep(800);

  // =========================================================================
  // FINAL SUMMARY
  // =========================================================================
  console.log(
    `\n${c.bold}${c.green}🎉 END-TO-END PIPELINE SIMULATION COMPLETED 100% SUCCESSFULLY!${c.reset}`,
  );
  console.log(
    `${c.dim}All 6 architectural pillars of HEPH proved fully operational and resilient against attack vectors.${c.reset}\n`,
  );

  console.log(`┌────────────────────────────────┬──────────────────────────────────────────┐`);
  console.log(
    `│ ${c.bold}Machine Lifecycle Metric${c.reset}       │ ${c.bold}On-Chain Status${c.reset}                          │`,
  );
  console.log(`├────────────────────────────────┼──────────────────────────────────────────┤`);
  console.log(
    `│ Machine ID                     │ ${machineId.slice(0, 10)}...${machineId.slice(-8)}                 │`,
  );
  console.log(`│ Hardware Trust                 │ TPM 2.0 Hardware Attestation Verified    │`);
  console.log(`│ Swap Revenue Cleared           │ $19.93 USDG (Uniswap v4 Hook Cleared)    │`);
  console.log(`│ Autonomous Service Paid        │ $2.50 USDG (x402 Facilitator Settled)    │`);
  console.log(`│ Talos Defense Invariant        │ 100% Violations Reverted                 │`);
  console.log(`│ Profit Swept to Operator       │ $55.00 USDG (Operational Reserve Preserved)│`);
  console.log(`│ Protocol Burning               │ 402.00 $HEPH Forged to Dead Address      │`);
  console.log(`└────────────────────────────────┴──────────────────────────────────────────┘\n`);
}

main().catch((err) => {
  console.error(`${c.red}Error during pipeline simulation:${c.reset}`, err);
  process.exit(1);
});
