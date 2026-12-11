/**
 * Checks HEPH's OffRouter code against the real service through its free demo. No key, no
 * wallet, no payment; it sends one fixed text question.
 *
 *   bun scripts/offrouter-demo-check.ts [folder]
 *
 * With a folder (outside the repository), the signed receipt, the response as received (its
 * answer encrypted) and the enclave's public keys are saved there.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { runDemoCheck } from "../backend/src/services/offrouter/demo-check";

const target = process.argv[2] ? resolve(process.argv[2]) : null;
const repo = resolve(import.meta.dir, "..");
if (target && (target === repo || target.startsWith(repo + sep))) {
  console.error("The folder must be outside the repository.");
  process.exit(1);
}

console.log(`OffRouter demo check, ${new Date().toISOString()}\n`);
const report = await runDemoCheck();
for (const step of report.steps) {
  console.log(`${step.ok ? "PASS" : "FAIL"}  ${step.name}: ${step.detail}`);
}
if (target && report.receipt) {
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "demo-receipt.json"), JSON.stringify(report.receipt, null, 2));
  writeFileSync(join(target, "demo-keyset.json"), JSON.stringify(report.keyset, null, 2));
  writeFileSync(join(target, "demo-response.txt"), report.response ?? "");
  console.log("\nReceipt, keys and response saved in the folder you gave.");
}
console.log(report.passed ? "\nAll checks passed." : "\nSome checks did not pass.");
process.exit(report.passed ? 0 : 1);
