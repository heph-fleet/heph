import { describe, expect, it } from "bun:test";
import { pad, toHex, type Address, type Hex } from "viem";
import {
  AccountClaimedError,
  Forge,
  randomAccountSalt,
  verifyAccountOperator,
} from "../src/index.js";

const TEST_PRIVATE_KEY: Hex = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const SIGNER: Address = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const OPERATOR: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const OTHER_OPERATOR: Address = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
const ACCOUNT: Address = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";
const REGISTRY: Address = "0x1111111111111111111111111111111111111111";
const FACTORY: Address = "0x4444444444444444444444444444444444444444";
const ZERO_ID = `0x${"00".repeat(32)}` as Hex;
const MACHINE_ID = `0x${"ab".repeat(32)}` as Hex;

type ReadArgs = { functionName: string; args?: readonly unknown[] };

/** Fake publicClient: the `machineIdOf`/`getMachine` answers are controlled per test. */
function fakeRegistryClient(opts: { machineId: Hex; operator?: Address }) {
  return {
    readContract: async ({ functionName }: ReadArgs) => {
      if (functionName === "machineIdOf") return opts.machineId;
      if (functionName === "getMachine") return { operator: opts.operator };
      throw new Error(`unexpected call ${functionName}`);
    },
  } as never;
}

/** Fake factory: the predicted address is derived from the salt, so a different salt => a different address. */
function fakeFactoryClient() {
  return {
    readContract: async ({ functionName, args }: ReadArgs) => {
      if (functionName !== "getAddress") throw new Error(`unexpected call ${functionName}`);
      const salt = args?.[4] as bigint;
      return `0x${pad(toHex(salt), { size: 32 }).slice(-40)}` as Address;
    },
  } as never;
}

async function connectWithFactory(): Promise<Forge> {
  const forge = await Forge.connect({
    chain: "robinhoodTestnet",
    registryAddress: REGISTRY,
    routerAddress: "0x2222222222222222222222222222222222222222",
    factoryAddress: FACTORY,
    keyStore: { type: "file-dev-only", privateKey: TEST_PRIVATE_KEY },
  });
  (forge as unknown as { publicClient: unknown }).publicClient = fakeFactoryClient();
  return forge;
}

describe("randomAccountSalt (SEC-FIX-01)", () => {
  it("returns non-zero, 256-bit-range, unique values", () => {
    const seen = new Set<bigint>();
    for (let i = 0; i < 64; i++) {
      const salt = randomAccountSalt();
      expect(salt).toBeGreaterThan(0n);
      expect(salt).toBeLessThan(2n ** 256n);
      seen.add(salt);
    }
    expect(seen.size).toBe(64);
  });

  it("fails closed when no CSPRNG is available", () => {
    const g = globalThis as unknown as { crypto?: unknown };
    const original = g.crypto;
    Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
    try {
      expect(() => randomAccountSalt()).toThrow(/CSPRNG/);
    } finally {
      Object.defineProperty(globalThis, "crypto", { value: original, configurable: true });
    }
  });
});

describe("verifyAccountOperator (SEC-FIX-01)", () => {
  it("reports unregistered accounts", async () => {
    const res = await verifyAccountOperator({
      publicClient: fakeRegistryClient({ machineId: ZERO_ID }),
      registryAddress: REGISTRY,
      account: ACCOUNT,
      expectedOperator: OPERATOR,
    });
    expect(res.status).toBe("unregistered");
  });

  it("accepts accounts registered by the expected operator (case-insensitive)", async () => {
    const res = await verifyAccountOperator({
      publicClient: fakeRegistryClient({
        machineId: MACHINE_ID,
        operator: OPERATOR.toLowerCase() as Address,
      }),
      registryAddress: REGISTRY,
      account: ACCOUNT,
      expectedOperator: OPERATOR,
    });
    expect(res.status).toBe("registered");
    if (res.status === "registered") expect(res.machineId).toBe(MACHINE_ID);
  });

  it("throws AccountClaimedError when another operator registered the account", async () => {
    const promise = verifyAccountOperator({
      publicClient: fakeRegistryClient({ machineId: MACHINE_ID, operator: OTHER_OPERATOR }),
      registryAddress: REGISTRY,
      account: ACCOUNT,
      expectedOperator: OPERATOR,
    });
    await expect(promise).rejects.toBeInstanceOf(AccountClaimedError);
    await expect(promise).rejects.toThrow(/Do not fund/);
  });
});

describe("Forge.machines account derivation (SEC-FIX-01)", () => {
  it("derives a different account on every create() by default (random salt)", async () => {
    const forge = await connectWithFactory();
    const a = await forge.machines.create({ name: "m-a", operator: OPERATOR });
    const b = await forge.machines.create({ name: "m-b", operator: OPERATOR });

    expect(a.salt).toBeDefined();
    expect(b.salt).toBeDefined();
    expect(a.salt).not.toBe(0n);
    expect(a.salt).not.toBe(b.salt);
    expect(a.account).not.toBe(b.account);
  });

  it("honors an explicit salt so the address can be recomputed", async () => {
    const forge = await connectWithFactory();
    const salt = 123456789n;
    const a = await forge.machines.create({ name: "m-a", operator: OPERATOR, salt });
    const b = await forge.machines.create({ name: "m-b", operator: OPERATOR, salt });

    expect(a.salt).toBe(salt);
    expect(a.account).toBe(b.account);
  });

  it("does not predict an account when an explicit account is given", async () => {
    const forge = await connectWithFactory();
    const m = await forge.machines.create({ name: "m", operator: OPERATOR, account: ACCOUNT });
    expect(m.account).toBe(ACCOUNT);
    expect(m.salt).toBeUndefined();
  });

  it("refuses the signer-address fallback in production when the factory is unavailable", async () => {
    const forge = await Forge.connect({
      chain: "robinhoodTestnet",
      registryAddress: REGISTRY,
      routerAddress: "0x2222222222222222222222222222222222222222",
      keyStore: { type: "file-dev-only", privateKey: TEST_PRIVATE_KEY },
    });

    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await expect(forge.machines.create({ name: "m", operator: OPERATOR })).rejects.toThrow(
        /SEC-FIX-01/,
      );
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it("still falls back to the signer address outside production (dev/test)", async () => {
    const forge = await Forge.connect({
      chain: "robinhoodTestnet",
      registryAddress: REGISTRY,
      routerAddress: "0x2222222222222222222222222222222222222222",
      keyStore: { type: "file-dev-only", privateKey: TEST_PRIVATE_KEY },
    });
    const m = await forge.machines.create({ name: "m", operator: OPERATOR });
    expect(m.account).toBe(SIGNER);
  });

  it("verifyRegistration requires rpcUrl and registryAddress", async () => {
    const forge = await Forge.connect({
      chain: "robinhoodTestnet",
      routerAddress: "0x2222222222222222222222222222222222222222",
      keyStore: { type: "file-dev-only", privateKey: TEST_PRIVATE_KEY },
    } as never);
    await expect(
      forge.machines.verifyRegistration({ account: ACCOUNT, operator: OPERATOR }),
    ).rejects.toThrow(/rpcUrl/);
  });
});
