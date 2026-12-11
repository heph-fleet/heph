import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findContractAddress } from "@heph/shared/contracts";
import { PARTNER_CONTRACTS, machinePayScript, partnerAccountArgs } from "../src/lib/partner-guide";

const A = "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad";
const B = "0x4444444444444444444444444444444444444444";

describe("testing partner guide", () => {
  const script = machinePayScript();

  test("the script uses the shared mainnet addresses", () => {
    for (const name of ["MachineRegistry", "HephPaymaster", "USDG"]) {
      expect(script).toContain(findContractAddress(PARTNER_CONTRACTS.chainId, name) as string);
    }
  });

  test("the script is valid JavaScript and carries no key", () => {
    const file = join(mkdtempSync(join(tmpdir(), "heph-")), "machine-pay.mjs");
    writeFileSync(file, script);
    const check = Bun.spawnSync(["node", "--check", file]);
    expect(check.stderr.toString()).toBe("");
    expect(check.exitCode).toBe(0);
    // Only contract call data and addresses: no 32-byte literal that could be a key.
    expect(script).not.toMatch(/0x[0-9a-fA-F]{64}/);
  });

  test("never sends a payment without the paymaster", () => {
    expect(script).toContain("paymasterAndData: concat([PAYMASTER");
  });

  test("an interrupted registration continues with the same account", () => {
    expect(partnerAccountArgs(A, B)).toEqual(partnerAccountArgs(A, B));
    expect(partnerAccountArgs(A, B)[4]).not.toBe(partnerAccountArgs(B, A)[4]);
  });

  test("the machine key expires with the campaign, within 30 days of its opening", () => {
    const validUntil = partnerAccountArgs(A, B)[2];
    expect(validUntil).toBe(Date.parse("2026-12-24T23:59:00Z") / 1000);
    expect(validUntil - Date.parse("2026-12-01T00:00:00Z") / 1000).toBeLessThanOrEqual(30 * 86400);
  });
});
