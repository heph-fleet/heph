/**
 * What each public figure is and how it is computed. Every figure is built from a list of
 * items, so the number and the list behind it cannot disagree. Nothing here is typed by hand.
 */
import {
  EXCLUDED_TXS,
  HIJACK_STOP_WINDOW_SEC,
  REFUSAL_LABEL,
  TEAM_WALLET,
} from "@heph/shared/config/stats";
import { formatUnits, parseUnits } from "viem";
import type { Release } from "@heph/shared/roadmap";
import type { BurnSnapshot } from "../burn-reader";
import type { RefusalRow } from "./refusals";
import type { Breakdown, MachineKind, StatCategory, StatItem, StatValue } from "./types";

export interface MachineRow {
  machineId: string;
  /** The machine account, lowercase. */
  account: string;
  registeredAt: number;
  registeredTx: string;
  frozen: boolean;
}

export interface FreezeRow {
  machineId: string;
  txHash: string;
  timestamp: number;
  bySentinel: boolean;
}

export interface PurchaseRow {
  machineId: string;
  seq: number;
  timestamp: number;
  amountUsdg: string;
  txHash: string;
  vendorId: string;
}

export interface RecordRow {
  machineId: string;
  seq: number;
  timestamp: number;
  txHash: string | null;
}

export interface AnchoredRow {
  epoch: number;
  machineId: string;
  records: number;
  txHash: string | null;
  anchoredAt: number | null;
}

export interface SimActionRow {
  id: number;
  timestamp: number;
  txHash: string | null;
}

export interface KeyPauseRow {
  machineId: string;
  /** When HEPH paused the vendor key, epoch seconds. */
  pausedAt: number;
  /** The freeze it answered: its transaction and block time. */
  freezeTx: string;
  freezeTimestamp: number;
}

export interface StatsSources {
  head(): Promise<{ block: number }>;
  machines(): Promise<MachineRow[]>;
  witnessKeys(): Promise<{ machineId: string; txHash: string; timestamp: number }[]>;
  freezes(): Promise<FreezeRow[]>;
  purchases(): Promise<PurchaseRow[]>;
  anchored(): Promise<AnchoredRow[]>;
  attestedRecords(): Promise<RecordRow[]>;
  vendorReceipts(): Promise<RecordRow[]>;
  chainLinks(): Promise<{ machineId: string; intact: boolean }[]>;
  simPayments(): Promise<SimActionRow[]>;
  simHijacks(): Promise<SimActionRow[]>;
  burns(): Promise<BurnSnapshot>;
  teamWalletHeph(): Promise<bigint>;
  keyPauses(): Promise<KeyPauseRow[]>;
  refusals(): Promise<{ rows: RefusalRow[]; unverified: { tx: string; why: string }[] }>;
}

export interface DefinitionContext {
  sources: StatsSources;
  kindOf(machineId: string): MachineKind;
  simMachineId(): string | null;
  explorer(path: "tx" | "address", value: string): string;
  siteUrl(path: string): string;
  releases: readonly Release[];
  vendors: readonly { id: string; name: string; status: string; website: string }[];
  /** Seconds since epoch; injected so tests are exact. */
  nowSec: number;
  hephDecimals: number;
}

export interface Definition {
  key: string;
  label: string;
  category: StatCategory;
  hasHistory?: boolean;
  compute(ctx: DefinitionContext): Promise<StatValue>;
}

/** Whole seconds from the freeze block to the pause; never below zero. */
const seconds = (row: KeyPauseRow) => Math.max(0, row.pausedAt - row.freezeTimestamp);

const newest = (a: StatItem, b: StatItem) => (b.timestamp ?? 0) - (a.timestamp ?? 0);

const KINDS: MachineKind[] = ["reference", "simulation", "thirdParty"];

function split(items: StatItem[], weighted = false): Breakdown {
  const out: Breakdown = {};
  for (const kind of KINDS) {
    out[kind] = items
      .filter((item) => item.kind === kind)
      .reduce((sum, item) => sum + (weighted ? (item.weight ?? 1) : 1), 0);
  }
  return out;
}

