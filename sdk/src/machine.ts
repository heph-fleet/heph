import {
  type Address,
  type Hash,
  type Hex,
  encodeFunctionData,
  keccak256,
  toBytes,
  type PublicClient,
  type WalletClient,
} from "viem";
import {
  findContractAddress,
  hephRouterAbi,
  machineRegistryAbi,
  surplusSweeperAbi,
} from "@heph/shared/contracts";
import { isPublicChainId } from "@heph/shared/chains";
import type { IKeyStore } from "./keystore/index.js";
import type {
  MachineInfo,
  MachinePolicy,
  Payment402Params,
  Payment402Result,
  SwapParams,
  SwapPrepared,
  SwapQuote,
  SwapQuoteParams,
  SwapResult,
} from "./types/index.js";
import {
  computePoolId,
  encodeHookData,
  getHephDomain,
  getHephFacilitatorDomain,
  PAYMENT_402_TYPES,
  SWAP_INTENT_TYPES,
} from "./utils/eip712.js";

// Dynamic Uniswap v4 LP fee (1e6 basis: 1_000_000 = 100%)
const FEE_BRONZE = 3000n; // 0.30%
const FEE_SILVER = 1500n; // 0.15%
const FEE_GOLD = 500n; // 0.05%
const PROTOCOL_FEE = 500n; // 0.05%

let monotonicNonceCounter = 0n;

function randomSeed32(): bigint {
  try {
    const g = globalThis as unknown as {
      crypto?: { getRandomValues?: (a: Uint32Array) => void };
    };
    const buf = new Uint32Array(1);
    g.crypto?.getRandomValues?.(buf);
    if (buf[0] !== 0) return BigInt(buf[0]);
  } catch {
    // ignore, fall back to Math.random below
  }
  return BigInt(Math.floor(Math.random() * 2 ** 32));
}

// Random seed at startup (RDA-SDK-02): prevents nonce collisions if two
// processes restart within the same microsecond with the counter starting at 0.
// The on-chain `isNonceUsed` guard remains the primary anti-replay enforcer.
monotonicNonceCounter = randomSeed32() % 1000n;

function getMonotonicNonce(): bigint {
  const microNow = BigInt(Date.now()) * 1000n;
  monotonicNonceCounter = (monotonicNonceCounter + 1n) % 1000n;
  return microNow + monotonicNonceCounter;
}

/**
 * SSOT address resolution for MachineClient (RDA-SDK-01).
 * On public chains it throws if not found (fail-closed);
 * on Anvil/testnet it uses a dummy fallback so local dev keeps working.
 */
function resolveMachineAddress(chainId: bigint, name: "HephHook" | "USDG"): Address {
  const found = findContractAddress(Number(chainId), name);
  if (found) return found as Address;
  if (isPublicChainId(Number(chainId))) {
    throw new Error(
      `[HEPH] SSOT address "${name}" not found on public chain ${chainId}. ` +
        `Populate shared/contracts/external.ts before running machine on mainnet.`,
    );
  }
  return (
    name === "HephHook"
      ? "0x00000000000000000000000000000000000000c0"
      : "0x2222222222222222222222222222222222222222"
  ) as Address;
}

export class MachineClient {
  readonly machineId: Hash;
  readonly name: string;
  readonly operator: Address;
  readonly account: Address;
  /** CREATE2 account salt (random 256-bit when predicted from the factory). Keep it so the address can be recomputed. */
  readonly salt?: bigint;
  readonly keyStore: IKeyStore;
  readonly routerAddress: Address;
  readonly registryAddress: Address;
  readonly hookAddress: Address;
  readonly usdgAddress: Address;
  readonly chainId: bigint;
  readonly publicClient?: PublicClient;

  constructor(options: {
    machineId: Hash;
    name: string;
    operator: Address;
    account: Address;
    salt?: bigint;
    keyStore: IKeyStore;
    routerAddress: Address;
    registryAddress: Address;
    hookAddress?: Address;
    usdgAddress?: Address;
    chainId: bigint;
    publicClient?: PublicClient;
  }) {
    this.machineId = options.machineId;
    this.name = options.name;
    this.operator = options.operator;
    this.account = options.account;
    this.salt = options.salt;
    this.keyStore = options.keyStore;
    this.routerAddress = options.routerAddress;
    this.registryAddress = options.registryAddress;
    // RDA-SDK-01: fail-closed on public chains. A missing address throws
    // an error so the robot never signs an intent with a dummy hook/USDG.
    // On Anvil/testnet, the dummy fallback is kept for local development.
    this.hookAddress = options.hookAddress ?? resolveMachineAddress(options.chainId, "HephHook");
    this.usdgAddress = options.usdgAddress ?? resolveMachineAddress(options.chainId, "USDG");
    this.chainId = options.chainId;
    this.publicClient = options.publicClient;
  }

