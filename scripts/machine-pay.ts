/**
 * One `pay` of a machine account (V2 or V3) in two steps, each with its own keystore. This script never sees a private key.
 *
 *   bun scripts/machine-pay.ts prepare <account> <recipient> <usdgUnits> <folder>
 *   cast wallet sign <hash> --account <session keystore>
 *   bun scripts/machine-pay.ts send <folder> <signature> <relayer keystore> <relayer address>
 *     checks the signature and simulates first; `cast send` then asks for the relayer password
 *
 * EXPECT_REFUSAL=<error name> sends a payment the account refuses, so the refusal is onchain. It
 * is sent only when the refusal is that error; the relayer or the paymaster pays its gas.
 *
 * An `AmountOutsideLimit` attempt is signed with a used nonce: the account refuses it for the
 * limit first, and the published signature stays useless if the limit is raised later.
 *
 * <folder> must be outside the repository. RPC_URL may point at a fork for a rehearsal.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import {
  createPublicClient,
  getAddress,
  http,
  isAddress,
  isHex,
  parseEventLogs,
  recoverMessageAddress,
  type Hex,
} from "viem";
import { entryPoint07Abi } from "viem/account-abstraction";
import { robinhood } from "viem/chains";
import { hephAccountV3Abi } from "@heph/shared/contracts";
import { buildPayOp, ENTRY_POINT, handleOpsData, refusal, revertReason } from "./lib/machine-op";

const RPC = process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
const chain = createPublicClient({ chain: robinhood, transport: http(RPC) });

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

const [command, ...args] = process.argv.slice(2);

if (command === "prepare") {
  const [account, recipient, units, folderArg] = args;
  if (!account || !isAddress(account) || !recipient || !isAddress(recipient) || !units)
    stop("Use: prepare <account> <recipient> <usdgUnits> <folder>");
  const folder = outside(folderArg);
  const sender = getAddress(account);
  const { op, hash } = await buildPayOp(
    chain,
    sender,
    getAddress(recipient),
    BigInt(units),
    process.env.EXPECT_REFUSAL === "AmountOutsideLimit",
  );
  writeFileSync(
    join(folder, "pay-op.json"),
    JSON.stringify({ ...op, hash }, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2),
  );
  console.log(`Pay ${units} USDG units from ${sender} to ${getAddress(recipient)}`);
  console.log(`Hash to sign with the machine's session key:\n${hash}`);
} else if (command === "send") {
  const [folderArg, signature, keystore, relayer] = args;
  if (!signature || !isHex(signature) || !keystore || !relayer || !isAddress(relayer))
    stop("Use: send <folder> <signature> <relayer keystore> <relayer address>");
  const { hash, ...saved } = JSON.parse(
    readFileSync(join(outside(folderArg), "pay-op.json"), "utf8"),
  );
  const op = {
    ...saved,
    nonce: BigInt(saved.nonce),
    preVerificationGas: BigInt(saved.preVerificationGas),
    signature,
  };
  const signer = await recoverMessageAddress({ message: { raw: hash as Hex }, signature });
  const sessionKey = await chain.readContract({
    address: op.sender,
    abi: hephAccountV3Abi,
    functionName: "sessionKey",
  });
  if (signer !== sessionKey) stop("This is not the session key's signature. Nothing was sent.");
  const reason = await refusal(chain, op, getAddress(relayer));
  const expected = process.env.EXPECT_REFUSAL;
  if (expected) {
    if (!reason?.includes(expected))
      stop(`Expected ${expected}, got ${reason ?? "no refusal"}. Nothing was sent.`);
    console.log(`The account refuses this payment: ${reason}`);
  } else {
    if (reason) stop(`The simulation refuses this payment: ${reason}\nNothing was sent.`);
    console.log("Simulation passed.");
  }
  const data = handleOpsData(op, getAddress(relayer));
  if (process.env.SIMULATE_ONLY === "true") process.exit(0);
  const sent = spawnSync(
    "cast",
    [
      "send",
      ENTRY_POINT,
      data,
      "--account",
      keystore,
      "--rpc-url",
      RPC,
      "--json",
      // A refused operation fails gas estimation, so the limit is given.
      ...(expected ? ["--gas-limit", "800000"] : []),
    ],
    { encoding: "utf8", stdio: ["inherit", "pipe", "inherit"] },
  );
  const transactionHash = /"transactionHash"\s*:\s*"(0x[0-9a-fA-F]{64})"/.exec(
    sent.stdout ?? "",
  )?.[1];
  if (!transactionHash) stop("cast send did not complete. Check the explorer before retrying.");
  const receipt = await chain.waitForTransactionReceipt({ hash: transactionHash as Hex });
  console.log(`Transaction: ${transactionHash} (${receipt.status}, block ${receipt.blockNumber})`);
  // A transaction can succeed while the payment inside it fails.
  const events = parseEventLogs({ abi: entryPoint07Abi, logs: receipt.logs });
  const done = events.find((e) => e.eventName === "UserOperationEvent");
  const failure = events.find((e) => e.eventName === "UserOperationRevertReason");
  const paid = receipt.status === "success" && done?.args.success === true;
  console.log(`Payment: ${paid ? "paid" : "refused"}`);
  if (failure) console.log(`Onchain reason: ${revertReason(failure.args.revertReason)}`);
} else {
  stop("Use: prepare | send");
}