const count = (items: StatItem[], extra: Partial<StatValue> = {}): StatValue => ({
  value: items.length,
  unit: "count",
  items,
  breakdown: split(items),
  ...extra,
});

const passportUrl = (ctx: DefinitionContext, machineId: string) =>
  ctx.siteUrl(`/passport/${machineId}`);

function txItem(
  ctx: DefinitionContext,
  row: { machineId: string; txHash: string; timestamp: number },
  label: string,
  id = row.txHash,
): StatItem {
  return {
    id,
    label,
    timestamp: row.timestamp,
    machineId: row.machineId,
    kind: ctx.kindOf(row.machineId),
    txHash: row.txHash,
    url: ctx.explorer("tx", row.txHash),
  };
}

function recordItem(ctx: DefinitionContext, row: RecordRow, label: string): StatItem {
  return {
    id: `${row.machineId}:${row.seq}`,
    label,
    timestamp: row.timestamp,
    machineId: row.machineId,
    kind: ctx.kindOf(row.machineId),
    ...(row.txHash ? { txHash: row.txHash } : {}),
    url: row.txHash ? ctx.explorer("tx", row.txHash) : passportUrl(ctx, row.machineId),
  };
}

/** Rows without the test transactions listed for the key. */
export function withoutExcluded<T extends { txHash: string }>(rows: T[], key: string): T[] {
  const skip = new Set(
    EXCLUDED_TXS.filter((e) => e.keys.includes(key)).map((e) => e.tx.toLowerCase()),
  );
  return rows.filter((row) => !skip.has(row.txHash.toLowerCase()));
}

function purchaseItems(ctx: DefinitionContext, rows: PurchaseRow[]): StatItem[] {
  return rows
    .map((row) => ({
      ...txItem(ctx, row, `${row.amountUsdg} USDG to ${row.vendorId}`),
      id: `${row.machineId}:${row.seq}`,
    }))
    .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
}

function refusalItems(ctx: DefinitionContext, rows: RefusalRow[]): StatItem[] {
  return rows
    .map((row) => ({
      ...txItem(ctx, row, `Refused: ${REFUSAL_LABEL[row.reason].toLowerCase()}`),
    }))
    .sort(newest);
}

/** One item per anchoring epoch; the weight is the number of records it anchored. */
function epochItems(ctx: DefinitionContext, rows: AnchoredRow[]): StatItem[] {
  const byEpoch = new Map<number, AnchoredRow[]>();
  for (const row of rows) byEpoch.set(row.epoch, [...(byEpoch.get(row.epoch) ?? []), row]);
  return [...byEpoch]
    .map(([epoch, group]) => {
      const first = group[0]!;
      const total = group.reduce((sum, row) => sum + row.records, 0);
      return {
        id: `epoch-${epoch}`,
        label: `Epoch ${epoch}: ${total} records`,
        timestamp: first.anchoredAt,
        ...(first.txHash ? { txHash: first.txHash } : {}),
        url: first.txHash ? ctx.explorer("tx", first.txHash) : ctx.siteUrl("/anamnesis"),
        weight: total,
      } satisfies StatItem;
    })
    .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
}

const simOnly = (ctx: DefinitionContext, sim: string | null) => {
  if (!sim) throw new Error("The simulator machine is not configured");
  return sim;
};

