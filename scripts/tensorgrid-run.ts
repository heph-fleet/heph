/**
 * Drives the TensorGrid proof of concept through the HEPH backend. Run by the team.
 *
 *   bun scripts/tensorgrid-run.ts create-key <folder> <machineId>   (needs session.token)
 *   bun scripts/tensorgrid-run.ts deposit    <folder> <txHash>   (needs session.token; claiming is
 *     optional — TensorGrid also credits a plain transfer on its own after 40 blocks)
 *   bun scripts/tensorgrid-run.ts draw-quote <folder> [paramsJson]   (free, no stored key used)
 *   bun scripts/tensorgrid-run.ts draw       <folder> <machineId> [paramsJson]
 *   bun scripts/tensorgrid-run.ts receipt    <folder> <machineId> <jobId>
 *   bun scripts/tensorgrid-run.ts status     <folder> <machineId>
 *   bun scripts/tensorgrid-run.ts pause       <folder> <machineId>   (needs session.token)
 *   bun scripts/tensorgrid-run.ts resume      <folder> <machineId>   (needs session.token)
 *   bun scripts/tensorgrid-run.ts withdraw    <folder> <machineId> <amountUsdc>   (needs session.token)
 *
 * `<folder>` is outside the repository and holds `admin.key` (the backend ADMIN_API_KEY) and,
 * for create-key/pause/resume/withdraw, `session.token` from `tensorgrid-signin.ts`. Neither is
 * printed. The backend address is `HEPH_API_URL`. With `TENSORGRID_BRIEF=1` a short summary is
 * printed instead of the full JSON, for a screen recording.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { formatBrief } from "../backend/src/services/tensorgrid/brief";

const repo = path.resolve(import.meta.dir, "..");

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

const [command, folderArg, ...rest] = process.argv.slice(2);
if (!command || !folderArg) stop("Usage: see the top of scripts/tensorgrid-run.ts");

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
if (!/^(https:\/\/[^/]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$)/.test(api)) {
  stop("Set HEPH_API_URL to the backend address (https).");
}

function body(): Record<string, unknown> {
  const [first, second, ...more] = rest;
  switch (command) {
    case "create-key":
      if (!first) stop("Missing machineId.");
      return { machineId: first, sessionToken: secret("session.token") };
    case "deposit":
      if (!first) stop("Missing txHash.");
      return { txHash: first, sessionToken: secret("session.token") };
    case "draw-quote":
      return { params: first ? JSON.parse(first) : {} };
    case "draw":
      if (!first) stop("Missing machineId.");
      return { machineId: first, params: second ? JSON.parse([second, ...more].join(" ")) : {} };
    case "receipt":
      if (!first || !second) stop("Missing machineId or jobId.");
      return { machineId: first, jobId: second };
    case "status":
      if (!first) stop("Missing machineId.");
      return { machineId: first };
    case "pause":
    case "resume":
      if (!first) stop("Missing machineId.");
      return { machineId: first, sessionToken: secret("session.token") };
    case "withdraw":
      if (!first || !second) stop("Missing machineId or amountUsdc.");
      return { machineId: first, sessionToken: secret("session.token"), amountUsdc: second };
    default:
      return stop("Unknown command.");
  }
}

const payload = body();
const response = await fetch(`${api}/v1/tensorgrid/${command}`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-admin-key": secret("admin.key") },
  body: JSON.stringify(payload),
  redirect: "error",
});
const answer = await response.json().catch(() => null);
console.log(new Date().toISOString(), `HTTP ${response.status}`);
if (process.env.TENSORGRID_BRIEF === "1") {
  console.log(formatBrief(command, response.status, answer).join("\n"));
} else {
  console.log(JSON.stringify(answer, null, 2));
}
if (!response.ok) process.exit(1);
