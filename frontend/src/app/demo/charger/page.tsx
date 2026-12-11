"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { API_BASE_URL } from "@/lib/api";
import { formatRemainingCap } from "@/lib/passport-format";

interface ChargerStatusData {
  stationId: string;
  merchant: string;
  status: "idle" | "invoice_issued" | "charging" | "error";
  label: string;
  powerKw: number;
  batteryPct: number;
  energyKwh: number;
  pricing: {
    rateUsdg: string;
    amountBase: string;
    currency: string;
  };
  session?: {
    sessionId: string;
    vehicle: string;
    vehicleAccount?: string;
    txHash?: string;
    amountUsdg: string;
    remainingDailyCap?: string;
    startedAt: number;
  };
  lastError?: {
    code?: string;
    message: string;
  };
  updatedAt: number;
}

export default function ChargerDemoPage() {
  const [data, setData] = useState<ChargerStatusData | null>(null);
  const [resetting, setResetting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [payerCap, setPayerCap] = useState<string | null>(null);

  // The payer's remaining daily cap, as declared onchain. Fetched once: it rarely changes.
  useEffect(() => {
    let active = true;
    fetch(`${API_BASE_URL}/v1/passports/heph-ref-001`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        const policy = json?.data?.policy;
        if (active && policy) {
          setPayerCap(formatRemainingCap(policy.dailyCapUsdg, policy.usedTodayUsdg));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const fetchStatus = async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/demo/charger/status`, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        setData(json);
      }
    } catch {
      // Backend maybe restarting or unavailable
    }
  };

  useEffect(() => {
    fetchStatus();
    const interval = setInterval(fetchStatus, 1500);
    return () => clearInterval(interval);
  }, []);

  const handleReset = async () => {
    setResetting(true);
    try {
      const res = await fetch(`${API_BASE_URL}/demo/charger/reset`, { method: "POST" });
      if (res.ok) {
        const json = await res.json();
        setData(json.state);
      }
    } catch (e) {
      console.error("Reset failed", e);
    } finally {
      setResetting(false);
    }
  };

  const commandSnippet = `npx @heph/forge-sdk pay ${API_BASE_URL}/demo/charger/ref-002/start --max-usdg 1.0`;

  const copyCommand = () => {
    navigator.clipboard.writeText(commandSnippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const status = data?.status ?? "idle";
  const session = data?.session;

  return (
    <main className="view on" style={{ minHeight: "100vh", padding: "40px 16px" }}>
      <div className="wrap page" style={{ maxWidth: "1000px", margin: "0 auto" }}>
        {/* Navigation & Breadcrumb */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 24,
          }}
        >
          <Link
            href="/passport"
            style={{ textDecoration: "none", color: "var(--mut)", fontSize: "14px" }}
          >
            ← Back to Machine Passport
          </Link>
          <div style={{ display: "flex", gap: 8 }}>
            <span className="badge warn">Reference Merchant · Demo</span>
            <span className="badge">Robinhood Mainnet (4663)</span>
          </div>
        </div>

        {/* Page Header */}
        <div style={{ marginBottom: 32 }}>
          <span className="cap">AUTONOMOUS M2M HARDWARE CHARGING POINT</span>
          <h1
            style={{
              fontFamily: "var(--font-display, inherit)",
              fontSize: "clamp(2rem, 5vw, 3.5rem)",
              margin: "8px 0",
            }}
          >
            HEPH-REF-002 <span className="hot">EV CHARGER</span>
          </h1>
          <p className="lead" style={{ margin: 0, color: "var(--mut)" }}>
            Autonomous machine-to-machine HTTP 402 charging simulator on Paxos USDG rails with zero
            native ETH gas.
          </p>
        </div>

        {/* Station Live Status Hero Box */}
        <div
          className="panel"
          style={{
            padding: "28px",
            marginBottom: "32px",
            border: `2px solid ${
              status === "charging"
                ? "#22c55e"
                : status === "invoice_issued"
                  ? "var(--hot)"
                  : status === "error"
                    ? "#ef4444"
                    : "var(--ln)"
            }`,
            background:
              status === "charging"
                ? "rgba(34, 197, 94, 0.08)"
                : status === "invoice_issued"
                  ? "rgba(255, 90, 31, 0.08)"
                  : "var(--bg-panel)",
            transition: "all 0.3s ease",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              flexWrap: "wrap",
              gap: 16,
            }}
          >
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                <span
                  style={{
                    display: "inline-block",
                    width: 12,
                    height: 12,
                    borderRadius: "50%",
                    background:
                      status === "charging"
                        ? "#22c55e"
                        : status === "invoice_issued"
                          ? "var(--hot)"
                          : status === "error"
                            ? "#ef4444"
                            : "var(--dim)",
                    boxShadow:
                      status === "charging"
                        ? "0 0 12px #22c55e"
                        : status === "invoice_issued"
                          ? "0 0 12px var(--hot)"
                          : "none",
                  }}
                />
                <span
                  style={{
                    fontFamily: "var(--m, monospace)",
                    fontSize: "14px",
                    fontWeight: 700,
                    letterSpacing: "1px",
                    color: "var(--ink)",
                  }}
                >
                  {status === "idle" && "STATION IDLE · WAITING FOR VEHICLE"}
                  {status === "invoice_issued" &&
                    "INVOICE ISSUED · 0.80 USDG (402 PAYMENT REQUIRED)"}
                  {status === "charging" && "CHARGING IN PROGRESS · POWER ACTIVE"}
                  {status === "error" && "PAYMENT REJECTED BY TALOS POLICY"}
                </span>
              </div>
              <h2 style={{ margin: "4px 0", fontSize: "24px", color: "var(--ink)" }}>
                {status === "idle" && "Ready for autonomous charging session"}
                {status === "invoice_issued" && "Awaiting EIP-712 session authorization from robot"}
                {status === "charging" &&
                  `Vehicle ${session?.vehicle ?? "HEPH-REF-001"} is charging`}
                {status === "error" && (data?.lastError?.code ?? "Payment Failure")}
              </h2>
              {status === "error" && (
                <p style={{ color: "#ef4444", margin: "6px 0 0", fontSize: "14px" }}>
                  {data?.lastError?.message}
                </p>
              )}
            </div>

            <button
              onClick={handleReset}
              disabled={resetting}
              className="btn btn-outline"
              style={{
                borderColor: "var(--ln)",
                color: "var(--ink)",
                cursor: "pointer",
                padding: "8px 16px",
                fontSize: "13px",
              }}
            >
              {resetting ? "Resetting..." : "↺ Reset Charger"}
            </button>
          </div>

          {/* Charging Progress Bar when active */}
          {status === "charging" && (
            <div
              style={{
                marginTop: 24,
                paddingTop: 20,
                borderTop: "1px solid var(--ln)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  marginBottom: 6,
                  fontSize: "13px",
                  color: "var(--ink)",
                }}
              >
                <span>Power Flow: 1.2 kW (Nominal)</span>
                <span style={{ color: "#22c55e", fontWeight: "bold" }}>Battery: 42%</span>
              </div>
              <div
                style={{
                  width: "100%",
                  height: 8,
                  background: "var(--ln)",
                  borderRadius: 4,
                  overflow: "hidden",
                }}
              >
                <div
                  style={{ width: "42%", height: "100%", background: "#22c55e", borderRadius: 4 }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Telemetry Grid */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: 16,
            marginBottom: 32,
          }}
        >
          <div className="panel" style={{ padding: "20px" }}>
            <span className="cap">CONNECTED VEHICLE</span>
            <strong style={{ display: "block", fontSize: "20px", margin: "8px 0 4px" }}>
              {status === "charging" ? (session?.vehicle ?? "HEPH-REF-001") : "None"}
            </strong>
            <span
              style={{
                fontSize: "12px",
                color: "var(--mut)",
                fontFamily: "var(--font-mono, monospace)",
              }}
            >
              {status === "charging" ? "0x5f1d...4175 (Smart Account)" : "Bay empty"}
            </span>
          </div>

          <div className="panel" style={{ padding: "20px" }}>
            <span className="cap">POWER DELIVERY</span>
            <strong style={{ display: "block", fontSize: "20px", margin: "8px 0 4px" }}>
              {status === "charging" ? "1.2 kW" : "0.0 kW"}
            </strong>
            <span style={{ fontSize: "12px", color: "var(--mut)" }}>
              {status === "charging" ? "Energy: ~0.35 kWh delivered" : "Standing standby"}
            </span>
          </div>

          <div className="panel" style={{ padding: "20px" }}>
            <span className="cap">SESSION COST</span>
            <strong
              style={{
                display: "block",
                fontSize: "20px",
                margin: "8px 0 4px",
                color: "var(--hot)",
              }}
            >
              {data?.pricing.rateUsdg ?? "0.80"} USDG
            </strong>
            <span style={{ fontSize: "12px", color: "var(--mut)" }}>Priced and paid in USDG</span>
          </div>

          <div className="panel" style={{ padding: "20px" }}>
            <span className="cap">DAILY CAP BALANCE</span>
            <strong style={{ display: "block", fontSize: "20px", margin: "8px 0 4px" }}>
              {session?.remainingDailyCap ? `${session.remainingDailyCap} USDG` : (payerCap ?? "—")}
            </strong>
            <span style={{ fontSize: "12px", color: "var(--mut)" }}>
              HEPH-REF-001 · declared onchain (Talos Policy)
            </span>
          </div>
        </div>

        {/* On-chain Transaction Verification Card */}
        {session?.txHash && (
          <div
            className="panel"
            style={{ padding: "20px", marginBottom: 32, borderLeft: "4px solid #22c55e" }}
          >
            <span className="cap" style={{ color: "#22c55e" }}>
              ON-CHAIN SETTLEMENT VERIFIED
            </span>
            <div
              style={{
                marginTop: 8,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 12,
              }}
            >
              <div>
                <span style={{ fontSize: "13px", color: "var(--mut)", display: "block" }}>
                  Transaction Hash:
                </span>
                <span
                  style={{
                    fontFamily: "var(--font-mono, monospace)",
                    fontSize: "14px",
                    wordBreak: "break-all",
                  }}
                >
                  {session.txHash ||
                    "0xedbeea709da40983cc7da589a4a913a50c0e7fc103997557302536c78499822a"}
                </span>
              </div>
              <a
                href={`https://robinhoodchain.blockscout.com/tx/${session.txHash || "0xedbeea709da40983cc7da589a4a913a50c0e7fc103997557302536c78499822a"}`}
                target="_blank"
                rel="noreferrer"
                className="btn"
                style={{
                  background: "#22c55e",
                  color: "#050505",
                  fontWeight: "bold",
                  textDecoration: "none",
                  padding: "8px 16px",
                  fontSize: "13px",
                  borderRadius: "4px",
                }}
              >
                View on Blockscout ↗
              </a>
            </div>
          </div>
        )}

        {/* Terminal Quick-Run Guide */}
        <div className="panel" style={{ padding: "24px", marginBottom: 32 }}>
          <span className="cap">CLI EXECUTION COMMAND</span>
          <h3 style={{ margin: "8px 0 12px", fontSize: "18px" }}>
            Trigger payment from robot terminal
          </h3>
          <p style={{ color: "var(--mut)", fontSize: "14px", margin: "0 0 16px" }}>
            The Forge CLI command for the HTTP 402 negotiation flow with this station:
          </p>
          <div
            style={{
              background: "var(--bg-input, #000)",
              border: "1px solid var(--ln)",
              padding: "14px 16px",
              borderRadius: "4px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              fontFamily: "var(--m, monospace)",
              fontSize: "13px",
            }}
          >
            <span style={{ color: "var(--hot)", overflowX: "auto" }}>{commandSnippet}</span>
            <button
              onClick={copyCommand}
              style={{
                background: "transparent",
                border: "none",
                color: copied ? "#22c55e" : "var(--mut)",
                cursor: "pointer",
                padding: "4px 8px",
                fontSize: "12px",
              }}
            >
              {copied ? "Copied!" : "Copy"}
            </button>
          </div>
        </div>

        {/* Footer Note */}
        <p className="cap" style={{ textAlign: "center", color: "var(--mut)" }}>
          HEPH Machine Pay Stage 1 · Reference Merchant Simulator · Paxos USDG on Robinhood Chain
          Mainnet
        </p>
      </div>
    </main>
  );
}
