"use client";

import { useState, type FormEvent } from "react";
import { API_BASE_URL, isApiReachable } from "@/lib/api";
import { fetchHistorRecord, HISTOR_FACT_LABELS, type HistorLookup } from "@/lib/histor";
import {
  AttestedRow,
  EvidenceBadge,
  historMono,
  HistorRow,
  HistorSigningNote,
  SeqLink,
} from "./HistorParts";

/** Newest record numbers shown inline; the API response always carries the full list. */
const SHOWN_SEQS = 8;

const FREEZE_LABEL = {
  frozen: "Frozen",
  not_frozen: "Not frozen",
  no_freeze_records: "No freeze records",
} as const;

/** /anamnesis "Background check": the check-before-hire answer, as returned by the API. */
export function BackgroundCheck() {
  const [input, setInput] = useState("heph-ref-001");
  const [result, setResult] = useState<HistorLookup | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const machine = input.trim().toLowerCase();
    if (!machine || busy) return;
    if (!isApiReachable()) {
      setResult({ state: "unavailable", message: "Live data is unavailable in this environment." });
      return;
    }
    setBusy(true);
    setResult(null);
    setResult(await fetchHistorRecord(API_BASE_URL, machine));
    setBusy(false);
  }

  const record = result?.state === "ok" ? result.record : null;
  const message =
    result?.state === "no_record"
      ? "No Anamnesis records exist for this machine. This is not a clean record."
      : result?.state === "unknown_machine"
        ? "Unknown machine. Use a passport alias (heph-ref-001) or a 0x machine id."
        : result?.state === "unavailable"
          ? result.message
          : null;

  return (
    <section id="background-check" className="card" style={{ padding: "28px" }}>
      <div className="cap" style={{ fontWeight: 700, letterSpacing: "0.06em" }}>
        BACKGROUND CHECK · HISTOR
      </div>
      <h2 style={{ margin: "10px 0 8px", fontSize: "clamp(30px, 4.4vw, 52px)" }}>
        Check a machine before hiring it
      </h2>
      <p style={{ color: "var(--mut)", fontSize: "13px", lineHeight: 1.65, margin: 0 }}>
        Facts from the machine&apos;s Anamnesis record, each with its record number and proof. No
        trust score.
      </p>

      <form
        onSubmit={onSubmit}
        style={{ display: "flex", flexWrap: "wrap", gap: "10px", marginTop: "16px" }}
      >
        <label htmlFor="background-check-input" style={{ flex: "1 1 280px" }}>
          <span style={{ ...historMono, color: "var(--dim)", display: "block", marginBottom: 6 }}>
            Passport alias or machine ID
          </span>
          <input
            id="background-check-input"
            type="text"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setResult(null);
            }}
            placeholder="heph-ref-001 or 0x... machineId"
            maxLength={100}
            style={{
              width: "100%",
              background: "var(--bg-input)",
              border: "1px solid var(--ln)",
              color: "var(--ink)",
              padding: "12px 14px",
              fontFamily: "var(--m)",
              fontSize: "16px",
            }}
          />
        </label>
        <button
          type="submit"
          className="btn"
          disabled={busy || !input.trim()}
          style={{ alignSelf: "flex-end", minHeight: "46px" }}
        >
          {busy ? "CHECKING…" : "RUN CHECK"}
        </button>
      </form>

      <div aria-live="polite">
        {message && (
          <p style={{ ...historMono, color: "var(--bad)", margin: "16px 0 0" }}>{message}</p>
        )}

        {record && (
          <div style={{ marginTop: "18px" }}>
            <HistorRow label="Machine">
              <span>{record.alias ?? record.label ?? "-"}</span>
              <span style={{ color: "var(--dim)" }}>{record.machineId}</span>
            </HistorRow>
            <HistorRow label="Records">
              <span>
                {record.records.count} ({record.records.anchoredCount} anchored,{" "}
                {record.records.pendingAnchorCount} pending)
              </span>
              {record.records.lastSeq !== null && (
                <SeqLink machineId={record.machineId} seq={record.records.lastSeq} />
              )}
            </HistorRow>
            <HistorRow label="Record chain">
              <span style={{ color: record.integrity.intact ? "var(--ok)" : "var(--bad)" }}>
                {record.integrity.intact
                  ? "Sequence intact"
                  : `Broken at #${record.integrity.gapAtSeq ?? "?"}`}
              </span>
            </HistorRow>
            <HistorRow label="Freeze state (from records)">
              <EvidenceBadge evidence="enforced" />
              <span>{FREEZE_LABEL[record.enforced.freezeState.state]}</span>
              {record.enforced.freezeState.seq !== null && (
                <SeqLink machineId={record.machineId} seq={record.enforced.freezeState.seq} />
              )}
            </HistorRow>
            {HISTOR_FACT_LABELS.map(([key, label]) => {
              const fact = record.enforced[key];
              return (
                <HistorRow key={key} label={label}>
                  <EvidenceBadge evidence="enforced" />
                  <strong>{fact.count}</strong>
                  {fact.seqs.slice(-SHOWN_SEQS).map((seq) => (
                    <SeqLink key={seq} machineId={record.machineId} seq={seq} />
                  ))}
                  {fact.seqs.length > SHOWN_SEQS && (
                    <span style={{ color: "var(--dim)" }}>
                      +{fact.seqs.length - SHOWN_SEQS} older in the API
                    </span>
                  )}
                </HistorRow>
              );
            })}
            {record.enforced.uncounted && record.enforced.uncounted.seqs.length > 0 && (
              <p style={{ ...historMono, color: "var(--dim)", margin: "10px 0" }}>
                {record.enforced.uncounted.seqs.length} records not counted:{" "}
                {record.enforced.uncounted.seqs.map((seq) => `#${seq}`).join(", ")}.{" "}
                {record.enforced.uncounted.note}
              </p>
            )}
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
            <HistorRow label="Latest anchored epoch">
              {record.latestAnchor ? (
                <>
                  <span>#{record.latestAnchor.epoch}</span>
                  <span style={{ color: "var(--dim)" }}>{record.latestAnchor.root}</span>
                </>
              ) : (
                <span style={{ color: "var(--dim)" }}>Nothing anchored yet</span>
              )}
            </HistorRow>
            <p style={{ ...historMono, color: "var(--dim)", margin: "12px 0 0" }}>
              {record.completeness} {record.attested.note}
            </p>
            <a
              href={`${API_BASE_URL}/v1/histor/${record.machineId}/check-before-hire`}
              target="_blank"
              rel="noopener noreferrer"
              style={{ ...historMono, color: "var(--hot)", textDecoration: "underline" }}
            >
              Open the same answer from the API ↗
            </a>
          </div>
        )}
      </div>

      <HistorSigningNote />
    </section>
  );
}