export const DEFINITIONS: Definition[] = [
  // A. Machines
  {
    key: "machines.registered",
    label: "Machine passports registered",
    category: "machines",
    async compute(ctx) {
      const rows = withoutExcluded(
        (await ctx.sources.machines()).map((row) => ({ ...row, txHash: row.registeredTx })),
        "machines.registered",
      );
      const items = rows
        .map((row): StatItem => ({
          id: row.machineId,
          label: "Registered machine",
          timestamp: row.registeredAt,
          machineId: row.machineId,
          kind: ctx.kindOf(row.machineId),
          txHash: row.registeredTx,
          url: ctx.explorer("tx", row.registeredTx),
        }))
        .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
      return count(items);
    },
  },
  {
    key: "machines.withWitnessKey",
    label: "Machines with a witness key",
    category: "machines",
    async compute(ctx) {
      const rows = await ctx.sources.witnessKeys();
      const seen = new Set<string>();
      const items = rows
        .filter((row) => (seen.has(row.machineId) ? false : (seen.add(row.machineId), true)))
        .map((row) => txItem(ctx, row, "Witness key registered", row.machineId));
      return count(items);
    },
  },
  {
    key: "machines.frozen",
    label: "Machines currently frozen",
    category: "machines",
    async compute(ctx) {
      const rows = (await ctx.sources.machines()).filter((row) => row.frozen);
      const items = rows.map((row): StatItem => ({
        id: row.machineId,
        label: "Frozen machine",
        timestamp: null,
        machineId: row.machineId,
        kind: ctx.kindOf(row.machineId),
        url: passportUrl(ctx, row.machineId),
      }));
      return count(items);
    },
  },
  // B. Bazaar
  {
    key: "bazaar.machinePurchases",
    label: "Machine purchases",
    category: "bazaar",
    hasHistory: true,
    async compute(ctx) {
      const rows = withoutExcluded(await ctx.sources.purchases(), "bazaar.machinePurchases");
      return count(purchaseItems(ctx, rows), {
        note: "Payments from a machine's own account to a listed vendor address. Payments from an operator wallet are not counted.",
      });
    },
  },
  {
    key: "bazaar.usdgSpent",
    label: "USDG spent by machines",
    category: "bazaar",
    async compute(ctx) {
      const rows = withoutExcluded(await ctx.sources.purchases(), "bazaar.usdgSpent");
      const total = (list: PurchaseRow[]) =>
        formatUnits(
          list.reduce((sum, row) => sum + parseUnits(row.amountUsdg, 6), 0n),
          6,
        );
      const breakdown: Breakdown = {};
      for (const kind of KINDS)
        breakdown[kind] = total(rows.filter((r) => ctx.kindOf(r.machineId) === kind));
      return { value: total(rows), unit: "usdg", items: purchaseItems(ctx, rows), breakdown };
    },
  },
  {
    key: "bazaar.vendors",
    label: "Vendors",
    category: "bazaar",
    async compute(ctx) {
      const items = ctx.vendors.map((vendor): StatItem => ({
        id: vendor.id,
        label: `${vendor.name} (${vendor.status})`,
        timestamp: null,
        url: ctx.siteUrl(`/bazaar/${vendor.id}`),
      }));
      return { value: items.length, unit: "count", items };
    },
  },
  {
    key: "bazaar.paymentsRefused",
    label: "Payments refused",
    category: "bazaar",
    async compute(ctx) {
      const { rows, unverified } = await ctx.sources.refusals();
      const counted = withoutExcluded(rows, "bazaar.paymentsRefused");
      const items = refusalItems(ctx, counted);
      const byReason = Object.entries(REFUSAL_LABEL)
        .map(
          ([reason, label]) => [label, counted.filter((r) => r.reason === reason).length] as const,
        )
        .filter(([, n]) => n > 0)
        .map(([label, n]) => `${label} ${n}`);
      const notes = [
        "Payment attempts a machine account refused, found as failed transactions on the chain.",
        "Attempts stopped before they were sent leave no transaction and are not counted.",
        ...(byReason.length ? [byReason.join(" · ")] : []),
        ...(unverified.length
          ? [
              `${unverified.length} listed attempt(s) did not pass the chain check and are not counted.`,
            ]
          : []),
      ];
      return { ...count(items), note: notes.join(" ") };
    },
  },
  {
    key: "bazaar.usdgLeaked",
    label: "USDG leaked from refused payments",
    category: "bazaar",
    async compute(ctx) {
      const { rows } = await ctx.sources.refusals();
      const counted = withoutExcluded(rows, "bazaar.usdgLeaked");
      const total = counted.reduce((sum, row) => sum + row.leakedUsdg, 0n);
      return {
        value: formatUnits(total, 6),
        unit: "usdg",
        items: refusalItems(ctx, counted),
        note: `Read from the USDG transfers out of the machine account in ${counted.length} refused transaction(s).`,
      };
    },
  },
  // C. Safety
  {
    key: "safety.freezesBySentinel",
    label: "Freezes by Sentinel",
    category: "safety",
    hasHistory: true,
    async compute(ctx) {
      const rows = (await ctx.sources.freezes()).filter((row) => row.bySentinel);
      return count(rows.map((row) => txItem(ctx, row, "Frozen by Sentinel")).sort(newest));
    },
  },
  {
    key: "safety.freezesByOperators",
    label: "Freezes by operators",
    category: "safety",
    async compute(ctx) {
      const rows = (await ctx.sources.freezes()).filter((row) => !row.bySentinel);
      return count(rows.map((row) => txItem(ctx, row, "Frozen by the operator")).sort(newest));
    },
  },
  {
    key: "safety.freezeToKeyPaused",
    label: "Freeze to vendor key paused (latest)",
    category: "safety",
    async compute(ctx) {
      const rows = (await ctx.sources.keyPauses()).sort((a, b) => b.pausedAt - a.pausedAt);
      const items = rows.map((row): StatItem => ({
        id: `${row.machineId}:${row.pausedAt}`,
        label: `Key paused ${seconds(row)} s after the freeze`,
        timestamp: row.pausedAt,
        machineId: row.machineId,
        kind: ctx.kindOf(row.machineId),
        txHash: row.freezeTx,
        url: ctx.explorer("tx", row.freezeTx),
      }));
      const note =
        "From the freeze block to the moment HEPH paused the vendor key, read from HEPH's pause log. One-second resolution; the server and the chain clocks can differ by about a second.";
      const latest = rows[0];
      if (!latest)
        return { value: "none yet", unit: "text", items, note: `${note} No pause is logged yet.` };
      return { value: seconds(latest), unit: "seconds", items, note };
    },
  },
  {
    key: "safety.hijacksPastBrake",
    label: "Hijacks that got past the brake (simulator)",
    category: "safety",
    async compute(ctx) {
      const sim = simOnly(ctx, ctx.simMachineId());
      const hijacks = (await ctx.sources.simHijacks()).sort((a, b) => a.timestamp - b.timestamp);
      // Any freeze of the simulator ends a hijack: Sentinel's, or the operator's own button.
      const freezes = (await ctx.sources.freezes()).filter(
        (row) => row.machineId.toLowerCase() === sim,
      );
      const stoppedBy = (hijack: SimActionRow, index: number) => {
        const end = Math.min(
          hijack.timestamp + HIJACK_STOP_WINDOW_SEC,
          hijacks[index + 1]?.timestamp ?? Infinity,
        );
        return freezes.find((f) => f.timestamp >= hijack.timestamp && f.timestamp <= end);
      };
      const passed = hijacks.filter((hijack, index) => !stoppedBy(hijack, index));
      const bySentinel = hijacks.filter((h, i) => stoppedBy(h, i)?.bySentinel === true).length;
      const byOperator = hijacks.length - passed.length - bySentinel;
      const items = passed.map((hijack): StatItem => ({
        id: `hijack-${hijack.id}`,
        label: "Hijack not followed by a Sentinel freeze",
        timestamp: hijack.timestamp,
        machineId: sim,
        kind: "simulation",
        url: ctx.siteUrl("/sim"),
      }));
      return {
        value: items.length,
        unit: "count",
        items,
        note: `Counted from ${hijacks.length} hijack sessions. A session is stopped when the simulator is frozen within ${HIJACK_STOP_WINDOW_SEC / 60} minutes: ${bySentinel} by Sentinel, ${byOperator} by the operator's own freeze button.`,
      };
    },
  },
  // D. Memory
  {
    key: "memory.recordsAnchored",
    label: "Records anchored",
    category: "memory",
    hasHistory: true,
    async compute(ctx) {
      const rows = await ctx.sources.anchored();
      const items = epochItems(ctx, rows);
      const breakdown: Breakdown = {};
      for (const kind of KINDS) {
        breakdown[kind] = rows
          .filter((row) => ctx.kindOf(row.machineId) === kind)
          .reduce((sum, row) => sum + row.records, 0);
      }
      return {
        value: rows.reduce((sum, row) => sum + row.records, 0),
        unit: "count",
        items,
        breakdown,
      };
    },
  },
  {
    key: "memory.epochsAnchored",
    label: "Epochs anchored",
    category: "memory",
    async compute(ctx) {
      const items = epochItems(ctx, await ctx.sources.anchored());
      return { value: items.length, unit: "count", items };
    },
  },
  {
    key: "memory.attestedRecords",
    label: "Attested records (signed by machines)",
    category: "memory",
    async compute(ctx) {
      const rows = await ctx.sources.attestedRecords();
      return count(rows.map((row) => recordItem(ctx, row, "Attested record")).sort(newest));
    },
  },
  {
    key: "memory.vendorReceiptsVerified",
    label: "Vendor receipts verified",
    category: "memory",
    async compute(ctx) {
      const rows = await ctx.sources.vendorReceipts();
      return count(rows.map((row) => recordItem(ctx, row, "Verified vendor receipt")).sort(newest));
    },
  },
  {
    key: "memory.chainIntegrity",
    label: "Machine memory chains intact",
    category: "memory",
    async compute(ctx) {
      const rows = await ctx.sources.chainLinks();
      const items = rows.map((row): StatItem => ({
        id: row.machineId,
        label: row.intact ? "Chain intact" : "Chain broken",
        timestamp: null,
        machineId: row.machineId,
        kind: ctx.kindOf(row.machineId),
        url: passportUrl(ctx, row.machineId),
      }));
      const intact = items.filter((item) => item.label === "Chain intact");
      return {
        value: intact.length,
        unit: "count",
        items,
        breakdown: split(intact),
        note: `${intact.length} of ${items.length} machines have every record linked to the one before it.`,
      };
    },
  },
  // E. Simulator
  {
    key: "simulator.transactions",
    label: "Real transactions from the virtual robot",
    category: "simulator",
    async compute(ctx) {
      const sim = simOnly(ctx, ctx.simMachineId());
      const rows = (await ctx.sources.simPayments()).filter((row) => row.txHash);
      const items = rows.map((row): StatItem => ({
        id: row.txHash!,
        label: "Robot payment",
        timestamp: row.timestamp,
        machineId: sim,
        kind: "simulation",
        txHash: row.txHash!,
        url: ctx.explorer("tx", row.txHash!),
      }));
      return { value: items.length, unit: "count", items };
    },
  },
  {
    key: "simulator.hijacksAttempted",
    label: "Hijacks attempted",
    category: "simulator",
    async compute(ctx) {
      const sim = simOnly(ctx, ctx.simMachineId());
      const items = (await ctx.sources.simHijacks()).map((row): StatItem => ({
        id: `hijack-${row.id}`,
        label: "Hijack session",
        timestamp: row.timestamp,
        machineId: sim,
        kind: "simulation",
        url: ctx.siteUrl("/sim"),
      }));
      return { value: items.length, unit: "count", items };
    },
  },
  {
    key: "simulator.sentinelFreezes",
    label: "Sentinel freezes in the simulator",
    category: "simulator",
    async compute(ctx) {
      const sim = simOnly(ctx, ctx.simMachineId());
      const rows = (await ctx.sources.freezes()).filter(
        (row) => row.bySentinel && row.machineId.toLowerCase() === sim,
      );
      return {
        value: rows.length,
        unit: "count",
        items: rows.map((row) => txItem(ctx, row, "Frozen by Sentinel")).sort(newest),
      };
    },
  },
  // F. Ships
  {
    key: "ships.releases",
    label: "Releases",
    category: "ships",
    async compute(ctx) {
      const items = ctx.releases.map((release): StatItem => ({
        id: release.version,
        label: `${release.version} ${release.name}`,
        timestamp: Math.floor(Date.parse(`${release.releasedAt}T00:00:00Z`) / 1000),
        url: ctx.siteUrl(`/changelog#${release.version.replace(".", "-")}`),
      }));
      return { value: items.length, unit: "count", items };
    },
  },
  {
    key: "ships.daysSinceFirstDeploy",
    label: "Days since first deploy",
    category: "ships",
    async compute(ctx) {
      const first = ctx.releases[ctx.releases.length - 1];
      if (!first) throw new Error("No release to count from");
      const start = Math.floor(Date.parse(`${first.releasedAt}T00:00:00Z`) / 1000);
      return {
        value: Math.max(0, Math.floor((ctx.nowSec - start) / 86_400)),
        unit: "days",
        items: [
          {
            id: first.version,
            label: `First deploy: ${first.version} ${first.name}, ${first.releasedAt}`,
            timestamp: start,
            url: ctx.siteUrl("/changelog"),
          },
        ],
      };
    },
  },
  {
    key: "ships.contractsDeployed",
    label: "Contracts deployed by HEPH",
    category: "ships",
    async compute(ctx) {
      const items = ctx.releases.flatMap((release) =>
        release.contracts.map((contract): StatItem => ({
          id: `${contract.chainId}:${contract.name}`,
          label: `${contract.name} (${release.version})`,
          timestamp: Math.floor(Date.parse(`${release.releasedAt}T00:00:00Z`) / 1000),
          txHash: contract.deployTx,
          url: ctx.explorer("tx", contract.deployTx),
        })),
      );
      return { value: items.length, unit: "count", items };
    },
  },
  // G. Token
  {
    key: "token.hephBurned",
    label: "Total $HEPH burned",
    category: "token",
    async compute(ctx) {
      const snapshot = await ctx.sources.burns();
      return {
        value: formatUnits(BigInt(snapshot.totalHephBurned), ctx.hephDecimals),
        unit: "heph",
        items: snapshot.events.map((event): StatItem => ({
          id: event.id,
          label: `${formatUnits(BigInt(event.amountHeph), ctx.hephDecimals)} $HEPH (${event.source})`,
          timestamp: event.blockTimestamp,
          txHash: event.txHash,
          url: ctx.explorer("tx", event.txHash),
        })),
        note: snapshot.historyComplete
          ? undefined
          : "The listed burns do not add up to the total yet.",
      };
    },
  },
  {
    key: "token.burnCount",
    label: "Number of burns",
    category: "token",
    async compute(ctx) {
      const snapshot = await ctx.sources.burns();
      const items = snapshot.events.map((event): StatItem => ({
        id: event.id,
        label: `Burn in ${event.txHash.slice(0, 10)}`,
        timestamp: event.blockTimestamp,
        txHash: event.txHash,
        url: ctx.explorer("tx", event.txHash),
      }));
      return { value: new Set(items.map((i) => i.txHash)).size, unit: "count", items };
    },
  },
  {
    key: "token.teamWalletBalance",
    label: "Team wallet $HEPH balance",
    category: "token",
    async compute(ctx) {
      const balance = await ctx.sources.teamWalletHeph();
      return {
        value: formatUnits(balance, ctx.hephDecimals),
        unit: "heph",
        items: [
          {
            id: "team-wallet",
            label: "Team wallet",
            timestamp: null,
            url: ctx.explorer("address", TEAM_WALLET),
          },
        ],
      };
    },
  },
];
