import {
  ANAMNESIS_EVENT_TYPE,
  createAnamnesisRpcProviders,
  fetchMachineProofBundles,
  parseJsonlProofs,
  verifyMemoryChain,
  verifySingleRecordProof,
  type EpochRootProvider,
  type TxReceiptProvider,
  type VerifiableRecordProofBundle,
  type VerificationReport,
} from "@heph/anamnesis";
import { getActiveChain, getExplorerBaseUrl } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";
import type { Address } from "viem";
import type { MemoryFinalityStage, MemoryProofBundleResponse } from "./api";

export const ANAMNESIS_EVENT_FILTERS = [
  "ALL",
  ...Object.keys(ANAMNESIS_EVENT_TYPE),
] as readonly string[];

export const FINALITY_LADDER_STAGES: readonly MemoryFinalityStage[] = [
  "Recorded",
  "Anchored",
  "Posted to Ethereum",
  "Final",
];

export interface BrowserVerifyResult {
  report: VerificationReport;
  usedRpc: boolean;
  anchorAddress: Address | null;
  rpcUrl: string;
}

export function resolveAnamnesisRpcConfig(overrides?: {
  anchorAddress?: string | null;
  rpcUrl?: string | null;
  chainId?: number | null;
}): { chainId: number; rpcUrl: string; anchorAddress: Address | null; explorerUrl: string } {
  const activeChain = getActiveChain();
  const chainId = overrides?.chainId ?? activeChain.id;
  const rpcUrl =
    overrides?.rpcUrl?.trim() ||
    activeChain.rpcUrls.default.http[0] ||
    "https://rpc.chain.robinhood.com";
  const sharedAnchor = findContractAddress(chainId, "AnamnesisAnchor") ?? null;
  const rawAnchor = overrides?.anchorAddress?.trim() || sharedAnchor || null;
  const anchorAddress =
    rawAnchor && /^0x[0-9a-fA-F]{40}$/.test(rawAnchor) ? (rawAnchor as Address) : null;

  return {
    chainId,
    rpcUrl,
    anchorAddress,
    explorerUrl: getExplorerBaseUrl(chainId),
  };
}

export function isUrgentEventType(typeName: string): boolean {
  return typeName === "FROZEN" || typeName === "SENTINEL_TRIGGER" || typeName === "POLICY_UPDATED";
}

export function getFinalityStageIndex(stage: MemoryFinalityStage): number {
  const idx = FINALITY_LADDER_STAGES.indexOf(stage);
  return idx === -1 ? 0 : idx;
}

export function getEventTypeAccent(typeName: string): {
  bg: string;
  color: string;
  border: string;
} {
  switch (typeName) {
    case "PAYMENT_SETTLED":
    case "UNFROZEN":
    case "REGISTERED":
    case "VENDOR_ENABLED":
    case "VENDOR_PURCHASE":
    case "JOB_RELEASED":
      return {
        bg: "rgba(34, 197, 94, 0.14)",
        color: "var(--ok)",
        border: "rgba(34, 197, 94, 0.35)",
      };
    case "FROZEN":
    case "SENTINEL_TRIGGER":
    case "PAYMENT_REJECTED":
    case "SESSION_REVOKED":
    case "VENDOR_RECEIPT_INVALID":
    case "VENDOR_DISABLED":
    case "JOB_DISPUTED":
      return {
        bg: "rgba(255, 77, 79, 0.14)",
        color: "var(--bad)",
        border: "rgba(255, 77, 79, 0.35)",
      };
    case "WITNESS_KEY_REGISTERED":
      return {
        bg: "rgba(34, 197, 94, 0.14)",
        color: "var(--ok)",
        border: "rgba(34, 197, 94, 0.35)",
      };
    case "WITNESS_REJECTED":
      return {
        bg: "rgba(255, 77, 79, 0.14)",
        color: "var(--bad)",
        border: "rgba(255, 77, 79, 0.35)",
      };
    case "SHREDDED":
    case "CORRECTION":
      return {
        bg: "rgba(255, 90, 31, 0.12)",
        color: "var(--hot)",
        border: "rgba(255, 90, 31, 0.35)",
      };
    default:
      return {
        bg: "rgba(255, 90, 31, 0.12)",
        color: "var(--hot)",
        border: "rgba(255, 90, 31, 0.35)",
      };
  }
}

export function buildJsonlFromBundles(bundles: VerifiableRecordProofBundle[]): string {
  return bundles.map((b) => JSON.stringify(b)).join("\n");
}

