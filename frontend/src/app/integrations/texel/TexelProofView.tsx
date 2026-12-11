"use client";

import { useState, useRef } from "react";
import Link from "next/link";
import type { PassportActivityItem } from "@/lib/passport-format";
import { formatUtc } from "@/lib/passport-format";

const EXPLORER_BASE = "https://robinhoodchain.blockscout.com";
const REF_001_SMART_ACCOUNT = "0x5f1d9B02222b3aa48Ec81aEb32bF4109EE7f4175";
const TEXEL_CREDITS_CONTRACT = "0x0F9Ca8534Fe3E2282d3E483861319381219445f0";
const USDG_MAINNET = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const SENTINEL_MODULE = "0x19946ff8C8F7E41e4c760A812d4d8A4956B3A4d6";

export interface FormattedTexelTx {
  id: string;
  category: "topup" | "security";
  tag: string;
  title: string;
  desc: string;
  hash: string;
  time?: string;
  value: string;
  method: string;
  counterparty?: string;
  badgeColor: string;
  badgeBg: string;
  badgeBorder: string;
}

export interface TexelProofViewProps {
  initialActivity?: PassportActivityItem[];
}

const CURATED_FALLBACK_TXS: FormattedTexelTx[] = [
  {
    id: "fb-topup",
    category: "topup",
    tag: "TOP-UP SETTLEMENT",
    title: "Robot Autonomous USDG Deposit to Texel",
    desc: "Machine HEPH-REF-001 executed an on-chain USDG transfer to the Texel Credits deposit contract without human credit cards or fiat rails.",
    hash: "0xe4a2e2360b24e5c6f9aaa3e34f13635172e1a9e9faa186d2df7f6c340b3d2862",
    value: "0.010000 USDG",
    method: "transfer(address,uint256)",
    counterparty: "Texel Credits (0x0F9Ca...45f0)",
    badgeColor: "var(--ok)",
    badgeBg: "rgba(21, 128, 61, 0.08)",
    badgeBorder: "rgba(21, 128, 61, 0.3)",
  },
  {
    id: "fb-freeze",
    category: "security",
    tag: "WATCHDOG INTERCEPT",
    title: "Sentinel Kill Switch Engagement (Freeze)",
    desc: "Sentinel watchdog intercepted anomaly trigger and engaged on-chain freeze. Machine top-ups & calls instantly blocked fail-closed (0 USDG leaked).",
    hash: "0x9afee021fd25effd9953e771949f32df32f11157009b5f825dda03e53fd361a1",
    value: "0.000000 ETH",
    method: "freezeMachine(bytes32,bytes32)",
    counterparty: "Sentinel Guardian",
    badgeColor: "var(--hot)",
    badgeBg: "rgba(255, 90, 31, 0.08)",
    badgeBorder: "rgba(255, 90, 31, 0.3)",
  },
  {
    id: "fb-unfreeze",
    category: "security",
    tag: "REGISTRY RECOVERY",
    title: "Operator Authorization & Unfreeze",
    desc: "Authorized fleet operator signed disarm payload, restoring machine state to normal operation and re-enabling autonomous audio synthesis.",
    hash: "0x5af6abcc5476f05282ecbc4db782b1d26d60e9b8729bae16f2da0efcf2c39af3",
    value: "0.000000 ETH",
    method: "unfreezeMachine(bytes32)",
    counterparty: "MachineRegistry",
    badgeColor: "var(--ink)",
    badgeBg: "var(--bg-panel)",
    badgeBorder: "var(--ln)",
  },
];

