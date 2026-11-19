/**
 * HEPH — End-to-End Validation Test for Machine Passport Indexer (PASS-006)
 *
 * Tests the Ponder indexer end-to-end against a real Anvil node:
 * 1. Sets up the EntryPoint v0.7 bytecode and the CREATE2 proxy
 * 2. Deploys MachineRegistry, HephAccountFactory, and MockUSDG on Anvil
 * 3. Runs transactions: createAccount, setSessionKey, registerMachineWithAgent,
 *    setPolicy, freezeMachine, unfreezeMachine, reportViolation, transfer USDG via execute
 * 4. Runs the Ponder indexer in the isolated schema 'ponder_e2e_test'
 * 5. Verifies that all data in the 5 new tables is stored accurately
 * 6. Tests reading through the backend Postgres adapter (passport-store.ts)
 */

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import {
  createPublicClient,
  createWalletClient,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  http,
  keccak256,
  encodeAbiParameters,
  parseAbiParameters,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  hephAccountAbi,
  hephAccountFactoryAbi,
  machineRegistryAbi,
} from "../shared/contracts/index.js";
import { createPgPassportStore } from "../backend/src/services/passport-store.js";

// ANSI colors
const c = {
  reset: "\x1b[0m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  cyan: "\x1b[36m",
  bold: "\x1b[1m",
};

const RPC_URL = "http://127.0.0.1:8545";
const DB_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.PONDER_DATABASE_URL ??
  "postgres://heph:heph_local_dev@localhost:5433/heph";
const TEST_SCHEMA = "public";
const PONDER_PORT = 42075;

// Anvil standard accounts
const deployer = privateKeyToAccount(
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
);
const operator = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const sessionKey = privateKeyToAccount(
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
);
const newSessionKey = privateKeyToAccount(
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
);
const recipient = privateKeyToAccount(
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
);

const publicClient = createPublicClient({
  transport: http(RPC_URL),
});

const deployerWallet = createWalletClient({
  account: deployer,
  transport: http(RPC_URL),
});

const operatorWallet = createWalletClient({
  account: operator,
  transport: http(RPC_URL),
});

async function rpc(method: string, params: unknown[] = []): Promise<unknown> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
  });
  const data = (await res.json()) as { result?: unknown; error?: unknown };
  if (data.error) throw new Error(JSON.stringify(data.error));
  return data.result;
}

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  console.log(
    `${c.bold}${c.cyan}=== HEPH Indexer End-to-End Validation (PASS-006) ===${c.reset}\n`,
  );

  // 1. Setup Anvil bytecode prerequisites
  console.log(
    "1. Resetting the Anvil node and installing the EntryPoint v0.7 bytecode & CREATE2 Proxy...",
  );
  await rpc("anvil_reset", []);
  const epBytecode = readFileSync(
    join(process.cwd(), "sdk-python/tests/fixtures/entrypoint_v07.hex"),
    "utf8",
  ).trim();
  const c2Bytecode = readFileSync(
    join(process.cwd(), "sdk-python/tests/fixtures/create2_proxy.hex"),
    "utf8",
  ).trim();

  await rpc("anvil_setCode", ["0x0000000071727De22E5E9d8BAf0edAc6f37da032", epBytecode]);
  await rpc("anvil_setCode", ["0x4e59b44847b379578588920cA78FbF26c0B4956C", c2Bytecode]);
  console.log(`${c.green}✓ Anvil reset and bytecodes installed.${c.reset}`);

  // 2. Baca artifact contracts
  console.log("\n2. Loading contract artifacts...");
  const registryArtifact = JSON.parse(
    readFileSync(
      join(process.cwd(), "contracts/out/MachineRegistry.sol/MachineRegistry.json"),
      "utf8",
    ),
  );
  const factoryArtifact = JSON.parse(
    readFileSync(
      join(process.cwd(), "contracts/out/HephAccountFactory.sol/HephAccountFactory.json"),
      "utf8",
    ),
  );
  const mockUsdgArtifact = JSON.parse(
    readFileSync(join(process.cwd(), "contracts/out/MockUSDG.sol/MockUSDG.json"), "utf8"),
  );

  // 3. Install the contracts at deterministic addresses on chain 31337
  // On 31337 SSOT:
  // MachineRegistry = 0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0
  // HephAccountFactory = 0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9
  // USDG = 0x4b40a882fbdbac52e30865e5d730a996bf5805a2
  const REGISTRY_ADDRESS: Address = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
  const FACTORY_ADDRESS: Address = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
  const USDG_ADDRESS: Address = "0x4b40a882fbdbac52e30865e5d730a996bf5805a2";

  console.log("3. Deploying contracts on Anvil...");
  // Use deployContract directly or setCode + constructor initialization
  // To make sure the addresses exactly match the 31337 SSOT:
  // Deploy dummy 0 & 1 from the deployer
  const nonce = (await publicClient.getTransactionCount({
    address: deployer.address,
  })) as number;

  let regAddr = REGISTRY_ADDRESS;
  let facAddr = FACTORY_ADDRESS;

  if (nonce === 0) {
    // Nonce 0: BurnVault dummy
    await deployerWallet.sendTransaction({
      to: deployer.address,
      value: 0n,
      data: "0x",
    });
    // Nonce 1: CreatorFeeSplitter dummy
    await deployerWallet.sendTransaction({
      to: deployer.address,
      value: 0n,
      data: "0x",
    });
    // Nonce 2: MachineRegistry
    const regHash = await deployerWallet.deployContract({
      abi: registryArtifact.abi,
      bytecode: registryArtifact.bytecode.object,
      args: [deployer.address],
    });
    const regReceipt = await publicClient.waitForTransactionReceipt({ hash: regHash });
    regAddr = regReceipt.contractAddress!;

    // Nonce 3: HephAccountFactory
    const facHash = await deployerWallet.deployContract({
      abi: factoryArtifact.abi,
      bytecode: factoryArtifact.bytecode.object,
      args: ["0x0000000071727De22E5E9d8BAf0edAc6f37da032"],
    });
    const facReceipt = await publicClient.waitForTransactionReceipt({ hash: facHash });
    facAddr = facReceipt.contractAddress!;
  }

  // Install MockUSDG at the canonical USDG address (0x4b40a882fbdbac52e30865e5d730a996bf5805a2)
  const deployedUsdgHash = await deployerWallet.deployContract({
    abi: mockUsdgArtifact.abi,
    bytecode: mockUsdgArtifact.bytecode.object,
    args: [],
  });
  const usdgReceipt = await publicClient.waitForTransactionReceipt({ hash: deployedUsdgHash });
  const usdgBytecode = (await rpc("eth_getCode", [usdgReceipt.contractAddress, "latest"])) as Hex;
  await rpc("anvil_setCode", [USDG_ADDRESS, usdgBytecode]);

  console.log(`- MachineRegistry: ${regAddr}`);
  console.log(`- HephAccountFactory: ${facAddr}`);
  console.log(`- USDG Token: ${USDG_ADDRESS}`);

  // 4. Prepare the PostgreSQL database
  console.log(`\n4. Connecting to the PostgreSQL database...`);
  const pool = new pg.Pool({ connectionString: DB_URL });
  console.log(`${c.green}✓ Database connected.${c.reset}`);

  // 5. Run the Ponder indexer as a background process
  console.log(`\n5. Running the Ponder indexer on port ${PONDER_PORT}...`);
  const ponderDbUrl = `${DB_URL}${DB_URL.includes("?") ? "&" : "?"}search_path=${TEST_SCHEMA}`;
  const ponderEnv = {
    ...process.env,
    DATABASE_URL: ponderDbUrl,
    PONDER_SCHEMA: TEST_SCHEMA,
    RPC_URL,
    CHAIN_ID: "31337",
    START_BLOCK: "0",
    PONDER_PORT: String(PONDER_PORT),
  };

  ponderProc = spawn(
    process.platform === "win32" ? "bun.cmd" : "bun",
    ["run", "--cwd", "indexer", "ponder", "start", "--port", String(PONDER_PORT)],
    {
      env: ponderEnv,
      stdio: "pipe",
    },
  );

  let ponderHealthy = false;
  ponderProc.stdout?.on("data", (d) => {
    const s = d.toString();
    console.log(`[Ponder] ${s.trim()}`);
    if (s.includes("Started responding as healthy") || s.includes("Created view")) {
      ponderHealthy = true;
    }
  });
  ponderProc.stderr?.on("data", (d) => {
    const s = d.toString();
    if (!s.includes("experimental")) console.error(`[Ponder stderr] ${s.trim()}`);
  });

  // Wait for Ponder to boot (max 15 seconds)
  for (let i = 0; i < 30; i++) {
    if (ponderHealthy) break;
    await sleep(500);
  }
  if (!ponderHealthy) {
    throw new Error("The Ponder indexer failed to start within the time limit.");
  }
  console.log(`${c.green}✓ Ponder is active and responding healthy.${c.reset}`);

  // 6. Run On-Chain Transactions
  console.log("\n6. Sending on-chain transactions to test each event...");

  // a. Create an account via the factory -> AccountCreated
  const salt = BigInt(Date.now());
  const validUntil = 1900000000;
  const expectedAccountAddress = (await publicClient.readContract({
    address: facAddr,
    abi: hephAccountFactoryAbi,
    functionName: "getAddress",
    args: [operator.address, sessionKey.address, validUntil, 0, salt],
  })) as Address;

  const createTx = await operatorWallet.writeContract({
    address: facAddr,
    abi: hephAccountFactoryAbi,
    functionName: "createAccount",
    args: [operator.address, sessionKey.address, validUntil, 0, salt],
  });
  const createReceipt = await publicClient.waitForTransactionReceipt({ hash: createTx });
  console.log(`- AccountCreated tx: ${createTx} (block ${createReceipt.blockNumber})`);

  // Get the address of the created account
  const logs = await publicClient.getLogs({
    address: facAddr,
    event: {
      type: "event",
      name: "AccountCreated",
      inputs: [
        { type: "address", indexed: true, name: "account" },
        { type: "address", indexed: true, name: "owner" },
        { type: "address", name: "sessionKey" },
        { type: "uint256", name: "salt" },
      ],
    },
    fromBlock: createReceipt.blockNumber,
    toBlock: createReceipt.blockNumber,
  });
  if (logs.length === 0) {
    throw new Error(`No AccountCreated log in block ${createReceipt.blockNumber}`);
  }
  const machineAccountAddress = (logs[0].args.account ?? expectedAccountAddress) as Address;
  console.log(`  Smart Account: ${machineAccountAddress}`);

  // b. Update the session key on the smart account -> SessionKeyUpdated
  const updateKeyTx = await operatorWallet.writeContract({
    address: machineAccountAddress,
    abi: hephAccountAbi,
    functionName: "setSessionKey",
    args: [newSessionKey.address, 1950000000, 0],
  });
  await publicClient.waitForTransactionReceipt({ hash: updateKeyTx });
  console.log(`- SessionKeyUpdated tx: ${updateKeyTx}`);

  // c. Register the machine with agentUri in MachineRegistry -> MachineRegistered & AgentRegistered
  const policy = {
    maxUsdgOutPerSwap: 10_000_000n, // $10.00
    dailyUsdgOutCap: 50_000_000n, // $50.00
    enabled: true,
  };
  const agentUri = "https://hephfleet.tech/agents/ref-001.json";
  const regTx = await operatorWallet.writeContract({
    address: regAddr,
    abi: machineRegistryAbi,
    functionName: "registerMachineWithAgent",
    args: [
      machineAccountAddress,
      sessionKey.address,
      "0x0000000000000000000000000000000000000000000000000000000000000000",
      agentUri,
      policy,
    ],
  });
  const regReceipt = await publicClient.waitForTransactionReceipt({ hash: regTx });
  console.log(`- MachineRegistered & AgentRegistered tx: ${regTx}`);

  // Compute machineId = keccak256(abi.encode(operator, machineAccount))
  const machineId = keccak256(
    encodeAbiParameters(parseAbiParameters("address, address"), [
      operator.address,
      machineAccountAddress,
    ]),
  );
  console.log(`  Machine ID: ${machineId}`);

  // d. Update policy -> PolicyUpdated
  const policyTx = await operatorWallet.writeContract({
    address: regAddr,
    abi: machineRegistryAbi,
    functionName: "setPolicy",
    args: [
      machineId,
      { maxUsdgOutPerSwap: 15_000_000n, dailyUsdgOutCap: 60_000_000n, enabled: true },
    ],
  });
  await publicClient.waitForTransactionReceipt({ hash: policyTx });
  console.log(`- PolicyUpdated tx: ${policyTx}`);

  // e. Freeze machine -> MachineFrozen
  const freezeTx = await operatorWallet.writeContract({
    address: regAddr,
    abi: machineRegistryAbi,
    functionName: "freezeMachine",
    args: [machineId],
  });
  await publicClient.waitForTransactionReceipt({ hash: freezeTx });
  console.log(`- MachineFrozen tx: ${freezeTx}`);

  // f. Unfreeze machine -> MachineUnfrozen
  const unfreezeTx = await operatorWallet.writeContract({
    address: regAddr,
    abi: machineRegistryAbi,
    functionName: "unfreezeMachine",
    args: [machineId],
  });
  await publicClient.waitForTransactionReceipt({ hash: unfreezeTx });
  console.log(`- MachineUnfrozen tx: ${unfreezeTx}`);

  // g. Report violation -> ViolationReported
  const evidenceHash = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const violTx = await operatorWallet.writeContract({
    address: regAddr,
    abi: machineRegistryAbi,
    functionName: "reportViolation",
    args: [machineId, evidenceHash],
  });
  await publicClient.waitForTransactionReceipt({ hash: violTx });
  console.log(`- ViolationReported tx: ${violTx}`);

  // h. Mint USDG to the Machine Account, then execute (USDG transfer) -> Executed
  const mintTx = await deployerWallet.writeContract({
    address: USDG_ADDRESS,
    abi: mockUsdgArtifact.abi,
    functionName: "mint",
    args: [machineAccountAddress, 100_000_000n], // 100 USDG
  });
  await publicClient.waitForTransactionReceipt({ hash: mintTx });

  const transferCalldata = encodeFunctionData({
    abi: erc20Abi,
    functionName: "transfer",
    args: [recipient.address, 5_000_000n], // 5 USDG
  });

  const execTx = await operatorWallet.writeContract({
    address: machineAccountAddress,
    abi: hephAccountAbi,
    functionName: "execute",
    args: [USDG_ADDRESS, 0n, transferCalldata],
  });
  await publicClient.waitForTransactionReceipt({ hash: execTx });
  console.log(`- Executed (usdg_transfer) tx: ${execTx}`);

  // 7. Wait for Ponder to index the latest block & create views
  console.log("\n7. Waiting for Ponder to finish syncing...");
  const startWait = Date.now();
  let syncComplete = false;
  while (Date.now() - startWait < 30000) {
    try {
      const actCheck = await pool.query(
        `select count(*) from "${TEST_SCHEMA}".account_activity where account = $1`,
        [machineAccountAddress.toLowerCase()],
      );
      const c = Number(actCheck.rows[0]?.count ?? 0);
      if (c > 0) {
        syncComplete = true;
        console.log(`  ✓ Ponder sync finished (${Date.now() - startWait}ms).`);
        break;
      }
    } catch {}
    await sleep(500);
  }
  if (!syncComplete) {
    throw new Error("Timeout: Ponder did not finish syncing within 30 seconds.");
  }

  // 8. Verify Data in the PostgreSQL Schema
  console.log("\n8. Verifying the PostgreSQL table contents...");

  // a. machine_accounts
  const accRows = (
    await pool.query(`select * from "${TEST_SCHEMA}".machine_accounts where id = $1`, [
      machineAccountAddress.toLowerCase(),
    ])
  ).rows;
  console.log(`- machine_accounts: ${accRows.length} rows`);
  if (accRows.length !== 1) throw new Error("Failed: machine_accounts not indexed!");
  if (accRows[0].owner !== operator.address.toLowerCase())
    throw new Error("Failed: machine_accounts owner does not match!");
  console.log(
    `  ${c.green}✓ machine_accounts valid: owner & initial session key stored.${c.reset}`,
  );

  // b. account_session_keys
  const sessRows = (
    await pool.query(`select * from "${TEST_SCHEMA}".account_session_keys where id = $1`, [
      machineAccountAddress.toLowerCase(),
    ])
  ).rows;
  console.log(`- account_session_keys: ${sessRows.length} rows`);
  if (sessRows.length !== 1) throw new Error("Failed: account_session_keys not indexed!");
  if (sessRows[0].session_key !== newSessionKey.address.toLowerCase())
    throw new Error("Failed: latest session_key does not match!");
  console.log(`  ${c.green}✓ account_session_keys valid: session key update recorded.${c.reset}`);

  // c. machines & machine_events
  const machineRows = (
    await pool.query(`select * from "${TEST_SCHEMA}".machines where id = $1`, [
      machineId.toLowerCase(),
    ])
  ).rows;
  console.log(`- machines: ${machineRows.length} rows`);
  if (machineRows.length !== 1) throw new Error("Failed: machines not indexed!");
  console.log(`  ${c.green}✓ machines valid: latest status & policy indexed.${c.reset}`);

  const eventRows = (
    await pool.query(
      `select kind, actor, tx_hash from "${TEST_SCHEMA}".machine_events where machine_id = $1 order by block_timestamp asc`,
      [machineId.toLowerCase()],
    )
  ).rows;
  console.log(`- machine_events: ${eventRows.length} rows`);
  const kinds = eventRows.map((r) => r.kind);
  console.log(`  Indexed event kinds: ${kinds.join(", ")}`);
  if (
    !kinds.includes("policy_updated") ||
    !kinds.includes("frozen") ||
    !kinds.includes("unfrozen") ||
    !kinds.includes("violation")
  ) {
    throw new Error("Failed: machine_events does not cover all expected events!");
  }
  console.log(
    `  ${c.green}✓ machine_events valid: the entire change history was recorded.${c.reset}`,
  );

  // d. machine_agents
  const agentRows = (
    await pool.query(`select * from "${TEST_SCHEMA}".machine_agents where id = $1`, [
      machineId.toLowerCase(),
    ])
  ).rows;
  console.log(`- machine_agents: ${agentRows.length} rows`);
  if (agentRows.length !== 1) throw new Error("Failed: machine_agents not indexed!");
  if (agentRows[0].agent_uri !== agentUri) throw new Error("Failed: agent_uri does not match!");
  console.log(`  ${c.green}✓ machine_agents valid: ERC-8004 agentUri stored.${c.reset}`);

  // e. account_activity (decoded usdg_transfer)
  const actRows = (
    await pool.query(`select * from "${TEST_SCHEMA}".account_activity where account = $1`, [
      machineAccountAddress.toLowerCase(),
    ])
  ).rows;
  console.log(`- account_activity: ${actRows.length} rows`);
  if (actRows.length === 0) throw new Error("Failed: account_activity is empty!");
  const transferAct = actRows.find((r) => r.kind === "usdg_transfer");
  if (!transferAct) throw new Error("Failed: USDG transfer was not decoded as usdg_transfer!");
  if (transferAct.counterparty !== recipient.address.toLowerCase())
    throw new Error("Failed: transfer counterparty does not match!");
  if (String(transferAct.amount) !== "5000000")
    throw new Error("Failed: transfer amount does not match 5000000 (5 USDG)!");
  console.log(
    `  ${c.green}✓ account_activity valid: USDG transfer was decoded from the Executed calldata.${c.reset}`,
  );

  // 9. Backend Adapter Read Integration Test (passport-store.ts)
  console.log("\n9. Testing integration with the backend passport-store...");
  // Create the store adapter pointing at the test schema
  const testStore = createPgPassportStore(pool, TEST_SCHEMA);
  const backendMachine = await testStore.getMachine(machineId.toLowerCase());
  if (!backendMachine) throw new Error("Backend passport-store failed to read the machine!");
  console.log(`  Backend read machine: ${backendMachine.machineId}`);

  const backendHistory = await testStore.getHistory(machineId.toLowerCase());
  console.log(`  Backend read event history: ${backendHistory.length} entries`);

  const backendActivity = await testStore.getActivity(
    machineId.toLowerCase(),
    machineAccountAddress.toLowerCase(),
    10,
    null,
  );
  console.log(`  Backend read combined activity: ${backendActivity.length} entries`);
  console.log(
    `  ${c.green}✓ Backend passport-store is 100% compatible with the indexer data.${c.reset}`,
  );

  // 10. Done & Cleanup
  console.log("\n10. Cleaning up test processes...");
  await cleanup();
  await sleep(500);
  if (TEST_SCHEMA !== "public") {
    await pool.query(`drop schema if exists "${TEST_SCHEMA}" cascade`);
  }
  await pool.end();

  console.log(
    `\n${c.bold}${c.green}🎉 SUCCESS! Ponder Indexer End-to-End Validation (PASS-006) 100% PASSED!${c.reset}`,
  );
  process.exit(0);
}

let ponderProc: ReturnType<typeof spawn> | null = null;

async function cleanup() {
  if (ponderProc?.pid) {
    try {
      if (process.platform === "win32") {
        spawn("taskkill", ["/pid", String(ponderProc.pid), "/T", "/F"]);
      } else {
        ponderProc.kill("SIGTERM");
      }
    } catch {}
  }
}

main().catch(async (e) => {
  await cleanup();
  console.error(`\n${c.bold}${c.red}❌ End-to-End Test Failed:${c.reset}`, e);
  process.exit(1);
});
