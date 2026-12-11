"use client";

import { useState, useMemo, useEffect, useRef, use } from "react";
import Link from "next/link";
import { formatWalletError } from "@/lib/walletErrors";
import { confirmTransaction } from "@/lib/confirm-tx";
import { useSendTransaction, useChainId, usePublicClient } from "wagmi";
import { encodeFunctionData, isHex, padHex, type Hash, type Hex, type Address } from "viem";
import { findContractAddress, machineRegistryAbi } from "@heph/shared/contracts";
import { getActiveChain, getExplorerBaseUrl } from "@heph/shared/chains";
import { useWallet } from "@/providers/WalletContext";
import {
  useFleetProMachineDetail,
  useFleetProMachineActivity,
  type FleetProActivityItem,
} from "@/lib/api";
import SentinelWatchdogSection from "@/components/SentinelWatchdogSection";
import { AccountLimitsNotice } from "@/components/AccountLimitsNotice";
import { useAccountLimits } from "@/lib/account-limits";
import { BazaarVendorSettings } from "@/components/bazaar/BazaarVendorSettings";
import { HireOperatorPanel } from "@/components/bazaar/HireOperatorPanel";
import { PassportJobsPanel } from "@/components/bazaar/PassportJobsPanel";
import { MachineMemoryPanel } from "@/components/anamnesis/MachineMemoryPanel";