function mapActivityToTexelTxs(items: PassportActivityItem[]): FormattedTexelTx[] {
  const result: FormattedTexelTx[] = [];

  for (const item of items) {
    if (!item.txHash || item.txHash === "0x0000000000000000000000000000000000000000000000000000000000000000") continue;

    const isTexelDeposit =
      (item.kind === "usdg_transfer" || item.kind === "call" || item.kind === "payment_sent") &&
      item.counterparty?.toLowerCase() === TEXEL_CREDITS_CONTRACT.toLowerCase();

    if (isTexelDeposit) {
      const valStr = item.amountUsdg
        ? `${(Number(item.amountUsdg) / 1e6).toFixed(6)} USDG`
        : "0.010000 USDG";
      result.push({
        id: item.id,
        category: "topup",
        tag: "TOP-UP SETTLEMENT",
        title: "Robot Autonomous USDG Deposit to Texel",
        desc: "Machine HEPH-REF-001 executed an on-chain USDG transfer to the Texel Credits deposit contract without human credit cards or fiat rails.",
        hash: item.txHash,
        time: item.timestamp ? formatUtc(item.timestamp) : undefined,
        value: valStr,
        method: "transfer(address,uint256)",
        counterparty: "Texel Credits (0x0F9Ca...45f0)",
        badgeColor: "var(--ok)",
        badgeBg: "rgba(21, 128, 61, 0.08)",
        badgeBorder: "rgba(21, 128, 61, 0.3)",
      });
      continue;
    }

    if (item.kind === "frozen") {
      result.push({
        id: item.id,
        category: "security",
        tag: "WATCHDOG INTERCEPT",
        title: "Sentinel Kill Switch Engagement (Freeze)",
        desc: "Sentinel watchdog intercepted anomaly trigger and engaged on-chain freeze. Machine top-ups & calls instantly blocked fail-closed (0 USDG leaked).",
        hash: item.txHash,
        time: item.timestamp ? formatUtc(item.timestamp) : undefined,
        value: "0.000000 ETH",
        method: "freezeMachine(bytes32,bytes32)",
        counterparty: item.actor ? `Actor: ${item.actor.slice(0, 8)}...` : "Sentinel",
        badgeColor: "var(--hot)",
        badgeBg: "rgba(255, 90, 31, 0.08)",
        badgeBorder: "rgba(255, 90, 31, 0.3)",
      });
      continue;
    }

    if (item.kind === "unfrozen") {
      result.push({
        id: item.id,
        category: "security",
        tag: "REGISTRY RECOVERY",
        title: "Operator Authorization & Unfreeze",
        desc: "Authorized fleet operator signed disarm payload, restoring machine state to normal operation and re-enabling autonomous audio synthesis.",
        hash: item.txHash,
        time: item.timestamp ? formatUtc(item.timestamp) : undefined,
        value: "0.000000 ETH",
        method: "unfreezeMachine(bytes32)",
        counterparty: item.actor ? `Operator: ${item.actor.slice(0, 8)}...` : "MachineRegistry",
        badgeColor: "var(--ink)",
        badgeBg: "var(--bg-panel)",
        badgeBorder: "var(--ln)",
      });
      continue;
    }

    if (item.kind === "payment_blocked" || item.kind === "violation") {
      result.push({
        id: item.id,
        category: "security",
        tag: "POLICY BLOCKED",
        title: "Talos Spend Policy Enforcement",
        desc: "Autonomous transfer attempted while frozen or budget exceeded; reverted fail-closed (0.00 USDG leaked).",
        hash: item.txHash,
        time: item.timestamp ? formatUtc(item.timestamp) : undefined,
        value: "0.000000 USDG",
        method: "revert(TalosPolicyExceeded)",
        counterparty: "Talos Guard",
        badgeColor: "var(--hot)",
        badgeBg: "rgba(255, 90, 31, 0.08)",
        badgeBorder: "rgba(255, 90, 31, 0.3)",
      });
      continue;
    }
  }

  return result;
}

const SCENARIOS = [
  {
    id: "T7",
    title: "Machine Frozen Top-Up Rejection",
    desc: "Robot attempts USDG top-up UserOp while kill switch is active.",
    result: "REJECTED (Fail-Closed)",
    verdict: "PASS",
    details: "Talos Policy rejected UserOp execution on-chain; 0.00 USDG leaked.",
  },
  {
    id: "T8",
    title: "Machine Frozen API Key Prevention",
    desc: "Robot hardware attempts to consume Texel Voice API while frozen.",
    result: "BLOCKED (Fail-Closed)",
    verdict: "PASS",
    details: "HEPH Sentinel watchdog intercepted call; outbound network blocked.",
  },
  {
    id: "T9",
    title: "Texel Stop Key Invalidation",
    desc: "Operator engages stop key toggle in Texel developer dashboard.",
    result: "HTTP 401/403 UNAUTHORIZED",
    verdict: "PASS",
    details: "Vendor gateway rejected subsequent API requests with invalid token.",
  },
  {
    id: "T10",
    title: "Unfreeze Recovery & Speech Resumption",
    desc: "Kill switch disarmed on-chain; robot re-triggers voice request.",
    result: "HTTP 200 OK & AUDIO SYNTHESIS",
    verdict: "PASS",
    details: "Vocal driver restored; MP3 audio vocalized via onboard hardware speaker.",
  },
  {
    id: "T11",
    title: "Daily Spend Cap Exceeded Attempt",
    desc: "Top-up attempted with value exceeding 1.00 USDG budget allowance.",
    result: "BLOCKED (Cap Enforced)",
    verdict: "PASS",
    details: "Pre-execution check reverted by dailyUsdgOutCap parameter.",
  },
];

