/**
 * Prepares a HEPH v1.7 "Histor" witness key registration. It sends NOTHING: it prints the
 * `cast send` command that the machine operator runs with an encrypted keystore.
 *
 *   bun scripts/histor-prepare-witness-key.ts --machine <bytes32> --witness <address> \
 *       --metadata frontend/public/agents/ref-001.json
 *
 * `setAgentUri` overwrites the stored URI. If the on-chain URI is already a data: URI its
 * metadata is reused; otherwise --metadata must supply the complete current metadata.
 */
import { readFileSync } from "node:fs";
import { createPublicClient, http, isAddress, type Address, type Hex } from "viem";
import { defaultChain, getActiveChain } from "../shared/chains";
import { findContractAddress, machineRegistryAbi } from "../shared/contracts";
import {
  buildAgentUriWithWitnessKey,
  decodeAgentMetadata,
  parseWitnessKeyFromAgentUri,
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
  const machineId = required("machine").toLowerCase() as Hex;
  const witness = required("witness") as Address;
  if (!/^0x[0-9a-f]{64}$/.test(machineId)) throw new Error("--machine must be bytes32 hex");
  if (!isAddress(witness)) throw new Error("--witness must be an address");

  const chainId = Number(option("chain-id") ?? defaultChain.id);
  const chain = getActiveChain(chainId);
  const rpcUrl = option("rpc") ?? chain.rpcUrls.default.http[0];
  const registry = findContractAddress(chainId, "MachineRegistry") as Address | undefined;
  if (!registry) throw new Error(`No MachineRegistry configured for chain ${chainId}`);

  const client = createPublicClient({ chain, transport: http(rpcUrl) });
  const target = { address: registry, abi: machineRegistryAbi } as const;
  const machine = await client.readContract({
    ...target,
    functionName: "getMachine",
    args: [machineId],
  });
  if (/^0x0{40}$/.test(machine.account)) throw new Error("Machine is not registered");
  const separate = [machine.operator, machine.signer, machine.account].every(
    (key) => key.toLowerCase() !== witness.toLowerCase(),
  );
  if (!separate) {
    throw new Error("The witness key must differ from the operator, session and account keys");
  }

  const [, , currentUri] = await client.readContract({
    ...target,
    functionName: "getAgent",
    args: [machineId],
  });
  const file = option("metadata");
  const metadata = file
    ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>)
    : decodeAgentMetadata(currentUri);
  if (!metadata) {
    throw new Error(
      `The current agent URI is "${currentUri.slice(0, 80)}". Pass --metadata <file> with the complete current metadata.`,
    );
  }

  const agentUri = buildAgentUriWithWitnessKey(metadata, witness);
  console.log(`Chain            : ${chainId}`);
  console.log(`MachineRegistry  : ${registry}`);
  console.log(`Operator (sender): ${machine.operator}`);
  console.log(`Current URI      : ${currentUri.slice(0, 100) || "(empty)"}`);
  console.log(`Current witness  : ${parseWitnessKeyFromAgentUri(currentUri) ?? "(none)"}`);
  console.log(`New witness      : ${witness}`);
  console.log(`New URI length   : ${agentUri.length} characters`);
  console.log(`Metadata kept    : ${Object.keys(metadata).join(", ")}`);
  console.log("\nReview, then run this yourself with the operator keystore:\n");
  console.log(
    `cast send ${registry} "setAgentUri(bytes32,string)" ${machineId} "${agentUri}" --account <operator-keystore> --rpc-url ${rpcUrl}`,
  );
  console.log("\nThen register the transaction:\n");
  console.log(
    `curl -X POST <api>/v1/histor/witness-key -H "Content-Type: application/json" -d '{"machineId":"${machineId}","txHash":"<tx hash>"}'`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
