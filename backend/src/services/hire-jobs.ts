/**
 * Hire jobs for the API, built from Anamnesis records only: every transition of a job is a
 * `JOB_*` record, written from a log of `HireEscrow` (see `hire-memory.ts`). Nothing here is
 * invented: a job that has no record does not exist, and a figure with no records is zero.
 *
 * Each event is a record on both machines, so the same event can be read twice. Events are
 * counted once, by job and type.
 */
import { ANAMNESIS_EVENT_TYPE } from "@heph/anamnesis";
import { APP_SCHEMA, pool } from "../db/connection";

export const JOB_TYPES: number[] = [
  ANAMNESIS_EVENT_TYPE.JOB_FUNDED,
  ANAMNESIS_EVENT_TYPE.JOB_DELIVERED,
  ANAMNESIS_EVENT_TYPE.JOB_RELEASED,
  ANAMNESIS_EVENT_TYPE.JOB_REFUNDED,
  ANAMNESIS_EVENT_TYPE.JOB_DISPUTED,
  ANAMNESIS_EVENT_TYPE.JOB_RESOLVED,
];

export interface HireRecordRow {
  machineId: string;
  seq: number;
  type: number;
  timestamp: number;
  payload: Record<string, unknown>;
}

export interface HireRecordStore {
  records(types: number[], machineId?: string): Promise<HireRecordRow[]>;
}

export type JobState = "funded" | "delivered" | "released" | "refunded" | "disputed" | "resolved";

export interface HireJob {
  jobId: string;
  state: JobState;
  buyerMachineId: string | null;
  providerMachineId: string | null;
  offerId: string | null;
  amountUsdg: string | null;
  fundedAt: number | null;
  updatedAt: number;
  /** Whether the delivered hash matched what the buyer agreed to; null until delivery. */
  resultMatched: boolean | null;
  /** What the buyer asked for and agreed to: the job description and the hash of the expected result. */
  jobSpecHash: string | null;
  expectedResultHash: string | null;
  /** The hash the provider delivered; null until delivery. */
  resultHash: string | null;
  /** The reason the buyer gave when disputing, as a hash; null if there was no dispute. */
  disputeReasonHash: string | null;
  /** Set once a dispute is resolved. */
  toProviderUsdg: string | null;
  toBuyerUsdg: string | null;
  txHashes: string[];
  /** The Anamnesis records behind this job, so each step can be checked with its Merkle proof. */
  records: Array<{ machineId: string; seq: number; type: number }>;
}

const STATE_BY_TYPE: Record<number, JobState> = {
  [ANAMNESIS_EVENT_TYPE.JOB_FUNDED]: "funded",
  [ANAMNESIS_EVENT_TYPE.JOB_DELIVERED]: "delivered",
  [ANAMNESIS_EVENT_TYPE.JOB_RELEASED]: "released",
  [ANAMNESIS_EVENT_TYPE.JOB_REFUNDED]: "refunded",
  [ANAMNESIS_EVENT_TYPE.JOB_DISPUTED]: "disputed",
  [ANAMNESIS_EVENT_TYPE.JOB_RESOLVED]: "resolved",
};

/** Later steps win on the same timestamp; a job ends in released, refunded or resolved. */
const RANK: Record<JobState, number> = {
  funded: 1,
  delivered: 2,
  disputed: 3,
  released: 4,
  refunded: 4,
  resolved: 4,
};

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** The machine that the record's `role` says is the buyer or the provider, and the other one. */
function sides(row: HireRecordRow): { buyer: string | null; provider: string | null } {
  const other = str(row.payload.counterpartyMachineId);
  if (row.payload.role === "buyer") return { buyer: row.machineId, provider: other };
  if (row.payload.role === "provider") return { buyer: other, provider: row.machineId };
  return { buyer: null, provider: null };
}

