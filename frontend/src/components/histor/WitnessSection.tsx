"use client";

import { useQuery } from "@tanstack/react-query";
import { API_BASE_URL, isApiReachable } from "@/lib/api";
import { fetchHistorRecord } from "@/lib/histor";
import {
  AttestedRow,
  EvidenceBadge,
  formatHistorTime,
  historMono,
  HistorRow,
  HistorSigningNote,
  SeqLink,
} from "./HistorParts";

/** Passport "Witness" section: what the machine says about itself, kept apart from enforced facts. */
export function WitnessSection({ machineId }: { machineId: string }) {
  const { data, isLoading } = useQuery({
    queryKey: ["historRecord", machineId],
    queryFn: () => fetchHistorRecord(API_BASE_URL, machineId),
    enabled: isApiReachable(),
    staleTime: 10_000,
    refetchInterval: 30_000,
  });

  const message = !data
    ? isLoading
      ? "Loading machine record…"
      : "Machine record unavailable in this environment."
    : data.state === "no_record"
      ? "No Anamnesis records yet. This is not a clean record, only an empty one."
      : data.state === "unknown_machine"
        ? "This machine is not known to the record service."
        : data.state === "unavailable"
          ? data.message
          : null;

  const record = data?.state === "ok" ? data.record : null;

  return (
    <section className="card tbltop" style={{ marginTop: "24px" }} aria-label="Witness">
      <div
        className="cap"
        style={{ fontWeight: 700, letterSpacing: "0.06em", marginBottom: "6px" }}
      >
        WITNESS · HISTOR
      </div>

      {message && (
        <p role="status" style={{ ...historMono, color: "var(--dim)", margin: "8px 0 0" }}>
          {message}
        </p>
      )}

      {record && (
        <>
          <HistorRow label="Witness key">
            {record.witnessKey ? (
              <>
                <EvidenceBadge evidence="enforced" />
                <span>{record.witnessKey.address ?? "Payload not available"}</span>
                <span style={{ color: "var(--dim)" }}>
                  {formatHistorTime(record.witnessKey.registeredAt)}
                </span>
                <SeqLink machineId={record.machineId} seq={record.witnessKey.seq} />
              </>
            ) : (
              <span style={{ color: "var(--dim)" }}>No witness key recorded</span>
            )}
          </HistorRow>
          <AttestedRow
            label="Latest firmware"
            machineId={record.machineId}
            report={record.attested.latestFirmware}
          />
          <AttestedRow
            label="Latest health"
            machineId={record.machineId}
            report={record.attested.latestHealth}
          />
          <HistorRow label="Rejected witness statements">
            <EvidenceBadge evidence="enforced" />
            <span>{record.enforced.witnessRejections.count}</span>
            {record.enforced.witnessRejections.latestSeq !== null && (
              <SeqLink
                machineId={record.machineId}
                seq={record.enforced.witnessRejections.latestSeq}
              />
            )}
          </HistorRow>
          <p style={{ ...historMono, color: "var(--dim)", margin: "12px 0 0" }}>
            {record.attested.note}
          </p>
        </>
      )}

      <HistorSigningNote />
    </section>
  );
}
