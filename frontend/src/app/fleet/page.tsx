"use client";

import { useState, useMemo, useEffect } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { formatWalletError } from "@/lib/walletErrors";
import { useSendTransaction, useChainId, useReadContract } from "wagmi";
import { encodeFunctionData, isHex, padHex, type Address, type Hash, type Hex } from "viem";
import {
  findContractAddress,
  machineRegistryAbi,
  sentinelGuardianModuleAbi,
} from "@heph/shared/contracts";
import { getActiveChain, getExplorerBaseUrl } from "@heph/shared/chains";
import { useWallet } from "@/providers/WalletContext";
import { useScrollLock } from "@/lib/useScrollLock";
import {
  useFleetProSummary,
  useFleetProMachines,
  simulateDynamicFreeze,
  useFleetSentinelStatus,
  toggleFleetSentinelGuard,
  useFleetSentinelLogs,
  type FleetProMachine,
} from "@/lib/api";
import { FleetMemoryTab } from "@/components/anamnesis/FleetMemoryTab";

function AnimatedNumber({ value }: { value: number | unknown }) {
  const numValue = typeof value === "number" && !isNaN(value) ? value : Number(value) || 0;
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    let startTime: number | null = null;
    let animId: number;
    const duration = 600;

    const animate = (now: number) => {
      if (!startTime) startTime = now;
      const progress = Math.min(1, (now - startTime) / duration);
      const ease = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      setDisplay(Math.round(numValue * ease));

      if (progress < 1) {
        animId = requestAnimationFrame(animate);
      }
    };

    animId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animId);
  }, [numValue]);

  return <>{display.toLocaleString("en-US")}</>;
}

