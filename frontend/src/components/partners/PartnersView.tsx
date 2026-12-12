"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useWallet } from "@/providers/WalletContext";
import { PARTNER_CAMPAIGN_CONFIG } from "@heph/shared";
import { API_BASE_URL, getAuthHeaders } from "@/lib/api";
import { useCaptcha } from "./useCaptcha";

interface PartnerStats {
  campaignName: string;
  status: "opening_early_december" | "open" | "closed";
  totalPoolUsdg: number;
  reserveLive: boolean;
  currentBalanceUsdg: number | null;
  totalPaidUsdg: number;
  remainingPoolUsdg: number;
  acceptedCount: number;
  slotsLeft: {
    hardware: number;
    simulation: number;
  };
  campaignWallet: string;
  campaignClosesAt: string;
  reserveGoesLiveDate: string;
}

interface PublicAcceptedPartner {
  id: number;
  submissionNumber: string;
  projectName: string;
  category: string;
  hardwareOrSimulator: string;
  machineId: string;
  rewardAmountUsdg: number;
  payoutTxHash?: string | null;
  status: string;
  submittedAt: string;
  paidAt?: string | null;
}

const CATEGORY_OPTIONS = [
  {
    value: "robot_hardware",
    label: "Robot Hardware (SO-101, arms, mobile robots)",
    icon: "robot",
    badge: "HARDWARE",
  },
  {
    value: "robot_simulation",
    label: "Robot Simulation (Gazebo, Isaac Sim, MuJoCo)",
    icon: "other",
    badge: "SIMULATION",
  },
  {
    value: "drone",
    label: "Drone (PX4, ArduPilot, SITL or physical flight)",
    icon: "drone",
    badge: "UAV / FLIGHT",
  },
  {
    value: "ev_charger",
    label: "EV Charger (OCPP simulator or hardware station)",
    icon: "charger",
    badge: "DOCK / STATION",
  },
  {
    value: "university_lab",
    label: "University Lab / Student Robotics Club",
    icon: "robot",
    badge: "ACADEMIC LAB",
  },
  {
    value: "other",
    label: "Other Physical Machine or EVM Robotics System",
    icon: "other",
    badge: "CUSTOM HARDWARE",
  },
];

function CategoryIcon({ type }: { type: string }) {
  const common = {
    width: 16,
    height: 16,
    viewBox: "0 0 20 20",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };

  switch (type) {
    case "robot":
      return (
        <svg {...common}>
          <rect x="4" y="6" width="12" height="9" rx="1" />
          <line x1="10" y1="6" x2="10" y2="2.5" />
          <circle cx="10" cy="2.5" r="1" fill="currentColor" />
          <rect x="2" y="7" width="2" height="7" rx="0.5" fill="currentColor" />
          <rect x="16" y="7" width="2" height="7" rx="0.5" fill="currentColor" />
          <line x1="7" y1="9.5" x2="13" y2="9.5" />
        </svg>
      );
    case "drone":
      return (
        <svg {...common}>
          <rect x="8" y="8" width="4" height="4" rx="0.5" />
          <line x1="5" y1="5" x2="8" y2="8" />
          <line x1="15" y1="5" x2="12" y2="8" />
          <line x1="5" y1="15" x2="8" y2="12" />
          <line x1="15" y1="15" x2="12" y2="12" />
          <circle cx="4.5" cy="4.5" r="2.2" />
          <circle cx="15.5" cy="4.5" r="2.2" />
          <circle cx="4.5" cy="15.5" r="2.2" />
          <circle cx="15.5" cy="15.5" r="2.2" />
        </svg>
      );
    case "charger":
      return (
        <svg {...common}>
          <rect x="4" y="3" width="8" height="14" rx="1" />
          <rect x="6.5" y="5.5" width="3" height="2.5" rx="0.5" />
          <path d="M12 7h2a1.5 1.5 0 0 1 1.5 1.5v3.5a1.5 1.5 0 0 1-1.5 1.5h-1" />
          <rect x="12" y="12.5" width="2.5" height="3" rx="0.5" />
          <line x1="2.5" y1="17" x2="13.5" y2="17" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <rect x="5.5" y="5.5" width="9" height="9" rx="1" />
          <circle cx="7.5" cy="7.5" r="0.75" fill="currentColor" />
          <line x1="7.5" y1="2.5" x2="7.5" y2="5.5" />
          <line x1="10" y1="2.5" x2="10" y2="5.5" />
          <line x1="12.5" y1="2.5" x2="12.5" y2="5.5" />
          <line x1="7.5" y1="14.5" x2="7.5" y2="17.5" />
          <line x1="10" y1="14.5" x2="10" y2="17.5" />
          <line x1="12.5" y1="14.5" x2="12.5" y2="17.5" />
          <line x1="2.5" y1="7.5" x2="5.5" y2="7.5" />
          <line x1="2.5" y1="10" x2="5.5" y2="10" />
          <line x1="2.5" y1="12.5" x2="5.5" y2="12.5" />
          <line x1="14.5" y1="7.5" x2="17.5" y2="7.5" />
          <line x1="14.5" y1="10" x2="17.5" y2="10" />
          <line x1="14.5" y1="12.5" x2="17.5" y2="12.5" />
        </svg>
      );
  }
}

function BrutalistCheckbox({
  checked,
  onChange,
  required,
  label,
  accent = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  required?: boolean;
  label: React.ReactNode;
  accent?: boolean;
}) {
  const [hovered, setHovered] = useState(false);

  return (
    <label
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 12,
        cursor: "pointer",
        userSelect: "none",
        fontSize: 13,
        lineHeight: 1.4,
        position: "relative",
      }}
    >
      <input
        type="checkbox"
        required={required}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        style={{
          position: "absolute",
          opacity: 0,
          width: 0,
          height: 0,
          pointerEvents: "none",
        }}
      />
      <div
        aria-hidden="true"
        style={{
          width: 18,
          height: 18,
          flexShrink: 0,
          marginTop: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: checked
            ? "var(--hot)"
            : hovered
              ? "rgba(255, 90, 31, 0.08)"
              : "var(--bg-input)",
          border: checked
            ? "1px solid var(--hot)"
            : hovered
              ? "1px solid var(--hot)"
              : accent
                ? "1px solid var(--ln-strong)"
                : "1px solid var(--ln)",
          boxShadow: checked ? "0 0 10px rgba(255, 90, 31, 0.35)" : "none",
          transition: "all 0.15s cubic-bezier(0.16, 1, 0.3, 1)",
        }}
      >
        {checked && (
          <svg
            viewBox="0 0 16 16"
            width="12"
            height="12"
            fill="none"
            stroke="#050505"
            strokeWidth="2.5"
            strokeLinecap="square"
            strokeLinejoin="miter"
          >
            <path d="M3 8.5L6.5 12L13 4" />
          </svg>
        )}
      </div>
      <span style={{ color: "var(--ink)", fontFamily: "var(--sans)", fontSize: 13 }}>{label}</span>
    </label>
  );
}

const FAQ_ITEMS = [
  {
    q: "What are the core eligibility rules?",
    a: "One machine, one reward. Machine IDs and transaction hashes cannot be reused. Videos must be one single uncut take (2–5 minutes) clearly showing the machine, the temporary recording code, and the 6 required steps on Robinhood Chain Mainnet.",
  },
  {
    q: "Why is there no on-chain transaction hash for the rejected payment?",
    a: "When a machine is frozen, subsequent payment attempts are intercepted upfront by the ERC-4337 bundler simulation (reverting with AA33 MachineFrozen()). As an anti-spam and gas-saving protection, rejected UserOps are dropped before being written on-chain. The verified proof is the rejection message and log clearly visible in your screen recording, combined with the confirmed on-chain freeze and unfreeze transactions.",
  },
  {
    q: "Do I need real physical hardware to qualify?",
    a: "No! Software simulations (PX4/ArduPilot SITL, Gazebo, MuJoCo, Isaac Sim, OCPP charger simulators) are eligible for the 25 USDG simulation reward. If you operate real physical hardware that demonstrates visible status reactions when frozen, you qualify for 100 USDG.",
  },
  {
    q: "Who covers gas and passport fees?",
    a: "Machine payment gas is paid by the HephPaymaster from gas credit that the HEPH team adds to your machine after you send your Machine ID. You pay the 2 USDG passport fee and the gas of your own wallet transactions.",
  },
  {
    q: "When and how are rewards disbursed?",
    a: "Rewards are paid in USDG to accepted submissions.",
  },
  {
    q: "Is this considered a formal commercial partnership with HEPH?",
    a: "No. This is an open testing and verification program to stress-test autonomous machine wallets and kill-switches. It implies no mutual commercial endorsement unless formally announced.",
  },
];

