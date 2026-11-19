import {
  type Address,
  type Hash,
  type Hex,
  createPublicClient,
  encodeAbiParameters,
  encodeFunctionData,
  http,
  keccak256,
  toBytes,
  type PublicClient,
} from "viem";
import { robinhood, robinhoodTestnet } from "@heph/shared/chains";
import { machineRegistryAbi, hephAccountFactoryAbi } from "@heph/shared/contracts";
import { createKeyStore, type IKeyStore } from "./keystore/index.js";
import { MachineClient } from "./machine.js";
import type {
  AttestationData,
  ForgeConfig,
  MachineOnboardParams,
  MachinePolicy,
  MachineRegistrationPayload,
} from "./types/index.js";
import { computePoolId } from "./utils/eip712.js";
import { randomAccountSalt } from "./utils/account.js";
import { verifyAccountOperator, type RegistrationStatus } from "./registration-guard.js";

/**
 * Computes the canonical machineId: keccak256(abi.encode(operator, account))
 */
export function computeMachineId(operator: Address, account: Address): Hash {
  return keccak256(
    encodeAbiParameters([{ type: "address" }, { type: "address" }], [operator, account]),
  );
}

/**
 * Computes the hash of the hardware attestation
 */
export function computeAttestationHash(attestation?: AttestationData): Hash {
  if (!attestation) {
    return "0x0000000000000000000000000000000000000000000000000000000000000000";
  }
  return keccak256(
    encodeAbiParameters(
      [{ type: "string" }, { type: "bytes" }, { type: "bytes32" }, { type: "uint64" }],
      [
        attestation.algorithm,
        attestation.quote,
        attestation.firmwareHash,
        BigInt(attestation.timestamp),
      ],
    ),
  );
}

export class Forge {
  readonly config: ForgeConfig;
  readonly keyStore: IKeyStore;
  readonly chainId: bigint;
  readonly publicClient?: PublicClient;

  private constructor(config: ForgeConfig, keyStore: IKeyStore) {
    this.config = config;
    this.keyStore = keyStore;
    // Chain ID from the SSOT (@heph/shared/chains). Previously mainnet wrongly became 1 (Ethereum), so
    // intents were rejected by the hook (InvalidChainId) and the Facilitator (different EIP-712 domain).
    const chainByName = { robinhoodTestnet, robinhood } as const;
    const selected = chainByName[config.chain as keyof typeof chainByName];
    if (!selected) {
      throw new Error(`Unsupported chain: "${String(config.chain)}"`);
    }
    this.chainId = BigInt(selected.id);

    if (config.rpcUrl) {
      this.publicClient = createPublicClient({
        chain: config.chain === "robinhoodTestnet" ? robinhoodTestnet : robinhood,
        transport: http(config.rpcUrl),
      });
    }
  }

  /**
   * Connects the SDK to the network and the selected keystore module.
   */
  static async connect(config: ForgeConfig): Promise<Forge> {
    const keyStore = createKeyStore(config.keyStore);
    return new Forge(config, keyStore);
  }

