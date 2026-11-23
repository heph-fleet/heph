import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const contractsDir = join(rootDir, "contracts");

async function main() {
  const args = [
    "script",
    "script/ConfigureLayerZeroSecurity.s.sol:ConfigureLayerZeroSecurity",
    "--rpc-url",
    "https://rpc.mainnet.chain.robinhood.com",
    "--account",
    "deployer-robinhood",
    "--sender",
    "0x911Bf0fd05A53eC2d06952Ee2Fca8b17CBeA3Bad",
    "--broadcast",
    "-vvv",
  ];

  console.log("\n=======================================================");
  console.log("  HEPH — Configuring LayerZero Multi-DVN & Executor    ");
  console.log("  Network: Robinhood Chain Mainnet (EID: 30416)        ");
  console.log("  Target:  Arbitrum One (EID: 30110)                   ");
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
  console.log("  ✅ LayerZero Security Stack Successfully Configured! ");
  console.log("=======================================================\n");
}

main().catch((err) => {
  console.error("\n[Error] Configuration failed:", err.message);
  process.exit(1);
});
