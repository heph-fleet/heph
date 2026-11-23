"use client";

import { useState, useMemo, useEffect, useRef } from "react";
import Link from "next/link";
import { formatWalletError } from "@/lib/walletErrors";
import { useSendTransaction, useChainId, usePublicClient, useReadContract } from "wagmi";
import { encodeFunctionData, isAddress, type Address } from "viem";
import { findContractAddress, machineRegistryAbi } from "@heph/shared/contracts";
import { getActiveChain, getExplorerBaseUrl } from "@heph/shared/chains";
import { useWallet } from "@/providers/WalletContext";
import {
  useFleetProSettings,
  updateFleetProSettings,
  useFleetProMachines,
  getFleetProExportCsvUrl,
  type FleetProSettings,
} from "@/lib/api";

interface CyberDatePickerProps {
  label: string;
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
}

const MONTH_NAMES = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
];
const DAY_HEADERS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

function CyberDatePicker({
  label,
  value,
  onChange,
  placeholder = "YYYY-MM-DD",
}: CyberDatePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const initialDate = useMemo(() => {
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [y, m, d] = value.split("-").map(Number);
      return new Date(y, m - 1, d);
    }
    return new Date();
  }, [value]);

  const [viewYear, setViewYear] = useState<number>(initialDate.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(initialDate.getMonth());

  useEffect(() => {
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [y, m] = value.split("-").map(Number);
      setViewYear(y);
      setViewMonth(m - 1);
    }
  }, [value]);

  useEffect(() => {
    if (!isOpen) return;
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  const handlePrevMonth = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleSelectDay = (day: number) => {
    const formatted = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    onChange(formatted);
    setIsOpen(false);
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange("");
  };

  const handleSetToday = (e: React.MouseEvent) => {
    e.stopPropagation();
    const today = new Date();
    const formatted = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    onChange(formatted);
    setViewYear(today.getFullYear());
    setViewMonth(today.getMonth());
    setIsOpen(false);
  };

  const calendarCells = useMemo(() => {
    const firstDayIndex = new Date(viewYear, viewMonth, 1).getDay();
    const startOffset = (firstDayIndex + 6) % 7;
    const totalDays = new Date(viewYear, viewMonth + 1, 0).getDate();

    const cells: Array<{ type: "empty" | "day"; day?: number; dateStr?: string }> = [];
    for (let i = 0; i < startOffset; i++) {
      cells.push({ type: "empty" });
    }
    for (let d = 1; d <= totalDays; d++) {
      const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      cells.push({ type: "day", day: d, dateStr });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const todayStr = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }, []);

  return (
    <div ref={containerRef} style={{ position: "relative", width: "100%" }}>
      <span
        style={{
          display: "block",
          fontSize: "11px",
          color: "var(--mut)",
          fontFamily: "var(--m)",
          marginBottom: "6px",
          textTransform: "uppercase",
          letterSpacing: "0.04em",
        }}
      >
        {label}
      </span>

      {/* Input Trigger Field */}
      <div
        onClick={() => setIsOpen((prev) => !prev)}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "8px 12px",
          background: "var(--bg-input)",
          border: isOpen ? "1px solid var(--hot)" : "1px solid var(--ln)",
          color: value ? "var(--ink)" : "var(--dim)",
          fontSize: "12px",
          fontFamily: "var(--m)",
          cursor: "pointer",
          height: "40px",
          transition: "border-color 0.15s ease",
          userSelect: "none",
        }}
      >
        <span style={{ letterSpacing: "0.05em", color: value ? "var(--ink)" : "var(--dim)" }}>
          {value || placeholder}
        </span>

        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          {value && (
            <button
              type="button"
              onClick={handleClear}
              title="Clear date"
              style={{
                background: "transparent",
                border: "none",
                color: "var(--mut)",
                cursor: "pointer",
                padding: "2px",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "12px",
                lineHeight: 1,
              }}
              onMouseEnter={(e) => (e.currentTarget.style.color = "var(--hot)")}
              onMouseLeave={(e) => (e.currentTarget.style.color = "var(--mut)")}
            >
              ✕
            </button>
          )}
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke={isOpen ? "var(--hot)" : "var(--dim)"}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
            <line x1="16" y1="2" x2="16" y2="6" />
            <line x1="8" y1="2" x2="8" y2="6" />
            <line x1="3" y1="10" x2="21" y2="10" />
          </svg>
        </div>
      </div>

      {/* Popover Calendar */}
      {isOpen && (
        <div
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            zIndex: 99,
            width: "250px",
            background: "var(--bg-card)",
            border: "1px solid var(--ln-strong)",
            boxShadow: "0 12px 28px rgba(0, 0, 0, 0.2), var(--card-shadow, none)",
            padding: "12px",
          }}
        >
          {/* Header */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: "10px",
              paddingBottom: "8px",
              borderBottom: "1px solid var(--ln)",
            }}
          >
            <button
              type="button"
              onClick={handlePrevMonth}
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                color: "var(--ink)",
                cursor: "pointer",
                padding: "3px 8px",
                fontSize: "10px",
                fontFamily: "var(--m)",
                transition: "all 0.15s ease",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = "var(--hot)";
                e.currentTarget.style.color = "var(--hot)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = "var(--ln)";
                e.currentTarget.style.color = "var(--ink)";
              }}
            >
              ◀
            </button>

            <span
              style={{
                fontFamily: "var(--m)",
                fontSize: "11px",
                fontWeight: 700,
                color: "var(--ink)",
                letterSpacing: "0.08em",
              }}
            >
              {MONTH_NAMES[viewMonth]} {viewYear}
            </span>

            <button
              type="button"
              onClick={handleNextMonth}
              style={{
                background: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                color: "var(--ink)",
                cursor: "pointer",
                padding: "3px 8px",
                fontSize: "10px",
                fontFamily: "var(--m)",
                transition: "all 0.15s ease",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = "var(--hot)";
                e.currentTarget.style.color = "var(--hot)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = "var(--ln)";
                e.currentTarget.style.color = "var(--ink)";
              }}
            >
              ▶
            </button>
          </div>

          {/* Days Header */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(7, 1fr)",
              gap: "2px",
              textAlign: "center",
              marginBottom: "4px",
            }}
          >
            {DAY_HEADERS.map((dh) => (
              <span
                key={dh}
                style={{
                  fontSize: "9px",
                  fontFamily: "var(--m)",
                  color: "var(--dim)",
                  fontWeight: 600,
                  padding: "2px 0",
                }}
              >
                {dh}
              </span>
            ))}
          </div>

          {/* Days Grid */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(7, 1fr)",
              gap: "2px",
              textAlign: "center",
            }}
          >
            {calendarCells.map((cell, idx) => {
              if (cell.type === "empty") {
                return <div key={`empty-${idx}`} style={{ height: "24px" }} />;
              }
              const isSelected = cell.dateStr === value;
              const isToday = cell.dateStr === todayStr;

              return (
                <button
                  key={cell.dateStr}
                  type="button"
                  onClick={() => handleSelectDay(cell.day!)}
                  style={{
                    height: "24px",
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    border: isSelected
                      ? "1px solid var(--hot)"
                      : isToday
                        ? "1px dashed var(--hot)"
                        : "1px solid transparent",
                    background: isSelected ? "var(--hot)" : "transparent",
                    color: isSelected ? "#050505" : isToday ? "var(--hot)" : "var(--ink)",
                    fontSize: "11px",
                    fontFamily: "var(--m)",
                    fontWeight: isSelected || isToday ? 700 : 400,
                    cursor: "pointer",
                    padding: 0,
                    transition: "all 0.1s ease",
                  }}
                  onMouseEnter={(e) => {
                    if (!isSelected) {
                      e.currentTarget.style.background = "var(--bg-panel)";
                      e.currentTarget.style.color = "var(--hot)";
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!isSelected) {
                      e.currentTarget.style.background = "transparent";
                      e.currentTarget.style.color = isToday ? "var(--hot)" : "var(--ink)";
                    }
                  }}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          {/* Footer */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginTop: "8px",
              paddingTop: "6px",
              borderTop: "1px solid var(--ln)",
              fontSize: "10px",
              fontFamily: "var(--m)",
            }}
          >
            <button
              type="button"
              onClick={handleSetToday}
              style={{
                background: "transparent",
                border: "none",
                color: "var(--hot)",
                cursor: "pointer",
                padding: "2px 4px",
                fontSize: "10px",
                fontFamily: "var(--m)",
                fontWeight: 600,
                textTransform: "uppercase",
              }}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              style={{
                background: "transparent",
                border: "none",
                color: "var(--mut)",
                cursor: "pointer",
                padding: "2px 4px",
                fontSize: "10px",
                fontFamily: "var(--m)",
                textTransform: "uppercase",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.color = "var(--ink)")}
              onMouseLeave={(e) => (e.currentTarget.style.color = "var(--mut)")}
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function FleetSettingsPage() {
  const { isConnected, address, isDemo, connectWallet, isAuthenticated, signInWithEthereum } =
    useWallet();

  const chainId = useChainId();
  const activeChain = useMemo(() => getActiveChain(), []);
  const explorerUrl = useMemo(() => getExplorerBaseUrl(chainId), [chainId]);
  const publicClient = usePublicClient();
  const { sendTransactionAsync } = useSendTransaction();

  const registryAddress = useMemo(() => {
    return findContractAddress(chainId, "MachineRegistry");
  }, [chainId]);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  };

  // 1. Fetch Fleet Settings
  const shouldFetch = Boolean(address) && (isAuthenticated || isDemo);
  const {
    data: settings,
    isLoading: isSettingsLoading,
    refetch: refetchSettings,
  } = useFleetProSettings(shouldFetch);

  // 2. Fetch Fleet Machines for CSV machine selector
  const { data: fleetMachines = [] } = useFleetProMachines(shouldFetch);

  // Form State
  const [email, setEmail] = useState("");
  const [notifyFreeze, setNotifyFreeze] = useState(true);
  const [notifyCapExceeded, setNotifyCapExceeded] = useState(true);
  const [notifyCapWarning80, setNotifyCapWarning80] = useState(true);
  const [notifyLowBalance, setNotifyLowBalance] = useState(true);
  const [lowBalanceThreshold, setLowBalanceThreshold] = useState("5.00");
  const [notifyLowGas, setNotifyLowGas] = useState(true);
  const [notifySweepSuccess, setNotifySweepSuccess] = useState(false);
  const [notifyPolicyChange, setNotifyPolicyChange] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  // Initialize form from settings
  useEffect(() => {
    if (settings) {
      if (settings.email) setEmail(settings.email);
      setNotifyFreeze(Boolean(settings.notifyFreeze));
      setNotifyCapExceeded(Boolean(settings.notifyCapExceeded));
      setNotifyCapWarning80(Boolean(settings.notifyCapWarning80));
      setNotifyLowBalance(Boolean(settings.notifyLowBalance));
      if (settings.lowBalanceThresholdUsdg) {
        const asUsdg = Number(settings.lowBalanceThresholdUsdg) / 1_000_000;
        if (Number.isFinite(asUsdg) && asUsdg > 0) {
          setLowBalanceThreshold(asUsdg.toFixed(2));
        }
      }
      setNotifyLowGas(Boolean(settings.notifyLowGas));
      setNotifySweepSuccess(Boolean(settings.notifySweepSuccess));
      setNotifyPolicyChange(Boolean(settings.notifyPolicyChange));
    }
  }, [settings]);

  // CSV Export Filter State
  const [csvFromDate, setCsvFromDate] = useState<string>("");
  const [csvToDate, setCsvToDate] = useState<string>("");
  const [csvSelectedMachine, setCsvSelectedMachine] = useState<string>("all");

  const handleSetPresetRange = (days: number | "all") => {
    if (days === "all") {
      setCsvFromDate("");
      setCsvToDate("");
      return;
    }
    const to = new Date();
    const from = new Date();
    from.setDate(to.getDate() - days);
    const format = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    setCsvFromDate(format(from));
    setCsvToDate(format(to));
  };

  // Guardian Management State
  const [newGuardianInput, setNewGuardianInput] = useState<string>("");
  const [isUpdatingGuardian, setIsUpdatingGuardian] = useState(false);

  // Read on-chain guardian for operator
  const { data: onChainGuardian, refetch: refetchGuardian } = useReadContract({
    address: registryAddress,
    abi: machineRegistryAbi,
    functionName: "guardianOf",
    args: address ? [address as Address] : undefined,
    query: {
      enabled: Boolean(address && registryAddress && isConnected),
    },
  });

  // Safe Multisig Detection (FPRO-008)
  const [isSafeMultisig, setIsSafeMultisig] = useState<boolean>(false);
  const [checkingBytecode, setCheckingBytecode] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    async function checkAccountCode() {
      if (!address || !publicClient) {
        setIsSafeMultisig(false);
        return;
      }
      // Check if official Safe address or check contract bytecode
      if (address.toLowerCase() === "0x883a333986124fbf2a66d9a2780a8b185a370d00") {
        setIsSafeMultisig(true);
        return;
      }
      setCheckingBytecode(true);
      try {
        const code = await publicClient.getBytecode({ address: address as Address });
        if (!cancelled) {
          setIsSafeMultisig(Boolean(code && code !== "0x"));
        }
      } catch {
        if (!cancelled) setIsSafeMultisig(false);
      } finally {
        if (!cancelled) setCheckingBytecode(false);
      }
    }
    void checkAccountCode();
    return () => {
      cancelled = true;
    };
  }, [address, publicClient]);

  // Save Settings Handler
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isConnected) {
      connectWallet();
      return;
    }
    if (!isAuthenticated && !isDemo) {
      showToast("Please Sign-In with Ethereum (SIWE) first.");
      void signInWithEthereum();
      return;
    }

    setIsSaving(true);
    showToast("Saving notification preferences...");

    try {
      const thresholdRaw = BigInt(
        Math.max(1, Math.round(Number(lowBalanceThreshold) * 1_000_000)),
      ).toString();
      const updates: Partial<FleetProSettings> = {
        email: email.trim() || null,
        notifyFreeze,
        notifyCapExceeded,
        notifyCapWarning80,
        notifyLowBalance,
        lowBalanceThresholdUsdg: thresholdRaw,
        notifyLowGas,
        notifySweepSuccess,
        notifyPolicyChange,
      };

      await updateFleetProSettings(updates);
      await refetchSettings();
      showToast("Notification preferences updated successfully!");
    } catch (err) {
      const errRes = formatWalletError(err);
      showToast(`Failed to save settings: ${errRes.message}`);
    } finally {
      setIsSaving(false);
    }
  };

  // Guardian Update Handler
  const handleSetGuardian = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isConnected) {
      connectWallet();
      return;
    }
    if (!isAuthenticated && !isDemo) {
      showToast("Please Sign-In with Ethereum (SIWE) first.");
      void signInWithEthereum();
      return;
    }

    if (!isAddress(newGuardianInput)) {
      showToast("Please enter a valid checksummed Ethereum address.");
      return;
    }

    setIsUpdatingGuardian(true);
    showToast("Updating fleet guardian on-chain...");

    try {
      if (registryAddress && !isDemo) {
        const data = encodeFunctionData({
          abi: machineRegistryAbi,
          functionName: "setGuardian",
          args: [newGuardianInput as Address],
        });

        await sendTransactionAsync({
          to: registryAddress,
          data,
        });
        showToast(
          `Guardian updated on-chain to ${newGuardianInput.slice(0, 6)}…${newGuardianInput.slice(-4)}`,
        );
      } else {
        showToast("Guardian updated in local simulation.");
      }

      setNewGuardianInput("");
      await refetchGuardian();
    } catch (err) {
      const errRes = formatWalletError(err);
      showToast(errRes.isCancelled ? "Action cancelled." : `Error: ${errRes.message}`);
    } finally {
      setIsUpdatingGuardian(false);
    }
  };

  // Download Global CSV
  const handleDownloadCsv = () => {
    const machineList = csvSelectedMachine === "all" ? undefined : [csvSelectedMachine];
    const url = getFleetProExportCsvUrl(
      csvFromDate || undefined,
      csvToDate || undefined,
      machineList,
    );

    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.download = `heph-fleet-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    showToast("Downloading fleet transaction export...");
  };

  return (
    <main id="v-fleet-settings" className="view on">
      {toastMsg && <div className="toast">{toastMsg}</div>}

      <div className="wrap page">
        {/* Navigation Breadcrumb */}
        <div style={{ marginBottom: "16px" }}>
          <Link
            href="/fleet"
            style={{
              color: "var(--hot)",
              textDecoration: "none",
              fontSize: "12px",
              fontFamily: "var(--m)",
              letterSpacing: "0.04em",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            &larr; Back to Fleet Overview
          </Link>
        </div>

        {/* --- HEADER TITLE --- */}
        <div style={{ marginBottom: "24px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
            <span className="cap">
              OPERATOR SETTINGS & GOVERNANCE · {activeChain.name.toUpperCase()}
            </span>
          </div>
          <h2 style={{ margin: 0 }}>
            Fleet <span className="hot">Settings</span>
          </h2>
        </div>

        {/* --- BILLING TRANSPARENCY BANNER (DEV BRIEF) --- */}
        <div
          className="card hardware-boot"
          style={{
            marginBottom: "24px",
            padding: "20px 24px",
            border: "1px solid var(--hot)",
            backgroundColor: "rgba(255, 90, 31, 0.05)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "6px" }}>
            <span className="terminal-led active" />
            <b style={{ color: "var(--hot)", fontSize: "14px", letterSpacing: "0.04em" }}>
              FLEET PRO BETA · FREE DURING BETA TESTING
            </b>
          </div>
          <p style={{ margin: 0, color: "var(--ink)", fontSize: "13px", lineHeight: "1.6" }}>
            Fleet Pro is fully unlocked and complimentary during the mainnet beta phase. Production
            billing will be fixed at <strong>$99 / fleet / month</strong> with no per-seat fees,
            covering automated email alerts, multi-machine kill switches, and cryptographic
            telemetry.
          </p>
        </div>

        {/* --- ROW 1: GOVERNANCE & EMERGENCY ACCESS (2 CARDS) --- */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))",
            gap: "24px",
            marginBottom: "24px",
          }}
        >
          {/* 1. Safe Multisig Governance Card */}
          <div className="card hardware-boot stagger-1" style={{ padding: "24px" }}>
            <div
              className="cap"
              style={{
                color: "var(--hot)",
                marginBottom: "8px",
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="var(--hot)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
              <span>SAFE MULTISIG GOVERNANCE</span>
            </div>
            <p
              style={{
                color: "var(--mut)",
                fontSize: "12px",
                lineHeight: "1.5",
                margin: "0 0 16px",
              }}
            >
              For enterprise fleet operators (&gt;10 units), key ownership may be delegated to a
              Gnosis / Safe multisig contract. Actions are submitted as proposals rather than direct
              EOA executions.
            </p>

            {/* Multisig Detection Status Box */}
            <div
              style={{
                background: isSafeMultisig ? "rgba(34, 197, 94, 0.08)" : "var(--bg-card)",
                border: isSafeMultisig ? "1px solid #22c55e" : "1px solid var(--ln)",
                padding: "16px",
                marginBottom: "16px",
              }}
            >
              <div
                style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}
              >
                <span className={`terminal-led ${isSafeMultisig ? "active" : "warning"}`} />
                <b
                  style={{
                    fontSize: "13px",
                    letterSpacing: "0.04em",
                    color: isSafeMultisig ? "#22c55e" : "var(--ink)",
                  }}
                >
                  {checkingBytecode
                    ? "PROBING OPERATOR CONTRACT BYTECODE…"
                    : isSafeMultisig
                      ? "SAFE MULTISIG OPERATOR DETECTED"
                      : "EOA OPERATOR ACCOUNT (STANDARD)"}
                </b>
              </div>

              <p
                style={{
                  fontSize: "12px",
                  color: "var(--mut)",
                  margin: "0 0 12px",
                  lineHeight: "1.5",
                }}
              >
                {isSafeMultisig
                  ? "Your operator address has contract bytecode on-chain. Policy updates and emergency controls can be executed or proposed through your Safe multisig interface."
                  : "Your connected account is an externally owned account (EOA). Transactions execute with a single cryptographic signature."}
              </p>

              {isSafeMultisig && (
                <div style={{ fontSize: "11px", fontFamily: "var(--m)", color: "var(--ink)" }}>
                  SAFE ADDRESS:{" "}
                  <a
                    href={`${explorerUrl}/address/${address}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "var(--hot)", textDecoration: "none" }}
                  >
                    {address} ↗
                  </a>
                </div>
              )}
            </div>

            {/* Safe Multisig Actions / Link to Safe App */}
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <a
                href={`https://app.safe.global/home?safe=rh:${address || ""}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn ghost"
                style={{
                  width: "100%",
                  minHeight: "40px",
                  height: "40px",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "8px",
                  fontSize: "12px",
                  fontWeight: 700,
                  fontFamily: "var(--m)",
                  letterSpacing: "0.05em",
                  textTransform: "uppercase",
                }}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                  <polyline points="15 3 21 3 21 9" />
                  <line x1="10" y1="14" x2="21" y2="3" />
                </svg>
                <span>Open in Safe Web App ↗</span>
              </a>

              <div
                style={{
                  fontSize: "11px",
                  color: "var(--mut)",
                  lineHeight: "1.5",
                  background: "rgba(255, 255, 255, 0.02)",
                  padding: "10px 12px",
                  border: "1px dashed var(--ln)",
                }}
              >
                ℹ️ <strong>Multisig Execution Rule:</strong> When connected via Safe{`{Wallet}`},
                transactions sent through the dashboard automatically trigger the Safe transaction
                proposal lifecycle, requiring confirmation from other co-signers before on-chain
                execution.
              </div>
            </div>
          </div>

          {/* 2. Guardian Emergency Role Card */}
          <div className="card hardware-boot stagger-2" style={{ padding: "24px" }}>
            <div
              className="cap"
              style={{
                color: "var(--hot)",
                marginBottom: "8px",
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="var(--hot)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                <circle cx="12" cy="11" r="2" />
                <path d="M12 13v4" />
              </svg>
              <span>GUARDIAN EMERGENCY ACCESS</span>
            </div>
            <p
              style={{
                color: "var(--mut)",
                fontSize: "12px",
                lineHeight: "1.5",
                margin: "0 0 16px",
              }}
            >
              A Guardian address holds designated authority on <code>MachineRegistry</code> to
              trigger emergency freezes across machines. Guardians cannot unfreeze units or alter
              spend policies.
            </p>

            {/* Current Guardian Address Display */}
            <div
              style={{
                background: "var(--bg-card)",
                border: "1px solid var(--ln)",
                padding: "16px",
                marginBottom: "16px",
                fontSize: "12px",
                fontFamily: "var(--m)",
              }}
            >
              <div style={{ color: "var(--mut)", fontSize: "11px", marginBottom: "6px" }}>
                CURRENT ON-CHAIN GUARDIAN:
              </div>
              {onChainGuardian &&
              onChainGuardian !== "0x0000000000000000000000000000000000000000" ? (
                <span style={{ color: "var(--ink)", wordBreak: "break-all", fontWeight: 600 }}>
                  {onChainGuardian}
                </span>
              ) : (
                <span style={{ color: "var(--dim)" }}>
                  No dedicated guardian registered (Operator only)
                </span>
              )}
            </div>

            {/* Update Guardian Form */}
            <form onSubmit={handleSetGuardian} style={{ marginBottom: "16px" }}>
              <label className="field" style={{ marginBottom: "14px" }}>
                Assign Designated Guardian Address
                <input
                  type="text"
                  placeholder="0x0000...0000"
                  value={newGuardianInput}
                  onChange={(e) => setNewGuardianInput(e.target.value.trim())}
                  disabled={isUpdatingGuardian}
                />
              </label>

              <button
                type="submit"
                className="btn ghost"
                style={{
                  width: "100%",
                  minHeight: "40px",
                  height: "40px",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "8px",
                  fontSize: "12px",
                  fontWeight: 700,
                  fontFamily: "var(--m)",
                  letterSpacing: "0.05em",
                  textTransform: "uppercase",
                  border: "1px solid var(--ln-strong)",
                  background: "transparent",
                  color: "var(--ink)",
                  cursor: isUpdatingGuardian || !newGuardianInput ? "not-allowed" : "pointer",
                  opacity: isUpdatingGuardian || !newGuardianInput ? 0.45 : 1,
                  transition: "all 0.15s ease",
                }}
                disabled={isUpdatingGuardian || !newGuardianInput}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                </svg>
                <span>{isUpdatingGuardian ? "Transacting..." : "Update Guardian On-Chain ↗"}</span>
              </button>
            </form>

            <div
              style={{
                fontSize: "11px",
                color: "var(--mut)",
                lineHeight: "1.5",
                background: "rgba(255, 255, 255, 0.02)",
                padding: "10px 12px",
                border: "1px dashed var(--ln)",
              }}
            >
              🔒 <strong>Guardian Security Scope:</strong> Assigned guardians can only trigger
              emergency freezes to protect funds during an anomaly. Re-activation and parameter
              updates strictly require operator multisig signatures.
            </div>
          </div>
        </div>

        {/* --- ROW 2: NOTIFICATIONS & AUDIT COMPLIANCE (2 CARDS) --- */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))",
            gap: "24px",
            marginBottom: "32px",
          }}
        >
          {/* 3. Email Notification Preferences Form */}
          <div className="card hardware-boot stagger-3" style={{ padding: "24px" }}>
            <div
              className="cap"
              style={{
                color: "var(--hot)",
                marginBottom: "8px",
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="var(--hot)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              </svg>
              <span>EMAIL NOTIFICATIONS & ALERT TRIGGERS</span>
            </div>
            <p
              style={{
                color: "var(--mut)",
                fontSize: "12px",
                lineHeight: "1.5",
                margin: "0 0 16px",
              }}
            >
              Transactional email notifications dispatched via persistent <code>pg-boss</code> queue
              workers when critical hardware or economic events occur.
            </p>

            {isSettingsLoading ? (
              <div
                style={{
                  padding: "24px 0",
                  textAlign: "center",
                  color: "var(--mut)",
                  fontSize: "12px",
                }}
              >
                Loading operator preferences...
              </div>
            ) : (
              <form onSubmit={handleSaveSettings}>
                {/* Operator Email Input */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "2fr 1fr",
                    gap: "12px",
                    alignItems: "flex-end",
                    marginBottom: "14px",
                  }}
                >
                  <label className="field" style={{ marginBottom: 0 }}>
                    Operator Notification Email
                    <input
                      type="email"
                      placeholder="operator@company.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      disabled={isSaving}
                    />
                  </label>

                  {/* Verification Status */}
                  <div
                    style={{
                      padding: "8px 10px",
                      background: "var(--bg-card)",
                      border: "1px solid var(--ln)",
                      fontSize: "10px",
                      fontFamily: "var(--m)",
                      textAlign: "center",
                      height: "38px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    {settings?.emailVerified ? (
                      <span style={{ color: "#22c55e", fontWeight: 700 }}>✓ VERIFIED</span>
                    ) : email ? (
                      <span style={{ color: "#eab308", fontWeight: 700 }}>● QUEUE READY</span>
                    ) : (
                      <span style={{ color: "var(--dim)" }}>NO EMAIL</span>
                    )}
                  </div>
                </div>

                {/* Notification Toggle Cards — 2-Column Responsive Grid */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                    gap: "10px",
                    marginBottom: "16px",
                  }}
                >
                  {/* Notify Freeze */}
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "10px 12px",
                      background: "var(--bg-card)",
                      border: "1px solid var(--ln)",
                      cursor: "pointer",
                    }}
                  >
                    <div>
                      <span
                        style={{
                          fontSize: "12px",
                          fontWeight: 700,
                          color: "var(--ink)",
                          display: "block",
                        }}
                      >
                        Kill Switch Freeze
                      </span>
                      <span style={{ fontSize: "10px", color: "var(--mut)" }}>
                        When a device is frozen
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifyFreeze}
                      onChange={(e) => setNotifyFreeze(e.target.checked)}
                      style={{
                        cursor: "pointer",
                        width: "15px",
                        height: "15px",
                        accentColor: "var(--hot)",
                      }}
                    />
                  </label>

                  {/* Notify Cap Exceeded */}
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "10px 12px",
                      background: "var(--bg-card)",
                      border: "1px solid var(--ln)",
                      cursor: "pointer",
                    }}
                  >
                    <div>
                      <span
                        style={{
                          fontSize: "12px",
                          fontWeight: 700,
                          color: "var(--ink)",
                          display: "block",
                        }}
                      >
                        Cap Violation Block
                      </span>
                      <span style={{ fontSize: "10px", color: "var(--mut)" }}>
                        When a swap exceeds cap
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifyCapExceeded}
                      onChange={(e) => setNotifyCapExceeded(e.target.checked)}
                      style={{
                        cursor: "pointer",
                        width: "15px",
                        height: "15px",
                        accentColor: "var(--hot)",
                      }}
                    />
                  </label>

                  {/* Notify Cap Warning 80% */}
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "10px 12px",
                      background: "var(--bg-card)",
                      border: "1px solid var(--ln)",
                      cursor: "pointer",
                    }}
                  >
                    <div>
                      <span
                        style={{
                          fontSize: "12px",
                          fontWeight: 700,
                          color: "var(--ink)",
                          display: "block",
                        }}
                      >
                        80% Daily Quota
                      </span>
                      <span style={{ fontSize: "10px", color: "var(--mut)" }}>
                        Approaching daily budget
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifyCapWarning80}
                      onChange={(e) => setNotifyCapWarning80(e.target.checked)}
                      style={{
                        cursor: "pointer",
                        width: "15px",
                        height: "15px",
                        accentColor: "var(--hot)",
                      }}
                    />
                  </label>

                  {/* Notify Low Gas */}
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "10px 12px",
                      background: "var(--bg-card)",
                      border: "1px solid var(--ln)",
                      cursor: "pointer",
                    }}
                  >
                    <div>
                      <span
                        style={{
                          fontSize: "12px",
                          fontWeight: 700,
                          color: "var(--ink)",
                          display: "block",
                        }}
                      >
                        Paymaster Low Gas
                      </span>
                      <span style={{ fontSize: "10px", color: "var(--mut)" }}>
                        ETH credit &lt; 0.005 ETH
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifyLowGas}
                      onChange={(e) => setNotifyLowGas(e.target.checked)}
                      style={{
                        cursor: "pointer",
                        width: "15px",
                        height: "15px",
                        accentColor: "var(--hot)",
                      }}
                    />
                  </label>

                  {/* Notify Low Balance */}
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "10px 12px",
                      background: "var(--bg-card)",
                      border: "1px solid var(--ln)",
                      cursor: "pointer",
                    }}
                  >
                    <div>
                      <span
                        style={{
                          fontSize: "12px",
                          fontWeight: 700,
                          color: "var(--ink)",
                          display: "block",
                        }}
                      >
                        Low USDG Balance
                      </span>
                      <span style={{ fontSize: "10px", color: "var(--mut)" }}>
                        Liquidity safety buffer
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifyLowBalance}
                      onChange={(e) => setNotifyLowBalance(e.target.checked)}
                      style={{
                        cursor: "pointer",
                        width: "15px",
                        height: "15px",
                        accentColor: "var(--hot)",
                      }}
                    />
                  </label>

                  {/* Notify Policy Change */}
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "10px 12px",
                      background: "var(--bg-card)",
                      border: "1px solid var(--ln)",
                      cursor: "pointer",
                    }}
                  >
                    <div>
                      <span
                        style={{
                          fontSize: "12px",
                          fontWeight: 700,
                          color: "var(--ink)",
                          display: "block",
                        }}
                      >
                        Policy Changes
                      </span>
                      <span style={{ fontSize: "10px", color: "var(--mut)" }}>
                        On-chain cap update notice
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifyPolicyChange}
                      onChange={(e) => setNotifyPolicyChange(e.target.checked)}
                      style={{
                        cursor: "pointer",
                        width: "15px",
                        height: "15px",
                        accentColor: "var(--hot)",
                      }}
                    />
                  </label>
                </div>

                {/* Low Balance Threshold Input (Sub-Option) */}
                {notifyLowBalance && (
                  <div style={{ marginBottom: "16px" }}>
                    <label className="field" style={{ marginBottom: 0 }}>
                      Low Balance Threshold ($ USDG)
                      <input
                        type="number"
                        min="1"
                        step="0.5"
                        value={lowBalanceThreshold}
                        onChange={(e) => setLowBalanceThreshold(e.target.value)}
                        disabled={isSaving}
                      />
                    </label>
                  </div>
                )}

                <button
                  type="submit"
                  className="btn ghost"
                  style={{
                    width: "100%",
                    minHeight: "40px",
                    height: "40px",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "8px",
                    fontSize: "12px",
                    fontWeight: 700,
                    fontFamily: "var(--m)",
                    letterSpacing: "0.05em",
                    textTransform: "uppercase",
                    border: "1px solid var(--ln-strong)",
                    background: "transparent",
                    color: "var(--ink)",
                    cursor: isSaving ? "not-allowed" : "pointer",
                    opacity: isSaving ? 0.45 : 1,
                    transition: "all 0.15s ease",
                  }}
                  disabled={isSaving}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                  <span>
                    {isSaving ? "Saving Preferences..." : "Save Notification Preferences"}
                  </span>
                </button>
              </form>
            )}
          </div>

          {/* 4. Global Fleet CSV Export Card */}
          <div className="card hardware-boot stagger-4" style={{ padding: "24px" }}>
            <div
              className="cap"
              style={{
                color: "var(--hot)",
                marginBottom: "8px",
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="var(--hot)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="12" y1="18" x2="12" y2="12" />
                <polyline points="9 15 12 18 15 15" />
              </svg>
              <span>AUDIT LOGS & CSV EXPORT</span>
            </div>
            <p
              style={{
                color: "var(--mut)",
                fontSize: "12px",
                lineHeight: "1.5",
                margin: "0 0 16px",
              }}
            >
              Export full cryptographic activity history, settlements, and compliance logs in RFC
              4180 CSV format for accounting and device maintenance audits.
            </p>

            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "12px",
                marginBottom: "16px",
              }}
            >
              {/* Quick Date Range Presets */}
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span
                  style={{
                    fontSize: "10px",
                    fontFamily: "var(--m)",
                    color: "var(--mut)",
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                  }}
                >
                  PRESETS:
                </span>
                <div style={{ display: "flex", gap: "6px", flex: 1 }}>
                  <button
                    type="button"
                    onClick={() => handleSetPresetRange(7)}
                    style={{
                      flex: 1,
                      padding: "5px 8px",
                      background: "var(--bg-panel)",
                      border: "1px solid var(--ln)",
                      color: "var(--ink)",
                      fontSize: "10px",
                      fontFamily: "var(--m)",
                      cursor: "pointer",
                      transition: "all 0.15s ease",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.borderColor = "var(--hot)";
                      e.currentTarget.style.color = "var(--hot)";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.borderColor = "var(--ln)";
                      e.currentTarget.style.color = "var(--ink)";
                    }}
                  >
                    LAST 7D
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSetPresetRange(30)}
                    style={{
                      flex: 1,
                      padding: "5px 8px",
                      background: "var(--bg-panel)",
                      border: "1px solid var(--ln)",
                      color: "var(--ink)",
                      fontSize: "10px",
                      fontFamily: "var(--m)",
                      cursor: "pointer",
                      transition: "all 0.15s ease",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.borderColor = "var(--hot)";
                      e.currentTarget.style.color = "var(--hot)";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.borderColor = "var(--ln)";
                      e.currentTarget.style.color = "var(--ink)";
                    }}
                  >
                    LAST 30D
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSetPresetRange("all")}
                    style={{
                      flex: 1,
                      padding: "5px 8px",
                      background: "var(--bg-panel)",
                      border: "1px solid var(--ln)",
                      color: "var(--dim)",
                      fontSize: "10px",
                      fontFamily: "var(--m)",
                      cursor: "pointer",
                      transition: "all 0.15s ease",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.borderColor = "var(--ln-strong)";
                      e.currentTarget.style.color = "var(--ink)";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.borderColor = "var(--ln)";
                      e.currentTarget.style.color = "var(--dim)";
                    }}
                  >
                    ALL TIME
                  </button>
                </div>
              </div>

              {/* Custom Cyber Date Pickers */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <CyberDatePicker
                  label="From Date"
                  value={csvFromDate}
                  onChange={setCsvFromDate}
                  placeholder="YYYY-MM-DD"
                />
                <CyberDatePicker
                  label="To Date"
                  value={csvToDate}
                  onChange={setCsvToDate}
                  placeholder="YYYY-MM-DD"
                />
              </div>

              <label className="field" style={{ marginBottom: 0 }}>
                Filter by Machine
                <select
                  value={csvSelectedMachine}
                  onChange={(e) => setCsvSelectedMachine(e.target.value)}
                  style={{
                    background: "var(--bg-input)",
                    border: "1px solid var(--ln)",
                    color: "var(--ink)",
                    padding: "8px 12px",
                    fontSize: "12px",
                    fontFamily: "var(--m)",
                    width: "100%",
                    height: "40px",
                    outline: "none",
                  }}
                >
                  <option value="all">All Fleet Machines ({fleetMachines.length})</option>
                  {fleetMachines.map((m) => (
                    <option key={m.machineId} value={m.machineId}>
                      {m.label} ({m.machineId.slice(0, 10)}…)
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <button
              type="button"
              className="btn ghost"
              style={{
                width: "100%",
                minHeight: "40px",
                height: "40px",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "8px",
                fontSize: "12px",
                fontWeight: 700,
                fontFamily: "var(--m)",
                letterSpacing: "0.05em",
                textTransform: "uppercase",
                marginBottom: "16px",
              }}
              onClick={handleDownloadCsv}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span>Download Fleet CSV (.csv)</span>
            </button>

            <div
              style={{
                fontSize: "11px",
                color: "var(--mut)",
                lineHeight: "1.5",
                background: "rgba(255, 255, 255, 0.02)",
                padding: "10px 12px",
                border: "1px dashed var(--ln)",
              }}
            >
              📋 <strong>RFC 4180 Audit Trail:</strong> Export contains cryptographic headers:
              timestamp, machine_id, type, direction, amount_usdg, counterparty, status, and
              on-chain tx_hash.
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
