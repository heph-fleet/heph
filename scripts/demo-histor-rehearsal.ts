/**
 * Full local rehearsal of the Histor acceptance tests. Nothing leaves this computer:
 * a throwaway Anvil chain with the real contracts, the real backend, and a temporary
 * database schema on a LOCAL PostgreSQL that is dropped afterwards.
 *
 *   bun run demo:histor:rehearsal      (needs `anvil`, `forge build` output and local Postgres)
 */
import { readFileSync, writeFileSync } from "node:fs";
import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  encodeAbiParameters,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const RPC = "http://127.0.0.1:8561";
const API_PORT = 3071;
const SCHEMA = "histor_rehearsal";
// Anvil's public development account. It only exists on the throwaway local chain.
const OPERATOR: Address = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const ANVIL_DEV_KEY: Hex = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const MACHINE_ACCOUNT: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const SESSION_KEY: Address = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";

function artifact(name: string): { abi: Abi; bytecode: Hex } {
  const json = JSON.parse(readFileSync(`contracts/out/${name}.sol/${name}.json`, "utf8"));
  return { abi: json.abi, bytecode: json.bytecode.object };
}

async function rpc(method: string, params: unknown[]) {
  const response = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return response.json();
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl || !["localhost", "127.0.0.1"].includes(new URL(databaseUrl).hostname)) {
    throw new Error("Rehearsal requires DATABASE_URL pointing at a LOCAL PostgreSQL");
  }
  // Must be set before any backend module is imported. All signing keys are blanked.
  Object.assign(process.env, {
    DATABASE_SCHEMA: SCHEMA,
    NODE_ENV: "development",
    CHAIN_ID: "31337",
    RPC_URL: RPC,
    ENABLE_MEMORY_WRITER: "false",
    ANAMNESIS_ANCHORER_KEY: "",
    SENTINEL_PRIVATE_KEY: "",
    FACILITATOR_PRIVATE_KEY: "",
    KEEPER_PRIVATE_KEY: "",
    OPERATOR_PRIVATE_KEY: "",
  });

  const anvil = Bun.spawn(["anvil", "--port", "8561", "--chain-id", "31337", "--silent"], {
    stdout: "ignore",
    stderr: "ignore",
  });
  const { ensureSchemas, pool, closeDatabase, APP_SCHEMA } =
    await import("../backend/src/db/connection");
  if (APP_SCHEMA !== SCHEMA) throw new Error(`Refusing to run on schema "${APP_SCHEMA}"`);

  let server: ReturnType<typeof Bun.serve> | null = null;
  let running = true;
  let loop: Promise<void> | null = null;
  try {
    for (let i = 0; i < 60; i++) {
      if ((await rpc("eth_chainId", []).catch(() => null))?.result) break;
      await Bun.sleep(500);
    }
    const publicClient = createPublicClient({ transport: http(RPC) });
    const operator = createWalletClient({ account: OPERATOR, transport: http(RPC) });
    const deploy = async (name: string, args: unknown[]) => {
      const { abi, bytecode } = artifact(name);
      const hash = await operator.deployContract({ abi, bytecode, args, chain: null });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      return receipt.contractAddress as Address;
    };
    const send = async (address: Address, name: string, functionName: string, args: unknown[]) => {
      const hash = await operator.writeContract({
        address,
        abi: artifact(name).abi,
        functionName,
        args,
        chain: null,
      });
      await publicClient.waitForTransactionReceipt({ hash });
      return hash;
    };

    // Nonce 2 puts MachineRegistry at the local address recorded in the shared SSOT.
    await rpc("anvil_setNonce", [OPERATOR, "0x2"]);
    const registry = await deploy("MachineRegistry", [OPERATOR]);
    const { findContractAddress } = await import("../shared/contracts");
    if (findContractAddress(31337, "MachineRegistry")?.toLowerCase() !== registry.toLowerCase()) {
      throw new Error("Local MachineRegistry address differs from the shared SSOT");
    }
    const anchor = await deploy("AnamnesisAnchor", [OPERATOR]);
    await send(anchor, "AnamnesisAnchor", "setAnchorer", [OPERATOR, true]);
    await send(registry, "MachineRegistry", "registerMachine", [
      MACHINE_ACCOUNT,
      SESSION_KEY,
      `0x${"0".repeat(64)}`,
      { maxUsdgOutPerSwap: 10_000_000n, dailyUsdgOutCap: 50_000_000n, enabled: true },
    ]);
    const machineId = keccak256(
      encodeAbiParameters([{ type: "address" }, { type: "address" }], [OPERATOR, MACHINE_ACCOUNT]),
    );

    const verifier = await import("../packages/anamnesis-verifier/src");
    const witness = privateKeyToAccount(generatePrivateKey());
    const metadata = JSON.parse(readFileSync("frontend/public/agents/ref-001.json", "utf8"));
    const registrationTx = await send(registry, "MachineRegistry", "setAgentUri", [
      machineId,
      verifier.buildAgentUriWithWitnessKey(metadata, witness.address),
    ]);

    await ensureSchemas();
    const app = (await import("../backend/src/app")).default;
    server = Bun.serve({ port: API_PORT, fetch: app.fetch });

    const outbox = await import("../backend/src/services/memory-outbox");
    const writer = await import("../backend/src/services/memory-writer");
    const anchorer = await import("../backend/src/services/anamnesis-anchorer");
    const { runMemoryWriterCycle } = await import("../backend/src/memory-writer/index");

    // Seeded history, so the record has enforced facts besides the witness events.
    const now = Math.floor(Date.now() / 1000);
    for (const [i, eventType] of ([3, 3, 4, 5, 6] as const).entries()) {
      await outbox.enqueueMemoryOutboxEvent({
        machineId,
        eventType,
        requestId: `rehearsal-${i}`,
        eventTimestamp: now - 30 + i,
        payload: { rehearsal: true },
        summary: "Seeded rehearsal event",
      });
    }

    const writerStore = writer.createPgMemoryWriterStore(pool, "public");
    const anchorStore = anchorer.createPgAnchorStore(pool);
    const submitter = anchorer.createViemAnchorSubmitter({
      chainId: 31337,
      rpcUrl: RPC,
      contractAddress: anchor,
      privateKey: ANVIL_DEV_KEY,
    });
    loop = (async () => {
      while (running) {
        await runMemoryWriterCycle({ store: writerStore, chainId: 31337 });
        await anchorer.runAnchorCycle({ store: anchorStore, submitter, urgent: false });
        await Bun.sleep(1500);
      }
    })();

    const suite = await import("./histor-test-suite");
    const apiBaseUrl = `http://localhost:${API_PORT}`;
    const results = await suite.runHistorSuite({
      apiBaseUrl,
      rpcUrl: RPC,
      chainId: 31337,
      machineId,
      machineRegistry: registry,
      anchorAddress: anchor,
      witness,
      registrationTx,
      anchorTimeoutMs: 90_000,
      pollMs: 2_000,
      firmwareVersion: "2.0.1",
      log: (line) => console.log(line),
    });

    const generatedAt = new Date();
    const day = generatedAt.toISOString().slice(0, 10).replaceAll("-", "");
    const path = `reports/histor-rehearsal-${day}.md`;
    writeFileSync(
      path,
      suite.renderHistorReport({
        results,
        rehearsal: true,
        generatedAt,
        apiBaseUrl,
        chainId: 31337,
        machineId,
        witnessAddress: witness.address,
      }),
    );
    console.log(`Rehearsal report written to ${path}`);
    if (results.some((r) => r.status === "FAIL")) process.exitCode = 1;
  } finally {
    running = false;
    await loop?.catch((error) => console.error("writer/anchor loop:", error.message));
    server?.stop(true);
    await pool.query(`drop schema if exists "${SCHEMA}" cascade`).catch(() => {});
    await closeDatabase();
    anvil.kill();
    await anvil.exited;
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => process.exit(process.exitCode ?? 0));
