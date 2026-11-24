"use client";

import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { SAMPLE_MACHINES, KIND, getMachineById, type Machine } from "@/lib/data";
import {
  DATA_SOURCE,
  fullIdOf,
  getLocalFleet,
  useMachinesList,
  useMachineActivity,
  useMachineDetail,
  backendMachineToMachine,
} from "@/lib/api";
import { useWallet } from "@/providers/WalletContext";
import { useChainId } from "wagmi";
import { getActiveChain, getExplorerBaseUrl } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";

interface HardwareChipHologramProps {
  machine: Machine;
  isLive: boolean;
}

function HardwareChipHologram({ machine, isLive }: HardwareChipHologramProps) {
  const activeChain = useMemo(() => getActiveChain(), []);
  const isOk = !machine.frozen && !machine.revoked;
  const statusColor = machine.revoked ? "var(--bad)" : machine.frozen ? "var(--hot)" : "var(--ok)";

  return (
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
          <span
            className={`terminal-led ${isOk ? "active" : machine.frozen ? "warning" : "danger"}`}
          />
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
            CRYPTOGRAPHIC HARDWARE ARCHITECTURE // {machine.id}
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
            {machine.revoked
              ? "● KEY REVOKED"
              : machine.frozen
                ? "● TALOS KILL SWITCH ARMED"
                : "● TPM 2.0 HARDWARE ACTIVE"}
          </span>
          <span
            className="badge"
            style={{
              fontSize: "9px",
              borderColor: "var(--ln-strong)",
              color: "var(--dim)",
            }}
          >
            {isLive ? `${activeChain.name.toUpperCase()} · ${activeChain.id}` : "SIMULATION MATRIX"}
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
            {/* Decoupling Capacitors (SMD 0402) */}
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
            <path d="M18 116 L85 116 L105 136 L145 136" stroke="var(--ln)" strokeWidth="1.6" />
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
            <path d="M18 212 L85 212 L105 192 L145 192" stroke="var(--ln)" strokeWidth="1.6" />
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
            <path d="M18 260 L75 260 L95 242 L145 242" stroke="var(--ln)" strokeWidth="1.6" />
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
            <path d="M542 68 L485 68 L465 86 L415 86" stroke="var(--ln)" strokeWidth="1.6" />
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
            <path d="M542 116 L475 116 L455 136 L415 136" stroke="var(--ln)" strokeWidth="1.6" />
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
            <path d="M542 212 L475 212 L455 192 L415 192" stroke="var(--ln)" strokeWidth="1.6" />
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
            <path d="M542 260 L485 260 L465 242 L415 242" stroke="var(--ln)" strokeWidth="1.6" />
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
              HEPH-SE // EMBODIED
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
              HW-ID: {machine.id.slice(0, 18)}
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
              <span>ENCLAVE // ISOLATION L3</span>
              <span className="telemetry-hud-badge">CC EAL6+</span>
            </div>
            <div className="telemetry-hud-val">
              {machine.att ? "TPM 2.0 HARDWARE ROOT" : "SE BASIC ENCLAVE"}
            </div>
            <div className="telemetry-hud-sub">
              <div>• Key Isolation: Non-exportable P-256</div>
              <div>
                • Attestation:{" "}
                <span style={{ color: "var(--ink)", fontWeight: 600 }}>
                  {machine.att ? `${machine.att.slice(0, 12)}…` : "Unattested (Basic)"}
                </span>
              </div>
            </div>
          </div>

          {/* Card 2: Execution Rail & Smart Account */}
          <div className="telemetry-hud-card">
            <div className="telemetry-hud-header">
              <span>EXECUTION // SMART ACCOUNT</span>
              <span className="telemetry-hud-badge">ERC-4337</span>
            </div>
            <div className="telemetry-hud-val">ENTRYPOINT v0.7 RAIL</div>
            <div className="telemetry-hud-sub">
              <div>• Gas: Sponsored by Paymaster (USDG quota)</div>
              <div>• Session Scope: Swap &amp; Facilitator Micropayments</div>
            </div>
          </div>

          {/* Card 3: Talos Daily Spend Interlock */}
          <div className="telemetry-hud-card">
            <div className="telemetry-hud-header">
              <span>TALOS POLICY // RATE LIMIT</span>
              <span
                className="telemetry-hud-badge"
                style={{ color: "var(--hot)", borderColor: "var(--hot)" }}
              >
                INTERLOCK ARMED
              </span>
            </div>
            <div className="telemetry-hud-val" style={{ color: "var(--hot)" }}>
              ${machine.cap} USDG / DAY
            </div>
            <div className="telemetry-hud-sub">
              <div>• Max Swap Ticket: ${machine.ptx} USDG</div>
              <div>• Policy Engine: Enforced on-chain by HephHook</div>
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
                  width: `${Math.min(100, Math.max(15, (machine.s / (machine.cap || 1)) * 100))}%`,
                  background: "var(--hot)",
                }}
              />
            </div>
          </div>

          {/* Card 4: Reputation & Forge Tier */}
          <div className="telemetry-hud-card">
            <div className="telemetry-hud-header">
              <span>FEE ENGINE // REPUTATION</span>
              <span
                className="telemetry-hud-badge"
                style={{
                  color:
                    machine.tier === "Gold"
                      ? "var(--tier-gold)"
                      : machine.tier === "Silver"
                        ? "var(--tier-silver)"
                        : "var(--tier-bronze)",
                  borderColor: "currentColor",
                  fontWeight: 700,
                }}
              >
                TIER {machine.tier.toUpperCase()}
              </span>
            </div>
            <div className="telemetry-hud-val">
              {machine.tier === "Gold"
                ? "0.05% SWAP FEE"
                : machine.tier === "Silver"
                  ? "0.15% SWAP FEE"
                  : "0.30% SWAP FEE"}
            </div>
            <div className="telemetry-hud-sub">
              <div>• Track Record: {machine.days} active operational days</div>
              <div>• Compliance: 0 active policy violation flags</div>
            </div>
          </div>
        </div>
      </div>

      {/* Hardware Telemetry Bus Footer Bar */}
      <div className="passport-chip-footer-bar">
        <div style={{ display: "flex", gap: "14px", alignItems: "center", flexWrap: "wrap" }}>
          <span>BUS: SPI 33.3 MHz ENCRYPTED</span>
          <span>•</span>
          <span>ENTROPY: TRNG HARDENED</span>
          <span>•</span>
          <span>ACTIVE MESH: LEVEL 3 ARMED</span>
        </div>
        <div style={{ color: "var(--dim)", fontFamily: "var(--m)" }}>
          CHIP SERIAL: 0x{machine.id.slice(0, 8).toUpperCase()}-RH{activeChain.id}-SE
        </div>
      </div>
    </div>
  );
}

