/**
 * Sign in to OffRouter as a HEPH machine account (V2 or V3), with the account owner's key. This script never
 * sees a private key: it writes what to sign, and the owner signs it with an encrypted keystore.
 *
 *   bun scripts/offrouter-signin.ts challenge <account> <folder>
 *     shows the message and writes <folder>/sign.json
 *   cast wallet sign --data --from-file <folder>/sign.json --account <keystore>
 *   bun scripts/offrouter-signin.ts login <folder> <signature>
 *     asks the account onchain first, then writes the session token to <folder>/session.token
 *
 *   bun scripts/offrouter-signin.ts variants <folder>
 *     experiment: writes sign-v1/v2/v3.json (other hash choices). Each login attempt spends the
 *     nonce, so run `challenge` again before every try.
 *
 *   bun scripts/offrouter-signin.ts eoa-challenge <wallet> <folder>
 *   cast wallet sign "<the message>" --account <keystore>      (a plain wallet, not an account)
 *   bun scripts/offrouter-signin.ts eoa-login <folder> <signature>
 *     for a plain wallet: the owner of a key bought with x402 signs in to resume it
 *
 *   bun scripts/offrouter-signin.ts challenge-arc <account> <folder>
 *   bun scripts/offrouter-signin.ts login-arc <folder> <signature>
 *     OffRouter checks this account's sign-in signature on Arc Mainnet (eip155:5042), not on
 *     Robinhood Chain where it was created. These two check the signature against the same
 *     account address redeployed on Arc with an identical CREATE2 address (see
 *     docs/plans/25-offrouter-live.md §3.1). Only usable once that redeploy is done.
 *
 * <folder> must be outside the repository.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import {
  createPublicClient,
  getAddress,
  hashMessage,
  http,
  isAddress,
  isHex,
  keccak256,
  toBytes,
  verifyMessage,
} from "viem";
import { robinhood } from "viem/chains";
import { OFFROUTER_CONFIG } from "@heph/shared/config/offrouter";
import {
  accountDomainVersion,
  createOffRouterClient,
  signInTypedData,
} from "../backend/src/services/offrouter/client";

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
  mkdirSync(full, { recursive: true });
  return full;
}

const [command, first, second] = process.argv.slice(2);
const client = createOffRouterClient();
const chain = createPublicClient({ chain: robinhood, transport: http() });
const versionOf = (account: `0x${string}`) =>
  accountDomainVersion(chain, account, OFFROUTER_CONFIG.chainId);

// Arc Mainnet: not a HEPH product chain, only where OffRouter checks this account's sign-in
// signature (see docs/plans/25-offrouter-live.md §3.1). The account here is a redeploy of the
// same Robinhood Chain account at an identical CREATE2 address, for this workaround only.
const ARC_CHAIN_ID = 5042;
const arcChain = createPublicClient({
  chain: {
    id: ARC_CHAIN_ID,
    name: "arc",
    nativeCurrency: robinhood.nativeCurrency,
    rpcUrls: { default: { http: ["https://rpc.mainnet.arc.io"] } },
  },
  transport: http(),
});

if (command === "challenge") {
  if (!first || !isAddress(first)) stop("Use: challenge <account> <folder>");
  const account = getAddress(first);
  const folder = outside(second);
  const version = await versionOf(account);
  const { nonce, message } = await client.challenge(account);
  const typed = signInTypedData(account, message, OFFROUTER_CONFIG.chainId, version);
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
} else if (command === "variants") {
  // Experiment: write other ways the server might hash the message. Sign each with the owner key,
  // then try each signature with `login` (same challenge, so the nonce must not be spent yet).
  const folder = outside(first);
  const { account, message } = JSON.parse(readFileSync(join(folder, "challenge.json"), "utf8"));
  const version = await versionOf(account);
  const domainTypes = [
    { name: "name", type: "string" },
    { name: "version", type: "string" },
    { name: "chainId", type: "uint256" },
    { name: "verifyingContract", type: "address" },
  ];
  const build = (chainId: number, hash: string) => ({
    domain: { name: "HephAccount", version, chainId, verifyingContract: account },
    types: { EIP712Domain: domainTypes, HephMessage: [{ name: "hash", type: "bytes32" }] },
    primaryType: "HephMessage",
    message: { hash },
  });
  const eip191 = hashMessage(message);
  const raw = keccak256(toBytes(message));
  const list: Record<string, unknown> = {
    "sign-v1.json": build(4663, raw), // raw keccak of the text, no EIP-191 prefix
    "sign-v2.json": build(5042, eip191), // domain chain = OffRouter's own chain
    "sign-v3.json": build(5042, raw), // both changes
  };
  for (const [name, body] of Object.entries(list))
    writeFileSync(join(folder, name), JSON.stringify(body, null, 2));
  console.log("Wrote sign-v1.json, sign-v2.json, sign-v3.json in the folder.");
} else if (command === "eoa-challenge") {
  if (!first || !isAddress(first)) stop("Use: eoa-challenge <wallet> <folder>");
  const wallet = getAddress(first);
  const folder = outside(second);
  const { nonce, message } = await client.challenge(wallet);
  // No trailing newline: the signature must cover exactly this text.
  writeFileSync(join(folder, "message.txt"), message);
  writeFileSync(
    join(folder, "challenge.json"),
    JSON.stringify({ account: wallet, nonce, message }, null, 2),
  );
  console.log("Read the message before signing. It must be a sign-in and nothing else:\n");
  console.log(message);
  console.log(
    '\nThen, in PowerShell: cast wallet sign (Get-Content -Raw "<folder>\\message.txt") --account <keystore>',
  );
} else if (command === "eoa-login") {
  const folder = outside(first);
  if (!second || !isHex(second)) stop("Use: eoa-login <folder> <signature>");
  const { account, nonce, message } = JSON.parse(
    readFileSync(join(folder, "challenge.json"), "utf8"),
  );
  // Checked here first: a wrong signature would still spend the nonce.
  if (!(await verifyMessage({ address: account, message, signature: second }))) {
    stop("This signature is not the wallet's signature of the message. Nothing was sent.");
  }
  const token = await client.login(account, nonce, second);
  writeFileSync(join(folder, "session.token"), token, { mode: 0o600 });
  console.log("Signed in. The session token is in session.token; do not share or show it.");
} else if (command === "login") {
  const folder = outside(first);
  if (!second || !isHex(second)) stop("Use: login <folder> <signature>");
  const { account, nonce, message } = JSON.parse(
    readFileSync(join(folder, "challenge.json"), "utf8"),
  );
  // Asked of the account onchain first: a wrong signature would still spend the nonce, and a
  // refusal after this check is the vendor's, not ours.
  if (!(await chain.verifyMessage({ address: account, message, signature: second }))) {
    stop("The account itself does not accept this signature. Nothing was sent.");
  }
  console.log("The account accepts the signature onchain (ERC-1271).");
  const token = await client.login(account, nonce, second);
  writeFileSync(join(folder, "session.token"), token, { mode: 0o600 });
  console.log("Signed in. The session token is in session.token; do not share or show it.");
} else if (command === "challenge-arc") {
  if (!first || !isAddress(first)) stop("Use: challenge-arc <account> <folder>");
  const account = getAddress(first);
  const folder = outside(second);
  const version = await accountDomainVersion(arcChain, account, ARC_CHAIN_ID);
  const { nonce, message } = await client.challenge(account);
  const typed = signInTypedData(account, message, ARC_CHAIN_ID, version);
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
  writeFileSync(join(folder, "sign-arc.json"), JSON.stringify(forCast, null, 2));
  writeFileSync(
    join(folder, "challenge-arc.json"),
    JSON.stringify({ account, nonce, message }, null, 2),
  );
  console.log("Read the message before signing. It must be a sign-in and nothing else:\n");
  console.log(message);
  console.log(
    `\nThen: cast wallet sign --data --from-file "${join(folder, "sign-arc.json")}" --account <keystore>`,
  );
} else if (command === "login-arc") {
  const folder = outside(first);
  if (!second || !isHex(second)) stop("Use: login-arc <folder> <signature>");
  const { account, nonce, message } = JSON.parse(
    readFileSync(join(folder, "challenge-arc.json"), "utf8"),
  );
  if (!(await arcChain.verifyMessage({ address: account, message, signature: second }))) {
    stop(
      "The account on Arc does not accept this signature. Nothing was sent. Has it been redeployed there yet?",
    );
  }
  console.log("The account accepts the signature onchain on Arc (ERC-1271).");
  const token = await client.login(account, nonce, second);
  writeFileSync(join(folder, "session.token"), token, { mode: 0o600 });
  console.log("Signed in. The session token is in session.token; do not share or show it.");
} else {
  stop(
    "Use: challenge <account> <folder> | login <folder> <signature> | eoa-challenge <wallet> <folder> | eoa-login <folder> <signature> | challenge-arc <account> <folder> | login-arc <folder> <signature>",
  );
}
