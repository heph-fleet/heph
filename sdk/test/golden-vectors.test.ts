import { describe, expect, it } from "bun:test";
import { hashTypedData, keccak256, toBytes, type Address, type Hex } from "viem";
import {
  Forge,
  PAYMENT_402_TYPES,
  SWAP_INTENT_TYPES,
  getHephDomain,
  getHephFacilitatorDomain,
} from "../src/index.js";
import { computePoolId } from "../src/utils/eip712.js";

/**
 * Cross-language golden vectors.
 *
 * The values below are computed from the CONTRACT DEFINITION (`HephHook.SWAP_INTENT_TYPEHASH`, PoolKey v4) and
 * paired with identical tests in Foundry (`HephRouterAndHook.t.sol`) and Python
 * (`sdk-python/tests/test_forge.py`). If the SDK changes a type (e.g. `uint64 deadline` becomes
 * `uint256`), the produced signature would be rejected by the hook (`InvalidSignature`), and this test fails.
 */
const GOLDEN = {
  typehash: "0x8a810234b39e82ee278c33707f49e8bbcd71c10a63e41787a69b1ff5dacb101e",
  digest: "0x0a7cbf097b7664cf30388c74033d67f587ca1fe859650620f02c3baff7cde710",
  poolId: "0xd2cfca575c78d9a2f24e51b38125bc67c29b841184fd0000e9b58c58681a6ad4",
} as const;

const HOOK: Address = "0x00000000000000000000000000000000000000c0";

const GOLDEN_INTENT = {
  machineId: `0x${"11".repeat(32)}` as Hex,
  poolId: `0x${"22".repeat(32)}` as Hex,
  tokenIn: "0x1111111111111111111111111111111111111111" as Address,
  tokenOut: "0x2222222222222222222222222222222222222222" as Address,
  amountIn: 5_000_000n,
  minAmountOut: 4_950_000n,
  nonce: 12345n,
  deadline: 1_800_000_000n,
  chainId: 4663n,
};

describe("Golden vectors (contract ⇄ TypeScript SDK)", () => {
  it("SwapIntent type string produces the contract SWAP_INTENT_TYPEHASH", () => {
    const typeString = `SwapIntent(${SWAP_INTENT_TYPES.SwapIntent.map((f) => `${f.type} ${f.name}`).join(",")})`;
    expect(keccak256(toBytes(typeString))).toBe(GOLDEN.typehash);
  });

  it("EIP-712 SwapIntent digest from the SDK equals the contract digest", () => {
    const digest = hashTypedData({
      domain: getHephDomain(HOOK, 4663n),
      types: SWAP_INTENT_TYPES,
      primaryType: "SwapIntent",
      message: GOLDEN_INTENT,
    });
    expect(digest).toBe(GOLDEN.digest);
  });

  it("computePoolId with the dynamic fee flag equals the v4 PoolId", () => {
    const poolId = computePoolId({
      currency0: "0x0000000000000000000000000000000000000001",
      currency1: "0x0000000000000000000000000000000000000002",
      fee: 0x800000,
      tickSpacing: 60,
      hooks: HOOK,
    });
    expect(poolId).toBe(GOLDEN.poolId);
  });

  it("Payment402Intent uses a uint64 deadline (aligned with the backend)", () => {
    const deadlineField = PAYMENT_402_TYPES.Payment402Intent.find((f) => f.name === "deadline");
    expect(deadlineField?.type).toBe("uint64");
    expect(getHephFacilitatorDomain(HOOK, 4663n).name).toBe("HEPHFacilitator");
  });
});

describe("Chain ID (SSOT)", () => {
  async function chainIdOf(chain: "robinhood" | "robinhoodTestnet"): Promise<bigint> {
    const forge = await Forge.connect({
      chain,
      keyStore: {
        type: "file-dev-only",
        privateKey: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
      },
      registryAddress: "0x1111111111111111111111111111111111111111",
      routerAddress: "0x2222222222222222222222222222222222222222",
    });
    return forge.chainId;
  }

  it("Robinhood mainnet = 4663 (not 1)", async () => {
    expect(await chainIdOf("robinhood")).toBe(4663n);
  });

  it("testnet Robinhood = 46630", async () => {
    expect(await chainIdOf("robinhoodTestnet")).toBe(46630n);
  });

  it("rejects unknown chain names", async () => {
    await expect(chainIdOf("ethereum" as never)).rejects.toThrow(/Unsupported chain/);
  });
});
