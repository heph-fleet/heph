/**
 * Evidence for scenarios O8 and O9: verifies one real receipt against a fresh enclave report,
 * then checks that a copy with one value changed is rejected. Reads only; no key needed.
 *
 *   bun scripts/offrouter-verify-receipt.ts <receiptId>
 */
import { OFFROUTER_CONFIG } from "@heph/shared/config/offrouter";
import { altered } from "../backend/src/services/offrouter/demo-check";
import { createReceiptVerifier } from "../backend/src/services/offrouter/receipt";
import {
  createOwnReceiptVerifier,
  isOwnReceiptId,
} from "../backend/src/services/offrouter/own-receipt";
import { TEXT_MODEL } from "../backend/src/services/offrouter/inference";

const id = process.argv[2] ?? "";
if (!/^[A-Za-z0-9_-]{6,160}$/.test(id)) {
  console.error("Use: bun scripts/offrouter-verify-receipt.ts <receiptId>");
  process.exit(1);
}

const own = isOwnReceiptId(id);
const verifier: any = own ? createOwnReceiptVerifier(TEXT_MODEL) : createReceiptVerifier();
const enclave = await verifier.establish();
const response = await fetch(`${OFFROUTER_CONFIG.baseUrl}/v1/private/receipts/${id}`, {
  redirect: "error",
});
if (!response.ok) {
  console.error(`OffRouter did not serve the receipt (HTTP ${response.status}).`);
  process.exit(1);
}
const document = (await response.json()) as Record<string, any>;

const original = await verifier.check(id, document, enclave);
// One character of the signed hashes changed, or one field of a gateway receipt.
const copy = own
  ? { ...document, text: (document.text[0] === "0" ? "1" : "0") + document.text.slice(1) }
  : altered(document);
const changed = await verifier.check(id, copy, enclave);
console.log(new Date().toISOString());
console.log(`original: ${original.valid ? "VALID" : `INVALID (${original.reason})`}`);
console.log(`changed:  ${changed.valid ? "VALID" : `INVALID (${changed.reason})`}`);
if (original.valid) {
  console.log(`signer:   ${original.attester}`);
  console.log(`model:    ${original.model}`);
  console.log(`hash:     ${original.receiptHash}`);
}
process.exit(original.valid && !changed.valid ? 0 : 1);
