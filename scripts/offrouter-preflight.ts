/**
 * Run before each mainnet step of the OffRouter trial. Reads only: no key, no signature, no
 * transaction.
 *
 *   bun scripts/offrouter-preflight.ts [--account 0x…] [--factory 0x…] [--v3] [--chain-only]
 *
 * `--account` after the machine is set up, `--factory` after a deploy that is not yet synced.
 * `--v3` for a `HephAccountV3` (Bazaar) account; the default assumes `HephAccountV2`.
 * `HEPH_API_URL`, when set, also checks the backend. `--chain-only` skips OffRouter.
 */
import { createPublicClient, http, isAddress, type Address } from "viem";
import { getActiveChain } from "@heph/shared/chains";
import { OFFROUTER_CONFIG } from "@heph/shared/config/offrouter";
import {
  checkBackend,
  checkVendor,
  evaluateChain,
  readChainFacts,
  type Check,
} from "../backend/src/services/offrouter/preflight";

function option(name: string): Address | null {
  const at = process.argv.indexOf(name);
  if (at < 0) return null;
  const value = process.argv[at + 1] ?? "";
  if (!isAddress(value)) {
    console.error(`${name} needs an address.`);
    process.exit(1);
  }
  return value;
}

const rpcUrl = process.env.OFFROUTER_RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com";
const client = createPublicClient({
  chain: getActiveChain(OFFROUTER_CONFIG.chainId),
  transport: http(rpcUrl),
});
const account = option("--account");
const facts = await readChainFacts(client, {
  account,
  factory: option("--factory"),
  version: process.argv.includes("--v3") ? "v3" : "v2",
});
const checks: Check[] = evaluateChain(facts);
if (!process.argv.includes("--chain-only")) checks.push(...(await checkVendor()));
const backend = process.env.HEPH_API_URL;
if (backend) checks.push(...(await checkBackend(backend)));

console.log(`OffRouter trial pre-flight, ${new Date().toISOString()}`);
console.log(
  `Next step: ${account ? "payments and scenarios" : facts.factory ? "set up the machine" : "deploy the factory"}\n`,
);
const label = { ok: "OK  ", warn: "WARN", fail: "FAIL" } as const;
for (const check of checks) console.log(`${label[check.level]}  ${check.name}: ${check.detail}`);
if (!backend) console.log("SKIP  backend: set HEPH_API_URL to check it");
const failed = checks.filter((check) => check.level === "fail").length;
console.log(failed ? `\nNot ready: ${failed} to fix.` : "\nReady for the next step.");
process.exit(failed ? 1 : 0);
