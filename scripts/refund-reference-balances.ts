#!/usr/bin/env bun
/**
 * HEPH — Refund Reference Balances Script
 *
 * Returns 100% of the USDG balance from the reference machine Smart Accounts (REF-001, REF-002, REF-003)
 * and the Operator Wallet back to the Company Treasury address (COMPANY_TREASURY_ADDRESS).
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  formatUnits,
  http,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { findContractAddress, hephAccountAbi } from "../shared/contracts/index.js";
import { getActiveChain } from "../shared/chains/index.js";

// ANSI colors
const c = {
  reset: "\x1b[0m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  cyan: "\x1b[36m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
};

async function main() {
  console.log(
    `\n${c.bold}${c.cyan}╔══════════════════════════════════════════════════════════════════════╗${c.reset}`,
  );
  console.log(
    `${c.bold}${c.cyan}║         HEPH — Company Treasury Balance Refund                          ║${c.reset}`,
  );
  console.log(
    `${c.bold}${c.cyan}╚══════════════════════════════════════════════════════════════════════╝${c.reset}\n`,
  );

  const chainId = Number(process.env.CHAIN_ID ?? 4663); // Default mainnet 4663
  const chain = getActiveChain(chainId);
  const rpcUrl =
    process.env.RPC_URL ??
    (chainId === 4663
      ? "https://rpc.mainnet.chain.robinhood.com"
      : chainId === 46630
        ? "https://rpc.testnet.chain.robinhood.com"
        : "http://127.0.0.1:8545");

  const publicClient = createPublicClient({
    chain,
    transport: http(rpcUrl),
  });

  const operatorPk = process.env.OPERATOR_PRIVATE_KEY;
  if (!operatorPk) {
    throw new Error("OPERATOR_PRIVATE_KEY not found in the environment!");
  }

  const operatorAccount = privateKeyToAccount(operatorPk as Hex);
  const operatorWallet = createWalletClient({
    account: operatorAccount,
    transport: http(rpcUrl),
  });

  // Withdrawal target (Company Treasury)
  const companyTreasuryAddress = (process.env.COMPANY_TREASURY_ADDRESS ??
    operatorAccount.address) as Address;

  console.log(`${c.cyan}Target Network:${c.reset} ${chain.name} (Chain ID ${chainId})`);
  console.log(`${c.cyan}Operator Wallet:${c.reset} ${operatorAccount.address}`);
  console.log(
    `${c.cyan}Destination Treasury Address (Refund):${c.reset} ${companyTreasuryAddress}\n`,
  );

  // Look up the USDG token address
  const usdgAddress =
    findContractAddress(chainId, "USDG") ??
    findContractAddress(chainId, "MockUSDG") ??
    (chainId === 31337 ? ("0x4b40a882fbdbac52e30865e5d730a996bf5805a2" as Address) : undefined);

  if (!usdgAddress) {
    throw new Error(`USDG contract address not found for chain ID ${chainId}!`);
  }

  // Read the reference-machines.json artifact
  const artifactPath = join(process.cwd(), "docs/plans/machine-passport/reference-machines.json");
  if (!existsSync(artifactPath)) {
    throw new Error("Artifact docs/plans/machine-passport/reference-machines.json not found!");
  }

  const artifact = JSON.parse(readFileSync(artifactPath, "utf8"));
  const machines: Array<{ alias: string; name: string; account: Address }> =
    artifact.machines ?? [];

  let totalRefunded = 0n;

  // 1. Withdraw the balance from each reference machine Smart Account
  for (const m of machines) {
    const bal = (await publicClient.readContract({
      address: usdgAddress,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [m.account],
    })) as bigint;

    console.log(`Checking balance of ${m.name} (${m.account})...`);
    console.log(`  - Current balance: ${formatUnits(bal, 6)} USDG`);

    if (bal > 0n) {
      console.log(`  - Withdrawing ${formatUnits(bal, 6)} USDG to ${companyTreasuryAddress}...`);
      const transferCalldata = encodeFunctionData({
        abi: erc20Abi,
        functionName: "transfer",
        args: [companyTreasuryAddress, bal],
      });

      const txHash = await operatorWallet.writeContract({
        address: m.account,
        abi: hephAccountAbi,
        functionName: "execute",
        args: [usdgAddress, 0n, transferCalldata],
      });

      await publicClient.waitForTransactionReceipt({ hash: txHash });
      console.log(`  ${c.green}✓ Withdrawn successfully! Tx Hash: ${txHash}${c.reset}`);
      totalRefunded += bal;
    } else {
      console.log(`  ${c.dim}Balance is 0, nothing to withdraw.${c.reset}`);
    }
  }

  // 2. Withdraw the remaining USDG in the Operator wallet if the destination treasury differs from the operator
  if (companyTreasuryAddress.toLowerCase() !== operatorAccount.address.toLowerCase()) {
    const opUsdgBal = (await publicClient.readContract({
      address: usdgAddress,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [operatorAccount.address],
    })) as bigint;

    console.log(
      `\nChecking the USDG balance in the Operator Wallet (${operatorAccount.address})...`,
    );
    console.log(`  - Current balance: ${formatUnits(opUsdgBal, 6)} USDG`);

    if (opUsdgBal > 0n) {
      console.log(`  - Sending ${formatUnits(opUsdgBal, 6)} USDG to ${companyTreasuryAddress}...`);
      const txHash = await operatorWallet.writeContract({
        address: usdgAddress,
        abi: erc20Abi,
        functionName: "transfer",
        args: [companyTreasuryAddress, opUsdgBal],
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      console.log(
        `  ${c.green}✓ Transferred to the Treasury successfully! Tx Hash: ${txHash}${c.reset}`,
      );
      totalRefunded += opUsdgBal;
    }
  }

  console.log(`\n${c.bold}${c.green}=== Withdrawal Complete ===${c.reset}`);
  console.log(
    `Total USDG successfully returned to the treasury: ${c.bold}${formatUnits(totalRefunded, 6)} USDG${c.reset}\n`,
  );
}

main().catch((err) => {
  console.error(`\n${c.red}An error occurred:${c.reset}`, err);
  process.exit(1);
});
