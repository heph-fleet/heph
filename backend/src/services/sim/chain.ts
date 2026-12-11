/**
 * On-chain side of the simulator. The backend signs the machine's UserOperation with the
 * session key and submits it to the EntryPoint itself. Every payment goes through
 * HephPaymaster: the machine account does not check the freeze status, the paymaster does.
 */
import {
  concat,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  http,
  keccak256,
  pad,
  parseAbi,
  parseEventLogs,
  toHex,
  type Address,
  type Hash,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { getActiveChain } from "@heph/shared/chains";
import {
  findContractAddress,
  hephAccountAbi,
  hephPaymasterAbi,
  machineRegistryAbi,
  sentinelGuardianModuleAbi,
} from "@heph/shared/contracts";
import type { SimConfig } from "./config";

export const ENTRY_POINT_V07: Address = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";

export const entryPointAbi = parseAbi([
  "struct PackedUserOperation { address sender; uint256 nonce; bytes initCode; bytes callData; bytes32 accountGasLimits; uint256 preVerificationGas; bytes32 gasFees; bytes paymasterAndData; bytes signature; }",
  "function getUserOpHash(PackedUserOperation userOp) view returns (bytes32)",
  "function getNonce(address sender, uint192 key) view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
  "function handleOps(PackedUserOperation[] ops, address beneficiary)",
  "event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)",
  "error FailedOp(uint256 opIndex, string reason)",
  "error FailedOpWithRevert(uint256 opIndex, string reason, bytes inner)",
]);

export type SimRefusal = "FROZEN" | "NO_GAS_CREDIT" | "KEY_REJECTED" | "REJECTED";

export type SimSendResult =
  | { status: "confirmed"; txHash: Hash; gasWei: bigint }
  | { status: "pending"; txHash: Hash }
  | { status: "failed"; txHash: Hash; gasWei: bigint }
  /** Refused during simulation: nothing was broadcast. */
  | { status: "refused"; reason: SimRefusal };

export interface SimChainState {
  frozen: boolean;
  balanceUsdg: bigint;
  chargerBalanceUsdg: bigint;
  gasCreditUsdg: bigint;
}

export interface SimChain {
  readonly account: () => Promise<Address>;
  readonly operator: Address;
  readonly charger: Address;
  readState(): Promise<SimChainState>;
  /** Pays the SIM Charger from the machine account. */
  pay(amountUsdg: bigint): Promise<SimSendResult>;
  /** Simulates a payment without broadcasting it. Null when it would be accepted. */
  refusalFor(amountUsdg: bigint): Promise<SimRefusal | null>;
  freeze(): Promise<SimSendResult>;
  unfreeze(): Promise<SimSendResult>;
  /** Returns charger funds to the machine account. */
  recycle(amountUsdg: bigint): Promise<SimSendResult>;
  /** Gas cost of a transaction sent by another component (the Sentinel freeze). */
  confirm(txHash: Hash): Promise<SimSendResult>;
  /** The result of a transaction sent earlier, or null while it is still unknown. */
  lookup(txHash: Hash): Promise<SimSendResult | null>;
  /** Balances too low to keep the simulator working. Empty when all is well. */
  fundingWarnings(): Promise<string[]>;
  /** Everything that must be set up on-chain. An empty list means ready. */
  setupProblems(): Promise<string[]>;
}

const MACHINE_FROZEN_SELECTOR = keccak256(toHex("MachineFrozen()")).slice(0, 10);
const NO_CREDIT_SELECTOR = keccak256(toHex("InsufficientCredit()")).slice(0, 10);

/** Maps a failed handleOps simulation to a reason; rethrows what is not a refusal. */
export function classifyRefusal(error: unknown): SimRefusal {
  const err = error as { walk?: (fn: (e: unknown) => boolean) => unknown; message?: string };
  const found = err.walk?.((e) => Boolean((e as { data?: unknown }).data)) as
    { data?: { errorName?: string; args?: readonly unknown[] } } | null | undefined;
  const data = found?.data;
  if (data?.errorName !== "FailedOp" && data?.errorName !== "FailedOpWithRevert") throw error;
  const reason = String(data.args?.[1] ?? "");
  const inner = String(data.args?.[2] ?? "").slice(0, 10);
  if (inner === MACHINE_FROZEN_SELECTOR) return "FROZEN";
  if (inner === NO_CREDIT_SELECTOR || reason.startsWith("AA31")) return "NO_GAS_CREDIT";
  if (reason.startsWith("AA22") || reason.startsWith("AA24")) return "KEY_REJECTED";
  return "REJECTED";
}

const pack = (high: bigint, low: bigint): Hex =>
  concat([pad(toHex(high), { size: 16 }), pad(toHex(low), { size: 16 })]);

const GAS = {
  verification: 150_000n,
  call: 120_000n,
  preVerification: 60_000n,
  paymasterVerification: 120_000n,
  paymasterPostOp: 80_000n,
} as const;

const RECEIPT_TIMEOUT_MS = 20_000;
/** About ten freeze transactions or thirty payments left. */
const LOW = {
  walletWei: 50_000_000_000_000n, // 0.00005 ETH
  depositWei: 100_000_000_000_000n, // 0.0001 ETH
  creditUsdg: 300_000n, // 0.30 USDG
} as const;

export function createViemSimChain(config: SimConfig, rpcUrl: string, chainId: number): SimChain {
  const chain = getActiveChain(chainId);
  const transport = http(rpcUrl, { timeout: 12_000, retryCount: 1 });
  const client = createPublicClient({ chain, transport });
  const signer = (key: Hex) => privateKeyToAccount(key);
  const session = signer(config.keys.session);
  const operator = signer(config.keys.operator);
  const relayer = signer(config.keys.relayer);
  const charger = signer(config.keys.charger);
  const sentinel = signer(config.keys.sentinel);
  const wallet = (account: ReturnType<typeof signer>) =>
    createWalletClient({ account, chain, transport });

  const address = (name: string): Address => {
    const found = findContractAddress(chainId, name);
    if (!found) throw new Error(`${name} is not configured for chain ${chainId}`);
    return found;
  };
  const registry = address("MachineRegistry");
  const usdg = address("USDG");
  const paymaster = address("HephPaymaster");
  const module = address("SentinelGuardianModule");

  let machineAccount: Address | null = null;
  async function account(): Promise<Address> {
    if (!machineAccount) {
      const machine = await client.readContract({
        address: registry,
        abi: machineRegistryAbi,
        functionName: "getMachine",
        args: [config.machineId],
      });
      machineAccount = machine.account;
    }
    return machineAccount;
  }

  function settled(txHash: Hash, receipt: TransactionReceipt): SimSendResult {
    const gasWei = receipt.gasUsed * receipt.effectiveGasPrice;
    const [operation] = parseEventLogs({
      abi: entryPointAbi,
      eventName: "UserOperationEvent",
      logs: receipt.logs,
    });
    const ok = receipt.status === "success" && (operation ? operation.args.success : true);
    return { status: ok ? "confirmed" : "failed", txHash, gasWei };
  }

  async function wait(txHash: Hash): Promise<SimSendResult> {
    try {
      const receipt = await client.waitForTransactionReceipt({
        hash: txHash,
        timeout: RECEIPT_TIMEOUT_MS,
      });
      return settled(txHash, receipt);
    } catch {
      // The transaction was broadcast; only its result is unknown yet.
      return { status: "pending", txHash };
    }
  }

  async function buildOperation(amountUsdg: bigint) {
    const sender = await account();
    const [nonce, block] = await Promise.all([
      client.readContract({
        address: ENTRY_POINT_V07,
        abi: entryPointAbi,
        functionName: "getNonce",
        args: [sender, 0n],
      }),
      client.getBlock(),
    ]);
    // Priced from the base fee: the paymaster refuses an operation whose worst-case cost is
    // above its limit, so a generous gas price suggestion must not be doubled.
    const baseFee = block.baseFeePerGas ?? (await client.getGasPrice());
    const priority = baseFee / 10n;
    const maxFee = baseFee * 2n + priority;
    const transfer = encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [charger.address, amountUsdg],
    });
    const operation = {
      sender,
      nonce,
      initCode: "0x" as Hex,
      callData: encodeFunctionData({
        abi: hephAccountAbi,
        functionName: "execute",
        args: [usdg, 0n, transfer],
      }),
      accountGasLimits: pack(GAS.verification, GAS.call),
      preVerificationGas: GAS.preVerification,
      gasFees: pack(priority, maxFee),
      // Never empty: without the paymaster a frozen machine could still pay.
      paymasterAndData: concat([paymaster, pack(GAS.paymasterVerification, GAS.paymasterPostOp)]),
      signature: "0x" as Hex,
    };
    const hash = await client.readContract({
      address: ENTRY_POINT_V07,
      abi: entryPointAbi,
      functionName: "getUserOpHash",
      args: [operation],
    });
    operation.signature = await session.signMessage({ message: { raw: hash } });
    return { operation, maxFee, priority };
  }

  async function simulate(amountUsdg: bigint) {
    const built = await buildOperation(amountUsdg);
    const call = {
      address: ENTRY_POINT_V07,
      abi: entryPointAbi,
      functionName: "handleOps",
      args: [[built.operation], relayer.address],
      account: relayer,
    } as const;
    try {
      const gas = await client.estimateContractGas(call);
      return { ...built, call, gas: (gas * 15n) / 10n + 100_000n, refusal: null };
    } catch (error) {
      return { ...built, call, gas: 0n, refusal: classifyRefusal(error) };
    }
  }

  async function operatorCall(functionName: "freezeMachine" | "unfreezeMachine") {
    const hash = await wallet(operator).writeContract({
      address: registry,
      abi: machineRegistryAbi,
      functionName,
      args: [config.machineId],
    });
    return wait(hash);
  }

  return {
    account,
    operator: operator.address,
    charger: charger.address,

    async readState() {
      const sender = await account();
      const balanceOf = (owner: Address) =>
        client.readContract({
          address: usdg,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [owner],
        });
      const [frozen, balanceUsdg, chargerBalanceUsdg, gasCreditUsdg] = await Promise.all([
        client.readContract({
          address: registry,
          abi: machineRegistryAbi,
          functionName: "isFrozen",
          args: [config.machineId],
        }),
        balanceOf(sender),
        balanceOf(charger.address),
        client.readContract({
          address: paymaster,
          abi: hephPaymasterAbi,
          functionName: "creditOf",
          args: [sender],
        }),
      ]);
      return { frozen, balanceUsdg, chargerBalanceUsdg, gasCreditUsdg };
    },

    async pay(amountUsdg) {
      const op = await simulate(amountUsdg);
      if (op.refusal) return { status: "refused", reason: op.refusal };
      const hash = await wallet(relayer).writeContract({
        ...op.call,
        gas: op.gas,
        maxFeePerGas: op.maxFee,
        maxPriorityFeePerGas: op.priority,
      });
      return wait(hash);
    },

    async refusalFor(amountUsdg) {
      return (await simulate(amountUsdg)).refusal;
    },

    freeze: () => operatorCall("freezeMachine"),
    unfreeze: () => operatorCall("unfreezeMachine"),

    async recycle(amountUsdg) {
      const hash = await wallet(charger).writeContract({
        address: usdg,
        abi: erc20Abi,
        functionName: "transfer",
        args: [await account(), amountUsdg],
      });
      return wait(hash);
    },

    confirm: wait,

    async lookup(txHash) {
      try {
        return settled(txHash, await client.getTransactionReceipt({ hash: txHash }));
      } catch {
        return null;
      }
    },

    async fundingWarnings() {
      const sender = await account();
      const wallets = { operator, relayer, sentinel, charger };
      const [balances, deposit, credit] = await Promise.all([
        Promise.all(Object.values(wallets).map((w) => client.getBalance({ address: w.address }))),
        client.readContract({
          address: ENTRY_POINT_V07,
          abi: entryPointAbi,
          functionName: "balanceOf",
          args: [paymaster],
        }),
        client.readContract({
          address: paymaster,
          abi: hephPaymasterAbi,
          functionName: "creditOf",
          args: [sender],
        }),
      ]);
      const warnings = Object.keys(wallets)
        .filter((_, i) => balances[i] < LOW.walletWei)
        .map((role) => `the ${role} wallet is low on ETH`);
      if (deposit < LOW.depositWei) warnings.push("the paymaster deposit is low on ETH");
      if (credit < LOW.creditUsdg) warnings.push("the robot is low on gas credit");
      return warnings;
    },

    async setupProblems() {
      const problems: string[] = [];
      const machine = await client.readContract({
        address: registry,
        abi: machineRegistryAbi,
        functionName: "getMachine",
        args: [config.machineId],
      });
      const sender = machine.account;
      const read = <T>(functionName: string, args: readonly unknown[] = []) =>
        client.readContract({
          address: sender,
          abi: hephAccountAbi,
          functionName,
          args,
        } as never) as Promise<T>;
      const [owner, key, validUntil, enforced, usdgAllowed] = await Promise.all([
        read<Address>("owner"),
        read<Address>("sessionKey"),
        read<number>("sessionKeyValidUntil"),
        read<boolean>("enforceAllowlist"),
        read<boolean>("isAllowedTarget", [usdg]),
      ]);
      const serverKeys = [session, operator, relayer, charger, sentinel].map((k) => k.address);
      const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

      if (!same(machine.operator, operator.address)) {
        problems.push("SIM_OPERATOR_KEY is not the machine operator");
      }
      if (serverKeys.some((k) => same(k, owner))) {
        problems.push("The account owner must not be a key held by this server");
      }
      if (!same(key, session.address)) problems.push("SIM_SESSION_KEY is not the session key");
      if (Number(validUntil) !== 0 && Number(validUntil) * 1000 < Date.now()) {
        problems.push("The session key has expired");
      }
      if (!enforced || !usdgAllowed) {
        problems.push("The account allowlist must be enforced and include USDG");
      }
      const [guardian, guarded, isSentinel] = await Promise.all([
        client.readContract({
          address: registry,
          abi: machineRegistryAbi,
          functionName: "guardianOf",
          args: [machine.operator],
        }),
        client.readContract({
          address: module,
          abi: sentinelGuardianModuleAbi,
          functionName: "isSentinelGuarded",
          args: [config.machineId],
        }),
        client.readContract({
          address: module,
          abi: sentinelGuardianModuleAbi,
          functionName: "isSentinel",
          args: [sentinel.address],
        }),
      ]);
      if (!same(guardian, module)) problems.push("The Sentinel module is not the guardian");
      if (!guarded) problems.push("The machine is not guarded by Sentinel");
      if (!isSentinel) problems.push("SIM_SENTINEL_KEY is not an authorized Sentinel");
      return problems;
    },
  };
}
