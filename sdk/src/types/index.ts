import type { Address, Hash, Hex, PublicClient, WalletClient } from "viem";

export type { Address, Hash, Hex, PublicClient, WalletClient };

export type KeyStoreType = "tpm" | "secure-element" | "file-dev-only";

export type KeyStoreConfig =
  | {
      type: "tpm";
      pcrList?: number[];
      devicePath?: string;
      simulatedEnclave?: boolean;
      deviceUniqueSalt?: string;
    }
  | {
      type: "secure-element";
      slot?: number;
      devicePath?: string;
      simulatedEnclave?: boolean;
      deviceUniqueSalt?: string;
    }
  | { type: "file-dev-only"; privateKey: Hex };

export interface ForgeConfig {
  chain: "robinhoodTestnet" | "robinhood";
  registryAddress: Address;
  routerAddress: Address;
  hookAddress?: Address;
  factoryAddress?: Address;
  paymasterAddress?: Address;
  usdgAddress?: Address;
  keyStore: KeyStoreConfig;
  rpcUrl?: string;
  entryPointAddress?: Address;
}

export interface AttestationData {
  algorithm: string;
  quote: Hex;
  firmwareHash: Hash;
  timestamp: number;
}

export interface MachinePolicy {
  maxUsdgOutPerSwap: bigint;
  dailyUsdgOutCap: bigint;
  enabled: boolean;
  allowedAssets?: Address[];
}

export interface MachineOnboardParams {
  name: string;
  operator: Address;
  account?: Address;
  salt?: bigint;
  policy?: MachinePolicy;
  attestation?: AttestationData;
}

export interface MachineRegistrationPayload {
  machineId: Hash;
  account: Address;
  operator: Address;
  signer: Address;
  attestationHash: Hash;
  policy: {
    maxUsdgOutPerSwap: bigint;
    dailyUsdgOutCap: bigint;
    enabled: boolean;
  };
}

export interface MachineInfo {
  machineId: Hash;
  account: Address;
  operator: Address;
  signer: Address;
  attestationHash: Hash;
  tier: number;
  frozen: boolean;
  registeredAt: number;
  lastActiveAt: number;
  lastViolationAt: number;
  attestationValid: boolean;
}

export interface SwapIntent {
  machineId: Hash;
  poolId: Hash;
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  minAmountOut: bigint;
  nonce: bigint;
  deadline: bigint;
  chainId: bigint;
}

export interface SwapQuoteParams {
  tokenIn: Address;
  amountIn: bigint;
  tokenOut?: Address;
}

export interface SwapQuote {
  amountIn: bigint;
  amountOut: bigint;
  lpFee: bigint;
  protocolFee: bigint;
  estimatedTier: number;
}

export interface SwapParams {
  tokenIn: Address;
  amountIn: bigint;
  minAmountOut: bigint;
  tokenOut?: Address;
  poolKey?: {
    currency0: Address;
    currency1: Address;
    fee: number;
    tickSpacing: number;
    hooks: Address;
  };
  zeroForOne?: boolean;
  deadlineSeconds?: number;
  nonce?: bigint;
}

export interface SwapPrepared {
  intent: SwapIntent;
  signature: Hex;
  hookData: Hex;
  swapRequest: {
    key: {
      currency0: Address;
      currency1: Address;
      fee: number;
      tickSpacing: number;
      hooks: Address;
    };
    zeroForOne: boolean;
    amountIn: bigint;
    minAmountOut: bigint;
    hookData: Hex;
  };
}

export interface SwapResult {
  txHash?: Hash;
  amountIn: bigint;
  amountOut: bigint;
  prepared: SwapPrepared;
}

export interface Payment402Params {
  url: string;
  maxAmount?: bigint;
  maxUsdg?: number | string;
  facilitatorUrl?: string;
  /**
   * Recipient merchant address. Sent to the Facilitator; if empty, the Facilitator uses
   * its own server configuration and rejects (HTTP 400) if none exists (SEC-FIX-04).
   */
  merchantAddress?: Address;
  /**
   * Explicit simulation: only signs the intent, does NOT contact the Facilitator and does NOT
   * pay. The result has status "simulated", not "settled".
   */
  dryRun?: boolean;
  /**
   * Allow a mock-status Facilitator (synthetic hash, not a real settlement). Default false:
   * a mock response is treated as failure. Dev/test only.
   */
  allowMock?: boolean;
  /**
   * Whether to negotiate the payment via automated HTTP 402 handshake.
   * When true, requests the url first, parses 402 terms, enforces maxUsdg, signs intent,
   * and repeats the request with X-PAYMENT proof.
   */
  negotiate?: boolean;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: unknown;
}

export interface Payment402Result {
  /** "settled" only when the Facilitator confirms settlement; "simulated" for dryRun. */
  status: "settled" | "failed" | "simulated";
  resource: string;
  amountUsdg: bigint;
  txHash?: Hash;
  accessToken?: string;
  signature?: Hex;
  /** true when the Facilitator reports a mock settlement (only appears with allowMock). */
  mock?: boolean;
  error?: string;
  code?: string;
  explorerUrl?: string;
  remainingDailyCap?: string;
}

export interface OmnichainVerificationResult {
  machineId: Hash;
  targetChain: string;
  isActive: boolean;
  syncedAt?: number;
  version?: number;
  contractAddress?: Address;
}
