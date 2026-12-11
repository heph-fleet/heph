/**
 * Reads the raw rows behind the public figures: the indexer schema (read-only), the Anamnesis
 * tables, the simulator log, and the chain. Nothing is cached here; the service does that.
 */
import { ANAMNESIS_EVENT_TYPE } from "@heph/anamnesis";
import { REFUSED_ATTEMPTS, TEAM_WALLET } from "@heph/shared/config/stats";
import { getActiveChain } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";
import { createPublicClient, http, parseAbi, type Address } from "viem";
import { APP_SCHEMA, pool } from "../../db/connection";
import { createDefaultBurnReader, type BurnReader } from "../burn-reader";
import { createPgBazaarStore, bazaarChainId, countablePurchase } from "../bazaar-stats";
import type { StatsSources } from "./definitions";
import { verifyRefusal } from "./refusals";

const SCHEMA_RE = /^[a-z_][a-z0-9_]*$/;

function ponderSchema(): string {
  const schema = process.env.PONDER_SCHEMA ?? "ponder";
  if (!SCHEMA_RE.test(schema)) throw new Error("PONDER_SCHEMA is invalid");
  return schema;
}

const BALANCE_ABI = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const ANCHORED_STATUSES = ["Anchored", "Posted to Ethereum", "Final"];

