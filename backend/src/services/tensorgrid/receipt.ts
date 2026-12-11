/**
 * Verifies a TensorGrid receipt without trusting TensorGrid's own `leaf_matches`/`anchor_check`
 * fields: the leaf is recomputed independently through the free, stateless
 * `POST /api/v1/receipts/recompute` (pure math; TensorGrid's own description: "reads nothing"),
 * and the anchor transaction is read directly from Robinhood Chain and checked by hand, since
 * TensorGrid's anchoring is not a smart contract (no event to trust): a 0-value transaction
 * from its relayer to itself, whose input is `0x54475231` ("TGR1") followed by the 32-byte
 * leaf. This is weaker than OffRouter's enclave attestation (`offrouter/receipt.ts`): it
 * catches a tampered receipt record, not a dishonest server computing the hash in the first
 * place. Honestly reported as such; never claimed to be more than that.
 */
import { isHash, isHex, type Hash, type Hex } from "viem";
import { TENSORGRID_CONFIG } from "@heph/shared/config/tensorgrid";
import { TensorGridError, type TensorGridDeps } from "./client";

const ANCHOR_PREFIX = "0x54475231"; // "TGR1"

export type ReceiptCheck =
  | {
      valid: true;
      jobId: string;
      leaf: Hex;
      fields: Record<string, unknown>;
      anchorTx: Hash;
      status: string | null;
    }
  | {
      valid: false;
      jobId: string;
      leaf: string | null;
      reason: string;
    };

/** Reads a transaction's sender, input data, and whether it landed, as a viem client does. */
export interface AnchorReader {
  getTransaction(args: { hash: Hash }): Promise<{ from: string; input: Hex; to: string | null }>;
  getTransactionReceipt(args: { hash: Hash }): Promise<{ status: "success" | "reverted" }>;
}

export interface VerifierDeps extends TensorGridDeps {
  recompute: (fields: Record<string, unknown>, leaf?: string) => Promise<Record<string, any>>;
  getReceipt: (bearer: string, jobId: string) => Promise<any>;
  chain: AnchorReader;
}

const JOB_ID = /^[A-Za-z0-9_-]{1,160}$/;

export function createReceiptVerifier(deps: VerifierDeps) {
  /** Reads the anchor transaction itself and checks it actually commits to this leaf. */
  async function checkAnchor(leaf: Hex, txHash: string): Promise<{ ok: boolean; reason?: string }> {
    if (!isHash(txHash)) return { ok: false, reason: "the anchor is not a transaction hash" };
    const [tx, receipt] = await Promise.all([
      deps.chain.getTransaction({ hash: txHash }).catch(() => null),
      deps.chain.getTransactionReceipt({ hash: txHash }).catch(() => null),
    ]);
    if (!tx || !receipt) return { ok: false, reason: "the anchor transaction was not found" };
    if (receipt.status !== "success")
      return { ok: false, reason: "the anchor transaction reverted" };
    if (tx.from.toLowerCase() !== TENSORGRID_CONFIG.anchorRelayer.toLowerCase()) {
      return { ok: false, reason: "the anchor was not sent by TensorGrid's relayer" };
    }
    if (tx.to?.toLowerCase() !== TENSORGRID_CONFIG.anchorRelayer.toLowerCase()) {
      return { ok: false, reason: "the anchor is not a transaction to itself" };
    }
    const expected = (ANCHOR_PREFIX + leaf.slice(2)).toLowerCase();
    if (tx.input.toLowerCase() !== expected) {
      return { ok: false, reason: "the anchor's input data does not commit to this leaf" };
    }
    return { ok: true };
  }

  return {
    /**
     * Fetches a job's receipt with the stored key, recomputes its leaf independently, and
     * checks the anchor transaction on chain by hand.
     */
    async verify(bearer: string, jobId: string): Promise<ReceiptCheck> {
      if (!JOB_ID.test(jobId)) throw new TensorGridError("BAD_JOB_ID", "Not a job id.");
      const invalid = (leaf: string | null, reason: string): ReceiptCheck => ({
        valid: false,
        jobId,
        leaf,
        reason,
      });
      const receipt = await deps.getReceipt(bearer, jobId);
      const leaf = typeof receipt?.leaf === "string" ? receipt.leaf : null;
      const fields = receipt?.fields;
      const anchorTx = receipt?.anchor?.tx_hash;
      if (!leaf || !isHex(leaf) || !fields || typeof fields !== "object") {
        return invalid(leaf, "the receipt has no leaf or fields to check");
      }
      const recomputed = await deps.recompute(fields, leaf);
      if (
        recomputed.matches !== true ||
        typeof recomputed.leaf !== "string" ||
        recomputed.leaf.toLowerCase() !== leaf.toLowerCase()
      ) {
        return invalid(leaf, "the leaf does not recompute from its own fields");
      }
      if (!anchorTx) return invalid(leaf, "the receipt has no anchor transaction");
      const anchor = await checkAnchor(leaf as Hex, anchorTx);
      if (!anchor.ok) return invalid(leaf, anchor.reason!);
      return {
        valid: true,
        jobId,
        leaf: leaf as Hex,
        fields,
        anchorTx,
        status: typeof receipt?.status === "string" ? receipt.status : null,
      };
    },
  };
}