  /**
   * Gets the machine session key address from the keystore module.
   */
  async getSigner(): Promise<Address> {
    return this.keyStore.getAddress();
  }

  /**
   * Computes the estimated swap output and the HEPH dynamic tier fee.
   * Bronze: 0.30% LP + 0.05% Protocol
   * Silver: 0.15% LP + 0.05% Protocol
   * Gold:   0.05% LP + 0.05% Protocol
   */
  async quoteSwap(params: SwapQuoteParams): Promise<SwapQuote> {
    let tier = 0; // Default Bronze
    if (this.publicClient) {
      try {
        tier = (await this.publicClient.readContract({
          address: this.registryAddress,
          abi: machineRegistryAbi,
          functionName: "tierOf",
          args: [this.machineId],
        })) as number;
      } catch {
        tier = 0;
      }
    }

    let lpFeeBps = FEE_BRONZE;
    if (tier === 1) lpFeeBps = FEE_SILVER;
    if (tier === 2) lpFeeBps = FEE_GOLD;

    const lpFee = (params.amountIn * lpFeeBps) / 1_000_000n;
    const protocolFee = (params.amountIn * PROTOCOL_FEE) / 1_000_000n;
    const amountOut =
      params.amountIn > lpFee + protocolFee ? params.amountIn - lpFee - protocolFee : 0n;

    return {
      amountIn: params.amountIn,
      amountOut,
      lpFee,
      protocolFee,
      estimatedTier: tier,
    };
  }

  /**
   * Prepares and signs the EIP-712 SwapIntent with the session key in the TPM/keystore,
   * and packs hookData ready to be forwarded to the Uniswap v4 HephRouter.
   */
  async prepareSwap(params: SwapParams): Promise<SwapPrepared> {
    if (params.minAmountOut <= 0n) {
      throw new Error("minAmountOut must be greater than 0 for slippage protection (SEC-ECO-04).");
    }

    const tokenOut = params.tokenOut ?? this.usdgAddress;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + (params.deadlineSeconds ?? 300));
    const nonce = params.nonce ?? getMonotonicNonce();

    // Build the canonical PoolKey if not supplied
    const poolKey = params.poolKey ?? {
      currency0: params.tokenIn.toLowerCase() < tokenOut.toLowerCase() ? params.tokenIn : tokenOut,
      currency1: params.tokenIn.toLowerCase() < tokenOut.toLowerCase() ? tokenOut : params.tokenIn,
      fee: 0x800000, // DYNAMIC_FEE_FLAG in Uniswap v4
      tickSpacing: 60,
      hooks: this.hookAddress,
    };

    const poolId = computePoolId(poolKey);
    const zeroForOne =
      params.zeroForOne !== undefined
        ? params.zeroForOne
        : poolKey.currency0.toLowerCase() === params.tokenIn.toLowerCase();

    const intent = {
      machineId: this.machineId,
      poolId,
      tokenIn: params.tokenIn,
      tokenOut,
      amountIn: params.amountIn,
      minAmountOut: params.minAmountOut,
      nonce,
      deadline,
      chainId: this.chainId,
    };

    // Sign EIP-712 with the domain verifyingContract = hookAddress
    const signature = await this.keyStore.signTypedData({
      domain: getHephDomain(this.hookAddress, this.chainId),
      types: SWAP_INTENT_TYPES,
      primaryType: "SwapIntent",
      message: intent,
    });

    if (!signature) {
      throw new Error("Failed to sign swap intent with keystore.");
    }

    const hookData = encodeHookData(intent, signature);

    const swapRequest = {
      key: poolKey,
      zeroForOne,
      amountIn: params.amountIn,
      minAmountOut: params.minAmountOut,
      hookData,
    };

