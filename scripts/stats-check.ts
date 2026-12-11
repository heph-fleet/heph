/**
 * T1 of the stats brief: compares the figures on /v1/stats with a count made straight from the
 * chain by a different route. Read-only; it needs no key and sends no transaction.
 *
 *   bun scripts/stats-check.ts [api-url]
 *
 * A figure can differ for a good reason: an event of the last few minutes (the API keeps its
 * figures up to ten minutes). Run it again before reading a difference as an error.
 */
import { EXCLUDED_TXS, TEAM_WALLET } from "../shared/config/stats";
import { ACCOUNT_V3_FIRST_BLOCK } from "../shared/config/account-v3";
import { getActiveChain } from "../shared/chains";
import { findContractAddress } from "../shared/contracts";
import { VENDOR_ADDRESSES } from "../shared/contracts/vendors";
import { releases } from "../shared/roadmap";
import {
  createPublicClient,
  formatUnits,
  http,
  parseAbi,
  parseAbiItem,
  type Address,
  type Hex,
} from "viem";

const CHAIN_ID = 4663;
const API = (process.argv[2] ?? process.env.API_URL ?? "https://api.hephfleet.tech").replace(
  /\/+$/,
  "",
);
const DEAD: Address = "0x000000000000000000000000000000000000dEaD";
const TEAM: Address = TEAM_WALLET;

const client = createPublicClient({
  chain: getActiveChain(CHAIN_ID),
  transport: http("https://rpc.mainnet.chain.robinhood.com", { timeout: 30_000, retryCount: 3 }),
});

const registry = findContractAddress(CHAIN_ID, "MachineRegistry") as Address;
const anchor = findContractAddress(CHAIN_ID, "AnamnesisAnchor") as Address;
const factoryV3 = findContractAddress(CHAIN_ID, "HephAccountFactoryV3") as Address;
const usdg = findContractAddress(CHAIN_ID, "USDG") as Address;
const heph = findContractAddress(CHAIN_ID, "HEPH") as Address;

const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const registryAbi = parseAbi([
  "function isFrozen(bytes32) view returns (bool)",
  "event MachineRegistered(bytes32 indexed machineId, address indexed operator, address indexed account, address signer, bytes32 attestationHash)",
]);
const epochEvent = parseAbiItem(
  "event EpochAnchored(uint64 indexed epoch, bytes32 root, bytes32 prevRoot, uint32 machineCount, uint32 recordCount, bool urgent)",
);
const accountCreated = parseAbiItem(
  "event AccountCreated(address indexed account, address indexed owner, address sessionKey, uint256 salt)",
);
const transfer = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);

/** Reads logs in ranges the node accepts, halving a range that it refuses. */
async function logsOf<T>(
  read: (from: bigint, to: bigint) => Promise<T[]>,
  fromBlock: bigint,
  toBlock: bigint,
): Promise<T[]> {
  const out: T[] = [];
  let from = fromBlock;
  let step = 2_000_000n;
  while (from <= toBlock) {
    const to = from + step - 1n > toBlock ? toBlock : from + step - 1n;
    try {
      out.push(...(await read(from, to)));
      from = to + 1n;
    } catch (error) {
      if (step <= 5_000n) throw error;
      step /= 2n;
    }
  }
  return out;
}

const blockOf = async (tx: Hex) => (await client.getTransactionReceipt({ hash: tx })).blockNumber;

interface Row {
  figure: string;
  page: string;
  chain: string;
  same: string;
  how: string;
}

const trim = (text: string) => (text.includes(".") ? text.replace(/\.?0+$/, "") : text);
const same = (a: string, b: string) => (trim(a) === trim(b) ? "yes" : "NO");

