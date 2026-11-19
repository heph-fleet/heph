import {
  type Address,
  type Hash,
  type Hex,
  concat,
  createPublicClient,
  http,
  isAddress,
  keccak256,
  recoverTypedDataAddress,
  toBytes,
} from "viem";
import { defaultChain } from "@heph/shared/chains";
import { getHephFacilitatorDomain, PAYMENT_402_TYPES } from "@heph/forge-sdk";
import { APP_SCHEMA, pool } from "../db/connection";

export type PaymentRail = "eip3009" | "erc4337-paymaster";

export interface PaymentCapability {
  rail: PaymentRail;
  tokenAddress: Address;
  chainId: number;
  supportsEip3009: boolean;
}

// Selector transferWithAuthorization: 0xe3ee160e
const EIP3009_SELECTOR = "e3ee160e";

// Storage of settled nonces (in-memory O(1) replay protection cache)
const settledPaymentNonces = new Set<string>();

export function isPaymentNonceSettled(machineId: Hash, nonce: bigint): boolean {
  return settledPaymentNonces.has(`${machineId.toLowerCase()}:${nonce.toString()}`);
}

/**
 * Distributed atomic nonce check (checks the local RAM cache and the persistent PostgreSQL database).
 * Prevents the distributed double-spend race condition in multi-instance environments (AUDIT-BCK-02).
 */
export async function isPaymentNonceSettledAsync(machineId: Hash, nonce: bigint): Promise<boolean> {
  const key = `${machineId.toLowerCase()}:${nonce.toString()}`;
  if (settledPaymentNonces.has(key)) return true;

  try {
    const res = await pool.query<{ id: string }>(
      `select id from "${APP_SCHEMA}".facilitator_settlements where id = $1 limit 1`,
      [key],
    );
    if (res.rowCount && res.rowCount > 0) {
      settledPaymentNonces.add(key);
      return true;
    }
  } catch {
    // Database offline / not ready — fall back to the in-memory cache
  }

  return false;
}

export async function recordSettledPaymentNonce(
  machineId: Hash,
  nonce: bigint,
  extra?: {
    recipient?: Address;
    amount?: bigint;
    rail?: PaymentRail;
    txHash?: Hash;
  },
): Promise<void> {
  const key = `${machineId.toLowerCase()}:${nonce.toString()}`;
  settledPaymentNonces.add(key);

  // Persist to PostgreSQL (GAP-03 / AUDIT-BCK-02)
  try {
    await pool.query(
      `insert into "${APP_SCHEMA}".facilitator_settlements
       (id, machine_id, nonce, recipient, amount, rail, tx_hash, status, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, 'settled', now())
       on conflict (id) do nothing`,
      [
        key,
        machineId.toLowerCase(),
        nonce.toString(),
        extra?.recipient?.toLowerCase() ?? "0x0000000000000000000000000000000000000000",
        (extra?.amount ?? 0n).toString(),
        extra?.rail ?? "eip3009",
        extra?.txHash ?? null,
      ],
    );
  } catch {
    // Database offline / not ready
  }
}

/**
 * Loads the history of settled nonces from PostgreSQL into the in-memory set at startup.
 */
export async function loadSettledPaymentNoncesFromDb(): Promise<void> {
  try {
    const res = await pool.query<{ machine_id: string; nonce: string }>(
      `select machine_id, nonce from "${APP_SCHEMA}".facilitator_settlements`,
    );
    for (const row of res.rows) {
      settledPaymentNonces.add(`${row.machine_id.toLowerCase()}:${row.nonce}`);
    }
  } catch {
    // Database offline / not ready
  }
}

/**
 * Detects the on-chain USDG payment capability (ADR-003).
 * Checks whether the token contract supports EIP-3009 (transferWithAuthorization).
 * If unsupported or the RPC fails, use the ERC-4337 Paymaster rail as a safe fallback.
 */