export function createPgStatsSources(
  deps: { burns?: BurnReader | null; rpcUrl?: string } = {},
): StatsSources {
  const chainId = bazaarChainId();
  const chain = getActiveChain(chainId);
  const client = createPublicClient({
    chain,
    transport: http(deps.rpcUrl ?? process.env.RPC_URL ?? chain.rpcUrls.default.http[0], {
      timeout: 20_000,
      retryCount: 2,
      retryDelay: 1_000,
    }),
  });
  const burns = deps.burns === undefined ? createDefaultBurnReader() : deps.burns;
  const bazaar = createPgBazaarStore();
  const app = `"${APP_SCHEMA}"`;

  async function recordsOf(where: string, params: unknown[]) {
    const { rows } = await pool.query(
      `select machine_id, seq, timestamp, tx_hash from ${app}.memory_records r where ${where}`,
      params,
    );
    return rows.map((row) => ({
      machineId: String(row.machine_id).toLowerCase(),
      seq: Number(row.seq),
      timestamp: Number(row.timestamp),
      txHash: (row.tx_hash as string | null) ?? null,
    }));
  }

  async function simRows(kindSql: string) {
    const { rows } = await pool.query(
      `select id, tx_hash, extract(epoch from created_at)::bigint as ts
       from ${app}.sim_actions where ${kindSql} order by id`,
    );
    return rows.map((row) => ({
      id: Number(row.id),
      timestamp: Number(row.ts),
      txHash: (row.tx_hash as string | null) ?? null,
    }));
  }

  return {
    async head() {
      return { block: Number(await client.getBlockNumber()) };
    },

    async machines() {
      const { rows } = await pool.query(
        `select id, account, registered_at, registered_tx, frozen from "${ponderSchema()}".machines`,
      );
      return rows.map((row) => ({
        machineId: String(row.id).toLowerCase(),
        account: String(row.account).toLowerCase(),
        registeredAt: Number(row.registered_at),
        registeredTx: String(row.registered_tx),
        frozen: Boolean(row.frozen),
      }));
    },

    async witnessKeys() {
      const { rows } = await pool.query(
        `select machine_id, registered_tx, registered_at from ${app}.histor_witness_keys
         where status = 'active'`,
      );
      return rows.map((row) => ({
        machineId: String(row.machine_id).toLowerCase(),
        txHash: String(row.registered_tx),
        timestamp: Number(row.registered_at),
      }));
    },

    async freezes() {
      const schema = ponderSchema();
      const sentinel = await pool.query(
        `select machine_id, tx_hash, block_timestamp from "${schema}".sentinel_events
         where kind = 'machine_frozen' and machine_id is not null`,
      );
      const sentinelTx = new Set(sentinel.rows.map((row) => String(row.tx_hash).toLowerCase()));
      const manual = await pool.query(
        `select machine_id, tx_hash, block_timestamp from "${schema}".machine_events
         where kind = 'frozen'`,
      );
      const toRow = (row: Record<string, unknown>, bySentinel: boolean) => ({
        machineId: String(row.machine_id).toLowerCase(),
        txHash: String(row.tx_hash),
        timestamp: Number(row.block_timestamp),
        bySentinel,
      });
      return [
        ...sentinel.rows.map((row) => toRow(row, true)),
        ...manual.rows
          .filter((row) => !sentinelTx.has(String(row.tx_hash).toLowerCase()))
          .map((row) => toRow(row, false)),
      ];
    },

    async purchases() {
      const rows = await bazaar.records([ANAMNESIS_EVENT_TYPE.VENDOR_PURCHASE]);
      return rows
        .filter((row) => countablePurchase(row, chainId))
        .map((row) => ({
          machineId: row.machineId.toLowerCase(),
          seq: row.seq,
          timestamp: row.timestamp,
          amountUsdg: String(row.payload.amountUsdg),
          txHash: String(row.payload.txHash),
          vendorId: String(row.payload.vendorId),
        }));
    },

    async anchored() {
      const { rows } = await pool.query(
        `select me.epoch, me.machine_id, (me.to_seq - me.from_seq + 1) as records,
                e.tx_hash, extract(epoch from e.anchored_at)::bigint as anchored_at
         from ${app}.memory_machine_epochs me
         join ${app}.memory_epochs e on e.epoch = me.epoch
         where e.status = any($1::text[])`,
        [ANCHORED_STATUSES],
      );
      return rows.map((row) => ({
        epoch: Number(row.epoch),
        machineId: String(row.machine_id).toLowerCase(),
        records: Number(row.records),
        txHash: (row.tx_hash as string | null) ?? null,
        anchoredAt: row.anchored_at === null ? null : Number(row.anchored_at),
      }));
    },

    attestedRecords: () => recordsOf("r.evidence = 2", []),

    vendorReceipts: () => recordsOf("r.type = $1", [ANAMNESIS_EVENT_TYPE.VENDOR_RECEIPT]),

    async chainLinks() {
      // Every record must follow the one before it: the next number and the previous hash.
      const { rows } = await pool.query(
        `select machine_id, bool_and(linked) as intact from (
           select machine_id,
                  seq = coalesce(lag(seq) over w, 0) + 1
                    and (lag(record_hash) over w is null or prev_hash = lag(record_hash) over w)
                    as linked
           from ${app}.memory_records
           window w as (partition by machine_id order by seq)
         ) t group by machine_id`,
      );
      return rows.map((row) => ({
        machineId: String(row.machine_id).toLowerCase(),
        intact: Boolean(row.intact),
      }));
    },

    simPayments: () => simRows("kind = 'payment' and status = 'confirmed'"),

    simHijacks: () => simRows("kind = 'hijack' and status <> 'failed'"),

    async burns() {
      if (!burns) throw new Error("Burn reader is not configured");
      return burns.read();
    },

    async keyPauses() {
      // The freeze a pause answered is the latest freeze of that machine before the pause.
      const { rows } = await pool.query(
        `select p.machine_id, extract(epoch from p.paused_at)::bigint as paused_at,
                f.tx_hash, f.block_timestamp
         from ${app}.offrouter_pauses p
         join lateral (
           select e.tx_hash, e.block_timestamp from "${ponderSchema()}".machine_events e
           where e.kind = 'frozen' and lower(e.machine_id) = lower(p.machine_id)
             and e.block_timestamp <= extract(epoch from p.paused_at)
           order by e.block_timestamp desc limit 1
         ) f on true`,
      );
      return rows.map((row) => ({
        machineId: String(row.machine_id).toLowerCase(),
        pausedAt: Number(row.paused_at),
        freezeTx: String(row.tx_hash),
        freezeTimestamp: Number(row.block_timestamp),
      }));
    },

    async refusals() {
      const entryPoint = findContractAddress(chainId, "EntryPoint") as Address | undefined;
      const usdg = findContractAddress(chainId, "USDG") as Address | undefined;
      if (!entryPoint || !usdg) throw new Error("EntryPoint or USDG address is not configured");
      const { rows } = await pool.query(`select id, account from "${ponderSchema()}".machines`);
      const accounts = new Map<string, string>(
        rows.map((row) => [String(row.account).toLowerCase(), String(row.id).toLowerCase()]),
      );
      const chain = {
        getTransaction: async (hash: `0x${string}`) => {
          const tx = await client.getTransaction({ hash });
          return { to: tx.to, input: tx.input };
        },
        getReceipt: (hash: `0x${string}`) => client.getTransactionReceipt({ hash }),
        getBlockTimestamp: async (blockNumber: bigint) =>
          Number((await client.getBlock({ blockNumber })).timestamp),
      };
      const checked = await Promise.all(
        REFUSED_ATTEMPTS.map(async (attempt) => ({
          attempt,
          result: await verifyRefusal({ chain, entryPoint, usdg, accounts, attempt }),
        })),
      );
      return {
        rows: checked.flatMap(({ result }) => (result.ok ? [result.row] : [])),
        unverified: checked.flatMap(({ attempt, result }) =>
          result.ok ? [] : [{ tx: attempt.tx, why: result.why }],
        ),
      };
    },

    async teamWalletHeph() {
      const token = findContractAddress(chainId, "HEPH") as Address | undefined;
      if (!token) throw new Error("HEPH token address is not configured");
      return client.readContract({
        address: token,
        abi: BALANCE_ABI,
        functionName: "balanceOf",
        args: [TEAM_WALLET],
      });
    },
  };
}
