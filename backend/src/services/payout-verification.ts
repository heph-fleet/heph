import {
  createPublicClient,
  erc20Abi,
  http,
  parseEventLogs,
  parseUnits,
  TransactionReceiptNotFoundError,
  type Address,
  type Hash,
  type Log,
} from "viem";
import { findContractAddress } from "@heph/shared/contracts";
import { defaultChain, getActiveChain } from "@heph/shared/chains";
import { APP_SCHEMA, pool } from "../db/connection";

/** A reward is recorded as paid only when the chain shows the USDG reaching the payout wallet. */

export class PayoutError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: 400 | 404 | 409 | 503,
  ) {
    super(message);
    this.name = "PayoutError";
  }
}

export interface PayoutReceipt {
  status: "success" | "reverted";
  logs: Log[];
}

/** Resolves to null when the chain has no such transaction; rejects when it cannot be asked. */
export type PayoutReceiptReader = (txHash: Hash) => Promise<PayoutReceipt | null>;

let readerOverride: PayoutReceiptReader | null = null;

/** Replaces the chain reader. For tests. */
export function setPayoutReceiptReader(reader: PayoutReceiptReader | null): void {
  readerOverride = reader;
}

const chainId = () => Number(process.env.CHAIN_ID ?? defaultChain.id);

const readReceipt: PayoutReceiptReader = async (txHash) => {
  if (readerOverride) return readerOverride(txHash);
  const rpcUrl =
    process.env.RPC_URL ??
    (chainId() === 4663 ? "https://rpc.mainnet.chain.robinhood.com" : undefined);
  const client = createPublicClient({
    chain: getActiveChain(chainId()),
    transport: http(rpcUrl, { timeout: 8_000, retryCount: 1 }),
  });
  try {
    return await client.getTransactionReceipt({ hash: txHash });
  } catch (err) {
    if (err instanceof TransactionReceiptNotFoundError) return null;
    throw err;
  }
};

export async function assertUsdgPayout(params: {
  txHash: string;
  recipient: string;
  /** Reward in whole USDG, e.g. "25.00". */
  rewardUsdg: string;
  submission: { programme: "campaign" | "partner"; id: number };
}): Promise<void> {
  const txHash = params.txHash.trim().toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(txHash)) {
    throw new PayoutError("INVALID_TX_HASH", "Enter a 32-byte transaction hash.", 400);
  }

  const usdg = findContractAddress(chainId(), "USDG");
  let receipt: PayoutReceipt | null;
  try {
    if (!usdg) throw new Error("USDG address is not configured");
    receipt = await readReceipt(txHash as Hash);
  } catch {
    throw new PayoutError(
      "PAYOUT_CHECK_UNAVAILABLE",
      "The payout could not be checked on-chain. Please try again.",
      503,
    );
  }
  if (!receipt) {
    throw new PayoutError("PAYOUT_NOT_FOUND", "No such transaction was found on-chain.", 400);
  }
  if (receipt.status !== "success") {
    throw new PayoutError("PAYOUT_FAILED", "That transaction failed on-chain.", 400);
  }

  const recipient = params.recipient.toLowerCase();
  const received = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs })
    .filter(
      (event) =>
        event.address.toLowerCase() === (usdg as Address).toLowerCase() &&
        event.args.to.toLowerCase() === recipient,
    )
    .reduce((sum, event) => sum + event.args.value, 0n);
  if (received < parseUnits(params.rewardUsdg, 6)) {
    throw new PayoutError(
      "PAYOUT_MISMATCH",
      `That transaction does not send ${params.rewardUsdg} USDG to the payout wallet.`,
      400,
    );
  }

  // One transfer settles one reward. A batch paying several wallets stays allowed.
  const { rows } = await pool.query<{ programme: string; id: number }>(
    `select 'campaign' as programme, id from "${APP_SCHEMA}".campaign_submissions
      where lower(payout_tx_hash) = $1 and lower(payout_wallet) = $2
     union all
     select 'partner' as programme, id from "${APP_SCHEMA}".partner_submissions
      where lower(payout_tx_hash) = $1 and lower(payout_wallet) = $2`,
    [txHash, recipient],
  );
  const { programme, id } = params.submission;
  if (rows.some((row) => row.programme !== programme || Number(row.id) !== id)) {
    throw new PayoutError(
      "PAYOUT_ALREADY_USED",
      "That transaction is already recorded for another reward to this wallet.",
      409,
    );
  }
}