/** Folds the records into one entry per job. Events seen on both machines count once. */
export function buildJobs(rows: HireRecordRow[]): HireJob[] {
  const seen = new Set<string>();
  const byJob = new Map<string, HireRecordRow[]>();
  for (const row of rows) {
    const jobId = str(row.payload.jobId);
    if (!jobId || !STATE_BY_TYPE[row.type]) continue;
    const key = `${jobId}:${row.type}:${str(row.payload.txHash) ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const list = byJob.get(jobId) ?? [];
    list.push(row);
    byJob.set(jobId, list);
  }

  const jobs: HireJob[] = [];
  for (const [jobId, list] of byJob) {
    list.sort(
      (a, b) =>
        a.timestamp - b.timestamp || RANK[STATE_BY_TYPE[a.type]!] - RANK[STATE_BY_TYPE[b.type]!],
    );
    const last = list[list.length - 1]!;
    const funded = list.find((r) => r.type === ANAMNESIS_EVENT_TYPE.JOB_FUNDED);
    const delivered = list.find((r) => r.type === ANAMNESIS_EVENT_TYPE.JOB_DELIVERED);
    const resolved = list.find((r) => r.type === ANAMNESIS_EVENT_TYPE.JOB_RESOLVED);
    const disputed = list.find((r) => r.type === ANAMNESIS_EVENT_TYPE.JOB_DISPUTED);
    const { buyer, provider } = sides(funded ?? last);
    jobs.push({
      jobId,
      state: STATE_BY_TYPE[last.type]!,
      buyerMachineId: buyer,
      providerMachineId: provider,
      offerId: str(funded?.payload.offerId),
      amountUsdg: str(funded?.payload.amountUsdg),
      fundedAt: funded?.timestamp ?? null,
      updatedAt: last.timestamp,
      resultMatched:
        typeof delivered?.payload.matchesExpected === "boolean"
          ? delivered.payload.matchesExpected
          : null,
      jobSpecHash: str(funded?.payload.jobSpecHash),
      expectedResultHash: str(funded?.payload.expectedResultHash),
      resultHash: str(delivered?.payload.resultHash),
      disputeReasonHash: str(disputed?.payload.reasonHash),
      toProviderUsdg: str(resolved?.payload.toProviderUsdg),
      toBuyerUsdg: str(resolved?.payload.toBuyerUsdg),
      txHashes: list.map((r) => str(r.payload.txHash)).filter((h): h is string => h !== null),
      records: list.map((r) => ({ machineId: r.machineId, seq: r.seq, type: r.type })),
    });
  }
  return jobs.sort((a, b) => b.updatedAt - a.updatedAt || a.jobId.localeCompare(b.jobId));
}

export interface HireStats {
  jobs: number;
  byState: Record<JobState, number>;
  /** USDG paid to providers from released jobs, counted in micro-units so sums are exact. */
  releasedUsdg: string;
  /** USDG still locked in escrow: funded, delivered or disputed jobs. */
  lockedUsdg: string;
}

const micro = (value: string | null): bigint => {
  if (!value || !/^\d+(\.\d{1,6})?$/.test(value)) return 0n;
  const [whole, frac = ""] = value.split(".");
  return BigInt(whole!) * 1_000_000n + BigInt(frac.padEnd(6, "0"));
};

const usdg = (value: bigint): string => {
  const whole = value / 1_000_000n;
  const frac = (value % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
};

export function hireStats(jobs: HireJob[]): HireStats {
  const byState: Record<JobState, number> = {
    funded: 0,
    delivered: 0,
    released: 0,
    refunded: 0,
    disputed: 0,
    resolved: 0,
  };
  let released = 0n;
  let locked = 0n;
  for (const job of jobs) {
    byState[job.state] += 1;
    if (job.state === "released") released += micro(job.amountUsdg);
    if (job.state === "funded" || job.state === "delivered" || job.state === "disputed") {
      locked += micro(job.amountUsdg);
    }
  }
  return { jobs: jobs.length, byState, releasedUsdg: usdg(released), lockedUsdg: usdg(locked) };
}

export function createPgHireStore(): HireRecordStore {
  return {
    async records(types, machineId) {
      const { rows } = await pool.query(
        `select r.machine_id, r.seq, r.type, r.timestamp, s.canonical_payload
         from "${APP_SCHEMA}".memory_records r
         join "${APP_SCHEMA}".memory_salts s on s.record_id = r.id
         where r.type = any($1::int[]) and s.shredded = false
           and ($2::text is null or r.machine_id = $2)`,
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
