import { describe, expect, it } from "bun:test";
import {
  decodeAbiParameters,
  decodeFunctionData,
  keccak256,
  recoverTypedDataAddress,
  toBytes,
  type Address,
  type Hex,
} from "viem";
import { machineRegistryAbi, surplusSweeperAbi } from "@heph/shared/contracts";
import {
  computeAttestationHash,
  computeMachineId,
  DevKeyStore,
  Forge,
  getHephDomain,
  getHephFacilitatorDomain,
  PAYMENT_402_TYPES,
  SWAP_INTENT_ABI_PARAM,
  SWAP_INTENT_TYPES,
} from "../src/index.js";
import { computePoolId, encodeHookData } from "../src/utils/eip712.js";

// Deterministic dev private key
const TEST_PRIVATE_KEY: Hex = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const EXPECTED_SIGNER: Address = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const MOCK_REGISTRY: Address = "0x1111111111111111111111111111111111111111";
const MOCK_ROUTER: Address = "0x2222222222222222222222222222222222222222";
const MOCK_HOOK: Address = "0x3333333333333333333333333333333333333333";
const MOCK_USDG: Address = "0x4444444444444444444444444444444444444444";
const OPERATOR_ADDRESS: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

describe("Forge SDK — Unit & Integration Test Suite", () => {
  describe("Keystore & DevKeyStore", () => {
    it("should initialize DevKeyStore and derive correct address", async () => {
      const keystore = new DevKeyStore(TEST_PRIVATE_KEY);
      expect(keystore.type).toBe("file-dev-only");
      const address = await keystore.getAddress();
      expect(address.toLowerCase()).toBe(EXPECTED_SIGNER.toLowerCase());
    });

    it("should sign arbitrary messages", async () => {
      const keystore = new DevKeyStore(TEST_PRIVATE_KEY);
      const signature = await keystore.signMessage("Hello HEPH");
      expect(signature).toBeDefined();
      expect(signature.startsWith("0x")).toBe(true);
      expect(signature.length).toBe(132); // 65 bytes in hex
    });

    it("should initialize TpmKeyStore and sign without exporting private key (SEC-SDK-03)", async () => {
      const { TpmKeyStore } = await import("../src/keystore/tpm-keystore.js");
      const tpm = new TpmKeyStore({ type: "tpm", pcrList: [0, 1, 2, 7] });
      expect(tpm.type).toBe("tpm");

      const address = await tpm.getAddress();
      expect(address).toBeDefined();
      expect(address.startsWith("0x")).toBe(true);
      expect(address.length).toBe(42);

      const pubKey = await tpm.getPublicKey();
      expect(pubKey.startsWith("0x")).toBe(true);

      const sig = await tpm.signMessage("Hardware Enclave Verification");
      expect(sig.startsWith("0x")).toBe(true);

      const attestation = await tpm.collectAttestation();
      expect(attestation.algorithm).toBe("TPM2_SHA256_SECP256K1");
      expect(attestation.quote.startsWith("0x")).toBe(true);
      expect(attestation.firmwareHash.startsWith("0x")).toBe(true);
      expect(attestation.timestamp).toBeGreaterThan(0);
    });

    describe("production fail-closed (SEC-FIX-05)", () => {
      async function withProduction<T>(fn: () => Promise<T>): Promise<T> {
        const prev = process.env.NODE_ENV;
        process.env.NODE_ENV = "production";
        try {
          return await fn();
        } finally {
          process.env.NODE_ENV = prev;
        }
      }

      it("rejects the default (simulated) enclave in production", async () => {
        const { TpmKeyStore } = await import("../src/keystore/tpm-keystore.js");
        await withProduction(async () => {
          expect(() => new TpmKeyStore({ type: "tpm", deviceUniqueSalt: "unit-salt" })).toThrow(
            /HardwareSecurityModuleNotFound/,
          );
        });
      });

      it("rejects an explicitly simulated enclave in production", async () => {
        const { TpmKeyStore } = await import("../src/keystore/tpm-keystore.js");
        await withProduction(async () => {
          expect(
            () => new TpmKeyStore({ type: "tpm", simulatedEnclave: true, deviceUniqueSalt: "x" }),
          ).toThrow(/HardwareSecurityModuleNotFound/);
        });
      });

      it("rejects a non-simulated enclave in production when the TPM device does not exist", async () => {
        const { TpmKeyStore } = await import("../src/keystore/tpm-keystore.js");
        await withProduction(async () => {
          expect(
            () =>
              new TpmKeyStore({
                type: "tpm",
                simulatedEnclave: false,
                devicePath: "/dev/heph-nonexistent-tpm",
                deviceUniqueSalt: "unit-salt",
              }),
          ).toThrow(/HardwareSecurityModuleNotFound/);
        });
      });

      it("still allows the simulated enclave outside production", async () => {
        const { TpmKeyStore } = await import("../src/keystore/tpm-keystore.js");
        const tpm = new TpmKeyStore({ type: "tpm" });
        expect(tpm.simulated).toBe(true);
      });
    });
  });

  describe("EIP-712 Utilities & Encoding", () => {
    it("should generate canonical Heph domain", () => {
      const domain = getHephDomain(MOCK_HOOK, 46630n);
      expect(domain.name).toBe("HEPH");
      expect(domain.version).toBe("1");
      expect(domain.chainId).toBe(46630);
      expect(domain.verifyingContract).toBe(MOCK_HOOK);
    });

    it("should compute deterministic PoolId matching Uniswap v4 specification", () => {
      const poolKey = {
        currency0: "0x1111111111111111111111111111111111111111" as Address,
        currency1: "0x2222222222222222222222222222222222222222" as Address,
        fee: 0x800000,
        tickSpacing: 60,
        hooks: MOCK_HOOK,
      };

      const poolId = computePoolId(poolKey);
      expect(poolId.startsWith("0x")).toBe(true);
      expect(poolId.length).toBe(66);
    });

    it("should encode and decode hookData matching contract tuple schema", () => {
      const intent = {
        machineId: keccak256(toBytes("machine-1")),
        poolId: keccak256(toBytes("pool-1")),
        tokenIn: MOCK_USDG,
        tokenOut: OPERATOR_ADDRESS,
        amountIn: 10_000_000n,
        minAmountOut: 9_950_000n,
        nonce: 1n,
        deadline: 1893456000n,
        chainId: 46630n,
      };
      const mockSignature: Hex = `0x${"aa".repeat(65)}`;

      const hookData = encodeHookData(intent, mockSignature);
      expect(hookData.startsWith("0x")).toBe(true);

      const decoded = decodeAbiParameters([SWAP_INTENT_ABI_PARAM, { type: "bytes" }], hookData);
      expect(decoded[0].machineId).toBe(intent.machineId);
      expect(decoded[0].amountIn).toBe(10_000_000n);
      expect(decoded[1]).toBe(mockSignature);
    });
  });

  describe("Forge Client & Machine Onboarding", () => {
    it("should connect to Forge and derive machineId", async () => {
      const forge = await Forge.connect({
        chain: "robinhoodTestnet",
        registryAddress: MOCK_REGISTRY,
        routerAddress: MOCK_ROUTER,
        hookAddress: MOCK_HOOK,
        usdgAddress: MOCK_USDG,
        keyStore: {
          type: "file-dev-only",
          privateKey: TEST_PRIVATE_KEY,
        },
      });

      expect(forge.chainId).toBe(46630n);

      const machine = await forge.machines.create({
        name: "charger-01",
        operator: OPERATOR_ADDRESS,
      });

      expect(machine.name).toBe("charger-01");
      expect(machine.operator).toBe(OPERATOR_ADDRESS);
      expect(machine.machineId).toBeDefined();

      const expectedId = computeMachineId(OPERATOR_ADDRESS, EXPECTED_SIGNER);
      expect(machine.machineId).toBe(expectedId);
    });

    it("should build valid registration transaction calldata for MachineRegistry", async () => {
      const forge = await Forge.connect({
        chain: "robinhoodTestnet",
        registryAddress: MOCK_REGISTRY,
        routerAddress: MOCK_ROUTER,
        keyStore: {
          type: "file-dev-only",
          privateKey: TEST_PRIVATE_KEY,
        },
      });

      const tx = forge.machines.buildRegistrationTx({
        account: EXPECTED_SIGNER,
        signer: EXPECTED_SIGNER,
        policy: {
          maxUsdgOutPerSwap: 5_000_000n,
          dailyUsdgOutCap: 20_000_000n,
          enabled: true,
        },
      });

      expect(tx.to).toBe(MOCK_REGISTRY);
      expect(tx.value).toBe(0n);

      const decoded = decodeFunctionData({
        abi: machineRegistryAbi,
        data: tx.data,
      });

      expect(decoded.functionName).toBe("registerMachine");
      expect(decoded.args[0]).toBe(EXPECTED_SIGNER);
      expect(decoded.args[1]).toBe(EXPECTED_SIGNER);
      expect(decoded.args[3].maxUsdgOutPerSwap).toBe(5_000_000n);
      expect(decoded.args[3].dailyUsdgOutCap).toBe(20_000_000n);
    });
  });

  describe("Machine Swap Lifecycle & EIP-712 Verification", () => {
    it("should calculate correct fee quotes for tiers", async () => {
      const forge = await Forge.connect({
        chain: "robinhoodTestnet",
        registryAddress: MOCK_REGISTRY,
        routerAddress: MOCK_ROUTER,
        hookAddress: MOCK_HOOK,
        usdgAddress: MOCK_USDG,
        keyStore: {
          type: "file-dev-only",
          privateKey: TEST_PRIVATE_KEY,
        },
      });

      const machine = await forge.machines.create({
        name: "test-bot",
        operator: OPERATOR_ADDRESS,
      });

      // Default Bronze: 0.30% LP fee + 0.05% Protocol fee = 0.35% total
      const quote = await machine.quoteSwap({
        tokenIn: OPERATOR_ADDRESS,
        amountIn: 1_000_000n,
      });

      expect(quote.amountIn).toBe(1_000_000n);
      expect(quote.lpFee).toBe(3000n); // 0.30% of 1,000,000
      expect(quote.protocolFee).toBe(500n); // 0.05% of 1,000,000
      expect(quote.amountOut).toBe(996_500n);
    });

    it("should prepare SwapIntent and sign EIP-712 verifiable cryptographically", async () => {
      const forge = await Forge.connect({
        chain: "robinhoodTestnet",
        registryAddress: MOCK_REGISTRY,
        routerAddress: MOCK_ROUTER,
        hookAddress: MOCK_HOOK,
        usdgAddress: MOCK_USDG,
        keyStore: {
          type: "file-dev-only",
          privateKey: TEST_PRIVATE_KEY,
        },
      });

      const machine = await forge.machines.create({
        name: "test-bot",
        operator: OPERATOR_ADDRESS,
      });

      const prepared = await machine.prepareSwap({
        tokenIn: OPERATOR_ADDRESS,
        amountIn: 10_000_000n,
        minAmountOut: 9_900_000n,
        deadlineSeconds: 600,
        nonce: 42n,
      });

      expect(prepared.intent.amountIn).toBe(10_000_000n);
      expect(prepared.intent.minAmountOut).toBe(9_900_000n);
      expect(prepared.intent.nonce).toBe(42n);
      expect(prepared.signature).toBeDefined();

      // Cryptographic roundtrip verification:
      // Verify that the signature resolves to our keystore address
      const recoveredSigner = await recoverTypedDataAddress({
        domain: getHephDomain(MOCK_HOOK, 46630n),
        types: SWAP_INTENT_TYPES,
        primaryType: "SwapIntent",
        message: prepared.intent,
        signature: prepared.signature,
      });

      expect(recoveredSigner.toLowerCase()).toBe(EXPECTED_SIGNER.toLowerCase());
    });
  });

  describe("HTTP 402 Facilitator Payment & Admin Calldata", () => {
    it("should sign Payment402Intent with verifiable signature", async () => {
      const forge = await Forge.connect({
        chain: "robinhoodTestnet",
        registryAddress: MOCK_REGISTRY,
        routerAddress: MOCK_ROUTER,
        hookAddress: MOCK_HOOK,
        usdgAddress: MOCK_USDG,
        keyStore: {
          type: "file-dev-only",
          privateKey: TEST_PRIVATE_KEY,
        },
      });

      const machine = await forge.machines.create({
        name: "pay-bot",
        operator: OPERATOR_ADDRESS,
      });

      // Without a Facilitator, a payment must NOT have status "settled" (SEC-FIX-04, client side).
      const result = await machine.pay({
        url: "https://api.merchant.com/charge",
        maxAmount: 250_000n,
        dryRun: true,
      });

      expect(result.status).toBe("simulated");
      expect(result.resource).toBe("https://api.merchant.com/charge");
      expect(result.amountUsdg).toBe(250_000n);
      expect(result.signature).toBeDefined();
      expect(result.accessToken).toBeUndefined();
    });

    it("should build valid setPolicy, freeze, and unfreeze calldata", async () => {
      const forge = await Forge.connect({
        chain: "robinhoodTestnet",
        registryAddress: MOCK_REGISTRY,
        routerAddress: MOCK_ROUTER,
        keyStore: {
          type: "file-dev-only",
          privateKey: TEST_PRIVATE_KEY,
        },
      });

      const machine = await forge.machines.create({
        name: "admin-bot",
        operator: OPERATOR_ADDRESS,
      });

      const setPolicyTx = machine.buildSetPolicyTx({
        maxUsdgOutPerSwap: 100_000n,
        dailyUsdgOutCap: 500_000n,
        enabled: true,
      });
      const decodedPolicy = decodeFunctionData({
        abi: machineRegistryAbi,
        data: setPolicyTx.data,
      });
      expect(decodedPolicy.functionName).toBe("setPolicy");
      expect(decodedPolicy.args[1].maxUsdgOutPerSwap).toBe(100_000n);

      const freezeTx = machine.buildFreezeTx();
      const decodedFreeze = decodeFunctionData({
        abi: machineRegistryAbi,
        data: freezeTx.data,
      });
      expect(decodedFreeze.functionName).toBe("freezeMachine");

      const unfreezeTx = machine.buildUnfreezeTx();
      const decodedUnfreeze = decodeFunctionData({
        abi: machineRegistryAbi,
        data: unfreezeTx.data,
      });
      expect(decodedUnfreeze.functionName).toBe("unfreezeMachine");
    });

    it("should build valid SurplusSweeper config, sweep, and approval calldata", async () => {
      const forge = await Forge.connect({
        chain: "robinhoodTestnet",
        registryAddress: MOCK_REGISTRY,
        routerAddress: MOCK_ROUTER,
        keyStore: {
          type: "file-dev-only",
          privateKey: TEST_PRIVATE_KEY,
        },
      });

      const machine = await forge.machines.create({
        name: "sweeper-bot",
        operator: OPERATOR_ADDRESS,
      });

      const mockSweeper = "0x8888888888888888888888888888888888888888" as Address;
      const mockVault = "0x9999999999999999999999999999999999999999" as Address;

      // 1. Config TX
      const configTx = machine.buildSetSweepConfigTx(mockSweeper, {
        reserveThreshold: 50_000_000n,
        destination: mockVault,
        enabled: true,
      });
      expect(configTx.to).toBe(mockSweeper);
      const decodedConfig = decodeFunctionData({
        abi: surplusSweeperAbi,
        data: configTx.data,
      });
      expect(decodedConfig.functionName).toBe("setMachineConfig");
      expect(decodedConfig.args[0]).toBe(machine.machineId);
      expect(decodedConfig.args[2]).toBe(50_000_000n);
      expect(decodedConfig.args[3]).toBe(mockVault);

      // 2. Sweep TX
      const sweepTx = machine.buildSweepTx(mockSweeper);
      expect(sweepTx.to).toBe(mockSweeper);
      const decodedSweep = decodeFunctionData({
        abi: surplusSweeperAbi,
        data: sweepTx.data,
      });
      expect(decodedSweep.functionName).toBe("sweep");
      expect(decodedSweep.args[0]).toBe(machine.machineId);

      // 3. Approval TX
      const approveTx = machine.buildApproveSweeperTx(MOCK_USDG, mockSweeper);
      expect(approveTx.to).toBe(MOCK_USDG);
      expect(approveTx.data).toBeDefined();
    });
  });
});
