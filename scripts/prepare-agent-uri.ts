/**
 * Prepares moving a machine's ERC-8004 metadata on-chain. It sends NOTHING: it simulates the
 * call and prints the `cast send` command that the machine operator runs with an encrypted
 * keystore.
 *
 *   bun scripts/prepare-agent-uri.ts --machine <bytes32> \
 *       --metadata frontend/public/agents/ref-002.json
 */
import { readFileSync } from "node:fs";
import { createPublicClient, formatEther, http, type Address, type Hex } from "viem";
import { defaultChain, getActiveChain } from "../shared/chains";
import { findContractAddress, machineRegistryAbi } from "../shared/contracts";
import { decodeAgentMetadata } from "../packages/anamnesis-verifier/src";
import { buildReplacementAgentUri } from "./agent-uri";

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
  if (!/^0x[0-9a-f]{64}$/.test(machineId)) throw new Error("--machine must be bytes32 hex");
  const metadata = JSON.parse(readFileSync(required("metadata"), "utf8")) as Record<
    string,
    unknown
  >;

  const chainId = Number(option("chain-id") ?? defaultChain.id);
  const chain = getActiveChain(chainId);
  const rpcUrl = option("rpc") ?? chain.rpcUrls.default.http[0];
  const registry = findContractAddress(chainId, "MachineRegistry") as Address | undefined;
  if (!registry) throw new Error(`No MachineRegistry configured for chain ${chainId}`);

  const client = createPublicClient({ chain, transport: http(rpcUrl) });
  const target = { address: registry, abi: machineRegistryAbi } as const;
  const [account, operator, currentUri] = await client.readContract({
    ...target,
    functionName: "getAgent",
    args: [machineId],
  });
  if (/^0x0{40}$/.test(account)) throw new Error("Machine is not registered");

  const agentUri = buildReplacementAgentUri(metadata, currentUri);
  const call = {
    ...target,
    functionName: "setAgentUri",
    args: [machineId, agentUri],
    account: operator,
  } as const;
  await client.simulateContract(call);
  const gas = await client.estimateContractGas(call);
  const gasPrice = await client.getGasPrice();

  console.log(`Chain            : ${chainId}`);
  console.log(`MachineRegistry  : ${registry}`);
  console.log(`Machine account  : ${account}`);
  console.log(`Operator (sender): ${operator}`);
  console.log(`Current URI      : ${currentUri.slice(0, 100) || "(empty)"}`);
  console.log(`New metadata     : ${JSON.stringify(decodeAgentMetadata(agentUri))}`);
  console.log(`New URI length   : ${agentUri.length} characters`);
  console.log(
    `Simulation       : ok, about ${gas} gas (${formatEther(gas * gasPrice)} ETH at the current price)`,
  );
  console.log("\nCheck the metadata above, then send with your encrypted keystore:\n");
  console.log(
    `cast send ${registry} "setAgentUri(bytes32,string)" ${machineId} "${agentUri}" --rpc-url ${rpcUrl} --account <keystore>`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