export function MachinePassportView({ initialId }: { initialId?: string }) {
  const chainId = useChainId();
  const activeChain = useMemo(() => getActiveChain(), []);
  const isMainnet = activeChain.id === 4663 || chainId === 4663;
  const explorerBaseUrl = getExplorerBaseUrl(activeChain.id);
  const isLive = DATA_SOURCE === "api";
  const { address, isDemo } = useWallet();
  const { data: apiMachinesRes } = useMachinesList(1, 100);

  const [copiedTarget, setCopiedTarget] = useState<string | null>(null);

  const handleCopy = async (text: string, targetId: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(targetId);
      setTimeout(() => setCopiedTarget(null), 2000);
    } catch {
      // Fallback
    }
  };

  const machineList: Machine[] = useMemo(() => {
    if (isLive) {
      const apiMachines =
        apiMachinesRes?.data && Array.isArray(apiMachinesRes.data)
          ? apiMachinesRes.data.map(backendMachineToMachine)
          : [];

      if (address && !isDemo) {
        const local = getLocalFleet(address, chainId);
        const combined = [...apiMachines];
        for (const loc of local) {
          const exists = combined.some(
            (m) =>
              (m.addr && loc.addr && m.addr.toLowerCase() === loc.addr.toLowerCase()) ||
              m.id === loc.id,
          );
          if (!exists) {
            combined.push(loc);
          }
        }
        return combined;
      }
      return apiMachines;
    }
    return isMainnet ? [] : SAMPLE_MACHINES;
  }, [isLive, apiMachinesRes, address, isDemo, chainId, isMainnet]);

  const defaultMachine = useMemo(() => {
    if (initialId) {
      const found =
        machineList.find((item) => fullIdOf(item) === initialId || item.id === initialId) ??
        (!isLive
          ? machineList.find((item) => item.id === initialId) || getMachineById(initialId)
          : undefined);
      if (found) return found;
    }
    return machineList[0] || (!isLive && !isMainnet ? SAMPLE_MACHINES[0] : null);
  }, [initialId, machineList, isLive, isMainnet]);

  const [selectedId, setSelectedId] = useState<string>(initialId || defaultMachine?.id || "");

  // Sync if initialId changes from query params or when defaultMachine loads
  useEffect(() => {
    if (initialId) {
      setSelectedId(initialId);
    } else if (!selectedId && defaultMachine) {
      setSelectedId(defaultMachine.id);
    }
  }, [initialId, defaultMachine, selectedId]);

  const { data: liveDetail } = useMachineDetail(
    isLive && selectedId ? fullIdOf(machineList.find((i) => i.id === selectedId)) : undefined,
  );
  const { data: liveActivity } = useMachineActivity(
    isLive && selectedId ? fullIdOf(machineList.find((i) => i.id === selectedId)) : undefined,
    8,
  );

  const m: Machine | null = useMemo(() => {
    if (isLive && liveDetail) {
      const mapped = backendMachineToMachine(liveDetail);
      const listed = machineList.find((item) => fullIdOf(item) === fullIdOf(mapped));
      return { ...mapped, id: listed?.id ?? mapped.id };
    }
    if (selectedId) {
      const found =
        machineList.find((item) => fullIdOf(item) === selectedId || item.id === selectedId) ??
        (!isLive
          ? machineList.find((item) => item.id === selectedId) || getMachineById(selectedId)
          : undefined);
      if (found) return found;
    }
    return defaultMachine;
  }, [isLive, liveDetail, selectedId, machineList, defaultMachine]);

  const handleSelectChange = (newId: string) => {
    setSelectedId(newId);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("id", newId);
      window.history.replaceState(null, "", url.toString());
    }
  };

  // Gold tier is locked until the $HEPH contract address is recorded in the configuration SSOT.
  const hephLaunched = Boolean(
    findContractAddress(chainId, "HEPH") ?? findContractAddress(activeChain.id, "HEPH"),
  );
  const st = m ? (m.revoked ? "KEY REVOKED" : m.frozen ? "FROZEN" : "ACTIVE") : "-";
  const nx = m
    ? m.tier === "Gold"
      ? "Top tier reached"
      : m.tier === "Silver"
        ? `Gold needs hardware attestation, 90 active days and an operator $HEPH stake${
            hephLaunched ? "" : " (locked until the $HEPH token launch, Phase 4)"
          }`
        : m.days >= 30
          ? "Silver needs a swap in the last 7 days (or hardware attestation). Idle machines stay Bronze"
          : `${Math.max(0, 30 - m.days)} more clean days, then keep swapping weekly for Silver`
    : "-";

  const operatorName = m
    ? isLive
      ? `0x${m.addr.slice(2, 6)}…${m.addr.slice(-4)} · operator on-chain`
      : m.fleet
        ? "Aurora Logistics (sample)"
        : `0x${m.addr.slice(2, 6)}…operator`
    : "-";

  return (
    <main id="v-passport" className="view on">
      <div className="wrap page">
        {/* Unified Industrial Terminal Status Strip */}
        <div className="terminal-status-strip hardware-boot stagger-1">
          <div className="terminal-status-left">
            <span className="terminal-led active" />
            <span style={{ color: "var(--ink)", fontWeight: 700 }}>MACHINE PASSPORT VERIFIER</span>
            <span className="terminal-divider">/</span>
            <span style={{ color: isLive ? "var(--hot)" : "var(--mut)" }}>
              {isLive
                ? `${activeChain.name.toUpperCase()} ON-CHAIN`
                : isMainnet
                  ? `${activeChain.name.toUpperCase()} LIVE`
                  : "DEMO SIMULATION"}
            </span>
            <span className="terminal-divider">/</span>
            <span style={{ color: "var(--dim)" }}>PUBLIC ATTESTATION TELEMETRY</span>
          </div>
          {m && (
            <div className="terminal-status-right">
              <span style={{ color: "var(--dim)", fontSize: "11px" }}>
                SELECTED: <b style={{ color: "var(--ink)" }}>{m.id}</b>
              </span>
            </div>
          )}
        </div>

        <span className="cap hardware-boot stagger-1">
          {DATA_SOURCE === "api" || isMainnet
            ? `PUBLIC · ${activeChain.name.toUpperCase()} ON-CHAIN PASSPORT`
            : "PUBLIC · NO WALLET NEEDED · SAMPLE DATA"}
        </span>
        <h2 className="hardware-boot stagger-1">
          Machine <span className="hot">Passport</span>
        </h2>

        {!m ? (
          <div
            className="card hardware-boot stagger-2"
            style={{ marginTop: "24px", textAlign: "center", padding: "40px 16px" }}
          >
            <b style={{ display: "block", marginBottom: "8px" }}>
              {DATA_SOURCE === "api" ? "No On-Chain Machines Registered Yet" : "Machine Not Found"}
            </b>
            <p
              style={{
                color: "var(--mut)",
                fontSize: "14px",
                maxWidth: "480px",
                margin: "0 auto 16px",
              }}
            >
              {DATA_SOURCE === "api"
                ? `No machines registered on ${activeChain.name}. Please use the Fleet Pro menu to register your first Machine Account.`
                : "Please select a valid machine ID from the sample data."}
            </p>
            <Link className="btn" href="/fleet">
              Go to Fleet Pro &rarr;
            </Link>
          </div>
        ) : (
          <>
            {/* Hardware Unit Selector Console */}
            <div className="passport-unit-console hardware-boot stagger-2">
              <div className="passport-unit-left">
                <div className="passport-unit-label-bar">
                  <span className="passport-unit-label">HARDWARE UNIT SELECTOR</span>
                  <span className="passport-unit-index">
                    [ {machineList.findIndex((item) => item.id === m.id) + 1} OF{" "}
                    {machineList.length} ]
                  </span>
                </div>

                <div className="passport-unit-nav-row">
                  <button
                    type="button"
                    className="passport-unit-nav-btn"
                    title="Previous machine unit"
                    aria-label="Previous machine unit"
                    onClick={() => {
                      const idx = machineList.findIndex((item) => item.id === m.id);
                      const target =
                        idx > 0 ? machineList[idx - 1] : machineList[machineList.length - 1];
                      if (target) handleSelectChange(target.id);
                    }}
                  >
                    ◀ PREV
                  </button>

                  <div className="passport-unit-select-wrap">
                    <select
                      value={m.id}
                      onChange={(e) => handleSelectChange(e.target.value)}
                      className="passport-unit-select"
                      aria-label="Select Machine ID"
                    >
                      {machineList.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.id} · {item.type.toUpperCase()} · TIER {item.tier.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    className="passport-unit-nav-btn"
                    title="Next machine unit"
                    aria-label="Next machine unit"
                    onClick={() => {
                      const idx = machineList.findIndex((item) => item.id === m.id);
                      const target =
                        idx < machineList.length - 1 ? machineList[idx + 1] : machineList[0];
                      if (target) handleSelectChange(target.id);
                    }}
                  >
                    NEXT ▶
                  </button>
                </div>
              </div>

              <div className="passport-unit-right">
                <div className="passport-unit-badge-row">
                  <span className="passport-unit-chip-badge">
                    <span className="passport-unit-dot" />
                    {isLive ? "ON-CHAIN ATTESTED" : "TPM 2.0 VERIFIED"}
                  </span>
                  <span
                    className="passport-unit-tier-badge"
                    style={{
                      color:
                        m.tier === "Gold" ? "#FFC266" : m.tier === "Silver" ? "#CBD0D8" : "#D79763",
                    }}
                  >
                    TIER {m.tier.toUpperCase()}
                  </span>
                </div>

                <div className="passport-unit-tools-row">
                  <button
                    type="button"
                    className={`terminal-copy-btn ${copiedTarget === "addr" ? "copied" : ""}`}
                    onClick={() => handleCopy(m.addr, "addr")}
                    title="Copy ERC-4337 Machine Account Address"
                  >
                    {copiedTarget === "addr" ? "✓ ADDR COPIED" : "COPY ACCOUNT ADDR"}
                  </button>
                  <button
                    type="button"
                    className={`terminal-copy-btn ${copiedTarget === "pk" ? "copied" : ""}`}
                    onClick={() => handleCopy(m.pk, "pk")}
                    title="Copy Hardware Public Key"
                  >
                    {copiedTarget === "pk" ? "✓ KEY COPIED" : "COPY PUBLIC KEY"}
                  </button>
                </div>
              </div>
            </div>

            {/* Hardware Chip Hologram Architecture Visualizer */}
            <HardwareChipHologram machine={m} isLive={isLive} />

            {/* 5 Credential Cards Hardware Deck */}
            <div className="passport-deck hardware-boot stagger-3">
              {/* Row 1: Core Credentials (3 Columns) */}
              <div className="passport-deck-row-top">
                {/* 1. Identity */}
                <div className="passport-mod-card" data-tilt>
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
                      <span
                        style={{
                          fontWeight: 800,
                          color: "var(--ink)",
                          fontSize: "13px",
                          letterSpacing: "0.02em",
                        }}
                      >
                        {m.id}
                      </span>
                    </div>

                    <div className="kv">
                      <span>Device Type</span>
                      <span
                        className="badge"
                        style={{
                          fontSize: "10px",
                          fontWeight: 700,
                          textTransform: "uppercase",
                          padding: "2px 7px",
                        }}
                      >
                        {m.type}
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
                        <span style={{ wordBreak: "break-all", fontSize: "11.5px" }}>{m.addr}</span>
                        <button
                          type="button"
                          className={`passport-copy-mini-btn ${copiedTarget === "card-addr" ? "copied" : ""}`}
                          onClick={() => handleCopy(m.addr, "card-addr")}
                          title="Copy Machine Account Address"
                        >
                          {copiedTarget === "card-addr" ? "✓ COPIED" : "COPY"}
                        </button>
                      </div>
                    </div>

                    <div className="kv">
                      <span>Operator</span>
                      <span
                        style={{
                          fontSize: "12px",
                          wordBreak: "break-all",
                          color: "var(--ink)",
                        }}
                      >
                        {operatorName}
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
                        Device Public Key
                      </div>
                      <div className="passport-code-box">
                        <span style={{ wordBreak: "break-all", fontSize: "11px" }}>{m.pk}</span>
                        <button
                          type="button"
                          className={`passport-copy-mini-btn ${copiedTarget === "card-pk" ? "copied" : ""}`}
                          onClick={() => handleCopy(m.pk, "card-pk")}
                          title="Copy Device Public Key"
                        >
                          {copiedTarget === "card-pk" ? "✓ COPIED" : "COPY"}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 2. Attestation */}
                <div className="passport-mod-card" data-tilt>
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
                        color: m.att ? "var(--ok)" : "var(--mut)",
                        borderColor: m.att ? "var(--ok)" : "var(--ln)",
                      }}
                    >
                      {m.att ? "VERIFIED" : "BASIC"}
                    </span>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        padding: "9px 12px",
                        background: m.att ? "rgba(59, 224, 143, 0.08)" : "var(--bg-input)",
                        border: `1px solid ${m.att ? "var(--ok)" : "var(--ln)"}`,
                      }}
                    >
                      <span className={`terminal-led ${m.att ? "active" : "warning"}`} />
                      <span
                        style={{
                          font: "700 11.5px var(--m)",
                          color: m.att ? "var(--ok)" : "var(--mut)",
                          letterSpacing: "0.04em",
                        }}
                      >
                        {m.att ? "TPM 2.0 HARDWARE ATTESTED" : "BASIC ENCLAVE QUOTE"}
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
                      {m.att ? (
                        <div className="passport-code-box">
                          <span style={{ wordBreak: "break-all", fontSize: "11px" }}>{m.att}</span>
                          <button
                            type="button"
                            className={`passport-copy-mini-btn ${copiedTarget === "card-att" ? "copied" : ""}`}
                            onClick={() => m.att && handleCopy(m.att, "card-att")}
                            title="Copy Attestation Hash"
                          >
                            {copiedTarget === "card-att" ? "✓ COPIED" : "COPY"}
                          </button>
                        </div>
                      ) : (
                        <div
                          style={{
                            font: "12px var(--m)",
                            color: "var(--mut)",
                            padding: "6px 0",
                          }}
                        >
                          None (basic software attestation)
                        </div>
                      )}
                    </div>

                    <div className="kv">
                      <span>Key Storage</span>
                      <span style={{ fontSize: "12px", color: "var(--ink)", fontWeight: 600 }}>
                        {isLive ? "Session key · registered signer" : "Secure Element / TPM 2.0"}
                      </span>
                    </div>

                    <div className="kv">
                      <span>Signing Guard</span>
                      <span style={{ fontSize: "11px", color: "var(--mut)" }}>
                        Non-exportable hardware key
                      </span>
                    </div>
                  </div>
                </div>

                {/* 3. Reputation */}
                <div className="passport-mod-card" data-tilt>
                  <div className="passport-mod-header">
                    <span className="passport-mod-tag">
                      <span>◆</span> MOD-03
                    </span>
                    <span className="passport-mod-title">FORGE REPUTATION</span>
                    <span className={`passport-tier-badge passport-tier-${m.tier.toLowerCase()}`}>
                      ✦ {m.tier.toUpperCase()}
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
                        {m.tier === "Gold" ? "0.05%" : m.tier === "Silver" ? "0.15%" : "0.30%"}
                      </span>
                    </div>

                    <div className="kv">
                      <span>Active Operating Days</span>
                      <span style={{ fontWeight: 700, color: "var(--ink)", fontSize: "13px" }}>
                        {m.days} DAYS
                      </span>
                    </div>

                    <div className="kv">
                      <span>Policy Violations</span>
                      <span
                        style={{
                          fontWeight: 700,
                          fontSize: "13px",
                          color: m.viol === 0 ? "var(--ok)" : "var(--bad)",
                        }}
                      >
                        {m.viol === 0 ? "0 (CLEAN RECORD)" : `${m.viol} VIOLATION`}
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
                        Next Tier Pathway
                      </div>
                      <p
                        style={{
                          margin: 0,
                          font: "11.5px / 1.5 var(--m)",
                          color: "var(--ink)",
                        }}
                      >
                        {nx}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Row 2: Operational Controls & Live Status (2 Wider Columns) */}
              <div className="passport-deck-row-bottom">
                {/* 4. Spend Policy */}
                <div className="passport-mod-card" data-tilt>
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
                    {/* Live Spend Big Hero Numbers */}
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
                            ${m.used.toFixed(2)}{" "}
                            <span
                              style={{ fontSize: "14px", color: "var(--mut)", fontWeight: 500 }}
                            >
                              / ${m.cap.toFixed(2)} USDG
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
                              font: "700 13.5px var(--m)",
                              color: m.cap - m.used < 20 ? "var(--bad)" : "var(--ok)",
                              marginTop: "4px",
                            }}
                          >
                            ${Math.max(0, m.cap - m.used).toFixed(2)} USDG
                          </div>
                        </div>
                      </div>

                      {/* Visual Meter Bar */}
                      <div className="bar2" style={{ marginTop: "6px" }}>
                        <i
                          style={{
                            width: `${Math.min(100, (m.used / m.cap) * 100)}%`,
                            background:
                              (m.used / m.cap) * 100 > 90
                                ? "var(--bad)"
                                : (m.used / m.cap) * 100 > 70
                                  ? "var(--hot)"
                                  : "var(--ok)",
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
                        ${m.ptx} USDG
                      </span>
                    </div>

                    <div className="kv">
                      <span>Allowed Settlement Assets</span>
                      <span style={{ fontSize: "12px", color: "var(--ink)" }}>
                        {m.allow === "·" ? "USDG on-chain allowlist (private pool)" : m.allow}
                      </span>
                    </div>
                  </div>
                </div>

                {/* 5. Status & Sentinel */}
                <div className="passport-mod-card" data-tilt>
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
                    <span className="passport-mod-title">SYSTEM SENTINEL GATE</span>
                    <span
                      className={`badge ${m.revoked ? "bad" : m.frozen ? "warn" : "ok"}`}
                      style={{ fontSize: "10px", fontWeight: 700, padding: "2px 7px" }}
                    >
                      {st}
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
                        {!m.frozen && !m.revoked && (
                          <span className="radar-echo" style={{ color: "var(--ok)" }} />
                        )}
                        <span
                          className={`terminal-led ${m.revoked ? "danger" : m.frozen ? "warning" : "active"}`}
                        />
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                        <span
                          style={{
                            font: "800 13px var(--m)",
                            letterSpacing: "0.05em",
                            color: m.revoked ? "var(--bad)" : m.frozen ? "var(--hot)" : "var(--ok)",
                          }}
                        >
                          TALOS SENTINEL: {st}
                        </span>
                        <span style={{ font: "11.5px var(--m)", color: "var(--mut)" }}>
                          {m.frozen
                            ? "Talos emergency freeze active — swaps blocked"
                            : m.revoked
                              ? "Physical session key revoked permanently"
                              : "Hardware account online & attestation valid"}
                        </span>
                      </div>
                    </div>

                    <div className="kv">
                      <span>DePIN Interoperability</span>
                      <span
                        style={{ fontSize: "12px", color: m.peaq ? "var(--hot)" : "var(--mut)" }}
                      >
                        {m.peaq || "Not linked (standalone device)"}
                      </span>
                    </div>

                    <div className="kv">
                      <span>Network Settlement Gate</span>
                      <span style={{ fontSize: "11.5px", color: "var(--ink)" }}>
                        {isLive
                          ? `${activeChain.name} (Chain ${activeChain.id})`
                          : "Simulation Matrix Hook"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Transaction History Table */}
            <div className="card tbltop hardware-boot stagger-4" style={{ marginTop: "24px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "12px",
                }}
              >
                <div className="cap">TRANSACTION HISTORY</div>
                <span style={{ fontSize: "10px", fontFamily: "var(--m)", color: "var(--dim)" }}>
                  {isLive || isMainnet
                    ? `LIVE ${activeChain.name.toUpperCase()} ACTIVITY`
                    : "DEMO SIMULATION FEED"}
                </span>
              </div>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>USDG</th>
                    <th>Tx</th>
                    <th>Explorer</th>
                  </tr>
                </thead>
                <tbody>
                  {isLive ? (
                    liveActivity && liveActivity.length > 0 ? (
                      liveActivity.map((a) => (
                        <tr key={a.id}>
                          <td>↻ SWAP → USDG</td>
                          <td>+{Number(a.usdgOut) / 1_000_000}</td>
                          <td>{`${a.txHash.slice(0, 10)}…`}</td>
                          <td>
                            <a
                              href={`${explorerBaseUrl}/tx/${a.txHash}`}
                              target="_blank"
                              rel="noreferrer"
                              style={{ color: "var(--hot)", textDecoration: "none" }}
                            >
                              view ↗
                            </a>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={4} style={{ textAlign: "center", color: "var(--mut)" }}>
                          No on-chain swap transaction history for this machine yet.
                        </td>
                      </tr>
                    )
                  ) : m.tx.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ textAlign: "center", color: "var(--mut)" }}>
                        No transactions recorded.
                      </td>
                    </tr>
                  ) : (
                    m.tx.map((t, idx) => {
                      const isBlocked = t.k === 3;
                      return (
                        <tr key={idx}>
                          <td>{KIND[t.k]}</td>
                          <td className={isBlocked ? "bad" : ""}>
                            {isBlocked ? "REVERTED" : `${t.k ? "−" : "+"}${t.a}`}
                          </td>
                          <td>{t.h}</td>
                          <td style={{ color: "var(--mut)" }}>link after deploy</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Back Link */}
            <div style={{ marginTop: "24px" }} className="hardware-boot stagger-5">
              <Link className="btn ghost" href="/map">
                &larr; Back to Forge Map
              </Link>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