function formatUsdg(raw: string | number | undefined): string {
  const n = Number(raw ?? 0) / 1_000_000;
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatRelativeTime(isoOrTimestamp: string | number | undefined): string {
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

export default function FleetProPage() {
  const {
    isConnected,
    address,
    isDemo,
    connectWallet,
    disconnectWallet,
    isAuthenticated,
    isAuthenticating,
    authError,
    signInWithEthereum,
  } = useWallet();

  const chainId = useChainId();
  const activeChain = useMemo(() => getActiveChain(), []);
  const { sendTransactionAsync } = useSendTransaction();

  // Registry and Sentinel Guardian contract addresses on active chain
  const registryAddress = useMemo(() => {
    return findContractAddress(chainId, "MachineRegistry");
  }, [chainId]);

  const sentinelModuleAddress = useMemo(() => {
    return findContractAddress(chainId, "SentinelGuardianModule");
  }, [chainId]);

  const explorerUrl = useMemo(() => getExplorerBaseUrl(chainId), [chainId]);

  // Read on-chain guardian of operator
  const { data: onChainGuardian, refetch: refetchGuardian } = useReadContract({
    address: registryAddress,
    abi: machineRegistryAbi,
    functionName: "guardianOf",
    args: address ? [address as Address] : undefined,
    query: {
      enabled: Boolean(address && registryAddress),
    },
  });

  const isGuardianAuthorizedOnChain = useMemo(() => {
    if (!sentinelModuleAddress || !onChainGuardian) return false;
    return onChainGuardian.toLowerCase() === sentinelModuleAddress.toLowerCase();
  }, [sentinelModuleAddress, onChainGuardian]);

  // Read on-chain fleet guarded status on SentinelGuardianModule
  const { data: isFleetGuardedOnChain, refetch: refetchFleetGuardedOnChain } = useReadContract({
    address: sentinelModuleAddress,
    abi: sentinelGuardianModuleAbi,
    functionName: "isFleetGuarded",
    args: address ? [address as Address] : undefined,
    query: {
      enabled: Boolean(sentinelModuleAddress && address),
      refetchInterval: 2_000,
    },
  });

  // Toast notification state
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  };

  // Live Query Hooks from /v1/fleet/*
  const shouldFetchLive = Boolean(address) && (isAuthenticated || isDemo);
  const {
    data: fleetSummary,
    isLoading: isSummaryLoading,
    refetch: refetchSummary,
  } = useFleetProSummary(shouldFetchLive);

  const {
    data: fleetMachines = [],
    isLoading: isMachinesLoading,
    refetch: refetchMachines,
  } = useFleetProMachines(shouldFetchLive);

  // Sentinel Fleet Status & Logs
  const { data: fleetSentinelStatus, refetch: refetchFleetSentinelStatus } =
    useFleetSentinelStatus(shouldFetchLive);

  const isFleetSentinelGuarded = Boolean(isFleetGuardedOnChain || fleetSentinelStatus?.guarded);

  // View Tab state: Inventory vs Sentinel Audit Trail vs Anamnesis Memory
  const [fleetViewTab, setFleetViewTab] = useState<"machines" | "sentinel" | "memory">("machines");
  const {
    data: fleetSentinelLogs = [],
    isLoading: isFleetLogsLoading,
    refetch: refetchFleetLogs,
  } = useFleetSentinelLogs(shouldFetchLive && fleetViewTab === "sentinel", 50);

  // Fleet Sentinel Confirmation Modal state (Dev Brief line 135)
  const [showFleetSentinelModal, setShowFleetSentinelModal] = useState(false);
  const [isEnablingFleetSentinel, setIsEnablingFleetSentinel] = useState(false);

  const isLoading = isSummaryLoading || isMachinesLoading;

  // Search & Filter state
  const [machineSearch, setMachineSearch] = useState<string>("");
  const [machineStatusFilter, setMachineStatusFilter] = useState<"all" | "active" | "frozen">(
    "all",
  );

  const filteredMachines = useMemo(() => {
    return fleetMachines.filter((m) => {
      const q = machineSearch.trim().toLowerCase();
      const matchSearch =
        !q ||
        m.machineId.toLowerCase().includes(q) ||
        m.label.toLowerCase().includes(q) ||
        m.account.toLowerCase().includes(q);
      const matchStatus =
        machineStatusFilter === "all" ||
        (machineStatusFilter === "frozen" && m.frozen) ||
        (machineStatusFilter === "active" && !m.frozen);
      return matchSearch && matchStatus;
    });
  }, [fleetMachines, machineSearch, machineStatusFilter]);

  // Fleet frozen evaluation
  const isFleetAllFrozen = useMemo(() => {
    if (fleetMachines.length === 0) return false;
    return fleetMachines.every((m) => m.frozen);
  }, [fleetMachines]);

  // Indexer lag evaluator: displays delay notice if indexing lags behind chain head
  const isIndexerDelayed = useMemo(() => {
    if (!fleetSummary?.updatedAt) return false;
    const updateAgeSec = Math.floor(
      (Date.now() - new Date(fleetSummary.updatedAt).getTime()) / 1000,
    );
    return updateAgeSec > 60;
  }, [fleetSummary?.updatedAt]);

  // Memoized KPI summary counts with support for both flat & nested backend schemas
  const totalMachinesCount = useMemo(() => {
    if (!fleetSummary) return fleetMachines.length;
    if (typeof fleetSummary.totalMachines === "object" && fleetSummary.totalMachines !== null) {
      return Number(fleetSummary.totalMachines.total) || fleetMachines.length;
    }
    if (typeof fleetSummary.totalCount === "number") {
      return fleetSummary.totalCount;
    }
    if (typeof fleetSummary.totalMachines === "number" && !isNaN(fleetSummary.totalMachines)) {
      return fleetSummary.totalMachines;
    }
    return fleetMachines.length;
  }, [fleetSummary, fleetMachines.length]);

  const activeMachinesCount = useMemo(() => {
    if (!fleetSummary) return fleetMachines.filter((m) => !m.frozen).length;
    if (typeof fleetSummary.totalMachines === "object" && fleetSummary.totalMachines !== null) {
      return Number(fleetSummary.totalMachines.active) || 0;
    }
    if (typeof fleetSummary.activeMachines === "number") {
      return fleetSummary.activeMachines;
    }
    return fleetMachines.filter((m) => !m.frozen).length;
  }, [fleetSummary, fleetMachines]);

  const frozenMachinesCount = useMemo(() => {
    if (!fleetSummary) return fleetMachines.filter((m) => m.frozen).length;
    if (typeof fleetSummary.totalMachines === "object" && fleetSummary.totalMachines !== null) {
      return Number(fleetSummary.totalMachines.frozen) || 0;
    }
    if (typeof fleetSummary.frozenMachines === "number") {
      return fleetSummary.frozenMachines;
    }
    return fleetMachines.filter((m) => m.frozen).length;
  }, [fleetSummary, fleetMachines]);

  const spentTodayRaw = useMemo(() => {
    if (!fleetSummary) return "0";
    if (fleetSummary.spentToday?.raw) return fleetSummary.spentToday.raw;
    if (fleetSummary.spentTodayUsdg) return fleetSummary.spentTodayUsdg;
    return "0";
  }, [fleetSummary]);

  const earnedTodayRaw = useMemo(() => {
    if (!fleetSummary) return "0";
    if (fleetSummary.earnedToday?.raw) return fleetSummary.earnedToday.raw;
    if (fleetSummary.earnedTodayUsdg) return fleetSummary.earnedTodayUsdg;
    return "0";
  }, [fleetSummary]);

  // Mass Kill Switch Modal State
  const [showMassModal, setShowMassModal] = useState(false);
  const [massConfirmInput, setMassConfirmInput] = useState("");
  const [isMassTransacting, setIsMassTransacting] = useState(false);
  useScrollLock(showMassModal);

  // Per-machine Freeze loading state
  const [freezingMachineId, setFreezingMachineId] = useState<string | null>(null);

  // Single Machine Freeze / Unfreeze Handler
  const handleToggleFreezeMachine = async (m: FleetProMachine) => {
    if (!isConnected) {
      connectWallet();
      return;
    }
    if (!isAuthenticated && !isDemo) {
      showToast("Please Sign-In with Ethereum (SIWE) first.");
      void signInWithEthereum();
      return;
    }

    const willFreeze = !m.frozen;
    setFreezingMachineId(m.machineId);
    showToast(
      willFreeze ? `Engaging Kill Switch for ${m.label}...` : `Unfreezing machine ${m.label}...`,
    );

    try {
      // 1. If on-chain registry is available and not pure demo, attempt on-chain call
      if (registryAddress && !isDemo) {
        const functionName = willFreeze ? "freezeMachine" : "unfreezeMachine";
        const machineIdBytes32 = isHex(m.machineId)
          ? (padHex(m.machineId as Hex, { size: 32 }) as Hash)
          : (m.machineId as Hash);

        const data = encodeFunctionData({
          abi: machineRegistryAbi,
          functionName,
          args: [machineIdBytes32],
        });

        const txHash = await sendTransactionAsync({
          to: registryAddress,
          data,
        });
        showToast(
          willFreeze
            ? `Machine ${m.label} frozen on-chain!`
            : `Machine ${m.label} unfreezen on-chain!`,
        );
        await simulateDynamicFreeze(m.machineId, willFreeze, txHash);
      } else {
        // Fallback / simulation endpoint for instant local state sync
        await simulateDynamicFreeze(m.machineId, willFreeze);
        showToast(
          willFreeze
            ? `Machine ${m.label} frozen (simulation updated)!`
            : `Machine ${m.label} unfreezen (simulation updated)!`,
        );
      }

      await Promise.all([refetchMachines(), refetchSummary()]);
    } catch (err) {
      // Even if chain call is rejected or in local node, update simulation if applicable
      try {
        await simulateDynamicFreeze(m.machineId, willFreeze);
        await Promise.all([refetchMachines(), refetchSummary()]);
        showToast(
          willFreeze
            ? `Machine frozen (simulated state updated).`
            : `Machine unfreezen (simulated state updated).`,
        );
      } catch {
        const errRes = formatWalletError(err);
        showToast(errRes.isCancelled ? "Action cancelled." : `Error: ${errRes.message}`);
      }
    } finally {
      setFreezingMachineId(null);
    }
  };

  // Mass Fleet Freeze / Unfreeze Execution
  const handleExecuteMassAction = async () => {
    const requiredPhrase = isFleetAllFrozen ? "UNFREEZE" : "FREEZE";
    if (massConfirmInput.trim().toUpperCase() !== requiredPhrase) return;

    setIsMassTransacting(true);
    const willFreeze = !isFleetAllFrozen;

    try {
      if (registryAddress && !isDemo) {
        const functionName = willFreeze ? "freezeFleet" : "unfreezeFleet";
        const data = encodeFunctionData({
          abi: machineRegistryAbi,
          functionName,
          args: [],
        });

        await sendTransactionAsync({
          to: registryAddress,
          data,
        });
        showToast(
          willFreeze
            ? "Entire fleet frozen on-chain! Kill switch engaged."
            : "Entire fleet unfreezen on-chain! Operations restored.",
        );
      }

      // Sync simulation state for all machines
      await Promise.all(
        fleetMachines.map((m) => simulateDynamicFreeze(m.machineId, willFreeze).catch(() => null)),
      );

      setShowMassModal(false);
      setMassConfirmInput("");
      await Promise.all([refetchMachines(), refetchSummary()]);
      showToast(
        willFreeze
          ? "Fleet-wide kill switch active across all units."
          : "Fleet-wide operations resumed.",
      );
    } catch (err) {
      const errRes = formatWalletError(err);
      showToast(errRes.isCancelled ? "Action cancelled." : `Failed: ${errRes.message}`);
    } finally {
      setIsMassTransacting(false);
    }
  };

  // Fleet-wide Sentinel Autonomous Guard Toggle (Dev Brief lines 135)
  const handleToggleFleetSentinel = async () => {
    if (!isFleetSentinelGuarded) {
      setShowFleetSentinelModal(true);
      return;
    }

    // Disabling fleet guard
    try {
      if (sentinelModuleAddress && address && !isDemo) {
        showToast("Requesting wallet signature to disable Sentinel fleet guard on-chain...");
        const data = encodeFunctionData({
          abi: sentinelGuardianModuleAbi,
          functionName: "setFleetGuarded",
          args: [false],
        });
        await sendTransactionAsync({
          to: sentinelModuleAddress,
          data,
        });
      }
      await toggleFleetSentinelGuard(false);
      await Promise.all([refetchFleetSentinelStatus(), refetchFleetGuardedOnChain()]);
      showToast("Fleet-wide Sentinel autonomous protection paused.");
    } catch (err: unknown) {
      const errRes = formatWalletError(err);
      showToast(errRes.isCancelled ? "Action cancelled." : `Error: ${errRes.message}`);
    }
  };

  const handleConfirmEnableFleetSentinel = async () => {
    setIsEnablingFleetSentinel(true);
    try {
      // Step A: Set Guardian on MachineRegistry if not yet authorized
      if (!isGuardianAuthorizedOnChain && registryAddress && sentinelModuleAddress && !isDemo) {
        showToast("Setting Sentinel Guardian on MachineRegistry...");
        const guardianData = encodeFunctionData({
          abi: machineRegistryAbi,
          functionName: "setGuardian",
          args: [sentinelModuleAddress],
        });
        await sendTransactionAsync({
          to: registryAddress,
          data: guardianData,
        });
        showToast("Guardian authorized on-chain! Arming fleet guard...");
        await refetchGuardian();
      }

      // Step B: Set Fleet Guarded on SentinelGuardianModule contract
      if (sentinelModuleAddress && !isDemo) {
        showToast("Executing setFleetGuarded(true) on SentinelGuardianModule...");
        const fleetData = encodeFunctionData({
          abi: sentinelGuardianModuleAbi,
          functionName: "setFleetGuarded",
          args: [true],
        });
        await sendTransactionAsync({
          to: sentinelModuleAddress,
          data: fleetData,
        });
      }

      // Step C: Update backend fleet state
      await toggleFleetSentinelGuard(true);
      await Promise.all([
        refetchFleetSentinelStatus(),
        refetchFleetGuardedOnChain(),
        refetchGuardian(),
      ]);
      setShowFleetSentinelModal(false);
      showToast("Sentinel autonomous protection armed for all machines in fleet!");
    } catch (err: unknown) {
      const errRes = formatWalletError(err);
      showToast(
        errRes.isCancelled
          ? "Action cancelled."
          : `Failed to enable fleet guard: ${errRes.message}`,
      );
    } finally {
      setIsEnablingFleetSentinel(false);
    }
  };

  return (
    <main id="v-fleet" className="view on">
      {toastMsg && <div className="toast">{toastMsg}</div>}

      <div className="wrap page">
        {/* Header Title & Subtitle */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            flexWrap: "wrap",
            gap: "16px",
            marginBottom: "24px",
          }}
        >
          <div>
            <div
              style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "4px" }}
            >
              <span className="cap">OPERATOR MANAGEMENT · PHYSICAL AI FLEET</span>
              <span
                style={{
                  fontSize: "10px",
                  padding: "2px 8px",
                  background: "rgba(255, 90, 31, 0.12)",
                  border: "1px solid var(--hot)",
                  color: "var(--hot)",
                  fontFamily: "var(--m)",
                  letterSpacing: "0.06em",
                  fontWeight: 700,
                }}
              >
                FLEET PRO BETA
              </span>
            </div>
            <h2 style={{ margin: 0 }}>
              Fleet <span className="hot">Pro</span>
            </h2>
          </div>

          {/* Navigation Links for Authenticated Operators */}
          {isConnected && (
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <Link
                href="/fleet/settings"
                className="btn ghost"
                style={{
                  fontSize: "12px",
                  padding: "8px 14px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <span>⚙</span> Settings & Alerts
              </Link>
            </div>
          )}
        </div>

        {/* --- STATE 1: WALLET NOT CONNECTED (Clean Single Action CTA) --- */}
        {!isConnected && (
          <div
            className="card hardware-boot"
            style={{
              maxWidth: "540px",
              marginTop: "16px",
              padding: "28px",
              border: "1px solid var(--ln)",
            }}
          >
            {/* Domain Security Banner */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                marginBottom: "16px",
                padding: "8px 12px",
                background: "rgba(255, 90, 31, 0.08)",
                border: "1px solid rgba(255, 90, 31, 0.25)",
                fontSize: "11px",
                fontFamily: "var(--m)",
                color: "var(--ink)",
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
                style={{ flexShrink: 0 }}
                aria-hidden="true"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                <circle cx="12" cy="11" r="1.5" fill="var(--hot)" />
                <line x1="12" y1="12.5" x2="12" y2="15.5" strokeWidth="2" />
              </svg>
              <span>Verify the official domain before connecting a wallet.</span>
            </div>

            <div
              style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px" }}
            >
              <span className="terminal-led active" />
              <b style={{ letterSpacing: "0.04em", fontSize: "14px" }}>OPERATOR AUTHENTICATION</b>
            </div>
            <p
              style={{
                color: "var(--mut)",
                fontSize: "13px",
                lineHeight: "1.6",
                margin: "0 0 20px",
              }}
            >
              Connect your Web3 browser wallet (MetaMask, Rabby, Coinbase Wallet) to manage fleet
              keys, spend policies, and execute Talos emergency kill switches on {activeChain.name}.
            </p>
            <button
              type="button"
              className="btn hot"
              style={{ width: "100%", justifyContent: "center", padding: "12px 20px" }}
              onClick={connectWallet}
            >
              Connect Wallet
            </button>
          </div>
        )}

        {/* --- STATE 2: CONNECTED BUT PENDING SIWE AUTHENTICATION --- */}
        {isConnected && !isAuthenticated && !isDemo && (
          <div
            className="card hardware-boot"
            style={{
              maxWidth: "580px",
              marginTop: "16px",
              padding: "24px",
              borderColor: "var(--hot)",
              backgroundColor: "rgba(255, 90, 31, 0.04)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
              <span className="terminal-led warning" />
              <b style={{ color: "var(--hot)", fontSize: "14px", letterSpacing: "0.04em" }}>
                SIWE SESSION REQUIRED
              </b>
            </div>
            <p
              style={{
                color: "var(--mut)",
                fontSize: "13px",
                lineHeight: "1.5",
                margin: "0 0 16px",
              }}
            >
              Connected as{" "}
              <code style={{ color: "var(--ink)" }}>
                {address?.slice(0, 8)}…{address?.slice(-6)}
              </code>
              . Please sign an EIP-4361 authentication message to establish a cryptographic operator
              session. Private keys never leave your wallet.
            </p>
            {authError && (
              <div
                style={{
                  color: "#ff6b6b",
                  fontSize: "12px",
                  marginBottom: "14px",
                  padding: "8px 12px",
                  background: "rgba(255, 107, 107, 0.1)",
                  border: "1px solid rgba(255, 107, 107, 0.3)",
                }}
              >
                {authError}
              </div>
            )}
            <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn hot"
                disabled={isAuthenticating}
                onClick={() => void signInWithEthereum()}
              >
                {isAuthenticating ? "Requesting Signature..." : "Sign-In with Ethereum"}
              </button>
              <button type="button" className="btn ghost" onClick={disconnectWallet}>
                Disconnect
              </button>
            </div>
          </div>
        )}

        {/* --- STATE 3: AUTHENTICATED OPERATOR WORKSTATION --- */}
        {isConnected && (isAuthenticated || isDemo) && (
          <div id="fl" style={{ marginTop: "8px" }}>
            {/* Operator Terminal Status Strip */}
            <div className="terminal-status-strip hardware-boot stagger-1">
              <div className="terminal-status-left">
                <span className={`terminal-led ${isFleetAllFrozen ? "danger" : "active"}`} />
                <span style={{ color: "var(--ink)", fontWeight: 700 }}>
                  {activeChain.name.toUpperCase()}
                </span>
                <span className="terminal-divider">/</span>
                <span
                  style={{ color: isFleetAllFrozen ? "#ff4d4f" : "var(--hot)", fontWeight: 700 }}
                >
                  {isFleetAllFrozen ? "TALOS KILL SWITCH ENGAGED" : "ARMED OPERATOR SESSION"}
                </span>
                <span className="terminal-divider">/</span>
                <span
                  style={{
                    color: isFleetSentinelGuarded ? "#22c55e" : "var(--mut)",
                    fontWeight: 700,
                  }}
                >
                  SENTINEL: {isFleetSentinelGuarded ? "ARMED (FLEET)" : "OPT-IN READY"}
                </span>
                <span className="terminal-divider">/</span>
                <span
                  style={{
                    color: isIndexerDelayed ? "#ff9800" : "var(--mut)",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                  }}
                >
                  {isIndexerDelayed ? (
                    <>
                      <span style={{ fontSize: "10px", color: "#ff9800" }}>▲</span>
                      <span>
                        Data may be delayed · last updated{" "}
                        {fleetSummary?.updatedAt
                          ? formatRelativeTime(fleetSummary.updatedAt)
                          : "recently"}
                      </span>
                    </>
                  ) : (
                    <>
                      UPDATED:{" "}
                      {fleetSummary?.updatedAt
                        ? formatRelativeTime(fleetSummary.updatedAt)
                        : "LIVE"}
                    </>
                  )}
                </span>
              </div>
              <div className="terminal-status-right">
                <span style={{ color: "var(--mut)", fontSize: "11px" }}>
                  OPERATOR:{" "}
                  <span style={{ color: "var(--ink)", fontFamily: "var(--m)" }}>
                    {address?.slice(0, 6)}…{address?.slice(-4)}
                  </span>
                </span>
                <button
                  type="button"
                  className="pill"
                  style={{ fontSize: "10px", padding: "2px 8px" }}
                  onClick={disconnectWallet}
                >
                  Disconnect
                </button>
              </div>
            </div>

            {/* Mass Emergency Kill Switch Action Strip */}
            {fleetMachines.length > 0 && (
              <div
                className={`estop-panel hardware-boot stagger-2 ${isFleetAllFrozen ? "is-frozen" : ""}`}
                style={{ marginTop: "16px" }}
              >
                <div className="estop-hazard-stripe" />
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "16px",
                    flex: 1,
                    minWidth: "260px",
                  }}
                >
                  <button
                    type="button"
                    className={`estop-btn-bezel ${isFleetAllFrozen ? "is-frozen" : ""}`}
                    disabled={isMassTransacting}
                    onClick={() => {
                      setMassConfirmInput("");
                      setShowMassModal(true);
                    }}
                    title={
                      isFleetAllFrozen
                        ? "Click to open Disarm / Unfreeze confirmation"
                        : "Click to open Emergency Stop confirmation"
                    }
                  >
                    <div className="estop-btn-core">{isFleetAllFrozen ? "DISARM" : "E-STOP"}</div>
                  </button>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <span className={`terminal-led ${isFleetAllFrozen ? "danger" : "active"}`} />
                      <span
                        className="cap"
                        style={{
                          color: isFleetAllFrozen ? "#ff3b30" : "var(--ink)",
                          fontWeight: 700,
                          letterSpacing: "0.06em",
                        }}
                      >
                        {isFleetAllFrozen
                          ? "FLEET FROZEN · ALL SWAPS HALTED ON-CHAIN"
                          : "TALOS ACTIVE GUARD · ALL UNITS OPERATIONAL"}
                      </span>
                    </div>
                    <p
                      style={{
                        margin: "4px 0 0",
                        color: "var(--mut)",
                        fontSize: "12px",
                        lineHeight: "1.4",
                      }}
                    >
                      {isFleetAllFrozen
                        ? "Every machine in this fleet is frozen. Click button to begin unfreeze protocol."
                        : `Emergency kill switch covers all ${fleetMachines.length} units. Press button to freeze entire fleet.`}
                    </p>
                  </div>
                </div>
                <div
                  style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}
                >
                  <button
                    type="button"
                    className="btn"
                    style={{
                      background: isFleetSentinelGuarded
                        ? "rgba(34, 197, 94, 0.15)"
                        : "rgba(255, 90, 31, 0.12)",
                      color: isFleetSentinelGuarded ? "#22c55e" : "var(--hot)",
                      border: `1px solid ${isFleetSentinelGuarded ? "#22c55e" : "var(--hot)"}`,
                      fontSize: "12px",
                      fontWeight: 800,
                      letterSpacing: "0.06em",
                      fontFamily: "var(--m)",
                      padding: "10px 18px",
                      boxShadow: isFleetSentinelGuarded
                        ? "0 0 16px rgba(34, 197, 94, 0.25)"
                        : "none",
                    }}
                    onClick={handleToggleFleetSentinel}
                  >
                    {isFleetSentinelGuarded
                      ? "SENTINEL: ARMED (ALL)"
                      : "ENABLE SENTINEL FOR ALL MACHINES"}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{
                      background: isFleetAllFrozen ? "#eab308" : "#d9381e",
                      color: isFleetAllFrozen ? "#050505" : "#EDE8DF",
                      border: `1px solid ${isFleetAllFrozen ? "#ca8a04" : "#b02a14"}`,
                      fontSize: "12px",
                      fontWeight: 800,
                      letterSpacing: "0.06em",
                      fontFamily: "var(--m)",
                      padding: "10px 18px",
                      boxShadow: isFleetAllFrozen
                        ? "0 0 16px rgba(234, 179, 8, 0.3)"
                        : "0 0 16px rgba(217, 56, 30, 0.4)",
                    }}
                    disabled={isMassTransacting}
                    onClick={() => {
                      setMassConfirmInput("");
                      setShowMassModal(true);
                    }}
                  >
                    {isFleetAllFrozen ? "UNFREEZE FLEET" : "FREEZE ENTIRE FLEET"}
                  </button>
                </div>
              </div>
            )}

            {/* --- 4 KPI SUMMARY CARDS --- */}
            <div className="stats hardware-boot stagger-3" style={{ marginTop: "16px" }}>
              {/* 1. Total Machines */}
              <div className="card" style={{ padding: "16px 20px" }}>
                <span className="cap">TOTAL MACHINES</span>
                <b style={{ fontSize: "28px", display: "block", marginTop: "4px" }}>
                  <AnimatedNumber value={totalMachinesCount} />
                </b>
                <span
                  style={{
                    fontSize: "11px",
                    fontFamily: "var(--m)",
                    color: "var(--mut)",
                    marginTop: "4px",
                    display: "block",
                  }}
                >
                  <span style={{ color: "#22c55e", fontWeight: 700 }}>
                    {activeMachinesCount} active
                  </span>{" "}
                  ·{" "}
                  <span
                    style={{
                      color: frozenMachinesCount > 0 ? "#ef4444" : "var(--dim)",
                      fontWeight: 700,
                    }}
                  >
                    {frozenMachinesCount} frozen
                  </span>
                </span>
              </div>

              {/* 2. Spent Today */}
              <div className="card" style={{ padding: "16px 20px" }}>
                <span className="cap">SPENT TODAY</span>
                <b style={{ fontSize: "28px", display: "block", marginTop: "4px" }}>
                  ${formatUsdg(spentTodayRaw)}
                </b>
                <span
                  style={{
                    fontSize: "11px",
                    fontFamily: "var(--m)",
                    color: "var(--dim)",
                    marginTop: "4px",
                    display: "block",
                  }}
                >
                  USDG across all machines
                </span>
              </div>

              {/* 3. Earned Today */}
              <div className="card" style={{ padding: "16px 20px" }}>
                <span className="cap">EARNED TODAY</span>
                <b style={{ fontSize: "28px", display: "block", marginTop: "4px" }}>
                  ${formatUsdg(earnedTodayRaw)}
                </b>
                <span
                  style={{
                    fontSize: "11px",
                    fontFamily: "var(--m)",
                    color: "var(--dim)",
                    marginTop: "4px",
                    display: "block",
                  }}
                >
                  USDG settled into accounts
                </span>
              </div>

              {/* 4. Blocked Payments Today */}
              <div className="card" style={{ padding: "16px 20px" }}>
                <span className="cap">BLOCKED TODAY</span>
                <b
                  style={{
                    fontSize: "28px",
                    display: "block",
                    marginTop: "4px",
                    color:
                      (fleetSummary?.blockedPaymentsToday ?? 0) > 0 ? "var(--bad)" : "var(--ink)",
                  }}
                >
                  <AnimatedNumber value={fleetSummary?.blockedPaymentsToday ?? 0} />
                </b>
                <span
                  style={{
                    fontSize: "11px",
                    fontFamily: "var(--m)",
                    color:
                      (fleetSummary?.blockedPaymentsToday ?? 0) > 0 ? "var(--bad)" : "var(--dim)",
                    marginTop: "4px",
                    display: "block",
                  }}
                >
                  {(fleetSummary?.blockedPaymentsToday ?? 0) > 0
                    ? "Violations prevented by hook"
                    : "0 cap violations detected"}
                </span>
              </div>
            </div>

            {/* --- FLEET MACHINES TABLE SECTION --- */}
            {isLoading ? (
              <div
                className="card"
                style={{
                  marginTop: "20px",
                  textAlign: "center",
                  padding: "48px 16px",
                  border: "1px dashed var(--ln)",
                }}
              >
                <span className="cap">LOADING FLEET TELEMETRY FROM INDEXER & RPC…</span>
              </div>
            ) : fleetMachines.length === 0 ? (
              /* --- EMPTY STATE: "No machines found for this wallet" --- */
              <div
                className="card hardware-boot stagger-3"
                style={{
                  marginTop: "20px",
                  textAlign: "center",
                  padding: "54px 24px",
                  border: "1px dashed var(--ln-strong)",
                }}
              >
                <div style={{ fontSize: "36px", marginBottom: "14px" }}>⚙</div>
                <h3
                  style={{
                    margin: "0 0 10px",
                    fontFamily: "var(--d)",
                    fontSize: "24px",
                    letterSpacing: "0.04em",
                  }}
                >
                  No machines found for this wallet
                </h3>
                <p
                  style={{
                    color: "var(--mut)",
                    fontSize: "13px",
                    maxWidth: "520px",
                    margin: "0 auto 24px",
                    lineHeight: "1.6",
                  }}
                >
                  Wallet{" "}
                  <span style={{ fontFamily: "var(--m)", color: "var(--ink)" }}>{address}</span> is
                  not recognized as the registered operator for any Machine Account on{" "}
                  {activeChain.name}. Register your device through the SDK or apply for the launch
                  campaign.
                </p>
                <div
                  style={{
                    display: "flex",
                    gap: "12px",
                    justifyContent: "center",
                    flexWrap: "wrap",
                  }}
                >
                  <Link href="/docs/quickstart" className="btn hot">
                    Read Quickstart Guide &rarr;
                  </Link>
                  <Link href="/campaign" className="btn ghost">
                    Join Mainnet Campaign &rarr;
                  </Link>
                </div>
              </div>
            ) : (
              <>
                {/* View Mode Tabs: Fleet Inventory vs Sentinel Audit Trail (Dev Brief line 145) */}
                <div
                  style={{
                    display: "flex",
                    gap: "8px",
                    marginTop: "24px",
                    borderBottom: "1px solid var(--ln)",
                    paddingBottom: "12px",
                  }}
                >
                  <button
                    type="button"
                    className="pill"
                    style={{
                      fontSize: "12px",
                      padding: "6px 14px",
                      fontWeight: 700,
                      backgroundColor: fleetViewTab === "machines" ? "var(--hot)" : "transparent",
                      color: fleetViewTab === "machines" ? "#050505" : "var(--ink)",
                      border: `1px solid ${fleetViewTab === "machines" ? "var(--hot)" : "var(--ln)"}`,
                    }}
                    onClick={() => setFleetViewTab("machines")}
                  >
                    FLEET INVENTORY ({fleetMachines.length})
                  </button>
                  <button
                    type="button"
                    className="pill"
                    style={{
                      fontSize: "12px",
                      padding: "6px 14px",
                      fontWeight: 700,
                      backgroundColor: fleetViewTab === "sentinel" ? "var(--hot)" : "transparent",
                      color: fleetViewTab === "sentinel" ? "#050505" : "var(--ink)",
                      border: `1px solid ${fleetViewTab === "sentinel" ? "var(--hot)" : "var(--ln)"}`,
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                    }}
                    onClick={() => setFleetViewTab("sentinel")}
                  >
                    <span
                      style={{
                        display: "inline-block",
                        width: "6px",
                        height: "6px",
                        borderRadius: "50%",
                        backgroundColor: isFleetSentinelGuarded ? "#22c55e" : "var(--dim)",
                      }}
                    />
                    SENTINEL AUDIT TRAIL (ALL MACHINES)
                    {fleetSentinelLogs.length > 0 && (
                      <span
                        style={{
                          background: "#ff4d4f",
                          color: "#fff",
                          fontSize: "10px",
                          padding: "1px 5px",
                          borderRadius: "10px",
                        }}
                      >
                        {fleetSentinelLogs.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="pill"
                    style={{
                      fontSize: "12px",
                      padding: "6px 14px",
                      fontWeight: 700,
                      backgroundColor: fleetViewTab === "memory" ? "var(--hot)" : "transparent",
                      color: fleetViewTab === "memory" ? "#050505" : "var(--ink)",
                      border: `1px solid ${fleetViewTab === "memory" ? "var(--hot)" : "var(--ln)"}`,
                    }}
                    onClick={() => setFleetViewTab("memory")}
                  >
                    ANAMNESIS MEMORY
                  </button>
                </div>

                {fleetViewTab === "machines" ? (
                  <>
                    {/* Search & Filter Toolbar */}
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "12px",
                        marginTop: "16px",
                        marginBottom: "12px",
                      }}
                    >
                      <div style={{ flex: 1, minWidth: "220px", maxWidth: "360px" }}>
                        <input
                          type="text"
                          placeholder="Search machine ID, label, account..."
                          value={machineSearch}
                          onChange={(e) => setMachineSearch(e.target.value)}
                          style={{
                            background: "var(--bg-card)",
                            border: "1px solid var(--ln)",
                            color: "var(--ink)",
                            padding: "8px 12px",
                            fontSize: "12px",
                            fontFamily: "var(--m)",
                            width: "100%",
                            outline: "none",
                          }}
                        />
                      </div>

                      <div className="pills" role="tablist">
                        <button
                          type="button"
                          className="pill"
                          style={{ fontSize: "11px", padding: "4px 10px" }}
                          aria-pressed={machineStatusFilter === "all"}
                          onClick={() => setMachineStatusFilter("all")}
                        >
                          All ({fleetMachines.length})
                        </button>
                        <button
                          type="button"
                          className="pill"
                          style={{ fontSize: "11px", padding: "4px 10px" }}
                          aria-pressed={machineStatusFilter === "active"}
                          onClick={() => setMachineStatusFilter("active")}
                        >
                          Active ({fleetMachines.filter((m) => !m.frozen).length})
                        </button>
                        <button
                          type="button"
                          className="pill"
                          style={{ fontSize: "11px", padding: "4px 10px" }}
                          aria-pressed={machineStatusFilter === "frozen"}
                          onClick={() => setMachineStatusFilter("frozen")}
                        >
                          Frozen ({fleetMachines.filter((m) => m.frozen).length})
                        </button>
                      </div>
                    </div>

                    {/* Machines Table Card */}
                    <div
                      className="card hardware-boot stagger-4"
                      style={{
                        padding: 0,
                        overflow: "hidden",
                        display: "flex",
                        flexDirection: "column",
                      }}
                    >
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
                            minWidth: "780px",
                            borderCollapse: "separate",
                            borderSpacing: 0,
                          }}
                        >
                          <thead>
                            <tr>
                              <th
                                style={{
                                  position: "sticky",
                                  top: 0,
                                  background: "var(--bg-card)",
                                  zIndex: 10,
                                  padding: "14px 16px",
                                  borderBottom: "1px solid var(--ln)",
                                  fontFamily: "var(--m)",
                                  fontSize: "11px",
                                  letterSpacing: "0.06em",
                                  textTransform: "uppercase",
                                  color: "var(--dim)",
                                }}
                              >
                                Machine ID
                              </th>
                              <th
                                style={{
                                  position: "sticky",
                                  top: 0,
                                  background: "var(--bg-card)",
                                  zIndex: 10,
                                  padding: "14px 16px",
                                  borderBottom: "1px solid var(--ln)",
                                  fontFamily: "var(--m)",
                                  fontSize: "11px",
                                  letterSpacing: "0.06em",
                                  textTransform: "uppercase",
                                  color: "var(--dim)",
                                }}
                              >
                                Label
                              </th>
                              <th
                                style={{
                                  position: "sticky",
                                  top: 0,
                                  background: "var(--bg-card)",
                                  zIndex: 10,
                                  padding: "14px 16px",
                                  borderBottom: "1px solid var(--ln)",
                                  fontFamily: "var(--m)",
                                  fontSize: "11px",
                                  letterSpacing: "0.06em",
                                  textTransform: "uppercase",
                                  color: "var(--dim)",
                                }}
                              >
                                Status
                              </th>
                              <th
                                style={{
                                  position: "sticky",
                                  top: 0,
                                  background: "var(--bg-card)",
                                  zIndex: 10,
                                  padding: "14px 16px",
                                  borderBottom: "1px solid var(--ln)",
                                  fontFamily: "var(--m)",
                                  fontSize: "11px",
                                  letterSpacing: "0.06em",
                                  textTransform: "uppercase",
                                  color: "var(--dim)",
                                }}
                              >
                                Balance
                              </th>
                              <th
                                style={{
                                  position: "sticky",
                                  top: 0,
                                  background: "var(--bg-card)",
                                  zIndex: 10,
                                  padding: "14px 16px",
                                  borderBottom: "1px solid var(--ln)",
                                  fontFamily: "var(--m)",
                                  fontSize: "11px",
                                  letterSpacing: "0.06em",
                                  textTransform: "uppercase",
                                  color: "var(--dim)",
                                }}
                              >
                                Today
                              </th>
                              <th
                                style={{
                                  position: "sticky",
                                  top: 0,
                                  background: "var(--bg-card)",
                                  zIndex: 10,
                                  padding: "14px 16px",
                                  borderBottom: "1px solid var(--ln)",
                                  fontFamily: "var(--m)",
                                  fontSize: "11px",
                                  letterSpacing: "0.06em",
                                  textTransform: "uppercase",
                                  color: "var(--dim)",
                                }}
                              >
                                Last Activity
                              </th>
                              <th
                                style={{
                                  position: "sticky",
                                  top: 0,
                                  background: "var(--bg-card)",
                                  zIndex: 10,
                                  padding: "14px 16px",
                                  borderBottom: "1px solid var(--ln)",
                                  textAlign: "right",
                                  fontFamily: "var(--m)",
                                  fontSize: "11px",
                                  letterSpacing: "0.06em",
                                  textTransform: "uppercase",
                                  color: "var(--dim)",
                                }}
                              >
                                Actions
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredMachines.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={7}
                                  style={{
                                    textAlign: "center",
                                    padding: "48px 16px",
                                    color: "var(--mut)",
                                  }}
                                >
                                  No machines match the active search or filter.
                                </td>
                              </tr>
                            ) : (
                              filteredMachines.map((m) => {
                                const spendPct = m.percentUsed;
                                const isBusy = freezingMachineId === m.machineId;

                                return (
                                  <tr
                                    key={m.machineId}
                                    style={{
                                      borderBottom: "1px solid var(--ln)",
                                      background: m.frozen
                                        ? "rgba(255, 77, 79, 0.03)"
                                        : "transparent",
                                    }}
                                  >
                                    {/* 1. Machine ID */}
                                    <td style={{ padding: "14px 16px" }}>
                                      <Link
                                        href={`/fleet/${encodeURIComponent(m.machineId)}`}
                                        style={{
                                          fontWeight: 700,
                                          color: "var(--ink)",
                                          textDecoration: "none",
                                          display: "inline-flex",
                                          alignItems: "center",
                                          gap: "4px",
                                          fontSize: "13px",
                                          fontFamily: "var(--m)",
                                        }}
                                      >
                                        <span>
                                          {m.machineId.startsWith("0x") && m.machineId.length > 18
                                            ? `${m.machineId.slice(0, 8)}…${m.machineId.slice(-6)}`
                                            : m.machineId}
                                        </span>
                                        <span style={{ color: "var(--hot)", fontSize: "11px" }}>
                                          ↗
                                        </span>
                                      </Link>
                                    </td>

                                    {/* 2. Label + Badges */}
                                    <td style={{ padding: "14px 16px" }}>
                                      <div
                                        style={{
                                          display: "flex",
                                          alignItems: "center",
                                          gap: "6px",
                                        }}
                                      >
                                        <span style={{ fontWeight: 600, fontSize: "13px" }}>
                                          {m.label}
                                        </span>
                                        <span
                                          style={{
                                            fontSize: "9px",
                                            fontWeight: 800,
                                            padding: "2px 6px",
                                            letterSpacing: "0.04em",
                                            textTransform: "uppercase",
                                            border:
                                              m.badge === "Reference"
                                                ? "1px solid var(--hot)"
                                                : "1px solid var(--ln)",
                                            color:
                                              m.badge === "Reference" ? "var(--hot)" : "var(--dim)",
                                            background:
                                              m.badge === "Reference"
                                                ? "rgba(255, 90, 31, 0.08)"
                                                : "transparent",
                                          }}
                                        >
                                          {m.badge}
                                        </span>
                                      </div>
                                      <div
                                        style={{
                                          fontSize: "11px",
                                          fontFamily: "var(--m)",
                                          color: "var(--mut)",
                                          marginTop: "2px",
                                        }}
                                      >
                                        {m.account.slice(0, 6)}…{m.account.slice(-4)} · {m.tier}
                                      </div>
                                    </td>

                                    {/* 3. Status */}
                                    <td style={{ padding: "14px 16px" }}>
                                      {m.sentinelHeld || m.status === "SENTINEL_HOLD" ? (
                                        <span
                                          className="badge warn"
                                          style={{
                                            background: "rgba(255, 77, 79, 0.15)",
                                            color: "#ff4d4f",
                                            borderColor: "#ff4d4f",
                                            fontWeight: 800,
                                            letterSpacing: "0.04em",
                                          }}
                                          title={`Frozen by Sentinel: ${m.sentinelReason || "Anomaly detected"}`}
                                        >
                                          SENTINEL HOLD
                                        </span>
                                      ) : m.frozen ? (
                                        <span
                                          className="badge warn"
                                          style={{
                                            background: "rgba(255, 77, 79, 0.15)",
                                            color: "#ff4d4f",
                                            borderColor: "#ff4d4f",
                                            fontWeight: 800,
                                          }}
                                        >
                                          FROZEN
                                        </span>
                                      ) : (
                                        <span className="badge ok" style={{ fontWeight: 800 }}>
                                          ACTIVE
                                        </span>
                                      )}
                                    </td>

                                    {/* 4. Balance */}
                                    <td
                                      style={{
                                        padding: "14px 16px",
                                        fontVariantNumeric: "tabular-nums",
                                      }}
                                    >
                                      <span
                                        style={{
                                          fontWeight: 700,
                                          color: "var(--ink)",
                                          fontSize: "13px",
                                          fontFamily: "var(--m)",
                                        }}
                                      >
                                        ${formatUsdg(m.balanceUsdg)}
                                      </span>{" "}
                                      <span style={{ fontSize: "11px", color: "var(--dim)" }}>
                                        USDG
                                      </span>
                                    </td>

                                    {/* 5. Today (Daily Cap Usage Bar) */}
                                    <td style={{ padding: "14px 16px" }}>
                                      <div style={{ minWidth: "120px", maxWidth: "160px" }}>
                                        <div
                                          style={{
                                            display: "flex",
                                            justifyContent: "space-between",
                                            fontSize: "11px",
                                            fontVariantNumeric: "tabular-nums",
                                            marginBottom: "4px",
                                            fontFamily: "var(--m)",
                                          }}
                                        >
                                          <span style={{ fontWeight: 700, color: "var(--ink)" }}>
                                            ${formatUsdg(m.spentTodayUsdg)}
                                          </span>
                                          <span style={{ color: "var(--dim)" }}>
                                            / ${formatUsdg(m.dailyCapUsdg)}
                                          </span>
                                        </div>
                                        <div
                                          style={{
                                            height: "4px",
                                            width: "100%",
                                            background: "var(--ln-strong)",
                                            borderRadius: "2px",
                                            overflow: "hidden",
                                          }}
                                        >
                                          <div
                                            style={{
                                              height: "100%",
                                              width: `${spendPct}%`,
                                              background:
                                                spendPct >= 90
                                                  ? "#ff4d4f"
                                                  : spendPct >= 75
                                                    ? "#eab308"
                                                    : "var(--hot)",
                                              borderRadius: "2px",
                                              transition: "width 0.3s ease",
                                            }}
                                          />
                                        </div>
                                      </div>
                                    </td>

                                    {/* 6. Last Activity */}
                                    <td style={{ padding: "14px 16px" }}>
                                      <div style={{ fontSize: "12px", fontFamily: "var(--m)" }}>
                                        <span style={{ color: "var(--ink)" }}>
                                          {formatRelativeTime(m.lastActivity.time)}
                                        </span>
                                      </div>
                                      <div
                                        style={{
                                          fontSize: "10px",
                                          color: "var(--mut)",
                                          letterSpacing: "0.04em",
                                          textTransform: "uppercase",
                                          marginTop: "2px",
                                        }}
                                      >
                                        {m.lastActivity.type}
                                      </div>
                                    </td>

                                    {/* 7. Actions */}
                                    <td
                                      style={{
                                        padding: "14px 16px",
                                        textAlign: "right",
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => handleToggleFreezeMachine(m)}
                                        style={{
                                          border: m.frozen
                                            ? "1px solid var(--hot)"
                                            : "1px solid rgba(255, 77, 79, 0.4)",
                                          background: m.frozen
                                            ? "var(--hot)"
                                            : "rgba(255, 77, 79, 0.06)",
                                          color: m.frozen ? "#050505" : "#ff6b6b",
                                          fontWeight: 700,
                                          fontSize: "11px",
                                          height: "28px",
                                          padding: "0 12px",
                                          cursor: isBusy ? "not-allowed" : "pointer",
                                          borderRadius: "2px",
                                          textTransform: "uppercase",
                                          letterSpacing: "0.04em",
                                          fontFamily: "var(--m)",
                                          transition: "all 0.15s ease",
                                        }}
                                      >
                                        {isBusy ? "SYNCING..." : m.frozen ? "UNFREEZE" : "FREEZE"}
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                ) : fleetViewTab === "sentinel" ? (
                  /* --- FLEET-WIDE SENTINEL AUDIT TRAIL TAB (Dev Brief line 145) --- */
                  <div
                    className="card hardware-boot stagger-4"
                    style={{
                      marginTop: "16px",
                      padding: "20px",
                      display: "flex",
                      flexDirection: "column",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "10px",
                        marginBottom: "16px",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <span
                          style={{
                            display: "inline-block",
                            width: "8px",
                            height: "8px",
                            borderRadius: "50%",
                            backgroundColor: isFleetSentinelGuarded ? "#22c55e" : "var(--mut)",
                          }}
                        />
                        <span
                          style={{
                            fontSize: "12px",
                            fontWeight: 700,
                            letterSpacing: "0.05em",
                            color: "var(--ink)",
                            fontFamily: "var(--m)",
                          }}
                        >
                          FLEET-WIDE SENTINEL AUDIT LOGS
                        </span>
                        <span
                          style={{
                            fontSize: "11px",
                            fontFamily: "var(--m)",
                            color: "var(--mut)",
                          }}
                        >
                          ({fleetSentinelLogs.length} events recorded)
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn ghost"
                        style={{ fontSize: "11px", padding: "4px 10px" }}
                        onClick={() => refetchFleetLogs()}
                      >
                        REFETCH AUDIT TRAIL ↻
                      </button>
                    </div>

                    {isFleetLogsLoading ? (
                      <div style={{ textAlign: "center", padding: "32px", color: "var(--mut)" }}>
                        Loading fleet incident logs from Sentinel node…
                      </div>
                    ) : fleetSentinelLogs.length === 0 ? (
                      <div
                        style={{
                          textAlign: "center",
                          padding: "36px 16px",
                          color: "var(--mut)",
                          fontFamily: "var(--m)",
                          fontSize: "12px",
                          border: "1px dashed var(--ln)",
                          borderRadius: "2px",
                        }}
                      >
                        <div style={{ color: "#22c55e", fontSize: "18px", marginBottom: "6px" }}>
                          ✓
                        </div>
                        No security incidents logged across your fleet machines. Sentinel watchdog
                        is clean and running.
                      </div>
                    ) : (
                      <div style={{ overflowX: "auto" }}>
                        <table
                          style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}
                        >
                          <thead>
                            <tr
                              style={{
                                borderBottom: "1px solid var(--ln)",
                                textAlign: "left",
                                color: "var(--mut)",
                                fontFamily: "var(--m)",
                                fontSize: "11px",
                              }}
                            >
                              <th style={{ padding: "8px 12px" }}>TIME (UTC)</th>
                              <th style={{ padding: "8px 12px" }}>MACHINE ID</th>
                              <th style={{ padding: "8px 12px" }}>RULE CODE</th>
                              <th style={{ padding: "8px 12px" }}>ACTION</th>
                              <th style={{ padding: "8px 12px" }}>DETAILS</th>
                              <th style={{ padding: "8px 12px", textAlign: "right" }}>TX HASH</th>
                            </tr>
                          </thead>
                          <tbody>
                            {fleetSentinelLogs.map((log) => {
                              const actionColor =
                                log.actionTaken === "freeze"
                                  ? "#ff4d4f"
                                  : log.actionTaken === "hold"
                                    ? "#eab308"
                                    : log.actionTaken === "unfreeze"
                                      ? "#22c55e"
                                      : "var(--hot)";

                              return (
                                <tr
                                  key={log.id}
                                  style={{
                                    borderBottom: "1px solid rgba(255, 255, 255, 0.04)",
                                    fontFamily: "var(--m)",
                                  }}
                                >
                                  <td
                                    style={{
                                      padding: "10px 12px",
                                      whiteSpace: "nowrap",
                                      color: "var(--mut)",
                                      fontSize: "11px",
                                    }}
                                  >
                                    {new Date(log.createdAt)
                                      .toISOString()
                                      .replace("T", " ")
                                      .slice(0, 19)}
                                  </td>
                                  <td style={{ padding: "10px 12px" }}>
                                    {log.machineId ? (
                                      <Link
                                        href={`/passport/${log.machineId}`}
                                        style={{
                                          color: "var(--hot)",
                                          textDecoration: "none",
                                          fontSize: "11px",
                                        }}
                                        title={log.machineId}
                                      >
                                        {log.machineId.slice(0, 10)}…{log.machineId.slice(-6)}
                                      </Link>
                                    ) : (
                                      <span style={{ color: "var(--mut)", fontSize: "11px" }}>
                                        Fleet-wide
                                      </span>
                                    )}
                                  </td>
                                  <td
                                    style={{
                                      padding: "10px 12px",
                                      fontWeight: 700,
                                      color: "var(--ink)",
                                    }}
                                  >
                                    {log.ruleCode}
                                  </td>
                                  <td style={{ padding: "10px 12px" }}>
                                    <span
                                      style={{
                                        display: "inline-block",
                                        padding: "2px 6px",
                                        fontSize: "10px",
                                        fontWeight: 700,
                                        borderRadius: "2px",
                                        textTransform: "uppercase",
                                        backgroundColor: `${actionColor}20`,
                                        color: actionColor,
                                        border: `1px solid ${actionColor}40`,
                                      }}
                                    >
                                      {log.actionTaken}
                                    </span>
                                  </td>
                                  <td
                                    style={{
                                      padding: "10px 12px",
                                      color: "var(--dim)",
                                      maxWidth: "340px",
                                      fontSize: "11px",
                                    }}
                                  >
                                    {log.details}
                                  </td>
                                  <td
                                    style={{
                                      padding: "10px 12px",
                                      textAlign: "right",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    {log.txHash ? (
                                      <a
                                        href={`${explorerUrl}/tx/${log.txHash}`}
                                        target="_blank"
                                        rel="noreferrer"
                                        style={{
                                          color: "var(--hot)",
                                          textDecoration: "none",
                                          fontSize: "11px",
                                        }}
                                      >
                                        {log.txHash.slice(0, 6)}…{log.txHash.slice(-4)} ↗
                                      </a>
                                    ) : (
                                      <span style={{ color: "var(--mut)", fontSize: "11px" }}>
                                        -
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{ marginTop: "16px" }}>
                    <FleetMemoryTab />
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* --- MASS KILL SWITCH CONFIRMATION MODAL (PORTAL) --- */}
      {showMassModal &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="estop-modal-backdrop"
            onClick={() => {
              if (!isMassTransacting) {
                setShowMassModal(false);
                setMassConfirmInput("");
              }
            }}
          >
            <div
              className={`estop-modal ${isFleetAllFrozen ? "is-frozen" : ""}`}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
            >
              <div className="estop-modal-head">
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span className={`terminal-led ${isFleetAllFrozen ? "warning" : "danger"}`} />
                  <span className="cap">
                    {isFleetAllFrozen
                      ? "TALOS FLEET RESUMPTION PROTOCOL"
                      : "TALOS EMERGENCY MASS KILL SWITCH"}
                  </span>
                </div>
                <button
                  type="button"
                  className="estop-modal-close"
                  disabled={isMassTransacting}
                  onClick={() => {
                    setShowMassModal(false);
                    setMassConfirmInput("");
                  }}
                  aria-label="Close dialog"
                >
                  ✕
                </button>
              </div>

              <h2
                style={{
                  margin: "0 0 12px",
                  fontSize: "24px",
                  fontFamily: "var(--d)",
                  letterSpacing: "0.03em",
                  color: isFleetAllFrozen ? "#eab308" : "var(--hot)",
                }}
              >
                {isFleetAllFrozen
                  ? "RESTORE SWAPS ACROSS FLEET?"
                  : "FREEZE ENTIRE FLEET IMMEDIATELY?"}
              </h2>

              <p
                style={{
                  color: "var(--mut)",
                  fontSize: "13px",
                  lineHeight: "1.6",
                  margin: "0 0 16px",
                }}
              >
                {isFleetAllFrozen
                  ? "This transaction calls unfreezeFleet() on MachineRegistry. Once mined, all machines in your fleet will regain capability to swap revenue and execute automated settlements."
                  : `This critical security action executes freezeFleet() on MachineRegistry. All ${fleetMachines.length} machines will be halted immediately. The Uniswap v4 Hook will reject any incoming swap or payment intents.`}
              </p>

              <div
                style={{
                  background: "var(--bg-card)",
                  border: "1px solid var(--ln)",
                  padding: "14px",
                  marginBottom: "16px",
                }}
              >
                <label
                  style={{
                    display: "block",
                    fontSize: "12px",
                    fontWeight: 700,
                    marginBottom: "8px",
                    color: "var(--ink)",
                  }}
                >
                  Type{" "}
                  <code style={{ color: isFleetAllFrozen ? "#eab308" : "var(--hot)" }}>
                    {isFleetAllFrozen ? "UNFREEZE" : "FREEZE"}
                  </code>{" "}
                  to confirm:
                </label>
                <input
                  type="text"
                  value={massConfirmInput}
                  disabled={isMassTransacting}
                  onChange={(e) => setMassConfirmInput(e.target.value)}
                  placeholder={isFleetAllFrozen ? "UNFREEZE" : "FREEZE"}
                  style={{
                    width: "100%",
                    padding: "8px 12px",
                    background: "var(--bg-panel)",
                    border: "1px solid var(--ln-strong)",
                    color: "var(--ink)",
                    fontFamily: "var(--m)",
                    fontSize: "13px",
                    outline: "none",
                  }}
                />
              </div>

              <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={isMassTransacting}
                  onClick={() => {
                    setShowMassModal(false);
                    setMassConfirmInput("");
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={
                    isMassTransacting ||
                    massConfirmInput.trim().toUpperCase() !==
                      (isFleetAllFrozen ? "UNFREEZE" : "FREEZE")
                  }
                  style={{
                    background: isFleetAllFrozen ? "#eab308" : "#d9381e",
                    color: isFleetAllFrozen ? "#050505" : "#EDE8DF",
                    border: `1px solid ${isFleetAllFrozen ? "#ca8a04" : "#b02a14"}`,
                    fontWeight: 800,
                    letterSpacing: "0.04em",
                  }}
                  onClick={handleExecuteMassAction}
                >
                  {isMassTransacting
                    ? "TRANSACTING..."
                    : isFleetAllFrozen
                      ? "CONFIRM UNFREEZE"
                      : "CONFIRM MASS FREEZE"}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* --- FLEET-WIDE SENTINEL ACTIVATION MODAL (PORTAL) (Dev Brief lines 128-135) --- */}
      {showFleetSentinelModal &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="estop-modal-backdrop"
            onClick={() => {
              if (!isEnablingFleetSentinel) {
                setShowFleetSentinelModal(false);
              }
            }}
          >
            <div
              className="estop-modal hardware-boot"
              onClick={(e) => e.stopPropagation()}
              style={{
                backgroundColor: "var(--bg-card)",
                color: "var(--ink)",
                borderColor: "var(--hot)",
                boxShadow: "0 0 32px rgba(255, 90, 31, 0.25)",
                maxWidth: "520px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: "16px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span className="terminal-led active" />
                  <span className="cap" style={{ color: "var(--hot)", fontWeight: 800 }}>
                    FLEET SENTINEL ARMING
                  </span>
                </div>
                <button
                  type="button"
                  className="pill"
                  style={{ fontSize: "11px", padding: "2px 8px" }}
                  disabled={isEnablingFleetSentinel}
                  onClick={() => setShowFleetSentinelModal(false)}
                >
                  ✕
                </button>
              </div>

              <h2
                style={{
                  margin: "0 0 12px",
                  fontSize: "22px",
                  fontFamily: "var(--d)",
                  letterSpacing: "0.03em",
                  color: "var(--ink)",
                }}
              >
                ARM SENTINEL FOR ALL {fleetMachines.length} MACHINES?
              </h2>

              {/* Dev Brief lines 128-132 canonical explanation notice */}
              <div
                style={{
                  backgroundColor: "var(--bg-panel)",
                  border: "1px solid var(--ln)",
                  padding: "16px",
                  borderRadius: "2px",
                  marginBottom: "16px",
                  fontFamily: "var(--m)",
                  fontSize: "13px",
                  lineHeight: "1.6",
                  color: "var(--ink)",
                }}
              >
                <p style={{ margin: "0 0 10px 0" }}>
                  <b>
                    Sentinel watches this machine and freezes it automatically if it detects
                    suspicious activity.
                  </b>
                </p>
                <p style={{ margin: 0, color: "var(--mut)" }}>
                  Sentinel can <b>only freeze</b>. It can never unfreeze, change limits, or move
                  funds. Unfreezing remains the exclusive cryptographic right of the operator
                  wallet.
                </p>
              </div>

              <p
                style={{
                  color: "var(--dim)",
                  fontSize: "12px",
                  fontFamily: "var(--m)",
                  lineHeight: "1.5",
                  margin: "0 0 20px",
                }}
              >
                This action executes <code>SentinelGuardianModule.setFleetGuarded(true)</code>{" "}
                on-chain. All {fleetMachines.length} current and future machines under operator{" "}
                <code style={{ color: "var(--ink)" }}>
                  {address?.slice(0, 6)}…{address?.slice(-4)}
                </code>{" "}
                will be protected by Sentinel autonomous watchdog and fast-path incident controls.
              </p>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "12px" }}>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={isEnablingFleetSentinel}
                  onClick={() => setShowFleetSentinelModal(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn primary"
                  style={{
                    backgroundColor: "var(--hot)",
                    color: "#050505",
                    fontWeight: 800,
                  }}
                  disabled={isEnablingFleetSentinel}
                  onClick={handleConfirmEnableFleetSentinel}
                >
                  {isEnablingFleetSentinel
                    ? "ARMING ALL MACHINES..."
                    : "CONFIRM & ARM ALL MACHINES"}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </main>
  );
}
