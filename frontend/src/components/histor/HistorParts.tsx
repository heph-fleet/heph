"use client";

import { OFFROUTER_RECEIPT_LABEL } from "@heph/shared/config/offrouter";
import type { CSSProperties, ReactNode } from "react";
import {
  describeReport,
  HISTOR_SIGNING_LABEL,
  historProofUrl,
  type HistorAttestedReport,
} from "@/lib/histor";
import { API_BASE_URL } from "@/lib/api";

export const historMono: CSSProperties = { fontFamily: "var(--m)", fontSize: "11px" };

export function formatHistorTime(seconds: number | null): string {
  if (!seconds) return "-";
  return new Date(seconds * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

/**
 * ENFORCED: contract logs or HEPH services. ATTESTED: the machine's own signed statement.
 * The two differ in color and border style, not by color alone.
 */
export function EvidenceBadge({ evidence, typeName }: { evidence: string; typeName?: string }) {
  const color =
    evidence === "enforced" ? "var(--ok)" : evidence === "attested" ? "var(--hot)" : "var(--dim)";
  const title =
    typeName === "VENDOR_RECEIPT"
      ? OFFROUTER_RECEIPT_LABEL
      : evidence === "enforced"
        ? "Derived from a verified contract event or enforced by HEPH services"
        : evidence === "attested"
          ? "Signed by the machine's own witness key; the content is not verified by HEPH"
          : "Evidence level not recognized";
  return (
    <span
      title={title}
      style={{
        fontFamily: "var(--m)",
        fontSize: "9px",
        fontWeight: 800,
        letterSpacing: "0.06em",
        textTransform: "uppercase",
        padding: "1px 6px",
        color,
        border: `1px ${evidence === "attested" ? "dashed" : "solid"} ${color}`,
        whiteSpace: "nowrap",
      }}
    >
      {evidence}
    </span>
  );
}

export function HistorSigningNote() {
  return (
    <p style={{ ...historMono, color: "var(--mut)", margin: "12px 0 0" }}>{HISTOR_SIGNING_LABEL}</p>
  );
}

/** Link to the Merkle proof of one record. */
export function SeqLink({ machineId, seq }: { machineId: string; seq: number }) {
  return (
    <a
      href={historProofUrl(API_BASE_URL, machineId, seq)}
      target="_blank"
      rel="noopener noreferrer"
      title={`Open the proof of record ${seq}`}
      style={{ ...historMono, color: "var(--hot)", textDecoration: "underline" }}
    >
      #{seq}
    </a>
  );
}

export function HistorRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "baseline",
        flexWrap: "wrap",
        gap: "6px 14px",
        padding: "9px 0",
        borderBottom: "1px solid var(--ln)",
      }}
    >
      <span style={{ ...historMono, color: "var(--dim)" }}>{label}</span>
      <span
        style={{
          ...historMono,
          color: "var(--ink)",
          display: "inline-flex",
          alignItems: "baseline",
          flexWrap: "wrap",
          justifyContent: "flex-end",
          gap: "8px",
          wordBreak: "break-word",
        }}
      >
        {children}
      </span>
    </div>
  );
}

export function AttestedRow({
  label,
  machineId,
  report,
}: {
  label: string;
  machineId: string;
  report: HistorAttestedReport | null;
}) {
  return (
    <HistorRow label={label}>
      {report ? (
        <>
          <EvidenceBadge evidence="attested" />
          <span>{describeReport(report)}</span>
          <span style={{ color: "var(--dim)" }}>{formatHistorTime(report.recordedAt)}</span>
          <SeqLink machineId={machineId} seq={report.seq} />
          <span style={{ color: "var(--dim)" }}>
            {report.anchored ? "anchored" : "pending anchor"}
          </span>
        </>
      ) : (
        <span style={{ color: "var(--dim)" }}>No report recorded</span>
      )}
    </HistorRow>
  );
}
