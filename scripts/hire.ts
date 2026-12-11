/**
 * HEPH v2.1a Hire, step by step, each step with its own keystore. This script never sees a private
 * key: the signatures come from `cast wallet sign`, and the transactions go out through `cast send`.
 *
 *   Hire an offer (the buyer machine's session key signs; anyone sends)
 *     bun scripts/hire.ts prepare-hire <offerId> <buyerMachineId> <jobSpecHash> <expectedResultHash> <folder> [validSeconds]
 *     cast wallet sign --data --from-file <folder>/hire-typed.json --account <session keystore>
 *     bun scripts/hire.ts send-hire <folder> <signature> <sender keystore> <sender address>
 *
 *   Deliver a result (the provider's witness key signs; anyone sends)
 *     bun scripts/hire.ts prepare-deliver <jobId> <resultHash> <folder>
 *     cast wallet sign --data --from-file <folder>/deliver-typed.json --account <witness keystore>
 *     bun scripts/hire.ts send-deliver <folder> <signature> <sender keystore> <sender address>
 *
 *   Other calls (no inner signature): refund | dispute | invalidate | funding
 *     bun scripts/hire.ts call refund <jobId> <sender keystore> <sender address>
 *     bun scripts/hire.ts call dispute <jobId> <reasonHash> <sender keystore> <sender address>
 *     bun scripts/hire.ts call invalidate <buyerMachineId> <nonce> <sender keystore> <sender address>
 *     bun scripts/hire.ts call funding <buyerMachineId> <allowanceUnits> <dailyCapUnits>
 *       (prints the two calls of funding option C; the operator sends them)
 *
 *   bun scripts/hire.ts status <jobId>      reads the job; sends nothing
 *
 * Every send checks the signature against the key the chain expects and simulates first. SIMULATE_ONLY=true
 * stops before `cast send`. <folder> must be outside the repository. RPC_URL may point at a fork;
 * HIRE_ESCROW and HIRE_REGISTRY override the addresses for a rehearsal on a fork.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import {
  createPublicClient,
  decodeErrorResult,
  formatUnits,
  getAddress,
  http,
  isAddress,
  isHex,
  parseEventLogs,
  type Address,
  type Hex,
} from "viem";
import { robinhood } from "viem/chains";
import {
  findContractAddress,
  hireEscrowAbi,
  hireRegistryAbi,
  machineRegistryAbi,
} from "@heph/shared/contracts";
import {
  encodeDeliver,
  encodeDispute,
  encodeHireBySignedIntent,
  encodeHireFundingSetup,
  encodeInvalidateNonce,
  encodeRefundOnTimeout,
  HIRE_LIMITS,
  type HireCall,
} from "../sdk/src/index.js";
import { deliveryFile, hireIntentFile, randomNonce, recoverFromFile } from "./lib/hire-flow";

const RPC = process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
const CHAIN_ID = robinhood.id;
const chain = createPublicClient({ chain: robinhood, transport: http(RPC) });
const STATES = ["none", "funded", "delivered", "released", "refunded", "disputed", "resolved"];
const hex32 = /^0x[0-9a-fA-F]{64}$/;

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

function addressOf(env: string, name: string): Address {
  const given = process.env[env] ?? findContractAddress(CHAIN_ID, name);
  if (!given || !isAddress(given)) {
    stop(`${name} has no address yet. Deploy first (RUN-033), or set ${env} for a rehearsal.`);
  }
  return getAddress(given);
}

const escrow = () => addressOf("HIRE_ESCROW", "HireEscrow");
const hireRegistry = () => addressOf("HIRE_REGISTRY", "HireRegistry");
const machineRegistry = () => getAddress(findContractAddress(CHAIN_ID, "MachineRegistry")!);

const needHex32 = (value: string | undefined, label: string): Hex =>
  value && hex32.test(value) ? (value.toLowerCase() as Hex) : stop(`${label} must be 0x + 64 hex.`);

async function machineOf(id: Hex) {
  return chain.readContract({
    address: machineRegistry(),
    abi: machineRegistryAbi,
    functionName: "getMachine",
    args: [id],
  });
}

/**
 * The revert data of a failed call. viem wraps the RPC error a few levels deep and the data sits on
 * the innermost one, so a shallow look finds nothing and the failure reads "unknown reason".
 */
function revertData(error: unknown): Hex | null {
  let level: unknown = error;
  for (let depth = 0; level && depth < 8; depth += 1) {
    const data = (level as { data?: unknown }).data;
    if (typeof data === "string" && isHex(data) && data.length >= 10) return data;
    level = (level as { cause?: unknown }).cause;
  }
  return null;
}

/** The reason a call would be refused, or null. */
async function refusal(call: HireCall, sender: Address): Promise<string | null> {
  try {
    await chain.call({ account: sender, to: call.to, data: call.data });
    return null;
  } catch (error) {
    const raw = revertData(error);
    if (raw) {
      for (const abi of [hireEscrowAbi, hireRegistryAbi, machineRegistryAbi]) {
        try {
          const decoded = decodeErrorResult({ abi, data: raw });
          const args = (decoded.args ?? []).map(String).join(", ");
          return args ? `${decoded.errorName}(${args})` : decoded.errorName;
        } catch {
          // Try the next ABI.
        }
      }
      return `revert ${raw.slice(0, 10)}`;
    }
    return (error as Error).message.split("\n")[0] ?? "revert";
  }
}

