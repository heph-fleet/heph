/**
 * Substitute path of the OffRouter trial: the operator wallet buys the key with an x402 payment.
 * This script never sees a private key: it writes what to sign, the owner signs it with an
 * encrypted keystore, and the checked payment header goes to the backend with `offrouter-run.ts buy`.
 *
 *   bun scripts/offrouter-x402.ts quote <folder>
 *     asks OffRouter for the price (pays nothing), checks it against the pinned treasury, token
 *     and amount, and writes <folder>/x402-sign.json and <folder>/x402-state.json
 *   cast wallet sign --data --from-file <folder>/x402-sign.json --account <keystore>
 *   bun scripts/offrouter-x402.ts build <folder> <signature>
 *     checks the signature, writes <folder>/payment.header and says how long it stays valid
 *   bun scripts/offrouter-x402.ts topup-quote <folder> <machineId> [1|2]
 *     the same for adding 1 or 2 USD to the stored key (O13); pays nothing
 *   bun scripts/offrouter-x402.ts simulate <folder>
 *     asks the chain whether the token would accept it (a call; nothing is sent)
 *   bun scripts/offrouter-run.ts buy <folder> <machineId>
 *     the only step that spends: it pays 1 USDG and stores the key in the backend
 *   bun scripts/offrouter-run.ts topup-x402 <folder> <machineId>
 *     the same for a top-up built with topup-quote and build
 *
 * <folder> must be outside the repository.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import {
  createPublicClient,
  erc20Abi,
  http,
  isHex,
  parseSignature,
  type Address,
  type Hex,
} from "viem";
import { OFFROUTER_CONFIG, OFFROUTER_TRIAL } from "@heph/shared/config/offrouter";
import { findContractAddress } from "@heph/shared/contracts";
import { createOffRouterClient } from "../backend/src/services/offrouter/client";
import {
  authorizationForCast,
  inspectPaymentHeader,
  newAuthorization,
  paymentHeader,
  pickOffer,
  X402_KEY_UNITS,
  X402_KEY_USD,
  type Authorization,
  type Offer,
  type Quote,
} from "../backend/src/services/offrouter/x402";

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

function outside(folder: string | undefined): string {
  if (!folder) stop("Give a folder outside the repository.");
  const full = resolve(folder);
  const repo = resolve(import.meta.dir, "..");
  if (full === repo || full.startsWith(repo + sep)) {
    stop("The folder must be outside the repository.");
  }
  mkdirSync(full, { recursive: true });
  return full;
}

const usdg = findContractAddress(OFFROUTER_CONFIG.chainId, "USDG") as Address;
const operator = OFFROUTER_TRIAL.operator as Address;
const chain = createPublicClient({
  transport: http(process.env.RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com"),
});
const units = (value: bigint) => `${Number(value) / 1e6} USDG`;

const [command, first, second] = process.argv.slice(2);

/** The price of a top-up comes from the backend, which holds the key; the key never reaches here. */
async function topUpQuote(folder: string, machineId: string, usd: number): Promise<Quote> {
  const api = (process.env.HEPH_API_URL ?? "").replace(/\/$/, "");
  if (!/^(https:\/\/[^/]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$)/.test(api)) {
    stop("Set HEPH_API_URL to the backend address (https).");
  }
  const adminKey = readFileSync(join(folder, "admin.key"), "utf8").trim();
  const response = await fetch(`${api}/v1/offrouter/topup-quote`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-admin-key": adminKey },
    body: JSON.stringify({ machineId, amountUsd: usd }),
    redirect: "error",
  });
  const answer = (await response.json().catch(() => null)) as { data?: { quote?: Quote } } | null;
  if (!response.ok || !answer?.data?.quote) {
    stop(`The backend gave no top-up offer (HTTP ${response.status}).`);
  }
  return answer!.data!.quote!;
}

