"use client";

import { useState, useMemo, useEffect, useRef } from "react";
import Link from "next/link";
import {
  useSentinelStatus,
  useSentinelRules,
  useSentinelLogs,
  useMachineMemory,
  updateSentinelRules,
  resetSentinelRules,
  unfreezeSentinelMachine,
  toggleSentinelGuard,
  type SentinelRuleItem,
  type SentinelRuleCode,
  type SentinelRuleMode,
} from "@/lib/api";
import { getExplorerBaseUrl } from "@heph/shared/chains";
import {
  findContractAddress,
  machineRegistryAbi,
  sentinelGuardianModuleAbi,
} from "@heph/shared/contracts";
import { useChainId, usePublicClient, useReadContract, useSendTransaction } from "wagmi";
import { useWallet } from "@/providers/WalletContext";
import { formatWalletError } from "@/lib/walletErrors";
import { confirmTransaction } from "@/lib/confirm-tx";
import { encodeFunctionData, isHex, padHex, type Address, type Hash, type Hex } from "viem";

interface SentinelWatchdogSectionProps {
  machineId: string;
  operator?: string;
  isOperator: boolean;
  onMachineUnfreezed?: () => void;
  showToast: (msg: string) => void;
}

const RULE_DESCRIPTIONS: Record<
  SentinelRuleCode,
  { label: string; desc: string; defaultParam: string }
> = {
  RATE_SPIKE: {
    label: "Payment Velocity Spike",
    desc: "Triggers when rapid repeated payment intents exceed normal machine frequency within 60s.",
    defaultParam: "> 10 intents / 60s",
  },
  REPEATED_REJECTS: {
    label: "Consecutive Payment Rejections",
    desc: "Triggers when 3 consecutive pre-checks or settlement errors occur (e.g. invalid signature, cap exceeded).",
    defaultParam: ">= 3 rejects in 10m",
  },
  NEW_COUNTERPARTY: {
    label: "Unverified Counterparty Transfer",
    desc: "Blocks high-value transfers directed to unknown or unapproved merchant addresses.",
    defaultParam: "> $5.00 USDG to new merchant",
  },
  CAP_VELOCITY: {
    label: "Rapid Daily Cap Depletion",
    desc: "Triggers when over 80% of the daily Talos spend cap is drained within 60 minutes.",
    defaultParam: "> 80% daily cap in 60m",
  },
  OFF_HOURS: {
    label: "Off-Hours High-Value Spend",
    desc: "Detects anomalous high-value transactions attempted outside configured operational hours (08:00-20:00 UTC).",
    defaultParam: "Night hours (> $5.00 USDG)",
  },
  USDG_DEPEG: {
    label: "USDG Peg Defense Anomaly",
    desc: "Triggers emergency freeze if USDG drops below $0.98 USD on oracle price feeds (disabled pending feed).",
    defaultParam: "< $0.98 USD (Pending Feed)",
  },
};

const MODE_CONFIG: Record<
  SentinelRuleMode,
  {
    label: string;
    badge: string;
    sub: string;
    dotColor: string;
    badgeBg: string;
    badgeColor: string;
    borderColor: string;
  }
> = {
  freeze: {
    label: "Auto-Freeze",
    badge: "HOLD + FREEZE",
    sub: "Fast-path hold (< 1ms) + on-chain kill switch",
    dotColor: "#ff4d4f",
    badgeBg: "rgba(255, 77, 79, 0.12)",
    badgeColor: "#ff4d4f",
    borderColor: "rgba(255, 77, 79, 0.3)",
  },
  alert_only: {
    label: "Alert Only",
    badge: "NOTIFY ONLY",
    sub: "Log incident & email operator without hold",
    dotColor: "var(--hot)",
    badgeBg: "rgba(255, 90, 31, 0.12)",
    badgeColor: "var(--hot)",
    borderColor: "rgba(255, 90, 31, 0.3)",
  },
  disabled: {
    label: "Disabled",
    badge: "INACTIVE",
    sub: "Bypass watchdog evaluation for this rule",
    dotColor: "var(--dim)",
    badgeBg: "rgba(128, 128, 128, 0.12)",
    badgeColor: "var(--dim)",
    borderColor: "var(--ln)",
  },
};

interface RuleModeSelectorProps {
  value: SentinelRuleMode;
  disabled: boolean;
  openUpward?: boolean;
  onChange: (mode: SentinelRuleMode) => void;
}

