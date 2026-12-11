import type { Hash } from "viem";

export interface ReceiptReader {
  waitForTransactionReceipt(args: {
    hash: Hash;
    timeout?: number;
  }): Promise<{ status: "success" | "reverted" }>;
}

/**
 * Resolves only when a sent transaction succeeded on-chain. A wallet returning a hash says
 * nothing about the result, so the dashboard must not report success before this.
 */
export async function confirmTransaction(
  client: ReceiptReader | undefined,
  hash: Hash,
): Promise<void> {
  if (!client) throw new Error("Cannot confirm the transaction: no network connection.");
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (receipt.status !== "success") {
    throw new Error("The transaction failed on-chain. Nothing was changed.");
  }
}
