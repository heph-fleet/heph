import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { numberToHex, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { buildHireIntentTypedData } from "../sdk/src/index.js";
import { deliveryFile, hireIntentFile, randomNonce, recoverFromFile } from "./lib/hire-flow";

const ESCROW: Address = "0x00000000000000000000000000000000000000e5";
const h = (byte: string) => `0x${byte.repeat(32)}` as Hex;
const intent = {
  offerId: h("01"),
  buyerMachineId: h("02"),
  priceUsdg: 200_000n,
  jobSpecHash: h("03"),
  expectedResultHash: h("04"),
  nonce: 7n,
  deadline: 1_796_003_600n,
};

describe("hire script helpers", () => {
  it("writes numbers as decimal strings and lists the domain type for cast", () => {
    const file = hireIntentFile(ESCROW, 4663, intent);
    expect(file.types.EIP712Domain.map((f) => f.name)).toEqual([
      "name",
      "version",
      "chainId",
      "verifyingContract",
    ]);
    expect(file.message.priceUsdg).toBe("200000");
    expect(file.message.nonce).toBe("7");
    expect(JSON.stringify(file)).not.toContain("n,");
  });

  it("recovers the signer of an intent, and a different key does not match", async () => {
    const session = privateKeyToAccount(generatePrivateKey());
    const other = privateKeyToAccount(generatePrivateKey());
    const typed = buildHireIntentTypedData(ESCROW, 4663n, intent);
    const signature = await session.signTypedData(typed as never);
    const file = hireIntentFile(ESCROW, 4663, intent);
    expect(await recoverFromFile(file, signature)).toBe(session.address);
    expect(await recoverFromFile(file, signature)).not.toBe(other.address);
  });

  it("recovers the witness of a delivery", async () => {
    const witness = privateKeyToAccount(generatePrivateKey());
    const file = deliveryFile(ESCROW, 4663, { jobId: h("0a"), resultHash: h("0b") });
    const signature = await witness.signTypedData({
      domain: file.domain,
      types: { Delivery: file.types.Delivery },
      primaryType: "Delivery",
      message: file.message,
    } as never);
    expect(await recoverFromFile(file, signature)).toBe(witness.address);
  });

  it("makes a different nonce each time and fits uint256", () => {
    const a = randomNonce();
    expect(a).not.toBe(randomNonce());
    expect(a < 2n ** 256n).toBe(true);
    expect(numberToHex(randomNonce(new Uint8Array(32).fill(1)), { size: 32 })).toBe(
      `0x${"01".repeat(32)}`,
    );
  });

  // The file is what `cast wallet sign --data --from-file` reads, so cast must sign the same digest
  // as viem. Skipped when cast is not installed.
  const hasCast = spawnSync("cast", ["--version"]).status === 0;
  (hasCast ? it : it.skip)("cast signs the file the same way as viem", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hire-flow-"));
    try {
      const key = generatePrivateKey(); // throwaway key made for this test only
      const account = privateKeyToAccount(key);
      const file = hireIntentFile(ESCROW, 4663, intent);
      const path = join(dir, "typed.json");
      writeFileSync(path, JSON.stringify(file));
      const done = spawnSync(
        "cast",
        ["wallet", "sign", "--data", "--from-file", path, "--private-key", key],
        { encoding: "utf8" },
      );
      expect(done.status).toBe(0);
      const signature = done.stdout.trim() as Hex;
      expect(await recoverFromFile(file, signature)).toBe(account.address);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