async function send(call: HireCall, keystore: string, sender: string) {
  if (!isAddress(sender)) stop("Give the sender address.");
  const reason = await refusal(call, getAddress(sender));
  if (reason) stop(`The simulation refuses this call: ${reason}\nNothing was sent.`);
  console.log("Simulation passed.");
  if (process.env.SIMULATE_ONLY === "true") return;
  // A rehearsal on a local fork has no keystore: the fork signs for the sender. Never on a real network.
  const unlocked = process.env.HIRE_UNLOCKED === "true" && /^http:\/\/127\.0\.0\.1[:/]/.test(RPC);
  const who = unlocked ? ["--unlocked", "--from", sender] : ["--account", keystore];
  const done = spawnSync("cast", ["send", call.to, call.data, ...who, "--rpc-url", RPC, "--json"], {
    encoding: "utf8",
    stdio: ["inherit", "pipe", "inherit"],
  });
  const hash = /"transactionHash"\s*:\s*"(0x[0-9a-fA-F]{64})"/.exec(done.stdout ?? "")?.[1];
  if (!hash) stop("cast send did not complete. Check the explorer before retrying.");
  const receipt = await chain.waitForTransactionReceipt({ hash: hash as Hex });
  console.log(`Transaction: ${hash} (${receipt.status}, block ${receipt.blockNumber})`);
  for (const event of parseEventLogs({ abi: hireEscrowAbi, logs: receipt.logs })) {
    console.log(`Event: ${event.eventName}`);
  }
}

const [command, ...args] = process.argv.slice(2);

