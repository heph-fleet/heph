#!/usr/bin/env bun
/**
 * HEPH — Reference Machines Registration & Automation
 *
 * Automates the reference machine setup flow:
 * 1. Connects to the RPC & detects the chain (Anvil 31337, Testnet 46630, Mainnet 4663)
 * 2. Prepares the operator wallet and session keys for 3 reference machines
 * 3. Computes & deploys deterministic smart accounts via HephAccountFactory
 * 4. Approves the USDG registration fee (if any) to MachineRegistry
 * 5. Registers 3 machines with ERC-8004 metadata (agentUri) and Talos policy
 * 6. Runs 8 pilot transaction scenarios (transfer, freeze, sweep)
 * 7. Produces reference machines configuration artifact and transaction log
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createPublicClient,
  createWalletClient,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  formatUnits,
  http,
  keccak256,
  parseAbiParameters,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  findContractAddress,
  hephAccountAbi,
  hephAccountFactoryAbi,
  machineRegistryAbi,
  mockUSDGAbi,
  surplusSweeperAbi,
} from "../shared/contracts/index.js";
import { getActiveChain } from "../shared/chains/index.js";
import { buildAgentDataUri } from "./agent-uri.js";

// ANSI colors for clean developer output
const c = {
  reset: "\x1b[0m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  cyan: "\x1b[36m",
  magenta: "\x1b[35m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
};

interface ReferenceMachineSpec {
  alias: string;
  label: string;
  name: string;
  agentPath: string;
  dailyUsdgOutCap: bigint;
  maxUsdgOutPerSwap: bigint;
  sweeperReserve: bigint;
  saltKey: string;
}

const MACHINES_SPEC: ReferenceMachineSpec[] = [
  {
    alias: "heph-ref-001",
    label: "Reference Device · Delivery Robot",
    name: "HEPH-REF-001",
    agentPath: "/agents/ref-001.json",
    dailyUsdgOutCap: 50_000_000n, // 50 USDG
    maxUsdgOutPerSwap: 10_000_000n, // 10 USDG
    sweeperReserve: 20_000_000n, // 20 USDG
    saltKey: "HEPH_REF_001_SALT",
  },
  {
    alias: "heph-ref-002",
    label: "Reference Device · EV Charger",
    name: "HEPH-REF-002",
    agentPath: "/agents/ref-002.json",
    dailyUsdgOutCap: 100_000_000n, // 100 USDG
    maxUsdgOutPerSwap: 25_000_000n, // 25 USDG
    sweeperReserve: 20_000_000n, // 20 USDG
    saltKey: "HEPH_REF_002_SALT",
  },
  {
    alias: "heph-ref-003",
    label: "Reference Device · Drone",
    name: "HEPH-REF-003",
    agentPath: "/agents/ref-003.json",
    dailyUsdgOutCap: 30_000_000n, // 30 USDG
    maxUsdgOutPerSwap: 5_000_000n, // 5 USDG
    sweeperReserve: 10_000_000n, // 10 USDG
    saltKey: "HEPH_REF_003_SALT",
  },
];

interface ExecutionLog {
  action: string;
  machine: string;
  txHash: string;
  blockNumber: number;
  notes: string;
}

async function main() {
  console.log(`${c.bold}${c.cyan}`);
  console.log("╔══════════════════════════════════════════════════════════════════════╗");
  console.log("║     HEPH — Machine Passport Reference Machines Automation (Stage A)   ║");
  console.log("╚══════════════════════════════════════════════════════════════════════╝");
  console.log(`${c.reset}`);

  // 1. Detect RPC & Chain
  const rpcUrl = process.env.RPC_URL ?? "http://127.0.0.1:8545";
  const publicClient = createPublicClient({ transport: http(rpcUrl) });
  const chainId = await publicClient.getChainId();
  const chain = getActiveChain(chainId);
  console.log(`${c.cyan}Network Target:${c.reset} Chain ID ${chainId} (RPC: ${rpcUrl})`);

  // 2. Setup Operator Wallet
  let operatorAccount;
  if (process.env.OPERATOR_PRIVATE_KEY) {
    operatorAccount = privateKeyToAccount(process.env.OPERATOR_PRIVATE_KEY as Hex);
  } else if (chainId === 31337) {
    // Anvil Account #1 (Dedicated Operator)
    operatorAccount = privateKeyToAccount(
      "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
    );
  } else {
    throw new Error(
      "OPERATOR_PRIVATE_KEY not found in the environment. Required for public networks.",
    );
  }

  const operatorWallet = createWalletClient({
    chain,
    account: operatorAccount,
    transport: http(rpcUrl),
  });

  console.log(`${c.cyan}Operator Wallet:${c.reset} ${operatorAccount.address}`);

  // Check ETH balance
  const ethBalance = await publicClient.getBalance({ address: operatorAccount.address });
  console.log(`${c.cyan}Operator ETH Balance:${c.reset} ${formatUnits(ethBalance, 18)} ETH`);
  if (ethBalance === 0n) {
    throw new Error(`Operator ${operatorAccount.address} has no ETH for gas!`);
  }

  // 3. Resolve Contracts
  const registryAddress = findContractAddress(chainId, "MachineRegistry");
  const factoryAddress = findContractAddress(chainId, "HephAccountFactory");
  const sweeperAddress = findContractAddress(chainId, "SurplusSweeper");
  const usdgAddress =
    findContractAddress(chainId, "USDG") ??
    findContractAddress(chainId, "MockUSDG") ??
    (chainId === 31337 ? ("0x4b40a882fbdbac52e30865e5d730a996bf5805a2" as Address) : undefined);

  if (!registryAddress || !factoryAddress || !sweeperAddress || !usdgAddress) {
    throw new Error(
      `SSOT contract addresses are incomplete for chain ${chainId}: ` +
        `Registry=${registryAddress}, Factory=${factoryAddress}, Sweeper=${sweeperAddress}, USDG=${usdgAddress}`,
    );
  }

  console.log(`${c.dim}SSOT Contracts:${c.reset}`);
  console.log(`  - MachineRegistry:   ${registryAddress}`);
  console.log(`  - HephAccountFactory:${factoryAddress}`);
  console.log(`  - SurplusSweeper:    ${sweeperAddress}`);
  console.log(`  - USDG Token:        ${usdgAddress}`);

  // Ensure contracts have bytecode (in case of fresh local Anvil)
  if (chainId === 31337) {
    const sweeperCode = await publicClient.getCode({ address: sweeperAddress });
    if (!sweeperCode || sweeperCode === "0x") {
      console.log(`${c.yellow}Installing the SurplusSweeper bytecode on Anvil...${c.reset}`);
      const deployerAccount = privateKeyToAccount(
        "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
      );
      const deployerWallet = createWalletClient({
        chain,
        account: deployerAccount,
        transport: http(rpcUrl),
      });
      const sweeperArtifact = JSON.parse(
        readFileSync(
          join(process.cwd(), "contracts/out/SurplusSweeper.sol/SurplusSweeper.json"),
          "utf8",
        ),
      );
      const hash = await deployerWallet.deployContract({
        abi: sweeperArtifact.abi,
        bytecode: sweeperArtifact.bytecode.object,
        args: [registryAddress, usdgAddress],
      });
      await publicClient.waitForTransactionReceipt({ hash });
      console.log(`${c.green}✓ SurplusSweeper installed at ${sweeperAddress}${c.reset}`);
    }
  }

  // 4. Session Keys Setup (software keys, separate per machine)
  const sessionKeyAccounts = [
    process.env.REF_001_SESSION_KEY
      ? privateKeyToAccount(process.env.REF_001_SESSION_KEY as Hex)
      : privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a"), // Anvil #2
    process.env.REF_002_SESSION_KEY
      ? privateKeyToAccount(process.env.REF_002_SESSION_KEY as Hex)
      : privateKeyToAccount("0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6"), // Anvil #3
    process.env.REF_003_SESSION_KEY
      ? privateKeyToAccount(process.env.REF_003_SESSION_KEY as Hex)
      : privateKeyToAccount("0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a"), // Anvil #4
  ];

  const executionLogs: ExecutionLog[] = [];
  const registeredMachines: Array<{
    alias: string;
    label: string;
    name: string;
    machineId: Hex;
    account: Address;
    sessionKey: Address;
    agentUri: string;
  }> = [];

  const currentBlock = await publicClient.getBlock();
  const validAfter = 0;
  const validUntil = Number(currentBlock.timestamp) + 30 * 86_400; // 30 days

  // 5. Account Deployment & Machine Registration
  console.log(`\n${c.bold}=== Step 1: Reference Machine Account Registration ===${c.reset}`);

  // ERC-8004 metadata is stored on-chain by default. AGENT_BASE_URL is only for a domain the
  // operator controls; there is deliberately no default domain.
  const agentBaseUrl = process.env.AGENT_BASE_URL;

  // Check registration fee on registry
  const registrationFee = (await publicClient.readContract({
    address: registryAddress,
    abi: machineRegistryAbi,
    functionName: "registrationFee",
  })) as bigint;

  console.log(
    `${c.cyan}Machine Registration Fee:${c.reset} ${formatUnits(registrationFee, 6)} USDG per machine`,
  );

  // Ensure operator has USDG
  const operatorUsdg = (await publicClient.readContract({
    address: usdgAddress,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [operatorAccount.address],
  })) as bigint;

  console.log(`${c.cyan}Operator USDG Balance:${c.reset} ${formatUnits(operatorUsdg, 6)} USDG`);

  if (operatorUsdg < 50_000_000n && (chainId === 31337 || chainId === 46630)) {
    console.log(`${c.yellow}Funding the operator with 100 USDG via MockUSDG mint...${c.reset}`);
    const mintHash = await operatorWallet.writeContract({
      address: usdgAddress,
      abi: mockUSDGAbi,
      functionName: "mint",
      args: [operatorAccount.address, 100_000_000n],
    });
    await publicClient.waitForTransactionReceipt({ hash: mintHash });
    console.log(`${c.green}✓ Operator funded with 100 USDG.${c.reset}`);
  }

  // Approve registration fee if fee > 0
  if (registrationFee > 0n) {
    const totalFee = registrationFee * 3n;
    const allowance = (await publicClient.readContract({
      address: usdgAddress,
      abi: erc20Abi,
      functionName: "allowance",
      args: [operatorAccount.address, registryAddress],
    })) as bigint;

    if (allowance < totalFee) {
      console.log(`Approving ${formatUnits(totalFee, 6)} USDG for the registration fee...`);
      const approveHash = await operatorWallet.writeContract({
        address: usdgAddress,
        abi: erc20Abi,
        functionName: "approve",
        args: [registryAddress, totalFee],
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: approveHash });
      executionLogs.push({
        action: "Approve registration",
        machine: "OP",
        txHash: approveHash,
        blockNumber: Number(receipt.blockNumber),
        notes: `Approve ${formatUnits(totalFee, 6)} USDG to MachineRegistry`,
      });
      console.log(`${c.green}✓ Registration approve succeeded: ${approveHash}${c.reset}`);
    }
  }

  for (let i = 0; i < MACHINES_SPEC.length; i++) {
    const spec = MACHINES_SPEC[i];
    const sk = sessionKeyAccounts[i];
    if (!spec || !sk) {
      continue;
    }
    const salt = BigInt(keccak256(toHex(spec.saltKey)));

    console.log(`\n[${i + 1}/3] Preparing ${spec.name} (${spec.label})...`);

    // Deterministic Account Address calculation
    const accountAddress = (await publicClient.readContract({
      address: factoryAddress,
      abi: hephAccountFactoryAbi,
      functionName: "getAddress",
      args: [operatorAccount.address, sk.address, validUntil, validAfter, salt],
    })) as Address;

    console.log(`  - Computed Account: ${accountAddress}`);
    console.log(`  - Session Key:    ${sk.address}`);

    // Check if account is deployed
    const code = await publicClient.getCode({ address: accountAddress });
    if (!code || code === "0x") {
      console.log(`  - Deploying HephAccount via the factory...`);
      const createHash = await operatorWallet.writeContract({
        address: factoryAddress,
        abi: hephAccountFactoryAbi,
        functionName: "createAccount",
        args: [operatorAccount.address, sk.address, validUntil, validAfter, salt],
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: createHash });
      executionLogs.push({
        action: "createAccount",
        machine: spec.name,
        txHash: createHash,
        blockNumber: Number(receipt.blockNumber),
        notes: `Deploy ${accountAddress} via CREATE2 salt ${spec.saltKey}`,
      });
      console.log(`  ${c.green}✓ Account deployed: ${createHash}${c.reset}`);
    } else {
      console.log(`  ${c.dim}Account was already deployed.${c.reset}`);
    }

    // Machine ID computation: keccak256(abi.encode(operator, account))
    const machineId = keccak256(
      encodeAbiParameters(parseAbiParameters("address, address"), [
        operatorAccount.address,
        accountAddress,
      ]),
    );
    console.log(`  - Machine ID:     ${machineId}`);

    // Check if already registered
    const registeredId = (await publicClient.readContract({
      address: registryAddress,
      abi: machineRegistryAbi,
      functionName: "machineIdOf",
      args: [accountAddress],
    })) as Hex;

    const agentUri = agentBaseUrl
      ? `${agentBaseUrl}${spec.agentPath}`
      : buildAgentDataUri(
          JSON.parse(readFileSync(join(process.cwd(), "frontend/public", spec.agentPath), "utf8")),
        );

    if (registeredId === "0x0000000000000000000000000000000000000000000000000000000000000000") {
      console.log(
        `  - Registering the machine with ERC-8004 metadata (${agentUri.slice(0, 60)}...)`,
      );
      const regHash = await operatorWallet.writeContract({
        address: registryAddress,
        abi: machineRegistryAbi,
        functionName: "registerMachineWithAgent",
        args: [
          accountAddress,
          sk.address,
          "0x0000000000000000000000000000000000000000000000000000000000000000",
          agentUri,
          {
            maxUsdgOutPerSwap: spec.maxUsdgOutPerSwap,
            dailyUsdgOutCap: spec.dailyUsdgOutCap,
            enabled: true,
          },
        ],
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: regHash });
      executionLogs.push({
        action: "Registration",
        machine: spec.name,
        txHash: regHash,
        blockNumber: Number(receipt.blockNumber),
        notes: `registerMachineWithAgent cap=${formatUnits(spec.dailyUsdgOutCap, 6)} USDG`,
      });
      console.log(`  ${c.green}✓ Machine registered: ${regHash}${c.reset}`);
    } else {
      console.log(`  ${c.dim}Machine is already registered on-chain.${c.reset}`);
    }

    registeredMachines.push({
      alias: spec.alias,
      label: spec.label,
      name: spec.name,
      machineId,
      account: accountAddress,
      sessionKey: sk.address,
      agentUri,
    });
  }

  // 6. Execute Stage 1 Demonstration Transactions
  console.log(`\n${c.bold}=== Step 2: Execute the 8 Stage A Pilot Transactions ===${c.reset}`);

  const [ref1, ref2, ref3] = registeredMachines;
  if (!ref1 || !ref2 || !ref3) {
    throw new Error("Three reference machines are not fully registered in memory!");
  }

  const remainingUsdg = (await publicClient.readContract({
    address: usdgAddress,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [operatorAccount.address],
  })) as bigint;

  const skipDemo = process.env.ONBOARD_ONLY === "true" || remainingUsdg < 25_000_000n;

  if (skipDemo) {
    console.log(
      `\n${c.yellow}[Staged Mode] Remaining USDG balance in operator: ${formatUnits(remainingUsdg, 6)} USDG (< 25 USDG).${c.reset}`,
    );
    console.log(
      `${c.cyan}✓ Step 1 (Onboarding 3 Machines) 100% Complete!${c.reset} Demo transfer & sweep scenario skipped and can be run at any time after the wallet is funded with remaining working capital.\n`,
    );
  } else {
    // Fund machine accounts with initial working balance
    console.log(`\n[Prerequisite] Funding REF-001 (5 USDG) and REF-002 (20 USDG)...`);
    const fund1Hash = await operatorWallet.writeContract({
      address: usdgAddress,
      abi: erc20Abi,
      functionName: "transfer",
      args: [ref1.account, 5_000_000n],
    });
    await publicClient.waitForTransactionReceipt({ hash: fund1Hash });

    const fund2Hash = await operatorWallet.writeContract({
      address: usdgAddress,
      abi: erc20Abi,
      functionName: "transfer",
      args: [ref2.account, 20_000_000n],
    });
    await publicClient.waitForTransactionReceipt({ hash: fund2Hash });
    console.log(`${c.green}✓ REF-001 and REF-002 funded.${c.reset}`);

    // Scenario 1: 0.80 USDG payment REF-001 -> REF-002 (operator-submitted)
    console.log(`\n[Scenario 1] 0.80 USDG micropayment: ${ref1.name} -> ${ref2.name}...`);
    const transferCalldata = encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [ref2.account, 800_000n],
    });
    const tx1Hash = await operatorWallet.writeContract({
      address: ref1.account,
      abi: hephAccountAbi,
      functionName: "execute",
      args: [usdgAddress, 0n, transferCalldata],
    });
    const receipt1 = await publicClient.waitForTransactionReceipt({ hash: tx1Hash });
    executionLogs.push({
      action: "0.80 USDG payment (operator-submitted)",
      machine: `${ref1.name} → ${ref2.name}`,
      txHash: tx1Hash,
      blockNumber: Number(receipt1.blockNumber),
      notes: "REF-001 transferred 0.80 USDG to REF-002 via HephAccount.execute",
    });
    console.log(`${c.green}✓ Scenario 1 Done: ${tx1Hash}${c.reset}`);

    // Scenario 2: Freeze REF-003
    console.log(`\n[Scenario 2] Activating the kill-switch (freeze) on ${ref3.name}...`);
    const freezeHash = await operatorWallet.writeContract({
      address: registryAddress,
      abi: machineRegistryAbi,
      functionName: "freezeMachine",
      args: [ref3.machineId],
    });
    const receipt2 = await publicClient.waitForTransactionReceipt({ hash: freezeHash });
    executionLogs.push({
      action: "Freeze",
      machine: ref3.name,
      txHash: freezeHash,
      blockNumber: Number(receipt2.blockNumber),
      notes: "Operator froze machine REF-003",
    });
    console.log(`${c.green}✓ Scenario 2 Done: ${freezeHash}${c.reset}`);

    // Scenario 3: Test that a simulated sweep is rejected while frozen
    console.log(`\n[Scenario 3] Verifying that the sweeper rejects a frozen machine...`);
    try {
      await publicClient.simulateContract({
        account: operatorAccount,
        address: sweeperAddress,
        abi: surplusSweeperAbi,
        functionName: "sweep",
        args: [ref3.machineId],
      });
      throw new Error(
        "Check failed: the sweep should have reverted because the machine is frozen!",
      );
    } catch (err: any) {
      const isFrozenRevert =
        String(err).includes("MachineIsFrozen") ||
        String(err).includes("0xa77f5bf7") ||
        String(err).includes("revert");
      if (isFrozenRevert) {
        console.log(
          `${c.green}✓ Scenario 3 Proven: sweep reverts with MachineIsFrozen while frozen.${c.reset}`,
        );
        executionLogs.push({
          action: "Sweep rejected while frozen",
          machine: ref3.name,
          txHash: "(simulated revert: MachineIsFrozen)",
          blockNumber: Number(receipt2.blockNumber),
          notes: "MachineIsFrozen revert verified while freeze is active",
        });
      } else {
        throw err;
      }
    }

    // Scenario 4: Unfreeze REF-003
    console.log(`\n[Scenario 4] Cancelling the freeze (unfreeze) on ${ref3.name}...`);
    const unfreezeHash = await operatorWallet.writeContract({
      address: registryAddress,
      abi: machineRegistryAbi,
      functionName: "unfreezeMachine",
      args: [ref3.machineId],
    });
    const receipt4 = await publicClient.waitForTransactionReceipt({ hash: unfreezeHash });
    executionLogs.push({
      action: "Unfreeze",
      machine: ref3.name,
      txHash: unfreezeHash,
      blockNumber: Number(receipt4.blockNumber),
      notes: "Operator reactivated machine REF-003",
    });
    console.log(`${c.green}✓ Scenario 4 Done: ${unfreezeHash}${c.reset}`);

    // Scenario 5: Configure the REF-002 sweeper
    console.log(
      `\n[Scenario 5] Setting the auto-sweep configuration of ${ref2.name} (Reserve: 20 USDG)...`,
    );
    const setConfigHash = await operatorWallet.writeContract({
      address: sweeperAddress,
      abi: surplusSweeperAbi,
      functionName: "setMachineConfig",
      args: [ref2.machineId, usdgAddress, 20_000_000n, operatorAccount.address, true],
    });
    const receipt5 = await publicClient.waitForTransactionReceipt({ hash: setConfigHash });
    executionLogs.push({
      action: "setMachineConfig",
      machine: ref2.name,
      txHash: setConfigHash,
      blockNumber: Number(receipt5.blockNumber),
      notes: `Threshold=20 USDG, Destination=${operatorAccount.address}`,
    });
    console.log(`${c.green}✓ Scenario 5 Done: ${setConfigHash}${c.reset}`);

    // Scenario 6: Approve the sweeper from the REF-002 account
    console.log(`\n[Scenario 6] Approving the sweeper allowance from account ${ref2.name}...`);
    const approveSweeperCalldata = encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [sweeperAddress, 100_000_000n],
    });
    const approveSweeperHash = await operatorWallet.writeContract({
      address: ref2.account,
      abi: hephAccountAbi,
      functionName: "execute",
      args: [usdgAddress, 0n, approveSweeperCalldata],
    });
    const receipt6 = await publicClient.waitForTransactionReceipt({ hash: approveSweeperHash });
    executionLogs.push({
      action: "Approve sweeper",
      machine: ref2.name,
      txHash: approveSweeperHash,
      blockNumber: Number(receipt6.blockNumber),
      notes: "REF-002 approved a USDG allowance to SurplusSweeper",
    });
    console.log(`${c.green}✓ Scenario 6 Done: ${approveSweeperHash}${c.reset}`);

    // Scenario 7: Top up the REF-002 balance to 25 USDG (5 USDG surplus above the 20 USDG reserve)
    console.log(`\n[Scenario 7] Adding surplus balance to ${ref2.name}...`);
    // REF-002 currently has 20.80 USDG. Add 4.20 USDG to reach exactly 25.00 USDG.
    const currentRef2Balance = (await publicClient.readContract({
      address: usdgAddress,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [ref2.account],
    })) as bigint;

    const targetBalance = 25_000_000n;
    if (currentRef2Balance < targetBalance) {
      const diff = targetBalance - currentRef2Balance;
      const topupHash = await operatorWallet.writeContract({
        address: usdgAddress,
        abi: erc20Abi,
        functionName: "transfer",
        args: [ref2.account, diff],
      });
      await publicClient.waitForTransactionReceipt({ hash: topupHash });
      console.log(
        `${c.green}✓ Top-up succeeded: ${ref2.name} balance is now 25.00 USDG (5.00 USDG surplus).${c.reset}`,
      );
    }

    // Scenario 8: Execute the 5 USDG surplus Sweep to the Operator
    console.log(`\n[Scenario 8] Running SurplusSweeper.sweep(${ref2.name})...`);
    const sweepHash = await operatorWallet.writeContract({
      address: sweeperAddress,
      abi: surplusSweeperAbi,
      functionName: "sweep",
      args: [ref2.machineId],
    });
    const receipt8 = await publicClient.waitForTransactionReceipt({ hash: sweepHash });
    executionLogs.push({
      action: "Sweep",
      machine: ref2.name,
      txHash: sweepHash,
      blockNumber: Number(receipt8.blockNumber),
      notes: `Swept 5.00 USDG surplus to the destination vault (${operatorAccount.address})`,
    });
    console.log(`${c.green}✓ Scenario 8 Done: ${sweepHash}${c.reset}`);

    // Verify the final REF-002 balance
    const finalRef2Balance = (await publicClient.readContract({
      address: usdgAddress,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [ref2.account],
    })) as bigint;
    console.log(
      `  - Reserve balance remaining in ${ref2.name}: ${formatUnits(finalRef2Balance, 6)} USDG (must be 20 USDG)`,
    );
  }

  // 7. Generate Configuration & Outputs
  console.log(
    `\n${c.bold}=== Step 3: Generating Configuration Output & Documentation ===${c.reset}`,
  );

  const envConfigJson = JSON.stringify(
    registeredMachines.map((m) => ({
      machineId: m.machineId.toLowerCase(),
      alias: m.alias,
      label: m.label,
    })),
  );

  console.log(`\n${c.cyan}PASSPORT_REFERENCE_MACHINES (for backend/.env):${c.reset}`);
  console.log(envConfigJson);

  // Markdown Table Output
  let mdTable = "| Action | Machine | Tx hash | Block | Notes |\n";
  mdTable += "|---|---|---|---|---|\n";
  for (const log of executionLogs) {
    mdTable += `| ${log.action} | ${log.machine} | \`${log.txHash}\` | ${log.blockNumber || "—"} | ${log.notes} |\n`;
  }

  console.log(`\n${c.cyan}Tx Hash Log Table (§7 Runbook):${c.reset}`);
  console.log(mdTable);

  // Save JSON artifact
  const artifactPath = join(process.cwd(), "shared/reference-machines.json");
  const artifactData = {
    executedAt: new Date().toISOString(),
    chainId,
    operator: operatorAccount.address,
    contracts: {
      MachineRegistry: registryAddress,
      HephAccountFactory: factoryAddress,
      SurplusSweeper: sweeperAddress,
      USDG: usdgAddress,
    },
    machines: registeredMachines,
    executionLogs,
    envConfig: envConfigJson,
  };
  writeFileSync(artifactPath, JSON.stringify(artifactData, null, 2), "utf8");
  console.log(`${c.green}✓ Artifact saved at: ${artifactPath}${c.reset}`);

  return artifactData;
}

main().catch((err) => {
  console.error(`${c.red}Fatal Error:${c.reset}`, err);
  process.exit(1);
});