function formatUsdg(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return "—";
  const n = Number(raw) / 1_000_000;
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatRelativeTime(isoOrTimestamp: string | number | null | undefined): string {
  if (!isoOrTimestamp) return "Never";
  const date =
    typeof isoOrTimestamp === "number" ? new Date(isoOrTimestamp * 1000) : new Date(isoOrTimestamp);
  const now = Date.now();
  const diffSec = Math.floor((now - date.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

interface PageProps {
  params: Promise<{ machineId: string }>;
}

export default function FleetMachineDetailPage({ params }: PageProps) {
  const resolvedParams = use(params);
  const rawMachineId = decodeURIComponent(resolvedParams.machineId);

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

  // Fetch machine detail & activity stream
  const shouldFetch = Boolean(address) && (isAuthenticated || isDemo);
  const {
    data: machine,
    isLoading: isDetailLoading,
    error: detailError,
    refetch: refetchDetail,
  } = useFleetProMachineDetail(rawMachineId, shouldFetch);

  const accountLimits = useAccountLimits(machine?.account);

  // Activity filter, pagination & state
  const [activityFilter, setActivityFilter] = useState<string>("all");
  const [activityPage, setActivityPage] = useState<number>(1);
  const {
    data: activityData,
    isLoading: isActivityLoading,
    refetch: refetchActivity,
  } = useFleetProMachineActivity(rawMachineId, activityFilter, undefined, shouldFetch);

  // Safe extraction of activity items supporting both flat arrays and response objects
  const allActivityItems = useMemo<FleetProActivityItem[]>(() => {
    if (!activityData) return [];
    if (Array.isArray(activityData)) return activityData;
    if (Array.isArray(activityData.items)) return activityData.items;
    return [];
  }, [activityData]);

  const ACTIVITY_PAGE_SIZE = 25;
  const totalActivityPages = Math.max(1, Math.ceil(allActivityItems.length / ACTIVITY_PAGE_SIZE));
  const paginatedActivityItems = useMemo(() => {
    const start = (activityPage - 1) * ACTIVITY_PAGE_SIZE;
    return allActivityItems.slice(start, start + ACTIVITY_PAGE_SIZE);
  }, [allActivityItems, activityPage]);

  // Policy Form State (stored as strings to allow natural typing without leaving "0" or "050")
  const [dailyCapInput, setDailyCapInput] = useState<string>("50");
  const [perTxInput, setPerTxInput] = useState<string>("10");
  const [isUpdatingPolicy, setIsUpdatingPolicy] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);

  // Initialize form values from fetched machine ONCE per machineId, preventing background poll resets
  const lastInitializedIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (machine && lastInitializedIdRef.current !== machine.machineId) {
      const daily = Number(machine.dailyCapUsdg) / 1_000_000;
      const perTx = Number(machine.perTxCapUsdg) / 1_000_000;
      if (Number.isFinite(daily) && daily > 0) setDailyCapInput(String(daily));
      if (Number.isFinite(perTx) && perTx > 0) setPerTxInput(String(perTx));
      lastInitializedIdRef.current = machine.machineId;
    }
  }, [machine]);

  // Derived numeric values for validation & presets
  const dailyCapNum = Number(dailyCapInput);
  const perTxNum = Number(perTxInput);
  const isCapInvalid = perTxNum > dailyCapNum && dailyCapNum > 0 && perTxNum > 0;

  // Presets Quick-Select Logic (reactive matching)
  const activePreset =
    perTxNum === 10 && dailyCapNum === 50
      ? "preset-1"
      : perTxNum === 25 && dailyCapNum === 100
        ? "preset-2"
        : perTxNum === 50 && dailyCapNum === 250
          ? "preset-3"
          : null;

  // Kill Switch state
  const [isTogglingFreeze, setIsTogglingFreeze] = useState(false);

  // 1. Policy Update with Pre-Flight Simulation
  const handleUpdatePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (accountLimits.state !== "registry") return;
    if (!isConnected) {
      connectWallet();
      return;
    }
    if (!isAuthenticated && !isDemo) {
      showToast("Please Sign-In with Ethereum (SIWE) first.");
      void signInWithEthereum();
      return;
    }

    if (perTxNum > dailyCapNum) {
      setSimError("Per-swap limit cannot exceed daily USDG cap.");
      return;
    }
    if (
      dailyCapNum <= 0 ||
      perTxNum <= 0 ||
      !Number.isFinite(dailyCapNum) ||
      !Number.isFinite(perTxNum)
    ) {
      setSimError("Caps must be valid numbers greater than 0 USDG.");
      return;
    }

    setSimError(null);
    setIsUpdatingPolicy(true);

    const dailyCapRaw = BigInt(Math.round(dailyCapNum * 1_000_000));
    const perTxRaw = BigInt(Math.round(perTxNum * 1_000_000));
    const targetMachineId = machine?.machineId || rawMachineId;
    const machineIdBytes32 = isHex(targetMachineId)
      ? (padHex(targetMachineId as Hex, { size: 32 }) as Hash)
      : (targetMachineId as Hash);

    try {
      // Step A: Pre-Flight eth_call Simulation
      if (publicClient && registryAddress && !isDemo) {
        try {
          await publicClient.simulateContract({
            address: registryAddress,
            abi: machineRegistryAbi,
            functionName: "setPolicy",
            args: [
              machineIdBytes32,
              {
                maxUsdgOutPerSwap: perTxRaw,
                dailyUsdgOutCap: dailyCapRaw,
                enabled: true,
              },
            ],
            account: address as Address,
          });
        } catch (simErr) {
          const formatted = formatWalletError(simErr);
          setSimError(`Pre-flight simulation reverted: ${formatted.message}`);
          setIsUpdatingPolicy(false);
          return;
        }
      }

      // Step B: Send On-Chain Transaction
      if (!registryAddress || isDemo) {
        showToast("No transaction was sent: a policy change needs a live wallet connection.");
        return;
      }
      showToast("Sending setPolicy transaction to wallet...");
      const data = encodeFunctionData({
        abi: machineRegistryAbi,
        functionName: "setPolicy",
        args: [
          machineIdBytes32,
          {
            maxUsdgOutPerSwap: perTxRaw,
            dailyUsdgOutCap: dailyCapRaw,
            enabled: true,
          },
        ],
      });
      const policyTx = await sendTransactionAsync({ to: registryAddress, data });
      showToast("Transaction sent. Waiting for confirmation...");
      await confirmTransaction(publicClient, policyTx);
      await Promise.all([refetchDetail(), refetchActivity()]);
      showToast(`Spend policy updated: $${perTxNum} per-swap / $${dailyCapNum} daily cap.`);
    } catch (err) {
      const errRes = formatWalletError(err);
      if (errRes.isCancelled) {
        showToast("Transaction cancelled.");
      } else {
        setSimError(errRes.message);
        showToast(`Update failed: ${errRes.message}`);
      }
    } finally {
      setIsUpdatingPolicy(false);
    }
  };

  // 2. Kill Switch Action
  const handleToggleFreeze = async () => {
    if (!isConnected) {
      connectWallet();
      return;
    }
    if (!isAuthenticated && !isDemo) {
      showToast("Please Sign-In with Ethereum (SIWE) first.");
      void signInWithEthereum();
      return;
    }

    const willFreeze = !machine?.frozen;
    setIsTogglingFreeze(true);
    showToast(
      willFreeze
        ? "Engaging Talos Kill Switch on-chain..."
        : "Sending machine unfreeze transaction...",
    );

    const targetMachineId = machine?.machineId || rawMachineId;
    const machineIdBytes32 = isHex(targetMachineId)
      ? (padHex(targetMachineId as Hex, { size: 32 }) as Hash)
      : (targetMachineId as Hash);

    try {
      if (!registryAddress || isDemo) {
        showToast("No transaction was sent: the kill switch needs a live wallet connection.");
        return;
      }
      const functionName = willFreeze ? "freezeMachine" : "unfreezeMachine";
      const data = encodeFunctionData({
        abi: machineRegistryAbi,
        functionName,
        args: [machineIdBytes32],
      });

      const txHash = await sendTransactionAsync({ to: registryAddress, data });
      showToast("Transaction sent. Waiting for confirmation...");
      await confirmTransaction(publicClient, txHash);
      await Promise.all([refetchDetail(), refetchActivity()]);
      showToast(willFreeze ? "Talos Kill Switch engaged." : "Machine operations restored.");
    } catch (err) {
      const errRes = formatWalletError(err);
      showToast(errRes.isCancelled ? "Action cancelled." : `Error: ${errRes.message}`);
    } finally {
      setIsTogglingFreeze(false);
    }
  };

  // 3. Export Machine Activity CSV
  const handleExportCsv = () => {
    const items = activityData?.items || [];
    if (items.length === 0) {
      showToast("No activity records available to export.");
      return;
    }

    const headers = [
      "id",
      "machine_id",
      "type",
      "title",
      "description",
      "amount_usdg",
      "tx_hash",
      "timestamp",
    ];
    const rows = items.map((item: FleetProActivityItem) => [
      item.id,
      item.machineId,
      item.type,
      item.title || item.type,
      `"${(item.description || item.title || "").replace(/"/g, '""')}"`,
      item.amountUsdg ? formatUsdg(item.amountUsdg) : "0.00",
      item.txHash || "",
      item.timestamp,
    ]);

    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `heph-activity-${rawMachineId.slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast("Activity CSV exported successfully!");
  };

  return (
    <main id="v-fleet-detail" className="view on">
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

        {/* --- FROZEN ALERT BANNER --- */}
        {machine?.frozen && (
          <div
            className="card hardware-boot"
            style={{
              marginBottom: "20px",
              borderColor: "#ff4d4f",
              backgroundColor: "rgba(255, 77, 79, 0.08)",
              padding: "16px 20px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span className="terminal-led danger" />
              <b style={{ color: "#ff4d4f", fontSize: "14px", letterSpacing: "0.04em" }}>
                MACHINE FROZEN · TALOS KILL SWITCH ACTIVE
              </b>
            </div>
            <p
              style={{
                margin: "6px 0 0",
                color: "var(--ink)",
                fontSize: "12px",
                lineHeight: "1.5",
              }}
            >
              All autonomous swaps and outgoing payments for this device are blocked on-chain by the
              Uniswap v4 Hook. Unfreeze below to restore operational spending.
            </p>
          </div>
        )}

        {/* --- LOADING / ERROR / UNAUTHORIZED STATES --- */}
        {!shouldFetch ? (
          // Machine data is only requested after sign-in, so nothing is "not found" yet.
          <div className="card" style={{ padding: "36px 20px" }}>
            <b>Sign In Required</b>
            <p style={{ color: "var(--mut)", fontSize: "13px", marginTop: "8px" }}>
              Connect the operator wallet and sign in to view this machine.
            </p>
            <button
              type="button"
              className="btn"
              style={{ marginTop: "14px" }}
              onClick={() => (isConnected ? void signInWithEthereum() : connectWallet())}
            >
              {isConnected ? "Sign In With Ethereum" : "Connect Wallet"}
            </button>
          </div>
        ) : isDetailLoading ? (
          <div className="card" style={{ padding: "48px 16px", textAlign: "center" }}>
            <span className="cap">LOADING MACHINE TELEMETRY & ATTRIBUTE CONTRACTS…</span>
          </div>
        ) : detailError ? (
          <div className="card" style={{ padding: "36px 20px", borderColor: "#ff4d4f" }}>
            <b style={{ color: "#ff4d4f" }}>Access Denied or Machine Not Found</b>
            <p style={{ color: "var(--mut)", fontSize: "13px", marginTop: "8px" }}>
              {detailError.message.includes("403")
                ? "HTTP 403 Forbidden: Your connected wallet is not the registered operator for this machine. Anti-spill security strictly isolates unauthorized fleet access."
                : `Error loading machine: ${detailError.message}`}
            </p>
            <Link
              href="/fleet"
              className="btn ghost"
              style={{ marginTop: "14px", display: "inline-block" }}
            >
              Return to My Fleet
            </Link>
          </div>
        ) : !machine ? (
          <div className="card" style={{ padding: "36px 20px" }}>
            <b>Machine Not Found</b>
            <p style={{ color: "var(--mut)", fontSize: "13px", marginTop: "8px" }}>
              No machine found matching ID {rawMachineId}.
            </p>
          </div>
        ) : (
          <>
            {/* --- MACHINE HEADER CARD --- */}
            <div
              className="card hardware-boot stagger-1"
              style={{
                marginBottom: "24px",
                padding: "24px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                flexWrap: "wrap",
                gap: "20px",
              }}
            >
              <div>
                <div
                  style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" }}
                >
                  <span className="cap">HARDWARE MACHINE ACCOUNT</span>
                  <span
                    style={{
                      fontSize: "9px",
                      fontWeight: 800,
                      padding: "2px 6px",
                      letterSpacing: "0.04em",
                      textTransform: "uppercase",
                      border:
                        machine.badge === "Reference"
                          ? "1px solid var(--hot)"
                          : "1px solid var(--ln)",
                      color: machine.badge === "Reference" ? "var(--hot)" : "var(--dim)",
                    }}
                  >
                    {machine.badge}
                  </span>
                  <span
                    style={{
                      fontSize: "9px",
                      fontWeight: 800,
                      padding: "2px 6px",
                      letterSpacing: "0.04em",
                      textTransform: "uppercase",
                      border: "1px solid var(--ln-strong)",
                      color: "var(--ink)",
                    }}
                  >
                    {machine.tier}
                  </span>
                </div>

                <h2 style={{ margin: "0 0 6px", fontSize: "28px" }}>{machine.label}</h2>

                <div style={{ fontFamily: "var(--m)", fontSize: "12px", color: "var(--mut)" }}>
                  ID: <span style={{ color: "var(--ink)" }}>{machine.machineId}</span>
                </div>
              </div>

              {/* Header External Links & Status */}
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-end",
                  gap: "10px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  {machine.frozen ? (
                    <span
                      className="badge warn"
                      style={{ background: "rgba(255, 77, 79, 0.15)", color: "#ff4d4f" }}
                    >
                      FROZEN
                    </span>
                  ) : (
                    <span className="badge ok">ACTIVE</span>
                  )}
                </div>

                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  <Link
                    href={`/passport?id=${encodeURIComponent(machine.machineId)}`}
                    className="btn ghost"
                    style={{ fontSize: "11px", padding: "6px 12px" }}
                  >
                    Public Passport ↗
                  </Link>
                  <a
                    href={`${explorerUrl}/address/${machine.account}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn ghost"
                    style={{ fontSize: "11px", padding: "6px 12px" }}
                  >
                    Blockscout Explorer ↗
                  </a>
                </div>
              </div>
            </div>

            {/* --- 2-COLUMN OPERATIONAL GRID --- */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))",
                gap: "24px",
                marginBottom: "24px",
              }}
            >
              {/* === LEFT COLUMN: SPEND POLICY & KILL SWITCH === */}
              <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
                {/* 1. Spend Policy Form */}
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
                      <line x1="4" y1="21" x2="4" y2="14" />
                      <line x1="4" y1="10" x2="4" y2="3" />
                      <line x1="12" y1="21" x2="12" y2="12" />
                      <line x1="12" y1="8" x2="12" y2="3" />
                      <line x1="20" y1="21" x2="20" y2="16" />
                      <line x1="20" y1="12" x2="20" y2="3" />
                      <line x1="1" y1="14" x2="7" y2="14" />
                      <line x1="9" y1="8" x2="15" y2="8" />
                      <line x1="17" y1="16" x2="23" y2="16" />
                    </svg>
                    <span>TALOS SPEND POLICY CONTROLLER</span>
                  </div>
                  {accountLimits.state === "account" ? (
                    <AccountLimitsNotice
                      perPayment={accountLimits.perPayment}
                      daily={accountLimits.daily}
                      accountUrl={`${explorerUrl}/address/${machine.account}`}
                    />
                  ) : (
                    <>
                      <p
                        style={{
                          color: "var(--mut)",
                          fontSize: "12px",
                          lineHeight: "1.5",
                          margin: "0 0 16px",
                        }}
                      >
                        Define on-chain outflow limits enforced by the Uniswap v4 Hook. Any swap or
                        settlement exceeding these parameters will immediately revert on-chain.
                      </p>

                      {/* Current Active Caps Display */}
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))",
                          gap: "12px",
                          marginBottom: "16px",
                          background: "var(--bg-card)",
                          padding: "12px 14px",
                          border: "1px solid var(--ln)",
                          width: "100%",
                          boxSizing: "border-box",
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <span className="cap" style={{ fontSize: "10px" }}>
                            CURRENT PER-SWAP
                          </span>
                          <b
                            style={{
                              fontSize: "18px",
                              display: "block",
                              color: "var(--ink)",
                              marginTop: "2px",
                            }}
                          >
                            ${formatUsdg(machine.perTxCapUsdg)}
                          </b>
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <span className="cap" style={{ fontSize: "10px" }}>
                            CURRENT DAILY CAP
                          </span>
                          <b
                            style={{
                              fontSize: "18px",
                              display: "block",
                              color: "var(--ink)",
                              marginTop: "2px",
                            }}
                          >
                            ${formatUsdg(machine.dailyCapUsdg)}
                          </b>
                        </div>
                      </div>

                      {/* Policy Form */}
                      <form
                        onSubmit={handleUpdatePolicy}
                        style={{ width: "100%", boxSizing: "border-box" }}
                      >
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
                            gap: "12px",
                            marginBottom: "14px",
                            width: "100%",
                            boxSizing: "border-box",
                          }}
                        >
                          <label
                            className="field"
                            style={{
                              marginBottom: 0,
                              minWidth: 0,
                              width: "100%",
                              boxSizing: "border-box",
                            }}
                          >
                            Per-Swap Limit ($)
                            <input
                              type="number"
                              min="1"
                              step="1"
                              value={perTxInput}
                              onChange={(e) => setPerTxInput(e.target.value)}
                              disabled={isUpdatingPolicy}
                              style={{ width: "100%", minWidth: 0, boxSizing: "border-box" }}
                            />
                          </label>
                          <label
                            className="field"
                            style={{
                              marginBottom: 0,
                              minWidth: 0,
                              width: "100%",
                              boxSizing: "border-box",
                            }}
                          >
                            Daily Spend Cap ($)
                            <input
                              type="number"
                              min="1"
                              step="1"
                              value={dailyCapInput}
                              onChange={(e) => setDailyCapInput(e.target.value)}
                              disabled={isUpdatingPolicy}
                              style={{ width: "100%", minWidth: 0, boxSizing: "border-box" }}
                            />
                          </label>
                        </div>

                        {/* Presets - Responsive Equal Grid */}
                        <div
                          style={{ marginBottom: "18px", width: "100%", boxSizing: "border-box" }}
                        >
                          <span
                            className="cap"
                            style={{ fontSize: "10px", display: "block", marginBottom: "6px" }}
                          >
                            PRESETS (QUICK SELECT):
                          </span>
                          <div
                            style={{
                              display: "grid",
                              gridTemplateColumns: "repeat(auto-fit, minmax(88px, 1fr))",
                              gap: "8px",
                              width: "100%",
                              boxSizing: "border-box",
                            }}
                          >
                            <button
                              type="button"
                              className="pill"
                              style={{
                                width: "100%",
                                textAlign: "center",
                                justifyContent: "center",
                                fontSize: "11px",
                                fontWeight: 700,
                                padding: "8px 10px",
                                border: `1px solid ${activePreset === "preset-1" ? "var(--hot)" : "var(--ln-strong)"}`,
                                fontFamily: "var(--m)",
                                background:
                                  activePreset === "preset-1" ? "var(--hot)" : "var(--bg-card)",
                                color: activePreset === "preset-1" ? "#050505" : "var(--ink)",
                                boxShadow:
                                  activePreset === "preset-1"
                                    ? "0 0 10px rgba(255, 90, 31, 0.35)"
                                    : "none",
                                cursor: "pointer",
                                transition: "all 0.15s ease",
                              }}
                              onClick={() => {
                                setPerTxInput("10");
                                setDailyCapInput("50");
                              }}
                            >
                              $10 / $50
                            </button>
                            <button
                              type="button"
                              className="pill"
                              style={{
                                width: "100%",
                                textAlign: "center",
                                justifyContent: "center",
                                fontSize: "11px",
                                fontWeight: 700,
                                padding: "8px 10px",
                                border: `1px solid ${activePreset === "preset-2" ? "var(--hot)" : "var(--ln-strong)"}`,
                                fontFamily: "var(--m)",
                                background:
                                  activePreset === "preset-2" ? "var(--hot)" : "var(--bg-card)",
                                color: activePreset === "preset-2" ? "#050505" : "var(--ink)",
                                boxShadow:
                                  activePreset === "preset-2"
                                    ? "0 0 10px rgba(255, 90, 31, 0.35)"
                                    : "none",
                                cursor: "pointer",
                                transition: "all 0.15s ease",
                              }}
                              onClick={() => {
                                setPerTxInput("25");
                                setDailyCapInput("100");
                              }}
                            >
                              $25 / $100
                            </button>
                            <button
                              type="button"
                              className="pill"
                              style={{
                                width: "100%",
                                textAlign: "center",
                                justifyContent: "center",
                                fontSize: "11px",
                                fontWeight: 700,
                                padding: "8px 10px",
                                border: `1px solid ${activePreset === "preset-3" ? "var(--hot)" : "var(--ln-strong)"}`,
                                fontFamily: "var(--m)",
                                background:
                                  activePreset === "preset-3" ? "var(--hot)" : "var(--bg-card)",
                                color: activePreset === "preset-3" ? "#050505" : "var(--ink)",
                                boxShadow:
                                  activePreset === "preset-3"
                                    ? "0 0 10px rgba(255, 90, 31, 0.35)"
                                    : "none",
                                cursor: "pointer",
                                transition: "all 0.15s ease",
                              }}
                              onClick={() => {
                                setPerTxInput("50");
                                setDailyCapInput("250");
                              }}
                            >
                              $50 / $250
                            </button>
                          </div>
                        </div>

                        {/* Validation Warning / Error */}
                        {isCapInvalid && (
                          <div style={{ color: "#ff4d4f", fontSize: "12px", marginBottom: "12px" }}>
                            ⚠️ Per-swap limit (${perTxInput}) cannot exceed daily USDG cap ($
                            {dailyCapInput}).
                          </div>
                        )}
                        {simError && (
                          <div
                            style={{
                              color: "#ff4d4f",
                              fontSize: "12px",
                              marginBottom: "12px",
                              padding: "8px",
                              background: "rgba(255, 77, 79, 0.1)",
                              border: "1px solid rgba(255, 77, 79, 0.3)",
                            }}
                          >
                            {simError}
                          </div>
                        )}

                        {/* Action Button: Styled as high-precision .btn ghost matching Export CSV with Cyber Bolt SVG */}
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
                            cursor:
                              isUpdatingPolicy || isCapInvalid || perTxNum <= 0 || dailyCapNum <= 0
                                ? "not-allowed"
                                : "pointer",
                            opacity:
                              isUpdatingPolicy || isCapInvalid || perTxNum <= 0 || dailyCapNum <= 0
                                ? 0.45
                                : 1,
                            transition: "all 0.15s ease",
                          }}
                          disabled={
                            accountLimits.state === "checking" ||
                            isUpdatingPolicy ||
                            isCapInvalid ||
                            perTxNum <= 0 ||
                            dailyCapNum <= 0
                          }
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
                            style={{ flexShrink: 0 }}
                          >
                            <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                          </svg>
                          <span>
                            {isUpdatingPolicy
                              ? "Simulating & Updating..."
                              : "Update Policy On-Chain ↗"}
                          </span>
                        </button>
                      </form>
                    </>
                  )}
                </div>

                {/* 2. Kill Switch Controller */}
                <div className="card hardware-boot stagger-3" style={{ padding: "24px" }}>
                  <div
                    className="cap"
                    style={{
                      color: "#ff4d4f",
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
                      stroke="#ff4d4f"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2" />
                      <line x1="12" y1="8" x2="12" y2="12" />
                      <line x1="12" y1="16" x2="12.01" y2="16" />
                    </svg>
                    <span>TALOS KILL SWITCH (SINGLE DEVICE)</span>
                  </div>
                  <p
                    style={{
                      color: "var(--mut)",
                      fontSize: "12px",
                      lineHeight: "1.5",
                      margin: "0 0 16px",
                    }}
                  >
                    One-click emergency isolation for this unit. In case of physical tampering,
                    hardware anomaly, or key compromise, freeze immediately.
                  </p>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "16px",
                    }}
                  >
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <span className={`terminal-led ${machine.frozen ? "danger" : "active"}`} />
                        <span style={{ fontWeight: 700, fontSize: "13px" }}>
                          {machine.frozen ? "KILL SWITCH ENGAGED" : "DEVICE OPERATIONAL"}
                        </span>
                      </div>
                      <span
                        style={{
                          fontSize: "11px",
                          color: "var(--mut)",
                          marginTop: "2px",
                          display: "block",
                        }}
                      >
                        {machine.frozen
                          ? "Swaps halted on-chain by hook."
                          : "Device authorized to transact."}
                      </span>
                    </div>

                    <button
                      type="button"
                      className="btn"
                      disabled={isTogglingFreeze}
                      onClick={handleToggleFreeze}
                      style={{
                        background: machine.frozen ? "var(--hot)" : "#d9381e",
                        color: machine.frozen ? "#050505" : "#EDE8DF",
                        border: `1px solid ${machine.frozen ? "var(--hot)" : "#b02a14"}`,
                        fontWeight: 800,
                        padding: "10px 18px",
                        fontSize: "12px",
                      }}
                    >
                      {isTogglingFreeze
                        ? "TRANSACTING..."
                        : machine.frozen
                          ? "DISARM / UNFREEZE"
                          : "ENGAGE KILL SWITCH"}
                    </button>
                  </div>
                </div>
              </div>

              {/* === RIGHT COLUMN: BALANCES & SWEEPER STATUS === */}
              <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
                {/* 1. Account Balances Card */}
                <div className="card hardware-boot stagger-2" style={{ padding: "24px" }}>
                  <div
                    className="cap"
                    style={{
                      color: "var(--hot)",
                      marginBottom: "12px",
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
                      <rect x="2" y="5" width="20" height="14" rx="2" />
                      <line x1="2" y1="10" x2="22" y2="10" />
                      <circle cx="7" cy="15" r="1.5" fill="var(--hot)" />
                    </svg>
                    <span>BALANCES & PREPAID GAS FUEL</span>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                    {/* USDG Balance */}
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <div>
                        <span style={{ fontSize: "13px", fontWeight: 700, color: "var(--ink)" }}>
                          Smart Account USDG
                        </span>
                        <span style={{ display: "block", fontSize: "11px", color: "var(--mut)" }}>
                          Available liquidity for machine-to-machine payments
                        </span>
                      </div>
                      <b style={{ fontSize: "18px", color: "var(--ink)" }}>
                        ${formatUsdg(machine.balances?.usdg)}{" "}
                        <span style={{ fontSize: "12px", color: "var(--dim)" }}>USDG</span>
                      </b>
                    </div>

                    {/* Prepaid Gas Credit in Paymaster */}
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <div>
                        <span style={{ fontSize: "13px", fontWeight: 700, color: "var(--ink)" }}>
                          Paymaster Prepaid Gas
                        </span>
                        <span style={{ display: "block", fontSize: "11px", color: "var(--mut)" }}>
                          ETH gas sponsorship credit on {activeChain.name}
                        </span>
                      </div>
                      <b style={{ fontSize: "14px", fontFamily: "var(--m)", color: "var(--ink)" }}>
                        ${formatUsdg(machine.balances?.prepaidGasUsdg)} USDG
                      </b>
                    </div>

                    {/* Cumulative Swept USDG */}
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <div>
                        <span style={{ fontSize: "13px", fontWeight: 700, color: "var(--ink)" }}>
                          Swept Revenue to Vault
                        </span>
                        <span style={{ display: "block", fontSize: "11px", color: "var(--mut)" }}>
                          Accumulated earnings safely swept to cold vault
                        </span>
                      </div>
                      <b style={{ fontSize: "16px", color: "var(--dim)" }}>
                        ${formatUsdg(machine.balances?.sweptTotalUsdg)}{" "}
                        <span style={{ fontSize: "11px" }}>USDG</span>
                      </b>
                    </div>
                  </div>

                  {/* Cryptographic Identifiers */}
                  <div
                    style={{
                      marginTop: "20px",
                      paddingTop: "16px",
                      borderTop: "1px solid var(--ln)",
                      fontSize: "11px",
                      fontFamily: "var(--m)",
                      display: "flex",
                      flexDirection: "column",
                      gap: "8px",
                    }}
                  >
                    <div>
                      <span style={{ color: "var(--mut)" }}>SMART ACCOUNT (ERC-4337): </span>
                      <a
                        href={`${explorerUrl}/address/${machine.account}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: "var(--ink)", textDecoration: "none" }}
                      >
                        {machine.account} ↗
                      </a>
                    </div>
                    <div>
                      <span style={{ color: "var(--mut)" }}>OPERATOR: </span>
                      <span style={{ color: "var(--ink)" }}>{machine.operator}</span>
                    </div>
                    <div>
                      <span style={{ color: "var(--mut)" }}>HARDWARE SIGNER: </span>
                      <span style={{ color: "var(--ink)" }}>{machine.signer}</span>
                    </div>
                  </div>
                </div>

                {/* 2. SurplusSweeper Status Card (Read-Only Beta) */}
                <div className="card hardware-boot stagger-3" style={{ padding: "24px" }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "10px",
                      flexWrap: "wrap",
                      marginBottom: "8px",
                    }}
                  >
                    <div
                      className="cap"
                      style={{
                        color: "var(--hot)",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "8px",
                        marginBottom: 0,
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
                        <rect x="3" y="3" width="18" height="18" rx="2" />
                        <circle cx="12" cy="12" r="5" />
                        <line x1="12" y1="12" x2="15" y2="9" />
                        <circle cx="12" cy="12" r="1.5" fill="var(--hot)" />
                      </svg>
                      <span>SURPLUS SWEEPER (AUTOMATED VAULT SWEEP)</span>
                    </div>

                    <span
                      className="badge"
                      style={{
                        fontSize: "10px",
                        fontFamily: "var(--m)",
                        letterSpacing: "0.04em",
                        background: "rgba(255, 255, 255, 0.05)",
                        color: "var(--mut)",
                        border: "1px solid var(--ln)",
                      }}
                    >
                      READ-ONLY (BETA)
                    </span>
                  </div>

                  <p
                    style={{
                      color: "var(--mut)",
                      fontSize: "12px",
                      lineHeight: "1.5",
                      margin: "0 0 14px",
                    }}
                  >
                    Automatically sweeps machine revenues exceeding the reserve buffer directly to
                    the operator's cold treasury vault.
                  </p>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: "12px",
                      background: "var(--bg-card)",
                      padding: "12px",
                      border: "1px solid var(--ln)",
                      marginBottom: "12px",
                    }}
                  >
                    <div>
                      <span className="cap" style={{ fontSize: "10px" }}>
                        RESERVE BUFFER
                      </span>
                      <b
                        style={{
                          fontSize: "16px",
                          display: "block",
                          color: "var(--ink)",
                          marginTop: "2px",
                        }}
                      >
                        ${formatUsdg(machine.sweeper?.reserveThresholdUsdg)}
                      </b>
                    </div>
                    <div>
                      <span className="cap" style={{ fontSize: "10px" }}>
                        STATUS
                      </span>
                      <b
                        style={{
                          fontSize: "14px",
                          display: "block",
                          color: machine.sweeper?.enabled ? "#22c55e" : "var(--dim)",
                          marginTop: "4px",
                        }}
                      >
                        {!machine.sweeper
                          ? "—"
                          : machine.sweeper.enabled
                            ? "ACTIVE · AUTO-SWEEP"
                            : "DISABLED"}
                      </b>
                    </div>
                  </div>

                  <div
                    style={{
                      fontSize: "11px",
                      fontFamily: "var(--m)",
                      color: "var(--mut)",
                    }}
                  >
                    DESTINATION VAULT:{" "}
                    <span style={{ color: "var(--ink)" }}>
                      {machine.sweeper?.enabled ? machine.sweeper.destinationVault : "—"}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <BazaarVendorSettings
              account={machine.account}
              address={isDemo ? undefined : address}
              showToast={showToast}
            />

            <HireOperatorPanel
              machineId={machine.machineId || rawMachineId}
              account={machine.account}
              operator={machine.operator}
              address={isDemo ? undefined : address}
              showToast={showToast}
            />

            {/* Hire jobs of this machine: active escrow, deliveries, disputes (from machine records) */}
            <div style={{ marginBottom: "24px" }}>
              <PassportJobsPanel machineId={machine.machineId || rawMachineId} />
            </div>

            {/* === SENTINEL AUTONOMOUS WATCHDOG SECTION (HEPH v1.5) === */}
            <SentinelWatchdogSection
              machineId={machine.machineId || rawMachineId}
              operator={machine.operator}
              isOperator={Boolean(
                address && address.toLowerCase() === machine.operator.toLowerCase(),
              )}
              onMachineUnfreezed={() => {
                void refetchDetail();
                void refetchActivity();
              }}
              showToast={showToast}
            />

            {/* === ACTIVITY FEED & CSV EXPORT === */}
            <div
              className="card hardware-boot stagger-4"
              style={{ padding: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}
            >
              {/* Activity Toolbar */}
              <div
                style={{
                  padding: "16px 20px",
                  borderBottom: "1px solid var(--ln)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "14px",
                }}
              >
                <div>
                  <div
                    className="cap"
                    style={{
                      color: "var(--hot)",
                      marginBottom: "4px",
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
                      <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
                    </svg>
                    <span>MACHINE ACTIVITY FEED & AUDIT TRAIL</span>
                  </div>
                  <span style={{ fontSize: "12px", color: "var(--mut)", display: "block" }}>
                    Settled payments, blocked transactions, policy changes, and freeze events.
                  </span>
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                    flexWrap: "wrap",
                  }}
                >
                  {/* Filter Pills: All, Payments Out, In, Blocked, Policy, Freeze, Sweep */}
                  <div className="pills" role="tablist">
                    <button
                      type="button"
                      className="pill"
                      style={{ fontSize: "11px", padding: "4px 8px" }}
                      aria-pressed={activityFilter === "all"}
                      onClick={() => {
                        setActivityFilter("all");
                        setActivityPage(1);
                      }}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      className="pill"
                      style={{ fontSize: "11px", padding: "4px 8px" }}
                      aria-pressed={activityFilter === "payment_out"}
                      onClick={() => {
                        setActivityFilter("payment_out");
                        setActivityPage(1);
                      }}
                    >
                      Payments Out
                    </button>
                    <button
                      type="button"
                      className="pill"
                      style={{ fontSize: "11px", padding: "4px 8px" }}
                      aria-pressed={activityFilter === "payment_in"}
                      onClick={() => {
                        setActivityFilter("payment_in");
                        setActivityPage(1);
                      }}
                    >
                      Payments In
                    </button>
                    <button
                      type="button"
                      className="pill"
                      style={{ fontSize: "11px", padding: "4px 8px" }}
                      aria-pressed={activityFilter === "blocked"}
                      onClick={() => {
                        setActivityFilter("blocked");
                        setActivityPage(1);
                      }}
                    >
                      Blocked
                    </button>
                    <button
                      type="button"
                      className="pill"
                      style={{ fontSize: "11px", padding: "4px 8px" }}
                      aria-pressed={activityFilter === "policy"}
                      onClick={() => {
                        setActivityFilter("policy");
                        setActivityPage(1);
                      }}
                    >
                      Policy
                    </button>
                    <button
                      type="button"
                      className="pill"
                      style={{ fontSize: "11px", padding: "4px 8px" }}
                      aria-pressed={activityFilter === "freeze"}
                      onClick={() => {
                        setActivityFilter("freeze");
                        setActivityPage(1);
                      }}
                    >
                      Freeze
                    </button>
                    <button
                      type="button"
                      className="pill"
                      style={{ fontSize: "11px", padding: "4px 8px" }}
                      aria-pressed={activityFilter === "sweep"}
                      onClick={() => {
                        setActivityFilter("sweep");
                        setActivityPage(1);
                      }}
                    >
                      Sweep
                    </button>
                  </div>

                  {/* Export CSV Button */}
                  <button
                    type="button"
                    className="btn ghost"
                    style={{
                      minHeight: "32px",
                      height: "32px",
                      fontSize: "11px",
                      padding: "0 12px",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                    }}
                    onClick={handleExportCsv}
                  >
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      style={{ flexShrink: 0 }}
                    >
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="7 10 12 15 17 10" />
                      <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                    <span>Export CSV</span>
                  </button>
                </div>
              </div>

              {/* Activity Table with .tbltop */}
              <div
                className="tbltop"
                style={{
                  width: "100%",
                  overflowX: "auto",
                  WebkitOverflowScrolling: "touch",
                  position: "relative",
                }}
              >
                <table
                  className="tbl"
                  style={{
                    width: "100%",
                    minWidth: "820px",
                    borderCollapse: "separate",
                    borderSpacing: 0,
                  }}
                >
                  <thead>
                    <tr>
                      <th
                        style={{
                          padding: "12px 18px",
                          fontSize: "11px",
                          textTransform: "uppercase",
                          width: "16%",
                          textAlign: "left",
                        }}
                      >
                        Time (UTC / Local)
                      </th>
                      <th
                        style={{
                          padding: "12px 18px",
                          fontSize: "11px",
                          textTransform: "uppercase",
                          width: "16%",
                          textAlign: "left",
                        }}
                      >
                        Event Type
                      </th>
                      <th
                        style={{
                          padding: "12px 18px",
                          fontSize: "11px",
                          textTransform: "uppercase",
                          width: "40%",
                          textAlign: "left",
                        }}
                      >
                        Description
                      </th>
                      <th
                        style={{
                          padding: "12px 18px",
                          fontSize: "11px",
                          textTransform: "uppercase",
                          width: "14%",
                          textAlign: "right",
                        }}
                      >
                        Amount
                      </th>
                      <th
                        style={{
                          padding: "12px 18px",
                          fontSize: "11px",
                          textTransform: "uppercase",
                          width: "14%",
                          textAlign: "right",
                        }}
                      >
                        Transaction
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {isActivityLoading ? (
                      <tr>
                        <td
                          colSpan={5}
                          style={{
                            textAlign: "center",
                            padding: "36px",
                            color: "var(--mut)",
                            fontFamily: "var(--m)",
                            fontSize: "12px",
                          }}
                        >
                          Loading activity events from indexer…
                        </td>
                      </tr>
                    ) : allActivityItems.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          style={{
                            textAlign: "center",
                            padding: "36px",
                            color: "var(--mut)",
                            fontFamily: "var(--m)",
                            fontSize: "12px",
                          }}
                        >
                          No activity records found matching filter "{activityFilter}".
                        </td>
                      </tr>
                    ) : (
                      paginatedActivityItems.map((item: FleetProActivityItem) => {
                        const isUnfreeze = item.type.toLowerCase().includes("unfreeze");
                        const isFreeze =
                          !isUnfreeze &&
                          (item.type.toLowerCase().includes("freeze") ||
                            item.status?.toLowerCase().includes("frozen"));
                        const isBlocked =
                          item.type.toLowerCase().includes("blocked") ||
                          item.status?.toLowerCase().includes("blocked");
                        const isSettled =
                          isUnfreeze ||
                          item.type.toLowerCase().includes("settled") ||
                          item.type.toLowerCase().includes("payment_out") ||
                          item.type.toLowerCase().includes("payment_in") ||
                          item.status?.toLowerCase() === "settled" ||
                          item.status?.toLowerCase() === "confirmed";

                        return (
                          <tr
                            key={item.id}
                            style={{
                              borderBottom: "1px solid var(--ln)",
                              transition: "background 0.15s ease",
                            }}
                          >
                            {/* Time */}
                            <td
                              style={{
                                padding: "14px 18px",
                                whiteSpace: "nowrap",
                                verticalAlign: "middle",
                                fontFamily: "var(--m)",
                                fontSize: "12px",
                              }}
                            >
                              <span style={{ color: "var(--ink)", fontWeight: 600 }}>
                                {formatRelativeTime(item.timestamp)}
                              </span>
                              <span
                                style={{
                                  display: "block",
                                  fontSize: "10px",
                                  color: "var(--dim)",
                                  marginTop: "2px",
                                }}
                              >
                                {new Date(item.timestamp).toLocaleTimeString([], {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  second: "2-digit",
                                })}
                              </span>
                            </td>

                            {/* Event Type */}
                            <td
                              style={{
                                padding: "14px 18px",
                                whiteSpace: "nowrap",
                                verticalAlign: "middle",
                              }}
                            >
                              <span
                                className={`badge ${isBlocked || isFreeze ? "warn" : isSettled ? "ok" : ""}`}
                                style={{
                                  fontSize: "10px",
                                  fontWeight: 800,
                                  letterSpacing: "0.04em",
                                  fontFamily: "var(--m)",
                                  background:
                                    isBlocked || isFreeze
                                      ? "rgba(255, 77, 79, 0.15)"
                                      : isSettled
                                        ? "rgba(34, 197, 94, 0.15)"
                                        : "rgba(255, 255, 255, 0.06)",
                                  color:
                                    isBlocked || isFreeze
                                      ? "#ff4d4f"
                                      : isSettled
                                        ? "#22c55e"
                                        : "var(--ink)",
                                  border: `1px solid ${
                                    isBlocked || isFreeze
                                      ? "rgba(255, 77, 79, 0.3)"
                                      : isSettled
                                        ? "rgba(34, 197, 94, 0.3)"
                                        : "var(--ln)"
                                  }`,
                                }}
                              >
                                {item.type}
                              </span>
                            </td>

                            {/* Description */}
                            <td
                              style={{
                                padding: "14px 18px",
                                fontSize: "12px",
                                color: "var(--ink)",
                                verticalAlign: "middle",
                                lineHeight: "1.4",
                                maxWidth: "340px",
                                wordBreak: "break-word",
                              }}
                            >
                              <span style={{ fontWeight: 500 }}>
                                {item.description ||
                                  item.title ||
                                  item.reason ||
                                  `${item.type.toUpperCase()} Event`}
                              </span>
                            </td>

                            {/* Amount */}
                            <td
                              style={{
                                padding: "14px 18px",
                                whiteSpace: "nowrap",
                                fontFamily: "var(--m)",
                                textAlign: "right",
                                verticalAlign: "middle",
                              }}
                            >
                              {item.amountUsdg ? (
                                <span
                                  style={{
                                    fontWeight: 700,
                                    fontSize: "13px",
                                    color: isBlocked ? "#ff4d4f" : "var(--ink)",
                                  }}
                                >
                                  ${formatUsdg(item.amountUsdg)}{" "}
                                  <span style={{ fontSize: "10px", color: "var(--dim)" }}>
                                    USDG
                                  </span>
                                </span>
                              ) : (
                                <span style={{ color: "var(--dim)", fontSize: "12px" }}>-</span>
                              )}
                            </td>

                            {/* Transaction */}
                            <td
                              style={{
                                padding: "14px 18px",
                                textAlign: "right",
                                whiteSpace: "nowrap",
                                verticalAlign: "middle",
                              }}
                            >
                              {item.txHash ? (
                                <a
                                  href={`${explorerUrl}/tx/${item.txHash}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="tx-link"
                                  style={{
                                    color: "var(--hot)",
                                    fontSize: "11px",
                                    fontFamily: "var(--m)",
                                    textDecoration: "none",
                                    fontWeight: 600,
                                  }}
                                >
                                  {item.txHash.slice(0, 6)}…{item.txHash.slice(-4)} ↗
                                </a>
                              ) : item.type === "blocked" ||
                                item.status?.includes("blocked") ||
                                item.reason?.toLowerCase().includes("kill switch") ||
                                item.reason?.toLowerCase().includes("blocked") ? (
                                <span
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "4px",
                                    fontSize: "10px",
                                    fontFamily: "var(--m)",
                                    color: "var(--hot)",
                                    backgroundColor: "rgba(255, 90, 31, 0.08)",
                                    border: "1px solid rgba(255, 90, 31, 0.25)",
                                    padding: "2px 8px",
                                    borderRadius: "2px",
                                    textTransform: "uppercase",
                                    letterSpacing: "0.5px",
                                    fontWeight: 600,
                                  }}
                                  title="Payment intent rejected fail-closed off-chain. 0 ETH gas drained."
                                >
                                  Fail-Closed (0 Gas)
                                </span>
                              ) : (
                                <span
                                  style={{
                                    color: "var(--mut)",
                                    fontSize: "11px",
                                    fontFamily: "var(--m)",
                                  }}
                                >
                                  Off-Chain Intent
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination Controls: 25 items per page */}
              {totalActivityPages > 1 && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "12px 18px",
                    borderTop: "1px solid var(--ln)",
                    backgroundColor: "var(--bg-panel)",
                    flexWrap: "wrap",
                    gap: "10px",
                  }}
                >
                  <span style={{ fontSize: "11px", color: "var(--mut)", fontFamily: "var(--m)" }}>
                    Showing {(activityPage - 1) * ACTIVITY_PAGE_SIZE + 1}–
                    {Math.min(activityPage * ACTIVITY_PAGE_SIZE, allActivityItems.length)} of{" "}
                    {allActivityItems.length} events (25 per page)
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <button
                      type="button"
                      className="btn ghost"
                      style={{ fontSize: "11px", padding: "4px 10px", height: "28px" }}
                      disabled={activityPage === 1}
                      onClick={() => setActivityPage((p) => Math.max(1, p - 1))}
                    >
                      &larr; Prev
                    </button>
                    <span
                      style={{
                        fontSize: "11px",
                        color: "var(--ink)",
                        fontFamily: "var(--m)",
                        padding: "0 6px",
                      }}
                    >
                      {activityPage} / {totalActivityPages}
                    </span>
                    <button
                      type="button"
                      className="btn ghost"
                      style={{ fontSize: "11px", padding: "4px 10px", height: "28px" }}
                      disabled={activityPage >= totalActivityPages}
                      onClick={() => setActivityPage((p) => Math.min(totalActivityPages, p + 1))}
                    >
                      Next &rarr;
                    </button>
                  </div>
                </div>
              )}
            </div>
            <div style={{ marginTop: "24px" }}>
              <MachineMemoryPanel
                machineId={rawMachineId}
                machineLabel={machine?.label}
                showExportButton
                title="MACHINE ANAMNESIS MEMORY // EXPORT & VERIFY"
              />
            </div>
          </>
        )}
      </div>
    </main>
  );
}
