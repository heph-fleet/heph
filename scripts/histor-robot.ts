/**
 * Reference "robot" for HEPH v1.7 Histor: signs one statement with a witness key and submits it.
 *
 *   bun scripts/histor-robot.ts --generate-key <file>
 *   bun scripts/histor-robot.ts --key-file <file> --api <url> --machine <bytes32> --seq <n> \
 *       --kind FIRMWARE_REPORTED --firmware 1.4.2
 *   bun scripts/histor-robot.ts ... --kind HEALTH_REPORT --status ok --uptime 3600
 *
 * The witness key is only read from a file and is never printed. It must not be a payment,
 * session or operator key. Keep the file outside the repository.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";
import { defaultChain } from "../shared/chains";
import { findContractAddress } from "../shared/contracts";
import {
  buildWitnessTypedData,
  computeWitnessPayloadHash,
  isHistorWitnessKind,
  parseHistorReport,
} from "../packages/anamnesis-verifier/src";

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

function required(name: string): string {
  const value = option(name);
  if (!value) throw new Error(`Missing --${name}`);
  return value;
}

async function main() {
  const generateTo = option("generate-key");
  if (generateTo) {
    if (existsSync(generateTo)) throw new Error("Refusing to overwrite an existing key file");
    const key = generatePrivateKey();
    writeFileSync(generateTo, `${key}\n`, { mode: 0o600 });
    console.log(`Witness key written to ${generateTo}`);
    console.log(`Witness address: ${privateKeyToAccount(key).address}`);
    return;
  }

  const kind = required("kind");
  if (!isHistorWitnessKind(kind)) throw new Error(`Unknown --kind ${kind}`);
  const report = parseHistorReport(
    kind,
    kind === "FIRMWARE_REPORTED"
      ? { firmwareVersion: required("firmware") }
      : { status: required("status"), uptimeSeconds: Number(required("uptime")) },
  );
  if (!report) throw new Error("Report fields do not match the schema");

  const chainId = Number(option("chain-id") ?? defaultChain.id);
  const machineRegistry = findContractAddress(chainId, "MachineRegistry") as Address | undefined;
  if (!machineRegistry) throw new Error(`No MachineRegistry configured for chain ${chainId}`);

  const account = privateKeyToAccount(readFileSync(required("key-file"), "utf8").trim() as Hex);
  const statement = {
    machineId: required("machine").toLowerCase() as Hex,
    witnessSeq: Number(required("seq")),
    timestamp: Math.floor(Date.now() / 1000),
    kind,
    payloadHash: computeWitnessPayloadHash(report),
  };
  const signature = await account.signTypedData(
    buildWitnessTypedData({ chainId, machineRegistry, statement }),
  );

  const response = await fetch(`${required("api").replace(/\/+$/, "")}/v1/histor/witness`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...statement, payload: report, signature }),
  });
  console.log(`Witness address: ${account.address}`);
  console.log(`HTTP ${response.status}: ${await response.text()}`);
  if (!response.ok) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
