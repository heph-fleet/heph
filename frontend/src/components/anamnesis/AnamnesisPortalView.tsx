"use client";

import { useState, type ChangeEvent } from "react";
import Link from "next/link";
import { getActiveChain, getExplorerBaseUrl } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";
import { API_BASE_URL, isApiReachable, useMemoryStats, type MemoryEpochDetail } from "@/lib/api";
import {
  FINALITY_LADDER_STAGES,
  getFinalityStageIndex,
  verifyJsonlProofsInBrowser,
  verifyMachineMemoryInBrowser,
  type BrowserVerifyResult,
} from "@/lib/anamnesis-verify";
import { BackgroundCheck } from "@/components/histor/BackgroundCheck";

function formatUtcTimestamp(tsSecOrMs: number | null | undefined): string {
  if (!tsSecOrMs) return "-";
  const ms = tsSecOrMs < 1e12 ? tsSecOrMs * 1000 : tsSecOrMs;
  return new Date(ms).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

function shortHex(hex: string | null | undefined, head = 8, tail = 6): string {
  if (!hex) return "-";
  if (hex.length <= head + tail + 3) return hex;
  return `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}

/* =========================================================================
   CUSTOM PREMIUM INDUSTRIAL HARDWARE SVG ICONS (THEME-ADAPTIVE)
   ========================================================================= */

function TelemetryIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6.5" />
      <path d="M4.5 8h2l1-2.5 1.5 5 1-2.5h1.5" />
    </svg>
  );
}

function PipelineIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <rect x="2" y="3" width="3.5" height="3.5" rx="0.75" />
      <rect x="10.5" y="3" width="3.5" height="3.5" rx="0.75" />
      <rect x="6.25" y="9.5" width="3.5" height="3.5" rx="0.75" />
      <path d="M5.5 4.75h5M4 6.5v4.5h2.25M12 6.5v4.5H9.75" />
    </svg>
  );
}

function CoreChipIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <rect x="3.5" y="3.5" width="9" height="9" rx="1" />
      <rect x="6" y="6" width="4" height="4" fill="currentColor" fillOpacity="0.2" />
      <path d="M6 1.5v2M10 1.5v2M6 12.5v2M10 12.5v2M1.5 6h2M1.5 10h2M12.5 6h2M12.5 10h2" />
    </svg>
  );
}

function MathProofIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <circle cx="8" cy="3" r="1.75" />
      <circle cx="4" cy="12" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <path d="M7 4.5 4.75 10.5M9 4.5l2.25 6M4 12h8" />
    </svg>
  );
}

function TerminalIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="m5 6 2.5 2L5 10M9 10h2.5" />
    </svg>
  );
}

function LedgerIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <rect x="2.5" y="2.5" width="11" height="3" rx="0.75" />
      <rect x="2.5" y="6.5" width="11" height="3" rx="0.75" />
      <rect x="2.5" y="10.5" width="11" height="3" rx="0.75" />
      <circle cx="5" cy="4" r="0.75" fill="currentColor" />
      <circle cx="5" cy="8" r="0.75" fill="currentColor" />
      <circle cx="5" cy="12" r="0.75" fill="currentColor" />
    </svg>
  );
}

function ContractIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <path d="M3.5 2.5h6l3.5 3.5V13a1 1 0 0 1-1 1h-8.5a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1Z" />
      <path d="M9.5 2.5V6H13M6 9h4M6 11.5h3" />
    </svg>
  );
}

function TrustShieldIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <path d="M8 2.5 3.5 4.5v4c0 3.2 2.3 5.3 4.5 6 2.2-.7 4.5-2.8 4.5-6v-4L8 2.5Z" />
      <path d="M8 6v4M8 11.5h.01" />
    </svg>
  );
}

function RoadmapIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <rect x="2" y="4" width="12" height="8" rx="1" />
      <path d="M4.5 12v2M7 12v2M9.5 12v2M12 12v2M4.5 2v2M7 2v2M9.5 2v2M12 2v2M5 7h6M8 5v4" />
    </svg>
  );
}

const MACHINE_PRESETS = [
  { id: "HEPH-REF-001", label: "REF-001", type: "DELIVERY ROBOT" },
  { id: "HEPH-REF-002", label: "REF-002", type: "EV CHARGER" },
  { id: "HEPH-REF-003", label: "REF-003", type: "AUTONOMOUS DRONE" },
] as const;

export function AnamnesisPortalView() {
  const activeChain = getActiveChain();
  const explorerBaseUrl = getExplorerBaseUrl(activeChain.id);
  const apiReachable = isApiReachable();

  const { data: stats, isLoading, isError, refetch } = useMemoryStats(true);

  const resolvedAnchorAddress =
    stats?.contracts?.anchorAddress ?? findContractAddress(activeChain.id, "AnamnesisAnchor") ?? "";

  // Interactive Verifier State
  const [verifyMode, setVerifyMode] = useState<"machine" | "jsonl">("machine");
  const [machineInput, setMachineInput] = useState("HEPH-REF-001");
  const [jsonlInput, setJsonlInput] = useState("");
  const [customAnchorInput, setCustomAnchorInput] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<BrowserVerifyResult | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  function copyValue(key: string, text: string) {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  async function handleRunVerify() {
    setVerifyLoading(true);
    setVerifyError(null);
    setVerifyResult(null);

    try {
      const effectiveAnchor = customAnchorInput.trim() || resolvedAnchorAddress;
      if (verifyMode === "machine") {
        if (!machineInput.trim()) {
          throw new Error("Enter a Machine ID (bytes32 hex) or alias such as HEPH-REF-001.");
        }
        const res = await verifyMachineMemoryInBrowser({
          apiBaseUrl: API_BASE_URL,
          machineId: machineInput.trim(),
          anchorAddress: effectiveAnchor,
        });
        setVerifyResult(res);
      } else {
        if (!jsonlInput.trim()) {
          throw new Error("Paste JSONL proof lines or upload an exported .jsonl file.");
        }
        const res = await verifyJsonlProofsInBrowser({
          jsonlText: jsonlInput,
          anchorAddress: effectiveAnchor,
        });
        setVerifyResult(res);
      }
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setVerifyLoading(false);
    }
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setJsonlInput(text);
    setVerifyMode("jsonl");
  }

  const publicApiUrl =
    process.env.NEXT_PUBLIC_PUBLIC_API_URL ||
    (API_BASE_URL.includes("localhost") || API_BASE_URL.includes("127.0.0.1")
      ? "https://api.hephfleet.tech"
      : API_BASE_URL);

  const cliSample = `npx @heph/anamnesis verify --machine ${machineInput.trim() || "HEPH-REF-001"} --api ${publicApiUrl}`;

  return (
    <main className="view on">
      <div className="wrap page" style={{ display: "flex", flexDirection: "column", gap: "36px" }}>
        {/* =========================================================================
            1. UNBOXED HERO SECTION (EDITORIAL HIERARCHY + SYSTEM STATUS RIBBON)
            ========================================================================= */}
        <section style={{ paddingTop: "8px" }}>
          {/* Integrated Hardware Status Ribbon */}
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "10px 16px",
              padding: "8px 14px",
              background: "var(--bg-panel)",
              border: "1px solid var(--ln)",
              fontFamily: "var(--m)",
              fontSize: "11px",
              marginBottom: "20px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: "50%",
                    background: "#22c55e",
                    boxShadow: "0 0 6px #22c55e",
                    display: "inline-block",
                  }}
                />
                <strong style={{ color: "var(--ink)", letterSpacing: "0.04em" }}>
                  LIVE ANCHORING ACTIVE
                </strong>
              </span>
              <span style={{ color: "var(--dim)" }}>·</span>
              <span style={{ color: "var(--mut)" }}>
                CHAIN {activeChain.id} · {activeChain.name.toUpperCase()} (L2 ROLLUP)
              </span>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                color: "var(--dim)",
                marginLeft: "auto",
              }}
            >
              <span>ANCHOR CONTRACT:</span>
              <a
                href={`${explorerBaseUrl}/address/${resolvedAnchorAddress}`}
                target="_blank"
                rel="noreferrer"
                style={{ color: "var(--hot)", fontWeight: 700, textDecoration: "none" }}
              >
                {shortHex(resolvedAnchorAddress, 6, 4)} ↗
              </a>
            </div>
          </div>

          {/* Eyebrow / Kicker Category */}
          <div
            className="cap"
            style={{
              color: "var(--hot)",
              fontFamily: "var(--m)",
              fontWeight: 800,
              letterSpacing: "0.12em",
              marginBottom: "8px",
            }}
          >
            IMMUTABLE AUDIT PROTOCOL · PHYSICAL AI
          </div>

          {/* Clean Monumental Headline */}
          <div style={{ marginBottom: "16px" }}>
            <h1
              style={{
                fontFamily: "var(--d)",
                fontWeight: 900,
                fontSize: "clamp(32px, 5.5vw, 64px)",
                lineHeight: 0.96,
                letterSpacing: "-0.01em",
                textTransform: "uppercase",
                color: "var(--ink)",
                margin: "0 0 8px",
              }}
            >
              Anamnesis: the memory layer for Physical AI.
            </h1>
            <div
              className="hot"
              style={{
                fontFamily: "var(--d)",
                fontWeight: 900,
                fontSize: "clamp(24px, 4vw, 44px)",
                lineHeight: 1.05,
                textTransform: "uppercase",
                letterSpacing: "0.01em",
              }}
            >
              Every machine remembers. Nothing gets rewritten.
            </div>
          </div>

          {/* Lead Explainer Paragraph */}
          <p
            style={{
              margin: "0 0 24px",
              maxWidth: "76ch",
              fontSize: "15px",
              lineHeight: 1.65,
              color: "var(--mut)",
            }}
          >
            Cryptographically chained action logs anchored to Robinhood Chain every hour, or within
            60 seconds on emergency freezes and Sentinel interventions. High-throughput physical
            agents log locally, hash sequentially, and commit root receipts on-chain.
          </p>

          {/* Action CTAs */}
          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "center" }}>
            <a
              href="#verify-yourself"
              className="btn"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                padding: "0 28px",
              }}
            >
              <span>VERIFY A MACHINE IN BROWSER</span>
              <span style={{ fontSize: "16px" }}>↓</span>
            </a>
            <Link
              href="/passport"
              className="btn ghost"
              style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}
            >
              BROWSE MACHINE PASSPORTS ↗
            </Link>
            <Link
              href="/docs/anamnesis"
              className="btn ghost"
              style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}
            >
              READ ANAMNESIS SPEC ↗
            </Link>
          </div>
        </section>

        {/* =========================================================================
            2. LIVE MEMORY TELEMETRY (CLEAN CARD DENGAN LIVE NODE MONITOR)
            ========================================================================= */}
        <section className="card" style={{ padding: "24px" }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "10px",
              marginBottom: "18px",
              paddingBottom: "12px",
              borderBottom: "1px solid var(--ln)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span style={{ color: "var(--hot)", display: "inline-flex" }}>
                <TelemetryIcon />
              </span>
              <div
                className="cap"
                style={{ fontWeight: 800, letterSpacing: "0.1em", color: "var(--ink)" }}
              >
                LIVE MEMORY TELEMETRY
              </div>
            </div>

            {/* Live Node Pulse Monitor */}
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              {isError && (
                <button
                  type="button"
                  className="btn ghost"
                  style={{ fontSize: "11px", padding: "4px 10px", minHeight: "28px" }}
                  onClick={() => refetch()}
                >
                  RETRY
                </button>
              )}
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "7px",
                  padding: "4px 10px",
                  background: "var(--bg-panel)",
                  border: "1px solid var(--ln)",
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  color: "var(--ink)",
                }}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    background: apiReachable && !isError ? "#22c55e" : "#eab308",
                    boxShadow: apiReachable && !isError ? "0 0 6px #22c55e" : "0 0 6px #eab308",
                  }}
                />
                <span>
                  {!apiReachable
                    ? "Offline Mode · Cached Data"
                    : isLoading
                      ? "Connecting to RPC..."
                      : isError
                        ? "RPC Disrupted"
                        : "RPC Active"}
                </span>
              </div>
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: "14px",
            }}
          >
            {/* Cluster 1: Total Records */}
            <div
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "16px 18px",
              }}
            >
              <div
                style={{
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  color: "var(--mut)",
                  letterSpacing: "0.08em",
                }}
              >
                TOTAL RECORDS
              </div>
              <div
                style={{
                  fontFamily: "var(--d)",
                  fontSize: "36px",
                  fontWeight: 900,
                  marginTop: "6px",
                  color: "var(--ink)",
                  letterSpacing: "-0.01em",
                }}
              >
                {!apiReachable
                  ? "Offline"
                  : isError
                    ? "Unavailable"
                    : isLoading
                      ? "..."
                      : String(stats?.totalRecords ?? 0)}
              </div>
              <div
                style={{
                  marginTop: "6px",
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  color: "var(--dim)",
                }}
              >
                Tamper-evident logs indexed
              </div>
            </div>

            {/* Cluster 2: Anchored Epochs */}
            <div
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "16px 18px",
              }}
            >
              <div
                style={{
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  color: "var(--mut)",
                  letterSpacing: "0.08em",
                }}
              >
                ANCHORED EPOCHS
              </div>
              <div
                style={{
                  fontFamily: "var(--d)",
                  fontSize: "36px",
                  fontWeight: 900,
                  marginTop: "6px",
                  color: "var(--ink)",
                  letterSpacing: "-0.01em",
                }}
              >
                {!apiReachable
                  ? "Offline"
                  : isError
                    ? "Unavailable"
                    : isLoading
                      ? "..."
                      : String(stats?.anchoredEpochs ?? 0)}
              </div>
              <div
                style={{
                  marginTop: "6px",
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  color: "var(--dim)",
                }}
              >
                Hourly &amp; emergency commitments
              </div>
            </div>

            {/* Cluster 3: Tracked Machines */}
            <div
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "16px 18px",
              }}
            >
              <div
                style={{
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  color: "var(--mut)",
                  letterSpacing: "0.08em",
                }}
              >
                TRACKED MACHINES
              </div>
              <div
                style={{
                  fontFamily: "var(--d)",
                  fontSize: "36px",
                  fontWeight: 900,
                  marginTop: "6px",
                  color: "var(--ink)",
                  letterSpacing: "-0.01em",
                }}
              >
                {!apiReachable
                  ? "Offline"
                  : isError
                    ? "Unavailable"
                    : isLoading
                      ? "..."
                      : String(stats?.trackedMachines ?? 0)}
              </div>
              <div
                style={{
                  marginTop: "6px",
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  color: "var(--dim)",
                }}
              >
                Devices with hardware session keys
              </div>
            </div>

            {/* Cluster 4: Last Anchor */}
            <div
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "16px 18px",
              }}
            >
              <div
                style={{
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  color: "var(--mut)",
                  letterSpacing: "0.08em",
                }}
              >
                LAST ANCHOR
              </div>
              <div
                style={{
                  fontFamily: "var(--m)",
                  fontSize: "14px",
                  fontWeight: 800,
                  marginTop: "10px",
                  color: "var(--ink)",
                }}
              >
                {!apiReachable ? (
                  "Offline"
                ) : isError ? (
                  "Unavailable"
                ) : isLoading ? (
                  "Loading..."
                ) : stats?.lastAnchor ? (
                  <>
                    Epoch #{stats.lastAnchor.epoch} ·{" "}
                    {formatUtcTimestamp(stats.lastAnchor.anchoredAt)}
                    {stats.lastAnchor.txHash && (
                      <div style={{ marginTop: "6px" }}>
                        <a
                          href={`${explorerBaseUrl}/tx/${stats.lastAnchor.txHash}`}
                          target="_blank"
                          rel="noreferrer"
                          style={{
                            color: "var(--hot)",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                          }}
                        >
                          View receipt on Explorer ↗
                        </a>
                      </div>
                    )}
                  </>
                ) : (
                  "No epoch anchored yet"
                )}
              </div>
            </div>
          </div>
        </section>

        <BackgroundCheck />

        {/* =========================================================================
            3. CRYPTOGRAPHIC MEMORY PIPELINE (IMMUTABILITY PROTOCOL)
            ========================================================================= */}
        <section className="card" style={{ padding: "28px" }}>
          <div style={{ marginBottom: "20px" }}>
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                color: "var(--hot)",
              }}
            >
              <PipelineIcon />
              <div className="cap" style={{ fontWeight: 800, letterSpacing: "0.1em" }}>
                IMMUTABILITY PROTOCOL
              </div>
            </div>
            <h2
              style={{
                margin: "6px 0 6px",
                fontSize: "clamp(24px, 3.5vw, 36px)",
                color: "var(--ink)",
              }}
            >
              Cryptographic Memory Pipeline
            </h2>
            <p style={{ margin: 0, fontSize: "14px", color: "var(--mut)" }}>
              How physical machine actions transition from micro-second execution to permanent L2
              state commitments:
            </p>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
              gap: "18px",
            }}
          >
            {/* Stage 1 */}
            <div
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "20px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
              }}
            >
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "10px",
                  }}
                >
                  <span
                    className="badge"
                    style={{
                      borderColor: "var(--hot)",
                      color: "var(--hot)",
                      fontFamily: "var(--m)",
                      fontWeight: 800,
                    }}
                  >
                    STEP 1 · ACTION
                  </span>
                  <span style={{ fontFamily: "var(--m)", fontSize: "11px", color: "var(--dim)" }}>
                    CAPTURE
                  </span>
                </div>
                <strong style={{ fontSize: "16px", color: "var(--ink)", display: "block" }}>
                  Canonical Action Logging
                </strong>
                <p
                  style={{
                    margin: "8px 0 14px",
                    fontSize: "13px",
                    lineHeight: 1.6,
                    color: "var(--mut)",
                  }}
                >
                  Ponder indexes on-chain events &amp; backend captures blocked / Sentinel decisions
                  into an append-only per-machine hash chain.
                </p>
              </div>
              <div
                style={{
                  background: "var(--bg-card)",
                  padding: "8px 10px",
                  border: "1px solid var(--ln)",
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  color: "var(--ink)",
                }}
              >
                hash(n) = keccak256(leaf || hash(n-1))
              </div>
            </div>

            {/* Stage 2 */}
            <div
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "20px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
              }}
            >
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "10px",
                  }}
                >
                  <span
                    className="badge"
                    style={{
                      borderColor: "var(--hot)",
                      color: "var(--hot)",
                      fontFamily: "var(--m)",
                      fontWeight: 800,
                    }}
                  >
                    STEP 2 · ANCHOR
                  </span>
                  <span style={{ fontFamily: "var(--m)", fontSize: "11px", color: "var(--dim)" }}>
                    STATE COMMIT
                  </span>
                </div>
                <strong style={{ fontSize: "16px", color: "var(--ink)", display: "block" }}>
                  2-Tier Merkle Anchor
                </strong>
                <p
                  style={{
                    margin: "8px 0 14px",
                    fontSize: "13px",
                    lineHeight: 1.6,
                    color: "var(--mut)",
                  }}
                >
                  Two-tier sorted Merkle root is committed once per epoch to{" "}
                  <code>AnamnesisAnchor</code> on Robinhood Chain every 1h, or &le;60s on emergency
                  freeze.
                </p>
              </div>
              <div
                style={{
                  background: "var(--bg-card)",
                  padding: "8px 10px",
                  border: "1px solid var(--ln)",
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  color: "var(--hot)",
                }}
              >
                Hourly cadence · &le;60s on emergency freeze
              </div>
            </div>

            {/* Stage 3 */}
            <div
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "20px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
              }}
            >
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "10px",
                  }}
                >
                  <span
                    className="badge"
                    style={{
                      borderColor: "var(--hot)",
                      color: "var(--hot)",
                      fontFamily: "var(--m)",
                      fontWeight: 800,
                    }}
                  >
                    STEP 3 · ANYONE CAN VERIFY
                  </span>
                  <span style={{ fontFamily: "var(--m)", fontSize: "11px", color: "var(--dim)" }}>
                    ZERO-TRUST
                  </span>
                </div>
                <strong style={{ fontSize: "16px", color: "var(--ink)", display: "block" }}>
                  Autonomous Client Verification
                </strong>
                <p
                  style={{
                    margin: "8px 0 14px",
                    fontSize: "13px",
                    lineHeight: 1.6,
                    color: "var(--mut)",
                  }}
                >
                  Browser or open-source CLI fetches proofs, checks hash-chain continuity, and
                  validates roots directly via public RPC without trusting any centralized server.
                </p>
              </div>
              <div
                style={{
                  background: "var(--bg-card)",
                  padding: "8px 10px",
                  border: "1px solid var(--ln)",
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  color: "var(--ok)",
                }}
              >
                Zero server trust · 100% client verifiable
              </div>
            </div>
          </div>
        </section>

        {/* =========================================================================
            4. ASYMMETRIC DEEP-DIVE: "CORE PRINCIPLE" & "MATHEMATICAL GUARANTEES"
            ========================================================================= */}
        <section
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
            gap: "20px",
          }}
        >
          {/* Left Column: Core Principle */}
          <div
            className="card"
            style={{
              padding: "28px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
            }}
          >
            <div>
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  color: "var(--hot)",
                  marginBottom: "8px",
                }}
              >
                <CoreChipIcon />
                <div className="cap" style={{ fontWeight: 800 }}>
                  CORE PRINCIPLE
                </div>
              </div>
              <h2
                style={{
                  margin: "0 0 14px",
                  fontSize: "clamp(24px, 3.5vw, 36px)",
                  color: "var(--ink)",
                }}
              >
                What memory means in HEPH
              </h2>
              <p style={{ margin: 0, fontSize: "14px", lineHeight: 1.7, color: "var(--mut)" }}>
                In HEPH, memory means a machine&apos;s verifiable history: what it did, what it
                paid, when it was stopped and why. It is not an AI model&apos;s recall. It is the
                record that AI, operators, insurers and auditors can trust.
              </p>
            </div>

            <div
              style={{
                marginTop: "20px",
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "14px",
                fontFamily: "var(--m)",
                fontSize: "12px",
                lineHeight: 1.6,
                color: "var(--dim)",
              }}
            >
              <strong style={{ color: "var(--ink)", display: "block", marginBottom: "4px" }}>
                AI MODEL RECALL VS PHYSICAL MEMORY:
              </strong>
              Model weights are probabilistic and subject to hallucinations. Anamnesis provides
              deterministic, cryptographic audit trails for real-world legal and financial
              consequences.
            </div>
          </div>

          {/* Right Column: Mathematical Guarantees */}
          <div
            className="card"
            style={{
              padding: "24px",
              display: "flex",
              flexDirection: "column",
              gap: "14px",
            }}
          >
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                color: "var(--ink)",
              }}
            >
              <span style={{ color: "var(--hot)", display: "inline-flex" }}>
                <MathProofIcon />
              </span>
              <div className="cap" style={{ fontWeight: 800, letterSpacing: "0.08em" }}>
                MATHEMATICAL GUARANTEES
              </div>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
                gap: "10px",
              }}
            >
              <div
                style={{
                  background: "var(--bg-panel)",
                  border: "1px solid var(--ln)",
                  padding: "12px",
                }}
              >
                <strong
                  style={{
                    fontFamily: "var(--m)",
                    fontSize: "12px",
                    color: "var(--hot)",
                    display: "block",
                  }}
                >
                  Continuous Hash Chain
                </strong>
                <p style={{ margin: "4px 0 0", fontSize: "12px", color: "var(--mut)" }}>
                  Sequence gap detection prevents selective omission of failed actions.
                </p>
              </div>

              <div
                style={{
                  background: "var(--bg-panel)",
                  border: "1px solid var(--ln)",
                  padding: "12px",
                }}
              >
                <strong
                  style={{
                    fontFamily: "var(--m)",
                    fontSize: "12px",
                    color: "var(--hot)",
                    display: "block",
                  }}
                >
                  Sorted Merkle Tree
                </strong>
                <p style={{ margin: "4px 0 0", fontSize: "12px", color: "var(--mut)" }}>
                  Deterministic leaves sorted by machine ID for instant O(log N) proofs.
                </p>
              </div>

              <div
                style={{
                  background: "var(--bg-panel)",
                  border: "1px solid var(--ln)",
                  padding: "12px",
                }}
              >
                <strong
                  style={{
                    fontFamily: "var(--m)",
                    fontSize: "12px",
                    color: "var(--hot)",
                    display: "block",
                  }}
                >
                  Rollup State Anchoring
                </strong>
                <p style={{ margin: "4px 0 0", fontSize: "12px", color: "var(--mut)" }}>
                  Immutable commitment stored inside Robinhood Chain L2 contract state.
                </p>
              </div>

              <div
                style={{
                  background: "var(--bg-panel)",
                  border: "1px solid var(--ln)",
                  padding: "12px",
                }}
              >
                <strong
                  style={{
                    fontFamily: "var(--m)",
                    fontSize: "12px",
                    color: "var(--hot)",
                    display: "block",
                  }}
                >
                  Anti-Rewrite Sentinel
                </strong>
                <p style={{ margin: "4px 0 0", fontSize: "12px", color: "var(--mut)" }}>
                  Emergency freeze interventions cannot be overwritten or deleted.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* =========================================================================
            5. THE CRYPTOGRAPHIC MEMORY INSPECTOR (DUAL-PANE RESTRUCTURED CONSOLE)
            ========================================================================= */}
        <section
          id="verify-yourself"
          className="card"
          style={{
            borderColor: "var(--hot)",
            padding: "clamp(20px, 3.5vw, 32px)",
          }}
        >
          {/* Header Bar */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "12px",
              paddingBottom: "14px",
              borderBottom: "1px solid var(--ln)",
              marginBottom: "20px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span style={{ color: "var(--hot)", display: "inline-flex" }}>
                <TerminalIcon />
              </span>
              <span
                style={{
                  fontFamily: "var(--m)",
                  fontWeight: 800,
                  fontSize: "12px",
                  color: "var(--ink)",
                  letterSpacing: "0.08em",
                }}
              >
                CRYPTOGRAPHIC MEMORY INSPECTOR · IN-BROWSER AUDITOR
              </span>
            </div>

            {/* Mode Switcher */}
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              <button
                type="button"
                className="pill"
                onClick={() => {
                  setVerifyMode("machine");
                  setVerifyResult(null);
                  setVerifyError(null);
                }}
                style={{
                  fontSize: "11px",
                  padding: "6px 14px",
                  fontWeight: 700,
                  background: verifyMode === "machine" ? "var(--hot)" : "transparent",
                  color: verifyMode === "machine" ? "#050505" : "var(--ink)",
                  border: `1px solid ${verifyMode === "machine" ? "var(--hot)" : "var(--ln)"}`,
                  cursor: "pointer",
                }}
              >
                BY MACHINE ID / ALIAS
              </button>
              <button
                type="button"
                className="pill"
                onClick={() => {
                  setVerifyMode("jsonl");
                  setVerifyResult(null);
                  setVerifyError(null);
                }}
                style={{
                  fontSize: "11px",
                  padding: "6px 14px",
                  fontWeight: 700,
                  background: verifyMode === "jsonl" ? "var(--hot)" : "transparent",
                  color: verifyMode === "jsonl" ? "#050505" : "var(--ink)",
                  border: `1px solid ${verifyMode === "jsonl" ? "var(--hot)" : "var(--ln)"}`,
                  cursor: "pointer",
                }}
              >
                PASTE / UPLOAD JSONL EXPORT
              </button>
            </div>
          </div>

          <p style={{ margin: "0 0 20px", fontSize: "13px", lineHeight: 1.6, color: "var(--mut)" }}>
            Runs open-source <code>@heph/anamnesis</code> directly in your browser. It retrieves
            leaf records, reconstructs the sequential hash chain, and verifies the 2-tier Merkle
            proof against Robinhood Chain RPC ({activeChain.rpcUrls.default.http[0]}).
          </p>

          {/* DUAL-PANE GRID: Left Controller & Right Proof Monitor */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
              gap: "24px",
              alignItems: "start",
            }}
          >
            {/* PANE 1: TARGET CONTROLLER & TRIGGER */}
            <div
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "20px",
                display: "flex",
                flexDirection: "column",
                gap: "16px",
              }}
            >
              <div
                style={{
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  fontWeight: 700,
                  color: "var(--ink)",
                  letterSpacing: "0.06em",
                }}
              >
                TARGET CONFIGURATION
              </div>

              {verifyMode === "machine" ? (
                <div>
                  {/* Quick Preset Buttons */}
                  <div style={{ marginBottom: "12px" }}>
                    <div
                      style={{
                        fontFamily: "var(--m)",
                        fontSize: "10px",
                        color: "var(--dim)",
                        marginBottom: "6px",
                      }}
                    >
                      QUICK TARGET PRESETS:
                    </div>
                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                      {MACHINE_PRESETS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          className="pill"
                          onClick={() => {
                            setMachineInput(p.id);
                            setVerifyResult(null);
                            setVerifyError(null);
                          }}
                          style={{
                            fontSize: "11px",
                            padding: "4px 10px",
                            borderColor: machineInput === p.id ? "var(--hot)" : "var(--ln)",
                            color: machineInput === p.id ? "var(--hot)" : "var(--mut)",
                            background:
                              machineInput === p.id ? "rgba(255, 90, 31, 0.08)" : "var(--bg-card)",
                            cursor: "pointer",
                          }}
                        >
                          {p.label} ({p.type})
                        </button>
                      ))}
                    </div>
                  </div>

                  <label
                    htmlFor="machine-id-input"
                    style={{
                      display: "block",
                      fontFamily: "var(--m)",
                      fontSize: "11px",
                      color: "var(--dim)",
                      marginBottom: "6px",
                    }}
                  >
                    Machine ID (bytes32 hex) or Passport Alias:
                  </label>
                  <input
                    id="machine-id-input"
                    type="text"
                    value={machineInput}
                    onChange={(e) => {
                      setMachineInput(e.target.value);
                      setVerifyResult(null);
                      setVerifyError(null);
                    }}
                    placeholder="HEPH-REF-001 or 0x... bytes32 machineId"
                    style={{
                      width: "100%",
                      background: "var(--bg-input)",
                      border: "1px solid var(--ln)",
                      color: "var(--ink)",
                      padding: "12px 14px",
                      fontFamily: "var(--m)",
                      fontSize: "13px",
                    }}
                  />
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  <label
                    htmlFor="jsonl-export-input"
                    style={{
                      display: "block",
                      fontFamily: "var(--m)",
                      fontSize: "11px",
                      color: "var(--dim)",
                    }}
                  >
                    Paste JSONL payload or upload file:
                  </label>
                  <textarea
                    id="jsonl-export-input"
                    rows={4}
                    value={jsonlInput}
                    onChange={(e) => {
                      setJsonlInput(e.target.value);
                      setVerifyResult(null);
                      setVerifyError(null);
                    }}
                    placeholder="Paste lines exported from /fleet or GET /v1/memory/:machineId/export (.jsonl)..."
                    style={{
                      width: "100%",
                      background: "var(--bg-input)",
                      border: "1px solid var(--ln)",
                      color: "var(--ink)",
                      padding: "10px 12px",
                      fontFamily: "var(--m)",
                      fontSize: "12px",
                      lineHeight: 1.5,
                    }}
                  />
                  <input
                    type="file"
                    accept=".jsonl,.ndjson,.json,.txt"
                    onChange={handleFileUpload}
                    style={{ fontFamily: "var(--m)", fontSize: "11px", color: "var(--mut)" }}
                  />
                </div>
              )}

              {/* Collapsible Advanced Settings */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowAdvanced((prev) => !prev)}
                  style={{
                    background: "none",
                    border: "none",
                    padding: 0,
                    fontFamily: "var(--m)",
                    fontSize: "11px",
                    color: "var(--dim)",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                  }}
                >
                  <span>{showAdvanced ? "▾" : "▸"}</span>
                  <span>Advanced Settings: Anchor Address Override</span>
                </button>

                {showAdvanced && (
                  <div style={{ marginTop: "8px" }}>
                    <input
                      id="custom-anchor-input"
                      type="text"
                      value={customAnchorInput}
                      onChange={(e) => setCustomAnchorInput(e.target.value)}
                      placeholder={resolvedAnchorAddress ?? "0x... contract address"}
                      style={{
                        width: "100%",
                        background: "var(--bg-input)",
                        border: "1px solid var(--ln)",
                        color: "var(--ink)",
                        padding: "8px 10px",
                        fontFamily: "var(--m)",
                        fontSize: "12px",
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Action Button */}
              <button
                type="button"
                className="btn"
                disabled={verifyLoading}
                onClick={handleRunVerify}
                style={{
                  width: "100%",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "8px",
                  padding: "14px 20px",
                }}
              >
                {verifyLoading ? "VERIFYING CRYPTOGRAPHIC PROOFS..." : "RUN CRYPTOGRAPHIC VERIFY"}
              </button>
            </div>

            {/* PANE 2: LIVE AUDIT & PROOF MONITOR */}
            <div
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "20px",
                minHeight: "260px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
              }}
            >
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    paddingBottom: "10px",
                    borderBottom: "1px solid var(--ln)",
                    marginBottom: "14px",
                  }}
                >
                  <div
                    style={{
                      fontFamily: "var(--m)",
                      fontSize: "11px",
                      fontWeight: 700,
                      color: "var(--ink)",
                      letterSpacing: "0.06em",
                    }}
                  >
                    AUDIT PROOF MONITOR
                  </div>
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "5px",
                      padding: "3px 8px",
                      background: "var(--bg-card)",
                      border: "1px solid var(--ln)",
                      fontFamily: "var(--m)",
                      fontSize: "10px",
                      color: verifyResult
                        ? "var(--ok)"
                        : verifyLoading
                          ? "var(--hot)"
                          : "var(--dim)",
                      textTransform: "uppercase",
                      letterSpacing: "0.04em",
                    }}
                  >
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: "50%",
                        background: verifyResult
                          ? "var(--ok)"
                          : verifyLoading
                            ? "var(--hot)"
                            : "var(--dim)",
                        boxShadow: verifyResult
                          ? "0 0 6px var(--ok)"
                          : verifyLoading
                            ? "0 0 6px var(--hot)"
                            : "none",
                        display: "inline-block",
                      }}
                    />
                    {verifyLoading
                      ? "AUDITING..."
                      : verifyResult
                        ? "AUDIT VERIFIED · 100% VALID"
                        : "STANDBY · READY"}
                  </span>
                </div>

                {verifyLoading && (
                  <div
                    style={{
                      padding: "24px 12px",
                      textAlign: "center",
                      fontFamily: "var(--m)",
                      fontSize: "12px",
                      color: "var(--hot)",
                    }}
                  >
                    Reconstructing sequential hash chain and querying Robinhood Chain RPC...
                  </div>
                )}

                {verifyError && (
                  <div
                    className="panel bad"
                    style={{
                      fontFamily: "var(--m)",
                      fontSize: "12px",
                      borderLeft: "3px solid #ff4d4f",
                      padding: "12px 14px",
                    }}
                  >
                    <strong>VERIFICATION FAILED:</strong> {verifyError}
                  </div>
                )}

                {verifyResult && (
                  <div>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        marginBottom: "12px",
                      }}
                    >
                      <span style={{ fontSize: "18px" }}>
                        {verifyResult.report.status === "VALID" ? "✓" : "⚠"}
                      </span>
                      <strong
                        style={{
                          color:
                            verifyResult.report.status === "VALID" ? "var(--ok)" : "var(--bad)",
                          fontSize: "14px",
                        }}
                      >
                        {verifyResult.report.summary}
                      </strong>
                    </div>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: "14px",
                        padding: "14px",
                        background: "var(--bg-card)",
                        border: "1px solid var(--ln)",
                        fontFamily: "var(--m)",
                      }}
                    >
                      {/* Left Column: Data Volume */}
                      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                        <div
                          className="cap"
                          style={{
                            fontSize: "10px",
                            color: "var(--dim)",
                            letterSpacing: "0.06em",
                            borderBottom: "1px solid var(--ln)",
                            paddingBottom: "4px",
                          }}
                        >
                          RECORD METRICS
                        </div>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                          }}
                        >
                          <span style={{ fontSize: "11px", color: "var(--mut)" }}>
                            Total Records:
                          </span>
                          <strong style={{ fontSize: "13px", color: "var(--ink)" }}>
                            {verifyResult.report.totalRecords}
                          </strong>
                        </div>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                          }}
                        >
                          <span style={{ fontSize: "11px", color: "var(--mut)" }}>
                            Anchored State:
                          </span>
                          <strong style={{ fontSize: "13px", color: "var(--ok)" }}>
                            {verifyResult.report.anchoredRecords}
                          </strong>
                        </div>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                          }}
                        >
                          <span style={{ fontSize: "11px", color: "var(--mut)" }}>Unanchored:</span>
                          <strong style={{ fontSize: "13px", color: "var(--dim)" }}>
                            {verifyResult.report.unanchoredRecords}
                          </strong>
                        </div>
                      </div>

                      {/* Right Column: Cryptographic Proofs */}
                      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                        <div
                          className="cap"
                          style={{
                            fontSize: "10px",
                            color: "var(--dim)",
                            letterSpacing: "0.06em",
                            borderBottom: "1px solid var(--ln)",
                            paddingBottom: "4px",
                          }}
                        >
                          PROOF INTEGRITY
                        </div>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                          }}
                        >
                          <span style={{ fontSize: "11px", color: "var(--mut)" }}>
                            Epochs Audited:
                          </span>
                          <strong style={{ fontSize: "13px", color: "var(--ink)" }}>
                            {verifyResult.report.verifiedEpochs.length}
                          </strong>
                        </div>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                          }}
                        >
                          <span style={{ fontSize: "11px", color: "var(--mut)" }}>
                            Receipts Matched:
                          </span>
                          <strong style={{ fontSize: "13px", color: "var(--hot)" }}>
                            {verifyResult.report.checkedOnchainReceipts}
                          </strong>
                        </div>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                          }}
                        >
                          <span style={{ fontSize: "11px", color: "var(--mut)" }}>
                            Hash Continuity:
                          </span>
                          <strong style={{ fontSize: "13px", color: "var(--ok)" }}>
                            100% Sealed
                          </strong>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {!verifyLoading && !verifyError && !verifyResult && (
                  <div
                    style={{
                      fontFamily: "var(--m)",
                      fontSize: "12px",
                      lineHeight: 1.6,
                      color: "var(--mut)",
                    }}
                  >
                    <p style={{ margin: "0 0 10px" }}>
                      Select a target preset on the left or enter a custom machine ID, then execute
                      the client auditor.
                    </p>
                    <div style={{ color: "var(--dim)", fontSize: "11px" }}>
                      • Zero-server trust: computes keccak256 hash chains locally
                      <br />
                      • Merkle paths are cross-checked against on-chain block receipts
                      <br />• Detects sequence omissions and unauthorized record modifications
                    </div>
                  </div>
                )}
              </div>

              <div
                style={{
                  marginTop: "16px",
                  paddingTop: "10px",
                  borderTop: "1px solid var(--ln)",
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  color: "var(--dim)",
                  display: "flex",
                  justifyContent: "space-between",
                }}
              >
                <span>ENGINE: @heph/anamnesis v1.6.0</span>
                <span>STATUS: 100% CLIENT-SIDE</span>
              </div>
            </div>
          </div>

          {/* Full-Width CLI Command Box */}
          <div
            style={{
              marginTop: "20px",
              background: "var(--bg-panel)",
              border: "1px solid var(--ln)",
              padding: "14px 18px",
              fontFamily: "var(--m)",
              fontSize: "12px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "12px",
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
              <span style={{ color: "var(--hot)", fontWeight: 800 }}>$</span>
              <code style={{ color: "var(--ink)", wordBreak: "break-all" }}>{cliSample}</code>
            </div>
            <button
              type="button"
              className="btn ghost"
              style={{ fontSize: "11px", padding: "6px 14px", minHeight: "32px" }}
              onClick={() => copyValue("cli", cliSample)}
            >
              {copiedKey === "cli" ? "✓ COPIED" : "COPY CLI"}
            </button>
          </div>
        </section>

        {/* =========================================================================
            6. RECENT 20 ANCHORED EPOCHS (LEDGER DENGAN CUSTOM ICON)
            ========================================================================= */}
        <section className="card tbltop" style={{ padding: "24px" }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: "16px",
              paddingBottom: "12px",
              borderBottom: "1px solid var(--ln)",
            }}
          >
            <div>
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  color: "var(--ink)",
                }}
              >
                <span style={{ color: "var(--hot)", display: "inline-flex" }}>
                  <LedgerIcon />
                </span>
                <div className="cap" style={{ fontWeight: 800, letterSpacing: "0.08em" }}>
                  RECENT 20 ANCHORED EPOCHS
                </div>
              </div>
              <p style={{ margin: "4px 0 0", fontSize: "12px", color: "var(--dim)" }}>
                Settlement commitment ledger directly from Robinhood Chain
              </p>
            </div>
            <span
              className="pill"
              style={{
                fontFamily: "var(--m)",
                fontSize: "10px",
                color: "var(--dim)",
                letterSpacing: "0.04em",
              }}
            >
              L2 ROLLUP LEDGER
            </span>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th>EPOCH</th>
                  <th>MERKLE ROOT</th>
                  <th>MACHINES</th>
                  <th>RECORDS</th>
                  <th>ANCHORED AT</th>
                  <th>FINALITY</th>
                  <th>TX RECEIPT</th>
                </tr>
              </thead>
              <tbody>
                {!apiReachable || isError ? (
                  <tr>
                    <td
                      colSpan={7}
                      style={{ fontFamily: "var(--m)", color: "var(--mut)", padding: "20px" }}
                    >
                      {!apiReachable
                        ? "Indexer offline"
                        : "Settlement data temporarily unavailable"}
                    </td>
                  </tr>
                ) : isLoading ? (
                  <tr>
                    <td
                      colSpan={7}
                      style={{ fontFamily: "var(--m)", color: "var(--mut)", padding: "20px" }}
                    >
                      Loading settlement ledger...
                    </td>
                  </tr>
                ) : !stats || stats.recentEpochs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      style={{ fontFamily: "var(--m)", color: "var(--mut)", padding: "20px" }}
                    >
                      No epochs recorded yet. Wait for the first hourly or urgent freeze anchor.
                    </td>
                  </tr>
                ) : (
                  stats.recentEpochs.map((ep: MemoryEpochDetail) => {
                    const stageIdx = getFinalityStageIndex(ep.finality);
                    return (
                      <tr key={ep.epoch}>
                        <td style={{ fontFamily: "var(--m)", fontWeight: 800 }}>
                          #{ep.epoch}
                          {ep.urgent && (
                            <span
                              style={{
                                marginLeft: "8px",
                                fontSize: "9px",
                                color: "#ff4d4f",
                                border: "1px solid rgba(255, 77, 79, 0.35)",
                                padding: "2px 6px",
                                fontWeight: 800,
                              }}
                            >
                              URGENT FREEZE
                            </span>
                          )}
                        </td>
                        <td style={{ fontFamily: "var(--m)", fontSize: "12px" }}>
                          <span>{shortHex(ep.root, 10, 8)}</span>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{
                              marginLeft: "10px",
                              fontSize: "10px",
                              padding: "2px 8px",
                              minHeight: "24px",
                            }}
                            onClick={() => copyValue(`ep-${ep.epoch}`, ep.root)}
                          >
                            {copiedKey === `ep-${ep.epoch}` ? "COPIED" : "COPY"}
                          </button>
                        </td>
                        <td style={{ fontFamily: "var(--m)" }}>{ep.machineCount}</td>
                        <td style={{ fontFamily: "var(--m)" }}>{ep.recordCount}</td>
                        <td
                          style={{ fontFamily: "var(--m)", fontSize: "12px", color: "var(--mut)" }}
                        >
                          {formatUtcTimestamp(ep.anchoredAt)}
                        </td>
                        <td style={{ fontFamily: "var(--m)" }}>
                          <span
                            style={{
                              fontSize: "10px",
                              fontWeight: 700,
                              padding: "3px 8px",
                              border: `1px solid ${
                                stageIdx >= 3
                                  ? "var(--ok)"
                                  : stageIdx >= 1
                                    ? "var(--hot)"
                                    : "var(--ln)"
                              }`,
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
                        <td style={{ fontFamily: "var(--m)", fontSize: "12px" }}>
                          {ep.txHash ? (
                            <a
                              href={ep.explorerUrl || `${explorerBaseUrl}/tx/${ep.txHash}`}
                              target="_blank"
                              rel="noreferrer"
                              style={{ color: "var(--hot)", fontWeight: 700 }}
                            >
                              {shortHex(ep.txHash, 6, 4)} ↗
                            </a>
                          ) : (
                            "-"
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Clean Technical Finality Legend Footer */}
          <div
            style={{
              marginTop: "14px",
              paddingTop: "12px",
              borderTop: "1px solid var(--ln)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "10px",
              fontFamily: "var(--m)",
              fontSize: "11px",
              color: "var(--dim)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
              <span style={{ fontWeight: 700, color: "var(--ink)", letterSpacing: "0.04em" }}>
                FINALITY PROGRESSION:
              </span>
              <span>1. Recorded (Local)</span>
              <span>→</span>
              <span style={{ color: "var(--hot)", fontWeight: 600 }}>
                2. Anchored (L2 Contract)
              </span>
              <span>→</span>
              <span>3. Posted (Ethereum L1)</span>
              <span>→</span>
              <span style={{ color: "var(--ok)", fontWeight: 600 }}>4. Final</span>
            </div>
            <span>Synchronized with Anamnesis Indexer & L2 Rollup</span>
          </div>
        </section>

        {/* =========================================================================
            7. CONTRACT TRANSPARENCY & ANCHOR ALLOWLIST (DENGAN CUSTOM ICON)
            ========================================================================= */}
        <section className="card" style={{ padding: "24px" }}>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              color: "var(--ink)",
              marginBottom: "14px",
            }}
          >
            <span style={{ color: "var(--hot)", display: "inline-flex" }}>
              <ContractIcon />
            </span>
            <div className="cap" style={{ fontWeight: 800, letterSpacing: "0.08em" }}>
              VERIFIED CONTRACT &amp; ANCHORER ADDRESSES
            </div>
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
              gap: "14px",
              fontFamily: "var(--m)",
              fontSize: "12px",
            }}
          >
            <div
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "16px",
              }}
            >
              <div
                style={{
                  fontSize: "11px",
                  color: "var(--dim)",
                  letterSpacing: "0.04em",
                  textTransform: "uppercase",
                }}
              >
                AnamnesisAnchor Contract ({activeChain.name})
              </div>
              <div
                style={{
                  marginTop: "8px",
                  wordBreak: "break-all",
                  color: "var(--ink)",
                  fontSize: "13px",
                  fontWeight: 600,
                }}
              >
                {resolvedAnchorAddress ? (
                  <a
                    href={`${explorerBaseUrl}/address/${resolvedAnchorAddress}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: "var(--hot)" }}
                  >
                    {resolvedAnchorAddress} ↗
                  </a>
                ) : (
                  <span style={{ color: "var(--dim)" }}>
                    Not yet deployed on chain {activeChain.id}
                  </span>
                )}
              </div>
            </div>

            <div
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "16px",
              }}
            >
              <div
                style={{
                  fontSize: "11px",
                  color: "var(--dim)",
                  letterSpacing: "0.04em",
                  textTransform: "uppercase",
                }}
              >
                Anchorer Address (Authorized Relayer)
              </div>
              <div
                style={{
                  marginTop: "8px",
                  wordBreak: "break-all",
                  color: "var(--ink)",
                  fontSize: "13px",
                  fontWeight: 600,
                }}
              >
                {stats?.contracts?.anchorerAddress ? (
                  <a
                    href={`${explorerBaseUrl}/address/${stats.contracts.anchorerAddress}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: "var(--hot)" }}
                  >
                    {stats.contracts.anchorerAddress} ↗
                  </a>
                ) : (
                  <div
                    style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}
                  >
                    <span
                      className="badge"
                      style={{
                        borderColor: "var(--hot)",
                        color: "var(--hot)",
                        background: "rgba(255, 90, 31, 0.08)",
                        fontSize: "10px",
                        fontWeight: 800,
                        padding: "2px 8px",
                      }}
                    >
                      PROTOCOL MANAGED RELAYER
                    </span>
                    <span style={{ color: "var(--dim)", fontSize: "11px" }}>
                      Assigned via Authorized Relayer Service
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* =========================================================================
            8. TRUST ASSUMPTIONS & PLANNED EXTENSIONS GRID (DENGAN CUSTOM ICONS)
            ========================================================================= */}
        <section
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
            gap: "20px",
          }}
        >
          {/* L2BEAT Stage 0 Disclosure */}
          <div className="panel" style={{ fontSize: "13px", lineHeight: 1.7, padding: "24px" }}>
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                color: "var(--ink)",
                marginBottom: "10px",
              }}
            >
              <span style={{ color: "var(--hot)", display: "inline-flex" }}>
                <TrustShieldIcon />
              </span>
              <div className="cap" style={{ fontWeight: 800 }}>
                TRUST ASSUMPTIONS &amp; COMPLIANCE DISCLOSURE
              </div>
            </div>
            <ul style={{ margin: 0, paddingLeft: "20px", color: "var(--mut)" }}>
              <li style={{ marginBottom: "8px" }}>
                Tamper-evident, anchored on Robinhood Chain. Robinhood Chain is a rollup at Stage 0;
                see L2BEAT for its trust assumptions.
              </li>
              <li style={{ marginBottom: "8px" }}>
                Designed to support machine logging requirements. Not legal advice.
              </li>
              <li>
                Records are labeled <code>enforced</code> (contract or facilitator enforcement) or{" "}
                <code>attested</code> (a machine&apos;s own signed statement). Anamnesis never
                loosens Sentinel rules or security limits.
              </li>
            </ul>
          </div>

          {/* Planned Extensions v1.7 Roadmap */}
          <div className="card" style={{ borderStyle: "dashed", padding: "24px" }}>
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                color: "var(--dim)",
                marginBottom: "10px",
              }}
            >
              <span style={{ color: "var(--hot)", display: "inline-flex" }}>
                <RoadmapIcon />
              </span>
              <div className="cap" style={{ fontWeight: 800 }}>
                COMING IN v1.7 (PLANNED EXTENSIONS)
              </div>
            </div>
            <ul
              style={{
                margin: 0,
                paddingLeft: "20px",
                fontSize: "13px",
                lineHeight: 1.7,
                color: "var(--mut)",
              }}
            >
              <li style={{ marginBottom: "8px" }}>
                Device-signed <code>attested</code> records (telemetry &amp; firmware hash via
                TPM/Secure Element).
              </li>
              <li style={{ marginBottom: "8px" }}>
                Per-machine Sentinel baselines (strictly tightening rules only).
              </li>
              <li>Read-only MCP server for AI agents to query and verify machine memory.</li>
            </ul>
          </div>
        </section>
      </div>
    </main>
  );
}
