import { createPublicClient, defineChain, http, parseAbi, type Address, type Hex } from "viem";
import { computeOnchainSourceRef } from "./crypto";
import type { EpochRootProvider, TxReceiptProvider, VerifiableRecordProofBundle } from "./types";

const ANAMNESIS_ANCHOR_READ_ABI = parseAbi([
  "function epochs(uint64 epoch) external view returns ((bytes32 root, bytes32 prevRoot, uint64 anchoredAt, uint32 machineCount, uint32 recordCount))",
  "function latestEpoch() external view returns (uint64)",
]);

export const DEFAULT_ROBINHOOD_MAINNET_RPC = "https://rpc.mainnet.chain.robinhood.com";
export const DEFAULT_ROBINHOOD_TESTNET_RPC = "https://rpc.testnet.chain.robinhood.com";

export function createAnamnesisRpcProviders(params: {
  rpcUrl: string;
  anchorAddress: Address;
  chainId?: number;
}): { rootProvider: EpochRootProvider; receiptProvider: TxReceiptProvider } {
  const chainId = params.chainId ?? 4663;
  const customChain = defineChain({
    id: chainId,
    name: chainId === 4663 ? "Robinhood Chain" : "Robinhood Testnet",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [params.rpcUrl] } },
  });

  const client = createPublicClient({
    chain: customChain,
    transport: http(params.rpcUrl, { timeout: 20_000, retryCount: 2 }),
  });

  const receiptCache = new Map<
    string,
    Promise<{ status: string; logIndices: Set<number> } | null>
  >();

  async function getCachedReceipt(txHash: Hex) {
    const key = txHash.toLowerCase();
    let p = receiptCache.get(key);
    if (!p) {
      p = client
        .getTransactionReceipt({ hash: txHash })
        .then((r) => ({
          status: r.status,
          logIndices: new Set(r.logs.map((l) => Number(l.logIndex))),
        }))
        .catch(() => null);
      receiptCache.set(key, p);
    }
    return p;
  }

  const rootProvider: EpochRootProvider = {
    async getEpochRoot(epoch: number) {
      const ep = (await client.readContract({
        address: params.anchorAddress,
        abi: ANAMNESIS_ANCHOR_READ_ABI,
        functionName: "epochs",
        args: [BigInt(epoch)],
      })) as { root: Hex; prevRoot: Hex };

      return {
        root: ep.root.toLowerCase() as Hex,
        prevRoot: ep.prevRoot.toLowerCase() as Hex,
      };
    },
  };

  const receiptProvider: TxReceiptProvider = {
    async verifyOnchainLog({ chainId: recChainId, txHash, logIndex, expectedSourceRef }) {
      const computed = computeOnchainSourceRef(recChainId, txHash, logIndex);
      if (computed.toLowerCase() !== expectedSourceRef.toLowerCase()) {
        return { ok: false, reason: "sourceRef hash mismatch" };
      }
      const receipt = await getCachedReceipt(txHash);
      if (!receipt) {
        return { ok: false, reason: `Transaction receipt not found on RPC: ${txHash}` };
      }
      if (receipt.status !== "success") {
        return { ok: false, reason: `On-chain transaction reverted: ${txHash}` };
      }
      if (!receipt.logIndices.has(logIndex)) {
        return { ok: false, reason: `Log index ${logIndex} absent in receipt ${txHash}` };
      }
      return { ok: true };
    },
  };

  return { rootProvider, receiptProvider };
}

/**
 * Fetches all proof bundles for a machine directly from a HEPH Memory API base URL
 * (`GET /v1/memory/:machineId` + `GET /v1/memory/:machineId/:seq/proof`), returning sorted bundles.
 * Only used to gather un-trusted claims; all cryptographic & root verification stays on client + RPC.
 */
export async function fetchMachineProofBundles(params: {
  apiBaseUrl: string;
  machineId: string;
}): Promise<{
  bundles: VerifiableRecordProofBundle[];
  anchorAddress: Address | null;
  chainId: number | null;
}> {
  const base = params.apiBaseUrl.replace(/\/+$/, "");
  const bundles: VerifiableRecordProofBundle[] = [];
  let anchorAddress: Address | null = null;
  let chainId: number | null = null;

  // Prefer bulk `/bundles` endpoint (1 HTTP call per 200 records) with fallback to per-seq lookup
  let afterSeq: number | null = null;
  let useBulk = true;
  while (useBulk) {
    const bulkUrl = new URL(`${base}/v1/memory/${encodeURIComponent(params.machineId)}/bundles`);
    bulkUrl.searchParams.set("limit", "200");
    if (afterSeq !== null) bulkUrl.searchParams.set("afterSeq", String(afterSeq));

    const res = await fetch(bulkUrl.toString(), { cache: "no-store" });
    if (res.status === 404 || res.status === 501) {
      useBulk = false;
      bundles.length = 0;
      break;
    }
    if (!res.ok) {
      throw new Error(`Memory API error ${res.status}: ${await res.text()}`);
    }

    const json = (await res.json()) as {
      data?: { items?: VerifiableRecordProofBundle[]; nextCursor?: number | null };
    };
    const items = json.data?.items ?? [];
    for (const b of items) {
      if (!anchorAddress && b.contract?.address) anchorAddress = b.contract.address as Address;
      if (!chainId && b.contract?.chainId) chainId = b.contract.chainId;
      bundles.push(b);
    }
    if (!json.data?.nextCursor) {
      return { bundles, anchorAddress, chainId };
    }
    afterSeq = json.data.nextCursor;
  }

  const seqs: number[] = [];
  let cursor: number | null = null;

  while (true) {
    const url = new URL(`${base}/v1/memory/${encodeURIComponent(params.machineId)}`);
    url.searchParams.set("limit", "100");
    if (cursor !== null) url.searchParams.set("cursor", String(cursor));

    const res = await fetch(url.toString(), { cache: "no-store" });
    if (!res.ok) {
      throw new Error(`Memory API error ${res.status}: ${await res.text()}`);
    }
    const json = (await res.json()) as {
      data?: { items?: Array<{ seq: number }>; nextCursor?: number | null };
    };
    const items = json.data?.items ?? [];
    for (const item of items) seqs.push(item.seq);
    if (!json.data?.nextCursor) break;
    cursor = json.data.nextCursor;
  }

  seqs.sort((a, b) => a - b);

  // Fetch proofs in modest concurrent batches
  const BATCH_SIZE = 10;
  for (let i = 0; i < seqs.length; i += BATCH_SIZE) {
    const chunk = seqs.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      chunk.map(async (seq) => {
        const res = await fetch(
          `${base}/v1/memory/${encodeURIComponent(params.machineId)}/${seq}/proof`,
          { cache: "no-store" },
        );
        if (!res.ok) {
          throw new Error(`Failed fetching proof for seq ${seq}: HTTP ${res.status}`);
        }
        const json = (await res.json()) as { data: VerifiableRecordProofBundle };
        return json.data;
      }),
    );
    for (const b of results) {
      if (!anchorAddress && b.contract?.address) anchorAddress = b.contract.address as Address;
      if (!chainId && b.contract?.chainId) chainId = b.contract.chainId;
      bundles.push(b);
    }
  }

  return { bundles, anchorAddress, chainId };
}
