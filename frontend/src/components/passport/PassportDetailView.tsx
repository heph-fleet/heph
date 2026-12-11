"use client";

import { useState, useMemo, useEffect, useCallback } from "react";
import Link from "next/link";
import { API_BASE_URL } from "@/lib/api";
import {
  formatUsdg,
  formatUtc,
  shortHex,
  type PassportData,
  type PassportActivityItem,
  sessionKeyAlignment,
} from "@/lib/passport-format";
import { getActiveChain, getExplorerBaseUrl } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";
import { OmnichainVerificationBadge } from "./OmnichainVerificationBadge";
import { MachineMemoryPanel } from "@/components/anamnesis/MachineMemoryPanel";
import { WitnessSection } from "@/components/histor/WitnessSection";
import { PassportBazaarPanel } from "@/components/bazaar/PassportBazaarPanel";
import { PassportJobsPanel } from "@/components/bazaar/PassportJobsPanel";
import { hireUiIsOn } from "@/lib/hire";
import { useVendorAccount } from "@/lib/vendor-account";

export interface PassportDetailViewProps {
  passport: PassportData;
  activity: PassportActivityItem[];
  /** Whether the Bazaar is switched on for this build. */
  bazaar?: boolean;
}

const KIND_LABEL: Record<string, string> = {
  swap: "Uniswap v4 Swap",
  usdg_transfer: "USDG Transfer (Autonomous)",
  call: "Account Call",
  sweep: "Surplus Sweeper",
  policy_updated: "Policy Updated",
  frozen: "Machine Frozen",
  unfrozen: "Machine Unfrozen",
  violation: "Policy Violation",
  payment_sent: "Machine Pay (Sent)",
  payment_received: "Machine Pay (Received)",
  payment_blocked: "Payment Blocked",
};

