import type { CSSProperties, ReactNode } from "react";
import { getExplorerBaseUrl } from "@heph/shared/chains";
import { OFFROUTER_CONFIG, OFFROUTER_RECEIPT_LABEL } from "@heph/shared/config/offrouter";
import {
  CHANGES_FROM_BRIEF,
  evidenceProgress,
  limitations,
  PROGRESS_LABEL,
  type OffRouterEvidence,
  type Progress,
  type Scenario,
} from "@/lib/offrouter-evidence";

const EXPLORER = getExplorerBaseUrl(OFFROUTER_CONFIG.chainId);

const mono: CSSProperties = { fontFamily: "var(--m)", overflowWrap: "anywhere" };
const cardStyle: CSSProperties = {
  background: "var(--bg-card)",
  borderColor: "var(--card-border)",
  boxShadow: "var(--card-shadow)",
};
const smallLabel: CSSProperties = {
  ...mono,
  fontSize: 11,
  color: "var(--dim)",
  marginBottom: 4,
};
const grid = (min: number, gap = 20): CSSProperties => ({
  display: "grid",
  gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`,
  gap,
});

/** The badge colours follow the run's progress: orange until it ran, green only when done. */
const BADGE: Record<Progress, { color: string; background: string; border: string }> = {
  not_run: {
    color: "var(--hot)",
    background: "rgba(255, 90, 31, 0.08)",
    border: "rgba(255, 90, 31, 0.3)",
  },
  in_progress: {
    color: "var(--hot)",
    background: "rgba(255, 90, 31, 0.08)",
    border: "rgba(255, 90, 31, 0.3)",
  },
  issues: {
    color: "var(--bad)",
    background: "rgba(255, 77, 79, 0.08)",
    border: "rgba(255, 77, 79, 0.3)",
  },
  completed: {
    color: "var(--ok)",
    background: "rgba(21, 128, 61, 0.08)",
    border: "rgba(21, 128, 61, 0.3)",
  },
};

function Explorer({ kind, value }: { kind: "tx" | "address"; value: string }) {
  return (
    <a
      href={`${EXPLORER}/${kind}/${value}`}
      target="_blank"
      rel="noopener noreferrer"
      style={{ ...mono, fontSize: 13, color: "var(--hot)", textDecoration: "underline" }}
    >
      {value.slice(0, 10)}…{value.slice(-8)}
    </a>
  );
}

function Label({ children }: { children: ReactNode }) {
  return (
    <div className="cap" style={{ marginBottom: 14 }}>
      {children}
    </div>
  );
}

function StatusPill({ status }: { status: Scenario["status"] }) {
  const color =
    status === "passed" ? "var(--ok)" : status === "failed" ? "var(--bad)" : "var(--mut)";
  return (
    <span
      style={{
        ...mono,
        fontSize: 10,
        fontWeight: 700,
        letterSpacing: "0.06em",
        padding: "2px 6px",
        color,
        border: `1px solid ${status === "not_run" ? "var(--ln)" : color}`,
        background: "var(--bg-panel)",
        whiteSpace: "nowrap",
        textTransform: "uppercase",
      }}
    >
      {status === "not_run" ? "not run" : status}
    </span>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "space-between",
        gap: "4px 16px",
        padding: "6px 0",
        borderTop: "1px solid var(--ln)",
      }}
    >
      <span style={{ ...mono, fontSize: 12, color: "var(--mut)" }}>{label}</span>
      <span style={{ ...mono, fontSize: 12, color: "var(--ink)", textAlign: "right" }}>
        {children}
      </span>
    </div>
  );
}

function List({ items }: { items: string[] }) {
  return (
    <ul
      style={{
        ...mono,
        fontSize: 12,
        color: "var(--ink)",
        lineHeight: 1.8,
        paddingLeft: 18,
        margin: 0,
      }}
    >
      {items.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

const answer = (value: boolean | null) =>
  value === true ? "yes" : value === false ? "no" : "not recorded";

export function OffRouterProofView({ evidence }: { evidence: OffRouterEvidence }) {
  const { progress, passed, required } = evidenceProgress(evidence.scenarios);
  const { receipt, freeze } = evidence;
  const seconds = freeze
    ? (Date.parse(freeze.firstRefusedAt) - Date.parse(freeze.frozenAt)) / 1000
    : null;
  const badge = BADGE[progress];

  return (
    <main id="v-offrouter-proof" className="view on">
      <div className="wrap page" style={{ maxWidth: 1120 }}>
        {/* 1. Header and badges */}
        <div style={{ marginBottom: 28 }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 8,
              marginBottom: 14,
            }}
          >
            <span
              style={{
                ...mono,
                fontSize: 11,
                letterSpacing: "0.08em",
                fontWeight: 700,
                padding: "3px 10px",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                color: badge.color,
                background: badge.background,
                border: `1px solid ${badge.border}`,
              }}
            >
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: badge.color }} />
              OFFROUTER → LIVE TRIAL · {PROGRESS_LABEL[progress]}
            </span>
            <span
              style={{
                ...mono,
                fontSize: 11,
                letterSpacing: "0.06em",
                padding: "3px 10px",
                color: "var(--mut)",
                background: "var(--bg-card)",
                border: "1px solid var(--ln)",
              }}
            >
              ROBINHOOD MAINNET {OFFROUTER_CONFIG.chainId}
            </span>
            {evidence.account && (
              <span
                style={{
                  ...mono,
                  fontSize: 11,
                  letterSpacing: "0.06em",
                  padding: "3px 10px",
                  color: "var(--mut)",
                  background: "var(--bg-card)",
                  border: "1px solid var(--ln)",
                }}
              >
                MACHINE: {evidence.account.slice(0, 6)}…{evidence.account.slice(-4)}
              </span>
            )}
          </div>

          <h1
            style={{
              fontFamily: "var(--d)",
              fontSize: "clamp(38px, 6vw, 68px)",
              lineHeight: 0.95,
              fontWeight: 900,
              letterSpacing: "-0.01em",
              textTransform: "uppercase",
              color: "var(--ink)",
              margin: "0 0 16px",
            }}
          >
            A robot that buys private AI
          </h1>

          <p
            className="lead"
            style={{
              ...mono,
              fontSize: "clamp(14px, 1.6vw, 17px)",
              color: "var(--mut)",
              margin: 0,
              maxWidth: 800,
            }}
          >
            A machine account pays for private inference in USDG,{" "}
            <strong style={{ color: "var(--hot)" }}>within limits its own account enforces</strong>,
            and <strong style={{ color: "var(--ink)" }}>loses access when frozen</strong>.{" "}
            {progress === "not_run"
              ? "No mainnet run has happened; evidence appears here once it exists."
              : `${passed} of ${required} required scenarios passed.`}
          </p>
        </div>

        {/* 2. Who is involved */}
        <section style={{ marginBottom: 36 }}>
          <Label>WHO IS INVOLVED</Label>
          <div style={grid(260, 14)}>
            {[
              [
                "Machine account",
                evidence.account ? (
                  <Explorer key="a" kind="address" value={evidence.account} />
                ) : (
                  "not deployed yet"
                ),
              ],
              ["Machine ID", evidence.machineId ?? "not registered yet"],
              [
                "OffRouter payment address",
                <Explorer key="t" kind="address" value={OFFROUTER_CONFIG.treasury} />,
              ],
            ].map(([label, value]) => (
              <div
                key={String(label)}
                className="card"
                style={{ padding: "16px 20px", ...cardStyle }}
              >
                <div style={smallLabel}>{label}</div>
                <div style={{ ...mono, fontSize: 13, color: "var(--ink)" }}>{value}</div>
              </div>
            ))}
          </div>
        </section>

        {/* 3. Scenarios */}
        <section style={{ marginBottom: 36 }}>
          <Label>
            TEST SCENARIOS · {passed} OF {required} REQUIRED PASSED
          </Label>
          <div style={grid(320, 20)}>
            {evidence.scenarios.map((scenario) => (
              <div
                key={scenario.id}
                className="card"
                style={{ padding: "20px 24px", ...cardStyle }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                    marginBottom: 10,
                  }}
                >
                  <span
                    style={{
                      ...mono,
                      fontSize: 11,
                      letterSpacing: "0.08em",
                      fontWeight: 700,
                      color: "var(--hot)",
                    }}
                  >
                    {scenario.id}
                    {scenario.optional ? " · OPTIONAL" : ""}
                  </span>
                  <StatusPill status={scenario.status} />
                </div>
                <h3
                  style={{ fontSize: 16, fontWeight: 700, color: "var(--ink)", margin: "0 0 6px" }}
                >
                  {scenario.title}
                </h3>
                <p style={{ fontSize: 13, lineHeight: 1.5, color: "var(--mut)", margin: 0 }}>
                  Expected: {scenario.expected}
                </p>
                {scenario.note && (
                  <p
                    style={{
                      fontSize: 13,
                      lineHeight: 1.5,
                      color: "var(--mut)",
                      margin: "8px 0 0",
                    }}
                  >
                    {scenario.note}
                  </p>
                )}
                {scenario.observed && (
                  <p
                    style={{
                      fontSize: 13,
                      lineHeight: 1.5,
                      color: "var(--ink)",
                      margin: "8px 0 0",
                    }}
                  >
                    Observed: {scenario.observed}
                  </p>
                )}
                {scenario.txHash && (
                  <div style={{ marginTop: 10 }}>
                    <Explorer kind="tx" value={scenario.txHash} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* 4. Receipt and freeze */}
        <section style={{ marginBottom: 36 }}>
          <Label>RECEIPT AND FREEZE</Label>
          <div style={grid(320, 20)}>
            <div className="card" style={{ padding: "24px 28px", ...cardStyle }}>
              <div
                style={{
                  ...mono,
                  fontSize: 11,
                  letterSpacing: "0.08em",
                  fontWeight: 700,
                  color: "var(--hot)",
                  marginBottom: 12,
                }}
              >
                SIGNED RECEIPT
              </div>
              <h3 style={{ fontSize: 18, fontWeight: 700, color: "var(--ink)", margin: "0 0 8px" }}>
                What the enclave signed
              </h3>
              <p style={{ fontSize: 13, color: "var(--mut)", lineHeight: 1.5, marginBottom: 16 }}>
                {OFFROUTER_RECEIPT_LABEL}
              </p>
              {receipt ? (
                <>
                  <Fact label="Receipt">
                    <a
                      href={`${OFFROUTER_CONFIG.baseUrl}/v1/private/receipts/${receipt.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "var(--hot)", textDecoration: "underline" }}
                    >
                      {receipt.id}
                    </a>
                  </Fact>
                  <Fact label="Model">{receipt.model}</Fact>
                  <Fact label="Served (UTC)">
                    {new Date(receipt.servedAt * 1000).toISOString()}
                  </Fact>
                  <Fact label="Receipt hash">{receipt.receiptHash}</Fact>
                  <Fact label="Enclave signing key">{receipt.signer}</Fact>
                  <Fact label="Signature valid">{answer(receipt.signatureValid)}</Fact>
                  <Fact label="Altered copy rejected">{answer(receipt.alteredRejected)}</Fact>
                  <Fact label="Matches the question">{answer(receipt.requestMatches)}</Fact>
                  <Fact label="Matches the answer">{answer(receipt.responseMatches)}</Fact>
                  {receipt.requestHash && <Fact label="Request hash">{receipt.requestHash}</Fact>}
                  {receipt.responseHash && (
                    <Fact label="Response hash">{receipt.responseHash}</Fact>
                  )}
                </>
              ) : (
                <p style={{ ...mono, fontSize: 12, color: "var(--dim)", margin: 0 }}>
                  No mainnet receipt yet.
                </p>
              )}
            </div>

            <div className="card" style={{ padding: "24px 28px", ...cardStyle }}>
              <div
                style={{
                  ...mono,
                  fontSize: 11,
                  letterSpacing: "0.08em",
                  fontWeight: 700,
                  color: "var(--hot)",
                  marginBottom: 12,
                }}
              >
                KILL SWITCH
              </div>
              <h3 style={{ fontSize: 18, fontWeight: 700, color: "var(--ink)", margin: "0 0 8px" }}>
                Freeze to refusal
              </h3>
              <p style={{ fontSize: 13, color: "var(--mut)", lineHeight: 1.5, marginBottom: 16 }}>
                When the operator freezes the machine, its OffRouter key is paused and the next call
                is refused. Only the operator resumes it.
              </p>
              {freeze ? (
                <>
                  <Fact label="Freeze transaction">
                    <Explorer kind="tx" value={freeze.txHash} />
                  </Fact>
                  <Fact label="Frozen (UTC)">{freeze.frozenAt}</Fact>
                  <Fact label="First refused call (UTC)">{freeze.firstRefusedAt}</Fact>
                  <Fact label="Between the two">{seconds} s</Fact>
                </>
              ) : (
                <p style={{ ...mono, fontSize: 12, color: "var(--dim)", margin: 0 }}>
                  Not measured yet.
                </p>
              )}
            </div>
          </div>
        </section>

        {/* 5. Limits of the claim */}
        <section style={{ marginBottom: 36 }}>
          <Label>WHAT THIS SHOWS AND DOES NOT SHOW</Label>
          <div style={grid(320, 20)}>
            <div className="card" style={{ padding: "24px 28px", ...cardStyle }}>
              <h3
                style={{ fontSize: 18, fontWeight: 700, color: "var(--ink)", margin: "0 0 12px" }}
              >
                What this does not prove
              </h3>
              <List items={limitations(evidence)} />
            </div>
            <div className="card" style={{ padding: "24px 28px", ...cardStyle }}>
              <h3
                style={{ fontSize: 18, fontWeight: 700, color: "var(--ink)", margin: "0 0 12px" }}
              >
                Changes from the brief
              </h3>
              <List items={CHANGES_FROM_BRIEF} />
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