function RuleModeSelector({ value, disabled, openUpward, onChange }: RuleModeSelectorProps) {
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  const currentConfig = MODE_CONFIG[value] ?? MODE_CONFIG.freeze;

  return (
    <div
      ref={dropdownRef}
      style={{
        position: "relative",
        display: "inline-block",
        textAlign: "left",
      }}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
          background: "var(--bg-panel)",
          border: `1px solid ${open ? "var(--hot)" : currentConfig.borderColor}`,
          color: "var(--ink)",
          padding: "6px 10px",
          fontFamily: "var(--m)",
          fontSize: "11px",
          borderRadius: "2px",
          cursor: disabled ? "not-allowed" : "pointer",
          opacity: disabled ? 0.6 : 1,
          minWidth: "165px",
          boxShadow: open ? "0 0 0 1px var(--hot)" : "none",
          transition: "all 0.15s ease",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <span
            style={{
              display: "inline-block",
              width: "6px",
              height: "6px",
              borderRadius: "50%",
              backgroundColor: currentConfig.dotColor,
              boxShadow: `0 0 6px ${currentConfig.dotColor}`,
              flexShrink: 0,
            }}
          />
          <span style={{ fontWeight: 700, letterSpacing: "0.03em" }}>{currentConfig.label}</span>
          <span
            style={{
              fontSize: "8px",
              fontWeight: 800,
              padding: "1px 5px",
              borderRadius: "2px",
              background: currentConfig.badgeBg,
              color: currentConfig.badgeColor,
              letterSpacing: "0.04em",
              textTransform: "uppercase",
              border: `1px solid ${currentConfig.borderColor}`,
            }}
          >
            {currentConfig.badge}
          </span>
        </div>
        <span
          style={{
            fontSize: "8px",
            color: "var(--dim)",
            transform: open ? "rotate(180deg)" : "rotate(0deg)",
            transition: "transform 0.15s ease",
            marginLeft: "6px",
            flexShrink: 0,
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
            ...(openUpward ? { bottom: "calc(100% + 4px)" } : { top: "calc(100% + 4px)" }),
            right: 0,
            width: "290px",
            background: "var(--bg-card)",
            border: "1px solid var(--ln-strong)",
            boxShadow: "0 12px 32px rgba(0, 0, 0, 0.4)",
            borderRadius: "3px",
            zIndex: 60,
            overflow: "hidden",
            backdropFilter: "blur(12px)",
          }}
        >
          <div
            style={{
              padding: "6px 10px",
              fontSize: "9px",
              fontFamily: "var(--m)",
              color: "var(--mut)",
              borderBottom: "1px solid var(--ln)",
              letterSpacing: "0.06em",
              textTransform: "uppercase",
              background: "var(--bg-panel)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <span>Enforcement Mode</span>
            <span style={{ fontSize: "8px", color: "var(--dim)" }}>ESC / CLICK OUTSIDE</span>
          </div>

          {(["freeze", "alert_only", "disabled"] as SentinelRuleMode[]).map((mode) => {
            const cfg = MODE_CONFIG[mode];
            const isSelected = mode === value;

            return (
              <button
                key={mode}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange(mode);
                  setOpen(false);
                }}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  gap: "8px",
                  padding: "9px 12px",
                  background: isSelected ? "var(--bg-panel)" : "transparent",
                  border: "none",
                  borderBottom: "1px solid var(--ln)",
                  cursor: "pointer",
                  textAlign: "left",
                  fontFamily: "var(--m)",
                  color: "var(--ink)",
                  transition: "background 0.15s ease",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-panel)";
                }}
                onMouseLeave={(e) => {
                  if (!isSelected) {
                    e.currentTarget.style.background = "transparent";
                  }
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                    <span
                      style={{
                        display: "inline-block",
                        width: "6px",
                        height: "6px",
                        borderRadius: "50%",
                        backgroundColor: cfg.dotColor,
                        flexShrink: 0,
                      }}
                    />
                    <span
                      style={{
                        fontWeight: 700,
                        fontSize: "11px",
                        color: "var(--ink)",
                      }}
                    >
                      {cfg.label}
                    </span>
                    <span
                      style={{
                        fontSize: "8px",
                        fontWeight: 800,
                        padding: "1px 4px",
                        borderRadius: "2px",
                        background: cfg.badgeBg,
                        color: cfg.badgeColor,
                        letterSpacing: "0.04em",
                        border: `1px solid ${cfg.borderColor}`,
                      }}
                    >
                      {cfg.badge}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: "10px",
                      color: "var(--mut)",
                      paddingLeft: "12px",
                      lineHeight: "1.3",
                    }}
                  >
                    {cfg.sub}
                  </div>
                </div>

                {isSelected && (
                  <span
                    style={{
                      color: "var(--hot)",
                      fontWeight: 800,
                      fontSize: "13px",
                      marginLeft: "6px",
                      flexShrink: 0,
                    }}
                  >
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function SentinelWatchdogSection({
  machineId,
  operator,
  isOperator,
  onMachineUnfreezed,
  showToast,
}: SentinelWatchdogSectionProps) {
  const chainId = useChainId();
  const explorerUrl = useMemo(() => getExplorerBaseUrl(chainId), [chainId]);
  const registryAddress = useMemo(() => findContractAddress(chainId, "MachineRegistry"), [chainId]);
  const sentinelModuleAddress = useMemo(
    () => findContractAddress(chainId, "SentinelGuardianModule"),
    [chainId],
  );

  const { address: connectedAddress, isDemo } = useWallet();
  const { sendTransactionAsync } = useSendTransaction();
  const publicClient = usePublicClient();
  const operatorAddress = (operator || connectedAddress) as Address | undefined;

  const machineIdBytes32 = useMemo(() => {
    if (!machineId) return undefined;
    return isHex(machineId)
      ? (padHex(machineId as Hex, { size: 32 }) as Hash)
      : (machineId as Hash);
  }, [machineId]);

  // Read on-chain guardian of operator
  const { data: onChainGuardian, refetch: refetchGuardian } = useReadContract({
    address: registryAddress,
    abi: machineRegistryAbi,
    functionName: "guardianOf",
    args: operatorAddress ? [operatorAddress] : undefined,
    query: {
      enabled: Boolean(operatorAddress && registryAddress),
    },
  });

  const isGuardianAuthorizedOnChain = useMemo(() => {
    if (!sentinelModuleAddress || !onChainGuardian) return false;
    return onChainGuardian.toLowerCase() === sentinelModuleAddress.toLowerCase();
  }, [sentinelModuleAddress, onChainGuardian]);

  // Read on-chain machine record: [operator, sessionKey, registeredAt, active, frozen]
  const { data: machineOnChain, refetch: refetchMachineOnChain } = useReadContract({
    address: registryAddress,
    abi: machineRegistryAbi,
    functionName: "getMachine",
    args: machineIdBytes32 ? [machineIdBytes32] : undefined,
    query: {
      enabled: Boolean(registryAddress && machineIdBytes32),
      refetchInterval: 1_200, // Poll every 1.2s so on-chain freeze appears instantly!
    },
  });

  const isFrozenOnChain = Boolean(machineOnChain && machineOnChain.frozen);
  const [isAuthorizingGuardian, setIsAuthorizingGuardian] = useState(false);

  // Read on-chain guarded status for this machine
  const { data: isMachineGuardedOnChain, refetch: refetchMachineGuardedOnChain } = useReadContract({
    address: sentinelModuleAddress,
    abi: sentinelGuardianModuleAbi,
    functionName: "isSentinelGuarded",
    args: machineIdBytes32 ? [machineIdBytes32] : undefined,
    query: {
      enabled: Boolean(sentinelModuleAddress && machineIdBytes32),
      refetchInterval: 2_000,
    },
  });

  const { data: status, refetch: refetchStatus } = useSentinelStatus(machineId);
  const { data: rules, refetch: refetchRules } = useSentinelRules(machineId);
  const { data: logs, isLoading: isLogsLoading, refetch: refetchLogs } = useSentinelLogs(machineId);

  // Local rules edit state
  const [editedRules, setEditedRules] = useState<Record<SentinelRuleCode, SentinelRuleMode>>({
    RATE_SPIKE: "freeze",
    REPEATED_REJECTS: "freeze",
    NEW_COUNTERPARTY: "alert_only",
    CAP_VELOCITY: "freeze",
    OFF_HOURS: "disabled",
    USDG_DEPEG: "disabled",
  });
  const [isSavingRules, setIsSavingRules] = useState(false);
  const [isResettingRules, setIsResettingRules] = useState(false);
  const [isGuarded, setIsGuarded] = useState(true);

  // Explanation Modal state on enabling Sentinel (Dev Brief lines 128-132)
  const [showEnableExplanationModal, setShowEnableExplanationModal] = useState(false);
  const [isEnablingSentinel, setIsEnablingSentinel] = useState(false);

  // Review & Unfreeze Modal state
  const [isUnfreezeModalOpen, setIsUnfreezeModalOpen] = useState(false);
  const [isUnfreezing, setIsUnfreezing] = useState(false);

  const { data: unfreezeMemoryData } = useMachineMemory(
    machineId,
    { limit: 50 },
    isUnfreezeModalOpen,
  );
  const triggeringMemoryRecord = useMemo(() => {
    const items = unfreezeMemoryData?.items ?? [];
    return (
      items.find((item) => item.typeName === "SENTINEL_TRIGGER" || item.typeName === "FROZEN") ??
      null
    );
  }, [unfreezeMemoryData]);

  // Sync loaded status & rules into local state
  useEffect(() => {
    if (status) {
      setIsGuarded(Boolean(isMachineGuardedOnChain ?? status.guarded));
    }
  }, [status, isMachineGuardedOnChain]);

  useEffect(() => {
    if (rules && rules.length > 0) {
      setEditedRules((prev) => {
        const map: Record<SentinelRuleCode, SentinelRuleMode> = { ...prev };
        for (const r of rules) {
          map[r.ruleCode] = r.mode;
        }
        return map;
      });
    }
  }, [rules]);

  const handleAuthorizeGuardianOnChain = async () => {
    if (!registryAddress || !sentinelModuleAddress) {
      showToast("Sentinel Guardian contract not deployed on this network.");
      return;
    }
    if (!isOperator) {
      showToast("Only the operator can authorize the Sentinel Guardian on-chain.");
      return;
    }
    setIsAuthorizingGuardian(true);
    try {
      if (!isDemo) {
        showToast("Requesting wallet signature to set Sentinel as on-chain Guardian...");
        const data = encodeFunctionData({
          abi: machineRegistryAbi,
          functionName: "setGuardian",
          args: [sentinelModuleAddress],
        });
        const txHash = await sendTransactionAsync({
          to: registryAddress,
          data,
        });
        await confirmTransaction(publicClient, txHash);
        showToast("Sentinel Guardian module authorized on-chain!");
        await refetchGuardian();
      } else {
        showToast("Sentinel Guardian authorized (demo mode).");
      }
    } catch (err: unknown) {
      const errRes = formatWalletError(err);
      showToast(
        errRes.isCancelled ? "Authorization cancelled." : `Authorization failed: ${errRes.message}`,
      );
    } finally {
      setIsAuthorizingGuardian(false);
    }
  };

  const handleToggleGuarded = async () => {
    if (!isGuarded) {
      // Prompt mandated explanation modal before enabling (Dev Brief lines 128-132)
      setShowEnableExplanationModal(true);
      return;
    }

    // Disabling Sentinel
    try {
      if (sentinelModuleAddress && machineIdBytes32 && !isDemo) {
        showToast("Requesting wallet signature to disable Sentinel guarding on-chain...");
        const data = encodeFunctionData({
          abi: sentinelGuardianModuleAbi,
          functionName: "setMachineGuarded",
          args: [machineIdBytes32, false],
        });
        const txHash = await sendTransactionAsync({
          to: sentinelModuleAddress,
          data,
        });
        await confirmTransaction(publicClient, txHash);
      }
      setIsGuarded(false);
      await toggleSentinelGuard(machineId, false);
      await Promise.all([refetchStatus(), refetchMachineGuardedOnChain()]);
      showToast("Sentinel autonomous protection paused.");
    } catch (err: unknown) {
      const errRes = formatWalletError(err);
      showToast(
        errRes.isCancelled ? "Action cancelled." : `Failed to pause Sentinel: ${errRes.message}`,
      );
    }
  };

  const handleConfirmEnableSentinel = async () => {
    if (!isOperator) {
      showToast("Only the operator can enable Sentinel protection.");
      return;
    }
    setIsEnablingSentinel(true);
    try {
      // Step A: Set Guardian on MachineRegistry if not yet authorized
      if (!isGuardianAuthorizedOnChain && registryAddress && sentinelModuleAddress && !isDemo) {
        showToast("Setting Sentinel Guardian module on MachineRegistry...");
        const setGuardianData = encodeFunctionData({
          abi: machineRegistryAbi,
          functionName: "setGuardian",
          args: [sentinelModuleAddress],
        });
        const guardianTx = await sendTransactionAsync({
          to: registryAddress,
          data: setGuardianData,
        });
        await confirmTransaction(publicClient, guardianTx);
        showToast("Guardian authorized on-chain! Registering machine guard...");
        await refetchGuardian();
      }

      // Step B: Set Machine Guarded on SentinelGuardianModule contract
      if (sentinelModuleAddress && machineIdBytes32 && !isDemo) {
        showToast("Registering machine on SentinelGuardianModule on-chain...");
        const setGuardedData = encodeFunctionData({
          abi: sentinelGuardianModuleAbi,
          functionName: "setMachineGuarded",
          args: [machineIdBytes32, true],
        });
        const guardedTx = await sendTransactionAsync({
          to: sentinelModuleAddress,
          data: setGuardedData,
        });
        await confirmTransaction(publicClient, guardedTx);
      }

      // Step C: Update backend opt-in state
      setIsGuarded(true);
      await toggleSentinelGuard(machineId, true);
      await Promise.all([refetchStatus(), refetchMachineGuardedOnChain(), refetchGuardian()]);
      setShowEnableExplanationModal(false);
      showToast("Sentinel Guardian protection enabled on-chain and off-chain!");
    } catch (err: unknown) {
      const errRes = formatWalletError(err);
      showToast(
        errRes.isCancelled
          ? "Enable Sentinel cancelled."
          : `Failed to enable Sentinel: ${errRes.message}`,
      );
    } finally {
      setIsEnablingSentinel(false);
    }
  };

  const handleResetRules = async () => {
    if (!isOperator) {
      showToast("Only the operator can reset Sentinel rules.");
      return;
    }
    setIsResettingRules(true);
    try {
      await resetSentinelRules(machineId);
      setEditedRules({
        RATE_SPIKE: "freeze",
        REPEATED_REJECTS: "freeze",
        NEW_COUNTERPARTY: "alert_only",
        CAP_VELOCITY: "freeze",
        OFF_HOURS: "disabled",
        USDG_DEPEG: "disabled",
      });
      await Promise.all([refetchRules(), refetchStatus()]);
      showToast("Sentinel rules successfully reset to system defaults.");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Failed to reset rules: ${msg}`);
    } finally {
      setIsResettingRules(false);
    }
  };

  const handleModeChange = (ruleCode: SentinelRuleCode, newMode: SentinelRuleMode) => {
    setEditedRules((prev) => ({
      ...prev,
      [ruleCode]: newMode,
    }));
  };

  const handleSaveRules = async () => {
    setIsSavingRules(true);
    try {
      const payload: SentinelRuleItem[] = (Object.keys(editedRules) as SentinelRuleCode[]).map(
        (code) => {
          const existing = rules?.find((r) => r.ruleCode === code);
          return {
            ruleCode: code,
            enabled: editedRules[code] !== "disabled",
            mode: editedRules[code],
            threshold: existing?.threshold ?? {},
          };
        },
      );

      await updateSentinelRules(machineId, payload);
      await Promise.all([refetchRules(), refetchStatus()]);
      showToast("Sentinel rule configuration updated successfully.");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Failed to update rules: ${msg}`);
    } finally {
      setIsSavingRules(false);
    }
  };

  const handleExecuteUnfreeze = async () => {
    if (!isOperator) {
      showToast("Only the operator can unfreeze this machine.");
      return;
    }
    setIsUnfreezing(true);
    try {
      // Finding 2 fix: If machine is frozen on-chain (or held by Sentinel), send on-chain unfreeze tx
      if ((isFrozenOnChain || isHeld) && registryAddress && machineIdBytes32 && !isDemo) {
        showToast("Requesting wallet signature to unfreeze machine on-chain...");
        const data = encodeFunctionData({
          abi: machineRegistryAbi,
          functionName: "unfreezeMachine",
          args: [machineIdBytes32],
        });
        const txHash = await sendTransactionAsync({
          to: registryAddress,
          data,
        });
        await confirmTransaction(publicClient, txHash);
        showToast("Machine unfreezen on-chain!");
        await refetchMachineOnChain();
      }

      // Clear backend fast-path hold and activate 15-minute suppression cooldown
      await unfreezeSentinelMachine(machineId);
      await Promise.all([refetchStatus(), refetchLogs(), refetchMachineOnChain()]);
      setIsUnfreezeModalOpen(false);
      showToast("Machine unfreezed from Sentinel hold! 15-minute cooldown active.");
      if (onMachineUnfreezed) {
        onMachineUnfreezed();
      }
    } catch (err: unknown) {
      const errRes = formatWalletError(err);
      showToast(errRes.isCancelled ? "Unfreeze cancelled." : `Unfreeze failed: ${errRes.message}`);
    } finally {
      setIsUnfreezing(false);
    }
  };

  const isHeld = Boolean(status?.held || isFrozenOnChain);
  const holdReason =
    status?.holdReason ?? (isFrozenOnChain ? "REPEATED_REJECTS" : "ANOMALY_DETECTED");
  const holdDetails =
    status?.holdDetails ??
    (isFrozenOnChain
      ? "On-chain autonomous freeze engaged by SentinelGuardianModule."
      : "Suspicious payment behavior detected by autonomous watchdog.");

  return (
    <div style={{ marginTop: "24px" }}>
      {/* --- SENTINEL INCIDENT BANNER (WHEN HELD) --- */}
      {isHeld && (
        <div
          className="card hardware-boot"
          style={{
            marginBottom: "20px",
            borderColor: "#ff4d4f",
            backgroundColor: "rgba(255, 77, 79, 0.12)",
            padding: "20px 24px",
            boxShadow: "0 0 24px rgba(255, 77, 79, 0.2)",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "14px",
            }}
          >
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <span className="terminal-led danger" />
                <b
                  style={{
                    color: "#ff4d4f",
                    fontSize: "15px",
                    letterSpacing: "0.06em",
                    fontFamily: "var(--h)",
                    textTransform: "uppercase",
                  }}
                >
                  FROZEN BY SENTINEL · {holdReason}
                  {status?.holdTimestamp
                    ? ` · ${new Date(status.holdTimestamp).toISOString()}`
                    : ""}
                </b>
              </div>
              <p
                style={{
                  margin: "8px 0 0",
                  color: "var(--ink)",
                  fontSize: "13px",
                  lineHeight: "1.5",
                  maxWidth: "760px",
                }}
              >
                {holdDetails} Fast-path lock is active and rejecting facilitator charges. On-chain
                freeze transaction has been dispatched to protect machine balances.
              </p>
            </div>

            <button
              type="button"
              className="btn"
              style={{
                backgroundColor: "#ff4d4f",
                color: "#050505",
                fontWeight: 800,
                fontSize: "12px",
                letterSpacing: "0.04em",
                padding: "10px 18px",
              }}
              onClick={() => setIsUnfreezeModalOpen(true)}
            >
              REVIEW INCIDENT & UNFREEZE
            </button>
          </div>
        </div>
      )}

      {/* --- SENTINEL WATCHDOG CARD --- */}
      <div
        className="card hardware-boot stagger-2"
        style={{ padding: "24px", marginBottom: "24px" }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            flexWrap: "wrap",
            gap: "16px",
            borderBottom: "1px solid var(--ln)",
            paddingBottom: "16px",
            marginBottom: "20px",
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
              <div
                className="cap"
                style={{
                  color: "var(--hot)",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  <circle cx="12" cy="11" r="3" />
                  <line x1="12" y1="8" x2="12" y2="14" />
                  <line x1="9" y1="11" x2="15" y2="11" />
                </svg>
                <span>AUTONOMOUS GUARDIAN · HEPH v1.5</span>
              </div>
              <span
                style={{
                  fontSize: "9px",
                  fontWeight: 800,
                  padding: "2px 6px",
                  letterSpacing: "0.04em",
                  border: isHeld
                    ? "1px solid #ff4d4f"
                    : isGuarded
                      ? "1px solid #22c55e"
                      : "1px solid var(--dim)",
                  color: isHeld ? "#ff4d4f" : isGuarded ? "#22c55e" : "var(--dim)",
                  textTransform: "uppercase",
                }}
              >
                {isHeld ? "HOLD ENGAGED" : isGuarded ? "GUARDED · WATCHDOG ACTIVE" : "DISABLED"}
              </span>
            </div>
            <h3 style={{ margin: 0, fontSize: "20px", letterSpacing: "0.02em" }}>
              Sentinel Autonomous Kill Switch
            </h3>
            <p
              style={{
                margin: "6px 0 0",
                fontSize: "12px",
                color: "var(--mut)",
                maxWidth: "680px",
                lineHeight: "1.4",
              }}
            >
              Evaluates machine payment behavior across 5 deterministic rules. Automatically locks
              facilitator settlement and invokes freezeMachine on MachineRegistry upon detecting
              anomalies, with zero human latency.
            </p>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <span style={{ fontSize: "12px", fontFamily: "var(--m)", color: "var(--dim)" }}>
              Sentinel Protection:
            </span>
            <button
              type="button"
              className={`btn ${isGuarded ? "primary" : "ghost"}`}
              style={{
                fontSize: "11px",
                padding: "6px 12px",
                minWidth: "90px",
              }}
              onClick={handleToggleGuarded}
            >
              {isGuarded ? "GUARDED" : "DISABLED"}
            </button>
          </div>
        </div>

        {/* On-Chain Guardian Authorization Warning (Finding 1) */}
        {!isGuardianAuthorizedOnChain && isGuarded && !isDemo && (
          <div
            style={{
              marginBottom: "20px",
              padding: "12px 16px",
              backgroundColor: "rgba(255, 169, 64, 0.08)",
              border: "1px solid var(--hot)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "12px",
            }}
          >
            <div>
              <div
                style={{
                  color: "var(--hot)",
                  fontSize: "12px",
                  fontWeight: 700,
                  fontFamily: "var(--m)",
                  letterSpacing: "0.04em",
                  marginBottom: "2px",
                }}
              >
                ON-CHAIN GUARDIAN NOT YET AUTHORIZED
              </div>
              <div style={{ fontSize: "12px", color: "var(--dim)", lineHeight: "1.4" }}>
                MachineRegistry requires your operator wallet to authorize SentinelGuardianModule as
                guardian so on-chain automated kill switch transactions can execute.
              </div>
            </div>
            <button
              type="button"
              className="btn"
              style={{
                fontSize: "11px",
                padding: "6px 14px",
                backgroundColor: "var(--hot)",
                color: "#050505",
                fontWeight: 800,
                letterSpacing: "0.03em",
                whiteSpace: "nowrap",
              }}
              disabled={isAuthorizingGuardian || !isOperator}
              onClick={handleAuthorizeGuardianOnChain}
            >
              {isAuthorizingGuardian ? "AUTHORIZING..." : "AUTHORIZE ON-CHAIN"}
            </button>
          </div>
        )}

        {/* 5 Deterministic Rules Configuration Table */}
        <div style={{ marginBottom: "24px" }}>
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
                fontSize: "12px",
                fontWeight: 700,
                letterSpacing: "0.05em",
                color: "var(--ink)",
                fontFamily: "var(--m)",
              }}
            >
              DETECTION RULES & ENFORCEMENT MODES
            </span>
            <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
              <button
                type="button"
                className="btn ghost"
                style={{ fontSize: "11px", padding: "4px 12px" }}
                disabled={isResettingRules || !isOperator}
                onClick={handleResetRules}
                title="Reset detection rules and threshold configurations back to HEPH default specification"
              >
                {isResettingRules ? "RESETTING..." : "RESET TO DEFAULTS"}
              </button>
              <button
                type="button"
                className="btn primary"
                style={{
                  fontSize: "11px",
                  padding: "4px 12px",
                  backgroundColor: "var(--hot)",
                  color: "#050505",
                  fontWeight: 800,
                }}
                disabled={isSavingRules || !isOperator}
                onClick={handleSaveRules}
              >
                {isSavingRules ? "SAVING..." : "SAVE CONFIGURATION"}
              </button>
            </div>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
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
                  <th style={{ padding: "10px 12px" }}>RULE CODE</th>
                  <th style={{ padding: "10px 12px" }}>DESCRIPTION</th>
                  <th style={{ padding: "10px 12px" }}>THRESHOLD</th>
                  <th style={{ padding: "10px 12px", textAlign: "right" }}>ENFORCEMENT MODE</th>
                </tr>
              </thead>
              <tbody>
                {(Object.keys(RULE_DESCRIPTIONS) as SentinelRuleCode[]).map((code) => {
                  const meta = RULE_DESCRIPTIONS[code];
                  const currentMode = editedRules[code] ?? "freeze";

                  return (
                    <tr
                      key={code}
                      style={{
                        borderBottom: "1px solid rgba(255, 255, 255, 0.04)",
                        fontFamily: "var(--m)",
                      }}
                    >
                      <td style={{ padding: "12px", fontWeight: 700, color: "var(--ink)" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <span
                            style={{
                              display: "inline-block",
                              width: "6px",
                              height: "6px",
                              borderRadius: "50%",
                              backgroundColor:
                                currentMode === "freeze"
                                  ? "#ff4d4f"
                                  : currentMode === "alert_only"
                                    ? "var(--hot)"
                                    : "var(--dim)",
                            }}
                          />
                          {code}
                        </div>
                      </td>
                      <td style={{ padding: "12px", color: "var(--dim)" }}>
                        <div
                          style={{
                            fontWeight: 600,
                            color: "var(--ink)",
                            marginBottom: "2px",
                            display: "flex",
                            alignItems: "center",
                            gap: "6px",
                          }}
                        >
                          {meta.label}
                          {code === "USDG_DEPEG" && (
                            <span
                              style={{
                                fontSize: "9px",
                                fontWeight: 800,
                                padding: "1px 5px",
                                background: "rgba(234, 179, 8, 0.15)",
                                border: "1px solid #eab308",
                                color: "#eab308",
                                letterSpacing: "0.04em",
                              }}
                            >
                              PENDING CHAINLINK FEED
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: "11px", color: "var(--mut)" }}>{meta.desc}</div>
                      </td>
                      <td style={{ padding: "12px", color: "var(--ink)", whiteSpace: "nowrap" }}>
                        <code>{meta.defaultParam}</code>
                      </td>
                      <td style={{ padding: "12px", textAlign: "right" }}>
                        <RuleModeSelector
                          value={currentMode}
                          disabled={!isOperator}
                          openUpward={code === "OFF_HOURS" || code === "USDG_DEPEG"}
                          onChange={(newMode) => handleModeChange(code, newMode)}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Sentinel Incident Audit Logs Table */}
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
                fontSize: "12px",
                fontWeight: 700,
                letterSpacing: "0.05em",
                color: "var(--ink)",
                fontFamily: "var(--m)",
              }}
            >
              SENTINEL AUDIT LOGS & INCIDENT TRAIL
            </span>
            <button
              type="button"
              className="btn ghost"
              style={{ fontSize: "11px", padding: "4px 10px" }}
              onClick={() => refetchLogs()}
            >
              REFRESH LOGS
            </button>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "11px" }}>
              <thead>
                <tr
                  style={{
                    borderBottom: "1px solid var(--ln)",
                    textAlign: "left",
                    color: "var(--mut)",
                    fontFamily: "var(--m)",
                  }}
                >
                  <th style={{ padding: "8px 10px" }}>TIMESTAMP</th>
                  <th style={{ padding: "8px 10px" }}>RULE CODE</th>
                  <th style={{ padding: "8px 10px" }}>ACTION TAKEN</th>
                  <th style={{ padding: "8px 10px" }}>EVIDENCE & DETAILS</th>
                  <th style={{ padding: "8px 10px", textAlign: "right" }}>ON-CHAIN TX</th>
                </tr>
              </thead>
              <tbody>
                {isLogsLoading ? (
                  <tr>
                    <td
                      colSpan={5}
                      style={{ padding: "20px", textAlign: "center", color: "var(--mut)" }}
                    >
                      Loading Sentinel audit logs...
                    </td>
                  </tr>
                ) : !logs || logs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      style={{ padding: "24px", textAlign: "center", color: "var(--mut)" }}
                    >
                      No Sentinel incidents recorded for this device. Machine telemetry is healthy.
                    </td>
                  </tr>
                ) : (
                  logs.map((log) => (
                    <tr
                      key={log.id}
                      style={{
                        borderBottom: "1px solid rgba(255, 255, 255, 0.03)",
                        fontFamily: "var(--m)",
                      }}
                    >
                      <td style={{ padding: "10px", color: "var(--mut)", whiteSpace: "nowrap" }}>
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td style={{ padding: "10px", fontWeight: 700, color: "var(--ink)" }}>
                        {log.ruleCode}
                      </td>
                      <td style={{ padding: "10px" }}>
                        <span
                          style={{
                            padding: "2px 6px",
                            fontSize: "9px",
                            fontWeight: 800,
                            letterSpacing: "0.04em",
                            textTransform: "uppercase",
                            backgroundColor:
                              log.actionTaken === "freeze" || log.actionTaken === "hold"
                                ? "rgba(255, 77, 79, 0.15)"
                                : log.actionTaken === "unfreeze"
                                  ? "rgba(34, 197, 94, 0.15)"
                                  : "rgba(255, 169, 64, 0.15)",
                            color:
                              log.actionTaken === "freeze" || log.actionTaken === "hold"
                                ? "#ff4d4f"
                                : log.actionTaken === "unfreeze"
                                  ? "#22c55e"
                                  : "var(--hot)",
                          }}
                        >
                          {log.actionTaken}
                        </span>
                      </td>
                      <td style={{ padding: "10px", color: "var(--dim)", maxWidth: "380px" }}>
                        {log.details}
                      </td>
                      <td style={{ padding: "10px", textAlign: "right", whiteSpace: "nowrap" }}>
                        {log.txHash ? (
                          <a
                            href={`${explorerUrl}/tx/${log.txHash}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ color: "var(--hot)", textDecoration: "none" }}
                          >
                            {log.txHash.slice(0, 8)}...{log.txHash.slice(-6)} &rarr;
                          </a>
                        ) : (
                          <span style={{ color: "var(--dim)" }}>Fast-path Hold</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* --- INCIDENT REVIEW & UNFREEZE MODAL --- */}
      {isUnfreezeModalOpen && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "rgba(0, 0, 0, 0.85)",
            backdropFilter: "blur(6px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 9999,
            padding: "20px",
          }}
        >
          <div
            className="card hardware-boot"
            style={{
              maxWidth: "600px",
              width: "100%",
              borderColor: "#ff4d4f",
              padding: "28px",
              backgroundColor: "var(--bg-card)",
              color: "var(--ink)",
              boxShadow: "0 0 32px rgba(255, 77, 79, 0.25)",
            }}
          >
            <div
              style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "12px" }}
            >
              <span className="terminal-led danger" />
              <h3
                style={{ margin: 0, fontSize: "20px", color: "#ff4d4f", letterSpacing: "0.04em" }}
              >
                INCIDENT REVIEW · {holdReason}
              </h3>
            </div>

            <p
              style={{
                color: "var(--ink)",
                fontSize: "13px",
                lineHeight: "1.5",
                margin: "0 0 16px",
              }}
            >
              {holdDetails}
            </p>

            <div
              style={{
                backgroundColor: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "14px",
                marginBottom: "20px",
                fontFamily: "var(--m)",
                fontSize: "12px",
              }}
            >
              <div style={{ color: "var(--mut)", marginBottom: "6px" }}>Machine ID:</div>
              <div style={{ color: "var(--ink)", wordBreak: "break-all", marginBottom: "12px" }}>
                {machineId}
              </div>

              {logs && logs.length > 0 && (
                <>
                  <div style={{ color: "var(--mut)", marginBottom: "4px" }}>
                    Triggering Anomaly Evidence:
                  </div>
                  <div
                    style={{
                      color: "#ff4d4f",
                      marginBottom: "12px",
                      lineHeight: "1.4",
                      fontWeight: 700,
                    }}
                  >
                    {logs[0].ruleCode} · {logs[0].details}
                  </div>
                </>
              )}

              <div style={{ color: "var(--mut)", marginBottom: "4px" }}>
                Anamnesis Trigger Record &amp; Urgent Anchor Status:
              </div>
              {triggeringMemoryRecord ? (
                <div style={{ color: "var(--ink)", lineHeight: "1.5" }}>
                  <span>
                    seq #{triggeringMemoryRecord.seq} · {triggeringMemoryRecord.typeName} ·{" "}
                    <strong style={{ color: "var(--hot)" }}>
                      {triggeringMemoryRecord.finality}
                    </strong>
                    {triggeringMemoryRecord.epoch
                      ? ` (Epoch #${triggeringMemoryRecord.epoch})`
                      : " (Urgent ≤60s anchor pending)"}
                  </span>
                  <div style={{ fontSize: "11px", color: "var(--mut)", marginTop: "4px" }}>
                    recordHash: {triggeringMemoryRecord.recordHash.slice(0, 14)}…{" "}
                    <Link
                      href={`/passport/${machineId}?tab=memory`}
                      style={{
                        color: "var(--hot)",
                        textDecoration: "underline",
                        marginLeft: "6px",
                      }}
                    >
                      Verify on Passport Memory ↗
                    </Link>
                  </div>
                </div>
              ) : (
                <div style={{ color: "var(--dim)", fontSize: "11px" }}>
                  Recorded in Anamnesis ledger (urgent anchor &le; 60s).{" "}
                  <Link
                    href={`/passport/${machineId}?tab=memory`}
                    style={{ color: "var(--hot)", textDecoration: "underline" }}
                  >
                    Open Passport Memory ↗
                  </Link>
                </div>
              )}

              <div style={{ color: "var(--mut)", marginBottom: "4px" }}>
                On-Chain Kill Switch Status:
              </div>
              <div
                style={{
                  color: isFrozenOnChain ? "#ff4d4f" : "#22c55e",
                  marginBottom: "12px",
                  lineHeight: "1.4",
                }}
              >
                {isFrozenOnChain
                  ? "Machine is frozen on MachineRegistry. Clicking unfreeze will prompt your operator wallet to execute unfreezeMachine on-chain."
                  : "Machine is not frozen on-chain. Clearing backend Sentinel fast-path hold."}
              </div>

              <div style={{ color: "var(--mut)", marginBottom: "4px" }}>
                Freeze Suppression Cooldown:
              </div>
              <div style={{ color: "var(--hot)", lineHeight: "1.4" }}>
                Upon unfreezing, Sentinel initiates a <b>15-minute cooldown</b> window during which
                historical rejections will not re-trigger immediate freezes.
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "12px" }}>
              <button
                type="button"
                className="btn ghost"
                style={{ fontSize: "12px" }}
                disabled={isUnfreezing}
                onClick={() => setIsUnfreezeModalOpen(false)}
              >
                CANCEL
              </button>
              <button
                type="button"
                className="btn primary"
                style={{
                  fontSize: "12px",
                  backgroundColor: "#22c55e",
                  color: "#050505",
                  fontWeight: 800,
                }}
                disabled={isUnfreezing}
                onClick={handleExecuteUnfreeze}
              >
                {isUnfreezing
                  ? "UNFREEZING MACHINE..."
                  : isFrozenOnChain
                    ? "UNFREEZE ON-CHAIN & CLEAR HOLD"
                    : "CONFIRM & UNFREEZE MACHINE"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- ENABLE SENTINEL EXPLANATION MODAL (Dev Brief lines 128-132) --- */}
      {showEnableExplanationModal && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "rgba(0, 0, 0, 0.8)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 9999,
            padding: "20px",
          }}
        >
          <div
            className="card hardware-boot"
            style={{
              maxWidth: "520px",
              width: "100%",
              backgroundColor: "var(--bg-card)",
              color: "var(--ink)",
              borderColor: "var(--hot)",
              padding: "24px",
              boxShadow: "0 0 32px rgba(255, 90, 31, 0.25)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                marginBottom: "16px",
              }}
            >
              <span className="terminal-led active" />
              <h3
                style={{
                  margin: 0,
                  fontSize: "16px",
                  fontWeight: 800,
                  letterSpacing: "0.04em",
                  color: "var(--ink)",
                  fontFamily: "var(--m)",
                }}
              >
                ENABLE SENTINEL AUTONOMOUS WATCHDOG
              </h3>
            </div>

            {/* Dev Brief lines 128-132 canonical explanation notice */}
            <div
              style={{
                backgroundColor: "var(--bg-panel)",
                border: "1px solid var(--ln)",
                padding: "16px",
                borderRadius: "2px",
                marginBottom: "20px",
                fontFamily: "var(--m)",
                fontSize: "13px",
                lineHeight: "1.6",
                color: "var(--ink)",
              }}
            >
              <div style={{ color: "var(--hot)", fontWeight: 700, marginBottom: "8px" }}>
                GUARDIAN AUTONOMY &amp; PERMISSION BOUNDARIES:
              </div>
              <p style={{ margin: "0 0 10px 0" }}>
                <b>
                  Sentinel watches this machine and freezes it automatically if it detects
                  suspicious activity.
                </b>
              </p>
              <p style={{ margin: 0, color: "var(--mut)" }}>
                Sentinel can <b>only freeze</b>. It can never unfreeze, change limits, or move
                funds. Unfreezing remains the exclusive cryptographic right of the operator wallet.
              </p>
            </div>

            <div
              style={{
                fontFamily: "var(--m)",
                fontSize: "11px",
                color: "var(--dim)",
                marginBottom: "20px",
                lineHeight: "1.5",
              }}
            >
              Authorizing Sentinel will register <code>SentinelGuardianModule</code> as on-chain
              Guardian in <code>MachineRegistry</code> and activate autonomous watchdog evaluation
              across all 6 deterministic security rules.
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "12px" }}>
              <button
                type="button"
                className="btn ghost"
                style={{ fontSize: "12px" }}
                disabled={isEnablingSentinel}
                onClick={() => setShowEnableExplanationModal(false)}
              >
                CANCEL
              </button>
              <button
                type="button"
                className="btn primary"
                style={{
                  fontSize: "12px",
                  backgroundColor: "var(--hot)",
                  color: "#050505",
                  fontWeight: 800,
                }}
                disabled={isEnablingSentinel}
                onClick={handleConfirmEnableSentinel}
              >
                {isEnablingSentinel ? "CONFIRMING & ACTIVATING..." : "CONFIRM & ACTIVATE SENTINEL"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
