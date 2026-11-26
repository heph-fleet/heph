#!/usr/bin/env node
import { readFileSync } from "node:fs";
import type { Address } from "viem";
import {
  DEFAULT_ROBINHOOD_MAINNET_RPC,
  DEFAULT_ROBINHOOD_TESTNET_RPC,
  createAnamnesisRpcProviders,
  createOfflineRootProvider,
  fetchMachineProofBundles,
  parseJsonlProofs,
  parseOfflineRoots,
  verifyMemoryChain,
  type VerificationReport,
} from "../src/index.js";

const USAGE = `
@heph/anamnesis — Independent Verifier for HEPH Anamnesis (The Memory Layer for Physical AI)

Usage:
  npx @heph/anamnesis verify --machine <ID_OR_ALIAS> --rpc <RPC_URL> [--api <API_URL>] [--anchor <ADDR>]
  npx @heph/anamnesis verify --file <EXPORT.jsonl> --offline-roots <ROOTS.json>
  npx @heph/anamnesis verify --file <EXPORT.jsonl> --rpc <RPC_URL> --anchor <ADDR>

Options:
  --machine <id>          Machine ID (bytes32) or alias (e.g. HEPH-REF-001)
  --file <path>           Path to exported JSONL + proofs file
  --rpc <url>             Robinhood Chain RPC URL (reads epoch roots & receipts directly)
  --api <url>             HEPH Memory API base URL (default: https://api.hephfleet.tech)
  --anchor <address>      Override AnamnesisAnchor contract address
  --offline-roots <path>  Path to trusted roots.json for air-gapped offline verification
  --chain-id <number>     Chain ID override (default: 4663)
  --no-receipts           Skip RPC transaction receipt existence check (faster)
  --json                  Emit machine-readable JSON VerificationReport
  -h, --help              Show this help message
`;

function parseArgs(argv: string[]) {
  const args = argv.slice(2);
  const cmd = args[0];
  let machine: string | undefined;
  let file: string | undefined;
  let rpc: string | undefined;
  let api = process.env.HEPH_API_URL ?? "https://api.hephfleet.tech";
  let anchor: Address | undefined;
  let offlineRoots: string | undefined;
  let chainId = 4663;
  let verifyReceipts = true;
  let json = false;
  let help = false;

  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === "--machine" && args[i + 1]) machine = args[++i];
    else if (a === "--file" && args[i + 1]) file = args[++i];
    else if (a === "--rpc" && args[i + 1]) rpc = args[++i];
    else if (a === "--api" && args[i + 1]) api = args[++i];
    else if (a === "--anchor" && args[i + 1]) anchor = args[++i] as Address;
    else if (a === "--offline-roots" && args[i + 1]) offlineRoots = args[++i];
    else if (a === "--chain-id" && args[i + 1]) chainId = Number(args[++i]);
    else if (a === "--no-receipts") verifyReceipts = false;
    else if (a === "--json") json = true;
    else if (a === "-h" || a === "--help") help = true;
    else if (!a.startsWith("-") && !machine && !file) machine = a;
  }

  return {
    cmd,
    machine,
    file,
    rpc,
    api,
    anchor,
    offlineRoots,
    chainId,
    verifyReceipts,
    json,
    help,
  };
}

function printReport(report: VerificationReport, asJson: boolean): void {
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  if (report.status === "VALID") {
    console.log(`\n✅ ${report.summary}`);
    console.log(`   Machine:         ${report.machineId}`);
    console.log(`   Total records:   ${report.totalRecords}`);
    console.log(
      `   Anchored:        ${report.anchoredRecords} (epochs: ${report.verifiedEpochs.join(", ") || "none"})`,
    );
    if (report.unanchoredRecords > 0) {
      console.log(`   Pending anchor:  ${report.unanchoredRecords}`);
    }
    if (report.erasedSeqs.length > 0) {
      console.log(`   Payload erased:  seq ${report.erasedSeqs.join(", ")} (crypto-shredded)`);
    }
    if (report.checkedOnchainReceipts > 0) {
      console.log(`   RPC receipts:    ${report.checkedOnchainReceipts} matched on-chain logs`);
    }
  } else {
    console.error(`\n❌ ${report.summary}`);
    if (report.machineId) console.error(`   Machine:    ${report.machineId}`);
    if (report.firstInvalidSeq !== null)
      console.error(`   First fail: seq ${report.firstInvalidSeq}`);
    console.error(`   Code:       ${report.failureCode}`);
    console.error(`   Reason:     ${report.reason}`);
  }
}

async function main() {
  const opts = parseArgs(process.argv);

  if (opts.help || opts.cmd !== "verify" || (!opts.machine && !opts.file)) {
    console.log(USAGE);
    process.exit(opts.help ? 0 : 1);
  }

  let bundles;
  let discoveredAnchor = opts.anchor;
  let discoveredChainId = opts.chainId;

  if (opts.file) {
    const content = readFileSync(opts.file, "utf8");
    bundles = parseJsonlProofs(content);
    const withContract = bundles.find((b) => b.contract?.address);
    if (!discoveredAnchor && withContract?.contract?.address) {
      discoveredAnchor = withContract.contract.address as Address;
    }
    if (withContract?.contract?.chainId) discoveredChainId = withContract.contract.chainId;
  } else if (opts.machine) {
    const fetched = await fetchMachineProofBundles({
      apiBaseUrl: opts.api,
      machineId: opts.machine,
    });
    bundles = fetched.bundles;
    if (!discoveredAnchor && fetched.anchorAddress) discoveredAnchor = fetched.anchorAddress;
    if (fetched.chainId) discoveredChainId = fetched.chainId;
  } else {
    throw new Error("Specify either --machine or --file");
  }

  let rootProvider;
  let receiptProvider;

  if (opts.offlineRoots) {
    const rootsContent = readFileSync(opts.offlineRoots, "utf8");
    rootProvider = createOfflineRootProvider(parseOfflineRoots(rootsContent));
  } else {
    const rpcUrl =
      opts.rpc ??
      (discoveredChainId === 46630 ? DEFAULT_ROBINHOOD_TESTNET_RPC : DEFAULT_ROBINHOOD_MAINNET_RPC);
    if (!discoveredAnchor) {
      throw new Error(
        "AnamnesisAnchor contract address unknown. Pass --anchor <address> or verify proofs containing contract metadata.",
      );
    }
    const providers = createAnamnesisRpcProviders({
      rpcUrl,
      anchorAddress: discoveredAnchor,
      chainId: discoveredChainId,
    });
    rootProvider = providers.rootProvider;
    if (opts.verifyReceipts) receiptProvider = providers.receiptProvider;
  }

  const report = await verifyMemoryChain(bundles, {
    rootProvider,
    receiptProvider,
    defaultChainId: discoveredChainId,
  });

  printReport(report, opts.json);
  process.exit(report.status === "VALID" ? 0 : 1);
}

main().catch((err) => {
  console.error(`[Anamnesis CLI] Error: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
