/**
 * Sign in to TensorGrid as a HEPH machine account, with the account owner's key. This script
 * never sees a private key: it writes what to sign, and the owner signs it with an encrypted
 * keystore. TensorGrid's own challenge is a plain EIP-4361 message meant for `personal_sign`,
 * but our account's `isValidSignature` always wraps the given hash into its own EIP-712
 * `HephMessage(bytes32 hash)` struct on purpose ("a plain wallet signature is never accepted",
 * `contracts/src/HephAccountV3.sol`) — so the owner must sign that wrapped digest instead, the
 * same way `offrouter-signin.ts` and `texel-signin.ts` already do. TensorGrid itself does not
 * care how the signature was produced: it only calls `isValidSignature(hash, signature)` over
 * RPC and trusts the boolean it gets back (confirmed 10 Dec 2026: a bare personal_sign
 * signature was refused onchain before ever reaching TensorGrid; "nothing was sent").
 *
 *   bun scripts/tensorgrid-signin.ts challenge <account> <folder>
 *     shows the message and writes <folder>/sign.json + <folder>/challenge.json
 *   cast wallet sign --data --from-file <folder>/sign.json --account <keystore>
 *   bun scripts/tensorgrid-signin.ts login <folder> <signature>
 *     checks the signature against the account onchain first, then writes the session
 *     token to <folder>/session.token (starts tgs_, valid 7 days)
 *
 * <folder> must be outside the repository.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { createPublicClient, http, isAddress, isHex } from "viem";
import { robinhood } from "viem/chains";
import { TENSORGRID_CONFIG } from "@heph/shared/config/tensorgrid";
import { accountDomainVersion, signInTypedData } from "../backend/src/services/offrouter/client";
import { createTensorGridClient } from "../backend/src/services/tensorgrid/client";

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

function outside(folder: string | undefined): string {
  if (!folder) stop("Give a folder outside the repository.");
  const full = resolve(folder);
  const repo = resolve(import.meta.dir, "..");
  if (full === repo || full.startsWith(repo + sep))
    stop("The folder must be outside the repository.");
  return full;
}

const [command, first, second] = process.argv.slice(2);
const client = createTensorGridClient();
const chain = createPublicClient({ chain: robinhood, transport: http() });

if (command === "challenge") {
  if (!first || !isAddress(first)) stop("Use: challenge <account> <folder>");
  const account = first;
  const folder = outside(second);
  const version = await accountDomainVersion(chain, account, TENSORGRID_CONFIG.chainId);
  const { nonce, message } = await client.challenge(account);
  const typed = signInTypedData(account, message, TENSORGRID_CONFIG.chainId, version);
  const forCast = {
    ...typed,
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      ...typed.types,
    },
  };
  writeFileSync(join(folder, "sign.json"), JSON.stringify(forCast, null, 2));
  writeFileSync(
    join(folder, "challenge.json"),
    JSON.stringify({ account, nonce, message }, null, 2),
  );
  console.log("Read the message before signing. It must be a sign-in and nothing else:\n");
  console.log(message);
  console.log(
    `\nThen: cast wallet sign --data --from-file "${join(folder, "sign.json")}" --account <keystore>`,
  );
} else if (command === "login") {
  const folder = outside(first);
  if (!second || !isHex(second)) stop("Use: login <folder> <signature>");
  const { account, nonce, message } = JSON.parse(
    readFileSync(join(folder, "challenge.json"), "utf8"),
  );
  // Checked here first: a wrong signature would still spend the one-time nonce, and a refusal
  // after this check is TensorGrid's own, not ours.
  if (!(await chain.verifyMessage({ address: account, message, signature: second }))) {
    stop("The account itself does not accept this signature. Nothing was sent.");
  }
  console.log("The account accepts the signature onchain (ERC-1271/ERC-6492).");
  const token = await client.login(nonce, second);
  writeFileSync(join(folder, "session.token"), token, { mode: 0o600 });
  console.log("Signed in. The session token is in session.token; do not share or show it.");
} else {
  stop("Use: challenge <account> <folder> | login <folder> <signature>");
}
