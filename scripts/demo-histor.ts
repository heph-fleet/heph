/**
 * Runs the Histor acceptance tests against a deployed API and writes a report.
 *
 *   bun run demo:histor --api https://api.hephfleet.tech --machine <bytes32> \
 *       --key-file <witness key file> --registration-tx <setAgentUri tx> \
 *       --confirm-permanent-records
 *
 * Sends no blockchain transaction. See docs/runbooks/RUN-019-histor-mainnet-tests.md.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { defaultChain, getActiveChain, getExplorerBaseUrl } from "../shared/chains";
import { findContractAddress } from "../shared/contracts";
import { renderHistorReport, runHistorSuite } from "./histor-test-suite";

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

function required(name: string): string {
  const value = option(name);
  if (!value) throw new Error(`Missing --${name}`);
  return value;
}

function unusedPath(base: string): string {
  let path = `${base}.md`;
  for (let i = 2; existsSync(path); i++) path = `${base}-${i}.md`;
  return path;
}

async function main() {
  const chainId = Number(option("chain-id") ?? defaultChain.id);
  const apiBaseUrl = required("api");
  const machineId = required("machine").toLowerCase() as Hex;
  const registrationTx = required("registration-tx") as Hex;
  const witness = privateKeyToAccount(readFileSync(required("key-file"), "utf8").trim() as Hex);
  const machineRegistry = findContractAddress(chainId, "MachineRegistry") as Address | undefined;
  const anchorAddress = findContractAddress(chainId, "AnamnesisAnchor") as Address | undefined;
  if (!machineRegistry || !anchorAddress) {
    throw new Error(`Contracts are not configured for chain ${chainId}`);
  }
  if (!process.argv.includes("--confirm-permanent-records")) {
    throw new Error(
      "This run writes permanent records (including two rejections) into the machine's " +
        "append-only history. Add --confirm-permanent-records to proceed.",
    );
  }

  const results = await runHistorSuite({
    apiBaseUrl,
    rpcUrl: option("rpc") ?? getActiveChain(chainId).rpcUrls.default.http[0],
    chainId,
    machineId,
    machineRegistry,
    anchorAddress,
    witness,
    registrationTx,
    // Anchoring is hourly; allow a margin.
    anchorTimeoutMs: Number(option("anchor-timeout-min") ?? 75) * 60_000,
    pollMs: 15_000,
    firmwareVersion: option("firmware") ?? "1.0.0",
    explorerTxUrl: (hash) => `${getExplorerBaseUrl(chainId)}/tx/${hash}`,
    log: console.log,
  });

  const generatedAt = new Date();
  const day = generatedAt.toISOString().slice(0, 10).replaceAll("-", "");
  const path = unusedPath(`reports/histor-${day}`);
  writeFileSync(
    path,
    renderHistorReport({
      results,
      rehearsal: false,
      generatedAt,
      apiBaseUrl,
      chainId,
      machineId,
      witnessAddress: witness.address,
    }),
  );
  console.log(`Report written to ${path}`);
  if (results.some((r) => r.status === "FAIL")) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
