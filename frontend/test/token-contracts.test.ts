import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { addresses, HEPH_TOKEN_ADDRESS } from "@heph/shared/contracts";
import { ECOSYSTEM_CONTRACTS } from "../src/lib/token-contracts";

function byId(id: string) {
  const contract = ECOSYSTEM_CONTRACTS.find((entry) => entry.id === id);
  if (!contract) throw new Error(`missing contract ${id}`);
  return contract;
}

describe("/token ecosystem contracts", () => {
  it("resolves every address from the shared SSOT", () => {
    expect(byId("token").address).toBe(HEPH_TOKEN_ADDRESS);
    expect(byId("registry").address).toBe(addresses["4663"].MachineRegistry);
    expect(byId("paymaster").address).toBe(addresses["4663"].HephPaymaster);
  });

  it("shows no address for BurnVault while it is not deployed on mainnet", () => {
    const burnVault = byId("burnvault");
    const mainnet: Record<string, string> = addresses["4663"];
    // When Stage 2 syncs a mainnet BurnVault into the SSOT, the card must fill in from it.
    if (mainnet.BurnVault) {
      expect(burnVault.address).toBe(mainnet.BurnVault);
      return;
    }
    expect(burnVault.address).toBeNull();
    expect(burnVault.explorerUrl).toBeNull();
    // The page renders the description and badge, so the notice must be in visible copy.
    expect(burnVault.description).toContain("Not deployed on mainnet yet");
  });

  it("never publishes the testnet BurnVault address", () => {
    const serialized = JSON.stringify(ECOSYSTEM_CONTRACTS).toLowerCase();
    expect(serialized).not.toContain(addresses["46630"].BurnVault.toLowerCase());
  });

  it("links mainnet contracts to the mainnet explorer", () => {
    for (const id of ["token", "registry", "paymaster"]) {
      const contract = byId(id);
      expect(contract.chainId).toBe(4663);
      expect(contract.explorerUrl).toBe(
        `https://robinhoodchain.blockscout.com/address/${contract.address}`,
      );
    }
  });

  it("keeps literal contract addresses out of the page and its contract list", () => {
    for (const file of ["../src/app/token/page.tsx", "../src/lib/token-contracts.ts"]) {
      const source = readFileSync(join(import.meta.dir, file), "utf8");
      expect(source.match(/0x[0-9a-fA-F]{40}/g)).toBeNull();
    }
  });
});
