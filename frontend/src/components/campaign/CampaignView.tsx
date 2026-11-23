"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import Link from "next/link";
import { useSignMessage } from "wagmi";
import { useWallet } from "@/providers/WalletContext";
import { API_BASE_URL } from "@/lib/api";

export const MACHINE_TYPES = [
  {
    id: "robot",
    name: "Autonomous Robot",
    badge: "UGV / ROVER",
    desc: "Differential drive, rovers, delivery robots, micro-ROS / ROS2",
  },
  {
    id: "drone",
    name: "Aerial Drone",
    badge: "UAV / FLIGHT",
    desc: "Quadcopters, fixed-wing, PX4 / ArduPilot flight units",
  },
  {
    id: "charger",
    name: "Smart EV Charger",
    badge: "DOCK / STATION",
    desc: "OCPP-compliant smart chargers, battery swap hubs, power docks",
  },
  {
    id: "other",
    name: "Other Physical Machine",
    badge: "CUSTOM HARDWARE",
    desc: "Custom embedded MCU, ESP32, Raspberry Pi, hardware terminals",
  },
] as const;

function MachineIcon({ type }: { type: string }) {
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
          {/* UGV Chassis & Top Optical Sensor */}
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
          {/* Quadcopter X-Frame & Rotors */}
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
          {/* Industrial Charging Dock & Terminal */}
          <rect x="4" y="3" width="8" height="14" rx="1" />
          <rect x="6.5" y="5.5" width="3" height="2.5" rx="0.5" />
          <path d="M12 7h2a1.5 1.5 0 0 1 1.5 1.5v3.5a1.5 1.5 0 0 1-1.5 1.5h-1" />
          <rect x="12" y="12.5" width="2.5" height="3" rx="0.5" />
          <line x1="2.5" y1="17" x2="13.5" y2="17" />
        </svg>
      );
    default:
      // "other" Integrated Circuit Hardware Package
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

function CustomMachineTypeSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (val: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selected = MACHINE_TYPES.find((m) => m.id === value) ?? MACHINE_TYPES[0];

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  return (
    <div ref={containerRef} style={{ position: "relative" }}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        style={{
          width: "100%",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "10px 14px",
          background: "var(--bg-input)",
          border: open ? "1px solid var(--hot)" : "1px solid var(--ln)",
          color: "var(--ink)",
          cursor: "pointer",
          fontFamily: "var(--m)",
          fontSize: "13px",
          outline: open ? "1px solid var(--hot)" : "none",
          transition: "border-color 0.15s ease",
          textAlign: "left",
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 28,
              height: 28,
              background: "var(--bg-panel)",
              border: "1px solid var(--ln-strong)",
              color: "var(--hot)",
              flexShrink: 0,
            }}
          >
            <MachineIcon type={selected.id} />
          </div>
          <div>
            <span
              style={{ fontWeight: 700, color: "var(--ink)", display: "block", lineHeight: 1.2 }}
            >
              {selected.name}
            </span>
            <span
              style={{
                fontSize: 9,
                color: "var(--dim)",
                textTransform: "uppercase",
                letterSpacing: "0.06em",
                fontFamily: "var(--m)",
              }}
            >
              TYPE: {selected.badge}
            </span>
          </div>
        </div>
        <span
          style={{
            color: "var(--hot)",
            fontFamily: "var(--m)",
            fontSize: "10px",
            transform: open ? "rotate(180deg)" : "rotate(0deg)",
            transition: "transform 0.15s ease",
            marginLeft: 8,
          }}
        >
          ▼
        </span>
      </button>

      {open && (
        <div
          role="listbox"
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            right: 0,
            background: "var(--bg-card)",
            border: "1px solid var(--ln-strong)",
            boxShadow: "var(--card-shadow, 0 8px 24px rgba(0,0,0,0.15))",
            zIndex: 100,
            maxHeight: 280,
            overflowY: "auto",
          }}
        >
          {MACHINE_TYPES.map((t) => {
            const isSelected = t.id === value;
            return (
              <div
                key={t.id}
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange(t.id);
                  setOpen(false);
                }}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 12,
                  padding: "10px 14px",
                  cursor: "pointer",
                  borderBottom: "1px solid var(--ln)",
                  background: isSelected ? "rgba(255, 90, 31, 0.08)" : "transparent",
                  color: "var(--ink)",
                  transition: "background 0.1s ease",
                }}
                onMouseEnter={(e) => {
                  if (!isSelected) e.currentTarget.style.background = "var(--bg-panel)";
                }}
                onMouseLeave={(e) => {
                  if (!isSelected) e.currentTarget.style.background = "transparent";
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 30,
                    height: 30,
                    background: isSelected ? "rgba(255, 90, 31, 0.12)" : "var(--bg-panel)",
                    border: isSelected ? "1px solid var(--hot)" : "1px solid var(--ln)",
                    color: isSelected ? "var(--hot)" : "var(--ink)",
                    flexShrink: 0,
                    marginTop: 2,
                  }}
                >
                  <MachineIcon type={t.id} />
                </div>
                <div style={{ flex: 1 }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <strong
                      style={{ fontSize: 13, color: isSelected ? "var(--hot)" : "var(--ink)" }}
                    >
                      {t.name}
                    </strong>
                    {isSelected && (
                      <span className="badge hot" style={{ fontSize: 9, padding: "1px 6px" }}>
                        SELECTED
                      </span>
                    )}
                  </div>
                  <p
                    style={{
                      margin: "2px 0 0",
                      fontSize: 11,
                      color: "var(--mut)",
                      lineHeight: 1.3,
                    }}
                  >
                    {t.desc}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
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
      <span
        style={{
          flex: 1,
          color: checked ? "var(--ink)" : "var(--mut)",
          transition: "color 0.15s ease",
        }}
      >
        {label}
      </span>
    </label>
  );
}

export interface CampaignStatusData {
  status: "open" | "upcoming" | "closed" | "extended";
  opensAt: string;
  closesAt: string;
  extendedUntil: string | null;
  serverTime: string;
  slots: {
    real_machine: {
      total: number;
      claimed: number;
      remaining: number;
      waitingList: number;
      isFull: boolean;
    };
    passport: {
      total: number;
      claimed: number;
      remaining: number;
      waitingList: number;
      isFull: boolean;
    };
  };
}

export interface CommunityMachineItem {
  machineId: string;
  tier: string;
  machineType: string | null;
  xHandle: string | null;
  reviewedAt: string;
}

interface CampaignViewProps {
  initialStatus?: CampaignStatusData | null;
}

export function CampaignView({ initialStatus }: CampaignViewProps) {
  const { address, isConnected, connectWallet, targetChain } = useWallet();
  const { signMessageAsync } = useSignMessage();

  // Live status data
  const [statusData, setStatusData] = useState<CampaignStatusData | null>(initialStatus ?? null);
  const [communityMachines, setCommunityMachines] = useState<CommunityMachineItem[]>([]);
  const [loadingCommunity, setLoadingCommunity] = useState(false);

  // Form states
  const [tier, setTier] = useState<"real_machine" | "passport">("real_machine");
  const [machineId, setMachineId] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [xHandle, setXHandle] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [machineType, setMachineType] = useState("robot");
  const [machineDescription, setMachineDescription] = useState("");
  const [useCustomPayout, setUseCustomPayout] = useState(false);
  const [payoutWallet, setPayoutWallet] = useState("");
  const [showPublic, setShowPublic] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [honeypot, setHoneypot] = useState("");
  const [formRenderedAt] = useState<number>(() => Date.now());

  // Submission lifecycle states
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitErrorCode, setSubmitErrorCode] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<{
    id: number;
    queuePosition: number;
    message: string;
  } | null>(null);

  // FAQ Accordion state
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  // Countdown clock state
  const [timeLeft, setTimeLeft] = useState<{
    days: number;
    hours: number;
    minutes: number;
    seconds: number;
    isOver: boolean;
    mode: "closes" | "opens";
  }>({ days: 0, hours: 0, minutes: 0, seconds: 0, isOver: false, mode: "closes" });

  // Student email detection
  const isStudent = useMemo(() => {
    return /\.(edu|ac\.id|edu\.[a-z]{2})$/i.test(email.trim());
  }, [email]);

  // Pre-launch submission allowance for development/testing
  const isPreLaunchAllowed =
    process.env.NEXT_PUBLIC_ALLOW_PRE_LAUNCH === "true" || process.env.NODE_ENV !== "production";

  // Fetch campaign status live
  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/v1/campaign/status`, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        if (json.ok && json.data) {
          setStatusData(json.data);
        }
      }
    } catch {
      // Offline fallback / retries handled gracefully
    }
  }, []);

  // Fetch community machines
  const fetchCommunity = useCallback(async () => {
    setLoadingCommunity(true);
    try {
      const res = await fetch(`${API_BASE_URL}/v1/campaign/community`, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        if (json.ok && Array.isArray(json.data)) {
          setCommunityMachines(json.data);
        }
      }
    } catch {
      // Offline fallback
    } finally {
      setLoadingCommunity(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
    fetchCommunity();
    const interval = setInterval(fetchStatus, 15000); // 15s poll
    return () => clearInterval(interval);
  }, [fetchStatus, fetchCommunity]);

  // Countdown timer calculations
  useEffect(() => {
    const targetIso = statusData?.extendedUntil || statusData?.closesAt || "2026-11-25T23:59:00Z";
    const opensIso = statusData?.opensAt || "2026-11-21T00:00:00Z";

    const updateCountdown = () => {
      const now = new Date().getTime();
      const opensTime = new Date(opensIso).getTime();
      const targetTime = new Date(targetIso).getTime();

      let diff = targetTime - now;
      let mode: "closes" | "opens" = "closes";

      if (now < opensTime) {
        mode = "opens";
        diff = opensTime - now;
      }

      if (diff <= 0) {
        setTimeLeft({ days: 0, hours: 0, minutes: 0, seconds: 0, isOver: true, mode: "closes" });
        return;
      }

      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((diff % (1000 * 60)) / 1000);

      setTimeLeft({ days, hours, minutes, seconds, isOver: false, mode });
    };

    updateCountdown();
    const timer = setInterval(updateCountdown, 1000);
    return () => clearInterval(timer);
  }, [statusData]);

  // Form submission handler with RainbowKit SIWE signing
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setSubmitErrorCode(null);

    if (!isConnected || !address) {
      setSubmitError("Please connect your operator wallet first using the Connect button.");
      return;
    }

    if (!agreeTerms) {
      setSubmitError("You must agree to the terms and conditions to submit.");
      return;
    }

    const cleanMachineId = machineId.trim().toLowerCase();
    if (!/^0x[0-9a-f]{64}$/.test(cleanMachineId)) {
      setSubmitError(
        "Invalid Machine ID format. Must be a 32-byte hex string (0x followed by 64 hex characters).",
      );
      return;
    }

    if (!name.trim() || name.trim().length < 2 || name.trim().length > 80) {
      setSubmitError("Operator / Team Name must be between 2 and 80 characters.");
      return;
    }

    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setSubmitError("Please provide a valid email address.");
      return;
    }

    let cleanX = xHandle.trim();
    if (!cleanX.startsWith("@")) cleanX = `@${cleanX}`;
    if (cleanX.length < 2 || !/^@[A-Za-z0-9_]{1,20}$/.test(cleanX)) {
      setSubmitError("Please provide a valid X (Twitter) handle (e.g. @your_handle).");
      return;
    }

    if (tier === "real_machine") {
      const cleanVideo = videoUrl.trim();
      if (!/^(https?:\/\/)?(www\.)?(x\.com|twitter\.com)\//i.test(cleanVideo)) {
        setSubmitError(
          "A valid X.com video post URL (e.g. https://x.com/username/status/...) is required for the $100 Real Machine tier.",
        );
        return;
      }
    }

    if (useCustomPayout) {
      const cleanPayout = payoutWallet.trim();
      if (!cleanPayout) {
        setSubmitError(
          "Please enter your custom payout wallet address, or uncheck the custom payout option.",
        );
        return;
      }
      if (!/^0x[0-9a-fA-F]{40}$/.test(cleanPayout)) {
        setSubmitError(
          "Invalid custom payout wallet. Must be a valid 20-byte EVM address (0x followed by 40 hex characters).",
        );
        return;
      }
    }

    setSubmitting(true);

    try {
      // 1. Fetch fresh one-time nonce from server
      const nonceRes = await fetch(`${API_BASE_URL}/v1/campaign/nonce`, { cache: "no-store" });
      if (!nonceRes.ok) throw new Error("Failed to obtain server signing nonce.");
      const { nonce } = await nonceRes.json();

      // 2. Build SIWE message statement
      const issuedAt = new Date().toISOString();
      const siweStatement = [
        "Sign in to HEPH Machine Passport Campaign:",
        "Campaign: heph-passport-2026-11",
        `Machine ID: ${cleanMachineId}`,
        `Operator: ${address.toLowerCase()}`,
        `Nonce: ${nonce}`,
        `Issued At: ${issuedAt}`,
      ].join("\n");

      // 3. Prompt wallet to sign message
      const signature = await signMessageAsync({ message: siweStatement });

      // 4. Submit payload to backend
      const payload = {
        tier,
        machineId: cleanMachineId,
        operatorWallet: address.toLowerCase(),
        payoutWallet:
          useCustomPayout && payoutWallet
            ? payoutWallet.trim().toLowerCase()
            : address.toLowerCase(),
        name: name.trim(),
        email: email.trim(),
        xHandle: xHandle.trim(),
        videoUrl: tier === "real_machine" ? videoUrl.trim() : undefined,
        machineType: tier === "real_machine" ? machineType : undefined,
        machineDescription: tier === "real_machine" ? machineDescription.trim() : undefined,
        showPublic,
        signature,
        message: siweStatement,
        nonce,
        honeypot: honeypot || undefined,
        clientRenderedAt: formRenderedAt,
      };

      const res = await fetch(`${API_BASE_URL}/v1/campaign/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = await res.json();

      if (!res.ok || !json.ok) {
        setSubmitErrorCode(json.code || "SUBMISSION_FAILED");
        throw new Error(json.error || "Submission failed. Please check your machine details.");
      }

      setSubmitSuccess(json.data);
      // Refresh status and community list
      fetchStatus();
      fetchCommunity();
    } catch (err: unknown) {
      console.error("Campaign submit error:", err);
      const message =
        err instanceof Error ? err.message : "An unexpected error occurred during submission.";
      setSubmitError(message);
    } finally {
      setSubmitting(false);
    }
  };

  const padZero = (n: number) => String(n).padStart(2, "0");

  const realMachineSlot = statusData?.slots?.real_machine ?? {
    total: 3,
    claimed: 0,
    remaining: 3,
    waitingList: 0,
    isFull: false,
  };

  const passportSlot = statusData?.slots?.passport ?? {
    total: 20,
    claimed: 0,
    remaining: 20,
    waitingList: 0,
    isFull: false,
  };

  return (
    <main className="view on">
      <div className="wrap page" style={{ maxWidth: 1120, margin: "0 auto", paddingBottom: 80 }}>
        {/* =========================================================================
            SECTION 1: HERO & LIVE SERVER-SYNCED COUNTDOWN
            ========================================================================= */}
        <section style={{ textAlign: "center", paddingTop: 40, paddingBottom: 40 }}>
          <span
            className="cap"
            style={{ letterSpacing: "0.15em", color: "var(--hot)", fontWeight: 700 }}
          >
            MACHINE PASSPORT CAMPAIGN · ROBINHOOD CHAIN MAINNET
          </span>
          <h1
            style={{
              fontFamily: "var(--d)",
              fontSize: "clamp(56px, 9vw, 96px)",
              lineHeight: 0.95,
              textTransform: "uppercase",
              letterSpacing: "-0.02em",
              margin: "16px 0 20px",
              color: "var(--ink)",
            }}
          >
            Light the <span className="hot">forge.</span>
          </h1>
          <p
            className="lead"
            style={{
              maxWidth: 680,
              margin: "0 auto 28px",
              fontSize: "clamp(16px, 2vw, 19px)",
              color: "var(--mut)",
              lineHeight: 1.5,
            }}
          >
            Got a robot, a drone, a smart charger, or any physical machine? Give it an onchain
            identity, enforce strict Talos spending limits, and get paid in{" "}
            <strong style={{ color: "var(--ink)" }}>USDG</strong>.
          </p>

          {/* Extended Banner if configured */}
          {statusData?.extendedUntil && (
            <div
              style={{
                display: "inline-block",
                padding: "8px 20px",
                marginBottom: 20,
                background: "rgba(255, 90, 31, 0.08)",
                border: "1px solid var(--hot)",
                color: "var(--hot)",
                fontFamily: "var(--m)",
                fontSize: 13,
                fontWeight: 700,
                letterSpacing: "0.04em",
              }}
            >
              ⚡ $100 TIER EXTENDED UNTIL{" "}
              {new Date(statusData.extendedUntil).toUTCString().replace("GMT", "UTC")}
            </div>
          )}

          {/* Live Countdown Display */}
          <div
            className="panel"
            style={{
              display: "inline-block",
              padding: "16px 32px",
              marginBottom: 32,
              background: "rgba(255, 90, 31, 0.05)",
              border: "1px solid rgba(255, 90, 31, 0.3)",
              boxShadow: "var(--card-shadow, 0 4px 24px rgba(0,0,0,0.15))",
            }}
          >
            <span
              className="cap"
              style={{
                display: "block",
                fontSize: 11,
                marginBottom: 6,
                color: timeLeft.mode === "opens" ? "var(--hot)" : "var(--mut)",
                fontWeight: 700,
              }}
            >
              {timeLeft.isOver
                ? "CAMPAIGN CONCLUDED"
                : timeLeft.mode === "opens"
                  ? "⚡ CAMPAIGN OPENS IN"
                  : "⏳ CAMPAIGN CLOSES IN"}
            </span>

            {timeLeft.isOver ? (
              <div
                style={{
                  fontFamily: "var(--m)",
                  fontSize: 20,
                  color: "var(--hot)",
                  fontWeight: 700,
                }}
              >
                Campaign Closed · Winners Announced Nov 27 on @heph_ai
              </div>
            ) : (
              <div
                style={{
                  fontFamily: "var(--m)",
                  fontSize: "clamp(24px, 4vw, 36px)",
                  fontWeight: 800,
                  color: "var(--ink)",
                  letterSpacing: "0.04em",
                }}
              >
                {padZero(timeLeft.days)}d : {padZero(timeLeft.hours)}h : {padZero(timeLeft.minutes)}
                m : <span style={{ color: "var(--hot)" }}>{padZero(timeLeft.seconds)}s</span>
              </div>
            )}
          </div>

          {/* Hero Action Buttons */}
          <div style={{ display: "flex", justifyContent: "center", gap: 14, flexWrap: "wrap" }}>
            <a
              href="#submit-form"
              className="btn btn-primary"
              style={{ padding: "14px 28px", fontSize: 13 }}
            >
              Submit your machine ↓
            </a>
            <Link
              href="/docs/quickstart"
              className="btn"
              style={{ padding: "14px 28px", fontSize: 13, border: "1px solid var(--ln)" }}
            >
              Read the 5-minute guide →
            </Link>
          </div>
        </section>

        {/* =========================================================================
            SECTION 2: LIVE REWARD SLOTS (REAL-TIME CARDS)
            ========================================================================= */}
        <section style={{ marginBottom: 64 }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
              gap: 20,
            }}
          >
            {/* Card 1: $100 Real Machine Tier */}
            <div
              className="panel"
              style={{
                padding: "32px 28px",
                position: "relative",
                border:
                  realMachineSlot.remaining > 0 ? "2px solid var(--hot)" : "1px solid var(--ln)",
                background:
                  realMachineSlot.remaining > 0 ? "rgba(255, 90, 31, 0.03)" : "var(--bg-panel)",
                opacity: realMachineSlot.isFull ? 0.6 : 1,
              }}
            >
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
                  TIER 1 · PHYSICAL HARDWARE
                </span>
                {realMachineSlot.remaining === 0 ? (
                  <span className="badge bad">All slots claimed</span>
                ) : (
                  <span
                    className="badge ok"
                    style={{ display: "flex", alignItems: "center", gap: 6 }}
                  >
                    <span className="terminal-led active" /> {realMachineSlot.remaining} OF 3 SLOTS
                    LEFT
                  </span>
                )}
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
                $100 <span style={{ fontSize: 28, color: "var(--hot)" }}>USDG</span>
              </div>

              <p style={{ color: "var(--mut)", fontSize: 14, margin: "0 0 20px" }}>
                Register a <strong>real physical machine</strong> (robot, drone, EV charger, kiosk)
                and post a short verification video on X showing your device &amp; onchain passport.
              </p>

              {realMachineSlot.waitingList > 0 && (
                <div
                  style={{
                    fontSize: 12,
                    fontFamily: "var(--m)",
                    color: "var(--hot)",
                    marginBottom: 16,
                  }}
                >
                  ⚡ {realMachineSlot.waitingList} participant(s) in waiting list
                </div>
              )}

              <a
                href="#submit-form"
                onClick={() => setTier("real_machine")}
                className="btn btn-primary"
                style={{ width: "100%", justifyContent: "center" }}
              >
                {realMachineSlot.remaining > 0
                  ? "Claim $100 Real Machine Slot"
                  : "Join $100 Waiting List"}
              </a>
            </div>

            {/* Card 2: $25 Passport Tier */}
            <div
              className="panel"
              style={{
                padding: "32px 28px",
                position: "relative",
                border:
                  passportSlot.remaining > 0 ? "1px solid var(--ln-strong)" : "1px solid var(--ln)",
                opacity: passportSlot.isFull ? 0.6 : 1,
              }}
            >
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
                  style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px" }}
                >
                  TIER 2 · PASSPORT REGISTRATION
                </span>
                {passportSlot.remaining === 0 ? (
                  <span className="badge bad">All slots claimed</span>
                ) : (
                  <span
                    className="badge ok"
                    style={{ display: "flex", alignItems: "center", gap: 6 }}
                  >
                    <span className="terminal-led active" /> {passportSlot.remaining} OF 20 SLOTS
                    LEFT
                  </span>
                )}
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
                $25 <span style={{ fontSize: 28, color: "var(--mut)" }}>USDG</span>
              </div>

              <p style={{ color: "var(--mut)", fontSize: 14, margin: "0 0 20px" }}>
                Register any autonomous machine (or hardware simulator) on Robinhood Chain Mainnet
                and unlock its verifiable Machine Passport.
              </p>

              {passportSlot.waitingList > 0 && (
                <div
                  style={{
                    fontSize: 12,
                    fontFamily: "var(--m)",
                    color: "var(--mut)",
                    marginBottom: 16,
                  }}
                >
                  ⚡ {passportSlot.waitingList} participant(s) in waiting list
                </div>
              )}

              <a
                href="#submit-form"
                onClick={() => setTier("passport")}
                className="btn"
                style={{ width: "100%", justifyContent: "center", border: "1px solid var(--ln)" }}
              >
                {passportSlot.remaining > 0 ? "Claim $25 Passport Slot" : "Join $25 Waiting List"}
              </a>
            </div>
          </div>
        </section>

        {/* =========================================================================
            SECTION 3: HOW TO JOIN (4 STEP PROTOCOL)
            ========================================================================= */}
        <section style={{ marginBottom: 64 }}>
          <div className="cap" style={{ color: "var(--hot)", marginBottom: 8, fontWeight: 700 }}>
            PARTICIPATION PROTOCOL
          </div>
          <h2
            style={{
              fontFamily: "var(--d)",
              fontSize: 36,
              textTransform: "uppercase",
              margin: "0 0 24px",
            }}
          >
            How to join the campaign
          </h2>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: 16,
            }}
          >
            {[
              {
                step: "01",
                title: "Register Machine",
                desc: "Install @heph/forge-sdk and register your machine on Robinhood Chain Mainnet with your operator wallet.",
              },
              {
                step: "02",
                title: "Verify Passport",
                desc: "Open your live passport at hephfleet.tech/passport/[id] to check your onchain identity and spend caps.",
              },
              {
                step: "03",
                title: "Post Video (Tier $100)",
                desc: "For the $100 tier: post a short video on X showing your real hardware with its Machine ID in the frame. Tag @heph_ai.",
              },
              {
                step: "04",
                title: "Sign & Submit",
                desc: "Fill in the form below and sign a cryptographic SIWE confirmation with your operator wallet. No gas needed.",
              },
            ].map((s) => (
              <div key={s.step} className="panel" style={{ padding: "24px 20px" }}>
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
                  {s.step}
                </span>
                <strong
                  style={{ display: "block", fontSize: 16, marginBottom: 8, color: "var(--ink)" }}
                >
                  {s.title}
                </strong>
                <p style={{ margin: 0, fontSize: 13, color: "var(--mut)", lineHeight: 1.5 }}>
                  {s.desc}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* =========================================================================
            SECTION 4: WHAT YOUR MACHINE GETS
            ========================================================================= */}
        <section
          className="panel"
          style={{
            padding: "36px 32px",
            marginBottom: 64,
            background: "var(--bg-panel)",
            border: "1px solid var(--ln)",
          }}
        >
          <div className="cap" style={{ color: "var(--mut)", marginBottom: 8 }}>
            CORE INFRASTRUCTURE
          </div>
          <h3
            style={{
              fontFamily: "var(--d)",
              fontSize: 32,
              textTransform: "uppercase",
              margin: "0 0 20px",
              color: "var(--ink)",
            }}
          >
            What your machine gets on HEPH
          </h3>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: 20,
            }}
          >
            <div>
              <strong
                style={{ color: "var(--ink)", display: "block", fontSize: 15, marginBottom: 4 }}
              >
                ● Permanent Onchain ID
              </strong>
              <span style={{ fontSize: 13, color: "var(--mut)", lineHeight: 1.4 }}>
                Immutable Machine ID registered on Robinhood Chain Mainnet (Chain 4663).
              </span>
            </div>
            <div>
              <strong
                style={{ color: "var(--ink)", display: "block", fontSize: 15, marginBottom: 4 }}
              >
                ● Operator Ownership
              </strong>
              <span style={{ fontSize: 13, color: "var(--mut)", lineHeight: 1.4 }}>
                You control the master account. The machine only holds bounded session keys.
              </span>
            </div>
            <div>
              <strong
                style={{ color: "var(--ink)", display: "block", fontSize: 15, marginBottom: 4 }}
              >
                ● Talos Spend Caps
              </strong>
              <span style={{ fontSize: 13, color: "var(--mut)", lineHeight: 1.4 }}>
                Spending limits enforced strictly onchain per swap ($10) and per day ($50).
              </span>
            </div>
            <div>
              <strong
                style={{ color: "var(--ink)", display: "block", fontSize: 15, marginBottom: 4 }}
              >
                ● Armed Kill Switch
              </strong>
              <span style={{ fontSize: 13, color: "var(--mut)", lineHeight: 1.4 }}>
                Freeze individual devices or fleet-wide operations in a single transaction.
              </span>
            </div>
          </div>
        </section>

        {/* =========================================================================
            SECTION 5: SUBMISSION FORM (WALLET-VERIFIED SIWE)
            ========================================================================= */}
        <section id="submit-form" style={{ marginBottom: 64, scrollMarginTop: 80 }}>
          {timeLeft.isOver || statusData?.status === "closed" ? (
            <div
              className="panel"
              style={{ padding: "48px 32px", textAlign: "center", border: "1px solid var(--ln)" }}
            >
              <span
                className="cap"
                style={{ color: "var(--hot)", fontWeight: 700, display: "block", marginBottom: 8 }}
              >
                CAMPAIGN CONCLUDED
              </span>
              <h2
                style={{
                  fontFamily: "var(--d)",
                  fontSize: 36,
                  textTransform: "uppercase",
                  margin: "0 0 12px",
                  color: "var(--ink)",
                }}
              >
                Submissions are now closed
              </h2>
              <p
                style={{
                  color: "var(--mut)",
                  fontSize: 15,
                  maxWidth: 540,
                  margin: "0 auto 20px",
                  lineHeight: 1.5,
                }}
              >
                The campaign submission period has officially ended. Winners will be announced on{" "}
                <strong style={{ color: "var(--ink)" }}>@heph_ai</strong> on Nov 27, 2026 following
                on-chain verification.
              </p>
              <Link href="/passport" className="btn btn-primary" style={{ display: "inline-flex" }}>
                Explore Verified Community Passports →
              </Link>
            </div>
          ) : (
            <div className="panel" style={{ padding: "40px 32px", border: "2px solid var(--hot)" }}>
              <div style={{ marginBottom: 28 }}>
                <span className="cap" style={{ color: "var(--hot)", fontWeight: 700 }}>
                  OFFICIAL SUBMISSION FORM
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
                  Submit your machine entry
                </h2>
                <p style={{ color: "var(--mut)", fontSize: 14, margin: 0 }}>
                  Connect your operator wallet, provide your onchain Machine ID, and sign a
                  cryptographic proof. No gas required for submission.
                </p>
              </div>

              {/* Upcoming Launch Notice */}
              {timeLeft.mode === "opens" && (
                <div
                  className="panel"
                  style={{
                    padding: "14px 18px",
                    marginBottom: 20,
                    background: "rgba(255, 90, 31, 0.08)",
                    border: "1px solid var(--hot)",
                  }}
                >
                  <strong
                    style={{ color: "var(--hot)", display: "block", fontSize: 13, marginBottom: 2 }}
                  >
                    ⚡ SUBMISSIONS OPEN NOV 21, 2026 AT 00:00 UTC
                  </strong>
                  <span style={{ fontSize: 12, color: "var(--ink)" }}>
                    You can prepare your Machine ID and review the Quickstart guide in advance.
                    Submissions will open automatically when the countdown reaches zero.
                    {isPreLaunchAllowed && (
                      <span
                        style={{
                          display: "block",
                          marginTop: 4,
                          color: "var(--hot)",
                          fontWeight: 700,
                          fontFamily: "var(--m)",
                          fontSize: 11,
                        }}
                      >
                        ⚡ DEV/TEST MODE: Pre-launch submission unlocked for local verification.
                      </span>
                    )}
                  </span>
                </div>
              )}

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
                  <span className={`terminal-led ${isConnected ? "active" : "danger"}`} />
                  <span style={{ fontFamily: "var(--m)", fontSize: 13 }}>
                    {isConnected && address ? (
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

                {!isConnected ? (
                  <button
                    type="button"
                    onClick={connectWallet}
                    className="btn btn-primary"
                    style={{ fontSize: 12, padding: "8px 18px" }}
                  >
                    Connect Wallet
                  </button>
                ) : (
                  <span className="badge" style={{ fontSize: 10 }}>
                    Network: {targetChain.name}
                  </span>
                )}
              </div>

              {/* Success Modal / Banner */}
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
                    }}
                  >
                    <span className="terminal-led active" /> SUBMISSION RECEIVED SUCCESSFULLY
                  </strong>
                  <p style={{ margin: "10px 0 14px", color: "var(--ink)", fontSize: 14 }}>
                    {submitSuccess.message}
                  </p>
                  <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                    <Link
                      href={`/passport/${machineId.trim().toLowerCase()}`}
                      className="btn btn-primary"
                      style={{ fontSize: 12 }}
                    >
                      View Live Machine Passport ↗
                    </Link>
                    <button
                      type="button"
                      onClick={() => setSubmitSuccess(null)}
                      className="btn"
                      style={{ fontSize: 12, border: "1px solid var(--ln)" }}
                    >
                      Submit Another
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
                    style={{ color: "#ef4444", display: "block", fontSize: 14, marginBottom: 4 }}
                  >
                    ⚡ SUBMISSION REJECTED {submitErrorCode ? `(${submitErrorCode})` : ""}
                  </strong>
                  <span style={{ fontSize: 13, color: "var(--ink)" }}>{submitError}</span>
                </div>
              )}

              {/* The Main Submission Form */}
              <form onSubmit={handleSubmit}>
                {/* 1. Tier Selection */}
                <div style={{ marginBottom: 20 }}>
                  <label
                    className="cap"
                    style={{ display: "block", marginBottom: 8, color: "var(--ink)" }}
                  >
                    Select Reward Tier *
                  </label>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    <div
                      onClick={() => {
                        if (!realMachineSlot.isFull) setTier("real_machine");
                      }}
                      style={{
                        padding: "14px 18px",
                        border:
                          tier === "real_machine" ? "2px solid var(--hot)" : "1px solid var(--ln)",
                        background:
                          tier === "real_machine" ? "rgba(255, 90, 31, 0.06)" : "var(--bg)",
                        cursor: realMachineSlot.isFull ? "not-allowed" : "pointer",
                        opacity: realMachineSlot.isFull ? 0.5 : 1,
                      }}
                    >
                      <div style={{ fontWeight: 800, color: "var(--ink)", fontSize: 15 }}>
                        $100 USDG · Real Machine{" "}
                        {realMachineSlot.isFull
                          ? "(FULL)"
                          : realMachineSlot.remaining === 0
                            ? "(Waiting List)"
                            : ""}
                      </div>
                      <div style={{ fontSize: 11, color: "var(--mut)", marginTop: 2 }}>
                        {realMachineSlot.isFull
                          ? "All slots & waiting list claimed"
                          : "Requires physical hardware + video on X"}
                      </div>
                    </div>

                    <div
                      onClick={() => {
                        if (!passportSlot.isFull) setTier("passport");
                      }}
                      style={{
                        padding: "14px 18px",
                        border:
                          tier === "passport" ? "2px solid var(--hot)" : "1px solid var(--ln)",
                        background: tier === "passport" ? "rgba(255, 90, 31, 0.06)" : "var(--bg)",
                        cursor: passportSlot.isFull ? "not-allowed" : "pointer",
                        opacity: passportSlot.isFull ? 0.5 : 1,
                      }}
                    >
                      <div style={{ fontWeight: 800, color: "var(--ink)", fontSize: 15 }}>
                        $25 USDG · Passport{" "}
                        {passportSlot.isFull
                          ? "(FULL)"
                          : passportSlot.remaining === 0
                            ? "(Waiting List)"
                            : ""}
                      </div>
                      <div style={{ fontSize: 11, color: "var(--mut)", marginTop: 2 }}>
                        {passportSlot.isFull
                          ? "All slots & waiting list claimed"
                          : "Requires registered machine passport"}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 2. Machine ID */}
                <div style={{ marginBottom: 20 }}>
                  <label
                    className="cap"
                    style={{ display: "block", marginBottom: 8, color: "var(--ink)" }}
                  >
                    Machine ID (32-byte bytes32 Hex) *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e"
                    value={machineId}
                    onChange={(e) => setMachineId(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "12px 14px",
                      background: "var(--bg-input)",
                      border: "1px solid var(--ln)",
                      color: "var(--ink)",
                      fontFamily: "var(--m)",
                      fontSize: 13,
                    }}
                  />
                  <span
                    style={{ fontSize: 11, color: "var(--mut)", display: "block", marginTop: 4 }}
                  >
                    Found in your Forge SDK deployment output or at hephfleet.tech/passport
                  </span>
                </div>

                {/* 3. Operator Name & Email */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
                    gap: 16,
                    marginBottom: 20,
                  }}
                >
                  <div>
                    <label
                      className="cap"
                      style={{ display: "block", marginBottom: 8, color: "var(--ink)" }}
                    >
                      Operator / Team Name *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Apex Robotics"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      style={{
                        width: "100%",
                        padding: "12px 14px",
                        background: "var(--bg-input)",
                        border: "1px solid var(--ln)",
                        color: "var(--ink)",
                        fontSize: 13,
                      }}
                    />
                    <span
                      style={{ fontSize: 11, color: "var(--dim)", marginTop: 2, display: "block" }}
                    >
                      Private · Never displayed publicly
                    </span>
                  </div>

                  <div>
                    <label
                      className="cap"
                      style={{ display: "block", marginBottom: 8, color: "var(--ink)" }}
                    >
                      Email Address *{" "}
                      {isStudent && (
                        <span className="badge ok" style={{ fontSize: 9 }}>
                          🎓 Student Operator
                        </span>
                      )}
                    </label>
                    <input
                      type="email"
                      required
                      placeholder="operator@domain.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      style={{
                        width: "100%",
                        padding: "12px 14px",
                        background: "var(--bg-input)",
                        border: "1px solid var(--ln)",
                        color: "var(--ink)",
                        fontSize: 13,
                      }}
                    />
                    <span
                      style={{ fontSize: 11, color: "var(--dim)", marginTop: 2, display: "block" }}
                    >
                      Private · University (.edu) eligible for student recognition
                    </span>
                  </div>
                </div>

                {/* 4. X (Twitter) Handle */}
                <div style={{ marginBottom: 20 }}>
                  <label
                    className="cap"
                    style={{ display: "block", marginBottom: 8, color: "var(--ink)" }}
                  >
                    X (Twitter) Handle *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="@your_handle"
                    value={xHandle}
                    onChange={(e) => setXHandle(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "12px 14px",
                      background: "var(--bg-input)",
                      border: "1px solid var(--ln)",
                      color: "var(--ink)",
                      fontFamily: "var(--m)",
                      fontSize: 13,
                    }}
                  />
                </div>

                {/* 5. Real Machine Specific Fields */}
                {tier === "real_machine" && (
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
                      style={{ color: "var(--hot)", display: "block", marginBottom: 12 }}
                    >
                      $100 REAL MACHINE VERIFICATION REQUIREMENTS
                    </span>

                    <div style={{ marginBottom: 16 }}>
                      <label
                        className="cap"
                        style={{ display: "block", marginBottom: 6, color: "var(--ink)" }}
                      >
                        X.com Video Post URL *
                      </label>
                      <input
                        type="url"
                        required={tier === "real_machine"}
                        placeholder="https://x.com/your_handle/status/1234567890"
                        value={videoUrl}
                        onChange={(e) => setVideoUrl(e.target.value)}
                        style={{
                          width: "100%",
                          padding: "10px 12px",
                          background: "var(--bg-input)",
                          border: "1px solid var(--ln)",
                          color: "var(--ink)",
                          fontSize: 13,
                        }}
                      />
                      <span
                        style={{
                          fontSize: 11,
                          color: "var(--mut)",
                          display: "block",
                          marginTop: 4,
                        }}
                      >
                        Must show the physical machine, its Machine ID, and passport in the same
                        frame.
                      </span>
                    </div>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
                        gap: 16,
                      }}
                    >
                      <div>
                        <label
                          className="cap"
                          style={{ display: "block", marginBottom: 6, color: "var(--ink)" }}
                        >
                          Machine Type *
                        </label>
                        <CustomMachineTypeSelect
                          value={machineType}
                          onChange={(val) => setMachineType(val)}
                        />
                      </div>

                      <div>
                        <label
                          className="cap"
                          style={{ display: "block", marginBottom: 6, color: "var(--ink)" }}
                        >
                          Hardware Description (Optional)
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. ESP32 + ROS2 differential drive"
                          value={machineDescription}
                          onChange={(e) => setMachineDescription(e.target.value)}
                          style={{
                            width: "100%",
                            padding: "10px 12px",
                            background: "var(--bg-input)",
                            border: "1px solid var(--ln)",
                            color: "var(--ink)",
                            fontSize: 13,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* 6. Custom Payout Wallet Option */}
                <div style={{ marginBottom: 20 }}>
                  <BrutalistCheckbox
                    checked={useCustomPayout}
                    onChange={(val) => setUseCustomPayout(val)}
                    label="Send USDG reward to a different payout wallet address"
                  />

                  {useCustomPayout && (
                    <div style={{ marginTop: 10, paddingLeft: 30 }}>
                      <input
                        type="text"
                        placeholder="0x... EVM address on Robinhood Chain"
                        value={payoutWallet}
                        onChange={(e) => setPayoutWallet(e.target.value)}
                        style={{
                          width: "100%",
                          padding: "10px 12px",
                          background: "var(--bg-input)",
                          border: "1px solid var(--ln)",
                          color: "var(--ink)",
                          fontFamily: "var(--m)",
                          fontSize: 13,
                        }}
                      />
                    </div>
                  )}
                </div>

                {/* 7. Opt-in to Public Community Grid */}
                <div style={{ marginBottom: 16 }}>
                  <BrutalistCheckbox
                    checked={showPublic}
                    onChange={(val) => setShowPublic(val)}
                    label="Display my machine and X handle publicly in the Community Machines grid below"
                  />
                </div>

                {/* 8. Terms Agreement */}
                <div style={{ marginBottom: 28 }}>
                  <BrutalistCheckbox
                    required
                    accent
                    checked={agreeTerms}
                    onChange={(val) => setAgreeTerms(val)}
                    label="I confirm this machine was registered after campaign launch and I agree to the campaign terms."
                  />
                </div>

                {/* Invisible anti-bot honeypot trap */}
                <div style={{ display: "none" }} aria-hidden="true">
                  <input
                    type="text"
                    name="_heph_company_check"
                    tabIndex={-1}
                    autoComplete="off"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                  />
                </div>

                {/* Submit CTA Button */}
                <button
                  type="submit"
                  disabled={
                    submitting || !isConnected || (timeLeft.mode === "opens" && !isPreLaunchAllowed)
                  }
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
                      <span className="terminal-led active" /> SIGNING &amp; SUBMITTING ENTRY...
                    </>
                  ) : !isConnected ? (
                    "CONNECT WALLET TO SUBMIT"
                  ) : timeLeft.mode === "opens" && !isPreLaunchAllowed ? (
                    "SUBMISSIONS OPEN NOV 21 AT 00:00 UTC"
                  ) : (
                    `SIGN & CLAIM ${tier === "real_machine" ? "$100" : "$25"} USDG ENTRY`
                  )}
                </button>
              </form>
            </div>
          )}
        </section>

        {/* =========================================================================
            SECTION 6: COMMUNITY MACHINES GRID (LIVE APPROVED SUBMISSIONS)
            ========================================================================= */}
        <section style={{ marginBottom: 64 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 20,
              flexWrap: "wrap",
              gap: 12,
            }}
          >
            <div>
              <div className="cap" style={{ color: "var(--hot)", fontWeight: 700 }}>
                VERIFIED ECOSYSTEM
              </div>
              <h2
                style={{
                  fontFamily: "var(--d)",
                  fontSize: 36,
                  textTransform: "uppercase",
                  margin: 0,
                }}
              >
                Community Machines
              </h2>
            </div>
            <span style={{ fontSize: 12, color: "var(--mut)", fontFamily: "var(--m)" }}>
              {communityMachines.length} COMMUNITY DEVICE(S) APPROVED
            </span>
          </div>

          {loadingCommunity ? (
            <div
              className="panel"
              style={{ textAlign: "center", padding: "32px 0", color: "var(--mut)" }}
            >
              Loading community submissions...
            </div>
          ) : communityMachines.length === 0 ? (
            <div
              className="panel"
              style={{
                textAlign: "center",
                padding: "40px 20px",
                color: "var(--mut)",
                background: "var(--bg-panel)",
              }}
            >
              <strong style={{ color: "var(--ink)", display: "block", marginBottom: 6 }}>
                Submissions are being reviewed
              </strong>
              Approved community machines will appear live in this grid. Submit your machine above
              to be featured!
            </div>
          ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
                gap: 16,
              }}
            >
              {communityMachines.map((m) => (
                <div key={m.machineId} className="panel" style={{ padding: "20px" }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: 10,
                    }}
                  >
                    <span className="badge ok" style={{ fontSize: 10 }}>
                      COMMUNITY MACHINE
                    </span>
                    <span className="badge" style={{ fontSize: 10 }}>
                      {m.tier === "real_machine" ? "$100 Tier" : "$25 Tier"}
                    </span>
                  </div>

                  <strong
                    style={{
                      fontFamily: "var(--m)",
                      fontSize: 13,
                      color: "var(--ink)",
                      display: "block",
                    }}
                  >
                    {m.machineId.slice(0, 10)}...{m.machineId.slice(-6)}
                  </strong>

                  {m.machineType && (
                    <span
                      style={{ fontSize: 12, color: "var(--mut)", display: "block", marginTop: 4 }}
                    >
                      Type: {m.machineType}
                    </span>
                  )}

                  {m.xHandle && (
                    <a
                      href={`https://x.com/${m.xHandle.replace("@", "")}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ fontSize: 12, color: "var(--hot)", display: "block", marginTop: 4 }}
                    >
                      {m.xHandle} ↗
                    </a>
                  )}

                  <div style={{ marginTop: 16 }}>
                    <Link
                      href={`/passport/${m.machineId}`}
                      className="btn"
                      style={{
                        width: "100%",
                        justifyContent: "center",
                        fontSize: 11,
                        padding: "6px 12px",
                      }}
                    >
                      View Passport ↗
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* =========================================================================
            SECTION 7: FAQ (FREQUENTLY ASKED QUESTIONS)
            ========================================================================= */}
        <section style={{ marginBottom: 64 }}>
          <div className="cap" style={{ color: "var(--hot)", marginBottom: 8, fontWeight: 700 }}>
            KNOWLEDGE BASE
          </div>
          <h2
            style={{
              fontFamily: "var(--d)",
              fontSize: 36,
              textTransform: "uppercase",
              margin: "0 0 24px",
            }}
          >
            Frequently Asked Questions
          </h2>

          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {[
              {
                q: "Do I need a real robot to participate?",
                a: "Only for the $100 Real Machine tier. For the $25 Passport tier, any simulated machine or software-emulated hardware module registered through the Forge SDK qualifies.",
              },
              {
                q: "Who pays the 2 USDG registration fee?",
                a: "You do. Registering a machine costs 2 USDG plus a small amount of ETH gas on Robinhood Chain, paid directly from your operator wallet. The campaign rewards ($100 or $25 USDG) offset this many times over.",
              },
              {
                q: "When and how are rewards paid?",
                a: "Winners will be announced on Nov 27, 2026 on @heph_ai. Rewards are paid manually in native USDG on Robinhood Chain from the team Safe multisig after onchain verification.",
              },
              {
                q: "Can I enter multiple machines or submit twice?",
                a: "No. The system enforces strict anti-sybil rules: exactly one entry and one reward per person. Duplicate Machine IDs, operator wallets, emails, or X handles will be disqualified.",
              },
              {
                q: "Is this secure?",
                a: "Contracts on mainnet are in public beta. We advise operators to use a fresh wallet with only the necessary funds (2 USDG + gas) for registration. Never share your private key or seed phrase.",
              },
            ].map((faq, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div
                  key={idx}
                  className="panel"
                  style={{ padding: "18px 24px", cursor: "pointer" }}
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <strong style={{ fontSize: 15, color: "var(--ink)" }}>{faq.q}</strong>
                    <span style={{ fontFamily: "var(--m)", fontSize: 18, color: "var(--hot)" }}>
                      {isOpen ? "−" : "+"}
                    </span>
                  </div>
                  {isOpen && (
                    <p
                      style={{
                        margin: "12px 0 0",
                        color: "var(--mut)",
                        fontSize: 14,
                        lineHeight: 1.5,
                      }}
                    >
                      {faq.a}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* =========================================================================
            SECTION 8: TERMS & CONDITIONS
            ========================================================================= */}
        <section style={{ marginBottom: 64 }}>
          <div className="panel" style={{ padding: "28px 32px", background: "var(--bg-panel)" }}>
            <span
              className="cap"
              style={{ color: "var(--mut)", display: "block", marginBottom: 12 }}
            >
              CAMPAIGN TERMS &amp; CONDITIONS
            </span>
            <ul
              style={{
                margin: 0,
                paddingLeft: 18,
                fontSize: 13,
                color: "var(--mut)",
                lineHeight: 1.6,
              }}
            >
              <li>
                Campaign closes on November 25, 2026 at 23:59 UTC. Late submissions will be rejected
                by the server.
              </li>
              <li>
                Only machines registered on Robinhood Chain Mainnet after campaign launch qualify.
              </li>
              <li>
                Submissions are subject to manual review. Fake or plagiarized videos will result in
                disqualification.
              </li>
              <li>
                The team reserves the right to reject submissions with suspicious sybil behavior.
              </li>
              <li>
                Rewards are paid in USDG stablecoin to the designated payout address on Robinhood
                Chain.
              </li>
            </ul>
          </div>
        </section>

        {/* =========================================================================
            SECTION 9: OFFICIAL FOOTER WARNING
            ========================================================================= */}
        <footer
          style={{ textAlign: "center", padding: "20px 0", borderTop: "1px solid var(--ln)" }}
        >
          <p style={{ margin: 0, fontSize: 12, color: "var(--dim)", fontFamily: "var(--m)" }}>
            ⚡ <strong>SECURITY NOTICE:</strong> We will never DM you first. The only official
            submission form is on{" "}
            <span style={{ color: "var(--ink)" }}>hephfleet.tech/campaign</span>.
          </p>
        </footer>
      </div>
    </main>
  );
}
