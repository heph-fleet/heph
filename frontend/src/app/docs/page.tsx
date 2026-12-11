"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { getActiveChain, getExplorerBaseUrl } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";

/** Mainnet Sentinel module, from the shared address SSOT. */
const SENTINEL_MODULE_ADDRESS = findContractAddress(4663, "SentinelGuardianModule");

interface TerminalBlockProps {
  title: string;
  langTag: string;
  code: string;
  promptSymbol?: string;
}

function TerminalBlock({ title, langTag, code, promptSymbol = "$" }: TerminalBlockProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback if clipboard API is unavailable
    }
  };

  return (
    <div className="terminal-shell hardware-boot stagger-2">
      <div className="terminal-shell-bar">
        <div className="terminal-dots">
          <span className="terminal-dot red" />
          <span className="terminal-dot yellow" />
          <span className="terminal-dot green" />
          <span className="terminal-shell-title" style={{ marginLeft: "8px" }}>
            {title}
          </span>
        </div>
        <div className="terminal-shell-actions">
          <span
            style={{
              fontSize: "10px",
              fontWeight: 800,
              fontFamily: "var(--m)",
              color: "var(--dim)",
              letterSpacing: "0.06em",
              padding: "2px 6px",
              border: "1px solid var(--ln)",
            }}
          >
            {langTag}
          </span>
          <button
            type="button"
            className={`terminal-copy-btn ${copied ? "copied" : ""}`}
            onClick={handleCopy}
            title="Copy command to clipboard"
          >
            {copied ? (
              <>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                <span>COPIED!</span>
              </>
            ) : (
              <>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
                <span>COPY</span>
              </>
            )}
          </button>
        </div>
      </div>
      <div className="terminal-shell-body">
        <span className="terminal-prompt-sym">{promptSymbol}</span>
        <span>{code}</span>
      </div>
    </div>
  );
}