async function main() {
  let body: {
    data: {
      asOf: string;
      block: number | null;
      stats: { key: string; status: string; value?: unknown }[];
    };
  } = { data: { asOf: "not read", block: null, stats: [] } };
  try {
    const res = await fetch(`${API}/v1/stats`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`answered ${res.status}`);
    body = await res.json();
  } catch (error) {
    console.error(`The API figures could not be read (${(error as Error).message}); only the chain side is shown.
`);
  }
  const page = (key: string) => {
    const stat = body.data.stats.find((s) => s.key === key);
    return stat?.status === "ok" ? String(stat.value) : "unavailable";
  };

  const head = await client.getBlockNumber();
  const rows: Row[] = [];
  const add = (figure: string, key: string, chain: string, how: string) =>
    rows.push({ figure, page: page(key), chain, same: same(page(key), chain), how });

  // Machines: every MachineRegistered event, then whether each machine is frozen now.
  const registryFrom = await blockOf(
    releases.at(-1)!.contracts.find((c) => c.name === "MachineRegistry")!.deployTx,
  );
  const registered = await logsOf(
    (from, to) =>
      client.getLogs({
        address: registry,
        event: registryAbi[1],
        fromBlock: from,
        toBlock: to,
      }),
    registryFrom,
    head,
  );
  const skipRegistered = new Set(
    EXCLUDED_TXS.filter((e) => e.keys.includes("machines.registered")).map((e) =>
      e.tx.toLowerCase(),
    ),
  );
  const ids = [
    ...new Set(
      registered
        .filter((log) => !skipRegistered.has(String(log.transactionHash).toLowerCase()))
        .map((log) => log.args.machineId as Hex),
    ),
  ];
  add(
    "Machine passports registered",
    "machines.registered",
    String(ids.length),
    "MachineRegistered events",
  );
  const frozen = (
    await Promise.all(
      ids.map((id) =>
        client.readContract({
          address: registry,
          abi: registryAbi,
          functionName: "isFrozen",
          args: [id],
        }),
      ),
    )
  ).filter(Boolean).length;
  add("Machines currently frozen", "machines.frozen", String(frozen), "isFrozen on the registry");

  // Memory: every EpochAnchored event.
  const anchorFrom = await blockOf(
    releases.flatMap((r) => r.contracts).find((c) => c.name === "AnamnesisAnchor")!.deployTx,
  );
  const epochs = await logsOf(
    (from, to) =>
      client.getLogs({ address: anchor, event: epochEvent, fromBlock: from, toBlock: to }),
    anchorFrom,
    head,
  );
  add(
    "Epochs anchored",
    "memory.epochsAnchored",
    String(new Set(epochs.map((e) => e.args.epoch)).size),
    "EpochAnchored events",
  );
  add(
    "Records anchored",
    "memory.recordsAnchored",
    String(epochs.reduce((sum, e) => sum + Number(e.args.recordCount), 0)),
    "sum of recordCount in EpochAnchored",
  );

  // Bazaar: USDG sent by a machine account of the V3 factory to a listed vendor address.
  const v3From = BigInt(ACCOUNT_V3_FIRST_BLOCK[CHAIN_ID]!);
  const accounts = (
    await logsOf(
      (from, to) =>
        client.getLogs({ address: factoryV3, event: accountCreated, fromBlock: from, toBlock: to }),
      v3From,
      head,
    )
  ).map((log) => log.args.account as Address);
  const vendorAddresses = Object.values(VENDOR_ADDRESSES[CHAIN_ID] ?? {}).flat() as Address[];
  const paid =
    accounts.length === 0
      ? []
      : await logsOf(
          (from, to) =>
            client.getLogs({
              address: usdg,
              event: transfer,
              args: { from: accounts, to: vendorAddresses },
              fromBlock: from,
              toBlock: to,
            }),
          v3From,
          head,
        );
  const skip = (key: string) =>
    new Set(EXCLUDED_TXS.filter((e) => e.keys.includes(key)).map((e) => e.tx.toLowerCase()));
  const counted = (key: string) =>
    paid.filter((log) => !skip(key).has(String(log.transactionHash).toLowerCase()));
  add(
    "Machine purchases",
    "bazaar.machinePurchases",
    String(counted("bazaar.machinePurchases").length),
    "USDG transfers from V3 accounts to listed vendors, without the excluded ones",
  );
  add(
    "USDG spent by machines",
    "bazaar.usdgSpent",
    formatUnits(
      counted("bazaar.usdgSpent").reduce((sum, log) => sum + (log.args.value as bigint), 0n),
      6,
    ),
    "same transfers, added",
  );

  // Token.
  const balance = (token: Address, who: Address) =>
    client.readContract({ address: token, abi: erc20, functionName: "balanceOf", args: [who] });
  add(
    "Total $HEPH burned",
    "token.hephBurned",
    formatUnits(await balance(heph, DEAD), 18),
    "balanceOf the burn address",
  );
  add(
    "Team wallet balance",
    "token.teamWalletBalance",
    formatUnits(await balance(heph, TEAM), 18),
    "balanceOf the team wallet",
  );

  // Ships.
  add("Releases", "ships.releases", String(releases.length), "shared/roadmap.ts");

  console.log(
    `API: ${API}  as of ${body.data.asOf}  block ${body.data.block}  (chain head ${head})\n`,
  );
  console.log("| Figure | Page / API | From the chain | Same? | How it was counted |");
  console.log("|---|---|---|---|---|");
  for (const row of rows) {
    console.log(`| ${row.figure} | ${row.page} | ${row.chain} | ${row.same} | ${row.how} |`);
  }
  console.log(
    `\n${rows.filter((r) => r.same === "yes").length} of ${rows.length} figures are the same.`,
  );
  process.exitCode = rows.every((r) => r.same === "yes") ? 0 : 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
});
