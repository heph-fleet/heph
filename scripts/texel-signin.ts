/**
 * Sign in to texel.run as a HEPH machine account (ERC-1271), with the account owner's key. It makes
 * the same calls the site makes from the browser. This script never sees a private key: it
 * writes what to sign, and the owner signs it with an encrypted keystore. No funds move.
 *
 *   bun scripts/texel-signin.ts challenge <account> <folder>
 *   cast wallet sign --data --from-file <folder>/texel-sign.json --account <keystore>
 *   bun scripts/texel-signin.ts login <folder> <signature>
 *     writes the session cookie to <folder>/texel-session.cookie
 *
 *   bun scripts/texel-signin.ts credits <folder>
 *   bun scripts/texel-signin.ts keys <folder>
 *   bun scripts/texel-signin.ts create-key <folder> <name> <capCredits>
 *     writes the answer, which holds the new key, to <folder>/texel-key.json
 *   bun scripts/texel-signin.ts stop-key <folder> <keyId> | start-key <folder> <keyId>
 *   bun scripts/texel-signin.ts deposit <folder> <txHash>   (tells Texel about a transfer)
 *   bun scripts/texel-signin.ts refund <folder>             (asks for unused credits back)
 *
 * The calls are not a documented API, so they can stop working when Texel changes its site.
 * <folder> must be outside the repository.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { createPublicClient, getAddress, http, isAddress, isHex } from "viem";
import { robinhood } from "viem/chains";
import { accountDomainVersion, signInTypedData } from "../backend/src/services/offrouter/client";

const SITE = "https://texel.run";
const PAGES = [`${SITE}/billing`, `${SITE}/api`];
const CHAIN_ID = 4663;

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

const text = async (url: string) =>
  (await fetch(url, { signal: AbortSignal.timeout(30_000) })).text();

/** The ids of the site's server actions change with every deployment, so they are read each time. */
async function findAction(name: string): Promise<{ page: string; id: string }> {
  const pattern = new RegExp(`createServerReference\\)\\("([0-9a-f]+)"[^"]*?"${name}"`);
  for (const page of PAGES) {
    const chunks = new Set(
      (await text(page)).match(/\/_next\/static\/chunks\/[\w.~-]+\.js/g) ?? [],
    );
    for (const chunk of chunks) {
      const found = (await text(SITE + chunk)).match(pattern);
      if (found) return { page, id: found[1]! };
    }
  }
  stop(`The site no longer has the action ${name}. Nothing was sent.`);
}