export function PassportDetailView({
  passport: initialPassport,
  activity,
  bazaar = false,
}: PassportDetailViewProps) {
  const [p, setP] = useState(initialPassport);
  const [copiedTarget, setCopiedTarget] = useState<string | null>(null);
  const [passportTab, setPassportTab] = useState<"overview" | "memory" | "bazaar" | "jobs">(
    "overview",
  );
  const { data: vendorAccount } = useVendorAccount(
    bazaar ? initialPassport.smartAccount.address : undefined,
  );

  useEffect(() => {
    if (typeof window !== "undefined") {
      const tab = new URLSearchParams(window.location.search).get("tab");
      if (tab === "memory" || tab === "bazaar" || (tab === "jobs" && bazaar && hireUiIsOn())) {
        setPassportTab(tab);
      }
    }
  }, [bazaar]);

  const handleStatusChange = useCallback(
    ({ isFrozen: omniFrozen }: { isFrozen: boolean; version?: number }) => {
      setP((prev) => {
        if (prev.status.machineFrozen === omniFrozen) return prev;
        return {
          ...prev,
          status: {
            ...prev.status,
            machineFrozen: omniFrozen,
          },
        };
      });
    },
    [],
  );

  useEffect(() => {
    let mounted = true;
    const pollPassport = async () => {
      try {
        const id = initialPassport.machineIdOnchain;
        const res = await fetch(
          `${API_BASE_URL}/v1/passports/${encodeURIComponent(id)}?_t=${Date.now()}`,
          { cache: "no-store" },
        );

        if (res.ok) {
          const json = await res.json();
          if (mounted && json?.data) {
            setP(json.data);
          }
        }
      } catch {
        // Fall back gracefully to existing state
      }
    };

    pollPassport();
    const interval = setInterval(pollPassport, 1_500);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [initialPassport]);

  const activeChain = useMemo(() => getActiveChain(p.chainId), [p.chainId]);
  const explorerBase = useMemo(() => getExplorerBaseUrl(p.chainId), [p.chainId]);
  const registryAddr = useMemo(
    () => findContractAddress(p.chainId, "MachineRegistry"),
    [p.chainId],
  );

  const txUrl = (hash: string) => `${explorerBase}/tx/${hash}`;
  const addrUrl = (addr: string) => `${explorerBase}/address/${addr}`;

  const handleCopy = (text: string, target: string) => {
    navigator.clipboard.writeText(text);
    setCopiedTarget(target);
    setTimeout(() => setCopiedTarget(null), 2000);
  };

  const isFrozen = Boolean(
    p.status.machineFrozen ||
    p.status.fleetFrozen ||
    p.status.frozenBySentinel ||
    p.status.sentinelHeld,
  );
  const isHardware = p.keyType === "hardware-attested";

  // Spend Policy calculations
  const keyAlignment = sessionKeyAlignment(p.sessionKey, Math.floor(Date.now() / 1000));
  const usedNum = p.policy.usedTodayUsdg ? Number(BigInt(p.policy.usedTodayUsdg)) / 1_000_000 : 0;
  const capNum = Number(BigInt(p.policy.dailyCapUsdg)) / 1_000_000;
  const perTxNum = Number(BigInt(p.policy.perTxCapUsdg)) / 1_000_000;
  const pct = capNum > 0 ? Math.min(100, (usedNum / capNum) * 100) : 0;
  const remainingNum = Math.max(0, capNum - usedNum);

  // Status text and LED color
  const statusColor = isFrozen ? "var(--bad)" : "var(--ok)";
  const statusText = isFrozen
    ? p.status.frozenBySentinel || p.status.sentinelHeld
      ? `FROZEN BY SENTINEL · ${p.status.sentinelReasonCode ?? "ANOMALY_DETECTED"}`
      : p.status.fleetFrozen
        ? "FLEET FROZEN"
        : "MACHINE FROZEN"
    : "ACTIVE SENTINEL";

  return (
    <main className="view on">
      <div className="wrap page">
        {/* Top Breadcrumb & Navigation Bar */}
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
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <Link
              href="/passport"
              className="btn btn-outline"
              style={{ fontSize: "11px", padding: "4px 10px" }}
            >
              ← ALL PASSPORTS
            </Link>
            <span className="cap" style={{ letterSpacing: "0.06em" }}>
              MACHINE PASSPORT · {p.alias ?? shortHex(p.machineIdOnchain)}
            </span>
          </div>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            {p.isReference && (
              <span className="badge warn" style={{ fontWeight: 800 }}>
                ★ REFERENCE DEVICE
              </span>
            )}
            {p.isSimulation && (
              <span className="badge warn" style={{ fontWeight: 800 }}>
                SIMULATION MACHINE
              </span>
            )}
            {p.isCommunity && (
              <span
                className="badge"
                style={{
                  fontWeight: 800,
                  background: "rgba(255, 90, 31, 0.12)",
                  borderColor: "var(--hot)",
                  color: "var(--hot)",
                }}
              >
                ★ COMMUNITY MACHINE
              </span>
            )}
            <span className={`badge ${isFrozen ? "bad" : "ok"}`}>
              {isFrozen ? (
                p.status.frozenBySentinel || p.status.sentinelHeld ? (
                  <span style={{ fontWeight: 800 }}>
                    ● FROZEN BY SENTINEL · {p.status.sentinelReasonCode ?? "SECURITY_HOLD"}
                  </span>
                ) : (
                  "● FROZEN"
                )
              ) : (
                "● ACTIVE"
              )}
            </span>
            <span
              className="badge"
              style={{
                color: p.tier === "Gold" ? "#FFC266" : p.tier === "Silver" ? "#CBD0D8" : "#D79763",
                borderColor: "var(--ln-strong)",
              }}
            >
              TIER {p.tier.toUpperCase()}
            </span>
            <span className="badge" style={{ borderColor: "var(--ln)", color: "var(--dim)" }}>
              {activeChain.name.toUpperCase()} · CHAIN {p.chainId}
            </span>
          </div>
        </div>

        {/* Omnichain Machine Passport (LayerZero V2) Verification Badge */}
        <OmnichainVerificationBadge
          machineId={p.machineIdOnchain}
          isFrozen={isFrozen}
          onStatusChange={handleStatusChange}
        />

        {/* Hero Machine Title & Quick Copy Tools */}
        <div
          className="panel"
          style={{
            background: "var(--bg-panel)",
            border: "1px solid var(--ln-strong)",
            padding: "20px",
            marginBottom: "16px",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              flexWrap: "wrap",
              gap: "16px",
            }}
          >
            <div>
              <span className="cap" style={{ color: "var(--hot)", fontWeight: 700 }}>
                AUTHENTICATED ONCHAIN UNIT
              </span>
              <h1
                style={{
                  font: "800 clamp(24px, 4vw, 36px) var(--display)",
                  color: "var(--ink)",
                  margin: "4px 0 6px",
                  letterSpacing: "-0.01em",
                }}
              >
                {p.label ?? shortHex(p.machineIdOnchain)}
              </h1>
              <p className="cap" style={{ color: "var(--mut)", margin: 0, fontSize: "12px" }}>
                Machine ID:{" "}
                <span
                  style={{ fontFamily: "monospace", color: "var(--ink)", wordBreak: "break-all" }}
                >
                  {p.machineIdOnchain}
                </span>
              </p>
            </div>

            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="button"
                className={`terminal-copy-btn ${copiedTarget === "top-id" ? "copied" : ""}`}
                onClick={() => handleCopy(p.machineIdOnchain, "top-id")}
                title="Copy Onchain Machine ID"
              >
                {copiedTarget === "top-id" ? "✓ ID COPIED" : "COPY MACHINE ID"}
              </button>
              <button
                type="button"
                className={`terminal-copy-btn ${copiedTarget === "top-addr" ? "copied" : ""}`}
                onClick={() => handleCopy(p.smartAccount.address, "top-addr")}
                title="Copy ERC-4337 Account Address"
              >
                {copiedTarget === "top-addr" ? "✓ ADDR COPIED" : "COPY ACCOUNT ADDR"}
              </button>
              <button
                type="button"
                className={`terminal-copy-btn ${copiedTarget === "top-signer" ? "copied" : ""}`}
                onClick={() => handleCopy(p.signer, "top-signer")}
                title="Copy Device Signer Public Key"
              >
                {copiedTarget === "top-signer" ? "✓ SIGNER COPIED" : "COPY SIGNER"}
              </button>
            </div>
          </div>
        </div>

        {/* Sentinel Kill Switch Status Banner */}
        {isFrozen ? (
          <div className="panel bad" role="status" style={{ marginBottom: "16px" }}>
            <strong style={{ fontSize: "14px", display: "flex", alignItems: "center", gap: "8px" }}>
              <span className="terminal-led danger" />
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                style={{
                  color: "var(--bad)",
                  flexShrink: 0,
                  filter: "drop-shadow(0 0 6px rgba(239, 68, 68, 0.45))",
                }}
                aria-hidden="true"
              >
                <path
                  d="M12 2L3 7V12C3 17.5 7 21.5 12 22C17 21.5 21 17.5 21 12V7L12 2Z"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="rgba(239, 68, 68, 0.15)"
                />
                <path d="M12.5 6L8.5 12.5H12L11.5 18L15.5 11.5H12L12.5 6Z" fill="currentColor" />
              </svg>
              {p.status.frozenBySentinel || p.status.sentinelHeld
                ? `FROZEN BY SENTINEL · ${p.status.sentinelReasonCode ?? "RULE_VIOLATION"}`
                : "SYSTEM KILL SWITCH ARMED: FROZEN"}
            </strong>
            <span style={{ marginTop: "4px", display: "block" }}>
              {p.status.frozenBySentinel || p.status.sentinelHeld ? (
                <>
                  Autonomous kill switch engaged by Sentinel watchdog (
                  <code>{p.status.sentinelReasonCode ?? "ANOMALY_DETECTED"}</code>). All automated
                  swaps and facilitator settlements are blocked on-chain. Operator review &amp;
                  unfreeze required.
                </>
              ) : p.status.fleetFrozen ? (
                "The whole operator fleet is frozen in MachineRegistry. Autonomous transfers and swaps are blocked onchain. Read live via RPC."
              ) : (
                "This individual machine is frozen in MachineRegistry. Autonomous transfers and swaps are blocked onchain. Read live via RPC."
              )}
            </span>
          </div>
        ) : (
          <div
            className="panel"
            role="status"
            style={{ marginBottom: "16px", borderColor: "rgba(59, 224, 143, 0.3)" }}
          >
            <strong
              className="ok"
              style={{ fontSize: "14px", display: "flex", alignItems: "center", gap: "8px" }}
            >
              <span className="terminal-led active" /> TALOS SENTINEL GATE: ACTIVE
            </strong>
            <span
              style={{ marginTop: "4px", display: "block", color: "var(--mut)", fontSize: "12px" }}
            >
              Machine account is active and unconstrained by freeze gates. Operational swaps and
              payments are permissible within Talos spend caps.
            </span>
          </div>
        )}

        {/* Passport Section Tabs */}
        <div
          style={{
            display: "flex",
            gap: "8px",
            marginBottom: "18px",
            borderBottom: "1px solid var(--ln)",
            paddingBottom: "12px",
            flexWrap: "wrap",
          }}
        >
          <button
            type="button"
            className="pill"
            onClick={() => setPassportTab("overview")}
            style={{
              fontSize: "11px",
              padding: "6px 14px",
              fontWeight: 800,
              letterSpacing: "0.06em",
              backgroundColor: passportTab === "overview" ? "var(--hot)" : "var(--bg-card)",
              color: passportTab === "overview" ? "#050505" : "var(--ink)",
              border: `1px solid ${passportTab === "overview" ? "var(--hot)" : "var(--ln)"}`,
            }}
          >
            HARDWARE &amp; ACTIVITY
          </button>
          <button
            type="button"
            className="pill"
            onClick={() => setPassportTab("memory")}
            style={{
              fontSize: "11px",
              padding: "6px 14px",
              fontWeight: 800,
              letterSpacing: "0.06em",
              backgroundColor: passportTab === "memory" ? "var(--hot)" : "var(--bg-card)",
              color: passportTab === "memory" ? "#050505" : "var(--ink)",
              border: `1px solid ${passportTab === "memory" ? "var(--hot)" : "var(--ln)"}`,
            }}
          >
            MEMORY · ANAMNESIS
          </button>
          {vendorAccount ? (
            <button
              type="button"
              className="pill"
              onClick={() => setPassportTab("bazaar")}
              style={{
                fontSize: "11px",
                padding: "6px 14px",
                fontWeight: 800,
                letterSpacing: "0.06em",
                backgroundColor: passportTab === "bazaar" ? "var(--hot)" : "var(--bg-card)",
                color: passportTab === "bazaar" ? "#050505" : "var(--ink)",
                border: `1px solid ${passportTab === "bazaar" ? "var(--hot)" : "var(--ln)"}`,
              }}
            >
              BAZAAR
            </button>
          ) : null}
          {bazaar && hireUiIsOn() ? (
            <button
              type="button"
              className="pill"
              onClick={() => setPassportTab("jobs")}
              style={{
                fontSize: "11px",
                padding: "6px 14px",
                fontWeight: 800,
                letterSpacing: "0.06em",
                backgroundColor: passportTab === "jobs" ? "var(--hot)" : "var(--bg-card)",
                color: passportTab === "jobs" ? "#050505" : "var(--ink)",
                border: `1px solid ${passportTab === "jobs" ? "var(--hot)" : "var(--ln)"}`,
              }}
            >
              JOBS
            </button>
          ) : null}
        </div>

        {passportTab === "jobs" && bazaar && hireUiIsOn() ? (
          <PassportJobsPanel machineId={p.machineIdOnchain} />
        ) : passportTab === "bazaar" && vendorAccount ? (
          <PassportBazaarPanel machineId={p.machineIdOnchain} account={vendorAccount} />
        ) : passportTab === "memory" ? (
          <MachineMemoryPanel
            machineId={p.machineIdOnchain}
            machineLabel={p.label ?? p.alias}
            title="PASSPORT MEMORY · VERIFIABLE ACTION HISTORY"
          />
        ) : (
          <>
            {/* 1. Hardware Chip Hologram Architecture Visualizer */}
            <div className="passport-chip-diagram laser-scanline-container hardware-boot stagger-2">
              {/* Animated Vertical Laser Scanline */}
              <div className="laser-scanline-beam" />

              {/* Hologram Header Bar */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "10px",
                  paddingBottom: "14px",
                  borderBottom: "1px solid var(--ln)",
                  marginBottom: "16px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span className={`terminal-led ${isFrozen ? "danger" : "active"}`} />
                  <span
                    style={{
                      fontFamily: "var(--m)",
                      fontSize: "11px",
                      fontWeight: 800,
                      letterSpacing: "0.08em",
                      color: "var(--ink)",
                      textTransform: "uppercase",
                    }}
                  >
                    CRYPTOGRAPHIC HARDWARE ARCHITECTURE · {p.alias ?? shortHex(p.machineIdOnchain)}
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                  <span
                    style={{
                      fontSize: "10px",
                      fontFamily: "var(--m)",
                      fontWeight: 700,
                      letterSpacing: "0.06em",
                      color: statusColor,
                    }}
                  >
                    {isFrozen
                      ? "● KILL SWITCH ARMED"
                      : isHardware
                        ? "● TPM 2.0 HARDWARE ACTIVE"
                        : "● SOFTWARE SESSION KEY · REGISTRY SIGNER"}
                  </span>
                  <span
                    className="badge"
                    style={{
                      fontSize: "9px",
                      borderColor: "var(--ln-strong)",
                      color: "var(--dim)",
                    }}
                  >
                    {activeChain.name.toUpperCase()} · CHAIN {p.chainId}
                  </span>
                </div>
              </div>

              {/* Chip Circuit Layout */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                  gap: "24px",
                  alignItems: "center",
                }}
              >
                {/* Left: SVG Micro-Controller Chip Blueprint */}
                <div
                  className="chip-hologram-box"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "20px 14px",
                    background: "var(--bg-panel)",
                    border: "1px solid var(--ln)",
                    position: "relative",
                    minHeight: "300px",
                  }}
                >
                  {/* Corner Technical Bracket Accents */}
                  <div
                    style={{
                      position: "absolute",
                      top: "4px",
                      left: "4px",
                      width: "8px",
                      height: "8px",
                      borderTop: "2px solid var(--hot)",
                      borderLeft: "2px solid var(--hot)",
                    }}
                  />
                  <div
                    style={{
                      position: "absolute",
                      top: "4px",
                      right: "4px",
                      width: "8px",
                      height: "8px",
                      borderTop: "2px solid var(--hot)",
                      borderRight: "2px solid var(--hot)",
                    }}
                  />
                  <div
                    style={{
                      position: "absolute",
                      bottom: "4px",
                      left: "4px",
                      width: "8px",
                      height: "8px",
                      borderBottom: "2px solid var(--hot)",
                      borderLeft: "2px solid var(--hot)",
                    }}
                  />
                  <div
                    style={{
                      position: "absolute",
                      bottom: "4px",
                      right: "4px",
                      width: "8px",
                      height: "8px",
                      borderBottom: "2px solid var(--hot)",
                      borderRight: "2px solid var(--hot)",
                    }}
                  />

                  <svg
                    width="100%"
                    height="auto"
                    viewBox="0 0 560 330"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    style={{ maxWidth: "560px", display: "block" }}
                  >
                    {/* SMD Capacitors */}
                    <rect
                      x="92"
                      y="62"
                      width="9"
                      height="16"
                      fill="var(--dim)"
                      stroke="var(--ln-strong)"
                      strokeWidth="1"
                    />
                    <rect
                      x="458"
                      y="62"
                      width="9"
                      height="16"
                      fill="var(--dim)"
                      stroke="var(--ln-strong)"
                      strokeWidth="1"
                    />

                    {/* Left 45-degree PCB Traces & Solder Pads */}
                    <circle
                      cx="14"
                      cy="68"
                      r="4.5"
                      fill="var(--bg-card)"
                      stroke="var(--ln-strong)"
                      strokeWidth="1.5"
                    />
                    <path d="M18 68 L75 68 L95 86 L145 86" stroke="var(--ln)" strokeWidth="1.6" />
                    <text
                      x="26"
                      y="63"
                      fill="var(--ink)"
                      fontSize="11"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      VDD 3.3V
                    </text>

                    <circle
                      cx="14"
                      cy="116"
                      r="4.5"
                      fill="var(--bg-card)"
                      stroke="var(--ln-strong)"
                      strokeWidth="1.5"
                    />
                    <path
                      d="M18 116 L85 116 L105 136 L145 136"
                      stroke="var(--ln)"
                      strokeWidth="1.6"
                    />
                    <text
                      x="26"
                      y="111"
                      fill="var(--ink)"
                      fontSize="11"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      SPI_CLK
                    </text>

                    <circle
                      cx="14"
                      cy="164"
                      r="4.5"
                      fill="var(--bg-card)"
                      stroke="var(--ln-strong)"
                      strokeWidth="1.5"
                    />
                    <path d="M18 164 L145 164" stroke="var(--ln)" strokeWidth="1.6" />
                    <text
                      x="26"
                      y="159"
                      fill="var(--ink)"
                      fontSize="11"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      SPI_MISO
                    </text>

                    <circle
                      cx="14"
                      cy="212"
                      r="4.5"
                      fill="var(--bg-card)"
                      stroke="var(--ln-strong)"
                      strokeWidth="1.5"
                    />
                    <path
                      d="M18 212 L85 212 L105 192 L145 192"
                      stroke="var(--ln)"
                      strokeWidth="1.6"
                    />
                    <text
                      x="26"
                      y="207"
                      fill="var(--ink)"
                      fontSize="11"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      SPI_MOSI
                    </text>

                    <circle
                      cx="14"
                      cy="260"
                      r="4.5"
                      fill="var(--bg-card)"
                      stroke="var(--ln-strong)"
                      strokeWidth="1.5"
                    />
                    <path
                      d="M18 260 L75 260 L95 242 L145 242"
                      stroke="var(--ln)"
                      strokeWidth="1.6"
                    />
                    <text
                      x="26"
                      y="255"
                      fill="var(--ink)"
                      fontSize="11"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      TPM_RST#
                    </text>

                    {/* Right 45-degree PCB Traces & Solder Pads */}
                    <circle
                      cx="546"
                      cy="68"
                      r="4.5"
                      fill="var(--bg-card)"
                      stroke="var(--ln-strong)"
                      strokeWidth="1.5"
                    />
                    <path
                      d="M542 68 L485 68 L465 86 L415 86"
                      stroke="var(--ln)"
                      strokeWidth="1.6"
                    />
                    <text
                      x="534"
                      y="63"
                      fill="var(--ink)"
                      fontSize="11"
                      fontWeight="700"
                      fontFamily="monospace"
                      textAnchor="end"
                    >
                      TAMPER#
                    </text>

                    <circle
                      cx="546"
                      cy="116"
                      r="4.5"
                      fill="var(--bg-card)"
                      stroke="var(--ln-strong)"
                      strokeWidth="1.5"
                    />
                    <path
                      d="M542 116 L475 116 L455 136 L415 136"
                      stroke="var(--ln)"
                      strokeWidth="1.6"
                    />
                    <text
                      x="534"
                      y="111"
                      fill="var(--ink)"
                      fontSize="11"
                      fontWeight="700"
                      fontFamily="monospace"
                      textAnchor="end"
                    >
                      I2C_SCL
                    </text>

                    <circle
                      cx="546"
                      cy="164"
                      r="4.5"
                      fill="var(--bg-card)"
                      stroke="var(--ln-strong)"
                      strokeWidth="1.5"
                    />
                    <path d="M542 164 L415 164" stroke="var(--ln)" strokeWidth="1.6" />
                    <text
                      x="534"
                      y="159"
                      fill="var(--ink)"
                      fontSize="11"
                      fontWeight="700"
                      fontFamily="monospace"
                      textAnchor="end"
                    >
                      I2C_SDA
                    </text>

                    <circle
                      cx="546"
                      cy="212"
                      r="4.5"
                      fill="var(--bg-card)"
                      stroke="var(--ln-strong)"
                      strokeWidth="1.5"
                    />
                    <path
                      d="M542 212 L475 212 L455 192 L415 192"
                      stroke="var(--ln)"
                      strokeWidth="1.6"
                    />
                    <text
                      x="534"
                      y="207"
                      fill="var(--ink)"
                      fontSize="11"
                      fontWeight="700"
                      fontFamily="monospace"
                      textAnchor="end"
                    >
                      INT_REQ
                    </text>

                    <circle
                      cx="546"
                      cy="260"
                      r="4.5"
                      fill="var(--bg-card)"
                      stroke="var(--ln-strong)"
                      strokeWidth="1.5"
                    />
                    <path
                      d="M542 260 L485 260 L465 242 L415 242"
                      stroke="var(--ln)"
                      strokeWidth="1.6"
                    />
                    <text
                      x="534"
                      y="255"
                      fill="var(--ink)"
                      fontSize="11"
                      fontWeight="700"
                      fontFamily="monospace"
                      textAnchor="end"
                    >
                      GND
                    </text>

                    {/* QFN Package Physical Pins (Left) */}
                    <rect x="137" y="81" width="8" height="10" fill="var(--ln-strong)" />
                    <rect x="137" y="131" width="8" height="10" fill="var(--ln-strong)" />
                    <rect x="137" y="159" width="8" height="10" fill="var(--ln-strong)" />
                    <rect x="137" y="187" width="8" height="10" fill="var(--ln-strong)" />
                    <rect x="137" y="237" width="8" height="10" fill="var(--ln-strong)" />

                    {/* QFN Package Physical Pins (Right) */}
                    <rect x="415" y="81" width="8" height="10" fill="var(--ln-strong)" />
                    <rect x="415" y="131" width="8" height="10" fill="var(--ln-strong)" />
                    <rect x="415" y="159" width="8" height="10" fill="var(--ln-strong)" />
                    <rect x="415" y="187" width="8" height="10" fill="var(--ln-strong)" />
                    <rect x="415" y="237" width="8" height="10" fill="var(--ln-strong)" />

                    {/* QFN-32 Silicon IC Package Body */}
                    <rect
                      x="145"
                      y="40"
                      width="270"
                      height="250"
                      rx="6"
                      fill="var(--bg-card)"
                      stroke="var(--ln-strong)"
                      strokeWidth="2"
                    />

                    {/* Pin 1 Orientation Index Mark */}
                    <circle cx="165" cy="60" r="5" fill="var(--hot)" />

                    {/* Laser Marking Headers */}
                    <text
                      x="280"
                      y="68"
                      fill="var(--ink)"
                      fontSize="14"
                      fontWeight="900"
                      fontFamily="monospace"
                      textAnchor="middle"
                      letterSpacing="0.08em"
                    >
                      HEPH-SE · EMBODIED
                    </text>
                    <text
                      x="280"
                      y="86"
                      fill="var(--hot)"
                      fontSize="11"
                      fontWeight="700"
                      fontFamily="monospace"
                      textAnchor="middle"
                      letterSpacing="0.06em"
                    >
                      NIST P-256 CRYPTO ROOT
                    </text>

                    {/* Internal Silicon Die Architecture Compartments */}
                    {/* Compartment 1: ECC P-256 Co-Processor */}
                    <rect
                      x="160"
                      y="104"
                      width="110"
                      height="60"
                      rx="3"
                      fill="var(--bg-panel)"
                      stroke="var(--ln)"
                      strokeWidth="1.2"
                    />
                    <text
                      x="215"
                      y="128"
                      fill="var(--ink)"
                      fontSize="11"
                      fontWeight="800"
                      fontFamily="monospace"
                      textAnchor="middle"
                    >
                      ECC P-256
                    </text>
                    <text
                      x="215"
                      y="146"
                      fill="var(--dim)"
                      fontSize="9.5"
                      fontFamily="monospace"
                      textAnchor="middle"
                    >
                      CO-PROCESSOR
                    </text>

                    {/* Compartment 2: Physical Hardware TRNG */}
                    <rect
                      x="290"
                      y="104"
                      width="110"
                      height="60"
                      rx="3"
                      fill="var(--bg-panel)"
                      stroke="var(--ln)"
                      strokeWidth="1.2"
                    />
                    <text
                      x="345"
                      y="128"
                      fill="var(--ink)"
                      fontSize="11"
                      fontWeight="800"
                      fontFamily="monospace"
                      textAnchor="middle"
                    >
                      PHYSICAL TRNG
                    </text>
                    <text
                      x="345"
                      y="146"
                      fill="var(--dim)"
                      fontSize="9.5"
                      fontFamily="monospace"
                      textAnchor="middle"
                    >
                      THERMAL ENTROPY
                    </text>

                    {/* Compartment 3: Non-Exportable Key Vault L3 */}
                    <rect
                      x="160"
                      y="176"
                      width="110"
                      height="60"
                      rx="3"
                      fill="var(--bg-panel)"
                      stroke="var(--ln)"
                      strokeWidth="1.2"
                    />
                    <text
                      x="215"
                      y="200"
                      fill="var(--ink)"
                      fontSize="11"
                      fontWeight="800"
                      fontFamily="monospace"
                      textAnchor="middle"
                    >
                      KEY VAULT L3
                    </text>
                    <text
                      x="215"
                      y="218"
                      fill="var(--dim)"
                      fontSize="9.5"
                      fontFamily="monospace"
                      textAnchor="middle"
                    >
                      NON-EXPORTABLE
                    </text>

                    {/* Compartment 4: Active Physical Shield Mesh */}
                    <rect
                      x="290"
                      y="176"
                      width="110"
                      height="60"
                      rx="3"
                      fill="var(--bg-panel)"
                      stroke="var(--ln)"
                      strokeWidth="1.2"
                    />
                    <text
                      x="345"
                      y="200"
                      fill="var(--ink)"
                      fontSize="11"
                      fontWeight="800"
                      fontFamily="monospace"
                      textAnchor="middle"
                    >
                      SHIELD MESH
                    </text>
                    <text
                      x="345"
                      y="218"
                      fill="var(--dim)"
                      fontSize="9.5"
                      fontFamily="monospace"
                      textAnchor="middle"
                    >
                      ANTI-TAMPER BUS
                    </text>

                    {/* Central Hardware State Beacon */}
                    <circle cx="280" cy="170" r="5" fill={statusColor} />
                    <circle
                      cx="280"
                      cy="170"
                      r="10"
                      stroke={statusColor}
                      strokeWidth="1.5"
                      strokeOpacity="0.5"
                    />

                    {/* Bottom Machine Device Hash ID */}
                    <text
                      x="280"
                      y="268"
                      fill="var(--dim)"
                      fontSize="10"
                      fontWeight="600"
                      fontFamily="monospace"
                      textAnchor="middle"
                      letterSpacing="0.05em"
                    >
                      HW-ID: {p.machineIdOnchain.slice(0, 18)}
                    </text>
                  </svg>
                </div>

                {/* Right: Technical Spec Columns */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                    gap: "12px",
                  }}
                >
                  {/* Card 1: Cryptographic Enclave */}
                  <div className="telemetry-hud-card">
                    <div className="telemetry-hud-header">
                      <span>ENCLAVE · ISOLATION L3</span>
                      <span className="telemetry-hud-badge">CC EAL6+</span>
                    </div>
                    <div className="telemetry-hud-val">
                      {isHardware ? "TPM 2.0 HARDWARE ROOT" : "SE BASIC ENCLAVE"}
                    </div>
                    <div className="telemetry-hud-sub">
                      <div>• Key Isolation: Non-exportable P-256</div>
                      <div>
                        • Attestation:{" "}
                        <span style={{ color: "var(--ink)", fontWeight: 600 }}>
                          {p.attestation?.hash
                            ? `${p.attestation.hash.slice(0, 14)}…`
                            : "Unattested (Basic)"}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Card 2: Execution Rail & Smart Account */}
                  <div className="telemetry-hud-card">
                    <div className="telemetry-hud-header">
                      <span>EXECUTION · SMART ACCOUNT</span>
                      <span className="telemetry-hud-badge">ERC-4337</span>
                    </div>
                    <div className="telemetry-hud-val">ENTRYPOINT v0.7 RAIL</div>
                    <div className="telemetry-hud-sub">
                      <div>• Gas: Sponsored by Paymaster (USDG quota)</div>
                      <div>
                        • Account:{" "}
                        {p.smartAccount.deployed === true
                          ? "Deployed Onchain"
                          : p.smartAccount.deployed === false
                            ? "Predicted CREATE2"
                            : "Ready on First Tx"}
                      </div>
                    </div>
                  </div>

                  {/* Card 3: Talos Daily Spend Interlock */}
                  <div className="telemetry-hud-card">
                    <div className="telemetry-hud-header">
                      <span>TALOS POLICY · RATE LIMIT</span>
                      <span
                        className="telemetry-hud-badge"
                        style={{ color: "var(--hot)", borderColor: "var(--hot)" }}
                      >
                        INTERLOCK ARMED
                      </span>
                    </div>
                    <div className="telemetry-hud-val" style={{ color: "var(--hot)" }}>
                      {formatUsdg(p.policy.dailyCapUsdg)} / DAY
                    </div>
                    <div className="telemetry-hud-sub">
                      <div>
                        • {p.policy.enforcement === "account" ? "Max Payment" : "Max Swap Ticket"}:{" "}
                        {formatUsdg(p.policy.perTxCapUsdg)} USDG
                      </div>
                      <div>
                        • Policy Engine:{" "}
                        {p.policy.enforcement === "enforced"
                          ? "Enforced by HephHook"
                          : p.policy.enforcement === "account"
                            ? "Enforced by the machine account"
                            : "Declared in Registry"}
                      </div>
                    </div>
                    {/* Mini Visual Allocation Meter */}
                    <div
                      style={{
                        height: "3px",
                        width: "100%",
                        background: "var(--bg-panel)",
                        marginTop: "8px",
                        position: "relative",
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          height: "100%",
                          width: `${Math.min(100, Math.max(12, pct))}%`,
                          background: "var(--hot)",
                        }}
                      />
                    </div>
                  </div>

                  {/* Card 4: Reputation & Forge Tier */}
                  <div className="telemetry-hud-card">
                    <div className="telemetry-hud-header">
                      <span>FEE ENGINE · REPUTATION</span>
                      <span
                        className="telemetry-hud-badge"
                        style={{
                          color:
                            p.tier === "Gold"
                              ? "#FFC266"
                              : p.tier === "Silver"
                                ? "#CBD0D8"
                                : "#D79763",
                          borderColor: "currentColor",
                          fontWeight: 700,
                        }}
                      >
                        TIER {p.tier.toUpperCase()}
                      </span>
                    </div>
                    <div className="telemetry-hud-val">
                      {p.tier === "Gold"
                        ? "0.05% SWAP FEE"
                        : p.tier === "Silver"
                          ? "0.15% SWAP FEE"
                          : "0.30% SWAP FEE"}
                    </div>
                    <div className="telemetry-hud-sub">
                      <div>• Protocol Fee: +0.05% ($HEPH Buyback)</div>
                      <div>
                        • Violations:{" "}
                        {p.violations === 0 ? "0 (Clean Record)" : `${p.violations} Recorded`}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Hardware Telemetry Bus Footer Bar */}
              <div className="passport-chip-footer-bar">
                <div
                  style={{ display: "flex", gap: "14px", alignItems: "center", flexWrap: "wrap" }}
                >
                  <div className="live-waveform">
                    <span className="live-waveform-bar" />
                    <span className="live-waveform-bar" />
                    <span className="live-waveform-bar" />
                    <span className="live-waveform-bar" />
                  </div>
                  <span>BUS: SPI 33.3 MHz ENCRYPTED</span>
                  <span>•</span>
                  <span>ENTROPY: TRNG HARDENED</span>
                  <span>•</span>
                  <span>ACTIVE MESH: LEVEL 3 ARMED</span>
                </div>
                <div style={{ color: "var(--dim)", fontFamily: "monospace" }}>
                  CHIP SERIAL: 0x{p.machineIdOnchain.slice(2, 10).toUpperCase()}-RH{p.chainId}-SE
                </div>
              </div>
            </div>

            {/* 2. 5 Credential Cards Hardware Deck */}
            <div className="passport-deck hardware-boot stagger-3">
              {/* Row 1: Core Credentials (3 Columns) */}
              <div className="passport-deck-row-top">
                {/* MOD-01: Core Identity */}
                <div className="passport-mod-card">
                  <div className="passport-mod-header">
                    <span className="passport-mod-tag">
                      <span>▪</span> MOD-01
                    </span>
                    <span className="passport-mod-title">CORE IDENTITY</span>
                    <span
                      className="badge"
                      style={{ fontSize: "10px", fontWeight: 700, padding: "2px 7px" }}
                    >
                      ERC-4337
                    </span>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    <div className="kv" style={{ borderTop: "none", paddingTop: 0 }}>
                      <span>Machine ID</span>
                      <span style={{ fontWeight: 800, color: "var(--ink)", fontSize: "12px" }}>
                        {shortHex(p.machineIdOnchain)}
                      </span>
                    </div>

                    <div className="kv">
                      <span>Label</span>
                      <span style={{ fontWeight: 700, color: "var(--ink)", fontSize: "12px" }}>
                        {p.label ?? "Unlabeled Device"}
                      </span>
                    </div>

                    <div style={{ paddingTop: "6px", borderTop: "1px solid var(--ln)" }}>
                      <div
                        className="cap"
                        style={{
                          fontSize: "11px",
                          fontWeight: 600,
                          color: "var(--mut)",
                          marginBottom: "4px",
                        }}
                      >
                        Machine Account (ERC-4337)
                      </div>
                      <div className="passport-code-box">
                        <span style={{ wordBreak: "break-all", fontSize: "11px" }}>
                          {p.smartAccount.address}
                        </span>
                        <button
                          type="button"
                          className={`passport-copy-mini-btn ${copiedTarget === "card-addr" ? "copied" : ""}`}
                          onClick={() => handleCopy(p.smartAccount.address, "card-addr")}
                          title="Copy Machine Account Address"
                        >
                          {copiedTarget === "card-addr" ? "✓ COPIED" : "COPY"}
                        </button>
                      </div>
                    </div>

                    <div className="kv">
                      <span>Operator</span>
                      <a
                        href={addrUrl(p.operator)}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ fontSize: "11.5px", color: "var(--hot)", textDecoration: "none" }}
                      >
                        {shortHex(p.operator)} ↗
                      </a>
                    </div>

                    <div className="kv">
                      <span>Device Signer</span>
                      <span style={{ fontSize: "11.5px", color: "var(--ink)" }}>
                        {shortHex(p.signer)}
                      </span>
                    </div>

                    <div className="kv">
                      <span>Registered</span>
                      <span>
                        {formatUtc(p.registeredAt.timestamp)} ·{" "}
                        <a
                          href={txUrl(p.registeredAt.txHash)}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ color: "var(--hot)" }}
                        >
                          tx ↗
                        </a>
                      </span>
                    </div>
                  </div>
                </div>

                {/* MOD-02: Hardware Proof */}
                <div className="passport-mod-card">
                  <div className="passport-mod-header">
                    <span className="passport-mod-tag">
                      <span>★</span> MOD-02
                    </span>
                    <span className="passport-mod-title">HARDWARE PROOF</span>
                    <span
                      className="badge"
                      style={{
                        fontSize: "10px",
                        fontWeight: 700,
                        padding: "2px 7px",
                        color: isHardware ? "var(--ok)" : "var(--mut)",
                        borderColor: isHardware ? "var(--ok)" : "var(--ln)",
                      }}
                    >
                      {isHardware ? "VERIFIED" : "DECLARED"}
                    </span>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        padding: "9px 12px",
                        background: isHardware ? "rgba(59, 224, 143, 0.08)" : "var(--bg-input)",
                        border: `1px solid ${isHardware ? "var(--ok)" : "var(--ln)"}`,
                      }}
                    >
                      <span className={`terminal-led ${isHardware ? "active" : "warning"}`} />
                      <span
                        style={{
                          font: "700 11px var(--m)",
                          color: isHardware ? "var(--ok)" : "var(--mut)",
                          letterSpacing: "0.04em",
                        }}
                      >
                        {isHardware ? "TPM 2.0 HARDWARE ATTESTED" : "SOFTWARE ENCLAVE SESSION KEY"}
                      </span>
                    </div>

                    <div style={{ paddingTop: "6px" }}>
                      <div
                        className="cap"
                        style={{
                          fontSize: "11px",
                          fontWeight: 600,
                          color: "var(--mut)",
                          marginBottom: "4px",
                        }}
                      >
                        Attestation Digest Hash
                      </div>
                      {p.attestation.hash ? (
                        <div className="passport-code-box">
                          <span style={{ wordBreak: "break-all", fontSize: "11px" }}>
                            {p.attestation.hash}
                          </span>
                          <button
                            type="button"
                            className={`passport-copy-mini-btn ${copiedTarget === "card-att" ? "copied" : ""}`}
                            onClick={() => handleCopy(p.attestation.hash!, "card-att")}
                            title="Copy Attestation Hash"
                          >
                            {copiedTarget === "card-att" ? "✓ COPIED" : "COPY"}
                          </button>
                        </div>
                      ) : (
                        <div
                          style={{ font: "12px var(--m)", color: "var(--mut)", padding: "4px 0" }}
                        >
                          None (standard developer session key)
                        </div>
                      )}
                    </div>

                    <div className="kv">
                      <span>Session Key Expiry</span>
                      <span style={{ fontSize: "12px", color: "var(--ink)", fontWeight: 600 }}>
                        {p.sessionKey
                          ? p.sessionKey.revoked
                            ? "REVOKED"
                            : p.sessionKey.validUntil
                              ? `Valid until ${formatUtc(p.sessionKey.validUntil)}`
                              : "Active (no expiry)"
                          : "Direct EOA / Registry signer"}
                      </span>
                    </div>

                    <div className="kv">
                      <span>Registry Alignment</span>
                      <span
                        style={{
                          fontSize: "11px",
                          color: keyAlignment.verified ? "var(--ok)" : "var(--dim)",
                        }}
                      >
                        {keyAlignment.label}
                      </span>
                    </div>

                    <div className="kv">
                      <span>Signing Guard</span>
                      <span style={{ fontSize: "11px", color: "var(--mut)" }}>
                        {isHardware
                          ? "Non-exportable TPM hardware key"
                          : "Software keystore · Max 30-day bounds"}
                      </span>
                    </div>
                  </div>
                </div>

                {/* MOD-03: Forge Reputation */}
                <div className="passport-mod-card">
                  <div className="passport-mod-header">
                    <span className="passport-mod-tag">
                      <span>◆</span> MOD-03
                    </span>
                    <span className="passport-mod-title">FORGE REPUTATION</span>
                    <span
                      className="badge"
                      style={{
                        color:
                          p.tier === "Gold"
                            ? "#FFC266"
                            : p.tier === "Silver"
                              ? "#CBD0D8"
                              : "#D79763",
                        fontWeight: 800,
                      }}
                    >
                      ✦ {p.tier.toUpperCase()}
                    </span>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "9px 12px",
                        background: "var(--bg-input)",
                        border: "1px solid var(--ln)",
                      }}
                    >
                      <span style={{ font: "700 11px var(--m)", color: "var(--mut)" }}>
                        UNISWAP V4 FEE TIER
                      </span>
                      <span
                        style={{
                          font: "800 13px var(--m)",
                          color: "var(--hot)",
                          letterSpacing: "0.04em",
                        }}
                      >
                        {p.tier === "Gold" ? "0.05%" : p.tier === "Silver" ? "0.15%" : "0.30%"}
                      </span>
                    </div>

                    <div className="kv">
                      <span>Protocol Fee</span>
                      <span style={{ fontWeight: 700, color: "var(--ink)", fontSize: "12px" }}>
                        + 0.05% ($HEPH Buyback & Burn)
                      </span>
                    </div>

                    <div className="kv">
                      <span>Policy Violations</span>
                      <span
                        style={{
                          fontWeight: 700,
                          fontSize: "12px",
                          color: p.violations === 0 ? "var(--ok)" : "var(--bad)",
                        }}
                      >
                        {p.violations === 0 ? "0 (CLEAN RECORD)" : `${p.violations} REPORTED`}
                      </span>
                    </div>

                    <div style={{ paddingTop: "6px", borderTop: "1px solid var(--ln)" }}>
                      <div
                        className="cap"
                        style={{
                          fontSize: "11px",
                          fontWeight: 600,
                          color: "var(--mut)",
                          marginBottom: "4px",
                        }}
                      >
                        Tier Pathway
                      </div>
                      <p style={{ margin: 0, font: "11.5px / 1.5 var(--m)", color: "var(--ink)" }}>
                        {p.tier === "Bronze"
                          ? "Operate for 30 active days with valid volume to advance to Silver (0.15% fee)."
                          : p.tier === "Silver"
                            ? "Verify hardware attestation or stake $HEPH for Gold tier (0.05% fee)."
                            : "Maximum protocol tier unlocked with minimal slippage and lowest pool fee."}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Row 2: Operational Controls & Live Status (2 Wider Columns) */}
              <div className="passport-deck-row-bottom">
                {/* MOD-04: Talos Spend Policy */}
                <div className="passport-mod-card">
                  <div className="passport-mod-header">
                    <span className="passport-mod-tag">
                      <span>⚙</span> MOD-04
                    </span>
                    <span className="passport-mod-title">TALOS SPEND POLICY</span>
                    <span
                      className="badge"
                      style={{ fontSize: "10px", fontWeight: 700, padding: "2px 7px" }}
                    >
                      ON-CHAIN GUARD
                    </span>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                    <div>
                      <div
                        className="passport-spend-stats"
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "baseline",
                          marginBottom: "4px",
                        }}
                      >
                        <div>
                          <span
                            className="cap"
                            style={{ fontSize: "11px", fontWeight: 600, color: "var(--mut)" }}
                          >
                            USED TODAY / DAILY CAP
                          </span>
                          <div
                            style={{
                              font: "800 22px var(--m)",
                              color: "var(--ink)",
                              marginTop: "2px",
                              letterSpacing: "-0.01em",
                            }}
                          >
                            ${usedNum.toFixed(2)}{" "}
                            <span
                              style={{ fontSize: "14px", color: "var(--mut)", fontWeight: 500 }}
                            >
                              / ${capNum.toFixed(2)} USDG
                            </span>
                          </div>
                        </div>
                        <div style={{ textAlign: "right" }}>
                          <span
                            className="cap"
                            style={{ fontSize: "11px", fontWeight: 600, color: "var(--mut)" }}
                          >
                            REMAINING
                          </span>
                          <div
                            style={{
                              font: "700 14px var(--m)",
                              color: remainingNum < 10 ? "var(--bad)" : "var(--ok)",
                              marginTop: "4px",
                            }}
                          >
                            ${remainingNum.toFixed(2)} USDG
                          </div>
                        </div>
                      </div>

                      {/* Visual Meter Bar */}
                      <div className="bar2" style={{ marginTop: "6px" }}>
                        <i
                          style={{
                            width: `${pct}%`,
                            background:
                              pct > 90 ? "var(--bad)" : pct > 70 ? "var(--hot)" : "var(--ok)",
                          }}
                        />
                      </div>
                    </div>

                    <div
                      className="kv"
                      style={{ borderTop: "1px solid var(--ln)", paddingTop: "8px" }}
                    >
                      <span>Max Spend Per Transaction</span>
                      <span style={{ fontWeight: 700, color: "var(--ink)", fontSize: "13px" }}>
                        ${perTxNum.toFixed(2)} USDG
                      </span>
                    </div>

                    <div className="kv">
                      <span>Daily Cap Resets</span>
                      <span style={{ fontSize: "12px", color: "var(--ink)" }}>
                        {formatUtc(p.policy.resetsAt)}
                      </span>
                    </div>

                    <div className="kv">
                      <span>Enforcement Mode</span>
                      <span
                        style={{
                          fontSize: "11.5px",
                          color:
                            p.policy.enforcement === "enforced" ||
                            p.policy.enforcement === "account"
                              ? "var(--ok)"
                              : "var(--dim)",
                        }}
                      >
                        {p.policy.enforcement === "enforced"
                          ? "Enforced onchain by HEPH hook"
                          : p.policy.enforcement === "account"
                            ? "Enforced onchain by the machine account"
                            : "Declared onchain (Stage 2 hook pending)"}
                      </span>
                    </div>

                    <p className="cap" style={{ margin: 0, fontSize: "11px", color: "var(--mut)" }}>
                      {p.policy.enforcement === "account"
                        ? "Limits are held by the machine account. Only its owner can change them."
                        : "Limits are declared onchain. The machine cannot change them."}
                    </p>
                  </div>
                </div>

                {/* MOD-05: System Sentinel & Financials */}
                <div className="passport-mod-card">
                  <div className="passport-mod-header">
                    <span className="passport-mod-tag">
                      <svg
                        width="11"
                        height="11"
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        style={{
                          display: "inline-block",
                          verticalAlign: "-1px",
                          marginRight: "2px",
                        }}
                        aria-hidden="true"
                      >
                        <path d="M13.5 2L5 13H12L10.5 22L19 11H12L13.5 2Z" />
                      </svg>{" "}
                      MOD-05
                    </span>
                    <span className="passport-mod-title">FINANCIAL BALANCES & SENTINEL</span>
                    <span
                      className={`badge ${isFrozen ? "bad" : "ok"}`}
                      style={{ fontSize: "10px", fontWeight: 700, padding: "2px 7px" }}
                    >
                      {statusText}
                    </span>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                    {/* Live Beacon Banner */}
                    <div className="passport-status-beacon">
                      <div
                        style={{
                          position: "relative",
                          width: "18px",
                          height: "18px",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        {!isFrozen && (
                          <span className="radar-echo" style={{ color: "var(--ok)" }} />
                        )}
                        <span className={`terminal-led ${isFrozen ? "danger" : "active"}`} />
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                        <span
                          style={{
                            font: "800 13px var(--m)",
                            letterSpacing: "0.05em",
                            color: statusColor,
                          }}
                        >
                          TALOS SENTINEL: {statusText}
                        </span>
                        <span style={{ font: "11.5px var(--m)", color: "var(--mut)" }}>
                          {isFrozen
                            ? "Emergency freeze active: autonomous transfers blocked"
                            : "Account unconstrained by freeze gates · Swaps active"}
                        </span>
                      </div>
                    </div>

                    <div className="kv">
                      <span>USDG in Account</span>
                      <span style={{ fontWeight: 700, color: "var(--ink)", fontSize: "13px" }}>
                        {formatUsdg(p.balances.usdg)}
                      </span>
                    </div>

                    <div className="kv">
                      <span>Prepaid Gas Credit</span>
                      <span style={{ fontWeight: 700, color: "var(--hot)", fontSize: "13px" }}>
                        {formatUsdg(p.balances.gasPrepaidUsdg)}
                      </span>
                    </div>

                    <div className="kv">
                      <span>Surplus Sweeper Target</span>
                      <span style={{ fontSize: "12px", color: "var(--ink)" }}>Operator Wallet</span>
                    </div>

                    <div className="kv">
                      <span>Recorded Policy Events</span>
                      <span style={{ fontSize: "12px", color: "var(--mut)" }}>
                        {p.history.length} events indexed
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <WitnessSection machineId={p.machineIdOnchain} />

            {/* 3. Onchain Activity Stream */}
            <div className="card tbltop hardware-boot stagger-4" style={{ marginTop: "24px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "12px",
                  flexWrap: "wrap",
                  gap: "8px",
                }}
              >
                <div className="cap" style={{ fontWeight: 700, letterSpacing: "0.06em" }}>
                  ONCHAIN ACTIVITY STREAM
                </div>
                <span style={{ fontSize: "10px", fontFamily: "var(--m)", color: "var(--dim)" }}>
                  INDEXED BY PONDER · {activity.length} TRANSACTIONS
                </span>
              </div>

              {activity.length === 0 ? (
                <div
                  style={{
                    padding: "24px 0",
                    textAlign: "center",
                    color: "var(--mut)",
                    font: "12px var(--m)",
                  }}
                >
                  No onchain activity recorded yet for this machine.
                </div>
              ) : (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Event Type</th>
                      <th>Amount USDG</th>
                      <th>Counterparty / Actor</th>
                      <th>Timestamp (UTC)</th>
                      <th>Explorer</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activity.map((a) => {
                      const isViolation = a.kind === "violation";
                      const isBlocked = a.kind === "payment_blocked";
                      const isRevert = isViolation || isBlocked;
                      const hasTx =
                        Boolean(a.txHash) &&
                        a.txHash !==
                          "0x0000000000000000000000000000000000000000000000000000000000000000";
                      return (
                        <tr key={a.id}>
                          <td>
                            <span
                              style={{
                                fontWeight: 700,
                                color: isRevert ? "var(--bad)" : "var(--ink)",
                              }}
                            >
                              {a.note &&
                              (a.kind === "payment_sent" || a.kind === "payment_received")
                                ? a.note
                                : (KIND_LABEL[a.kind] ?? a.kind)}
                            </span>
                            {isBlocked && (
                              <span
                                className="badge bad"
                                style={{ marginLeft: "8px", fontSize: "9px", padding: "1px 5px" }}
                              >
                                Blocked by cap
                              </span>
                            )}
                            {isViolation && (
                              <span
                                className="badge bad"
                                style={{ marginLeft: "8px", fontSize: "9px", padding: "1px 5px" }}
                              >
                                Blocked by cap · curated demo
                              </span>
                            )}
                          </td>
                          <td
                            style={{
                              fontFamily: "var(--m)",
                              fontWeight: 700,
                              color: a.amountUsdg ? "var(--hot)" : "var(--mut)",
                            }}
                          >
                            {a.amountUsdg !== null ? formatUsdg(a.amountUsdg) : "-"}
                          </td>
                          <td style={{ fontSize: "11.5px", fontFamily: "monospace" }}>
                            {a.counterparty
                              ? shortHex(a.counterparty)
                              : a.actor
                                ? shortHex(a.actor)
                                : "-"}
                          </td>
                          <td style={{ fontSize: "11.5px", color: "var(--mut)" }}>
                            {formatUtc(a.timestamp)}
                          </td>
                          <td>
                            {hasTx ? (
                              <a
                                href={txUrl(a.txHash)}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  fontSize: "11.5px",
                                  color: "var(--hot)",
                                  textDecoration: "none",
                                }}
                              >
                                {shortHex(a.txHash)} ↗
                              </a>
                            ) : (
                              <span style={{ fontSize: "11.5px", color: "var(--mut)" }}>-</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* 4. Policy & Freeze History Stream */}
            {p.history.length > 0 && (
              <div className="card tbltop hardware-boot stagger-4" style={{ marginTop: "20px" }}>
                <div className="cap" style={{ marginBottom: "12px", fontWeight: 700 }}>
                  POLICY & FREEZE ONCHAIN EVENT LOG
                </div>
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Action</th>
                      <th>Parameters / Detail</th>
                      <th>Block Time</th>
                      <th>Tx</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.history.map((h, i) => (
                      <tr key={`${h.txHash}-${i}`}>
                        <td style={{ fontWeight: 700 }}>{KIND_LABEL[h.kind] ?? h.kind}</td>
                        <td style={{ fontSize: "12px", color: "var(--mut)" }}>
                          {h.kind === "policy_updated" && h.dailyUsdgOutCap !== null
                            ? `Daily: ${formatUsdg(h.dailyUsdgOutCap)}, Per-tx: ${formatUsdg(h.maxUsdgOutPerSwap)}`
                            : (h.detail ?? "-")}
                        </td>
                        <td style={{ fontSize: "11.5px", color: "var(--mut)" }}>
                          {formatUtc(Number(h.blockTimestamp))}
                        </td>
                        <td>
                          <a
                            href={txUrl(h.txHash)}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ color: "var(--hot)" }}
                          >
                            {shortHex(h.txHash)} ↗
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* 5. Verify Yourself Action Bar */}
            <div
              className="panel"
              style={{
                marginTop: "24px",
                background: "var(--bg-panel)",
                border: "1px solid var(--ln-strong)",
                padding: "20px",
              }}
            >
              <div
                className="cap"
                style={{ color: "var(--hot)", fontWeight: 700, marginBottom: "8px" }}
              >
                VERIFY INDEPENDENTLY ON BLOCKSCOUT
              </div>
              <p style={{ margin: "0 0 16px", fontSize: "13px", color: "var(--mut)" }}>
                HEPH enforces trustlessness through verifiable smart contracts. Anyone can audit
                this machine&apos;s smart account, registered session keys, and deployment
                transactions directly on the explorer.
              </p>
              <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                <a
                  href={addrUrl(p.smartAccount.address)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-outline"
                  style={{ fontSize: "11px" }}
                >
                  AUDIT SMART ACCOUNT ↗
                </a>
                {registryAddr && (
                  <a
                    href={addrUrl(registryAddr)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-outline"
                    style={{ fontSize: "11px" }}
                  >
                    VIEW REGISTRY CONTRACT ↗
                  </a>
                )}
                <a
                  href={txUrl(p.registeredAt.txHash)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-outline"
                  style={{ fontSize: "11px" }}
                >
                  VIEW REGISTRATION TX ↗
                </a>
              </div>
            </div>
          </>
        )}

        {/* Footer Notes */}
        <p className="cap" style={{ marginTop: "20px", color: "var(--dim)" }}>
          Data read from Robinhood Chain (Chain ID {p.chainId}) and the HEPH indexer · Updated at{" "}
          {formatUtc(p.updatedAt)}.
          {p.isReference &&
            " This is an official HEPH reference device operated by the HEPH team to demonstrate autonomous machine payments."}
          {p.isSimulation &&
            " This is the HEPH simulation machine: a virtual robot with real transactions and a capped demo budget."}{" "}
          HEPH contracts have not been externally audited.
        </p>
      </div>
    </main>
  );
}