  /**
   * Machine management module (Golden Maidens).
   */
  get machines() {
    return {
      /**
       * Prepares a new machine client with a deterministic identity.
       */
      create: async (params: MachineOnboardParams): Promise<MachineClient> => {
        const signerAddress = await this.keyStore.getAddress();

        // Determine the machine account address:
        // If not given explicitly, use the account predicted from the factory.
        // SEC-FIX-01: the default salt is RANDOM 256-bit (not 0) so the address cannot be guessed and
        // registered first by someone else. Keep `machine.salt` if the address needs to be recomputed.
        let accountAddress = params.account;
        let usedSalt: bigint | undefined;
        if (!accountAddress) {
          if (this.config.factoryAddress && this.publicClient) {
            const salt = params.salt ?? randomAccountSalt();
            try {
              const validUntil = 0; // unlimited
              const validAfter = 0;
              accountAddress = (await this.publicClient.readContract({
                address: this.config.factoryAddress,
                abi: hephAccountFactoryAbi,
                functionName: "getAddress",
                args: [params.operator, signerAddress, validUntil, validAfter, salt],
              })) as Address;
              usedSalt = salt;
            } catch {
              // Prediction failed (RPC/Factory not active yet): handled fail-closed below.
            }
          }

          if (!accountAddress) {
            // The signer address is publicly known: using it as the account allows it to be registered first
            // by someone else. Only allowed outside production (dev/test).
            if (typeof process !== "undefined" && process.env.NODE_ENV === "production") {
              throw new Error(
                "The Machine Account address cannot be predicted from the factory (factoryAddress/RPC unavailable). " +
                  "In production, provide an explicit `account` or configure factoryAddress and rpcUrl (SEC-FIX-01).",
              );
            }
            accountAddress = signerAddress;
          }
        }

        const machineId = computeMachineId(params.operator, accountAddress);

        return new MachineClient({
          machineId,
          name: params.name,
          operator: params.operator,
          account: accountAddress,
          salt: usedSalt,
          keyStore: this.keyStore,
          routerAddress: this.config.routerAddress,
          registryAddress: this.config.registryAddress,
          hookAddress: this.config.hookAddress,
          usdgAddress: this.config.usdgAddress,
          chainId: this.chainId,
          publicClient: this.publicClient,
        });
      },

      /**
       * Verifies that `account` is not claimed by another operator in MachineRegistry (SEC-FIX-01).
       * Call BEFORE funding the account (paymaster credit deposit, USDG transfer).
       * Throws `AccountClaimedError` if registered by another operator.
       */
      verifyRegistration: async (payload: {
        account: Address;
        operator: Address;
      }): Promise<RegistrationStatus> => {
        if (!this.publicClient || !this.config.registryAddress) {
          throw new Error(
            "verifyRegistration requires rpcUrl and registryAddress in the Forge configuration.",
          );
        }
        return verifyAccountOperator({
          publicClient: this.publicClient,
          registryAddress: this.config.registryAddress,
          account: payload.account,
          expectedOperator: payload.operator,
        });
      },

      /**
       * Builds the payload and transaction calldata for the operator to register
       * the machine on-chain in MachineRegistry.
       */
      buildRegistrationTx: (payload: {
        account: Address;
        signer: Address;
        attestationHash?: Hash;
        policy?: MachinePolicy;
      }) => {
        const attestationHash =
          payload.attestationHash ??
          "0x0000000000000000000000000000000000000000000000000000000000000000";

        const spendPolicy = {
          maxUsdgOutPerSwap: payload.policy?.maxUsdgOutPerSwap ?? 10_000_000n, // $10 USDG (6 decimals)
          dailyUsdgOutCap: payload.policy?.dailyUsdgOutCap ?? 50_000_000n, // $50 USDG
          enabled: payload.policy?.enabled ?? true,
        };

        const calldata = encodeFunctionData({
          abi: machineRegistryAbi,
          functionName: "registerMachine",
          args: [payload.account, payload.signer, attestationHash, spendPolicy],
        });

        return {
          to: this.config.registryAddress ?? "0x0000000000000000000000000000000000000000",
          data: calldata,
          value: 0n,
        };
      },

      /**
       * Gets the MachineClient instance for an already registered machine.
       */
      get: async (
        machineId: Hash,
        options: {
          name?: string;
          operator: Address;
          account: Address;
        },
      ): Promise<MachineClient> => {
        return new MachineClient({
          machineId,
          name: options.name ?? `machine-${machineId.slice(0, 8)}`,
          operator: options.operator,
          account: options.account,
          keyStore: this.keyStore,
          routerAddress: this.config.routerAddress,
          registryAddress: this.config.registryAddress,
          hookAddress: this.config.hookAddress,
          usdgAddress: this.config.usdgAddress,
          chainId: this.chainId,
          publicClient: this.publicClient,
        });
      },
    };
  }

  /**
   * Collects the hardware attestation proof (TPM quote / secure element).
   */
  get attestation() {
    return {
      collect: async (): Promise<AttestationData | undefined> => {
        if (this.keyStore.collectAttestation) {
          return this.keyStore.collectAttestation();
        }
        return undefined;
      },
      hash: (attestation?: AttestationData): Hash => {
        return computeAttestationHash(attestation);
      },
    };
  }
}