export function PartnersView() {
  const { address, toggleWallet, isAuthenticated, signInWithEthereum } = useWallet();
  const captcha = useCaptcha();

  const [stats, setStats] = useState<PartnerStats | null>(null);
  const [acceptedList, setAcceptedList] = useState<PublicAcceptedPartner[]>([]);
  const [loading, setLoading] = useState(true);

  // FAQ Accordion state
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [categorySelectOpen, setCategorySelectOpen] = useState(false);

  // Countdown timer state
  const [timeLeft, setTimeLeft] = useState<{
    days: number;
    hours: number;
    minutes: number;
    seconds: number;
  }>({
    days: 0,
    hours: 0,
    minutes: 0,
    seconds: 0,
  });

  // Start recording temporary code state
  const [tempCodeModalOpen, setTempCodeModalOpen] = useState(false);
  const [tempCode, setTempCode] = useState<string | null>(null);
  const [tempCodeExpiresAt, setTempCodeExpiresAt] = useState<string | null>(null);
  const [generatingCode, setGeneratingCode] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);

  // Notify Me state
  const [notifyEmail, setNotifyEmail] = useState("");
  const [notifySuccess, setNotifySuccess] = useState(false);
  const [notifyLoading, setNotifyLoading] = useState(false);
  const [notifyError, setNotifyError] = useState<string | null>(null);

  // Submission Form state
  const [form, setForm] = useState({
    projectName: "",
    category: "robot_hardware",
    hardwareOrSimulator: "",
    machineId: "",
    txHashFreeze: "",
    txHashUnfreeze: "",
    txHashPaymentPre: "",
    txHashPaymentPost: "",
    videoUrl: "",
    payoutWallet: "",
    contact: "",
    showPublic: true,
    agreedRules: false,
    tempCode: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<{
    submission_number: string;
    status: string;
    auto_check_passed: boolean;
    auto_check_details?: Record<string, { passed?: boolean; details?: string } | boolean>;
  } | null>(null);

  // Copy wallet address feedback
  const [walletCopied, setWalletCopied] = useState(false);

  // Team Operator Gate for Pre-Launch Testing
  const [isTeamWallet, setIsTeamWallet] = useState(false);
  const [teamTestingUnlocked, setTeamTestingUnlocked] = useState(false);

  // Check if connected wallet is an authorized team wallet
  useEffect(() => {
    if (!address) {
      setIsTeamWallet(false);
      setTeamTestingUnlocked(false);
      return;
    }
    let cancelled = false;
    fetch(`${API_BASE_URL}/v1/partners/admin/is-team-wallet?address=${address}`)
      .then((res) => res.json())
      .then((json) => {
        if (!cancelled && json.ok && json.isTeam) {
          setIsTeamWallet(true);
        } else if (!cancelled) {
          setIsTeamWallet(false);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [address]);

  const isPreLaunchAllowed =
    isTeamWallet ||
    (typeof process !== "undefined" && process.env.NEXT_PUBLIC_ALLOW_PRE_LAUNCH === "true");

  // Fetch Stats & Accepted List
  const loadData = useCallback(async () => {
    try {
      const [statsRes, acceptedRes] = await Promise.all([
        fetch(`${API_BASE_URL}/v1/partners/stats`).catch(() => null),
        fetch(`${API_BASE_URL}/v1/partners/accepted`).catch(() => null),
      ]);

      if (statsRes && statsRes.ok) {
        const json = await statsRes.json();
        if (json.ok) setStats(json.data);
      } else {
        // Fallback default
        setStats({
          campaignName: PARTNER_CAMPAIGN_CONFIG.campaignName,
          status: PARTNER_CAMPAIGN_CONFIG.status,
          totalPoolUsdg: PARTNER_CAMPAIGN_CONFIG.totalPoolUsdg,
          reserveLive: false,
          currentBalanceUsdg: null,
          totalPaidUsdg: 0,
          remainingPoolUsdg: PARTNER_CAMPAIGN_CONFIG.totalPoolUsdg,
          acceptedCount: 0,
          slotsLeft: { hardware: 10, simulation: 40 },
          campaignWallet: PARTNER_CAMPAIGN_CONFIG.campaignWallet,
          campaignClosesAt: PARTNER_CAMPAIGN_CONFIG.campaignClosesAt,
          reserveGoesLiveDate: PARTNER_CAMPAIGN_CONFIG.reserveGoesLiveDate,
        });
      }

      if (acceptedRes && acceptedRes.ok) {
        const json = await acceptedRes.json();
        if (json.ok) setAcceptedList(json.data);
      }
    } catch {
      // offline fallback
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    const interval = setInterval(loadData, 30_000);
    return () => clearInterval(interval);
  }, [loadData]);

  const currentStatus = stats?.status ?? PARTNER_CAMPAIGN_CONFIG.status;
  // Nothing about a reserve is claimed until its balance can be read from the chain.
  const reserve = Boolean(stats?.reserveLive && stats.currentBalanceUsdg !== null);

  // Determine timer target and phase
  const cohortOpensTimestamp = new Date(
    PARTNER_CAMPAIGN_CONFIG.cohortOpensAt || "2026-12-01T00:00:00Z",
  ).getTime();
  const campaignClosesTimestamp = new Date(PARTNER_CAMPAIGN_CONFIG.campaignClosesAt).getTime();

  const isPreLaunch =
    currentStatus === "opening_early_december" ||
    (currentStatus !== "open" && Date.now() < cohortOpensTimestamp);

  const isClosed = currentStatus === "closed" || Date.now() >= campaignClosesTimestamp;

  // Countdown timer tick (State-Driven 2-Phase Timer)
  useEffect(() => {
    function tick() {
      const now = Date.now();
      const target = isPreLaunch ? cohortOpensTimestamp : campaignClosesTimestamp;
      const diff = Math.max(0, target - now);
      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
      const minutes = Math.floor((diff / 1000 / 60) % 60);
      const seconds = Math.floor((diff / 1000) % 60);
      setTimeLeft({ days, hours, minutes, seconds });
    }
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [isPreLaunch, cohortOpensTimestamp, campaignClosesTimestamp]);

  /** The server takes the wallet from the signed-in session, so a signature comes first. */
  const ensureSignedIn = async () =>
    Boolean(address) && (isAuthenticated || (await signInWithEthereum(address)));

  // Handle Generate Temp Code
  const handleGenerateCode = async () => {
    if (!address) {
      toggleWallet();
      return;
    }
    setGeneratingCode(true);
    setCodeError(null);
    try {
      if (!(await ensureSignedIn())) {
        setCodeError("Sign in with your wallet to get a code.");
        return;
      }
      const captchaToken = await captcha.ask();
      if (captchaToken === null) return;
      const res = await fetch(`${API_BASE_URL}/v1/partners/temp-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        credentials: "include",
        body: JSON.stringify({ captchaToken }),
      });
      const json = await res.json();
      if (json.ok) {
        setTempCode(json.data.code);
        setTempCodeExpiresAt(json.data.expiresAt);
        setForm((f) => ({ ...f, tempCode: json.data.code }));
      } else {
        setCodeError(json.error || "The code could not be created.");
      }
    } catch {
      setCodeError("Failed to generate temporary recording code. Please try again.");
    } finally {
      setGeneratingCode(false);
    }
  };

  // Handle Notify Me
  const handleNotifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!notifyEmail) return;
    setNotifyLoading(true);
    setNotifyError(null);
    try {
      const captchaToken = await captcha.ask();
      if (captchaToken === null) return;
      const res = await fetch(`${API_BASE_URL}/v1/partners/notify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: notifyEmail, captchaToken }),
      });
      const json = await res.json();
      if (json.ok) {
        setNotifySuccess(true);
      } else {
        setNotifyError(json.error || "Failed to subscribe. Please try again.");
      }
    } catch {
      setNotifyError("Network error. Please try again.");
    } finally {
      setNotifyLoading(false);
    }
  };

  // Handle Submission Form Submit
  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.agreedRules) {
      setSubmitError("You must agree to the campaign rules and criteria to submit.");
      return;
    }
    if (!address) {
      setSubmitError("Please connect your wallet first.");
      toggleWallet();
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      if (!(await ensureSignedIn())) {
        setSubmitError("Sign in with your wallet to submit.");
        return;
      }
      const captchaToken = await captcha.ask();
      if (captchaToken === null) return;

      const res = await fetch(`${API_BASE_URL}/v1/partners/submissions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        credentials: "include",
        body: JSON.stringify({
          ...form,
          payoutWallet: form.payoutWallet || address,
          captchaToken,
        }),
      });

      const json = await res.json();
      if (json.ok) {
        setSubmitSuccess(json.data);
      } else {
        setSubmitError(
          json.error || "Submission failed. Please check your transaction hashes and inputs.",
        );
      }
    } catch {
      setSubmitError("Network connection error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const copyToClipboard = (text: string, setCopied: (v: boolean) => void) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <main className="view on">
      <div className="wrap page" style={{ maxWidth: 1120, margin: "0 auto", paddingBottom: 80 }}>
        {/* TOP STATUS STRIP (MATCHING /burn INDUSTRIAL TELEMETRY) */}
        <div className="terminal-status-strip hardware-boot stagger-1 mb-8">
          <div className="terminal-status-left">
            <span className="terminal-led active" />
            <span style={{ color: "var(--ink)", fontWeight: 700 }}>PARTNER TESTING RECON</span>
            <span className="terminal-divider">/</span>
            <span style={{ color: "var(--hot)" }}>ROBINHOOD CHAIN 4663</span>
            <span className="terminal-divider">/</span>
            <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
              <span style={{ color: "var(--mut)" }}>TELEMETRY STREAM</span>
              <span className="live-waveform" title="Live Telemetry">
                <span className="live-waveform-bar" />
                <span className="live-waveform-bar" />
                <span className="live-waveform-bar" />
                <span className="live-waveform-bar" />
              </span>
            </div>
          </div>
          <div className="terminal-status-right">
            <span style={{ color: "var(--dim)", fontSize: "11px" }}>
              {reserve && (
                <>
                  RESERVE:{" "}
                  <b style={{ color: "var(--hot)" }}>
                    {stats!.currentBalanceUsdg!.toLocaleString("en-US")} USDG
                  </b>
                  <span className="terminal-divider" style={{ margin: "0 8px" }}>
                    /
                  </span>
                </>
              )}
              STATUS:{" "}
              <b
                style={{
                  color:
                    currentStatus === "open" ? "var(--ok, #4ade80)" : "var(--warn, var(--hot))",
                }}
              >
                {currentStatus === "open"
                  ? "ACTIVE"
                  : currentStatus === "opening_early_december"
                    ? "PRE-LAUNCH"
                    : "CLOSED"}
              </b>
            </span>
          </div>
        </div>

        {/* 1. HERO SECTION */}
        <section
          style={{
            textAlign: "center",
            paddingTop: 40,
            paddingBottom: 48,
            borderBottom: "1px solid var(--ln)",
            position: "relative",
          }}
        >
          <div
            style={{
              maxWidth: 860,
              margin: "0 auto",
              padding: "0 16px",
              textAlign: "center",
            }}
          >
            <span
              className="cap"
              style={{
                letterSpacing: "0.15em",
                color: "var(--hot)",
                fontWeight: 700,
                display: "inline-block",
                marginBottom: 16,
                textAlign: "center",
              }}
            >
              {currentStatus === "opening_early_december"
                ? "OPENING DATE TO BE ANNOUNCED · ROBINHOOD MAINNET"
                : currentStatus === "open"
                  ? "CAMPAIGN OPEN · SUBMISSIONS ACTIVE"
                  : "CAMPAIGN CLOSED"}
            </span>

            <h1
              style={{
                fontFamily: "var(--d)",
                fontSize: "clamp(48px, 8vw, 84px)",
                lineHeight: 0.98,
                textTransform: "uppercase",
                letterSpacing: "-0.02em",
                color: "var(--ink)",
                margin: "0 0 20px",
                textAlign: "center",
              }}
            >
              HEPH Testing Partner <span className="hot">Campaign.</span>
            </h1>

            <p
              style={{
                maxWidth: 680,
                margin: "0 auto 28px",
                fontSize: "clamp(16px, 2vw, 19px)",
                color: "var(--mut)",
                lineHeight: 1.5,
                textAlign: "center",
              }}
            >
              Give your machine a passport, a capped wallet, and a kill switch. Get paid in USDG to
              prove it works on Robinhood Chain Mainnet.
            </p>

            {/* Live Countdown Display (Matching /campaign architecture) */}
            <div
              className="panel"
              style={{
                display: "inline-block",
                padding: "16px 32px",
                margin: "0 auto 32px",
                background: "rgba(255, 90, 31, 0.05)",
                border: "1px solid rgba(255, 90, 31, 0.3)",
                boxShadow: "var(--card-shadow, 0 4px 24px rgba(0,0,0,0.15))",
                textAlign: "center",
              }}
            >
              <span
                className="cap"
                style={{
                  display: "block",
                  fontSize: 11,
                  marginBottom: 6,
                  color: "var(--hot)",
                  fontWeight: 700,
                  letterSpacing: "0.15em",
                  textAlign: "center",
                }}
              >
                {isClosed
                  ? "CAMPAIGN CLOSED · COHORT CONCLUDED"
                  : isPreLaunch
                    ? "COHORT OPENING"
                    : "⏳ CAMPAIGN DEADLINE · DEC 24, 23:59 UTC"}
              </span>
              {isPreLaunch && !isClosed ? (
                <div
                  style={{
                    fontFamily: "var(--m)",
                    fontSize: "clamp(18px, 3vw, 26px)",
                    fontWeight: 800,
                    color: "var(--ink)",
                    textAlign: "center",
                  }}
                >
                  Opening date to be announced
                </div>
              ) : (
                <div
                  style={{
                    fontFamily: "var(--m)",
                    fontSize: "clamp(24px, 4vw, 36px)",
                    fontWeight: 800,
                    color: "var(--ink)",
                    letterSpacing: "0.04em",
                    textAlign: "center",
                  }}
                >
                  {String(timeLeft.days).padStart(2, "0")}d :{" "}
                  {String(timeLeft.hours).padStart(2, "0")}h :{" "}
                  {String(timeLeft.minutes).padStart(2, "0")}m :{" "}
                  <span style={{ color: "var(--hot)" }}>
                    {String(timeLeft.seconds).padStart(2, "0")}s
                  </span>
                </div>
              )}
            </div>

            {/* Action CTAs */}
            <div style={{ display: "flex", justifyContent: "center", gap: 14, flexWrap: "wrap" }}>
              {currentStatus === "open" ? (
                <a
                  href="#submit-section"
                  className="btn btn-primary"
                  style={{ padding: "14px 28px", fontSize: 13 }}
                >
                  Submit Your Machine Proof
                </a>
              ) : (
                <a
                  href="#notify-section"
                  className="btn btn-primary"
                  style={{ padding: "14px 28px", fontSize: 13 }}
                >
                  Get Notified When It Opens
                </a>
              )}

              <button
                type="button"
                onClick={() => {
                  setTempCodeModalOpen(true);
                  if (!tempCode) handleGenerateCode();
                }}
                className="btn ghost"
                style={{ padding: "14px 28px", fontSize: 13 }}
              >
                Start Recording · Get Code
              </button>
            </div>
          </div>
        </section>

        {/* 2. REWARD POOL (PROOF OF FUNDS) */}
        <section
          style={{ marginBottom: 64, borderBottom: "1px solid var(--ln)", paddingBottom: 48 }}
        >
          {/* Header: Centered, No Dot, Clean /campaign style */}
          <div style={{ textAlign: "center", maxWidth: 760, margin: "0 auto 28px" }}>
            <span
              className="cap"
              style={{
                display: "block",
                letterSpacing: "0.15em",
                color: "var(--hot)",
                fontWeight: 700,
                fontSize: 11,
                marginBottom: 10,
                textAlign: "center",
              }}
            >
              {reserve ? "PUBLIC PROOF OF RESERVE · ON-CHAIN TREASURY" : "REWARD POOL"}
            </span>
            <h2
              style={{
                fontFamily: "var(--d)",
                fontSize: "clamp(36px, 6vw, 56px)",
                lineHeight: 1.02,
                textTransform: "uppercase",
                letterSpacing: "-0.01em",
                color: "var(--ink)",
                margin: "0 0 14px",
                textAlign: "center",
              }}
            >
              1,000 USDG <span className="hot">Cohort Reward Pool.</span>
            </h2>
            <p
              style={{
                fontSize: "clamp(14px, 1.8vw, 16px)",
                color: "var(--mut)",
                lineHeight: 1.6,
                margin: "0 auto",
                maxWidth: 680,
                textAlign: "center",
              }}
            >
              Rewards for testing partners who prove a machine passport, a capped wallet, and a kill
              switch on Robinhood Chain Mainnet (Chain ID 4663).
            </p>
          </div>

          {/* Visual Pool Allocation & Depletion Progress Bar */}
          {reserve && (
            <div
              className="panel"
              style={{
                padding: "20px 24px",
                background: "var(--bg-card)",
                border: "1px solid var(--ln)",
                marginBottom: 24,
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                  fontSize: 12,
                  fontFamily: "var(--m)",
                  marginBottom: 12,
                }}
              >
                <span
                  className="cap"
                  style={{ fontSize: 11, color: "var(--ink)", fontWeight: 700 }}
                >
                  TREASURY ALLOCATION GAUGE
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <>
                    <span style={{ color: "var(--dim)" }}>
                      Disbursed:{" "}
                      <b style={{ color: "var(--ink)" }}>{stats?.totalPaidUsdg ?? 0} USDG</b>
                    </span>
                    <span style={{ color: "var(--dim)" }}>·</span>
                    <span style={{ color: "var(--hot)", fontWeight: 700 }}>
                      {`${stats!.remainingPoolUsdg} USDG Available (${Math.round((stats!.remainingPoolUsdg / (stats!.totalPoolUsdg || 1000)) * 100)}%)`}
                    </span>
                  </>
                </div>
              </div>

              <div
                style={{
                  width: "100%",
                  height: 12,
                  background: "var(--bg-panel)",
                  border: "1px solid var(--ln)",
                  position: "relative",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    height: "100%",
                    background: "var(--hot-gradient, var(--hot))",
                    width: `${Math.min(100, Math.max(0, (stats!.remainingPoolUsdg / (stats!.totalPoolUsdg || 1000)) * 100))}%`,
                    borderRight: "none",
                    transition: "width 0.5s ease",
                  }}
                />
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: 10,
                  fontFamily: "var(--m)",
                  color: "var(--dim)",
                  marginTop: 6,
                }}
              >
                <span>0 USDG</span>
                <span>250 USDG</span>
                <span>500 USDG</span>
                <span>750 USDG</span>
                <span style={{ color: "var(--ink)", fontWeight: 700 }}>1,000 USDG (Full Pool)</span>
              </div>
            </div>
          )}

          {/* Metrics Stats Grid: EXACT 2x2 GRID (2 on top, 2 on bottom) */}
          <div
            className="partners-cards-2x2"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
              gap: 20,
              marginBottom: 24,
            }}
          >
            {/* Card 1: ON-CHAIN TREASURY */}
            {reserve && (
              <div
                className="panel"
                style={{
                  padding: "32px 28px",
                  position: "relative",
                  border: "1px solid var(--ln)",
                  background: "var(--bg-panel)",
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
                      marginBottom: 12,
                    }}
                  >
                    <span
                      className="badge hot"
                      style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px" }}
                    >
                      ON-CHAIN TREASURY
                    </span>
                    <span
                      className="badge ok"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 11,
                        padding: "2px 8px",
                      }}
                    >
                      <span className="terminal-led active" /> ROBINHOOD MAINNET 4663
                    </span>
                  </div>

                  <div
                    style={{
                      fontFamily: "var(--d)",
                      fontSize: 54,
                      lineHeight: 1,
                      color: "var(--ink)",
                      margin: "8px 0 12px",
                    }}
                  >
                    {stats!.currentBalanceUsdg!.toLocaleString("en-US")}{" "}
                    <span style={{ fontSize: 28, color: "var(--hot)" }}>USDG</span>
                  </div>

                  <p
                    style={{
                      color: "var(--mut)",
                      fontSize: 14,
                      lineHeight: 1.5,
                      margin: "0 0 20px",
                    }}
                  >
                    Campaign wallet balance on Robinhood Chain Mainnet, read from the chain.
                  </p>
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    paddingTop: 14,
                    borderTop: "1px solid var(--ln)",
                    fontSize: 12,
                    fontFamily: "var(--m)",
                    color: "var(--dim)",
                  }}
                >
                  <span className={`terminal-led ${"active"}`} />
                  <span>Robinhood Chain Mainnet 4663 · Verified on Blockscout</span>
                </div>
              </div>
            )}

            {/* Card 2: UNALLOCATED GRANT POOL */}
            <div
              className="panel"
              style={{
                gridColumn: reserve ? undefined : "1 / -1",
                padding: "32px 28px",
                position: "relative",
                border: "1px solid var(--ln)",
                background: "var(--bg-panel)",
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
                    marginBottom: 12,
                  }}
                >
                  <span
                    className="badge"
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: "2px 8px",
                      border: "1px solid var(--ln-strong)",
                    }}
                  >
                    {reserve ? "UNALLOCATED GRANT POOL" : "TOTAL REWARD POOL"}
                  </span>
                  <span className="badge warn" style={{ fontSize: 11, padding: "2px 8px" }}>
                    {reserve ? "100% UNCLAIMED" : "FIRST COME, FIRST REVIEWED"}
                  </span>
                </div>

                <div
                  style={{
                    fontFamily: "var(--d)",
                    fontSize: 54,
                    lineHeight: 1,
                    color: "var(--ink)",
                    margin: "8px 0 12px",
                  }}
                >
                  {stats?.reserveLive ? stats.remainingPoolUsdg.toLocaleString("en-US") : "1,000"}{" "}
                  <span style={{ fontSize: 28, color: "var(--hot)" }}>USDG</span>
                </div>

                <p
                  style={{
                    color: "var(--mut)",
                    fontSize: 14,
                    lineHeight: 1.5,
                    margin: "0 0 20px",
                  }}
                >
                  {stats?.reserveLive
                    ? "Remaining funds open for claims. Rewards are granted on a strict first-come, first-reviewed policy upon verifying telemetry proof and on-chain passport execution."
                    : "Total reward allocation for the testing cohort. Submissions are reviewed in the order they pass the automatic checks."}
                </p>
              </div>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  paddingTop: 14,
                  borderTop: "1px solid var(--ln)",
                  fontSize: 12,
                  fontFamily: "var(--m)",
                  color: "var(--dim)",
                }}
              >
                <span className="terminal-led active" />
                <span>
                  {isPreLaunch ? "Opening date to be announced" : "Open until 24 Dec 2026"} ·
                  First-come, first-reviewed policy
                </span>
              </div>
            </div>

            {/* Card 3: DISBURSED REWARDS */}
            <div
              className="panel"
              style={{
                padding: "32px 28px",
                position: "relative",
                border: "1px solid var(--ln)",
                background: "var(--bg-panel)",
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
                    marginBottom: 12,
                  }}
                >
                  <span
                    className="badge"
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: "2px 8px",
                      border: "1px solid var(--ln-strong)",
                    }}
                  >
                    DISBURSED REWARDS
                  </span>
                  <span
                    className="badge ok"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 11,
                      padding: "2px 8px",
                    }}
                  >
                    <span className="terminal-led active" /> {stats?.acceptedCount ?? 0} REWARDED
                  </span>
                </div>

                <div
                  style={{
                    fontFamily: "var(--d)",
                    fontSize: 54,
                    lineHeight: 1,
                    color: "var(--ink)",
                    margin: "8px 0 12px",
                  }}
                >
                  {stats?.totalPaidUsdg ? stats.totalPaidUsdg.toLocaleString("en-US") : "0"}{" "}
                  <span style={{ fontSize: 28, color: "var(--hot)" }}>USDG</span>
                </div>

                <p
                  style={{
                    color: "var(--mut)",
                    fontSize: 14,
                    lineHeight: 1.5,
                    margin: "0 0 20px",
                  }}
                >
                  Cumulative grant rewards paid directly to builders' connected payout wallets with
                  transparent on-chain transaction hashes.
                </p>
              </div>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  paddingTop: 14,
                  borderTop: "1px solid var(--ln)",
                  fontSize: 12,
                  fontFamily: "var(--m)",
                  color: "var(--dim)",
                }}
              >
                <span className="terminal-led active" />
                <span>Direct wallet settlement</span>
              </div>
            </div>

            {/* Card 4: AVAILABLE CAPACITY */}
            <div
              className="panel"
              style={{
                padding: "32px 28px",
                position: "relative",
                border: "1px solid var(--ln)",
                background: "var(--bg-panel)",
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
                    marginBottom: 12,
                  }}
                >
                  <span
                    className="badge hot"
                    style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px" }}
                  >
                    AVAILABLE CAPACITY
                  </span>
                  <span className="badge" style={{ fontSize: 11, padding: "2px 8px" }}>
                    {stats?.reserveLive ? "OPEN SLOTS" : "ESTIMATED SLOTS"}
                  </span>
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "baseline",
                    gap: 20,
                    margin: "8px 0 12px",
                  }}
                >
                  <div>
                    <div
                      style={{
                        fontFamily: "var(--d)",
                        fontSize: 54,
                        lineHeight: 1,
                        color: "var(--hot)",
                      }}
                    >
                      {stats?.slotsLeft.hardware ?? 10}
                    </div>
                    <div
                      style={{
                        fontFamily: "var(--m)",
                        fontSize: 11,
                        color: "var(--dim)",
                        marginTop: 4,
                        letterSpacing: "0.04em",
                      }}
                    >
                      HW TIER · 100 USDG
                    </div>
                  </div>
                  <span
                    style={{
                      fontFamily: "var(--m)",
                      fontSize: 28,
                      color: "var(--dim)",
                    }}
                  >
                    /
                  </span>
                  <div>
                    <div
                      style={{
                        fontFamily: "var(--d)",
                        fontSize: 54,
                        lineHeight: 1,
                        color: "var(--ink)",
                      }}
                    >
                      {stats?.slotsLeft.simulation ?? 40}
                    </div>
                    <div
                      style={{
                        fontFamily: "var(--m)",
                        fontSize: 11,
                        color: "var(--dim)",
                        marginTop: 4,
                        letterSpacing: "0.04em",
                      }}
                    >
                      SIM TIER · 25 USDG
                    </div>
                  </div>
                </div>

                <p
                  style={{
                    color: "var(--mut)",
                    fontSize: 14,
                    lineHeight: 1.5,
                    margin: "0 0 20px",
                  }}
                >
                  Estimated slots remaining: 100 USDG for physical autonomous robots and 25 USDG for
                  software simulation environments (SITL, Gazebo, MuJoCo).
                </p>
              </div>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  paddingTop: 14,
                  borderTop: "1px solid var(--ln)",
                  fontSize: 12,
                  fontFamily: "var(--m)",
                  color: "var(--dim)",
                }}
              >
                <span className="terminal-led active" />
                <span>Hardware: 100 USDG · Simulation: 25 USDG</span>
              </div>
            </div>
          </div>

          {/* Campaign Wallet Info / Transparency Bar */}
          {stats?.campaignWallet && (
            <div
              className="panel"
              style={{
                padding: "16px 24px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 12,
                fontFamily: "var(--m)",
                fontSize: 12,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <span className="badge" style={{ fontSize: 10, padding: "2px 8px" }}>
                  SMART TREASURY
                </span>
                <span className="cap" style={{ color: "var(--dim)", fontSize: 11 }}>
                  Campaign Wallet:
                </span>
                <span
                  style={{
                    color: "var(--ink)",
                    fontWeight: 700,
                    background: "var(--bg-panel)",
                    padding: "4px 10px",
                    border: "1px solid var(--ln)",
                    userSelect: "all",
                    wordBreak: "break-all",
                  }}
                >
                  {stats.campaignWallet}
                </span>
              </div>

              {stats?.campaignWallet && (
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(stats.campaignWallet, setWalletCopied)}
                    className="btn ghost"
                    style={{ padding: "6px 14px", fontSize: 12 }}
                  >
                    {walletCopied ? "✓ Copied!" : "Copy Address"}
                  </button>
                  <a
                    href={`https://robinhoodchain.blockscout.com/address/${stats.campaignWallet}`}
                    target="_blank"
                    rel="noreferrer"
                    className="btn ghost"
                    style={{ padding: "6px 14px", fontSize: 12, color: "var(--hot)" }}
                  >
                    View on Blockscout ↗
                  </a>
                </div>
              )}
            </div>
          )}
        </section>

        {/* 3. WHO WE'RE LOOKING FOR & REWARDS */}
        <section className="py-16 border-b border-[var(--ln)]">
          <div className="text-center max-w-2xl mx-auto mb-14">
            <span className="cap text-xs text-[var(--hot)] tracking-widest">
              Testing Profiles & Grants
            </span>
            <h2
              className="text-3xl sm:text-5xl font-bold uppercase tracking-tight text-[var(--ink)] mt-1"
              style={{ fontFamily: "var(--d)" }}
            >
              Who We&apos;re Looking For
            </h2>
            <p
              className="text-sm text-[var(--mut)] text-center"
              style={{ margin: "12px auto 0", textAlign: "center", maxWidth: 640 }}
            >
              Builders across hardware, robotics simulations, autonomous systems, and embedded EVM
              applications.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-10">
            <div
              className="panel"
              style={{
                padding: "32px 28px",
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
                    marginBottom: 12,
                  }}
                >
                  <span
                    className="badge warn"
                    style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px" }}
                  >
                    PROFILE A
                  </span>
                  <CategoryIcon type="robot" />
                </div>
                <h3
                  style={{
                    fontFamily: "var(--d)",
                    fontSize: 24,
                    textTransform: "uppercase",
                    color: "var(--ink)",
                    margin: "12px 0 8px",
                  }}
                >
                  Robot Builders &amp; Open Source Arms
                </h3>
                <p
                  style={{ color: "var(--mut)", fontSize: 14, lineHeight: 1.5, margin: "0 0 16px" }}
                >
                  Makers operating open-source robotic arms (SO-101, LeKiwi), mobile platforms,
                  delivery rovers, and autonomous manipulators.
                </p>
              </div>
              <div
                style={{
                  paddingTop: 14,
                  borderTop: "1px solid var(--ln)",
                  fontFamily: "var(--m)",
                  fontSize: 13,
                  color: "var(--ink)",
                }}
              >
                Reward: <strong style={{ color: "var(--hot)" }}>100 USDG</strong> (Hardware)
              </div>
            </div>

            <div
              className="panel"
              style={{
                padding: "32px 28px",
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
                    marginBottom: 12,
                  }}
                >
                  <span
                    className="badge warn"
                    style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px" }}
                  >
                    PROFILE B
                  </span>
                  <CategoryIcon type="drone" />
                </div>
                <h3
                  style={{
                    fontFamily: "var(--d)",
                    fontSize: 24,
                    textTransform: "uppercase",
                    color: "var(--ink)",
                    margin: "12px 0 8px",
                  }}
                >
                  Drone &amp; UAV Flight Developers
                </h3>
                <p
                  style={{ color: "var(--mut)", fontSize: 14, lineHeight: 1.5, margin: "0 0 16px" }}
                >
                  Teams building with PX4 Autopilot, ArduPilot, or flight test simulators (SITL).
                  Physical multicopters and simulation both qualify.
                </p>
              </div>
              <div
                style={{
                  paddingTop: 14,
                  borderTop: "1px solid var(--ln)",
                  fontFamily: "var(--m)",
                  fontSize: 13,
                  color: "var(--ink)",
                }}
              >
                Reward: <strong style={{ color: "var(--hot)" }}>100 USDG</strong> (HW) /{" "}
                <strong style={{ color: "var(--hot)" }}>25 USDG</strong> (SITL)
              </div>
            </div>

            <div
              className="panel"
              style={{
                padding: "32px 28px",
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
                    marginBottom: 12,
                  }}
                >
                  <span
                    className="badge warn"
                    style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px" }}
                  >
                    PROFILE C
                  </span>
                  <CategoryIcon type="charger" />
                </div>
                <h3
                  style={{
                    fontFamily: "var(--d)",
                    fontSize: 24,
                    textTransform: "uppercase",
                    color: "var(--ink)",
                    margin: "12px 0 8px",
                  }}
                >
                  Smart EV Charging Stations
                </h3>
                <p
                  style={{ color: "var(--mut)", fontSize: 14, lineHeight: 1.5, margin: "0 0 16px" }}
                >
                  Smart charging dock developers using OCPP open-source protocols, power stations,
                  or simulated battery swap kiosks.
                </p>
              </div>
              <div
                style={{
                  paddingTop: 14,
                  borderTop: "1px solid var(--ln)",
                  fontFamily: "var(--m)",
                  fontSize: 13,
                  color: "var(--ink)",
                }}
              >
                Reward: <strong style={{ color: "var(--hot)" }}>100 USDG</strong> (HW) /{" "}
                <strong style={{ color: "var(--hot)" }}>25 USDG</strong> (Sim)
              </div>
            </div>

            <div
              className="panel"
              style={{
                padding: "32px 28px",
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
                    marginBottom: 12,
                  }}
                >
                  <span
                    className="badge warn"
                    style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px" }}
                  >
                    PROFILE D
                  </span>
                  <CategoryIcon type="other" />
                </div>
                <h3
                  style={{
                    fontFamily: "var(--d)",
                    fontSize: 24,
                    textTransform: "uppercase",
                    color: "var(--ink)",
                    margin: "12px 0 8px",
                  }}
                >
                  University Labs &amp; Robotics Clubs
                </h3>
                <p
                  style={{ color: "var(--mut)", fontSize: 14, lineHeight: 1.5, margin: "0 0 16px" }}
                >
                  Academic research groups, university laboratories, and student robotics teams
                  building embedded EVM autonomy.
                </p>
              </div>
              <div
                style={{
                  paddingTop: 14,
                  borderTop: "1px solid var(--ln)",
                  fontFamily: "var(--m)",
                  fontSize: 13,
                  color: "var(--ink)",
                }}
              >
                Reward: <strong style={{ color: "var(--hot)" }}>100 USDG</strong> (HW) /{" "}
                <strong style={{ color: "var(--hot)" }}>25 USDG</strong> (Sim)
              </div>
            </div>
          </div>

          <div className="panel p-4 text-center border-[var(--hot)]/40 bg-[var(--hot)]/5">
            <span className="cap text-xs text-[var(--hot)] tracking-wider">
              ★ No hardware? Simulation counts. (Gazebo, MuJoCo, Isaac Sim, SITL qualify for 25 USDG
              reward).
            </span>
          </div>
        </section>

        {/* 4. REWARDS TABLE (SSOT PER CONFIG) */}
        <section className="py-16 border-b border-[var(--ln)]">
          <div style={{ textAlign: "center", maxWidth: 760, margin: "0 auto 36px" }}>
            <span
              className="cap"
              style={{
                display: "block",
                fontSize: 11,
                color: "var(--hot)",
                letterSpacing: "0.15em",
                fontWeight: 700,
                marginBottom: 8,
              }}
            >
              GRANT TIERS · SSOT REWARD SCHEDULE
            </span>
            <h2
              style={{
                fontFamily: "var(--d)",
                fontSize: "clamp(32px, 5vw, 48px)",
                textTransform: "uppercase",
                letterSpacing: "-0.01em",
                color: "var(--ink)",
                margin: "0 0 12px",
              }}
            >
              Category Rewards &amp; <span className="hot">Grant Policy.</span>
            </h2>
            <p
              style={{
                fontSize: 14,
                color: "var(--mut)",
                lineHeight: 1.6,
                margin: "0 auto",
                maxWidth: 640,
                textAlign: "center",
              }}
            >
              The {PARTNER_CAMPAIGN_CONFIG.totalPoolUsdg.toLocaleString("en-US")} USDG cohort pool
              is disbursed on a strict first-come, first-reviewed policy until depleted. All rewards
              are sent in official USDG directly to the participant&apos;s verified payout wallet.
            </p>
          </div>

          <div className="panel overflow-x-auto" style={{ padding: 0, marginBottom: 20 }}>
            <table className="w-full text-left font-mono text-xs" style={{ minWidth: 640 }}>
              <thead className="border-b border-[var(--ln)] bg-[var(--bg-panel)] text-[var(--dim)] uppercase">
                <tr>
                  <th className="p-4" style={{ width: 140 }}>
                    Category
                  </th>
                  <th className="p-4">Definition &amp; Recording Scope</th>
                  <th className="p-4" style={{ width: 220 }}>
                    Mandatory Frozen Behavior
                  </th>
                  <th className="p-4 text-right" style={{ width: 140 }}>
                    Grant Amount
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ln)]">
                <tr className="hover:bg-[var(--bg-panel)]/50 transition-colors">
                  <td className="p-4 align-top">
                    <span
                      className="badge hot"
                      style={{ fontSize: 11, fontWeight: 700, padding: "3px 8px" }}
                    >
                      {PARTNER_CAMPAIGN_CONFIG.rewards.hardware.label.toUpperCase()}
                    </span>
                  </td>
                  <td className="p-4 align-top" style={{ color: "var(--mut)", lineHeight: 1.5 }}>
                    <strong style={{ color: "var(--ink)", display: "block", marginBottom: 4 }}>
                      Real Physical Machine / Robotics Hardware
                    </strong>
                    {PARTNER_CAMPAIGN_CONFIG.rewards.hardware.definition} Must be visible on camera
                    in the same take as the screen.
                  </td>
                  <td className="p-4 align-top" style={{ color: "var(--mut)", lineHeight: 1.5 }}>
                    <span
                      style={{
                        color: "var(--ink)",
                        fontWeight: 700,
                        display: "block",
                        marginBottom: 2,
                      }}
                    >
                      Physical reaction required:
                    </span>
                    Motors halt, status LED alters, or on-device screen displays &quot;FROZEN&quot;.
                  </td>
                  <td className="p-4 align-top text-right">
                    <div
                      style={{
                        fontFamily: "var(--d)",
                        fontSize: 28,
                        color: "var(--hot)",
                        lineHeight: 1,
                      }}
                    >
                      {PARTNER_CAMPAIGN_CONFIG.rewards.hardware.amountUsdg}{" "}
                      <span style={{ fontSize: 16 }}>USDG</span>
                    </div>
                    <span style={{ fontSize: 10, color: "var(--dim)", fontFamily: "var(--m)" }}>
                      per accepted submission
                    </span>
                  </td>
                </tr>

                <tr className="hover:bg-[var(--bg-panel)]/50 transition-colors">
                  <td className="p-4 align-top">
                    <span
                      className="badge"
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: "3px 8px",
                        border: "1px solid var(--ln-strong)",
                      }}
                    >
                      {PARTNER_CAMPAIGN_CONFIG.rewards.simulation.label.toUpperCase()}
                    </span>
                  </td>
                  <td className="p-4 align-top" style={{ color: "var(--mut)", lineHeight: 1.5 }}>
                    <strong style={{ color: "var(--ink)", display: "block", marginBottom: 4 }}>
                      Autonomous Software Simulation / SITL
                    </strong>
                    {PARTNER_CAMPAIGN_CONFIG.rewards.simulation.definition} Entire simulation canvas
                    and terminal environment must be clearly visible.
                  </td>
                  <td className="p-4 align-top" style={{ color: "var(--mut)", lineHeight: 1.5 }}>
                    <span
                      style={{
                        color: "var(--ink)",
                        fontWeight: 700,
                        display: "block",
                        marginBottom: 2,
                      }}
                    >
                      Bundler simulation intercept:
                    </span>
                    Rejection log (<code style={{ color: "var(--hot)" }}>AA33 MachineFrozen()</code>
                    ) clearly visible in console.
                  </td>
                  <td className="p-4 align-top text-right">
                    <div
                      style={{
                        fontFamily: "var(--d)",
                        fontSize: 28,
                        color: "var(--ink)",
                        lineHeight: 1,
                      }}
                    >
                      {PARTNER_CAMPAIGN_CONFIG.rewards.simulation.amountUsdg}{" "}
                      <span style={{ fontSize: 16 }}>USDG</span>
                    </div>
                    <span style={{ fontSize: 10, color: "var(--dim)", fontFamily: "var(--m)" }}>
                      per accepted submission
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div
            className="panel p-4"
            style={{
              background: "rgba(255, 90, 31, 0.04)",
              border: "1px solid rgba(255, 90, 31, 0.25)",
              display: "flex",
              alignItems: "flex-start",
              gap: 12,
              fontFamily: "var(--m)",
              fontSize: 12,
              color: "var(--mut)",
              lineHeight: 1.5,
            }}
          >
            <span style={{ color: "var(--hot)", fontWeight: 800 }}>★</span>
            <div>
              <strong style={{ color: "var(--ink)" }}>Pool Depletion Rule:</strong> If the remaining
              pool falls below 100 USDG, subsequent physical hardware submissions may still be
              admitted under the 25 USDG simulation tier upon participant agreement.
            </div>
          </div>
        </section>

        {/* 5. HOW IT WORKS (6 STEPS RECORDING CHECKLIST) */}
        <section className="py-16 border-b border-[var(--ln)]">
          <div className="text-center max-w-2xl mx-auto mb-14">
            <span className="cap text-xs text-[var(--hot)] tracking-widest">
              Participant Protocol
            </span>
            <h2
              className="text-3xl sm:text-5xl font-bold uppercase tracking-tight text-[var(--ink)] mt-1"
              style={{ fontFamily: "var(--d)" }}
            >
              How It Works: 6-Step Recording
            </h2>
            <p
              className="text-xs font-mono text-[var(--dim)] text-center"
              style={{ margin: "12px auto 0", textAlign: "center" }}
            >
              One take, no cuts, 2–5 minutes. Screen and machine (or simulator) clearly visible.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mb-8">
            {[
              {
                num: "01",
                title: "Machine or Simulator Running",
                desc: "Show your machine or simulator active, with the temporary verification code visible on screen.",
              },
              {
                num: "02",
                title: "Register Machine Passport",
                desc: "Register its Machine Passport on hephfleet.tech until the passport page renders successfully.",
              },
              {
                num: "03",
                title: "First Machine Payment",
                desc: "Machine triggers a payment from its capped smart account (Machine Pay) and confirms success.",
              },
              {
                num: "04",
                title: "Freeze & Rejection Proof",
                desc: "Operator engages Kill Switch from Anvil/Fleet, then machine payment attempt is cleanly rejected.",
              },
              {
                num: "05",
                title: "Unfreeze & Restored Payment",
                desc: "Operator clicks Unfreeze, machine pays again, and payment succeeds as normal.",
              },
              {
                num: "06",
                title: "Blockscout Verification",
                desc: "Open the freeze, unfreeze, and payment transaction hashes on robinhoodchain.blockscout.com.",
              },
            ].map((step) => (
              <div key={step.num} className="panel" style={{ padding: "24px 20px" }}>
                <span
                  style={{
                    fontFamily: "var(--m)",
                    fontSize: 24,
                    color: "var(--hot)",
                    fontWeight: 800,
                    display: "block",
                    marginBottom: 8,
                  }}
                >
                  {step.num}
                </span>
                <strong
                  style={{
                    display: "block",
                    fontFamily: "var(--d)",
                    fontSize: 20,
                    textTransform: "uppercase",
                    color: "var(--ink)",
                    marginBottom: 8,
                  }}
                >
                  {step.title}
                </strong>
                <p style={{ fontSize: 13, color: "var(--mut)", lineHeight: 1.5, margin: 0 }}>
                  {step.desc}
                </p>
              </div>
            ))}
          </div>

          {/* Until the cohort opens only team wallets are led to a paid registration. */}
          {!isClosed && (!isPreLaunch || isTeamWallet) && (
            <div className="flex flex-wrap justify-center gap-3 mb-8">
              <Link href="/partners/register" className="btn">
                Register your machine →
              </Link>
              <Link href="/docs/partners" className="btn ghost">
                Partner guide and payment script →
              </Link>
            </div>
          )}

          <div className="panel p-5 text-xs font-mono text-[var(--mut)] leading-relaxed">
            <span className="text-[var(--hot)] font-bold">NOTE FOR STEP 4:</span> A rejected payment
            attempt during frozen state does not produce an on-chain transaction hash because the
            UserOp is rejected upfront in the bundler simulation (
            <code className="text-[var(--ink)] font-bold">AA33 MachineFrozen()</code>). The accepted
            proof is the clear rejection log visible on screen, alongside the confirmed on-chain
            freeze and unfreeze transactions.
          </div>
        </section>

        {/* 6. SUBMIT OR NOTIFY SECTION */}
        <section
          id={currentStatus === "open" || teamTestingUnlocked ? "submit-section" : "notify-section"}
          className="py-16 border-b border-[var(--ln)]"
        >
          <div className="max-w-3xl mx-auto">
            {/* Operator Toolbar for Authorized Team Wallets during Pre-Launch */}
            {isPreLaunchAllowed && currentStatus === "opening_early_december" && (
              <div
                className="panel mb-6 flex items-center justify-between flex-wrap gap-3"
                style={{
                  padding: "12px 18px",
                  background: "rgba(255, 90, 31, 0.08)",
                  border: "1px solid var(--hot)",
                  fontFamily: "var(--m)",
                  fontSize: 12,
                }}
              >
                <div className="flex items-center gap-2">
                  <span className="terminal-led active" />
                  <span style={{ color: "var(--hot)", fontWeight: 700 }}>
                    TEAM OPERATOR VERIFIED ({address?.slice(0, 6)}...{address?.slice(-4)})
                  </span>
                  <span className="terminal-divider">/</span>
                  <span style={{ color: "var(--ink)" }}>Pre-Launch Verification Active</span>
                </div>

                <button
                  type="button"
                  onClick={() => setTeamTestingUnlocked(!teamTestingUnlocked)}
                  className="btn"
                  style={{
                    padding: "6px 14px",
                    fontSize: 11,
                    background: teamTestingUnlocked ? "var(--bg-panel)" : "var(--hot)",
                    color: teamTestingUnlocked ? "var(--ink)" : "#000",
                    border: "1px solid var(--hot)",
                  }}
                >
                  {teamTestingUnlocked
                    ? "← VIEW PUBLIC NOTIFY FORM"
                    : "⚡ UNLOCK SUBMISSION FORM →"}
                </button>
              </div>
            )}

            {isClosed ? (
              <div className="panel text-center" style={{ padding: "40px 32px" }}>
                <span className="cap" style={{ color: "var(--hot)", fontWeight: 700 }}>
                  SUBMISSIONS CLOSED
                </span>
                <p style={{ color: "var(--mut)", marginTop: 12 }}>
                  This campaign no longer takes submissions.
                </p>
              </div>
            ) : currentStatus === "opening_early_december" && !teamTestingUnlocked ? (
              /* Mode Opening Early December: NOTIFY ME FORM */
              <div className="panel" style={{ padding: "40px 32px", textAlign: "center" }}>
                <span
                  className="cap"
                  style={{
                    fontSize: 11,
                    color: "var(--hot)",
                    letterSpacing: "0.15em",
                    fontWeight: 700,
                  }}
                >
                  COHORT OPENING SOON
                </span>
                <h2
                  style={{
                    fontFamily: "var(--d)",
                    fontSize: 36,
                    textTransform: "uppercase",
                    color: "var(--ink)",
                    margin: "12px 0 12px",
                  }}
                >
                  Submissions Are Not Open Yet
                </h2>
                <p
                  style={{
                    fontSize: 14,
                    color: "var(--mut)",
                    lineHeight: 1.5,
                    margin: "0 auto 32px",
                    maxWidth: 520,
                    textAlign: "center",
                  }}
                >
                  Leave your email address to be listed for news about the opening of the 1,000 USDG
                  testing pool.
                </p>

                {notifySuccess ? (
                  <div className="p-4 panel border-[var(--hot)]/40 bg-[var(--hot)]/10 text-[var(--hot)] font-mono text-xs">
                    ✓ You are on the notification list.
                  </div>
                ) : (
                  <form
                    onSubmit={handleNotifySubmit}
                    className="flex flex-col sm:flex-row gap-3 max-w-md mx-auto"
                  >
                    <input
                      type="email"
                      required
                      value={notifyEmail}
                      onChange={(e) => setNotifyEmail(e.target.value)}
                      placeholder="builder@university.edu"
                      className="flex-1 px-4 py-3 bg-[var(--bg-card)] border border-[var(--ln)] focus:border-[var(--hot)] text-[var(--ink)] font-mono text-xs placeholder:text-[var(--dim)] outline-none transition-colors"
                    />
                    <button
                      type="submit"
                      disabled={notifyLoading}
                      className="btn disabled:opacity-50"
                    >
                      {notifyLoading ? "Subscribing..." : "Notify Me"}
                    </button>
                  </form>
                )}
                {notifyError && (
                  <div className="mt-4 text-xs font-mono text-red-500">{notifyError}</div>
                )}
              </div>
            ) : (
              /* Mode Open: SUBMISSION FORM (MATCHING /campaign BRUTALIST ARCHITECTURE) */
              <div
                className="panel"
                style={{
                  padding: "40px 32px",
                  border: "2px solid var(--hot)",
                  background: "var(--bg-panel)",
                }}
              >
                <div style={{ marginBottom: 28 }}>
                  <span className="cap" style={{ color: "var(--hot)", fontWeight: 700 }}>
                    OFFICIAL SUBMISSION FORM · ROBINHOOD MAINNET
                  </span>
                  <h2
                    style={{
                      fontFamily: "var(--d)",
                      fontSize: 40,
                      textTransform: "uppercase",
                      margin: "8px 0 8px",
                      color: "var(--ink)",
                    }}
                  >
                    Submit Proof of Testing
                  </h2>
                  <p style={{ color: "var(--mut)", fontSize: 14, margin: 0, lineHeight: 1.5 }}>
                    Connect your operator wallet, provide your on-chain Machine ID, and submit
                    on-chain transaction hashes. All proofs are verified automatically on Robinhood
                    Chain Mainnet before manual review.
                  </p>
                </div>

                {/* Wallet Connection Status Bar */}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "14px 18px",
                    background: "var(--bg)",
                    border: "1px solid var(--ln)",
                    marginBottom: 24,
                    flexWrap: "wrap",
                    gap: 12,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <span className={`terminal-led ${address ? "active" : "danger"}`} />
                    <span style={{ fontFamily: "var(--m)", fontSize: 13 }}>
                      {address ? (
                        <>
                          Connected Operator:{" "}
                          <strong style={{ color: "var(--ink)" }}>
                            {address.slice(0, 6)}...{address.slice(-4)}
                          </strong>
                        </>
                      ) : (
                        "Operator wallet not connected"
                      )}
                    </span>
                  </div>

                  {!address ? (
                    <button
                      type="button"
                      onClick={toggleWallet}
                      className="btn btn-primary"
                      style={{ fontSize: 12, padding: "8px 18px" }}
                    >
                      Connect Wallet
                    </button>
                  ) : (
                    <span className="badge" style={{ fontSize: 10 }}>
                      Network: Robinhood Mainnet 4663
                    </span>
                  )}
                </div>

                {/* Success Banner */}
                {submitSuccess && (
                  <div
                    className="panel"
                    style={{
                      padding: "24px",
                      marginBottom: 24,
                      borderColor: "#22c55e",
                      background: "rgba(34, 197, 94, 0.08)",
                    }}
                  >
                    <strong
                      style={{
                        color: "#22c55e",
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        fontSize: 16,
                        fontFamily: "var(--m)",
                      }}
                    >
                      <span className="terminal-led active" />{" "}
                      {submitSuccess.auto_check_passed
                        ? "SUBMISSION RECORDED:"
                        : "SAVED, BUT SOME CHECKS FAILED:"}{" "}
                      {submitSuccess.submission_number}
                    </strong>
                    <p style={{ margin: "10px 0 14px", color: "var(--ink)", fontSize: 14 }}>
                      Your proof has been received with status:{" "}
                      <strong
                        style={{
                          color: "var(--hot)",
                          fontFamily: "var(--m)",
                          textTransform: "uppercase",
                        }}
                      >
                        {submitSuccess.status}
                      </strong>
                      .{" "}
                      {submitSuccess.auto_check_passed
                        ? "Reviewers will verify your one-take video within 3 business days."
                        : "Fix the points below and send the form again with the same recording code."}
                    </p>
                    {!submitSuccess.auto_check_passed && (
                      <ul style={{ margin: "0 0 14px", paddingLeft: 18, fontSize: 13 }}>
                        {Object.entries(submitSuccess.auto_check_details ?? {}).map(
                          ([key, check]) =>
                            typeof check === "object" && check.passed === false ? (
                              <li key={key}>{check.details}</li>
                            ) : null,
                        )}
                      </ul>
                    )}
                    <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        onClick={() => setSubmitSuccess(null)}
                        className="btn"
                        style={{ fontSize: 12, border: "1px solid var(--ln)" }}
                      >
                        {submitSuccess.auto_check_passed
                          ? "Submit Another Entry"
                          : "Fix And Resend"}
                      </button>
                    </div>
                  </div>
                )}

                {/* Error Banner */}
                {submitError && (
                  <div
                    className="panel bad"
                    style={{
                      padding: "16px 20px",
                      marginBottom: 24,
                      borderColor: "#ef4444",
                      background: "rgba(239, 68, 68, 0.08)",
                    }}
                  >
                    <strong
                      style={{
                        color: "#ef4444",
                        display: "block",
                        fontSize: 14,
                        marginBottom: 4,
                        fontFamily: "var(--m)",
                      }}
                    >
                      ⚡ SUBMISSION REJECTED
                    </strong>
                    <span style={{ fontSize: 13, color: "var(--ink)" }}>{submitError}</span>
                  </div>
                )}

                {/* Main Submission Form */}
                <form onSubmit={handleFormSubmit}>
                  {/* 1. Category / Tier Selection Cards */}
                  <div style={{ marginBottom: 24 }}>
                    <label
                      className="cap"
                      style={{ display: "block", marginBottom: 8, color: "var(--ink)" }}
                    >
                      Select Testing Tier &amp; Grant Category *
                    </label>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                        gap: 14,
                        marginBottom: 12,
                      }}
                    >
                      <div
                        onClick={() => setForm({ ...form, category: "robot_hardware" })}
                        style={{
                          padding: "16px 20px",
                          border:
                            form.category.includes("hardware") ||
                            form.category === "ev_charger" ||
                            form.category === "university_lab"
                              ? "2px solid var(--hot)"
                              : "1px solid var(--ln)",
                          background:
                            form.category.includes("hardware") ||
                            form.category === "ev_charger" ||
                            form.category === "university_lab"
                              ? "rgba(255, 90, 31, 0.06)"
                              : "var(--bg)",
                          cursor: "pointer",
                          transition: "all 0.15s ease",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            marginBottom: 6,
                          }}
                        >
                          <span style={{ fontWeight: 800, color: "var(--ink)", fontSize: 16 }}>
                            100 USDG · Physical Hardware
                          </span>
                          <span className="badge" style={{ fontSize: 10 }}>
                            10 SLOTS
                          </span>
                        </div>
                        <div style={{ fontSize: 12, color: "var(--mut)", lineHeight: 1.4 }}>
                          Physical robot arm, mobile robot, drone, EV charger, or IoT machine.
                          Camera must capture visible reaction when frozen.
                        </div>
                      </div>

                      <div
                        onClick={() => setForm({ ...form, category: "robot_simulation" })}
                        style={{
                          padding: "16px 20px",
                          border:
                            form.category === "robot_simulation" ||
                            form.category === "drone" ||
                            form.category === "other"
                              ? "2px solid var(--hot)"
                              : "1px solid var(--ln)",
                          background:
                            form.category === "robot_simulation" ||
                            form.category === "drone" ||
                            form.category === "other"
                              ? "rgba(255, 90, 31, 0.06)"
                              : "var(--bg)",
                          cursor: "pointer",
                          transition: "all 0.15s ease",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            marginBottom: 6,
                          }}
                        >
                          <span style={{ fontWeight: 800, color: "var(--ink)", fontSize: 16 }}>
                            25 USDG · Autonomous Simulation
                          </span>
                          <span className="badge" style={{ fontSize: 10 }}>
                            40 SLOTS
                          </span>
                        </div>
                        <div style={{ fontSize: 12, color: "var(--mut)", lineHeight: 1.4 }}>
                          PX4 / ArduPilot SITL, Gazebo, Isaac Sim, MuJoCo, OCPP simulator. Rejection
                          log AA33 MachineFrozen() visible on screen.
                        </div>
                      </div>
                    </div>

                    {/* Sub-Category Dropdown */}
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setCategorySelectOpen(!categorySelectOpen)}
                        className="w-full px-4 py-3 bg-[var(--bg-card)] border border-[var(--ln)] hover:border-[var(--hot)] focus:border-[var(--hot)] text-[var(--ink)] font-mono text-xs flex items-center justify-between transition-colors text-left"
                      >
                        <div className="flex items-center gap-3">
                          {(() => {
                            const selected = CATEGORY_OPTIONS.find(
                              (c) => c.value === form.category,
                            );
                            return (
                              <>
                                <CategoryIcon type={selected?.icon || "other"} />
                                <span>Specific Profile: {selected?.label}</span>
                                <span className="badge text-[10px]">{selected?.badge}</span>
                              </>
                            );
                          })()}
                        </div>
                        <span className="text-[var(--dim)] text-xs">
                          {categorySelectOpen ? "▲" : "▼"}
                        </span>
                      </button>

                      {categorySelectOpen && (
                        <div className="absolute top-full left-0 right-0 z-30 mt-1 border border-[var(--ln-strong)] bg-[var(--bg-card)] shadow-2xl divide-y divide-[var(--ln)]">
                          {CATEGORY_OPTIONS.map((c) => (
                            <button
                              key={c.value}
                              type="button"
                              onClick={() => {
                                setForm({ ...form, category: c.value });
                                setCategorySelectOpen(false);
                              }}
                              className={`w-full px-4 py-3 text-left font-mono text-xs flex items-center justify-between hover:bg-[var(--bg-panel)] transition-colors ${
                                form.category === c.value
                                  ? "bg-[var(--hot)]/10 text-[var(--hot)]"
                                  : "text-[var(--ink)]"
                              }`}
                            >
                              <div className="flex items-center gap-3">
                                <CategoryIcon type={c.icon} />
                                <span>{c.label}</span>
                              </div>
                              <span className="badge text-[10px]">{c.badge}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 2. Identity & Model */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                      gap: 16,
                      marginBottom: 20,
                    }}
                  >
                    <div>
                      <label
                        className="cap"
                        style={{ display: "block", marginBottom: 8, color: "var(--ink)" }}
                      >
                        Project or Team Name *
                      </label>
                      <input
                        type="text"
                        required
                        value={form.projectName}
                        onChange={(e) => setForm({ ...form, projectName: e.target.value })}
                        placeholder="e.g. Stanford Autonomous Rover Team"
                        style={{
                          width: "100%",
                          padding: "12px 14px",
                          background: "var(--bg-input)",
                          border: "1px solid var(--ln)",
                          color: "var(--ink)",
                          fontFamily: "var(--m)",
                          fontSize: 13,
                          outline: "none",
                        }}
                      />
                      <span
                        style={{
                          fontSize: 11,
                          color: "var(--dim)",
                          marginTop: 4,
                          display: "block",
                          fontFamily: "var(--m)",
                        }}
                      >
                        Team or builder name for review &amp; public roster
                      </span>
                    </div>

                    <div>
                      <label
                        className="cap"
                        style={{ display: "block", marginBottom: 8, color: "var(--ink)" }}
                      >
                        Hardware / Simulator Model *
                      </label>
                      <input
                        type="text"
                        required
                        value={form.hardwareOrSimulator}
                        onChange={(e) => setForm({ ...form, hardwareOrSimulator: e.target.value })}
                        placeholder="e.g. SO-101 Arm + LeRobot, PX4 SITL, OCPP Sim"
                        style={{
                          width: "100%",
                          padding: "12px 14px",
                          background: "var(--bg-input)",
                          border: "1px solid var(--ln)",
                          color: "var(--ink)",
                          fontFamily: "var(--m)",
                          fontSize: 13,
                          outline: "none",
                        }}
                      />
                      <span
                        style={{
                          fontSize: 11,
                          color: "var(--dim)",
                          marginTop: 4,
                          display: "block",
                          fontFamily: "var(--m)",
                        }}
                      >
                        Specific hardware stack or simulator environment
                      </span>
                    </div>
                  </div>

                  {/* 3. Machine ID & Temporary Recording Code */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                      gap: 16,
                      marginBottom: 20,
                    }}
                  >
                    <div>
                      <label
                        className="cap"
                        style={{ display: "block", marginBottom: 8, color: "var(--ink)" }}
                      >
                        Machine ID (Passport Hex) *
                      </label>
                      <input
                        type="text"
                        required
                        value={form.machineId}
                        onChange={(e) => setForm({ ...form, machineId: e.target.value })}
                        placeholder="0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e"
                        style={{
                          width: "100%",
                          padding: "12px 14px",
                          background: "var(--bg-input)",
                          border: "1px solid var(--ln)",
                          color: "var(--ink)",
                          fontFamily: "var(--m)",
                          fontSize: 13,
                          outline: "none",
                        }}
                      />
                      <span
                        style={{
                          fontSize: 11,
                          color: "var(--dim)",
                          marginTop: 4,
                          display: "block",
                          fontFamily: "var(--m)",
                        }}
                      >
                        Must be registered on-chain in MachineRegistry mainnet
                      </span>
                    </div>

                    <div>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: 8,
                        }}
                      >
                        <label className="cap" style={{ color: "var(--ink)", margin: 0 }}>
                          Temporary Recording Code *
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setTempCodeModalOpen(true);
                            if (!tempCode) handleGenerateCode();
                          }}
                          className="text-[var(--hot)] hover:underline"
                          style={{
                            fontSize: 11,
                            fontFamily: "var(--m)",
                            cursor: "pointer",
                            background: "none",
                            border: "none",
                          }}
                        >
                          Generate Code →
                        </button>
                      </div>
                      <input
                        type="text"
                        required
                        value={form.tempCode}
                        onChange={(e) => setForm({ ...form, tempCode: e.target.value })}
                        placeholder="HTP-REC-XXXX"
                        style={{
                          width: "100%",
                          padding: "12px 14px",
                          background: "var(--bg-input)",
                          border: "1px solid var(--ln)",
                          color: "var(--ink)",
                          fontFamily: "var(--m)",
                          fontSize: 13,
                          textTransform: "uppercase",
                          outline: "none",
                        }}
                      />
                      <span
                        style={{
                          fontSize: 11,
                          color: "var(--dim)",
                          marginTop: 4,
                          display: "block",
                          fontFamily: "var(--m)",
                        }}
                      >
                        Cryptographic verification code shown in your one-take video
                      </span>
                    </div>
                  </div>

                  {/* 4. On-Chain Verification Box (Card Callout Matching /campaign) */}
                  <div
                    style={{
                      padding: "20px",
                      background: "rgba(255, 90, 31, 0.04)",
                      border: "1px solid rgba(255, 90, 31, 0.2)",
                      marginBottom: 20,
                    }}
                  >
                    <span
                      className="cap"
                      style={{
                        color: "var(--hot)",
                        display: "block",
                        marginBottom: 14,
                        fontWeight: 700,
                      }}
                    >
                      ON-CHAIN KILL-SWITCH &amp; MACHINE PAY PROOFS (ROBINHOOD MAINNET 4663)
                    </span>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                        gap: 16,
                        marginBottom: 16,
                      }}
                    >
                      <div>
                        <label
                          className="cap"
                          style={{ display: "block", marginBottom: 6, color: "var(--ink)" }}
                        >
                          Freeze Tx Hash *
                        </label>
                        <input
                          type="text"
                          required
                          value={form.txHashFreeze}
                          onChange={(e) => setForm({ ...form, txHashFreeze: e.target.value })}
                          placeholder="0x..."
                          style={{
                            width: "100%",
                            padding: "10px 12px",
                            background: "var(--bg-input)",
                            border: "1px solid var(--ln)",
                            color: "var(--ink)",
                            fontFamily: "var(--m)",
                            fontSize: 12,
                            outline: "none",
                          }}
                        />
                        <span
                          style={{
                            fontSize: 10,
                            color: "var(--dim)",
                            marginTop: 2,
                            display: "block",
                            fontFamily: "var(--m)",
                          }}
                        >
                          Tx when operator engaged Kill Switch in Anvil
                        </span>
                      </div>

                      <div>
                        <label
                          className="cap"
                          style={{ display: "block", marginBottom: 6, color: "var(--ink)" }}
                        >
                          Unfreeze Tx Hash *
                        </label>
                        <input
                          type="text"
                          required
                          value={form.txHashUnfreeze}
                          onChange={(e) => setForm({ ...form, txHashUnfreeze: e.target.value })}
                          placeholder="0x..."
                          style={{
                            width: "100%",
                            padding: "10px 12px",
                            background: "var(--bg-input)",
                            border: "1px solid var(--ln)",
                            color: "var(--ink)",
                            fontFamily: "var(--m)",
                            fontSize: 12,
                            outline: "none",
                          }}
                        />
                        <span
                          style={{
                            fontSize: 10,
                            color: "var(--dim)",
                            marginTop: 2,
                            display: "block",
                            fontFamily: "var(--m)",
                          }}
                        >
                          Tx when operator restored machine operations
                        </span>
                      </div>
                    </div>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                        gap: 16,
                      }}
                    >
                      <div>
                        <label
                          className="cap"
                          style={{ display: "block", marginBottom: 6, color: "var(--ink)" }}
                        >
                          Payment Tx 1 (Pre-Freeze) *
                        </label>
                        <input
                          type="text"
                          required
                          value={form.txHashPaymentPre}
                          onChange={(e) => setForm({ ...form, txHashPaymentPre: e.target.value })}
                          placeholder="0x..."
                          style={{
                            width: "100%",
                            padding: "10px 12px",
                            background: "var(--bg-input)",
                            border: "1px solid var(--ln)",
                            color: "var(--ink)",
                            fontFamily: "var(--m)",
                            fontSize: 12,
                            outline: "none",
                          }}
                        />
                        <span
                          style={{
                            fontSize: 10,
                            color: "var(--dim)",
                            marginTop: 2,
                            display: "block",
                            fontFamily: "var(--m)",
                          }}
                        >
                          First successful payment from machine smart account
                        </span>
                      </div>

                      <div>
                        <label
                          className="cap"
                          style={{ display: "block", marginBottom: 6, color: "var(--ink)" }}
                        >
                          Payment Tx 2 (Post-Unfreeze) *
                        </label>
                        <input
                          type="text"
                          required
                          value={form.txHashPaymentPost}
                          onChange={(e) => setForm({ ...form, txHashPaymentPost: e.target.value })}
                          placeholder="0x..."
                          style={{
                            width: "100%",
                            padding: "10px 12px",
                            background: "var(--bg-input)",
                            border: "1px solid var(--ln)",
                            color: "var(--ink)",
                            fontFamily: "var(--m)",
                            fontSize: 12,
                            outline: "none",
                          }}
                        />
                        <span
                          style={{
                            fontSize: 10,
                            color: "var(--dim)",
                            marginTop: 2,
                            display: "block",
                            fontFamily: "var(--m)",
                          }}
                        >
                          Subsequent successful payment after unfreeze
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* 5. Video Recording URL */}
                  <div style={{ marginBottom: 20 }}>
                    <label
                      className="cap"
                      style={{ display: "block", marginBottom: 8, color: "var(--ink)" }}
                    >
                      Video Recording URL * (YouTube, Google Drive, or X.com)
                    </label>
                    <input
                      type="url"
                      required
                      value={form.videoUrl}
                      onChange={(e) => setForm({ ...form, videoUrl: e.target.value })}
                      placeholder="https://youtube.com/watch?v=... or Google Drive link"
                      style={{
                        width: "100%",
                        padding: "12px 14px",
                        background: "var(--bg-input)",
                        border: "1px solid var(--ln)",
                        color: "var(--ink)",
                        fontFamily: "var(--m)",
                        fontSize: 13,
                        outline: "none",
                      }}
                    />
                    <span
                      style={{
                        fontSize: 11,
                        color: "var(--dim)",
                        marginTop: 4,
                        display: "block",
                        fontFamily: "var(--m)",
                      }}
                    >
                      One continuous take (2–5 min), no cuts. Camera &amp; screen visible.
                    </span>
                  </div>

                  {/* 6. Payout Wallet & Contact Information */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                      gap: 16,
                      marginBottom: 24,
                    }}
                  >
                    <div>
                      <label
                        className="cap"
                        style={{ display: "block", marginBottom: 8, color: "var(--ink)" }}
                      >
                        USDG Payout Wallet Address *
                      </label>
                      <input
                        type="text"
                        required
                        value={form.payoutWallet || address || ""}
                        onChange={(e) => setForm({ ...form, payoutWallet: e.target.value })}
                        placeholder="0x..."
                        style={{
                          width: "100%",
                          padding: "12px 14px",
                          background: "var(--bg-input)",
                          border: "1px solid var(--ln)",
                          color: "var(--ink)",
                          fontFamily: "var(--m)",
                          fontSize: 13,
                          outline: "none",
                        }}
                      />
                      <span
                        style={{
                          fontSize: 11,
                          color: "var(--dim)",
                          marginTop: 4,
                          display: "block",
                          fontFamily: "var(--m)",
                        }}
                      >
                        Native EVM address on Robinhood Chain to receive grant disbursement
                      </span>
                    </div>

                    <div>
                      <label
                        className="cap"
                        style={{ display: "block", marginBottom: 8, color: "var(--ink)" }}
                      >
                        Contact Information * (Email, @X handle, or Telegram)
                      </label>
                      <input
                        type="text"
                        required
                        value={form.contact}
                        onChange={(e) => setForm({ ...form, contact: e.target.value })}
                        placeholder="builder@domain.com or @handle"
                        style={{
                          width: "100%",
                          padding: "12px 14px",
                          background: "var(--bg-input)",
                          border: "1px solid var(--ln)",
                          color: "var(--ink)",
                          fontFamily: "var(--m)",
                          fontSize: 13,
                          outline: "none",
                        }}
                      />
                      <span
                        style={{
                          fontSize: 11,
                          color: "var(--dim)",
                          marginTop: 4,
                          display: "block",
                          fontFamily: "var(--m)",
                        }}
                      >
                        Private · Used only for reviewer inquiries and payout confirmation
                      </span>
                    </div>
                  </div>

                  {/* 7. Brutalist Checkboxes */}
                  <div style={{ marginBottom: 16 }}>
                    <BrutalistCheckbox
                      checked={form.showPublic}
                      onChange={(val) => setForm({ ...form, showPublic: val })}
                      label="Display project name and video proof publicly in the Accepted Partners list below"
                    />
                  </div>

                  <div style={{ marginBottom: 28 }}>
                    <BrutalistCheckbox
                      required
                      accent
                      checked={form.agreedRules}
                      onChange={(val) => setForm({ ...form, agreedRules: val })}
                      label="I certify that this video is one uncut take of our machine/simulator, and all transactions were signed on Robinhood Chain Mainnet."
                    />
                  </div>

                  {/* 8. Submit CTA Button */}
                  <button
                    type="submit"
                    disabled={submitting || !address}
                    className="btn btn-primary"
                    style={{
                      width: "100%",
                      padding: "16px",
                      fontSize: 15,
                      fontWeight: 800,
                      justifyContent: "center",
                      letterSpacing: "0.05em",
                    }}
                  >
                    {submitting ? (
                      <>
                        <span className="terminal-led active" /> VERIFYING ON-CHAIN PROOFS...
                      </>
                    ) : !address ? (
                      "CONNECT WALLET TO SUBMIT"
                    ) : (
                      `SUBMIT ${form.category.includes("hardware") || form.category === "ev_charger" || form.category === "university_lab" ? "$100" : "$25"} USDG TESTING PROOF`
                    )}
                  </button>
                </form>
              </div>
            )}
          </div>
        </section>

        {/* 7. ACCEPTED PARTNERS LIST (PUBLIC) */}
        <section className="py-16 border-b border-[var(--ln)]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
            <div>
              <span className="cap text-xs text-[var(--hot)] tracking-widest">Verified Cohort</span>
              <h2
                className="text-3xl font-bold uppercase tracking-tight text-[var(--ink)] mt-1"
                style={{ fontFamily: "var(--d)" }}
              >
                Accepted Testing Partners
              </h2>
            </div>
            <div className="font-mono text-xs text-[var(--dim)]">
              {acceptedList.length} partners accepted
            </div>
          </div>

          {loading ? (
            <div className="panel p-12 text-center font-mono text-xs text-[var(--dim)]">
              Loading partner submissions...
            </div>
          ) : acceptedList.length === 0 ? (
            <div className="panel p-12 text-center font-mono text-xs text-[var(--dim)]">
              No accepted submissions yet.
            </div>
          ) : (
            <div className="panel overflow-x-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-[var(--ln)] bg-[var(--bg-panel)] text-[var(--dim)] uppercase">
                  <tr>
                    <th className="p-4">Submission</th>
                    <th className="p-4">Project</th>
                    <th className="p-4">Category</th>
                    <th className="p-4">Machine ID</th>
                    <th className="p-4">Reward</th>
                    <th className="p-4">Payout Tx</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ln)]">
                  {acceptedList.map((partner) => (
                    <tr
                      key={partner.id}
                      className="hover:bg-[var(--bg-panel)]/50 transition-colors"
                    >
                      <td className="p-4 text-[var(--hot)] font-bold">
                        {partner.submissionNumber}
                      </td>
                      <td className="p-4 text-[var(--ink)] font-bold">{partner.projectName}</td>
                      <td className="p-4 text-[var(--mut)]">
                        <span className="badge text-[10px]">{partner.category}</span>
                      </td>
                      <td className="p-4 text-[var(--dim)]">
                        <Link
                          href={`/passport/${partner.machineId}`}
                          className="hover:text-[var(--hot)] underline"
                        >
                          {partner.machineId.slice(0, 10)}…{partner.machineId.slice(-6)}
                        </Link>
                      </td>
                      <td className="p-4 text-[var(--ink)] font-bold">
                        {partner.rewardAmountUsdg} USDG
                      </td>
                      <td className="p-4">
                        {partner.payoutTxHash ? (
                          <a
                            href={`https://robinhoodchain.blockscout.com/tx/${partner.payoutTxHash}`}
                            target="_blank"
                            rel="noreferrer"
                            className="badge ok"
                          >
                            Verified ↗
                          </a>
                        ) : (
                          <span className="badge warn">In disbursement</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 8. COMING SOON FOR PARTNERS */}
        <section className="py-12 border-b border-[var(--ln)]">
          <div className="panel p-6 text-center">
            <div className="cap text-[10px] text-[var(--dim)] tracking-widest mb-2">
              Tooling In Active Development
            </div>
            <div className="font-mono text-sm sm:text-base text-[var(--ink)] font-bold uppercase tracking-wider">
              LeRobot plugin · ROS 2 package · Coming soon
            </div>
          </div>
        </section>

        {/* 9. RULES & FAQ (ACCORDION) */}
        <section className="py-16 border-b border-[var(--ln)]">
          <div style={{ textAlign: "center", marginBottom: 36 }}>
            <span
              className="cap"
              style={{
                display: "block",
                fontSize: 11,
                color: "var(--hot)",
                letterSpacing: "0.15em",
                fontWeight: 700,
                marginBottom: 8,
              }}
            >
              TRANSPARENCY &amp; CLARIFICATIONS
            </span>
            <h2
              style={{
                fontFamily: "var(--d)",
                fontSize: 36,
                textTransform: "uppercase",
                letterSpacing: "-0.01em",
                color: "var(--ink)",
                margin: 0,
              }}
            >
              Rules &amp; FAQ
            </h2>
          </div>

          <div
            style={{
              maxWidth: 840,
              margin: "0 auto",
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            {FAQ_ITEMS.map((faq, i) => {
              const isOpen = openFaq === i;
              return (
                <div
                  key={i}
                  className="panel"
                  style={{
                    padding: 0,
                    cursor: "pointer",
                    border: isOpen ? "1px solid var(--hot)" : "1px solid var(--ln)",
                    boxShadow: isOpen ? "0 0 16px rgba(255, 90, 31, 0.08)" : "none",
                    transition: "border-color 0.15s ease",
                  }}
                  onClick={() => setOpenFaq(isOpen ? null : i)}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "20px 24px",
                    }}
                  >
                    <h3
                      style={{
                        fontFamily: "var(--d)",
                        fontSize: 22,
                        textTransform: "uppercase",
                        color: isOpen ? "var(--hot)" : "var(--ink)",
                        margin: 0,
                        paddingRight: 16,
                      }}
                    >
                      {faq.q}
                    </h3>
                    <span
                      style={{
                        fontFamily: "var(--m)",
                        fontSize: 18,
                        fontWeight: 700,
                        color: isOpen ? "var(--hot)" : "var(--dim)",
                        flexShrink: 0,
                      }}
                    >
                      {isOpen ? "−" : "+"}
                    </span>
                  </div>
                  {isOpen && (
                    <div
                      style={{
                        padding: "0 24px 20px",
                        borderTop: "1px solid var(--ln)",
                        paddingTop: 16,
                      }}
                    >
                      <p
                        style={{
                          fontSize: 14,
                          color: "var(--mut)",
                          lineHeight: 1.6,
                          margin: 0,
                        }}
                      >
                        {faq.a}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* 10. FOOTER DISCLAIMER */}
        <footer className="py-12 border-t border-[var(--ln)] text-center font-mono text-[10px] text-[var(--dim)]">
          <div className="space-y-2">
            <p>
              Participation implies no affiliation or endorsement in either direction. LeRobot and
              Hugging Face are trademarks of Hugging Face, Inc. ROS is a trademark of Open Robotics.
            </p>
            <p>© 2026 HEPH Protocol · All on-chain proofs verified on Robinhood Chain Mainnet.</p>
          </div>
        </footer>
      </div>

      {/* MODAL: START RECORDING TEMPORARY CODE */}
      {tempCodeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="card w-full max-w-md p-6 text-[var(--ink)] space-y-6 shadow-2xl">
            <div className="flex items-center justify-between pb-4 border-b border-[var(--ln)]">
              <span className="cap text-xs text-[var(--hot)] font-bold">
                Temporary Recording Code
              </span>
              <button
                type="button"
                onClick={() => setTempCodeModalOpen(false)}
                className="text-xs font-mono text-[var(--dim)] hover:text-[var(--ink)]"
              >
                ✕ CLOSE
              </button>
            </div>

            <div>
              <p className="text-xs font-sans text-[var(--mut)] mb-4 leading-relaxed">
                Display or speak this code at the start of your 1-take video recording alongside a
                visible clock. This code is bound to your connected wallet and remains valid for 2
                hours.
              </p>

              {codeError && (
                <p className="mb-3 text-xs font-mono text-red-500" role="alert">
                  {codeError}
                </p>
              )}
              {generatingCode ? (
                <div className="p-4 panel text-center font-mono text-xs text-[var(--hot)]">
                  Generating verification code...
                </div>
              ) : tempCode ? (
                <div className="p-4 panel border-[var(--hot)] text-center space-y-2">
                  <div
                    className="text-2xl font-bold tracking-widest text-[var(--hot)] uppercase"
                    style={{ fontFamily: "var(--d)" }}
                  >
                    {tempCode}
                  </div>
                  <div className="font-mono text-[10px] text-[var(--dim)]">
                    Valid for 2 hours · Used up once your submission passes the checks
                    {tempCodeExpiresAt &&
                      ` (Expires: ${new Date(tempCodeExpiresAt).toLocaleTimeString()})`}
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleGenerateCode}
                  className="btn w-full text-center justify-center"
                >
                  Generate Code
                </button>
              )}
            </div>

            {tempCode && (
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => copyToClipboard(tempCode, setCodeCopied)}
                  className="btn ghost flex-1 text-center justify-center !py-2.5 text-xs"
                >
                  {codeCopied ? "Copied!" : "Copy Code"}
                </button>
                <button
                  type="button"
                  onClick={() => setTempCodeModalOpen(false)}
                  className="btn flex-1 text-center justify-center !py-2.5 text-xs"
                >
                  Done
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {captcha.prompt}
    </main>
  );
}
export default PartnersView;
