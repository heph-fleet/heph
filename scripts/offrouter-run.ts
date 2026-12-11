/**
 * Drives the OffRouter proof of concept through the HEPH backend. Run by the team.
 *
 *   bun scripts/offrouter-run.ts buy    <folder> <machineId>   (x402; needs payment.header)
 *   bun scripts/offrouter-run.ts topup-x402 <folder> <machineId>   (x402 top-up, O13)
 *   bun scripts/offrouter-run.ts claim  <folder> <txHash>
 *   bun scripts/offrouter-run.ts topup  <folder> <txHash>
 *   bun scripts/offrouter-run.ts ask    <folder> <machineId> <picture.png|jpg> [question]
 *   bun scripts/offrouter-run.ts ask-text <folder> <machineId> [question]   (no picture, not encrypted)
 *   bun scripts/offrouter-run.ts status <folder> <machineId>
 *   bun scripts/offrouter-run.ts resume <folder> <machineId> <keyId>
 *   bun scripts/offrouter-run.ts close  <folder> <machineId>
 *
 * `<folder>` is outside the repository and holds `admin.key` (the backend ADMIN_API_KEY) and,
 * for claim and resume, `session.token` from `offrouter-signin.ts`. Neither is printed.
 * The backend address is `HEPH_API_URL`. With `OFFROUTER_BRIEF=1` a short summary is printed
 * instead of the full JSON, for a screen recording. Use only pictures of objects: no faces, no personal
 * data. The OffRouter key stays in the backend.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { formatBrief } from "../backend/src/services/offrouter/brief";

const DEFAULT_QUESTION = "Is there a package on the shelf?";
const DEFAULT_TEXT_QUESTION =
  "A delivery robot is asked to check a shelf. In one sentence, what should it check?";
const repo = path.resolve(import.meta.dir, "..");

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

const [command, folderArg, ...rest] = process.argv.slice(2);
if (!command || !folderArg) stop("Usage: see the top of scripts/offrouter-run.ts");

const folder = path.resolve(folderArg);
if (
  !path.relative(repo, folder).startsWith("..") &&
  !path.isAbsolute(path.relative(repo, folder))
) {
  stop("Use a folder outside the repository.");
}
const secret = (name: string) => {
  try {
    return readFileSync(path.join(folder, name), "utf8").trim();
  } catch {
    return stop(`Missing ${name} in the folder.`);
  }
};

const api = (process.env.HEPH_API_URL ?? "").replace(/\/$/, "");
// Plain http only for this computer: "localhost.example.com" is somewhere else.
if (!/^(https:\/\/[^/]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$)/.test(api)) {
  stop("Set HEPH_API_URL to the backend address (https).");
}

function body(): Record<string, unknown> {
  const [first, second, ...more] = rest;
  if (!first) stop("Missing argument.");
  switch (command) {
    case "topup-x402": {
      const state = JSON.parse(secret("x402-state.json")) as {
        amountUsd?: number;
        topUp?: boolean;
      };
      if (!state.topUp) stop("x402-state.json is not a top-up. Run topup-quote first.");
      return {
        machineId: first,
        amountUsd: state.amountUsd,
        paymentSignature: secret("payment.header"),
      };
    }
    case "buy":
      return { machineId: first, paymentSignature: secret("payment.header") };
    case "claim":
      return { txHash: first, sessionToken: secret("session.token") };
    case "topup":
      return { txHash: first };
    case "ask":
      if (!second) stop("Missing picture.");
      return {
        machineId: first,
        imageBase64: readFileSync(second).toString("base64"),
        question: more.join(" ") || DEFAULT_QUESTION,
      };
    case "ask-text":
      return {
        machineId: first,
        mode: "text",
        question: [second, ...more].filter(Boolean).join(" ") || DEFAULT_TEXT_QUESTION,
      };
    case "status":
    case "close":
      return { machineId: first };
    case "resume":
      if (!second) stop("Missing key id.");
      return { machineId: first, keyId: second, sessionToken: secret("session.token") };
    default:
      return stop("Unknown command.");
  }
}

const payload = body();
const route = command === "ask-text" ? "ask" : command;
const response = await fetch(`${api}/v1/offrouter/${route}`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-admin-key": secret("admin.key") },
  body: JSON.stringify(payload),
  redirect: "error",
});
const answer = await response.json().catch(() => null);
console.log(new Date().toISOString(), `HTTP ${response.status}`);
if (process.env.OFFROUTER_BRIEF === "1") {
  console.log(formatBrief(route, response.status, answer).join("\n"));
} else {
  console.log(JSON.stringify(answer, null, 2));
}
if (!response.ok) process.exit(1);
