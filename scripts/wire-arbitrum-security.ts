import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const contractsDir = join(rootDir, "contracts");

async function main() {
  const args = [
    "script",
    "script/ConfigureArbitrumReceiveSecurity.s.sol:ConfigureArbitrumReceiveSecurity",
    "--rpc-url",
    "https://arb1.arbitrum.io/rpc",
    "--account",
    "deployer-robinhood",
    "--sender",
    "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad",
    "--broadcast",
    "-vvv",
  ];

  console.log("\n=======================================================");
  console.log("  HEPH — Configuring LayerZero Multi-DVN on Arbitrum   ");
  console.log("  Network: Arbitrum One (EID: 30110)                   ");
  console.log("  Source:  Robinhood Chain Mainnet (EID: 30416)        ");
  console.log("=======================================================\n");

  await new Promise<void>((resolve, reject) => {
    const child = spawn("forge", args, {
      cwd: contractsDir,
      stdio: "inherit",
      shell: true,
    });
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`forge script exited with code ${code}`));
    });
  });

  console.log("\n=======================================================");
  console.log("  ✅ Arbitrum Receive Security Stack Configured!       ");
  console.log("=======================================================\n");
}

main().catch((err) => {
  console.error("\n[Error] Configuration failed:", err.message);
  process.exit(1);
});