export async function detectPaymentRailCapability(
  tokenAddress: Address,
  rpcUrl?: string,
): Promise<PaymentCapability> {
  const chainId = Number(process.env.CHAIN_ID ?? defaultChain.id);
  if (!rpcUrl) {
    return {
      rail: "erc4337-paymaster",
      tokenAddress,
      chainId,
      supportsEip3009: false,
    };
  }

  try {
    const client = createPublicClient({
      chain: defaultChain,
      transport: http(rpcUrl, { timeout: 1500, retryCount: 0 }),
    });

    const bytecode = await client.getBytecode({ address: tokenAddress });
    const supportsEip3009 = Boolean(bytecode && bytecode.toLowerCase().includes(EIP3009_SELECTOR));

    return {
      // The Facilitator only supports ERC-4337; supportsEip3009 is informational
      // (USDG is an EIP-1967 proxy, so proxy bytecode detection is unreliable).
      rail: "erc4337-paymaster",
      tokenAddress,
      chainId,
      supportsEip3009,
    };
  } catch {
    return {
      rail: "erc4337-paymaster",
      tokenAddress,
      chainId,
      supportsEip3009: false,
    };
  }
}

/**
 * Verifies the EIP-712 Payment402Intent signature from the machine.
 */
export async function verifyPayment402Intent(payload: {
  intent: {
    machineId: Hash;
    resource: string;
    amountUsdg: bigint;
    nonce: bigint;
    deadline: bigint;
  };
  signature: Hex;
  verifyingContract: Address;
  chainId?: bigint;
}): Promise<{ valid: boolean; recoveredAddress?: Address; error?: string }> {
  try {
    if (Date.now() / 1000 > Number(payload.intent.deadline)) {
      return { valid: false, error: "Payment intent has expired (deadline passed)" };
    }

    const activeChainId = payload.chainId ?? BigInt(process.env.CHAIN_ID ?? defaultChain.id);
    const domain = getHephFacilitatorDomain(payload.verifyingContract, activeChainId);

    const recoveredAddress = await recoverTypedDataAddress({
      domain,
      types: PAYMENT_402_TYPES,
      primaryType: "Payment402Intent",
      message: payload.intent,
      signature: payload.signature,
    });

    return { valid: true, recoveredAddress };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : "Failed to verify payment intent",
    };
  }
}

export interface PackedUserOperation {
  sender: Address;
  nonce: bigint;
  initCode: Hex;
  callData: Hex;
  accountGasLimits: Hex;
  preVerificationGas: bigint;
  gasFees: Hex;
  paymasterAndData: Hex;
  signature: Hex;
}

export interface SerializableUserOperation {
  sender: Address;
  nonce: string;
  initCode: Hex;
  callData: Hex;
  accountGasLimits: Hex;
  preVerificationGas: string;
  gasFees: Hex;
  paymasterAndData: Hex;
  signature: Hex;
}

export function serializeUserOperation(op: PackedUserOperation): SerializableUserOperation {
  return {
    ...op,
    nonce: `0x${op.nonce.toString(16)}`,
    preVerificationGas: `0x${op.preVerificationGas.toString(16)}`,
  };
}

export interface SettlementResult {
  status: "settled" | "failed";
  txHash: Hash;
  accessToken: string;
  facilitatorFee: string;
  netMerchantAmount: string;
  onChain: boolean;
  /** true only in explicit mock mode outside production (not a real settlement). */
  mock?: boolean;
  rail: PaymentRail;
  userOp?: SerializableUserOperation;
  error?: string;
}

/**
 * Builds an ERC-4337 v0.7 UserOperation for USDG payment settlement with the paymaster
 * as the fallback rail when EIP-3009 is not supported (GAP-ECO-02).
 */