if (command === "prepare-hire") {
  const [offerArg, buyerArg, specArg, resultArg, folderArg, validArg] = args;
  const offerId = needHex32(offerArg, "offerId");
  const buyerMachineId = needHex32(buyerArg, "buyerMachineId");
  const jobSpecHash = needHex32(specArg, "jobSpecHash");
  const expectedResultHash = needHex32(resultArg, "expectedResultHash");
  const folder = outside(folderArg);
  const valid = Number(validArg ?? 3600);
  if (!Number.isInteger(valid) || valid < 60 || valid > 86_400) stop("validSeconds: 60 to 86400.");

  const offer = await chain.readContract({
    address: hireRegistry(),
    abi: hireRegistryAbi,
    functionName: "getOffer",
    args: [offerId],
  });
  if (offer.providerMachineId === `0x${"00".repeat(32)}`) stop("No such offer.");
  if (!offer.active) stop("The provider has stopped this offer.");
  if (offer.providerMachineId.toLowerCase() === buyerMachineId)
    stop("A machine cannot hire itself.");
  if (offer.priceUsdg > HIRE_LIMITS.maxPricePerJob)
    stop("The price is above the limit of this phase.");
  const buyer = await machineOf(buyerMachineId);

  const intent = {
    offerId,
    buyerMachineId,
    priceUsdg: offer.priceUsdg,
    jobSpecHash,
    expectedResultHash,
    nonce: randomNonce(),
    // The chain's clock decides when an intent expires, so the deadline is counted from it.
    deadline: (await chain.getBlock()).timestamp + BigInt(valid),
  };
  const file = hireIntentFile(escrow(), CHAIN_ID, intent);
  writeFileSync(join(folder, "hire-typed.json"), JSON.stringify(file, null, 2));
  writeFileSync(
    join(folder, "hire-intent.json"),
    JSON.stringify(
      { ...intent, expectedSigner: buyer.signer },
      (_, v) => (typeof v === "bigint" ? v.toString() : v),
      2,
    ),
  );
  console.log(`Hire offer ${offerId} for ${formatUnits(offer.priceUsdg, 6)} USDG`);
  console.log(`The buyer machine's session key (${buyer.signer}) must sign:`);
  console.log(
    `  cast wallet sign --data --from-file ${join(folder, "hire-typed.json")} --account <session keystore>`,
  );
} else if (command === "send-hire") {
  const [folderArg, signature, keystore, sender] = args;
  if (!signature || !isHex(signature) || !keystore || !sender) {
    stop("Use: send-hire <folder> <signature> <sender keystore> <sender address>");
  }
  const folder = outside(folderArg);
  const saved = JSON.parse(readFileSync(join(folder, "hire-intent.json"), "utf8"));
  const file = JSON.parse(readFileSync(join(folder, "hire-typed.json"), "utf8"));
  const signer = await recoverFromFile(file, signature);
  if (signer.toLowerCase() !== String(saved.expectedSigner).toLowerCase()) {
    stop("This is not the buyer machine's session key. Nothing was sent.");
  }
  const intent = {
    offerId: saved.offerId as Hex,
    buyerMachineId: saved.buyerMachineId as Hex,
    priceUsdg: BigInt(saved.priceUsdg),
    jobSpecHash: saved.jobSpecHash as Hex,
    expectedResultHash: saved.expectedResultHash as Hex,
    nonce: BigInt(saved.nonce),
    deadline: BigInt(saved.deadline),
  };
  await send(encodeHireBySignedIntent(escrow(), intent, signature), keystore, sender);
} else if (command === "prepare-deliver") {
  const [jobArg, resultArg, folderArg] = args;
  const jobId = needHex32(jobArg, "jobId");
  const resultHash = needHex32(resultArg, "resultHash");
  const folder = outside(folderArg);
  const job = await chain.readContract({
    address: escrow(),
    abi: hireEscrowAbi,
    functionName: "getJob",
    args: [jobId],
  });
  if (STATES[job.state] !== "funded") stop(`The job is ${STATES[job.state]}, not funded.`);
  const witness = await chain.readContract({
    address: hireRegistry(),
    abi: hireRegistryAbi,
    functionName: "witnessKeyOf",
    args: [job.providerMachineId],
  });
  const file = deliveryFile(escrow(), CHAIN_ID, { jobId, resultHash });
  writeFileSync(join(folder, "deliver-typed.json"), JSON.stringify(file, null, 2));
  writeFileSync(
    join(folder, "deliver.json"),
    JSON.stringify({ jobId, resultHash, expectedSigner: witness }, null, 2),
  );
  console.log(`Deliver ${resultHash} for job ${jobId}`);
  console.log(`The provider's witness key (${witness}) must sign:`);
  console.log(
    `  cast wallet sign --data --from-file ${join(folder, "deliver-typed.json")} --account <witness keystore>`,
  );
} else if (command === "send-deliver") {
  const [folderArg, signature, keystore, sender] = args;
  if (!signature || !isHex(signature) || !keystore || !sender) {
    stop("Use: send-deliver <folder> <signature> <sender keystore> <sender address>");
  }
  const folder = outside(folderArg);
  const saved = JSON.parse(readFileSync(join(folder, "deliver.json"), "utf8"));
  const file = JSON.parse(readFileSync(join(folder, "deliver-typed.json"), "utf8"));
  const signer = await recoverFromFile(file, signature);
  if (signer.toLowerCase() !== String(saved.expectedSigner).toLowerCase()) {
    stop("This is not the provider's witness key. Nothing was sent.");
  }
  await send(encodeDeliver(escrow(), saved.jobId, saved.resultHash, signature), keystore, sender);
} else if (command === "call") {
  const [kind, ...rest] = args;
  if (kind === "refund") {
    const [job, keystore, sender] = rest;
    await send(
      encodeRefundOnTimeout(escrow(), needHex32(job, "jobId")),
      keystore ?? "",
      sender ?? "",
    );
  } else if (kind === "dispute") {
    const [job, reason, keystore, sender] = rest;
    await send(
      encodeDispute(escrow(), needHex32(job, "jobId"), needHex32(reason, "reasonHash")),
      keystore ?? "",
      sender ?? "",
    );
  } else if (kind === "invalidate") {
    const [machine, nonce, keystore, sender] = rest;
    if (!nonce || !/^\d+$/.test(nonce)) stop("nonce must be a decimal number.");
    await send(
      encodeInvalidateNonce(escrow(), needHex32(machine, "buyerMachineId"), BigInt(nonce)),
      keystore ?? "",
      sender ?? "",
    );
  } else if (kind === "funding") {
    const [machine, allowance, cap] = rest;
    if (!allowance || !/^\d+$/.test(allowance) || !cap || !/^\d+$/.test(cap)) {
      stop("allowance and daily cap are USDG units (6 decimals), whole numbers.");
    }
    const usdg = await chain.readContract({
      address: escrow(),
      abi: hireEscrowAbi,
      functionName: "usdg",
    });
    const steps = encodeHireFundingSetup({
      usdg,
      escrow: escrow(),
      buyerMachineId: needHex32(machine, "buyerMachineId"),
      allowanceUsdg: BigInt(allowance),
      dailyCapUsdg: BigInt(cap),
    });
    console.log(
      "1. The machine's account runs this approval (the operator sends it through the account's execute):",
    );
    console.log(JSON.stringify(steps.approve, null, 2));
    console.log("2. The operator sends this call (daily cap):");
    console.log(JSON.stringify(steps.setDailyCap, null, 2));
  } else {
    stop("Use: call refund | dispute | invalidate | funding");
  }
} else if (command === "status") {
  const jobId = needHex32(args[0], "jobId");
  const job = await chain.readContract({
    address: escrow(),
    abi: hireEscrowAbi,
    functionName: "getJob",
    args: [jobId],
  });
  console.log(`State: ${STATES[job.state] ?? job.state}`);
  console.log(`Buyer ${job.buyerMachineId}\nProvider ${job.providerMachineId}`);
  console.log(`Price ${formatUnits(job.priceUsdg, 6)} USDG, funded at ${job.fundedAt}`);
} else {
  stop("Use: prepare-hire | send-hire | prepare-deliver | send-deliver | call | status");
}