function createProviderPair(cfg: {
  anchorAddress: Address | null;
  rpcUrl: string;
  chainId: number;
}): {
  usedRpc: boolean;
  rootProvider: EpochRootProvider;
  receiptProvider?: TxReceiptProvider;
} {
  if (!cfg.anchorAddress) {
    // Fail-closed rootProvider when unanchored-only verification is executed without an anchor contract
    return {
      usedRpc: false,
      rootProvider: {
        async getEpochRoot(epoch: number) {
          throw new Error(
            `No AnamnesisAnchor contract address available to look up epoch #${epoch}.`,
          );
        },
      },
    };
  }
  const providers = createAnamnesisRpcProviders({
    rpcUrl: cfg.rpcUrl,
    anchorAddress: cfg.anchorAddress,
    chainId: cfg.chainId,
  });
  return {
    usedRpc: true,
    rootProvider: providers.rootProvider,
    receiptProvider: providers.receiptProvider,
  };
}

/**
 * Fetches all proof bundles for a machine from `/v1/memory/:id` and verifies
 * the entire hash chain + Merkle proofs in-browser directly against Robinhood Chain RPC.
 */
export async function verifyMachineMemoryInBrowser(params: {
  apiBaseUrl: string;
  machineId: string;
  anchorAddress?: string | null;
  rpcUrl?: string | null;
}): Promise<BrowserVerifyResult> {
  const {
    bundles,
    anchorAddress: bundleAnchor,
    chainId,
  } = await fetchMachineProofBundles({
    apiBaseUrl: params.apiBaseUrl,
    machineId: params.machineId,
  });

  const cfg = resolveAnamnesisRpcConfig({
    anchorAddress: params.anchorAddress || bundleAnchor,
    rpcUrl: params.rpcUrl,
    chainId,
  });

  const hasAnchoredBundles = bundles.some((b) => Boolean(b.epoch && b.epochProof.length > 0));
  if (hasAnchoredBundles && !cfg.anchorAddress) {
    throw new Error(
      "AnamnesisAnchor contract address is not configured yet for this chain. Supply the anchor address manually to verify against RPC.",
    );
  }

  const pair = createProviderPair(cfg);
  const report = await verifyMemoryChain(bundles, {
    rootProvider: pair.rootProvider,
    receiptProvider: pair.receiptProvider,
    defaultChainId: cfg.chainId,
    allowUnanchored: !hasAnchoredBundles || Boolean(pair.usedRpc),
  });

  return {
    report,
    usedRpc: pair.usedRpc,
    anchorAddress: cfg.anchorAddress,
    rpcUrl: cfg.rpcUrl,
  };
}

/**
 * Verifies raw JSONL bundles pasted or uploaded by an auditor in-browser.
 */
export async function verifyJsonlProofsInBrowser(params: {
  jsonlText: string;
  anchorAddress?: string | null;
  rpcUrl?: string | null;
  allowUnanchored?: boolean;
}): Promise<BrowserVerifyResult> {
  const bundles = parseJsonlProofs(params.jsonlText);
  const inferredAnchor = bundles.find((b) => b.contract?.address)?.contract?.address ?? null;
  const inferredChain = bundles.find((b) => b.contract?.chainId)?.contract?.chainId ?? null;

  const cfg = resolveAnamnesisRpcConfig({
    anchorAddress: params.anchorAddress || inferredAnchor,
    rpcUrl: params.rpcUrl,
    chainId: inferredChain,
  });

  const hasAnchored = bundles.some((b) => Boolean(b.epoch));
  if (hasAnchored && !cfg.anchorAddress) {
    throw new Error(
      "Export contains anchored records, but no AnamnesisAnchor contract address was found or provided for RPC verification.",
    );
  }

  const pair = createProviderPair(cfg);
  const report = await verifyMemoryChain(bundles, {
    rootProvider: pair.rootProvider,
    receiptProvider: pair.receiptProvider,
    defaultChainId: cfg.chainId,
    allowUnanchored: params.allowUnanchored ?? true,
  });

  return {
    report,
    usedRpc: pair.usedRpc,
    anchorAddress: cfg.anchorAddress,
    rpcUrl: cfg.rpcUrl,
  };
}

/**
 * Verifies an individual record proof bundle fetched from `GET /v1/memory/:id/:seq/proof`.
 */
export async function verifySingleBundleInBrowser(
  bundleResponse: MemoryProofBundleResponse,
  anchorAddressOverride?: string | null,
): Promise<BrowserVerifyResult> {
  const bundle = bundleResponse as unknown as VerifiableRecordProofBundle;
  const cfg = resolveAnamnesisRpcConfig({
    anchorAddress: anchorAddressOverride || bundleResponse.contract?.address,
    chainId: bundleResponse.contract?.chainId,
  });

  if (bundle.epoch && !cfg.anchorAddress) {
    throw new Error("AnamnesisAnchor address unavailable to verify this epoch root on-chain.");
  }

  const pair = createProviderPair(cfg);
  const report = await verifySingleRecordProof(bundle, {
    rootProvider: pair.rootProvider,
    receiptProvider: pair.receiptProvider,
    defaultChainId: cfg.chainId,
    allowUnanchored: !bundle.epoch || Boolean(pair.usedRpc),
  });

  return {
    report,
    usedRpc: pair.usedRpc,
    anchorAddress: cfg.anchorAddress,
    rpcUrl: cfg.rpcUrl,
  };
}
