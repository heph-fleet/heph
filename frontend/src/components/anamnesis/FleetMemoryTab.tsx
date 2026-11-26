"use client";

import { useState } from "react";
import Link from "next/link";
import { getActiveChain, getExplorerBaseUrl } from "@heph/shared/chains";
import {
  exportMachineMemoryJsonl,
  isApiReachable,
  useFleetMemory,
  type MemoryFleetItem,
} from "@/lib/api";
import {
  ANAMNESIS_EVENT_FILTERS,
  FINALITY_LADDER_STAGES,
  getEventTypeAccent,
  getFinalityStageIndex,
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

export function FleetMemoryTab() {
  const [cursor, setCursor] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const activeChain = getActiveChain();
  const explorerUrl = getExplorerBaseUrl(activeChain.id);
  const apiReachable = isApiReachable();

  const { data, isLoading, isError, error } = useFleetMemory({
    cursor,
    limit: 50,
    type: typeFilter,
  });

  async function handleExportMachine(machineId: string, machineLabel: string) {
    setExportingId(machineId);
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
      setExportError(err instanceof Error ? err.message : "Failed to export machine JSONL");
    } finally {
      setExportingId(null);
    }
  }

  const items = data?.items ?? [];

  return (
    <div
      style={{
        backgroundColor: "var(--bg-card)",
        border: "1px solid var(--ln)",
        borderRadius: "4px",
        padding: "20px",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "12px",
          marginBottom: "16px",
        }}
      >
        <div>
          <h3 style={{ margin: 0, fontSize: "15px", color: "var(--ink)" }}>
            FLEET-WIDE ANAMNESIS MEMORY TIMELINE
          </h3>
          <p style={{ margin: "4px 0 0", fontSize: "12px", color: "var(--mut)" }}>
            Tamper-evident audit log across every registered machine in your authenticated fleet.{" "}
            <Link href="/anamnesis" style={{ color: "var(--hot)", textDecoration: "none" }}>
              Open Public Anamnesis Verifier ↗
            </Link>
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <label
            htmlFor="fleet-memory-type-filter"
            style={{ fontFamily: "var(--m)", fontSize: "11px", color: "var(--mut)" }}
          >
            EVENT TYPE:
          </label>
          <select
            id="fleet-memory-type-filter"
            value={typeFilter}
            onChange={(e) => {
              setCursor(null);
              setTypeFilter(e.target.value);
            }}
            style={{
              background: "var(--bg-panel)",
              color: "var(--ink)",
              border: "1px solid var(--ln)",
              padding: "4px 10px",
              fontFamily: "var(--m)",
              fontSize: "16px",
            }}
          >
            {ANAMNESIS_EVENT_FILTERS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          {cursor !== null && (
            <button
              type="button"
              className="pill"
              style={{ fontSize: "11px", padding: "5px 10px" }}
              onClick={() => setCursor(null)}
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {exportError && (
        <div
          className="panel bad"
          style={{ marginBottom: "12px", fontFamily: "var(--m)", fontSize: "12px" }}
        >
          Export failed: {exportError}
        </div>
      )}

      {!apiReachable ? (
        <div
          style={{
            color: "var(--mut)",
            fontFamily: "var(--m)",
            fontSize: "12px",
            padding: "24px 0",
          }}
        >
          Fleet Memory API unavailable in sample mode.
        </div>
      ) : isLoading ? (
        <div
          style={{
            color: "var(--mut)",
            fontFamily: "var(--m)",
            fontSize: "12px",
            padding: "24px 0",
          }}
        >
          Loading fleet memory records...
        </div>
      ) : isError ? (
        <div
          style={{
            color: "var(--bad)",
            fontFamily: "var(--m)",
            fontSize: "12px",
            padding: "16px 0",
          }}
        >
          Sign in with your operator wallet to view authenticated fleet-wide memory logs (
          {error instanceof Error ? error.message : "Auth required"}).
        </div>
      ) : items.length === 0 ? (
        <div
          style={{
            color: "var(--mut)",
            fontFamily: "var(--m)",
            fontSize: "12px",
            padding: "24px 0",
          }}
        >
          No memory events recorded yet across this fleet.
        </div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
            <thead>
              <tr
                style={{
                  borderBottom: "1px solid var(--ln)",
                  textAlign: "left",
                  color: "var(--mut)",
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                }}
              >
                <th style={{ padding: "8px 10px" }}>TIME (UTC)</th>
                <th style={{ padding: "8px 10px" }}>MACHINE</th>
                <th style={{ padding: "8px 10px" }}>SEQ / TYPE</th>
                <th style={{ padding: "8px 10px" }}>SUMMARY</th>
                <th style={{ padding: "8px 10px" }}>FINALITY</th>
                <th style={{ padding: "8px 10px", textAlign: "right" }}>EXPORT</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item: MemoryFleetItem) => {
                const accent = getEventTypeAccent(item.typeName);
                const stageIdx = getFinalityStageIndex(item.finality);
                return (
                  <tr
                    key={`${item.machineId}-${item.seq}`}
                    style={{
                      borderBottom: "1px solid var(--ln)",
                      fontFamily: "var(--m)",
                    }}
                  >
                    <td
                      style={{
                        padding: "10px",
                        whiteSpace: "nowrap",
                        color: "var(--mut)",
                        fontSize: "11px",
                      }}
                    >
                      {formatUtcTimestamp(item.timestamp)}
                    </td>
                    <td style={{ padding: "10px", whiteSpace: "nowrap" }}>
                      <Link
                        href={`/fleet/${item.machineId}`}
                        style={{ color: "var(--ink)", fontWeight: 700, textDecoration: "none" }}
                      >
                        {item.machineLabel || shortHex(item.machineId, 8, 6)}
                      </Link>
                      <div style={{ fontSize: "10px", color: "var(--dim)" }}>
                        <Link
                          href={`/passport/${item.machineId}`}
                          style={{ color: "var(--hot)", textDecoration: "none" }}
                        >
                          Passport ↗
                        </Link>
                      </div>
                    </td>
                    <td style={{ padding: "10px", whiteSpace: "nowrap" }}>
                      <span style={{ color: "var(--dim)", marginRight: "6px" }}>#{item.seq}</span>
                      <span
                        style={{
                          padding: "2px 6px",
                          fontSize: "10px",
                          fontWeight: 700,
                          background: accent.bg,
                          color: accent.color,
                          border: `1px solid ${accent.border}`,
                        }}
                      >
                        {item.typeName}
                      </span>
                    </td>
                    <td
                      style={{
                        padding: "10px",
                        color: "var(--ink)",
                        fontSize: "11px",
                        maxWidth: "340px",
                      }}
                    >
                      <div>{item.shredded ? "Payload shredded" : item.summary}</div>
                      <div style={{ fontSize: "10px", color: "var(--dim)", marginTop: "2px" }}>
                        {item.txHash && (
                          <a
                            href={`${explorerUrl}/tx/${item.txHash}`}
                            target="_blank"
                            rel="noreferrer"
                            style={{ color: "var(--hot)", textDecoration: "none" }}
                          >
                            tx {shortHex(item.txHash, 6, 4)} ↗
                          </a>
                        )}
                        {item.epoch && ` · epoch #${item.epoch}`}
                      </div>
                    </td>
                    <td style={{ padding: "10px", whiteSpace: "nowrap" }}>
                      <span
                        style={{
                          fontSize: "10px",
                          fontWeight: 700,
                          padding: "2px 6px",
                          border: `1px solid ${stageIdx >= 3 ? "var(--ok)" : stageIdx >= 1 ? "var(--hot)" : "var(--ln)"}`,
                          color:
                            stageIdx >= 3
                              ? "var(--ok)"
                              : stageIdx >= 1
                                ? "var(--hot)"
                                : "var(--mut)",
                        }}
                      >
                        {FINALITY_LADDER_STAGES[stageIdx]}
                      </span>
                    </td>
                    <td style={{ padding: "10px", textAlign: "right", whiteSpace: "nowrap" }}>
                      <button
                        type="button"
                        className="pill"
                        disabled={exportingId === item.machineId}
                        onClick={() => handleExportMachine(item.machineId, item.machineLabel)}
                        style={{ fontSize: "10px", padding: "4px 8px" }}
                      >
                        {exportingId === item.machineId ? "..." : "JSONL"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {data?.nextCursor != null && (
        <div style={{ marginTop: "12px", display: "flex", justifyContent: "flex-end" }}>
          <button
            type="button"
            className="pill"
            style={{ fontSize: "11px", padding: "5px 12px" }}
            onClick={() => setCursor(data.nextCursor)}
          >
            Load older records →
          </button>
        </div>
      )}
    </div>
  );
}