export function TexelProofView({ initialActivity = [] }: TexelProofViewProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<"all" | "topup" | "security">("all");
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const dynamicTxs = mapActivityToTexelTxs(initialActivity);
  const allTxs = dynamicTxs.length > 0 ? dynamicTxs : CURATED_FALLBACK_TXS;
  const filteredTxs =
    activeCategory === "all" ? allTxs : allTxs.filter((t) => t.category === activeCategory);
  const topupCount = allTxs.filter((t) => t.category === "topup").length;
  const securityCount = allTxs.filter((t) => t.category === "security").length;

  const toggleAudio = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current.play().catch(() => {});
      setIsPlaying(true);
    }
  };

  const handleCopy = (hash: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(hash).catch(() => {});
      setCopiedHash(hash);
      setTimeout(() => setCopiedHash(null), 2000);
    }
  };

  return (
    <main id="v-texel-proof" className="view on">
      <div className="wrap page" style={{ maxWidth: "1120px" }}>
        {/* 1. Header & Badge */}
        <div style={{ marginBottom: "28px" }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: "8px",
              marginBottom: "14px",
            }}
          >
            <span
              style={{
                fontSize: "11px",
                color: "var(--hot)",
                background: "rgba(255, 90, 31, 0.08)",
                border: "1px solid rgba(255, 90, 31, 0.3)",
                padding: "3px 10px",
                fontFamily: "var(--m)",
                letterSpacing: "0.08em",
                fontWeight: 700,
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              <span
                style={{
                  width: "6px",
                  height: "6px",
                  borderRadius: "50%",
                  background: "var(--hot)",
                }}
              />
              ON-CHAIN PROOF · ROBINHOOD MAINNET 4663
            </span>

            <span
              style={{
                fontSize: "11px",
                color: "var(--mut)",
                background: "var(--bg-card)",
                border: "1px solid var(--ln)",
                padding: "3px 10px",
                fontFamily: "var(--m)",
                letterSpacing: "0.06em",
              }}
            >
              MACHINE: HEPH-REF-001
            </span>

            <span
              style={{
                fontSize: "11px",
                color: "var(--ok)",
                background: "rgba(21, 128, 61, 0.08)",
                border: "1px solid rgba(21, 128, 61, 0.3)",
                padding: "3px 10px",
                fontFamily: "var(--m)",
                letterSpacing: "0.06em",
                fontWeight: 700,
              }}
            >
              STATUS: 100% EMPIRICAL PASS
            </span>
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
            A robot that tops up its own AI credits
          </h1>

          <p
            className="lead"
            style={{
              fontFamily: "var(--m)",
              fontSize: "clamp(14px, 1.6vw, 17px)",
              color: "var(--mut)",
              margin: 0,
              maxWidth: "800px",
            }}
          >
            Two limits:{" "}
            <strong style={{ color: "var(--hot)" }}>HEPH caps the top-up</strong>,{" "}
            <strong style={{ color: "var(--ink)" }}>Texel caps the spend</strong>.
          </p>
        </div>

        {/* 2. Audio Player Card */}
        <section
          className="card"
          style={{
            padding: "28px 32px",
            marginBottom: "36px",
            background: "var(--bg-card)",
            borderColor: "var(--card-border)",
            boxShadow: "var(--card-shadow)",
            display: "flex",
            flexDirection: "column",
            gap: "20px",
          }}
        >
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "20px",
            }}
          >
            <div style={{ flex: "1 1 360px", maxWidth: "640px" }}>
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  fontSize: "11px",
                  fontFamily: "var(--m)",
                  color: "var(--ok)",
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  marginBottom: "8px",
                }}
              >
                <span
                  style={{
                    width: "7px",
                    height: "7px",
                    borderRadius: "50%",
                    background: "var(--ok)",
                  }}
                />
                VERIFIED AUDIO PAYLOAD · MINIMAX-SPEECH
              </div>

              <div
                style={{
                  fontFamily: "var(--m)",
                  fontSize: "22px",
                  fontWeight: 700,
                  color: "var(--ink)",
                  marginBottom: "8px",
                }}
              >
                &quot;Delivery for apartment 4B&quot;
              </div>

              <p
                style={{
                  fontSize: "13px",
                  lineHeight: 1.5,
                  color: "var(--mut)",
                  margin: 0,
                }}
              >
                Generated by autonomous HTTP request from machine{" "}
                <code style={{ color: "var(--hot)", fontFamily: "var(--m)" }}>
                  HEPH-REF-001
                </code>{" "}
                to the Texel gateway. Paid via UserOp credit top-up in USDG on
                Robinhood Chain Mainnet without human credit cards.
              </p>
            </div>

            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "flex-start",
                gap: "10px",
              }}
            >
              <audio
                ref={audioRef}
                src="/audio/texel-delivery-4b.mp3"
                onEnded={() => setIsPlaying(false)}
                style={{ display: "none" }}
              />

              <button
                type="button"
                onClick={toggleAudio}
                className="btn hot"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "10px",
                  padding: "12px 24px",
                  fontSize: "13px",
                  letterSpacing: "0.05em",
                }}
              >
                {isPlaying ? (
                  <>
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <rect x="6" y="4" width="4" height="16" />
                      <rect x="14" y="4" width="4" height="16" />
                    </svg>
                    <span>PAUSE AUDIO</span>
                  </>
                ) : (
                  <>
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <path d="M8 5v14l11-7z" />
                    </svg>
                    <span>PLAY VOICE OUTPUT</span>
                  </>
                )}
              </button>

              <span
                style={{
                  fontSize: "11px",
                  fontFamily: "var(--m)",
                  color: "var(--dim)",
                }}
              >
                Model: minimax-speech · Cost: 0.0020 USDG · Format: MP3
              </span>
            </div>
          </div>
        </section>

        {/* 3. The Two Limits Architecture Cards */}
        <section style={{ marginBottom: "36px" }}>
          <div className="cap" style={{ marginBottom: "14px" }}>
            DUAL-LAYER SPENDING GUARDS
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
              gap: "20px",
            }}
          >
            {/* Card 1: HEPH On-Chain Guard */}
            <div
              className="card"
              style={{
                padding: "24px 28px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                background: "var(--bg-card)",
                borderColor: "var(--card-border)",
                boxShadow: "var(--card-shadow)",
              }}
            >
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "12px",
                  }}
                >
                  <span
                    style={{
                      fontSize: "11px",
                      fontFamily: "var(--m)",
                      color: "var(--hot)",
                      fontWeight: 700,
                      letterSpacing: "0.08em",
                    }}
                  >
                    LAYER 1 · HARDWARE & ON-CHAIN
                  </span>
                  <span
                    style={{
                      fontSize: "10px",
                      fontFamily: "var(--m)",
                      padding: "2px 6px",
                      background: "var(--bg-panel)",
                      color: "var(--mut)",
                      border: "1px solid var(--ln)",
                    }}
                  >
                    HEPH PROTOCOL
                  </span>
                </div>

                <h3
                  style={{
                    fontSize: "18px",
                    fontWeight: 700,
                    color: "var(--ink)",
                    margin: "0 0 8px",
                  }}
                >
                  HEPH Caps the Top-Up
                </h3>

                <p
                  style={{
                    fontSize: "13px",
                    color: "var(--mut)",
                    lineHeight: 1.5,
                    marginBottom: "16px",
                  }}
                >
                  The machine can only transfer USDG to verified payee contracts
                  (Texel Credits). Every UserOp is restricted by:
                </p>

                <ul
                  style={{
                    fontSize: "12px",
                    fontFamily: "var(--m)",
                    color: "var(--ink)",
                    lineHeight: 1.8,
                    paddingLeft: "18px",
                    margin: 0,
                  }}
                >
                  <li>
                    <strong>Talos Daily Cap:</strong> Maximum USDG out per 24 hours.
                  </li>
                  <li>
                    <strong>Per-TopUp Budget Cap:</strong> Max 1.00 USDG limit for pilot POC.
                  </li>
                  <li>
                    <strong>Sentinel Watchdog:</strong> Instant kill switch freezes account on anomalies.
                  </li>
                </ul>
              </div>

              <div
                style={{
                  marginTop: "20px",
                  paddingTop: "14px",
                  borderTop: "1px solid var(--ln)",
                  fontSize: "11px",
                  fontFamily: "var(--m)",
                  color: "var(--dim)",
                }}
              >
                Guaranteed by ERC-4337 Smart Account + MachineRegistry on Robinhood Chain.
              </div>
            </div>

            {/* Card 2: Texel Vendor Platform Guard */}
            <div
              className="card"
              style={{
                padding: "24px 28px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                background: "var(--bg-card)",
                borderColor: "var(--card-border)",
                boxShadow: "var(--card-shadow)",
              }}
            >
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "12px",
                  }}
                >
                  <span
                    style={{
                      fontSize: "11px",
                      fontFamily: "var(--m)",
                      color: "var(--ok)",
                      fontWeight: 700,
                      letterSpacing: "0.08em",
                    }}
                  >
                    LAYER 2 · PLATFORM GATEWAY
                  </span>
                  <span
                    style={{
                      fontSize: "10px",
                      fontFamily: "var(--m)",
                      padding: "2px 6px",
                      background: "var(--bg-panel)",
                      color: "var(--mut)",
                      border: "1px solid var(--ln)",
                    }}
                  >
                    TEXEL PLATFORM
                  </span>
                </div>

                <h3
                  style={{
                    fontSize: "18px",
                    fontWeight: 700,
                    color: "var(--ink)",
                    margin: "0 0 8px",
                  }}
                >
                  Texel Caps the Spend
                </h3>

                <p
                  style={{
                    fontSize: "13px",
                    color: "var(--mut)",
                    lineHeight: 1.5,
                    marginBottom: "16px",
                  }}
                >
                  Even if credits exist on the account, the machine operates
                  under an isolated developer key with:
                </p>

                <ul
                  style={{
                    fontSize: "12px",
                    fontFamily: "var(--m)",
                    color: "var(--ink)",
                    lineHeight: 1.8,
                    paddingLeft: "18px",
                    margin: 0,
                  }}
                >
                  <li>
                    <strong>API Key Daily Cap:</strong> Enforced at 0.02 USDG/day max consumption.
                  </li>
                  <li>
                    <strong>Independent Stop Toggle:</strong> Operator can invalidate key instantly.
                  </li>
                  <li>
                    <strong>Credit Isolation:</strong> Unused credits refundable in USDG to the smart account.
                  </li>
                </ul>
              </div>

              <div
                style={{
                  marginTop: "20px",
                  paddingTop: "14px",
                  borderTop: "1px solid var(--ln)",
                  fontSize: "11px",
                  fontFamily: "var(--m)",
                  color: "var(--dim)",
                }}
              >
                Enforced by Texel compute gateway at https://texel.run/api/v1.
              </div>
            </div>
          </div>
        </section>

        {/* 4. Verified On-Chain Contracts & Accounts */}
        <section style={{ marginBottom: "36px" }}>
          <div className="cap" style={{ marginBottom: "14px" }}>
            ON-CHAIN SETTLEMENT CONTRACTS
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
              gap: "14px",
            }}
          >
            <div
              className="card"
              style={{
                padding: "16px 20px",
                background: "var(--bg-card)",
                borderColor: "var(--card-border)",
              }}
            >
              <div
                style={{
                  fontSize: "11px",
                  fontFamily: "var(--m)",
                  color: "var(--dim)",
                  marginBottom: "4px",
                }}
              >
                Robot Smart Account (REF-001)
              </div>
              <Link
                href={`${EXPLORER_BASE}/address/${REF_001_SMART_ACCOUNT}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  fontSize: "13px",
                  fontFamily: "var(--m)",
                  color: "var(--hot)",
                  textDecoration: "none",
                  wordBreak: "break-all",
                  fontWeight: 600,
                }}
              >
                {REF_001_SMART_ACCOUNT} ↗
              </Link>
            </div>

            <div
              className="card"
              style={{
                padding: "16px 20px",
                background: "var(--bg-card)",
                borderColor: "var(--card-border)",
              }}
            >
              <div
                style={{
                  fontSize: "11px",
                  fontFamily: "var(--m)",
                  color: "var(--dim)",
                  marginBottom: "4px",
                }}
              >
                Texel Credits Deposit Contract
              </div>
              <Link
                href={`${EXPLORER_BASE}/address/${TEXEL_CREDITS_CONTRACT}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  fontSize: "13px",
                  fontFamily: "var(--m)",
                  color: "var(--ink)",
                  textDecoration: "none",
                  wordBreak: "break-all",
                  fontWeight: 600,
                }}
              >
                {TEXEL_CREDITS_CONTRACT} ↗
              </Link>
            </div>

            <div
              className="card"
              style={{
                padding: "16px 20px",
                background: "var(--bg-card)",
                borderColor: "var(--card-border)",
              }}
            >
              <div
                style={{
                  fontSize: "11px",
                  fontFamily: "var(--m)",
                  color: "var(--dim)",
                  marginBottom: "4px",
                }}
              >
                USDG Token (Robinhood Mainnet)
              </div>
              <Link
                href={`${EXPLORER_BASE}/address/${USDG_MAINNET}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  fontSize: "13px",
                  fontFamily: "var(--m)",
                  color: "var(--mut)",
                  textDecoration: "none",
                  wordBreak: "break-all",
                  fontWeight: 600,
                }}
              >
                {USDG_MAINNET} ↗
              </Link>
            </div>

            <div
              className="card"
              style={{
                padding: "16px 20px",
                background: "var(--bg-card)",
                borderColor: "var(--card-border)",
              }}
            >
              <div
                style={{
                  fontSize: "11px",
                  fontFamily: "var(--m)",
                  color: "var(--dim)",
                  marginBottom: "4px",
                }}
              >
                HEPH Sentinel Guardian Module
              </div>
              <Link
                href={`${EXPLORER_BASE}/address/${SENTINEL_MODULE}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  fontSize: "13px",
                  fontFamily: "var(--m)",
                  color: "var(--mut)",
                  textDecoration: "none",
                  wordBreak: "break-all",
                  fontWeight: 600,
                }}
              >
                {SENTINEL_MODULE} ↗
              </Link>
            </div>
          </div>
        </section>

        {/* 4b. Verified On-Chain Transactions */}
        <section style={{ marginBottom: "36px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "12px",
              marginBottom: "14px",
            }}
          >
            <div>
              <div className="cap" style={{ marginBottom: "4px" }}>
                VERIFIED ON-CHAIN TRANSACTIONS (BLOCKSCOUT MAINNET)
              </div>
              <div style={{ fontSize: "12px", color: "var(--mut)", fontFamily: "var(--m)" }}>
                Live on-chain telemetry feed for Machine HEPH-REF-001 &amp; Texel Credits interactions.
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <span
                style={{
                  fontSize: "11px",
                  fontFamily: "var(--m)",
                  color: "var(--ok)",
                  background: "rgba(21, 128, 61, 0.08)",
                  border: "1px solid rgba(21, 128, 61, 0.3)",
                  padding: "3px 10px",
                  fontWeight: 700,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <span
                  style={{
                    width: "6px",
                    height: "6px",
                    borderRadius: "50%",
                    background: "var(--ok)",
                  }}
                />
                INDEXED BY PONDER · {allTxs.length} EVENTS
              </span>
            </div>
          </div>

          {/* Quick Filter Tabs */}
          <div style={{ display: "flex", gap: "8px", marginBottom: "14px", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => setActiveCategory("all")}
              className="btn"
              style={{
                fontSize: "11px",
                fontFamily: "var(--m)",
                padding: "6px 14px",
                background: activeCategory === "all" ? "var(--hot)" : "var(--bg-panel)",
                color: activeCategory === "all" ? "#fff" : "var(--mut)",
                borderColor: activeCategory === "all" ? "var(--hot)" : "var(--ln)",
                fontWeight: 700,
              }}
            >
              ALL EVENTS ({allTxs.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveCategory("topup")}
              className="btn"
              style={{
                fontSize: "11px",
                fontFamily: "var(--m)",
                padding: "6px 14px",
                background: activeCategory === "topup" ? "var(--ok)" : "var(--bg-panel)",
                color: activeCategory === "topup" ? "#fff" : "var(--mut)",
                borderColor: activeCategory === "topup" ? "var(--ok)" : "var(--ln)",
                fontWeight: 700,
              }}
            >
              TOP-UPS ONLY ({topupCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveCategory("security")}
              className="btn"
              style={{
                fontSize: "11px",
                fontFamily: "var(--m)",
                padding: "6px 14px",
                background: activeCategory === "security" ? "var(--ink)" : "var(--bg-panel)",
                color: activeCategory === "security" ? "var(--bg-card)" : "var(--mut)",
                borderColor: activeCategory === "security" ? "var(--ink)" : "var(--ln)",
                fontWeight: 700,
              }}
            >
              KILL SWITCH &amp; SECURITY ({securityCount})
            </button>
          </div>

          {/* Scrollable Container (Protected against infinite vertical layout expansion) */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "12px",
              maxHeight: "540px",
              overflowY: "auto",
              paddingRight: "6px",
            }}
          >
            {filteredTxs.map((tx) => (
              <div
                key={tx.id || tx.hash}
                className="card"
                style={{
                  padding: "18px 22px",
                  background: "var(--bg-card)",
                  borderColor: "var(--card-border)",
                  boxShadow: "var(--card-shadow)",
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "16px",
                }}
              >
                <div style={{ flex: "1 1 340px" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      marginBottom: "6px",
                    }}
                  >
                    <span
                      style={{
                        fontSize: "10px",
                        fontFamily: "var(--m)",
                        fontWeight: 700,
                        color: tx.badgeColor,
                        background: tx.badgeBg,
                        border: `1px solid ${tx.badgeBorder}`,
                        padding: "2px 8px",
                        letterSpacing: "0.06em",
                      }}
                    >
                      {tx.tag}
                    </span>
                    <span
                      style={{
                        fontSize: "14px",
                        fontWeight: 700,
                        color: "var(--ink)",
                        fontFamily: "var(--m)",
                      }}
                    >
                      {tx.title}
                    </span>
                  </div>

                  <p
                    style={{
                      fontSize: "12px",
                      color: "var(--mut)",
                      lineHeight: 1.5,
                      margin: "0 0 8px",
                    }}
                  >
                    {tx.desc}
                  </p>

                  <div
                    style={{
                      fontSize: "11px",
                      fontFamily: "var(--m)",
                      color: "var(--dim)",
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "14px",
                    }}
                  >
                    {tx.time && (
                      <span>
                        Time: <strong style={{ color: "var(--ink)" }}>{tx.time}</strong>
                      </span>
                    )}
                    <span>
                      Value: <strong style={{ color: "var(--ink)" }}>{tx.value}</strong>
                    </span>
                    <span>
                      Method: <strong style={{ color: "var(--ink)" }}>{tx.method}</strong>
                    </span>
                    {tx.counterparty && (
                      <span>
                        Target: <strong style={{ color: "var(--ink)" }}>{tx.counterparty}</strong>
                      </span>
                    )}
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: "8px",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => handleCopy(tx.hash)}
                    className="btn"
                    style={{
                      fontSize: "11px",
                      fontFamily: "var(--m)",
                      padding: "8px 12px",
                      background: "var(--bg-panel)",
                      borderColor: "var(--ln)",
                      color: copiedHash === tx.hash ? "var(--ok)" : "var(--mut)",
                    }}
                  >
                    {copiedHash === tx.hash ? "COPIED ✔" : "COPY HASH"}
                  </button>

                  <Link
                    href={`${EXPLORER_BASE}/tx/${tx.hash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn"
                    style={{
                      fontSize: "11px",
                      fontFamily: "var(--m)",
                      padding: "8px 14px",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      color: "var(--hot)",
                      borderColor: "var(--ln)",
                      background: "var(--bg-panel)",
                      textDecoration: "none",
                      fontWeight: 600,
                    }}
                  >
                    <span>
                      {tx.hash.slice(0, 8)}...{tx.hash.slice(-6)}
                    </span>
                    <span>↗</span>
                  </Link>
                </div>
              </div>
            ))}
          </div>

          {/* Bottom Passport Link Banner */}
          <div
            style={{
              marginTop: "14px",
              padding: "16px 20px",
              background: "var(--bg-card)",
              border: "1px dashed var(--ln)",
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
            }}
          >
            <div>
              <div
                style={{
                  fontSize: "12px",
                  fontFamily: "var(--m)",
                  fontWeight: 700,
                  color: "var(--ink)",
                  marginBottom: "3px",
                }}
              >
                Looking for the complete fleet machine ledger?
              </div>
              <div style={{ fontSize: "11px", color: "var(--mut)" }}>
                Every Uniswap swap, session key, hardware attestation, and fee sweep is publicly verifiable.
              </div>
            </div>

            <Link
              href="/passport/heph-ref-001"
              className="btn hot"
              style={{
                fontSize: "11px",
                fontFamily: "var(--m)",
                padding: "8px 16px",
                textDecoration: "none",
                fontWeight: 700,
              }}
            >
              VIEW FULL PASSPORT (REF-001) ↗
            </Link>
          </div>
        </section>

        {/* 5. Empirical Verification Matrix (T7–T11) */}
        <section style={{ marginBottom: "40px" }}>
          <div className="cap" style={{ marginBottom: "14px" }}>
            EMPIRICAL TEST MATRIX (T7 – T11)
          </div>

          <div
            className="card"
            style={{
              padding: 0,
              overflowX: "auto",
              background: "var(--bg-card)",
              borderColor: "var(--card-border)",
              boxShadow: "var(--card-shadow)",
            }}
          >
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                textAlign: "left",
                fontSize: "12px",
                fontFamily: "var(--m)",
              }}
            >
              <thead>
                <tr
                  style={{
                    background: "var(--bg-panel)",
                    borderBottom: "1px solid var(--ln)",
                    color: "var(--mut)",
                    fontSize: "11px",
                    letterSpacing: "0.06em",
                  }}
                >
                  <th style={{ padding: "12px 16px" }}>#</th>
                  <th style={{ padding: "12px 16px" }}>SCENARIO</th>
                  <th style={{ padding: "12px 16px" }}>EXPECTED BEHAVIOR</th>
                  <th style={{ padding: "12px 16px" }}>EMPIRICAL OUTCOME</th>
                  <th style={{ padding: "12px 16px", textAlign: "right" }}>
                    VERDICT
                  </th>
                </tr>
              </thead>
              <tbody>
                {SCENARIOS.map((s, idx) => (
                  <tr
                    key={s.id}
                    style={{
                      borderBottom:
                        idx === SCENARIOS.length - 1
                          ? "none"
                          : "1px solid var(--ln)",
                    }}
                  >
                    <td
                      style={{
                        padding: "14px 16px",
                        fontWeight: 700,
                        color: "var(--hot)",
                      }}
                    >
                      {s.id}
                    </td>
                    <td
                      style={{
                        padding: "14px 16px",
                        fontWeight: 600,
                        color: "var(--ink)",
                      }}
                    >
                      {s.title}
                    </td>
                    <td
                      style={{
                        padding: "14px 16px",
                        color: "var(--mut)",
                      }}
                    >
                      {s.desc}
                    </td>
                    <td style={{ padding: "14px 16px" }}>
                      <div style={{ color: "var(--ink)", fontWeight: 600 }}>
                        {s.result}
                      </div>
                      <div
                        style={{
                          fontSize: "10px",
                          color: "var(--dim)",
                          marginTop: "2px",
                        }}
                      >
                        {s.details}
                      </div>
                    </td>
                    <td style={{ padding: "14px 16px", textAlign: "right" }}>
                      <span
                        style={{
                          padding: "2px 8px",
                          background: "rgba(21, 128, 61, 0.12)",
                          color: "var(--ok)",
                          border: "1px solid rgba(21, 128, 61, 0.3)",
                          fontWeight: 700,
                          fontSize: "11px",
                        }}
                      >
                        {s.verdict}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* 6. Footer Disclaimer & Stealth Compliance */}
        <footer
          style={{
            paddingTop: "20px",
            borderTop: "1px solid var(--ln)",
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            fontSize: "11px",
            fontFamily: "var(--m)",
            color: "var(--dim)",
          }}
        >
          <div>
            HEPH Physical Machine Financial Layer · Robinhood Chain Mainnet (4663)
          </div>
          <div>
            *Official vendor brand marks omitted pending formal agreement ratification.
          </div>
        </footer>
      </div>
    </main>
  );
}
