import { pool } from "../db/connection";
import { loadMachineRecord, type HistorRecordResult } from "./histor-record";
import { createPgMemoryReadStore, type MemoryReadStore } from "./memory-store";

const CACHE_MS = 10_000;
const CACHE_MAX = 200;

export type HistorReadOutcome =
  ({ status: "ok" } & HistorRecordResult) | { status: "unknown_machine" } | { status: "no_record" };

export const HISTOR_NO_RECORD_MESSAGE =
  "No Anamnesis records exist for this machine. This is not a clean record.";

/** Read-only access to machine records, shared by the REST API and the MCP server. */
export interface HistorReader {
  /** `identifier` is a bytes32 machine id, a reference alias or a machine account address. */
  read(identifier: string): Promise<HistorReadOutcome>;
}

export function createHistorReader(deps?: {
  store?: MemoryReadStore;
  now?: () => number;
}): HistorReader {
  const now = deps?.now ?? (() => Math.floor(Date.now() / 1000));
  // A summary reads the whole history, so identical requests are served from a short cache.
  const cache = new Map<string, { at: number; result: Promise<HistorRecordResult> }>();

  return {
    async read(identifier) {
      const store = deps?.store ?? createPgMemoryReadStore(pool);
      const machine = await store.resolveMachineIdentifier(identifier);
      if (!machine) return { status: "unknown_machine" };

      const key = machine.machineId.toLowerCase();
      let cached = cache.get(key);
      if (!cached || Date.now() - cached.at > CACHE_MS) {
        if (cache.size >= CACHE_MAX) cache.clear();
        cached = {
          at: Date.now(),
          result: loadMachineRecord({
            store,
            machineId: machine.machineId,
            alias: machine.alias,
            label: machine.label,
            now: now(),
          }),
        };
        cache.set(key, cached);
        // Failures are not cached.
        cached.result.catch(() => cache.delete(key));
      }

      const result = await cached.result;
      // An empty history must never read as a clean one (e.g. "0 rejections").
      if (result.record.records.count === 0) return { status: "no_record" };
      return { status: "ok", ...result };
    },
  };
}

export const defaultHistorReader = createHistorReader();
