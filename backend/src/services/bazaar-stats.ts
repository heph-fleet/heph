/**
 * Public Bazaar figures, computed from Anamnesis records only: a machine purchase is a
 * `VENDOR_PURCHASE` record, written from a payment the machine's own account made.
 */
import { ANAMNESIS_EVENT_TYPE } from "@heph/anamnesis";
import { VENDOR_ADDRESSES } from "@heph/shared/contracts/vendors";
import { getActiveChainId } from "@heph/shared/chains";
import { formatUnits, parseUnits } from "viem";
import { APP_SCHEMA, pool } from "../db/connection";
import { excludeSimSql } from "./sim/identity";

const RECENT = 10;

export interface BazaarRecordRow {
  machineId: string;
  seq: number;
  type: number;
  timestamp: number;
  payload: Record<string, unknown>;
}

export interface BazaarPurchase {
  machineId: string;
  seq: number;
  timestamp: number;
  amountUsdg: string;
  txHash: string;
}

export interface BazaarVendorStats {
  purchases: number;
  totalUsdg: string;
  machines: number;
  /** Signed receipts from this vendor whose signature HEPH checked and accepted. */
  receiptsVerified: number;
  recent: BazaarPurchase[];
}

export interface BazaarStore {
  records(types: number[], machineId?: string): Promise<BazaarRecordRow[]>;
}

const VENDOR_SETTING_TYPES: number[] = [
  ANAMNESIS_EVENT_TYPE.VENDOR_ENABLED,
  ANAMNESIS_EVENT_TYPE.VENDOR_UPDATED,
  ANAMNESIS_EVENT_TYPE.VENDOR_DISABLED,
];

/**
 * A purchase counts only when it went to an address we list for that vendor: an account owner
 * can name any address under any vendor id.
 */
export function countablePurchase(row: BazaarRecordRow, chainId: number): boolean {
  const { vendorId, recipient, listedAddress } = row.payload;
  if (row.type !== ANAMNESIS_EVENT_TYPE.VENDOR_PURCHASE || listedAddress !== true) return false;
  const listed = VENDOR_ADDRESSES[chainId]?.[String(vendorId)] ?? [];
  return listed.some((a) => a.toLowerCase() === String(recipient).toLowerCase());
}

const toPurchase = (row: BazaarRecordRow): BazaarPurchase => ({
  machineId: row.machineId,
  seq: row.seq,
  timestamp: row.timestamp,
  amountUsdg: String(row.payload.amountUsdg),
  txHash: String(row.payload.txHash),
});

const newestFirst = (a: BazaarRecordRow, b: BazaarRecordRow) =>
  b.timestamp - a.timestamp || b.seq - a.seq;

/** Figures per listed vendor; a listed vendor without purchases shows zero. */
export function vendorStats(
  rows: BazaarRecordRow[],
  chainId: number,
): Record<string, BazaarVendorStats> {
  const counted = rows.filter((row) => countablePurchase(row, chainId)).sort(newestFirst);
  return Object.fromEntries(
    Object.keys(VENDOR_ADDRESSES[chainId] ?? {}).map((vendorId) => {
      const own = counted.filter((row) => row.payload.vendorId === vendorId);
      const total = own.reduce(
        (sum, row) => sum + parseUnits(String(row.payload.amountUsdg), 6),
        0n,
      );
      return [
        vendorId,
        {
          purchases: own.length,
          totalUsdg: formatUnits(total, 6),
          machines: new Set(own.map((row) => row.machineId)).size,
          // An invalid receipt is a record of another type, so it is never counted here.
          receiptsVerified: rows.filter(
            (row) =>
              row.type === ANAMNESIS_EVENT_TYPE.VENDOR_RECEIPT && row.payload.vendor === vendorId,
          ).length,
          recent: own.slice(0, RECENT).map(toPurchase),
        },
      ];
    }),
  );
}

/** The vendors one machine has enabled, from its latest setting record per vendor. */
export function machineVendors(rows: BazaarRecordRow[], chainId: number) {
  const latest = new Map<string, BazaarRecordRow>();
  for (const row of [...rows].sort((a, b) => -newestFirst(a, b))) {
    if (VENDOR_SETTING_TYPES.includes(row.type)) latest.set(String(row.payload.vendorId), row);
  }
  return {
    enabled: [...latest]
      .filter(([, row]) => row.type !== ANAMNESIS_EVENT_TYPE.VENDOR_DISABLED)
      .map(([vendorId, row]) => ({
        vendorId,
        perPaymentUsdg: String(row.payload.perPaymentUsdg),
        dailyUsdg: String(row.payload.dailyUsdg),
        seq: row.seq,
      })),
    recentPurchases: rows
      .filter((row) => countablePurchase(row, chainId))
      .sort(newestFirst)
      .slice(0, RECENT)
      .map((row) => ({ vendorId: String(row.payload.vendorId), ...toPurchase(row) })),
  };
}

export const bazaarChainId = () => Number(process.env.CHAIN_ID ?? getActiveChainId());

export function createPgBazaarStore(): BazaarStore {
  return {
    async records(types, machineId) {
      const { rows } = await pool.query(
        `select r.machine_id, r.seq, r.type, r.timestamp, s.canonical_payload
         from "${APP_SCHEMA}".memory_records r
         join "${APP_SCHEMA}".memory_salts s on s.record_id = r.id
         where r.type = any($1::int[]) and s.shredded = false
           and ($2::text is null or r.machine_id = $2) and ${excludeSimSql("r.machine_id")}`,
        [types, machineId ?? null],
      );
      return rows.map((row) => ({
        machineId: row.machine_id as string,
        seq: Number(row.seq),
        type: Number(row.type),
        timestamp: Number(row.timestamp),
        payload: JSON.parse(row.canonical_payload as string) as Record<string, unknown>,
      }));
    },
  };
}