export default function DocsPage() {
  const activeChain = useMemo(() => getActiveChain(), []);
  const [lang, setLang] = useState<"ts" | "py" | "ros">("ts");
  const [quickstartTab, setQuickstartTab] = useState<"command" | "simulation">("command");
  const [simRunning, setSimRunning] = useState(false);
  const [simStep, setSimStep] = useState(0);

  const simulationSteps = [
    { text: "[TPM-HW] Probing cryptographic security module...", delay: 400 },
    { text: "[TPM-HW] Hardware TPM 2.0 detected (Infineon SLB9670 / Secure Enclave)", delay: 800 },
    { text: "[TPM-HW] Generating non-exportable P-256 session key pair inside chip... OK", delay: 1300 },
    {
      text: `[HEPH] Connecting to ${activeChain.name} (ChainID ${activeChain.id}, 0x${activeChain.id.toString(16)})...`,
      delay: 1800,
    },
    { text: "[ERC-4337] Deriving counterfactual Machine Account address via EntryPoint v0.7...", delay: 2400 },
    { text: "[DEPLOY] Machine Account deployed at 0x8a1F49B6113b28A97cFa35f96DeB5f00e99D39eD", delay: 3000 },
    { text: "[REGISTRY] Binding machineId 'BOT-RH-001' into on-chain MachineRegistry... TX: 0x4f2c9b...89a1", delay: 3600 },
    { text: "[POLICY] Initializing Talos daily spend cap: $50 USDG, max per swap: $10 USDG", delay: 4200 },
    { text: "✓ HEPH MACHINE INITIALIZED · ID: BOT-RH-001 · STATUS: ACTIVE · READY TO SWAP", delay: 4800 },
  ];

  const triggerSimulation = () => {
    setQuickstartTab("simulation");
    setSimRunning(true);
    setSimStep(0);

    simulationSteps.forEach((step, idx) => {
      setTimeout(() => {
        setSimStep(idx + 1);
        if (idx === simulationSteps.length - 1) {
          setSimRunning(false);
        }
      }, step.delay);
    });
  };

  return (
    <main id="v-docs" className="view on">
      <div className="wrap page doc">
        {/* Unified Industrial Terminal Status Strip */}
        <div className="terminal-status-strip hardware-boot stagger-1">
          <div className="terminal-status-left">
            <span className="terminal-led active" />
            <span style={{ color: "var(--ink)", fontWeight: 700 }}>
              FORGE SDK SPECIFICATION
            </span>
            <span className="terminal-divider">/</span>
            <span style={{ color: "var(--hot)" }}>
              {activeChain.name.toUpperCase()} {activeChain.id}
            </span>
            <span className="terminal-divider">/</span>
            <span style={{ color: "var(--mut)" }}>
              v0.1.0-beta.0 · HARDWARE TPM DRIVER
            </span>
          </div>
          <div className="terminal-status-right">
            <span style={{ color: "var(--dim)", fontSize: "11px" }}>
              TARGET: TS · PYTHON · ROS2
            </span>
          </div>
        </div>

        <span className="cap hot hardware-boot stagger-1">DEVELOPER REFERENCE · FORGE SDK</span>
        <h2 className="hardware-boot stagger-1">
          Forge <span className="hot">Docs</span>
        </h2>
        <p className="lead hardware-boot stagger-2">
          From a new device to a machine with a wallet in one command, then sign swaps and pay over
          HTTP 402.
        </p>

        {/* Official Published Packages Links */}
        <div
          className="hardware-boot stagger-2"
          style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginTop: "16px" }}
        >
          <a
            href="/docs/quickstart"
            className="pill"
            style={{
              fontSize: "11px",
              padding: "4px 12px",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              textDecoration: "none",
              borderColor: "var(--hot)",
              color: "var(--hot)",
              background: "rgba(255, 90, 31, 0.1)",
              fontWeight: 700,
            }}
          >
            ⚡ 5-MINUTE QUICKSTART GUIDE →
          </a>
          <a
            href="https://www.npmjs.com/package/@heph/forge-sdk"
            target="_blank"
            rel="noopener noreferrer"
            className="pill"
            style={{
              fontSize: "11px",
              padding: "4px 12px",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              textDecoration: "none",
            }}
          >
            <span style={{ color: "var(--hot)", fontWeight: 700 }}>NPM</span>
            <span>@heph/forge-sdk</span>
            <span style={{ color: "var(--dim)" }}>↗</span>
          </a>
          <a
            href="https://pypi.org/project/heph-forge/"
            target="_blank"
            rel="noopener noreferrer"
            className="pill"
            style={{
              fontSize: "11px",
              padding: "4px 12px",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              textDecoration: "none",
            }}
          >
            <span style={{ color: "var(--ok)", fontWeight: 700 }}>PyPI</span>
            <span>heph-forge</span>
            <span style={{ color: "var(--dim)" }}>↗</span>
          </a>
        </div>

        {/* Language Tabs */}
        <div
          className="pills hardware-boot stagger-2"
          id="dt"
          role="tablist"
          style={{ marginTop: "24px" }}
        >
          <button
            type="button"
            className="pill"
            aria-pressed={lang === "ts"}
            onClick={() => setLang("ts")}
          >
            TypeScript (Node / Bun)
          </button>
          <button
            type="button"
            className="pill"
            aria-pressed={lang === "py"}
            onClick={() => setLang("py")}
          >
            Python 3.10+
          </button>
          <button
            type="button"
            className="pill"
            aria-pressed={lang === "ros"}
            onClick={() => setLang("ros")}
          >
            ROS2 (Humble / Iron)
          </button>
        </div>

        {/* 1 · Quickstart */}
        <div style={{ marginTop: "36px" }} className="hardware-boot stagger-3">
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "baseline",
              flexWrap: "wrap",
              gap: "12px",
            }}
          >
            <h3 style={{ margin: 0 }}>1 · Quickstart & Device Registration</h3>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="button"
                className="pill"
                style={{
                  fontSize: "10px",
                  padding: "4px 10px",
                }}
                aria-pressed={quickstartTab === "command"}
                onClick={() => setQuickstartTab("command")}
              >
                CLI Command
              </button>
              <button
                type="button"
                className="pill"
                style={{
                  fontSize: "10px",
                  padding: "4px 10px",
                  borderColor: quickstartTab === "simulation" ? "var(--hot)" : undefined,
                  color: quickstartTab === "simulation" ? "var(--hot)" : undefined,
                }}
                aria-pressed={quickstartTab === "simulation"}
                onClick={triggerSimulation}
              >
                ⚡ Simulate Init Run
              </button>
            </div>
          </div>

          <p style={{ color: "var(--mut)", fontSize: "13px", marginTop: "6px" }}>
            Initializes non-exportable hardware private key in TPM/Secure Enclave and creates
            the counterfactual ERC-4337 Machine Account on {activeChain.name}.
          </p>

          {quickstartTab === "command" ? (
            <>
              {lang === "ts" && (
                <p style={{ color: "var(--mut)", fontSize: "13px" }}>
                  Create the account and register the machine with the{" "}
                  <Link href="/docs/quickstart" style={{ color: "var(--hot)" }}>
                    quickstart guide
                  </Link>
                  .
                </p>
              )}
              {lang === "ts" && (
                <TerminalBlock
                  title="SHELL // FORGE SDK INSTALL"
                  langTag="NPM / BUN"
                  promptSymbol="$ "
                  code="npm install @heph/forge-sdk"
                />
              )}
              {lang === "py" && (
                <TerminalBlock
                  title="SHELL // PYTHON PACKAGE & INIT"
                  langTag="PIP"
                  promptSymbol="$ "
                  code="pip install --pre heph-forge   # beta testnet release"
                />
              )}
              {lang === "ros" && (
                <TerminalBlock
                  title="ROS2 NODE // INITIALIZATION WORKSPACE"
                  langTag="ROS2 HUMBLE"
                  promptSymbol="$ "
                  code="ros2 run heph_forge_ros2 heph_node --ros-args -p dry_run:=true"
                />
              )}
            </>
          ) : (
            <div className="terminal-shell">
              <div className="terminal-shell-bar">
                <div className="terminal-dots">
                  <span className="terminal-dot red" />
                  <span className="terminal-dot yellow" />
                  <span className="terminal-dot green" />
                  <span className="terminal-shell-title" style={{ marginLeft: "8px" }}>
                    SIMULATED RUNTIME // HARDWARE INITIALIZATION STREAM
                  </span>
                </div>
                <div className="terminal-shell-actions">
                  <button
                    type="button"
                    className="terminal-copy-btn"
                    onClick={triggerSimulation}
                    disabled={simRunning}
                  >
                    {simRunning ? "INITIALIZING…" : "REPLAY ↻"}
                  </button>
                </div>
              </div>
              <div
                className="terminal-shell-body"
                style={{
                  fontFamily: "var(--m)",
                  fontSize: "11px",
                  minHeight: "180px",
                  background: "var(--bg-input)",
                }}
              >
                <div style={{ color: "var(--mut)", marginBottom: "8px" }}>
                  $ {lang === "ts" ? "node create-machine.mjs" : lang === "py" ? "python -c 'from heph_forge import Forge'" : "ros2 run heph_forge_ros2 heph_node"}
                </div>
                {simulationSteps.slice(0, simStep).map((s, i) => (
                  <div
                    key={i}
                    style={{
                      color:
                        i === simulationSteps.length - 1
                          ? "var(--ok)"
                          : i % 2 === 0
                            ? "var(--ink)"
                            : "var(--hot)",
                      fontWeight: i === simulationSteps.length - 1 ? 700 : 400,
                      marginBottom: "4px",
                    }}
                  >
                    {s.text}
                  </div>
                ))}
                {simRunning && (
                  <div style={{ color: "var(--hot)", display: "inline-block" }}>
                    <span style={{ animation: "ledPulse 0.8s infinite", display: "inline-block" }}>
                      ■
                    </span>{" "}
                    Processing cryptographic handshake...
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 2 · Sign a swap */}
        <div style={{ marginTop: "40px" }} className="hardware-boot stagger-4">
          <h3 style={{ margin: 0 }}>2 · Sign a swap (Private Uniswap v4 Pool)</h3>
          <p style={{ color: "var(--mut)", fontSize: "13px", marginTop: "6px" }}>
            The hook requires signed EIP-712 machine authorization. The swap executes through HephRouter
            with Talos daily spend policies enforced on-chain.
          </p>

          {lang === "ts" && (
            <TerminalBlock
              title="TYPESCRIPT // MACHINE SWAP CALL"
              langTag="TS CLIENT"
              promptSymbol="> "
              code={`const m = await Forge.load();
await m.swap({ from: "REWARD", to: "USDG", amount: "25" });  // hookData signed, router-only`}
            />
          )}
          {lang === "py" && (
            <TerminalBlock
              title="PYTHON // SWAP EXECUTION"
              langTag="PYTHON 3"
              promptSymbol=">>> "
              code={`m = Forge.load()
m.swap(from_="REWARD", to="USDG", amount="25")`}
            />
          )}
          {lang === "ros" && (
            <TerminalBlock
              title="ROS2 SERVICE CALL // HEPH SWAP SERVICE"
              langTag="ROS2 CLI"
              promptSymbol="$ "
              code={`ros2 service call /heph/swap_revenue heph_forge_interfaces/srv/SwapRevenue "{token_in: '0x...', amount_in: 25000000, min_amount_out: 24000000}"`}
            />
          )}
        </div>

        {/* 3 · Pay through Facilitator */}
        <div style={{ marginTop: "40px" }} className="hardware-boot stagger-5">
          <h3 style={{ margin: 0 }}>3 · Pay through the Facilitator (HTTP 402 Autonomous Machine Pay)</h3>
          <p style={{ color: "var(--mut)", fontSize: "13px", marginTop: "6px" }}>
            Autonomous machine-to-machine micropayments via HTTP 402. Gas is sponsored by the Paymaster and deducted
            directly in USDG credit without requiring native ETH on the machine.
          </p>

          <div style={{ marginBottom: "12px", marginTop: "16px" }}>
            <TerminalBlock
              title="SHELL // FORGE PAY CLI (HTTP 402 HANDSHAKE)"
              langTag="CLI"
              promptSymbol="$ "
              code="npx @heph/forge-sdk pay https://dock-07.example/charge --max-usdg 6.2 --json"
            />
          </div>

          {lang === "ts" && (
            <TerminalBlock
              title="TYPESCRIPT // HTTP 402 PAY PROTOCOL"
              langTag="TS CLIENT"
              promptSymbol="> "
              code={`const receipt = await m.pay402({ url: "https://dock-07.example/charge", maxUsdg: 6.2 }); // Automated 402 negotiation, signed intent & settle`}
            />
          )}
          {lang === "py" && (
            <TerminalBlock
              title="PYTHON // HTTP 402 FACILITATOR CALL"
              langTag="PYTHON 3"
              promptSymbol=">>> "
              code={`receipt = m.pay402(url="https://dock-07.example/charge", max_usdg=6.2)`}
            />
          )}
          {lang === "ros" && (
            <TerminalBlock
              title="ROS2 SERVICE CALL // HEPH PAY SERVICE"
              langTag="ROS2 CLI"
              promptSymbol="$ "
              code={`ros2 service call /heph/pay_service heph_forge_interfaces/srv/PayService "{url: 'https://dock-07.example/charge', max_amount: 6200000, resource_id: 'dock-07'}"`}
            />
          )}
        </div>

        {/* 4 · Fleet Pro Dashboard (Brief § Definition of Done) */}
        <div style={{ marginTop: "40px" }} className="hardware-boot stagger-6">
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" }}>
            <span className="cap">OPERATOR INTERFACE</span>
            <span
              style={{
                fontSize: "9px",
                fontWeight: 800,
                padding: "2px 6px",
                background: "rgba(255, 90, 31, 0.12)",
                border: "1px solid var(--hot)",
                color: "var(--hot)",
                fontFamily: "var(--m)",
                letterSpacing: "0.06em",
              }}
            >
              FLEET PRO BETA
            </span>
          </div>
          <h3 style={{ margin: 0 }}>4 · Fleet Pro Dashboard (Fleet Governance &amp; Talos Policy)</h3>
          <p style={{ color: "var(--mut)", fontSize: "13px", marginTop: "6px", lineHeight: "1.6" }}>
            Fleet Pro is the operator workstation at <code>/fleet</code> designed for physical AI managers
            (robot fleets, EV charging stations, autonomous drones). It allows human operators to monitor
            telemetry, configure on-chain spending limits, and execute emergency kill switches without using the CLI.
          </p>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: "12px",
              marginTop: "16px",
              marginBottom: "16px",
            }}
          >
            <div className="card" style={{ padding: "14px", border: "1px solid var(--ln)" }}>
              <b style={{ color: "var(--ink)", fontSize: "12px", display: "block" }}>
                ■ TALOS SPEND POLICY
              </b>
              <p style={{ color: "var(--mut)", fontSize: "11px", margin: "4px 0 0", lineHeight: "1.4" }}>
                Set on-chain daily outflow caps (<code>dailyUsdgOutCap</code>) and per-swap limits
                (<code>maxUsdgOutPerSwap</code>) enforced by Uniswap v4 Hook.
              </p>
            </div>
            <div className="card" style={{ padding: "14px", border: "1px solid var(--ln)" }}>
              <b style={{ color: "#ff4d4f", fontSize: "12px", display: "block" }}>
                ■ EMERGENCY KILL SWITCH
              </b>
              <p style={{ color: "var(--mut)", fontSize: "11px", margin: "4px 0 0", lineHeight: "1.4" }}>
                Instant single-device freeze or fleet-wide emergency stop (requiring typing <code>FREEZE</code>).
                All outgoing settlements immediately halt.
              </p>
            </div>
            <div className="card" style={{ padding: "14px", border: "1px solid var(--ln)" }}>
              <b style={{ color: "var(--hot)", fontSize: "12px", display: "block" }}>
                ■ AUDIT &amp; MULTISIG
              </b>
              <p style={{ color: "var(--mut)", fontSize: "11px", margin: "4px 0 0", lineHeight: "1.4" }}>
                RFC 4180 cryptographic CSV export for accounting, and native Safe{`{Wallet}`} multisig governance
                for enterprise fleet signers.
              </p>
            </div>
          </div>

          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginTop: "12px" }}>
            <Link href="/fleet" className="btn hot" style={{ fontSize: "12px", padding: "8px 16px" }}>
              Open Fleet Pro Dashboard &rarr;
            </Link>
            <Link href="/fleet/settings" className="btn ghost" style={{ fontSize: "12px", padding: "8px 16px" }}>
              Configure Alerts &amp; Settings &rarr;
            </Link>
          </div>
        </div>

        {/* 5 · Sentinel (Autonomous Kill Switch & Guardian Engine) */}
        <div style={{ marginTop: "40px" }} className="hardware-boot stagger-6">
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" }}>
            <span className="cap">HEPH v1.5 SAFETY LAYER</span>
            <span
              style={{
                fontSize: "9px",
                fontWeight: 800,
                padding: "2px 6px",
                background: "rgba(34, 197, 94, 0.12)",
                border: "1px solid #22c55e",
                color: "#22c55e",
                fontFamily: "var(--m)",
                letterSpacing: "0.06em",
              }}
            >
              AUTONOMOUS GUARDIAN
            </span>
          </div>
          <h3 style={{ margin: 0 }}>5 · Sentinel (Autonomous Kill Switch &amp; Dual-Layer Defense)</h3>
          <p style={{ color: "var(--mut)", fontSize: "13px", marginTop: "6px", lineHeight: "1.6" }}>
            Sentinel is an autonomous watchdog engine that continuously monitors physical robot telemetry, payment velocity,
            and settlement health. When an anomaly is detected, Sentinel engages an automated emergency kill switch without human lag.
          </p>

          {/* Dual-Layer Architecture Grid */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
              gap: "12px",
              marginTop: "16px",
              marginBottom: "16px",
            }}
          >
            <div className="card" style={{ padding: "16px", border: "1px solid var(--ln)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "6px" }}>
                <span className="terminal-led active" />
                <b style={{ color: "var(--ink)", fontSize: "12px" }}>FAST LAYER (&lt; 100ms)</b>
              </div>
              <p style={{ color: "var(--mut)", fontSize: "11px", margin: 0, lineHeight: "1.5" }}>
                Off-chain in-memory <code>SENTINEL_HOLD</code> state. Immediately intercepts HTTP 402 pre-checks and rejects payment
                intents before signatures can be broadcast or funds moved.
              </p>
            </div>
            <div className="card" style={{ padding: "16px", border: "1px solid var(--ln)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "6px" }}>
                <span className="terminal-led danger" />
                <b style={{ color: "#ff4d4f", fontSize: "12px" }}>FINAL LAYER (&lt; 2s ON-CHAIN)</b>
              </div>
              <p style={{ color: "var(--mut)", fontSize: "11px", margin: 0, lineHeight: "1.5" }}>
                Calls <code>SentinelGuardianModule.freezeMachine()</code> on Robinhood Chain. An immutable on-chain freeze that
                causes the Uniswap v4 Hook to revert all swap intents.
              </p>
            </div>
          </div>

          {/* 5+1 Deterministic Rules Summary */}
          <div
            className="card"
            style={{
              padding: "16px",
              backgroundColor: "var(--bg-card)",
              border: "1px solid var(--ln)",
              marginBottom: "16px",
            }}
          >
            <div className="cap" style={{ marginBottom: "8px" }}>
              5+1 DETERMINISTIC DETECTION RULES
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "10px" }}>
              <div style={{ fontSize: "11px", fontFamily: "var(--m)" }}>
                <span style={{ color: "#ff4d4f", fontWeight: 700 }}>■ RATE_SPIKE:</span>
                <div style={{ color: "var(--dim)", marginTop: "2px" }}>&gt; 10 payment attempts in 60s window.</div>
              </div>
              <div style={{ fontSize: "11px", fontFamily: "var(--m)" }}>
                <span style={{ color: "#ff4d4f", fontWeight: 700 }}>■ REPEATED_REJECTS:</span>
                <div style={{ color: "var(--dim)", marginTop: "2px" }}>&ge; 3 consecutive failures in 10m.</div>
              </div>
              <div style={{ fontSize: "11px", fontFamily: "var(--m)" }}>
                <span style={{ color: "var(--hot)", fontWeight: 700 }}>■ NEW_COUNTERPARTY:</span>
                <div style={{ color: "var(--dim)", marginTop: "2px" }}>&gt; $5.00 USDG to unverified merchant (alert).</div>
              </div>
              <div style={{ fontSize: "11px", fontFamily: "var(--m)" }}>
                <span style={{ color: "#ff4d4f", fontWeight: 700 }}>■ CAP_VELOCITY:</span>
                <div style={{ color: "var(--dim)", marginTop: "2px" }}>&gt; 80% daily cap spent within 60m.</div>
              </div>
              <div style={{ fontSize: "11px", fontFamily: "var(--m)" }}>
                <span style={{ color: "var(--mut)", fontWeight: 700 }}>■ OFF_HOURS:</span>
                <div style={{ color: "var(--dim)", marginTop: "2px" }}>Night spend outside 08:00-20:00 UTC (opt-in).</div>
              </div>
              <div style={{ fontSize: "11px", fontFamily: "var(--m)" }}>
                <span style={{ color: "#eab308", fontWeight: 700 }}>■ USDG_DEPEG:</span>
                <div style={{ color: "var(--dim)", marginTop: "2px" }}>Oracle price &lt; $0.98 USD (pending feed).</div>
              </div>
            </div>
          </div>

          {/* Transparent Contract Architecture & Liability Warning */}
          <div
            className="panel"
            style={{
              borderLeft: "3px solid var(--hot)",
              backgroundColor: "rgba(255, 90, 31, 0.06)",
              padding: "16px",
              fontFamily: "var(--m)",
              fontSize: "12px",
              lineHeight: "1.6",
            }}
          >
            <div style={{ color: "var(--hot)", fontWeight: 700, marginBottom: "4px" }}>
              CRITICAL LIABILITY BOUNDARY &amp; GUARDIAN PERMISSIONS
            </div>
            <p style={{ margin: "0 0 8px 0", color: "var(--ink)" }}>
              <b>Sentinel is an additional safety layer, not a guarantee. On-chain Talos limits remain the absolute maximum loss boundary.</b>
            </p>
            <div style={{ color: "var(--mut)", fontSize: "11px" }}>
              • <b>Pure Opt-In:</b> Sentinel is non-custodial and strictly opt-in. An operator must explicitly call <code>setGuardian</code> and <code>setMachineGuarded</code> / <code>setFleetGuarded</code>.<br />
              • <b>Freeze-Only Authority:</b> Sentinel can only freeze. It can <i>never</i> unfreeze, change spend limits, or move funds.<br />
              • <b>Cooldown Protection:</b> When an operator unfreezes a machine, Sentinel activates a 15-minute suppression cooldown to allow normal re-calibration.
            </div>
            <div style={{ marginTop: "12px", paddingTop: "12px", borderTop: "1px solid rgba(255, 90, 31, 0.2)" }}>
              <div style={{ color: "var(--hot)", fontWeight: 700, fontSize: "11px", marginBottom: "4px" }}>
                SENTINEL GUARDIAN KEY &amp; KMS/HSM TRANSPARENCY
              </div>
              <p style={{ margin: "0 0 6px 0", color: "var(--dim)", fontSize: "11px" }}>
                The Sentinel Guardian key is isolated in a Hardware Security Module (AWS KMS / GCP KMS) and never stored in environment variables.
                The guardian module is publicly viewable on Robinhood Chain:
              </p>
              <code style={{ display: "inline-block", fontSize: "12px", color: "var(--ink)", background: "var(--bg-card)", border: "1px solid var(--ln-strong)", padding: "6px 10px" }}>
                SentinelGuardianModule:{" "}
                <a
                  href={`${getExplorerBaseUrl(4663)}/address/${SENTINEL_MODULE_ADDRESS}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: "var(--hot)", textDecoration: "underline", wordBreak: "break-all" }}
                >
                  {SENTINEL_MODULE_ADDRESS}
                </a>
              </code>
            </div>
          </div>
        </div>

        {/* Key Security Architecture Card */}
        <div
          className="card hardware-boot stagger-6"
          style={{
            marginTop: "48px",
            maxWidth: "780px",
            borderLeft: "3px solid var(--hot)",
            position: "relative",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "8px",
              marginBottom: "8px",
            }}
          >
            <div className="cap">KEY SECURITY &amp; TPM PROTOCOL</div>
            <span
              className="badge ok"
              style={{ fontSize: "9px", letterSpacing: "0.08em" }}
            >
              NON-EXPORTABLE HARDWARE LEVEL 3
            </span>
          </div>

          <b style={{ display: "block", fontSize: "16px", color: "var(--ink)" }}>
            Non-exportable TPM / Secure Element Session Keys
          </b>
          <p style={{ marginTop: "10px", color: "var(--mut)", lineHeight: "1.65", fontSize: "13px" }}>
            Whoever holds a machine private key can impersonate that machine. In HEPH, keys live
            strictly inside the physical hardware secure element or TPM chip, never in a plain
            file or exposed on-chain.
          </p>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
              gap: "12px",
              marginTop: "16px",
              paddingTop: "16px",
              borderTop: "1px solid var(--ln)",
            }}
          >
            <div style={{ fontSize: "11px", fontFamily: "var(--m)" }}>
              <span style={{ color: "var(--hot)", fontWeight: 700 }}>■ TALOS POLICY:</span>
              <div style={{ color: "var(--dim)", marginTop: "2px" }}>
                Strict on-chain daily USDG spend caps per device.
              </div>
            </div>
            <div style={{ fontSize: "11px", fontFamily: "var(--m)" }}>
              <span style={{ color: "var(--ok)", fontWeight: 700 }}>■ KILL SWITCH:</span>
              <div style={{ color: "var(--dim)", marginTop: "2px" }}>
                Operator can freeze or revoke session keys instantly.
              </div>
            </div>
            <div style={{ fontSize: "11px", fontFamily: "var(--m)" }}>
              <span style={{ color: "var(--ink)", fontWeight: 700 }}>■ PAYMASTER RAIL:</span>
              <div style={{ color: "var(--dim)", marginTop: "2px" }}>
                Gas sponsored by Paymaster; billed in USDG quota.
              </div>
            </div>
          </div>
        </div>

        {/* 7 · Anamnesis Verifiable Memory Layer */}
        <div
          className="card"
          style={{
            marginTop: "16px",
            borderColor: "var(--hot)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
            <div>
              <span className="badge" style={{ borderColor: "var(--hot)", color: "var(--hot)", fontSize: "9px" }}>
                HEPH v1.6 · ANAMNESIS
              </span>
              <h3 style={{ margin: "8px 0 4px" }}>7 &middot; Anamnesis (Verifiable Machine Memory)</h3>
              <p style={{ margin: 0, color: "var(--mut)", fontSize: "13px", maxWidth: "68ch" }}>
                Tamper-evident hash-chained action history anchored hourly on Robinhood Chain via{" "}
                <code>AnamnesisAnchor</code> (&le;60s on freezes) and verifiable offline with{" "}
                <code>@heph/anamnesis</code>.
              </p>
            </div>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <Link href="/docs/anamnesis" className="btn">
                READ ANAMNESIS DOCS →
              </Link>
              <Link href="/anamnesis" className="btn ghost">
                OPEN PORTAL ↗
              </Link>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
