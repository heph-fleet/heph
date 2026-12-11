"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { getActiveChain, getExplorerBaseUrl } from "@heph/shared/chains";
import { useScrollLock } from "@/lib/useScrollLock";
import { EvidenceBadge } from "@/components/histor/HistorParts";
import { OFFROUTER_RECEIPT_LABEL } from "@heph/shared/config/offrouter";
import { recordNote } from "@heph/shared/record-notes";
import {
  API_BASE_URL,
  exportMachineMemoryJsonl,
  fetchMemoryRecordProof,
  isApiReachable,
  useMachineMemory,
  type MemoryFinalityStage,
  type MemoryProofBundleResponse,
  type MemoryRecordListItem,
} from "@/lib/api";
import {
  ANAMNESIS_EVENT_FILTERS,
  FINALITY_LADDER_STAGES,
  getEventTypeAccent,
  getFinalityStageIndex,
  isUrgentEventType,
  verifyMachineMemoryInBrowser,
  verifySingleBundleInBrowser,
  type BrowserVerifyResult,
} from "@/lib/anamnesis-verify";

function formatUtcTimestamp(tsSecOrMs: number | null): string {
  if (!tsSecOrMs) return "-";
  const ms = tsSecOrMs < 1e12 ? tsSecOrMs * 1000 : tsSecOrMs;
  return new Date(ms).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

function shortHex(hex: string | null | undefined, head = 8, tail = 6): string {
  if (!hex) return "-";
  if (hex.length <= head + tail + 3) return hex;
  return `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}

function FinalityLadder({
  stage,
  urgent,
  compact = true,
}: {
  stage: MemoryFinalityStage;
  urgent?: boolean;
  compact?: boolean;
}) {
  const activeIdx = getFinalityStageIndex(stage);

  if (compact) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <span
            style={{
              fontFamily: "var(--m)",
              fontSize: "10px",
              fontWeight: 800,
              padding: "2px 7px",
              letterSpacing: "0.04em",
              textTransform: "uppercase",
              border: `1px solid ${
                stage === "Final"
                  ? "var(--ok)"
                  : stage === "Posted to Ethereum"
                    ? "var(--hot)"
                    : "var(--ln)"
              }`,
              color:
                stage === "Final"
                  ? "var(--ok)"
                  : stage === "Posted to Ethereum"
                    ? "var(--hot)"
                    : "var(--dim)",
              background:
                stage === "Final"
                  ? "rgba(40, 199, 111, 0.08)"
                  : stage === "Posted to Ethereum"
                    ? "rgba(255, 90, 31, 0.08)"
                    : "transparent",
            }}
            title={
              stage === "Final"
                ? "Final: Nitro fraud-proof challenge window elapsed (~7 days)"
                : stage === "Posted to Ethereum"
                  ? "Posted to Ethereum L1 batch"
                  : "Submitted to L2 sequencer"
            }
          >
            {stage === "Posted to Ethereum" ? "L1 Posted" : stage}
          </span>
          {urgent && (
            <span
              style={{
                fontFamily: "var(--m)",
                fontSize: "9px",
                fontWeight: 800,
                padding: "1px 5px",
                border: "1px solid rgba(255, 77, 79, 0.4)",
                color: "var(--bad)",
                background: "rgba(255, 77, 79, 0.1)",
              }}
            >
              URGENT
            </span>
          )}
        </div>
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "4px",
            fontSize: "9px",
            fontFamily: "var(--m)",
          }}
          title={`Pipeline progress: stage ${activeIdx + 1}/3 (${stage})`}
        >
          <span
            style={{
              color: activeIdx >= 0 ? "var(--hot)" : "var(--dim)",
              fontWeight: activeIdx === 0 ? 800 : 600,
            }}
          >
            L2
          </span>
          <span style={{ color: "var(--ln)" }}>›</span>
          <span
            style={{
              color: activeIdx >= 1 ? "var(--hot)" : "var(--dim)",
              fontWeight: activeIdx === 1 ? 800 : 600,
            }}
          >
            L1
          </span>
          <span style={{ color: "var(--ln)" }}>›</span>
          <span
            style={{
              color: activeIdx >= 2 ? "var(--ok)" : "var(--dim)",
              fontWeight: activeIdx === 2 ? 800 : 600,
            }}
          >
            FINAL
          </span>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
      {FINALITY_LADDER_STAGES.map((label, idx) => {
        const reached = idx <= activeIdx;
        const isCurrent = idx === activeIdx;
        const color =
          stage === "Final" && reached ? "var(--ok)" : reached ? "var(--hot)" : "var(--dim)";
        return (
          <span
            key={label}
            style={{
              fontFamily: "var(--m)",
              fontSize: "10px",
              fontWeight: isCurrent ? 800 : 600,
              padding: "3px 8px",
              border: `1px solid ${reached ? color : "var(--ln)"}`,
              color: reached ? color : "var(--dim)",
              background: isCurrent ? "rgba(255, 90, 31, 0.1)" : "transparent",
              letterSpacing: "0.04em",
              textTransform: "uppercase",
            }}
            title={
              label === "Posted to Ethereum"
                ? "Batch posted to Ethereum L1 (~minutes to 1h)"
                : label === "Final"
                  ? "Nitro fraud-proof challenge window elapsed (~7 days)"
                  : undefined
            }
          >
            {label}
          </span>
        );
      })}
      {urgent && (
        <span
          style={{
            fontFamily: "var(--m)",
            fontSize: "9px",
            fontWeight: 800,
            padding: "2px 5px",
            border: "1px solid rgba(255, 77, 79, 0.4)",
            color: "var(--bad)",
            background: "rgba(255, 77, 79, 0.1)",
          }}
        >
          URGENT ≤60S
        </span>
      )}
    </div>
  );
}

export interface MachineMemoryPanelProps {
  machineId: string;
  machineLabel?: string | null;
  showExportButton?: boolean;
  title?: string;
}

export function MachineMemoryPanel({
  machineId,
  machineLabel,
  showExportButton = false,
  title = "ANAMNESIS · VERIFIABLE MEMORY LOG",
}: MachineMemoryPanelProps) {
  const [cursor, setCursor] = useState<number | null>(null);
  const [cursorHistory, setCursorHistory] = useState<(number | null)[]>([]);
  const [pageSize, setPageSize] = useState<number>(25);
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<BrowserVerifyResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const [proofModalSeq, setProofModalSeq] = useState<number | null>(null);
  const [proofLoading, setProofLoading] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);
  const [proofData, setProofData] = useState<MemoryProofBundleResponse | null>(null);
  const [singleCheckLoading, setSingleCheckLoading] = useState(false);
  const [singleCheckResult, setSingleCheckResult] = useState<BrowserVerifyResult | null>(null);
  const [singleCheckError, setSingleCheckError] = useState<string | null>(null);

  useScrollLock(proofModalSeq !== null);
  useEffect(() => {
    if (proofModalSeq === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setProofModalSeq(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [proofModalSeq]);

  const activeChain = getActiveChain();
  const explorerUrl = getExplorerBaseUrl(activeChain.id);
  const apiReachable = isApiReachable();

  const { data, isLoading, isError, error, refetch } = useMachineMemory(
    machineId,
    { cursor, limit: pageSize, type: typeFilter },
    Boolean(machineId),
  );

  async function handleVerifyAllInBrowser() {
    setVerifying(true);
    setVerifyError(null);
    setVerifyResult(null);
    try {
      const res = await verifyMachineMemoryInBrowser({
        apiBaseUrl: API_BASE_URL,
        machineId,
      });
      setVerifyResult(res);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : "Failed to verify memory chain");
    } finally {
      setVerifying(false);
    }
  }

  async function handleExportJsonl() {
    setExporting(true);
    setExportError(null);
    try {
      const jsonl = await exportMachineMemoryJsonl(machineId);
      const blob = new Blob([jsonl], { type: "application/x-ndjson" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const safeName = (machineLabel || machineId).replace(/[^a-zA-Z0-9_-]/g, "_").toLowerCase();
      a.download = `${safeName}-anamnesis.jsonl`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : "SIWE wallet sign-in required for full raw JSONL export",
      );
    } finally {
      setExporting(false);
    }
  }

  async function openProofModal(seq: number) {
    setProofModalSeq(seq);
    setProofLoading(true);
    setProofError(null);
    setProofData(null);
    setSingleCheckResult(null);
    setSingleCheckError(null);
    try {
      const bundle = await fetchMemoryRecordProof(machineId, seq);
      setProofData(bundle);
    } catch (err) {
      setProofError(err instanceof Error ? err.message : "Failed to load proof bundle");
    } finally {
      setProofLoading(false);
    }
  }

  async function handleVerifySingleRecord() {
    if (!proofData) return;
    setSingleCheckLoading(true);
    setSingleCheckError(null);
    setSingleCheckResult(null);
    try {
      const res = await verifySingleBundleInBrowser(proofData);
      setSingleCheckResult(res);
    } catch (err) {
      setSingleCheckError(err instanceof Error ? err.message : "Verification error");
    } finally {
      setSingleCheckLoading(false);
    }
  }

  const summary = data?.summary;
  const items = data?.items ?? [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      {/* Header + Controls */}
      <div className="card">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            flexWrap: "wrap",
            gap: "12px",
            paddingBottom: "14px",
            borderBottom: "1px solid var(--ln)",
            marginBottom: "14px",
          }}
        >
          <div>
            <div
              className="cap"
              style={{ fontWeight: 800, letterSpacing: "0.08em", color: "var(--hot)" }}
            >
              {title}
            </div>
            <p
              style={{
                margin: "4px 0 0",
                fontSize: "12px",
                color: "var(--mut)",
                fontFamily: "var(--m)",
              }}
            >
              Append-only hash-chained action history &amp; Robinhood Chain Merkle epoch proofs.{" "}
              <Link href="/anamnesis" style={{ color: "var(--ink)", textDecoration: "underline" }}>
                Anamnesis Portal ↗
              </Link>
            </p>
          </div>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn"
              disabled={verifying || !apiReachable || summary?.totalRecords === 0}
              onClick={handleVerifyAllInBrowser}
              style={{ fontSize: "11px", padding: "7px 14px" }}
              title={
                summary?.totalRecords === 0
                  ? "No memory records recorded yet for this machine"
                  : undefined
              }
            >
              {verifying ? "VERIFYING VIA RPC..." : "VERIFY THIS MACHINE'S MEMORY"}
            </button>
            {showExportButton && (
              <button
                type="button"
                className="btn ghost"
                disabled={exporting || !apiReachable}
                onClick={handleExportJsonl}
                style={{ fontSize: "11px", padding: "7px 14px" }}
                title="Requires operator SIWE authentication"
              >
                {exporting ? "EXPORTING..." : "EXPORT JSONL + PROOFS"}
              </button>
            )}
          </div>
        </div>

        {/* Summary Metrics */}
        {!apiReachable ? (
          <div
            className="panel"
            style={{ fontFamily: "var(--m)", fontSize: "12px", color: "var(--mut)" }}
          >
            Memory API unavailable from this context (NEXT_PUBLIC_DATA_SOURCE is not set to api).
          </div>
        ) : isLoading ? (
          <div
            style={{
              fontFamily: "var(--m)",
              fontSize: "12px",
              color: "var(--mut)",
              padding: "8px 0",
            }}
          >
            Loading...
          </div>
        ) : isError ? (
          <div className="panel bad" style={{ fontFamily: "var(--m)", fontSize: "12px" }}>
            Memory data unavailable: {error instanceof Error ? error.message : "API error"}
            <button
              type="button"
              className="btn ghost"
              onClick={() => refetch()}
              style={{ marginLeft: "12px", fontSize: "10px", padding: "3px 8px" }}
            >
              Retry
            </button>
          </div>
        ) : summary ? (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
              gap: "12px",
            }}
          >
            <div
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "12px",
              }}
            >
              <div style={{ fontSize: "10px", color: "var(--mut)", fontFamily: "var(--m)" }}>
                TOTAL RECORDS
              </div>
              <div
                style={{
                  fontSize: "20px",
                  fontWeight: 800,
                  color: "var(--ink)",
                  fontFamily: "var(--m)",
                  marginTop: "4px",
                }}
              >
                {summary.totalRecords}
              </div>
            </div>

            <div
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "12px",
              }}
            >
              <div style={{ fontSize: "10px", color: "var(--mut)", fontFamily: "var(--m)" }}>
                FIRST RECORD
              </div>
              <div
                style={{
                  fontSize: "12px",
                  fontWeight: 700,
                  color: "var(--ink)",
                  fontFamily: "var(--m)",
                  marginTop: "6px",
                }}
              >
                {formatUtcTimestamp(summary.firstRecordAt)}
              </div>
            </div>

            <div
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "12px",
              }}
            >
              <div style={{ fontSize: "10px", color: "var(--mut)", fontFamily: "var(--m)" }}>
                LAST ANCHOR
              </div>
              <div
                style={{
                  fontSize: "12px",
                  fontWeight: 700,
                  color: "var(--ink)",
                  fontFamily: "var(--m)",
                  marginTop: "6px",
                }}
              >
                {summary.lastEpoch ? (
                  <>
                    Epoch #{summary.lastEpoch} · {formatUtcTimestamp(summary.lastAnchorAt)}
                    {summary.lastAnchorTx && (
                      <>
                        {" "}
                        <a
                          href={`${explorerUrl}/tx/${summary.lastAnchorTx}`}
                          target="_blank"
                          rel="noreferrer"
                          style={{ color: "var(--hot)" }}
                        >
                          ↗
                        </a>
                      </>
                    )}
                  </>
                ) : (
                  "Pending next hourly epoch"
                )}
              </div>
            </div>

            <div
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "12px",
              }}
            >
              <div style={{ fontSize: "10px", color: "var(--mut)", fontFamily: "var(--m)" }}>
                CHAIN STATUS
              </div>
              <div style={{ marginTop: "6px" }}>
                {summary.totalRecords === 0 ? (
                  <span className="badge" style={{ fontSize: "10px" }}>
                    No records yet
                  </span>
                ) : summary.intact ? (
                  <span className="badge ok" style={{ fontSize: "10px", fontWeight: 800 }}>
                    Chain intact ✓
                  </span>
                ) : (
                  <span
                    className="badge bad"
                    style={{ fontSize: "10px", fontWeight: 800 }}
                    title={summary.chainReason ?? undefined}
                  >
                    Gap detected ✕ {summary.gapAtSeq ? `(seq ${summary.gapAtSeq})` : ""}
                  </span>
                )}
              </div>
            </div>
          </div>
        ) : null}

        {/* Export Error */}
        {exportError && (
          <div
            className="panel bad"
            style={{ marginTop: "12px", fontFamily: "var(--m)", fontSize: "12px" }}
          >
            Export failed: {exportError}
          </div>
        )}

        {/* In-browser Verification Output */}
        {verifyError && (
          <div
            className="panel bad"
            style={{ marginTop: "12px", fontFamily: "var(--m)", fontSize: "12px" }}
          >
            Verification aborted: {verifyError}
          </div>
        )}

        {verifyResult && (
          <div
            className={`panel ${verifyResult.report.status === "VALID" ? "" : "bad"}`}
            style={{
              marginTop: "12px",
              borderColor:
                verifyResult.report.status === "VALID"
                  ? "rgba(34, 197, 94, 0.45)"
                  : "rgba(255, 77, 79, 0.45)",
              fontFamily: "var(--m)",
              fontSize: "12px",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: "8px",
              }}
            >
              <strong
                style={{
                  color: verifyResult.report.status === "VALID" ? "var(--ok)" : "var(--bad)",
                }}
              >
                BROWSER VERIFICATION: {verifyResult.report.summary}
              </strong>
              <span style={{ color: "var(--dim)", fontSize: "11px" }}>
                {verifyResult.usedRpc
                  ? `Verified via RPC (${shortHex(verifyResult.anchorAddress)})`
                  : "Local hash-chain verified (no anchored epochs yet)"}
              </span>
            </div>
            <div style={{ color: "var(--mut)", marginTop: "6px", fontSize: "11px" }}>
              Records checked: {verifyResult.report.totalRecords} · Anchored:{" "}
              {verifyResult.report.anchoredRecords} · Unanchored:{" "}
              {verifyResult.report.unanchoredRecords} · Epochs verified:{" "}
              {verifyResult.report.verifiedEpochs.length > 0
                ? verifyResult.report.verifiedEpochs.join(", ")
                : "none"}{" "}
              · On-chain receipts checked: {verifyResult.report.checkedOnchainReceipts}
              {verifyResult.report.erasedSeqs.length > 0 &&
                ` · Shredded seqs: ${verifyResult.report.erasedSeqs.join(", ")}`}
            </div>
          </div>
        )}
      </div>

      {/* Filter Toolbar + Timeline Table */}
      <div className="card tbltop" style={{ transform: "none" }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "10px",
            marginBottom: "12px",
          }}
        >
          <div className="cap" style={{ fontWeight: 700, letterSpacing: "0.06em" }}>
            APPEND-ONLY ACTION TIMELINE
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <label
              htmlFor={`anamnesis-filter-${machineId}`}
              style={{ fontFamily: "var(--m)", fontSize: "11px", color: "var(--mut)" }}
            >
              FILTER TYPE:
            </label>
            <select
              id={`anamnesis-filter-${machineId}`}
              value={typeFilter}
              onChange={(e) => {
                setCursor(null);
                setCursorHistory([]);
                setTypeFilter(e.target.value);
              }}
              style={{
                background: "var(--bg-panel)",
                color: "var(--ink)",
                border: "1px solid var(--ln)",
                padding: "4px 10px",
                fontFamily: "var(--m)",
                fontSize: "12px",
              }}
            >
              {ANAMNESIS_EVENT_FILTERS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            {(cursor !== null || cursorHistory.length > 0) && (
              <button
                type="button"
                className="btn ghost"
                style={{ fontSize: "10px", padding: "4px 8px" }}
                onClick={() => {
                  setCursor(null);
                  setCursorHistory([]);
                }}
              >
                Reset to latest
              </button>
            )}
          </div>
        </div>

        <div
          className="tbltop"
          style={{
            width: "100%",
            overflowX: "auto",
            WebkitOverflowScrolling: "touch",
            position: "relative",
          }}
        >
          <table
            className="tbl"
            style={{
              width: "100%",
              minWidth: "860px",
              borderCollapse: "separate",
              borderSpacing: 0,
            }}
          >
            <thead>
              <tr>
                <th
                  style={{
                    padding: "12px 14px",
                    borderBottom: "1px solid var(--ln)",
                    fontFamily: "var(--m)",
                    fontSize: "11px",
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    color: "var(--dim)",
                    textAlign: "left",
                    width: "70px",
                    whiteSpace: "nowrap",
                  }}
                >
                  SEQ
                </th>
                <th
                  style={{
                    padding: "12px 14px",
                    borderBottom: "1px solid var(--ln)",
                    fontFamily: "var(--m)",
                    fontSize: "11px",
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    color: "var(--dim)",
                    textAlign: "left",
                    width: "140px",
                    whiteSpace: "nowrap",
                  }}
                >
                  TIME (UTC)
                </th>
                <th
                  style={{
                    padding: "12px 14px",
                    borderBottom: "1px solid var(--ln)",
                    fontFamily: "var(--m)",
                    fontSize: "11px",
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    color: "var(--dim)",
                    textAlign: "left",
                    width: "180px",
                  }}
                >
                  EVENT &amp; EVIDENCE
                </th>
                <th
                  style={{
                    padding: "12px 14px",
                    borderBottom: "1px solid var(--ln)",
                    fontFamily: "var(--m)",
                    fontSize: "11px",
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    color: "var(--dim)",
                    textAlign: "left",
                    minWidth: "260px",
                  }}
                >
                  SUMMARY
                </th>
                <th
                  style={{
                    padding: "12px 14px",
                    borderBottom: "1px solid var(--ln)",
                    fontFamily: "var(--m)",
                    fontSize: "11px",
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    color: "var(--dim)",
                    textAlign: "left",
                    width: "150px",
                  }}
                >
                  FINALITY LADDER
                </th>
                <th
                  style={{
                    padding: "12px 14px",
                    borderBottom: "1px solid var(--ln)",
                    fontFamily: "var(--m)",
                    fontSize: "11px",
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    color: "var(--dim)",
                    textAlign: "right",
                    width: "100px",
                    whiteSpace: "nowrap",
                  }}
                >
                  PROOF
                </th>
              </tr>
            </thead>
            <tbody>
              {!apiReachable ? (
                <tr>
                  <td
                    colSpan={6}
                    style={{
                      textAlign: "center",
                      padding: "36px 16px",
                      color: "var(--mut)",
                      fontFamily: "var(--m)",
                      fontSize: "12px",
                      borderBottom: "1px solid var(--ln)",
                    }}
                  >
                    Data unavailable in offline mode.
                  </td>
                </tr>
              ) : isLoading ? (
                <tr>
                  <td
                    colSpan={6}
                    style={{
                      textAlign: "center",
                      padding: "36px 16px",
                      color: "var(--mut)",
                      fontFamily: "var(--m)",
                      fontSize: "12px",
                      borderBottom: "1px solid var(--ln)",
                    }}
                  >
                    Loading memory records...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    style={{
                      textAlign: "center",
                      padding: "36px 16px",
                      color: "var(--mut)",
                      fontFamily: "var(--m)",
                      fontSize: "12px",
                      borderBottom: "1px solid var(--ln)",
                    }}
                  >
                    No memory records found matching filter <code>{typeFilter}</code>.
                  </td>
                </tr>
              ) : (
                items.map((item: MemoryRecordListItem) => {
                  const accent = getEventTypeAccent(item.typeName);
                  return (
                    <tr
                      key={item.seq}
                      style={{
                        borderBottom: "1px solid var(--ln)",
                      }}
                    >
                      <td
                        style={{
                          padding: "12px 14px",
                          borderBottom: "1px solid var(--ln)",
                          fontFamily: "var(--m)",
                          fontWeight: 700,
                          whiteSpace: "nowrap",
                          color: "var(--hot)",
                          verticalAlign: "middle",
                        }}
                      >
                        #{item.seq}
                      </td>
                      <td
                        style={{
                          padding: "12px 14px",
                          borderBottom: "1px solid var(--ln)",
                          fontFamily: "var(--m)",
                          fontSize: "11px",
                          whiteSpace: "nowrap",
                          color: "var(--mut)",
                          verticalAlign: "middle",
                        }}
                      >
                        {formatUtcTimestamp(item.timestamp)}
                      </td>
                      <td
                        style={{
                          padding: "12px 14px",
                          borderBottom: "1px solid var(--ln)",
                          verticalAlign: "middle",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "6px",
                            flexWrap: "wrap",
                          }}
                        >
                          <span
                            style={{
                              fontFamily: "var(--m)",
                              fontSize: "10px",
                              fontWeight: 800,
                              padding: "2px 7px",
                              background: accent.bg,
                              color: accent.color,
                              border: `1px solid ${accent.border}`,
                            }}
                          >
                            {item.typeName}
                          </span>
                          {recordNote(item.recordHash) ? (
                            <span
                              style={{
                                fontFamily: "var(--m)",
                                fontSize: "10px",
                                fontWeight: 800,
                                padding: "2px 7px",
                                color: "var(--mut)",
                                border: "1px solid var(--ln)",
                                textTransform: "uppercase",
                              }}
                            >
                              Not counted
                            </span>
                          ) : (
                            <EvidenceBadge evidence={item.evidence} typeName={item.typeName} />
                          )}
                        </div>
                      </td>
                      <td
                        style={{
                          padding: "12px 14px",
                          borderBottom: "1px solid var(--ln)",
                          fontSize: "12px",
                          color: "var(--ink)",
                          lineHeight: 1.45,
                          wordBreak: "break-word",
                          overflowWrap: "break-word",
                          verticalAlign: "middle",
                        }}
                      >
                        <div>
                          {item.shredded
                            ? "Payload cryptographically shredded (erasure)"
                            : item.summary}
                        </div>
                        {recordNote(item.recordHash) && (
                          <div style={{ fontSize: "11px", color: "var(--mut)", marginTop: "3px" }}>
                            {recordNote(item.recordHash)}
                          </div>
                        )}
                        {item.typeName === "VENDOR_RECEIPT" && (
                          <div style={{ fontSize: "11px", color: "var(--mut)", marginTop: "3px" }}>
                            {OFFROUTER_RECEIPT_LABEL}
                          </div>
                        )}
                        <div
                          style={{
                            fontSize: "10px",
                            color: "var(--dim)",
                            fontFamily: "var(--m)",
                            marginTop: "3px",
                          }}
                        >
                          hash: {shortHex(item.recordHash, 10, 6)}
                          {item.txHash && !recordNote(item.recordHash) && (
                            <>
                              {" · "}
                              <a
                                href={`${explorerUrl}/tx/${item.txHash}`}
                                target="_blank"
                                rel="noreferrer"
                                style={{ color: "var(--hot)" }}
                              >
                                tx {shortHex(item.txHash, 6, 4)} ↗
                              </a>
                            </>
                          )}
                          {item.epoch && ` · epoch #${item.epoch}`}
                        </div>
                      </td>
                      <td
                        style={{
                          padding: "12px 14px",
                          borderBottom: "1px solid var(--ln)",
                          verticalAlign: "middle",
                        }}
                      >
                        <FinalityLadder
                          stage={item.finality}
                          urgent={isUrgentEventType(item.typeName) && Boolean(item.epoch)}
                          compact={true}
                        />
                      </td>
                      <td
                        style={{
                          padding: "12px 14px",
                          borderBottom: "1px solid var(--ln)",
                          textAlign: "right",
                          verticalAlign: "middle",
                          whiteSpace: "nowrap",
                        }}
                      >
                        <button
                          type="button"
                          className="btn ghost"
                          style={{
                            fontSize: "10px",
                            padding: "4px 12px",
                            minHeight: "26px",
                            transform: "none",
                            boxShadow: "none",
                          }}
                          onClick={() => openProofModal(item.seq)}
                        >
                          Verify ↗
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        <div
          style={{
            marginTop: "16px",
            paddingTop: "14px",
            borderTop: "1px solid var(--ln)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
          }}
        >
          {/* Left info */}
          <div style={{ fontFamily: "var(--m)", fontSize: "11px", color: "var(--mut)" }}>
            PAGE {cursorHistory.length + 1}
            {items.length > 0 && (
              <>
                {" · "}
                <span style={{ color: "var(--ink)", fontWeight: 700 }}>
                  SEQ #{items[items.length - 1].seq} – #{items[0].seq}
                </span>{" "}
                ({items.length} records)
              </>
            )}
            {" · "}
            TOTAL {summary?.totalRecords ?? items.length} ACTIONS
          </div>

          {/* Right controls */}
          <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <label
                htmlFor={`anamnesis-pagesize-${machineId}`}
                style={{ fontFamily: "var(--m)", fontSize: "10px", color: "var(--dim)" }}
              >
                PER PAGE:
              </label>
              <select
                id={`anamnesis-pagesize-${machineId}`}
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setCursor(null);
                  setCursorHistory([]);
                }}
                style={{
                  background: "var(--bg-panel)",
                  color: "var(--ink)",
                  border: "1px solid var(--ln)",
                  padding: "3px 8px",
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                }}
              >
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>

            <div style={{ display: "flex", gap: "6px" }}>
              <button
                type="button"
                className="btn ghost"
                style={{
                  fontSize: "11px",
                  padding: "4px 12px",
                  opacity: cursorHistory.length === 0 ? 0.4 : 1,
                  cursor: cursorHistory.length === 0 ? "not-allowed" : "pointer",
                }}
                disabled={cursorHistory.length === 0}
                onClick={() => {
                  if (cursorHistory.length === 0) return;
                  const prev = cursorHistory[cursorHistory.length - 1];
                  setCursorHistory((prevList) => prevList.slice(0, -1));
                  setCursor(prev);
                }}
              >
                ← NEWER
              </button>
              <button
                type="button"
                className="btn ghost"
                style={{
                  fontSize: "11px",
                  padding: "4px 12px",
                  opacity: data?.nextCursor == null ? 0.4 : 1,
                  cursor: data?.nextCursor == null ? "not-allowed" : "pointer",
                }}
                disabled={data?.nextCursor == null}
                onClick={() => {
                  if (data?.nextCursor == null) return;
                  setCursorHistory((prevList) => [...prevList, cursor]);
                  setCursor(data.nextCursor);
                }}
              >
                OLDER →
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Record Proof Modal */}
      {proofModalSeq !== null &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="estop-modal-backdrop"
            onClick={() => setProofModalSeq(null)}
            style={{ zIndex: 1000 }}
          >
            <div
              className="card"
              onClick={(e) => e.stopPropagation()}
              style={{
                width: "min(760px, 95vw)",
                maxHeight: "88vh",
                overflowY: "auto",
                background: "var(--bg)",
                border: "1px solid var(--hot)",
                padding: "20px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  borderBottom: "1px solid var(--ln)",
                  paddingBottom: "10px",
                  marginBottom: "14px",
                }}
              >
                <div>
                  <div className="cap" style={{ color: "var(--hot)", fontWeight: 800 }}>
                    ANAMNESIS RECORD PROOF · SEQ #{proofModalSeq}
                  </div>
                  <div style={{ fontSize: "11px", fontFamily: "var(--m)", color: "var(--mut)" }}>
                    Machine: {machineId}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setProofModalSeq(null)}
                  style={{ fontSize: "11px", padding: "4px 10px" }}
                >
                  ✕ CLOSE
                </button>
              </div>

              {proofLoading ? (
                <div style={{ fontFamily: "var(--m)", fontSize: "12px", color: "var(--mut)" }}>
                  Loading proof bundle...
                </div>
              ) : proofError ? (
                <div className="panel bad" style={{ fontFamily: "var(--m)", fontSize: "12px" }}>
                  {proofError}
                </div>
              ) : proofData ? (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "12px",
                    fontFamily: "var(--m)",
                    fontSize: "11px",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "8px",
                    }}
                  >
                    <FinalityLadder stage={proofData.record.finality} compact={false} />
                    <button
                      type="button"
                      className="btn"
                      disabled={singleCheckLoading}
                      onClick={handleVerifySingleRecord}
                      style={{ fontSize: "11px", padding: "6px 12px" }}
                    >
                      {singleCheckLoading
                        ? "VERIFYING AGAINST RPC..."
                        : "VERIFY THIS PROOF IN BROWSER"}
                    </button>
                  </div>

                  {singleCheckError && <div className="panel bad">{singleCheckError}</div>}

                  {singleCheckResult && (
                    <div
                      className={`panel ${singleCheckResult.report.status === "VALID" ? "" : "bad"}`}
                      style={{
                        borderColor:
                          singleCheckResult.report.status === "VALID"
                            ? "rgba(34, 197, 94, 0.45)"
                            : "rgba(255, 77, 79, 0.45)",
                      }}
                    >
                      <strong
                        style={{
                          color:
                            singleCheckResult.report.status === "VALID"
                              ? "var(--ok)"
                              : "var(--bad)",
                        }}
                      >
                        {singleCheckResult.report.summary}
                      </strong>
                    </div>
                  )}

                  <div
                    style={{
                      background: "var(--bg-panel)",
                      border: "1px solid var(--ln)",
                      padding: "12px",
                    }}
                  >
                    <div style={{ color: "var(--mut)", marginBottom: "6px", fontWeight: 700 }}>
                      CRYPTOGRAPHIC IDENTIFIERS
                    </div>
                    <div style={{ wordBreak: "break-all", lineHeight: 1.7 }}>
                      <div>recordHash: {proofData.record.recordHash}</div>
                      <div>prevHash: {proofData.record.prevHash}</div>
                      <div>payloadHash: {proofData.record.payloadHash}</div>
                      <div>sourceRef: {proofData.record.sourceRef}</div>
                      <div>
                        salt:{" "}
                        {proofData.record.salt ?? (
                          <span style={{ color: "var(--dim)" }}>
                            [Redacted on public route · operator SIWE required for salt preimage]
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div
                    style={{
                      background: "var(--bg-panel)",
                      border: "1px solid var(--ln)",
                      padding: "12px",
                    }}
                  >
                    <div style={{ color: "var(--mut)", marginBottom: "6px", fontWeight: 700 }}>
                      CANONICAL PAYLOAD ({proofData.record.typeName})
                    </div>
                    {proofData.record.shredded ? (
                      <div style={{ color: "#eab308" }}>
                        Cryptographically shredded: payload salt purged while preserving recordHash
                        and prevHash chain continuity.
                      </div>
                    ) : proofData.record.canonicalPayload ? (
                      <pre
                        style={{
                          margin: 0,
                          whiteSpace: "pre-wrap",
                          wordBreak: "break-word",
                          color: "var(--ink)",
                        }}
                      >
                        {JSON.stringify(proofData.record.canonicalPayload, null, 2)}
                      </pre>
                    ) : (
                      <div style={{ color: "var(--dim)" }}>
                        Sign in with Ethereum as the machine operator to inspect non-public payload
                        fields, or export JSONL+proofs.
                      </div>
                    )}
                  </div>

                  <div
                    style={{
                      background: "var(--bg-panel)",
                      border: "1px solid var(--ln)",
                      padding: "12px",
                    }}
                  >
                    <div style={{ color: "var(--mut)", marginBottom: "6px", fontWeight: 700 }}>
                      MERKLE INCLUSION PROOFS
                    </div>
                    {proofData.epoch ? (
                      <div style={{ wordBreak: "break-all", lineHeight: 1.7 }}>
                        <div>
                          Epoch #{proofData.epoch.epoch} Root: {proofData.epoch.root}
                        </div>
                        {proofData.epoch.txHash && (
                          <div>
                            Anchor Tx:{" "}
                            <a
                              href={`${explorerUrl}/tx/${proofData.epoch.txHash}`}
                              target="_blank"
                              rel="noreferrer"
                              style={{ color: "var(--hot)" }}
                            >
                              {proofData.epoch.txHash} ↗
                            </a>
                          </div>
                        )}
                        <div>recordProof nodes ({proofData.recordProof.length}):</div>
                        <pre
                          style={{ margin: "4px 0", whiteSpace: "pre-wrap", color: "var(--dim)" }}
                        >
                          {JSON.stringify(proofData.recordProof, null, 2)}
                        </pre>
                        <div>epochProof nodes ({proofData.epochProof.length}):</div>
                        <pre
                          style={{ margin: "4px 0", whiteSpace: "pre-wrap", color: "var(--dim)" }}
                        >
                          {JSON.stringify(proofData.epochProof, null, 2)}
                        </pre>
                      </div>
                    ) : (
                      <div style={{ color: "var(--dim)" }}>
                        Not yet anchored on-chain (status: Recorded). Next hourly anchor or urgent
                        freeze seal will commit this record&apos;s leaf to AnamnesisAnchor.
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