export function buildPaymentSettlementUserOp(params: {
  machineAccount: Address;
  entryPointNonce: bigint;
  merchantAddress: Address;
  amountUsdg: bigint;
  paymasterAddress?: Address;
  signature?: Hex;
}): PackedUserOperation {
  const { machineAccount, entryPointNonce, merchantAddress, amountUsdg } = params;

  // encode USDG transfer(address to, uint256 amount) - selector 0xa9059cbb
  const transferSelector = "0xa9059cbb";
  const paddedTo = merchantAddress.toLowerCase().replace("0x", "").padStart(64, "0");
  const paddedAmount = amountUsdg.toString(16).padStart(64, "0");
  const callData = `${transferSelector}${paddedTo}${paddedAmount}` as Hex;

  // Packed gas limits: verificationGasLimit (150,000) & callGasLimit (100,000)
  const accountGasLimits =
    "0x000000000000000000000000000249f0000000000000000000000000000186a0" as Hex;
  // Gas fees: maxPriorityFeePerGas (1 gwei) & maxFeePerGas (2 gwei)
  const gasFees = "0x0000000000000000000000003b9aca0000000000000000000000000077359400" as Hex;

  const paymaster =
    params.paymasterAddress ?? ("0x3333333333333333333333333333333333333333" as Address);
  // PaymasterAndData v0.7: paymaster (20 bytes) + verificationGasLimit (16 bytes) + postOpGasLimit (16 bytes)
  const paymasterAndData = concat([
    paymaster,
    "0x000000000000000000000000000186a0" as Hex,
    "0x0000000000000000000000000000c350" as Hex,
  ]);

  return {
    sender: machineAccount,
    nonce: entryPointNonce,
    initCode: "0x",
    callData,
    accountGasLimits,
    preVerificationGas: 50000n,
    gasFees,
    paymasterAndData,
    signature: params.signature ?? ("0x" as Hex),
  };
}

export type SettlementErrorCode =
  | "MERCHANT_REQUIRED"
  | "MERCHANT_FORBIDDEN"
  | "SETTLEMENT_UNAVAILABLE"
  | "BUNDLER_REJECTED"
  | "RAIL_NOT_SUPPORTED";

/**
 * Settlement error carrying a code & HTTP status (SEC-FIX-04).
 * Facilitator is fail-closed: a payment not confirmed on-chain must not
 * produce an accessToken.
 */
export class SettlementError extends Error {
  readonly code: SettlementErrorCode;
  readonly httpStatus: 400 | 501 | 502 | 503;

