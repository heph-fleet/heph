import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { robinhood } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";
import {
  CREATE_MACHINE_SCRIPT,
  INSTALL_COMMANDS,
  QUICKSTART,
  REGISTER_COMMANDS,
} from "../src/lib/quickstart";

const view = readFileSync(
  join(import.meta.dir, "../src/components/docs/QuickstartView.tsx"),
  "utf8",
);
const all = [view, INSTALL_COMMANDS, CREATE_MACHINE_SCRIPT, REGISTER_COMMANDS].join("\n");

describe("quickstart guide", () => {
  it("uses the RPC and addresses from the shared SSOT", () => {
    expect(QUICKSTART.rpcUrl).toBe(robinhood.rpcUrls.default.http[0]);
    expect(QUICKSTART.registry).toBe(findContractAddress(4663, "MachineRegistry") as string);
    expect(QUICKSTART.factory).toBe(findContractAddress(4663, "HephAccountFactory") as string);
    expect(all).not.toContain("rpc.robinhoodchain.com");
    expect(view).toContain("rpcUrls: [QUICKSTART.rpcUrl]");
  });

  it("never predicts an account without the factory", () => {
    expect(CREATE_MACHINE_SCRIPT).toContain("factoryAddress:");
    expect(CREATE_MACHINE_SCRIPT).toContain("if (machine.salt === undefined) throw");
    expect(all).not.toContain("machines.register(");
    expect(all).not.toContain("machine create");
  });

  it("does not offer the CLI onboarding command on the docs page either", () => {
    const docs = readFileSync(join(import.meta.dir, "../src/app/docs/page.tsx"), "utf8");
    expect(docs).not.toContain("machine create");
    expect(docs).toContain('href="/docs/quickstart"');
    expect(view).not.toContain("before the deadline on Nov 25");
  });

  it("limits the machine key before registering, and keeps the operator key out of the shell", () => {
    const order = [
      "createAccount(",
      "setEnforceAllowlist(bool)",
      "approve(address,uint256)",
      "--data REGISTER_DATA",
    ];
    const positions = order.map((step) => REGISTER_COMMANDS.indexOf(step));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(REGISTER_COMMANDS).toContain("--account operator");
    expect(REGISTER_COMMANDS).not.toContain("--private-key");
  });
});
