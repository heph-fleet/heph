"use client";

import { useState, useMemo } from "react";
import { getActiveChain } from "@heph/shared/chains";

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
              v1.2.0 · HARDWARE TPM DRIVER
            </span>
          </div>
          <div className="terminal-status-right">
            <span style={{ color: "var(--dim)", fontSize: "11px" }}>
              TARGET: TS · PYTHON · ROS2
            </span>
          </div>
        </div>

        <span className="cap hardware-boot stagger-1">DEVELOPER REFERENCE · FORGE SDK</span>
        <h2 className="hardware-boot stagger-1">
          Forge <span className="hot">Docs</span>
        </h2>
        <p className="lead hardware-boot stagger-2">
          From a new device to a machine with a wallet in one command, then sign swaps and pay over
          HTTP 402.
        </p>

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
                <TerminalBlock
                  title="SHELL // FORGE-CLI INITIALIZATION"
                  langTag="NPM / BUN"
                  promptSymbol="$ "
                  code="npx heph-forge init          # creates key in secure element/TPM, registers identity"
                />
              )}
              {lang === "py" && (
                <TerminalBlock
                  title="SHELL // PYTHON PACKAGE & INIT"
                  langTag="PIP"
                  promptSymbol="$ "
                  code="pip install heph-forge && heph-forge init"
                />
              )}
              {lang === "ros" && (
                <TerminalBlock
                  title="ROS2 NODE // INITIALIZATION WORKSPACE"
                  langTag="ROS2 HUMBLE"
                  promptSymbol="$ "
                  code="ros2 run heph_forge init"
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
                  $ {lang === "ts" ? "npx heph-forge init" : lang === "py" ? "heph-forge init" : "ros2 run heph_forge init"}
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
              code={`ros2 service call /heph/swap heph_msgs/Swap "{from: REWARD, to: USDG, amount: 25}"`}
            />
          )}
        </div>

        {/* 3 · Pay through Facilitator */}
        <div style={{ marginTop: "40px" }} className="hardware-boot stagger-5">
          <h3 style={{ margin: 0 }}>3 · Pay through the Facilitator (HTTP 402)</h3>
          <p style={{ color: "var(--mut)", fontSize: "13px", marginTop: "6px" }}>
            Autonomous machine-to-machine micropayments. Gas is sponsored by the Paymaster and deducted
            directly in USDG credit without requiring ETH balance on the machine.
          </p>

          {lang === "ts" && (
            <TerminalBlock
              title="TYPESCRIPT // HTTP 402 PAY PROTOCOL"
              langTag="TS CLIENT"
              promptSymbol="> "
              code={`await m.pay({ url: "https://dock-07.example/charge", maxAmount: 6_200_000n, facilitatorUrl, merchantAddress });  // HTTP 402 flow; status "settled" only after the Facilitator confirms`}
            />
          )}
          {lang === "py" && (
            <TerminalBlock
              title="PYTHON // HTTP 402 FACILITATOR CALL"
              langTag="PYTHON 3"
              promptSymbol=">>> "
              code={`m.pay(url="https://dock-07.example/charge", max_amount=6_200_000, facilitator_url=facilitator_url, merchant_address=merchant)`}
            />
          )}
          {lang === "ros" && (
            <TerminalBlock
              title="ROS2 SERVICE CALL // HEPH PAY SERVICE"
              langTag="ROS2 CLI"
              promptSymbol="$ "
              code={`ros2 service call /heph/pay heph_msgs/Pay "{url: 'https://dock-07.example/charge', amount: 6.2}"`}
            />
          )}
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
      </div>
    </main>
  );
}