if (command === "quote" || command === "topup-quote") {
  const folder = outside(first);
  const topUp = command === "topup-quote";
  const usd = topUp ? Number(process.argv[5] ?? 1) : X402_KEY_USD;
  if (topUp && (!second || !Number.isInteger(usd) || usd < 1 || usd > 2)) {
    stop("Use: topup-quote <folder> <machineId> [1|2]");
  }
  const wanted = BigInt(usd) * 1_000_000n;
  const quote = topUp
    ? await topUpQuote(folder, second!, usd)
    : ((await createOffRouterClient().keyOffer(X402_KEY_USD)) as Quote);
  const accepted = pickOffer(quote, wanted);
  const authorization = newAuthorization(
    operator,
    wanted,
    Math.floor(Date.now() / 1000),
    randomBytes(32),
  );
  writeFileSync(
    join(folder, "x402-sign.json"),
    JSON.stringify(authorizationForCast(authorization), null, 2),
  );
  writeFileSync(
    join(folder, "x402-state.json"),
    JSON.stringify({ quote, accepted, authorization, amountUsd: usd, topUp }, null, 2),
  );
  const balance = await chain.readContract({
    address: usdg,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [operator],
  });
  console.log("The offer matches what is pinned here (Robinhood Chain, USDG, treasury, 1 USDG).");
  console.log(`Payer: ${operator}  balance: ${units(balance)}`);
  if (balance < X402_KEY_UNITS) {
    console.log("The balance is below 1 USDG, so the payment would fail. Fund the wallet first.");
  }
  console.log(
    `\nThe authorization is valid until ${new Date(Number(authorization.validBefore) * 1000).toISOString()}.`,
  );
  console.log(
    `Sign it now: cast wallet sign --data --from-file "${join(folder, "x402-sign.json")}" --account <keystore>`,
  );
} else if (command === "build") {
  const folder = outside(first);
  if (!second || !isHex(second)) stop("Use: build <folder> <signature>");
  const state = JSON.parse(readFileSync(join(folder, "x402-state.json"), "utf8")) as {
    quote: Quote;
    accepted: Offer;
    authorization: Authorization;
    amountUsd?: number;
    topUp?: boolean;
  };
  const header = paymentHeader(state.quote, state.accepted, state.authorization, second as Hex);
  const now = Math.floor(Date.now() / 1000);
  await inspectPaymentHeader(header, {
    nowSeconds: now,
    units: BigInt(state.amountUsd ?? 1) * 1_000_000n,
  });
  writeFileSync(join(folder, "payment.header"), header, { mode: 0o600 });
  const left = Number(state.authorization.validBefore) - now;
  console.log(`The payment header is valid and signed by ${operator}.`);
  console.log(
    `It expires in ${left} seconds. Nothing has been sent or paid. Next: simulate, then ${state.topUp ? "topup-x402" : "buy"}.`,
  );
} else if (command === "simulate") {
  const folder = outside(first);
  const { authorization } = JSON.parse(readFileSync(join(folder, "x402-state.json"), "utf8")) as {
    authorization: Authorization;
  };
  const header = readFileSync(join(folder, "payment.header"), "utf8").trim();
  const { signature } = JSON.parse(Buffer.from(header, "base64").toString("utf8")).payload as {
    signature: Hex;
  };
  const { r, s, v, yParity } = parseSignature(signature);
  try {
    await chain.simulateContract({
      address: usdg,
      abi: [
        {
          type: "function",
          name: "transferWithAuthorization",
          stateMutability: "nonpayable",
          inputs: [
            { name: "from", type: "address" },
            { name: "to", type: "address" },
            { name: "value", type: "uint256" },
            { name: "validAfter", type: "uint256" },
            { name: "validBefore", type: "uint256" },
            { name: "nonce", type: "bytes32" },
            { name: "v", type: "uint8" },
            { name: "r", type: "bytes32" },
            { name: "s", type: "bytes32" },
          ],
          outputs: [],
        },
      ] as const,
      functionName: "transferWithAuthorization",
      args: [
        authorization.from,
        authorization.to,
        BigInt(authorization.value),
        BigInt(authorization.validAfter),
        BigInt(authorization.validBefore),
        authorization.nonce,
        Number(v ?? BigInt(27 + yParity)),
        r,
        s,
      ],
      account: OFFROUTER_TRIAL.relayer as Address,
    });
    console.log("The token would accept this authorization (a call only; nothing was sent).");
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    console.log("The token would refuse it:", text.split("\n")[0]);
    process.exit(1);
  }
} else {
  stop(
    "Use: quote <folder> | topup-quote <folder> <machineId> [1|2] | build <folder> <signature> | simulate <folder>",
  );
}