async function call(name: string, args: unknown[], cookie?: string) {
  const { page, id } = await findAction(name);
  const response = await fetch(page, {
    method: "POST",
    headers: {
      "next-action": id,
      "content-type": "text/plain;charset=UTF-8",
      accept: "text/x-component",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(args),
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  const line = (await response.text()).split("\n").find((row) => row.startsWith("1:"));
  if (!response.ok || !line) stop(`${name} failed with HTTP ${response.status}.`);
  return { result: JSON.parse(line.slice(2)), cookies: response.headers.getSetCookie() };
}

/** One call with the saved session. The answer is printed unless it holds a secret. */
async function signedIn(folder: string, name: string, args: unknown[] = []) {
  const cookie = readFileSync(join(folder, "texel-session.cookie"), "utf8").trim();
  const { result } = await call(name, args, cookie);
  if (!result?.ok) stop(`${name}: ${result?.message ?? result?.reason ?? "no reason"}`);
  return result.value;
}

const [command, first, second, third] = process.argv.slice(2);
const show = (value: unknown) => console.log(JSON.stringify(value, null, 2));

if (command === "challenge") {
  if (!first || !isAddress(first)) stop("Use: challenge <account> <folder>");
  const account = getAddress(first);
  const folder = outside(second);
  const { result } = await call("startSignIn", [account]);
  const message: unknown = result?.value?.message;
  if (!result?.ok || typeof message !== "string")
    stop(`Texel did not give a message: ${result?.message ?? "no reason"}`);
  // Only a sign-in for this site and this account is ever offered for signing.
  if (!message.startsWith("texel.run wants you to sign in") || !message.includes(account))
    stop("The message is not a texel.run sign-in for this account. Do not sign it.");
  const reader = createPublicClient({ chain: robinhood, transport: http() });
  const version = await accountDomainVersion(reader, account, CHAIN_ID);
  const typed = signInTypedData(account, message, CHAIN_ID, version);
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
  writeFileSync(join(folder, "texel-sign.json"), JSON.stringify(forCast, null, 2));
  writeFileSync(
    join(folder, "texel-challenge.json"),
    JSON.stringify({ account, message }, null, 2),
  );
  console.log("Read the message before signing. It must be a sign-in and nothing else:\n");
  console.log(message);
  console.log(
    "\nThen: cast wallet sign --data --from-file <folder>/texel-sign.json --account <keystore>",
  );
} else if (command === "login") {
  const folder = outside(first);
  if (!second || !isHex(second)) stop("Use: login <folder> <signature>");
  const { account, message } = JSON.parse(
    readFileSync(join(folder, "texel-challenge.json"), "utf8"),
  );
  // Asked of the account onchain first, so that a wrong signature is not blamed on Texel.
  const chain = createPublicClient({ chain: robinhood, transport: http() });
  if (!(await chain.verifyMessage({ address: account, message, signature: second }))) {
    stop("The account itself does not accept this signature. Nothing was sent.");
  }
  console.log("The account accepts the signature onchain (ERC-1271).");
  const { result, cookies } = await call("finishSignIn", [{ message, signature: second }]);
  if (!result?.ok) stop(`Texel refused the sign-in: ${result?.message ?? result?.reason}`);
  const cookie = cookies.map((value) => value.split(";")[0]).join("; ");
  if (!cookie) stop("Texel answered ok but set no session cookie.");
  writeFileSync(join(folder, "texel-session.cookie"), cookie, { mode: 0o600 });
  console.log("Signed in. The session is in texel-session.cookie; do not share or show it.");
} else if (command === "credits") {
  show(await signedIn(outside(first), "readCreditsAction", [14]));
} else if (command === "keys") {
  show(await signedIn(outside(first), "listApiKeysAction"));
} else if (command === "create-key") {
  const folder = outside(first);
  const cap = Number(third);
  if (!second || !(cap > 0)) stop("Use: create-key <folder> <name> <capCredits>");
  const value = await signedIn(folder, "createApiKeyAction", [
    { name: second, spendCapCredits: cap },
  ]);
  writeFileSync(join(folder, "texel-key.json"), JSON.stringify(value, null, 2), { mode: 0o600 });
  console.log("Key created and saved in texel-key.json; do not share or show that file.");
  console.log(`Fields in the answer: ${Object.keys(value ?? {}).join(", ")}`);
} else if (command === "stop-key" || command === "start-key") {
  if (!second) stop(`Use: ${command} <folder> <keyId>`);
  const change = { stopped: command === "stop-key" };
  show(await signedIn(outside(first), "changeApiKeyAction", [second, change]));
} else if (command === "deposit") {
  if (!second || !isHex(second)) stop("Use: deposit <folder> <txHash>");
  show(await signedIn(outside(first), "sendDepositAction", [{ txHash: second }]));
} else if (command === "refund") {
  show(await signedIn(outside(first), "sendRefundAction"));
} else if (command === "check-key") {
  // Uses the key itself on the documented API, as a machine would. The key is never printed.
  const saved = readFileSync(join(outside(first), "texel-key.json"), "utf8");
  const key = saved.match(/"(txk_[^"]+)"/)?.[1];
  if (!key) stop("No key in texel-key.json.");
  const response = await fetch(`${SITE}/api/v1/credits`, {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await response.text()).replaceAll(key, "txk_…");
  console.log(`${new Date().toISOString()}  HTTP ${response.status}  ${body.slice(0, 300)}`);
} else {
  stop(
    "Use: challenge | login | credits | keys | create-key | check-key | stop-key | start-key | deposit | refund",
  );
}
