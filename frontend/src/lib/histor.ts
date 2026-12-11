/**
 * Client for the HEPH v1.7 "Histor" record API (`/v1/histor/*`).
 * The UI shows exactly what the API returns: no derived score, no sample values.
 */

/** Required wording (Histor brief, section 4). */
export const HISTOR_SIGNING_LABEL =
  "Software-signed today. Hardware-backed signing comes with Hallmark.";

export interface HistorFact {
  count: number;
  anchoredCount: number;
  seqs: number[];
  latestSeq: number | null;
}

export interface HistorAttestedReport {
  seq: number;
  recordedAt: number;
  anchored: boolean;
  reportedAt: number | null;
  report: Record<string, unknown> | null;
  erased: boolean;
}

export interface HistorRecord {
  machineId: string;
  alias: string | null;
  label: string | null;
  generatedAt: number;
  integrity: { intact: boolean; gapAtSeq: number | null; reason: string | null };
  records: {
    count: number;
    anchoredCount: number;
    pendingAnchorCount: number;
    firstSeq: number | null;
    lastSeq: number | null;
  };
  latestAnchor: {
    epoch: number;
    root: string;
    txHash: string;
    anchoredAt: number | null;
  } | null;
  enforced: {
    paymentsSettled: HistorFact;
    paymentsRejected: HistorFact;
    freezes: HistorFact;
    unfreezes: HistorFact;
    sentinelTriggers: HistorFact;
    witnessRejections: HistorFact;
    /** Absent on an older API. */
    uncounted?: { note: string; seqs: number[] };
    freezeState: { state: "frozen" | "not_frozen" | "no_freeze_records"; seq: number | null };
  };
  witnessKey: {
    seq: number;
    address: string | null;
    registeredTx: string | null;
    registeredAt: number;
    anchored: boolean;
  } | null;
  attested: {
    note: string;
    latestFirmware: HistorAttestedReport | null;
    latestHealth: HistorAttestedReport | null;
  };
  completeness: string;
}

export type HistorLookup =
  | { state: "ok"; record: HistorRecord }
  | { state: "no_record" }
  | { state: "unknown_machine" }
  | { state: "unavailable"; message: string };

export const HISTOR_FACT_LABELS = [
  ["paymentsSettled", "Payments settled"],
  ["paymentsRejected", "Payments rejected"],
  ["freezes", "Freezes"],
  ["unfreezes", "Unfreezes"],
  ["sentinelTriggers", "Sentinel triggers"],
  ["witnessRejections", "Rejected witness statements"],
] as const;

/** Maps an HTTP response of the check-before-hire endpoint to a UI state. */
export function interpretHistorResponse(status: number, body: unknown): HistorLookup {
  const envelope = (body ?? {}) as { data?: HistorRecord; error?: { code?: string } };
  if (status === 200 && envelope.data?.records && envelope.data.enforced) {
    return { state: "ok", record: envelope.data };
  }
  const code = envelope.error?.code;
  if (status === 404 && code === "NO_RECORD") return { state: "no_record" };
  if (status === 404 && code === "UNKNOWN_MACHINE") return { state: "unknown_machine" };
  if (status === 429) {
    return { state: "unavailable", message: "Too many requests. Try again in a minute." };
  }
  return { state: "unavailable", message: "The machine record service is unavailable." };
}

export async function fetchHistorRecord(
  apiBaseUrl: string,
  machine: string,
  fetcher: typeof fetch = fetch,
): Promise<HistorLookup> {
  try {
    const response = await fetcher(
      `${apiBaseUrl}/v1/histor/${encodeURIComponent(machine)}/check-before-hire`,
      { cache: "no-store" },
    );
    return interpretHistorResponse(response.status, await response.json().catch(() => null));
  } catch {
    return { state: "unavailable", message: "The machine record service could not be reached." };
  }
}

export function historProofUrl(apiBaseUrl: string, machineId: string, seq: number): string {
  return `${apiBaseUrl}/v1/memory/${encodeURIComponent(machineId)}/${seq}/proof`;
}

/** Human readable form of a self-reported payload. */
export function describeReport(report: HistorAttestedReport): string {
  if (report.erased) return "Payload erased";
  const data = report.report;
  if (!data) return "Payload not available";
  if (typeof data.firmwareVersion === "string") return `Firmware ${data.firmwareVersion}`;
  if (typeof data.status === "string" && typeof data.uptimeSeconds === "number") {
    return `Status ${data.status} · uptime ${data.uptimeSeconds.toLocaleString("en-US")} s`;
  }
  return "Unrecognized report";
}