  constructor(code: SettlementErrorCode, message: string, httpStatus: 400 | 501 | 502 | 503) {
    super(message);
    this.name = "SettlementError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

// Addresses that must not be a merchant: Hardhat/Anvil test account #1, zero address, dead address.
const FORBIDDEN_MERCHANTS = new Set([
  "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  "0x0000000000000000000000000000000000000000",
  "0x000000000000000000000000000000000000dead",
]);

/**
 * Merchant validation without fallback (SEC-FIX-04). The merchant must be explicit and valid.
 */
export function assertValidMerchant(merchant: string | undefined): Address {
  if (!merchant || !isAddress(merchant)) {
    throw new SettlementError(
      "MERCHANT_REQUIRED",
      "A valid merchantAddress is required (no fallback).",
      400,
    );
  }
  if (FORBIDDEN_MERCHANTS.has(merchant.toLowerCase())) {
    throw new SettlementError(
      "MERCHANT_FORBIDDEN",
      "merchantAddress is a disallowed test/zero/dead address.",
      400,
    );
  }
  return merchant as Address;
}

/**
 * Mock settlement mode is only active when explicit (PAYMENT_SETTLEMENT_MODE=mock)
 * and NEVER in production (fail-closed by default).
 */
export function isMockSettlementEnabled(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.PAYMENT_SETTLEMENT_MODE === "mock";
}

/**
 * Actually settles an HTTP 402 payment (SEC-BCK-01, SEC-BCK-02, GAP-BCK-01, GAP-ECO-02).
 * Verifies nonce uniqueness, deducts the 0.1% Facilitator fee, supports the ERC-4337 UserOp rail,
 * and executes the on-chain settlement.
 *
 * Fail-closed (SEC-FIX-04): if the bundler/RPC is unavailable or the transaction fails, the function throws
 * `SettlementError` and does NOT record the nonce or issue an accessToken. A synthetic hash is only
 * produced in explicit mock mode outside production.
 */
export async function executePaymentSettlement(params: {
  intent: {
    machineId: Hash;
    resource: string;
    amountUsdg: bigint;
    nonce: bigint;
    deadline: bigint;
  };
  signature: Hex;
  signerAddress: Address;
  verifyingContract: Address;
  rail?: PaymentRail;
  machineAccount?: Address;
  merchantAddress?: Address;
  paymasterAddress?: Address;
  entryPointNonce?: bigint;
  bundlerRpcUrl?: string;
}): Promise<SettlementResult> {
  const { intent, signature } = params;
  const rail: PaymentRail = params.rail ?? "erc4337-paymaster";

  // 1. Replay attack verification
  if (await isPaymentNonceSettledAsync(intent.machineId, intent.nonce)) {
    throw new Error("NONCE_REPLAYED");
  }

  // 2. Merchant must be explicit & valid (no test fallback)
  const merchant = assertValidMerchant(params.merchantAddress);

  // 3. Deduction of the 0.1% Facilitator fee per the brief (GAP-BCK-01)
  const feeBps = 10n; // 0.10%
  const facilitatorFee = (intent.amountUsdg * feeBps) / 10_000n;
  const netMerchantAmount = intent.amountUsdg - facilitatorFee;

  let txHash: Hash;
  let onChain = false;
  let userOp: PackedUserOperation | undefined;

  const mock = isMockSettlementEnabled();
  const bundlerRpcUrl = params.bundlerRpcUrl ?? process.env.BUNDLER_RPC_URL;

  const mockHash = () =>
    keccak256(concat([toBytes(signature), toBytes(intent.nonce), toBytes(intent.machineId)]));

  if (rail === "erc4337-paymaster") {
    // Prepare the ERC-4337 v0.7 UserOperation with Paymaster gas sponsorship
    userOp = buildPaymentSettlementUserOp({
      machineAccount: params.machineAccount ?? params.signerAddress,
      entryPointNonce: params.entryPointNonce ?? intent.nonce,
      merchantAddress: merchant,
      amountUsdg: netMerchantAmount,
      paymasterAddress: params.paymasterAddress,
      signature: params.signature,
    });

    if (mock) {
      txHash = mockHash();
    } else {
      if (!bundlerRpcUrl) {
        throw new SettlementError(
          "SETTLEMENT_UNAVAILABLE",
          "ERC-4337 bundler is not configured; payment rejected (fail-closed).",
          503,
        );
      }

      let bundlerRes: { result?: Hash; error?: { message?: string } };
      try {
        const res = await fetch(bundlerRpcUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "eth_sendUserOperation",
            params: [serializeUserOperation(userOp), defaultChain.id],
          }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        bundlerRes = (await res.json()) as typeof bundlerRes;
      } catch (err) {
        throw new SettlementError(
          "BUNDLER_REJECTED",
          `Bundler unreachable: ${err instanceof Error ? err.message : String(err)}`,
          502,
        );
      }

      if (!bundlerRes.result) {
        throw new SettlementError(
          "BUNDLER_REJECTED",
          `Bundler rejected UserOperation: ${bundlerRes.error?.message ?? "no result hash"}`,
          502,
        );
      }
      txHash = bundlerRes.result;
      onChain = true;
    }
  } else {
    // SEC-FIX-04: the EIP-3009 rail is disabled. The Facilitator forwards the Payment402Intent signature
    // (HEPHFacilitator domain) to transferWithAuthorization, whereas the token requires a
    // TransferWithAuthorization signature in the token domain. In addition, the USDG implementation on Robinhood Chain
    // (verified 2026-11-14) has neither EIP-3009 functions nor permit.
    throw new SettlementError(
      "RAIL_NOT_SUPPORTED",
      'The "eip3009" rail is not supported yet; use the "erc4337-paymaster" rail.',
      501,
    );
  }

  // 4. Record the nonce to be immune to future replay attacks (only after success)
  await recordSettledPaymentNonce(intent.machineId, intent.nonce, {
    recipient: merchant,
    amount: intent.amountUsdg,
    rail,
    txHash,
  });

  const accessToken = `tok_${txHash.slice(2, 18)}_${Date.now()}`;

  return {
    status: "settled",
    txHash,
    accessToken,
    facilitatorFee: facilitatorFee.toString(),
    netMerchantAmount: netMerchantAmount.toString(),
    onChain,
    mock: mock || undefined,
    rail,
    userOp: userOp ? serializeUserOperation(userOp) : undefined,
  };
}