    return {
      intent,
      signature,
      hookData,
      swapRequest,
    };
  }

  /**
   * Runs the swap end to end:
   * Prepares the signed SwapIntent, and if `walletClient` is provided,
   * emits the swap transaction to the on-chain HephRouter.
   */
  async swap(params: SwapParams, walletClient?: WalletClient): Promise<SwapResult> {
    const prepared = await this.prepareSwap(params);

    let txHash: Hash | undefined;
    if (walletClient) {
      const client = walletClient as unknown as {
        writeContract: (args: Record<string, unknown>) => Promise<Hash>;
      };
      txHash = await client.writeContract({
        address: this.routerAddress,
        abi: hephRouterAbi,
        functionName: "swap",
        args: [
          {
            key: prepared.swapRequest.key,
            zeroForOne: prepared.swapRequest.zeroForOne,
            amountIn: prepared.swapRequest.amountIn,
            minAmountOut: prepared.swapRequest.minAmountOut,
            hookData: prepared.swapRequest.hookData,
          },
        ],
      });
    }

    return {
      txHash,
      amountIn: params.amountIn,
      amountOut: params.minAmountOut,
      prepared,
    };
  }

  /**
   * Pays for a service through the HTTP 402 Facilitator protocol.
   * Signs the EIP-712 Payment402Intent and contacts the Facilitator if a URL is available.
   */
  async pay(params: Payment402Params): Promise<Payment402Result> {
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);
    const nonce = getMonotonicNonce();

    const paymentIntent = {
      machineId: this.machineId,
      resource: params.url,
      amountUsdg: params.maxAmount,
      nonce,
      deadline,
    };

    const signature = await this.keyStore.signTypedData({
      domain: getHephFacilitatorDomain(this.routerAddress, this.chainId),
      types: PAYMENT_402_TYPES,
      primaryType: "Payment402Intent",
      message: paymentIntent,
    });

    const base = { resource: params.url, amountUsdg: params.maxAmount };

    // Simulation must be explicit and given a status distinct from "settled" (SEC-FIX-04, client side).
    if (params.dryRun) {
      return { status: "simulated", ...base, signature };
    }

    if (!params.facilitatorUrl) {
      return {
        status: "failed",
        ...base,
        error:
          "facilitatorUrl is required for real settlement. Use dryRun: true to simulate without paying.",
      };
    }

    try {
      const response = await fetch(`${params.facilitatorUrl}/v1/settle`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          intent: {
            ...paymentIntent,
            amountUsdg: paymentIntent.amountUsdg.toString(),
            nonce: paymentIntent.nonce.toString(),
            deadline: paymentIntent.deadline.toString(),
          },
          signature,
          rail: "erc4337-paymaster",
          machineAccount: this.account,
          ...(params.merchantAddress ? { merchantAddress: params.merchantAddress } : {}),
        }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        status?: string;
        txHash?: Hash;
        accessToken?: string;
        mock?: boolean;
        code?: string;
        error?: string;
      };

      if (!response.ok) {
        return {
          status: "failed",
          ...base,
          error: `Facilitator returned HTTP ${response.status}${data.code ? ` (${data.code})` : ""}${
            data.error ? `: ${data.error}` : ""
          }`,
        };
      }

      if (data.status !== "settled" || !data.txHash || !data.accessToken) {
        return {
          status: "failed",
          ...base,
          error:
            "Invalid Facilitator response: status settled, txHash, and accessToken are required.",
        };
      }

      if (data.mock && !params.allowMock) {
        return {
          status: "failed",
          ...base,
          error:
            "The Facilitator is in mock mode (not a real settlement). Use allowMock: true only for dev/test.",
        };
      }

      return {
        status: "settled",
        ...base,
        txHash: data.txHash,
        accessToken: data.accessToken,
        ...(data.mock ? { mock: true } : {}),
      };
    } catch (err) {
      return {
        status: "failed",
        ...base,
        error: err instanceof Error ? err.message : "Failed to reach facilitator",
      };
    }
  }

  /**
   * Fetches the machine profile data from the on-chain MachineRegistry.
   */
  async getInfo(): Promise<MachineInfo | null> {
    if (!this.publicClient) return null;

    try {
      const data = (await this.publicClient.readContract({
        address: this.registryAddress,
        abi: machineRegistryAbi,
        functionName: "getMachine",
        args: [this.machineId],
      })) as {
        account: Address;
        operator: Address;
        signer: Address;
        attestationHash: Hash;
        registeredAt: bigint;
        lastActiveAt: bigint;
        lastViolationAt: bigint;
        attestationValid: boolean;
        frozen: boolean;
      };

      const tier = (await this.publicClient.readContract({
        address: this.registryAddress,
        abi: machineRegistryAbi,
        functionName: "tierOf",
        args: [this.machineId],
      })) as number;

      return {
        machineId: this.machineId,
        account: data.account,
        operator: data.operator,
        signer: data.signer,
        attestationHash: data.attestationHash,
        tier,
        frozen: data.frozen,
        registeredAt: Number(data.registeredAt),
        lastActiveAt: Number(data.lastActiveAt),
        lastViolationAt: Number(data.lastViolationAt),
        attestationValid: data.attestationValid,
      };
    } catch {
      return null;
    }
  }

  /**
   * Checks whether the machine or fleet is frozen (kill switch).
   */
  async isFrozen(): Promise<boolean> {
    if (!this.publicClient) return false;

    try {
      return (await this.publicClient.readContract({
        address: this.registryAddress,
        abi: machineRegistryAbi,
        functionName: "isFrozen",
        args: [this.machineId],
      })) as boolean;
    } catch {
      return false;
    }
  }

  /**
   * Builds transaction calldata for the operator to change this machine's Talos Policy.
   */
  buildSetPolicyTx(policy: MachinePolicy) {
    const spendPolicy = {
      maxUsdgOutPerSwap: policy.maxUsdgOutPerSwap,
      dailyUsdgOutCap: policy.dailyUsdgOutCap,
      enabled: policy.enabled,
    };

    const data = encodeFunctionData({
      abi: machineRegistryAbi,
      functionName: "setPolicy",
      args: [this.machineId, spendPolicy],
    });

    return {
      to: this.registryAddress,
      data,
      value: 0n,
    };
  }

  /**
   * Builds transaction calldata to freeze the machine (kill switch).
   */
  buildFreezeTx() {
    return {
      to: this.registryAddress,
      data: encodeFunctionData({
        abi: machineRegistryAbi,
        functionName: "freezeMachine",
        args: [this.machineId],
      }),
      value: 0n,
    };
  }

  /**
   * Builds transaction calldata to unfreeze the machine.
   */
  buildUnfreezeTx() {
    return {
      to: this.registryAddress,
      data: encodeFunctionData({
        abi: machineRegistryAbi,
        functionName: "unfreezeMachine",
        args: [this.machineId],
      }),
      value: 0n,
    };
  }

  /**
   * Builds transaction calldata to set the machine's SurplusSweeper configuration.
   */
  buildSetSweepConfigTx(
    sweeperAddress: Address,
    config: {
      token?: Address;
      reserveThreshold: bigint;
      destination: Address;
      enabled?: boolean;
    },
  ) {
    const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;
    return {
      to: sweeperAddress,
      data: encodeFunctionData({
        abi: surplusSweeperAbi,
        functionName: "setMachineConfig",
        args: [
          this.machineId,
          config.token ?? ZERO_ADDRESS,
          config.reserveThreshold,
          config.destination,
          config.enabled ?? true,
        ],
      }),
      value: 0n,
    };
  }

  /**
   * Builds transaction calldata to execute a sweep on this machine.
   */
  buildSweepTx(sweeperAddress: Address) {
    return {
      to: sweeperAddress,
      data: encodeFunctionData({
        abi: surplusSweeperAbi,
        functionName: "sweep",
        args: [this.machineId],
      }),
      value: 0n,
    };
  }

  /**
   * Builds transaction calldata to approve the SurplusSweeper to pull the token balance.
   */
  buildApproveSweeperTx(tokenAddress: Address, sweeperAddress: Address, amount?: bigint) {
    const MAX_UINT256 = 2n ** 256n - 1n;
    const erc20ApproveAbi = [
      {
        type: "function",
        name: "approve",
        inputs: [
          { name: "spender", type: "address" },
          { name: "value", type: "uint256" },
        ],
        outputs: [{ name: "", type: "bool" }],
        stateMutability: "nonpayable",
      },
    ] as const;

    return {
      to: tokenAddress,
      data: encodeFunctionData({
        abi: erc20ApproveAbi,
        functionName: "approve",
        args: [sweeperAddress, amount ?? MAX_UINT256],
      }),
      value: 0n,
    };
  }
}
