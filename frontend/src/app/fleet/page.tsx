"use client";

import { useState, useMemo, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { formatWalletError } from "@/lib/walletErrors";
import { useSendTransaction, useChainId, useReadContract, usePublicClient } from "wagmi";
import {
  encodeFunctionData,
  isAddress,
  isHex,
  padHex,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { findContractAddress, mockUSDGAbi, machineRegistryAbi } from "@heph/shared/contracts";
import { getActiveChain } from "@heph/shared/chains";
import { useWallet } from "@/providers/WalletContext";
import { useScrollLock } from "@/lib/useScrollLock";
import { SAMPLE_MACHINES, type Machine } from "@/lib/data";
import {
  DATA_SOURCE,
  fullIdOf,
  computeMachineId,
  getLocalFleet,
  saveLocalFleet,
  prepareAllowlistAction,
  prepareFreezeAction,
  preparePolicyAction,
  prepareRegisterAction,
  prepareSweeperAction,
  useBillingQuota,
  useBillingSubscription,
  useFleetSummary,
  useMachinesList,
  useSweeperConfig,
  backendMachineToMachine,
} from "@/lib/api";
import { KeyValue } from "@/components/ui/SharedUI";

function AnimatedNumber({ value }: { value: number }) {
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    let startTime: number | null = null;
    let animId: number;
    const duration = 750;

    const animate = (now: number) => {
      if (!startTime) startTime = now;
      const progress = Math.min(1, (now - startTime) / duration);
      const ease = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      setDisplay(Math.round(value * ease));

      if (progress < 1) {
        animId = requestAnimationFrame(animate);
      }
    };

    animId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animId);
  }, [value]);

  return <>{display.toLocaleString("en-US")}</>;
}

export default function FleetProPage() {
  const {
    isConnected,
    address,
    isDemo,
    connectWallet,
    connectDemo,
    disconnectWallet,
    isWrongNetwork,
    targetChain,
    switchToTargetChain,
    isAuthenticated,
    isAuthenticating,
    authError,
    signInWithEthereum,
  } = useWallet();
  const chainId = useChainId();
  const activeChain = useMemo(() => getActiveChain(), []);
  const isMainnet = targetChain?.id === 4663 || activeChain.id === 4663 || chainId === 4663;
  const { sendTransaction, sendTransactionAsync, isPending: isTxPending } = useSendTransaction();
  const publicClient = usePublicClient();

  // Local mutable state for fleet machines
  const [fleetList, setFleetList] = useState<Machine[]>(() =>
    DATA_SOURCE === "api" ? [] : SAMPLE_MACHINES.filter((m) => m.fleet),
  );

  // Sync with live fleet summary & machines if DATA_SOURCE is api
  const shouldFetchLive = DATA_SOURCE === "api" && Boolean(address) && !isDemo;
  const { data: apiFleetSummary, isLoading: isSummaryLoading } = useFleetSummary(
    shouldFetchLive ? address : undefined,
  );
  const { data: apiBillingSub } = useBillingSubscription(
    shouldFetchLive && address ? address : undefined,
  );
  const { data: apiBillingQuota } = useBillingQuota(
    shouldFetchLive && address ? address : undefined,
  );
  const { data: apiOperatorMachines, isLoading: isMachinesLoading } = useMachinesList(
    1,
    100,
    shouldFetchLive ? address : undefined,
  );
  const isFleetLoading = isSummaryLoading || isMachinesLoading;

  useEffect(() => {
    if (DATA_SOURCE === "api") {
      if (address && !isDemo) {
        const localMachines = getLocalFleet(address, chainId);
        const apiMachines =
          apiOperatorMachines?.data && Array.isArray(apiOperatorMachines.data)
            ? apiOperatorMachines.data.map(backendMachineToMachine)
            : [];

        // Merge API machines with locally saved fleet (deduplicating by addr or id)
        const combined = [...apiMachines];
        for (const local of localMachines) {
          const exists = combined.some(
            (m) =>
              (m.addr && local.addr && m.addr.toLowerCase() === local.addr.toLowerCase()) ||
              m.id === local.id,
          );
          if (!exists) {
            combined.push(local);
          }
        }
        setFleetList(combined);
      } else if (isDemo) {
        setFleetList(SAMPLE_MACHINES.filter((m) => m.fleet));
      }
    }
  }, [apiOperatorMachines, address, isDemo, chainId]);

  // Onboarding Form State
  const [showOnboardForm, setShowOnboardForm] = useState(false);
  const [onboardAccount, setOnboardAccount] = useState("");
  const [onboardSigner, setOnboardSigner] = useState("");
  const [onboardAttestation, setOnboardAttestation] = useState("");
  const [onboardPtx, setOnboardPtx] = useState(10);
  const [onboardCap, setOnboardCap] = useState(50);
  const [isOnboarding, setIsOnboarding] = useState(false);

  // Talos Interlock Safety Modal
  const [showInterlockModal, setShowInterlockModal] = useState<boolean>(false);
  const [interlockConfirmationText, setInterlockConfirmationText] = useState<string>("");

  // Lock background scrolling while the Talos interlock modal is open
  useScrollLock(showInterlockModal);

  // Close the Talos modal with the ESC key
  useEffect(() => {
    if (!showInterlockModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowInterlockModal(false);
        setInterlockConfirmationText("");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showInterlockModal]);

  // Machine table search, filter, and pagination
  const [machineSearch, setMachineSearch] = useState<string>("");
  const [machineStatusFilter, setMachineStatusFilter] = useState<"all" | "active" | "frozen">(
    "all",
  );
  const [currentPage, setCurrentPage] = useState<number>(1);
  const pageSize = 10;

  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // SurplusSweeper state (supports per-machine or fleet-wide fallback)
  const [sweeperScope, setSweeperScope] = useState<"machine" | "fleet">("machine");
  const [sweeperOn, setSweeperOn] = useState(true);
  const [sweeperThreshold, setSweeperThreshold] = useState(500);
  const [sweeperDestination, setSweeperDestination] = useState("");
  const [isSavingSweeper, setIsSavingSweeper] = useState(false);

  const handleSaveSweeper = async () => {
    const isFleetScope = sweeperScope === "fleet";
    if (isDemo || DATA_SOURCE !== "api" || (!isFleetScope && !selectedMachine)) {
      showToast(
        isMainnet
          ? isFleetScope
            ? "Please connect your wallet to configure Fleet-Wide Surplus Sweeper on mainnet."
            : "Please connect your wallet and select a machine to configure Surplus Sweeper on mainnet."
          : `Sweeper config saved locally (demo) · ${isFleetScope ? "all fleet" : selectedMachine?.id || "machine"}.`,
      );
      return;
    }
    if (!isAuthenticated) {
      showToast("Please Sign-In with Ethereum (SIWE) first.");
      const ok = await signInWithEthereum();
      if (!ok) return;
    }
    if (!sweeperDestination) {
      showToast("Please enter the destination USDG vault address first.");
      return;
    }
    setIsSavingSweeper(true);
    try {
      showToast(
        isFleetScope
          ? "Preparing fleet-wide sweeper configuration transaction..."
          : "Preparing on-chain sweeper configuration transaction...",
      );
      const { to, data } = await prepareSweeperAction(
        isFleetScope
          ? {
              fleet: true,
              reserveThreshold: (BigInt(Math.max(0, sweeperThreshold)) * 1_000_000n).toString(),
              destination: sweeperDestination as Address,
              enabled: sweeperOn,
            }
          : {
              machineId: fullIdOf(selectedMachine) as Hash,
              reserveThreshold: (BigInt(Math.max(0, sweeperThreshold)) * 1_000_000n).toString(),
              destination: sweeperDestination as Address,
              enabled: sweeperOn,
            },
      );
      sendTransaction({ to, data });
      showToast(
        isFleetScope
          ? "Fleet-wide sweeper configuration sent to wallet."
          : "Sweeper configuration transaction sent to wallet.",
      );
    } catch (err) {
      const errRes = formatWalletError(err);
      showToast(
        errRes.isCancelled ? errRes.message : `Failed to send transaction: ${errRes.message}`,
      );
    } finally {
      setIsSavingSweeper(false);
    }
  };

  // Policy editor selection
  const [selectedMachineId, setSelectedMachineId] = useState<string>(fleetList[0]?.id || "");
  const selectedMachine = useMemo(
    () => fleetList.find((m) => m.id === selectedMachineId) || fleetList[0],
    [fleetList, selectedMachineId],
  );

  // Machine table filter & pagination
  const filteredFleet = useMemo(() => {
    return fleetList.filter((m) => {
      const q = machineSearch.trim().toLowerCase();
      const matchSearch = !q || m.id.toLowerCase().includes(q) || m.type.toLowerCase().includes(q);
      const matchStatus =
        machineStatusFilter === "all" ||
        (machineStatusFilter === "frozen" && m.frozen) ||
        (machineStatusFilter === "active" && !m.frozen && !m.revoked);
      return matchSearch && matchStatus;
    });
  }, [fleetList, machineSearch, machineStatusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredFleet.length / pageSize));
  const paginatedFleet = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredFleet.slice(start, start + pageSize);
  }, [filteredFleet, currentPage, pageSize]);

  // Read the on-chain sweeper config for the selected machine (live mode only)
  const sweeperMachineId =
    DATA_SOURCE === "api" && !isDemo && selectedMachine ? fullIdOf(selectedMachine) : undefined;
  const { data: onChainSweeper } = useSweeperConfig(sweeperMachineId);

  useEffect(() => {
    if (onChainSweeper) {
      setSweeperOn(onChainSweeper.enabled);
      const asUsdg = Number(onChainSweeper.reserveThreshold) / 1_000_000;
      if (Number.isFinite(asUsdg)) setSweeperThreshold(Math.round(asUsdg));
      // Destination vault is left empty by default per user instruction
    }
  }, [onChainSweeper]);

  // Policy machine custom dropdown state
  const [policyDropdownOpen, setPolicyDropdownOpen] = useState(false);
  const policyDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!policyDropdownOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (policyDropdownRef.current && !policyDropdownRef.current.contains(e.target as Node)) {
        setPolicyDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [policyDropdownOpen]);

  useEffect(() => {
    if (
      fleetList.length > 0 &&
      (!selectedMachineId || !fleetList.some((m) => m.id === selectedMachineId))
    ) {
      setSelectedMachineId(fleetList[0].id);
      setPerTxInput(fleetList[0].ptx);
      setPerDayInput(fleetList[0].cap);
      setAllowInput(fleetList[0].allow);
    }
  }, [fleetList, selectedMachineId]);

  const [perTxInput, setPerTxInput] = useState<number>(selectedMachine?.ptx || 25);
  const [perDayInput, setPerDayInput] = useState<number>(selectedMachine?.cap || 50);
  const [allowInput, setAllowInput] = useState<string>(selectedMachine?.allow || "·");

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 2600);
  };

  // USDG & MockUSDG balance and on-chain testnet faucet hooks
  const usdgAddress = useMemo(() => {
    return findContractAddress(chainId, "USDG") || findContractAddress(chainId, "MockUSDG");
  }, [chainId]);
  const registryAddress = useMemo(() => {
    return findContractAddress(chainId, "MachineRegistry");
  }, [chainId]);

  const {
    data: usdgRawBalance,
    refetch: refetchUsdgBalance,
    isLoading: isUsdgBalanceLoading,
  } = useReadContract({
    address: usdgAddress,
    abi: mockUSDGAbi,
    functionName: "balanceOf",
    args: address ? [address as Address] : undefined,
    query: {
      enabled: Boolean(address && usdgAddress && isConnected && !isDemo),
      refetchInterval: 10_000,
    },
  });

  const usdgBalance = useMemo(() => {
    if (usdgRawBalance === undefined || usdgRawBalance === null) return 0;
    return Number(usdgRawBalance) / 1_000_000;
  }, [usdgRawBalance]);

  const [isClaimingFaucet, setIsClaimingFaucet] = useState(false);

  const handleClaimFaucet = async () => {
    if (!usdgAddress || !sendTransactionAsync) {
      showToast("Faucet unavailable: USDG contract not found on current chain.");
      return;
    }
    if (isWrongNetwork) {
      showToast(`Wrong network. Please switch to ${targetChain?.name || "Robinhood"}.`);
      await switchToTargetChain();
      return;
    }
    try {
      setIsClaimingFaucet(true);
      showToast("Requesting 100 Test USDG from on-chain faucet...");
      const faucetCalldata = encodeFunctionData({
        abi: mockUSDGAbi,
        functionName: "faucet",
      });
      await sendTransactionAsync({
        to: usdgAddress,
        data: faucetCalldata,
      });
      showToast("Faucet transaction submitted! Confirming on-chain...");
      setTimeout(() => {
        refetchUsdgBalance();
        showToast("100 Test USDG received! Wallet balance updated.");
      }, 3000);
    } catch (err) {
      const errRes = formatWalletError(err);
      showToast(errRes.isCancelled ? errRes.message : `Faucet claim failed: ${errRes.message}`);
    } finally {
      setIsClaimingFaucet(false);
    }
  };

  const isFleetAllFrozen = fleetList.length > 0 && fleetList.every((m) => m.frozen);

  const totalEarned = useMemo(() => fleetList.reduce((acc, m) => acc + m.e, 0), [fleetList]);
  const totalSpent = useMemo(() => fleetList.reduce((acc, m) => acc + m.s, 0), [fleetList]);
  const totalViolations = useMemo(() => fleetList.reduce((acc, m) => acc + m.viol, 0), [fleetList]);
  const violationsList = useMemo(() => fleetList.filter((m) => m.viol > 0), [fleetList]);

  // Handle machine selection change
  const handleSelectMachine = (id: string) => {
    setSelectedMachineId(id);
    const target = fleetList.find((m) => m.id === id);
    if (target) {
      setPerTxInput(target.ptx);
      setPerDayInput(target.cap);
      setAllowInput(target.allow);
      setSweeperDestination("");
    }
  };

  // Toggle freeze on single machine
  const toggleFreezeMachine = async (id: string) => {
    if (isConnected && !isDemo) {
      if (!isAuthenticated) {
        showToast("Please Sign-In with Ethereum (SIWE) first to verify operator access.");
        const ok = await signInWithEthereum();
        if (!ok) return;
      }

      const target = fleetList.find((m) => m.id === id);
      const willFreeze = !target?.frozen;
      setFleetList((prev) => prev.map((m) => (m.id === id ? { ...m, frozen: willFreeze } : m)));

      try {
        showToast(`Preparing on-chain transaction to ${willFreeze ? "freeze" : "unfreeze"}...`);
        const { to, data } = await prepareFreezeAction({
          machineId: fullIdOf(target) as Hash,
          freeze: willFreeze,
        });
        sendTransaction({ to, data });
        showToast(`Transaction ${willFreeze ? "freeze" : "unfreeze"} sent to wallet.`);
      } catch (err) {
        const errRes = formatWalletError(err);
        showToast(
          errRes.isCancelled ? errRes.message : `Failed to send transaction: ${errRes.message}`,
        );
      }
    } else {
      if (isMainnet) {
        showToast("Please connect your wallet to execute freeze on mainnet.");
        return;
      }
      const target = fleetList.find((m) => m.id === id);
      const willFreeze = !target?.frozen;
      setFleetList((prev) => prev.map((m) => (m.id === id ? { ...m, frozen: willFreeze } : m)));
      showToast(willFreeze ? "Machine frozen (demo mode)" : "Machine unfrozen (demo mode)");
    }
  };

  // Revoke key on single machine. Honest note: MachineRegistry v1 has no
  // revoke path (setSigner rejects address(0)), so in live mode this button
  // is disabled · use freeze instead until the registry is upgraded.
  const revokeKeyMachine = (id: string) => {
    if (isConnected && !isDemo) {
      showToast(
        "On-chain revoke is not yet supported in registry v1 · use freeze to isolate the machine.",
      );
      return;
    }
    if (isMainnet) {
      showToast("Please connect your wallet to manage session keys on mainnet.");
      return;
    }
    setFleetList((prev) => prev.map((m) => (m.id === id ? { ...m, revoked: true } : m)));
    showToast("Session key revoked (demo)");
  };

  // Save policy
  const handleSavePolicy = async () => {
    if (isConnected && !isDemo) {
      if (!isAuthenticated) {
        showToast("Please Sign-In with Ethereum (SIWE) first to verify operator access.");
        const ok = await signInWithEthereum();
        if (!ok) return;
      }

      setFleetList((prev) =>
        prev.map((m) =>
          m.id === selectedMachineId
            ? {
                ...m,
                ptx: perTxInput,
                cap: perDayInput,
                allow: allowInput.slice(0, 80),
              }
            : m,
        ),
      );

      if (selectedMachineId) {
        try {
          showToast("Preparing on-chain Talos Policy update transaction...");
          const { to, data } = await preparePolicyAction({
            machineId: fullIdOf(selectedMachine) as Hash,
            maxUsdgOutPerSwap: (BigInt(perTxInput) * 1_000_000n).toString(),
            dailyUsdgOutCap: (BigInt(perDayInput) * 1_000_000n).toString(),
            enabled: true,
          });
          if (sendTransactionAsync) {
            showToast("Step 1: Updating spend caps...");
            await sendTransactionAsync({ to, data });

            // Step 2: sync the asset allowlist (one tx per asset).
            // An input of "·" means the allowlist is unknown · skip without a tx.
            const assets = allowInput
              .split(",")
              .map((s) => s.trim())
              .filter((s) => /^0x[0-9a-fA-F]{40}$/.test(s));
            if (allowInput.trim() !== "" && allowInput.trim() !== "·" && assets.length === 0) {
              showToast("Allowlist skipped: no valid 0x addresses found (format: 0x..., 0x...).");
            }
            for (const asset of assets) {
              showToast(`Allowlisting ${asset.slice(0, 10)}…`);
              const prepared = await prepareAllowlistAction({
                machineId: fullIdOf(selectedMachine) as Hash,
                asset: asset as Address,
                allowed: true,
              });
              await sendTransactionAsync({ to: prepared.to, data: prepared.data });
            }
          } else {
            sendTransaction({ to, data });
          }
          if (address) {
            const updatedLocal = getLocalFleet(address, chainId).map((m) =>
              m.id === selectedMachineId
                ? { ...m, ptx: perTxInput, cap: perDayInput, allow: allowInput.slice(0, 80) }
                : m,
            );
            saveLocalFleet(address, updatedLocal, chainId);
          }
          setFleetList((prev) =>
            prev.map((m) =>
              m.id === selectedMachineId
                ? {
                    ...m,
                    ptx: perTxInput,
                    cap: perDayInput,
                    allow: allowInput.slice(0, 80),
                  }
                : m,
            ),
          );
          showToast("Policy transaction(s) sent to wallet & updated in fleet view.");
        } catch (err) {
          const errRes = formatWalletError(err);
          showToast(
            errRes.isCancelled ? errRes.message : `Failed to send transaction: ${errRes.message}`,
          );
        }
      }
    } else {
      setFleetList((prev) =>
        prev.map((m) =>
          m.id === selectedMachineId
            ? {
                ...m,
                ptx: perTxInput,
                cap: perDayInput,
                allow: allowInput.slice(0, 80),
              }
            : m,
        ),
      );
      showToast(
        isMainnet
          ? "Policy saved locally. Connect your wallet to write on-chain."
          : "Saved in demo state. Connect live wallet to write on-chain.",
      );
    }
  };

  // Talos freeze/unfreeze entire fleet via Safety Interlock Modal
  const handleTalosClick = async () => {
    if (fleetList.length === 0) {
      showToast("No machines found in fleet to freeze.");
      return;
    }

    if (isConnected && !isDemo && !isAuthenticated) {
      showToast("Please Sign-In with Ethereum (SIWE) first to verify operator access.");
      const ok = await signInWithEthereum();
      if (!ok) return;
    }

    setShowInterlockModal(true);
    setInterlockConfirmationText("");
  };

  const executeInterlockAction = async () => {
    setShowInterlockModal(false);
    setInterlockConfirmationText("");

    if (isFleetAllFrozen) {
      if (address) {
        const updatedLocal = getLocalFleet(address, chainId).map((m) => ({ ...m, frozen: false }));
        saveLocalFleet(address, updatedLocal, chainId);
      }
      setFleetList((prev) => prev.map((m) => ({ ...m, frozen: false })));

      if (isConnected && !isDemo) {
        try {
          showToast("Preparing on-chain fleet unfreeze transaction...");
          const { to, data } = await prepareFreezeAction({ freezeFleet: false });
          sendTransaction({ to, data });
          showToast("Fleet unfreeze transaction sent to wallet.");
        } catch (err) {
          const errRes = formatWalletError(err);
          showToast(
            errRes.isCancelled ? errRes.message : `Failed to send transaction: ${errRes.message}`,
          );
        }
      } else {
        showToast(isMainnet ? "Fleet unfreeze updated locally." : "Fleet unfrozen (demo mode)");
      }
    } else {
      if (address) {
        const updatedLocal = getLocalFleet(address, chainId).map((m) => ({ ...m, frozen: true }));
        saveLocalFleet(address, updatedLocal, chainId);
      }
      setFleetList((prev) => prev.map((m) => ({ ...m, frozen: true })));

      if (isConnected && !isDemo) {
        try {
          showToast("Preparing on-chain Talos Kill Switch transaction...");
          const { to, data } = await prepareFreezeAction({ freezeFleet: true });
          sendTransaction({ to, data });
          showToast("Talos Kill Switch transaction sent to wallet!");
        } catch (err) {
          const errRes = formatWalletError(err);
          showToast(
            errRes.isCancelled ? errRes.message : `Failed to send transaction: ${errRes.message}`,
          );
        }
      } else {
        showToast(
          isMainnet
            ? "Emergency freeze executed locally."
            : "Fleet-wide emergency freeze executed (demo mode)",
        );
      }
    }
  };

  // Handle Onboard Machine submit
  const handleOnboardSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onboardAccount || !onboardSigner) {
      showToast("Account and Signer addresses are required!");
      return;
    }

    // Pre-flight 1: Validate address formatting
    if (!isAddress(onboardAccount)) {
      showToast("Invalid Machine Account address! Must be a valid 42-character 0x address.");
      return;
    }
    if (!isAddress(onboardSigner)) {
      showToast("Invalid Signer address! Must be a valid 42-character 0x address.");
      return;
    }
    if (onboardAccount.toLowerCase() === "0x0000000000000000000000000000000000000000") {
      showToast("Machine Account address cannot be the zero address.");
      return;
    }
    if (onboardSigner.toLowerCase() === "0x0000000000000000000000000000000000000000") {
      showToast("Signer address cannot be the zero address.");
      return;
    }

    // Pre-flight 2: Validate spend caps
    if (Number(onboardPtx) <= 0 || Number(onboardCap) <= 0) {
      showToast("Spend caps must be greater than zero.");
      return;
    }
    if (Number(onboardPtx) > Number(onboardCap)) {
      showToast(`Per-swap cap ($${onboardPtx}) cannot exceed daily USDG cap ($${onboardCap}).`);
      return;
    }

    if (isConnected && !isDemo) {
      if (!isAuthenticated) {
        showToast("Please Sign-In with Ethereum (SIWE) first to verify operator access.");
        const ok = await signInWithEthereum();
        if (!ok) return;
      }

      if (isWrongNetwork) {
        showToast(`Wrong network. Please switch to ${targetChain?.name || "Robinhood"}.`);
        await switchToTargetChain();
        return;
      }

      // Pre-flight 3: Check USDG balance for $2 USDG registration fee
      if (usdgRawBalance !== undefined && usdgRawBalance < 2_000_000n) {
        showToast(
          `Insufficient USDG balance. You need at least $2.00 USDG for registration fee. ${
            targetChain?.id === 46630
              ? "Please click '💧 Claim 100 Test USDG' first!"
              : "Please fund your wallet with USDG on " + (targetChain?.name || "Robinhood") + "."
          }`,
        );
        return;
      }

      // Pre-flight 4: Check on-chain if machine account is ALREADY registered
      if (publicClient && registryAddress) {
        try {
          const existingMachineId = (await publicClient.readContract({
            address: registryAddress,
            abi: machineRegistryAbi,
            functionName: "machineIdOf",
            args: [onboardAccount as Address],
          })) as Hash;

          if (
            existingMachineId &&
            existingMachineId !==
              "0x0000000000000000000000000000000000000000000000000000000000000000"
          ) {
            showToast(
              "This machine account is ALREADY registered on-chain! Each machine must have a unique account address.",
            );
            return;
          }
        } catch (readErr) {
          console.warn("Could not pre-check machineIdOf:", readErr);
        }
      }

      try {
        setIsOnboarding(true);
        showToast("Preparing on-chain machine registration transaction...");
        let safeAttestation: Hash =
          "0x0000000000000000000000000000000000000000000000000000000000000000";
        if (onboardAttestation && onboardAttestation.trim()) {
          const trimmed = onboardAttestation.trim();
          if (isHex(trimmed)) {
            safeAttestation =
              trimmed.length > 66
                ? (trimmed.slice(0, 66) as Hash)
                : padHex(trimmed as Hex, { size: 32 });
          }
        }

        const res = await prepareRegisterAction({
          account: onboardAccount as Address,
          signer: onboardSigner as Address,
          attestationHash: safeAttestation,
          maxUsdgOutPerSwap: (BigInt(onboardPtx) * 1_000_000n).toString(),
          dailyUsdgOutCap: (BigInt(onboardCap) * 1_000_000n).toString(),
        });

        // Verify whether the wallet already has enough USDG allowance for MachineRegistry
        let needsApproval = Boolean(res.approvalStep);
        if (publicClient && usdgAddress && res.to && address) {
          try {
            const currentAllowance = (await publicClient.readContract({
              address: usdgAddress,
              abi: mockUSDGAbi,
              functionName: "allowance",
              args: [address as Address, res.to],
            })) as bigint;
            if (currentAllowance >= 2_000_000n) {
              needsApproval = false;
            }
          } catch {
            // fallback to needsApproval
          }
        }

        // Pre-flight 5: Pre-simulate registerMachine if approval is already granted
        if (!needsApproval && publicClient && registryAddress && address) {
          try {
            await publicClient.simulateContract({
              account: address as Address,
              address: registryAddress,
              abi: machineRegistryAbi,
              functionName: "registerMachine",
              args: [
                onboardAccount as Address,
                onboardSigner as Address,
                safeAttestation,
                {
                  maxUsdgOutPerSwap: BigInt(onboardPtx) * 1_000_000n,
                  dailyUsdgOutCap: BigInt(onboardCap) * 1_000_000n,
                  enabled: true,
                },
              ],
            });
          } catch (simErr: unknown) {
            const msg = simErr instanceof Error ? simErr.message : String(simErr);
            if (msg.includes("AccountAlreadyRegistered")) {
              showToast("Pre-flight check: This machine account is ALREADY registered on-chain.");
            } else if (msg.includes("InvalidPolicy")) {
              showToast("Pre-flight check: Invalid Talos policy limits.");
            } else if (
              msg.includes("transfer") ||
              msg.includes("Insufficient") ||
              msg.includes("balance")
            ) {
              showToast(
                `Pre-flight check: Insufficient USDG for registration fee ($2 USDG). ${
                  targetChain?.id === 46630 ? "Claim faucet first." : "Please fund USDG first."
                }`,
              );
            } else {
              showToast(`Pre-flight check: Transaction would fail on-chain. (${msg.slice(0, 80)})`);
            }
            setIsOnboarding(false);
            return;
          }
        }

        if (needsApproval && res.approvalStep && sendTransactionAsync) {
          showToast("Step 1/2: Approving $2 USDG registration fee...");
          const approveTxHash = await sendTransactionAsync({
            to: res.approvalStep.to,
            data: res.approvalStep.data,
          });
          showToast("Waiting for USDG approval confirmation on-chain...");
          if (publicClient) {
            await publicClient.waitForTransactionReceipt({ hash: approveTxHash });
          }
          showToast("Step 2/2: Registering machine to MachineRegistry...");
          const regTxHash = await sendTransactionAsync({ to: res.to, data: res.data });
          if (publicClient) {
            showToast("Confirming machine registration on-chain...");
            await publicClient.waitForTransactionReceipt({ hash: regTxHash });
          }
        } else if (sendTransactionAsync) {
          showToast("USDG allowance verified. Registering machine to MachineRegistry...");
          const regTxHash = await sendTransactionAsync({ to: res.to, data: res.data });
          if (publicClient) {
            showToast("Confirming machine registration on-chain...");
            await publicClient.waitForTransactionReceipt({ hash: regTxHash });
          }
        } else {
          sendTransaction({ to: res.to, data: res.data });
        }

        refetchUsdgBalance();

        const fullMachineId =
          address && onboardAccount
            ? computeMachineId(address as Address, onboardAccount as Address)
            : undefined;

        const newMachine: Machine = {
          id: `MAC-${onboardAccount.slice(2, 6).toUpperCase()}-${onboardAccount.slice(-4).toUpperCase()}`,
          fullId: fullMachineId,
          type: "Autonomous Node",
          tier: "Bronze",
          lat: 37.77,
          lon: -122.42,
          e: 0,
          s: 0,
          days: 1,
          viol: 0,
          ptx: Number(onboardPtx),
          cap: Number(onboardCap),
          used: 0,
          allow: "USDG, WETH",
          frozen: false,
          revoked: false,
          addr: onboardAccount,
          pk: onboardSigner,
          att: onboardAttestation || null,
          peaq: null,
          fleet: true,
          tx: [],
        };

        if (address) {
          const currentLocal = getLocalFleet(address, chainId);
          const updatedLocal = [
            newMachine,
            ...currentLocal.filter((m) => m.addr?.toLowerCase() !== onboardAccount.toLowerCase()),
          ];
          saveLocalFleet(address, updatedLocal, chainId);
        }

        setFleetList((prev) => [
          newMachine,
          ...prev.filter((m) => m.addr?.toLowerCase() !== onboardAccount.toLowerCase()),
        ]);
        setSelectedMachineId(newMachine.id);

        showToast("Machine registered on-chain & added to fleet successfully!");
        setShowOnboardForm(false);
        setOnboardAccount("");
        setOnboardSigner("");
        setOnboardAttestation("");
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Error";
        const isBalanceErr =
          msg.toLowerCase().includes("insufficient") ||
          msg.toLowerCase().includes("transferfrom") ||
          msg.toLowerCase().includes("gas");
        if (isBalanceErr) {
          showToast(
            `Registration fee requirement failed ($2 USDG). ${
              targetChain.id === 46630
                ? "Click '[ 💧 Claim 100 Test USDG ]' in the form to get testnet tokens immediately."
                : "Please ensure your operator wallet holds at least $2 USDG."
            }`,
          );
        } else {
          const errRes = formatWalletError(err);
          showToast(errRes.isCancelled ? errRes.message : `Registration failed: ${errRes.message}`);
        }
      } finally {
        setIsOnboarding(false);
      }
    } else {
      if (isMainnet) {
        showToast("Please connect your wallet to register a machine on mainnet.");
        return;
      }
      // Demo mode optimistic add
      const newMachine: Machine = {
        id: `MAC-${Math.floor(1000 + Math.random() * 9000)}`,
        type: "Autonomous Node",
        tier: "Bronze",
        lat: 37.77,
        lon: -122.42,
        e: 0,
        s: 0,
        days: 1,
        viol: 0,
        ptx: Number(onboardPtx),
        cap: Number(onboardCap),
        used: 0,
        allow: "USDG, WETH",
        frozen: false,
        revoked: false,
        addr: onboardAccount,
        pk: onboardSigner,
        att: onboardAttestation || null,
        peaq: null,
        fleet: true,
        tx: [],
      };
      setFleetList((prev) => [newMachine, ...prev]);
      showToast("New machine registered to fleet successfully (demo)!");
      setShowOnboardForm(false);
      setOnboardAccount("");
      setOnboardSigner("");
      setOnboardAttestation("");
    }
  };

  // Generate and download CSV
  const handleDownloadCsv = () => {
    const rows = [
      ["id", "type", "tier", "earned_usdg", "spent_usdg", "used_today", "daily_cap", "status"],
      ...fleetList.map((m) => [
        m.id,
        m.type,
        m.tier,
        m.e,
        m.s,
        m.used,
        m.cap,
        m.revoked ? "revoked" : m.frozen ? "frozen" : "active",
      ]),
    ];

    const csvContent = rows
      .map((r) =>
        r
          .map((c) => {
            let s = String(c);
            if (/^[=+\-@]/.test(s)) s = "'" + s;
            return `"${s.replace(/"/g, '""')}"`;
          })
          .join(","),
      )
      .join("\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "heph-fleet.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const currentPolicyIdx = fleetList.findIndex((m) => m.id === selectedMachineId);
  const prevPolicyMachine =
    currentPolicyIdx > 0 ? fleetList[currentPolicyIdx - 1] : fleetList[fleetList.length - 1];
  const nextPolicyMachine =
    currentPolicyIdx < fleetList.length - 1 ? fleetList[currentPolicyIdx + 1] : fleetList[0];

  return (
    <main id="v-fleet" className="view on">
      {toastMsg && <div className="toast">{toastMsg}</div>}

      <div className="wrap page">
        <span className="cap">FLEET PRO · $99 / FLEET / MONTH · OPERATOR DASHBOARD</span>
        <h2>
          Fleet <span className="hot">Pro</span>
        </h2>

        {!isConnected ? (
          <div className="card" style={{ maxWidth: "540px", marginTop: "24px" }}>
            <b>Operator access</b>
            <p style={{ marginTop: "8px", color: "var(--mut)" }}>
              Connect your Web3 browser wallet (MetaMask, Rabby) to manage fleet keys, spend
              policies, and execute Talos kill switch on {targetChain?.name || activeChain.name}.
            </p>
            <div style={{ display: "flex", gap: "10px", marginTop: "16px", flexWrap: "wrap" }}>
              <button type="button" className="btn hot" onClick={connectWallet}>
                Connect Browser Wallet
              </button>
              {!isMainnet && (
                <button type="button" className="btn ghost" onClick={connectDemo}>
                  Demo Preview Mode
                </button>
              )}
            </div>
          </div>
        ) : (
          <div id="fl" style={{ marginTop: "24px" }}>
            {/* SIWE Banner if connected with real Web3 wallet but not authenticated yet */}
            {!isAuthenticated && !isDemo && (
              <div
                className="card"
                style={{
                  marginBottom: "20px",
                  borderColor: "var(--hot)",
                  backgroundColor: "rgba(255, 90, 31, 0.05)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "12px",
                  }}
                >
                  <div>
                    <b style={{ color: "var(--hot)" }}>
                      SIWE Sign-In Required for Operator Session
                    </b>
                    <p style={{ marginTop: "4px", fontSize: "13px", color: "var(--mut)" }}>
                      Sign an EIP-4361 authentication message to establish an authorized session
                      with the HEPH backend.
                    </p>
                    {authError && (
                      <p style={{ color: "#FF6B6B", fontSize: "12px", marginTop: "4px" }}>
                        {authError}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn hot"
                    disabled={isAuthenticating}
                    onClick={() => {
                      void signInWithEthereum();
                    }}
                  >
                    {isAuthenticating ? "Signing..." : "Sign-In with Ethereum"}
                  </button>
                </div>
              </div>
            )}

            {/* Unified Industrial Terminal Status Strip */}
            <div className="terminal-status-strip hardware-boot stagger-1">
              <div className="terminal-status-left">
                <span
                  className={`terminal-led ${
                    isDemo && !isMainnet
                      ? "demo"
                      : isAuthenticated
                        ? "active"
                        : isConnected
                          ? "warning"
                          : isMainnet
                            ? "warning"
                            : "demo"
                  }`}
                />
                <span style={{ color: "var(--ink)", fontWeight: 700 }}>
                  {isMainnet
                    ? activeChain.name.toUpperCase()
                    : DATA_SOURCE === "api"
                      ? (targetChain?.name || activeChain.name).toUpperCase()
                      : "SAMPLE DATA SIMULATION"}
                </span>
                <span className="terminal-divider">/</span>
                <span
                  style={{
                    color:
                      isDemo && !isMainnet
                        ? "var(--mut)"
                        : isAuthenticated
                          ? "var(--hot)"
                          : "#eab308",
                  }}
                >
                  {isMainnet
                    ? isAuthenticated
                      ? "AUTHENTICATED OPERATOR"
                      : isConnected
                        ? "PENDING SIGN-IN"
                        : "DISCONNECTED"
                    : isDemo
                      ? "PREVIEW MODE"
                      : isAuthenticated
                        ? "AUTHENTICATED OPERATOR"
                        : "PENDING SIGN-IN"}
                </span>
                <span className="terminal-divider">/</span>
                <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                  <span style={{ color: "var(--mut)" }}>FLEET WORKSTATION</span>
                  <span className="live-waveform" title="Live WebSocket / RPC Heartbeat">
                    <span className="live-waveform-bar" />
                    <span className="live-waveform-bar" />
                    <span className="live-waveform-bar" />
                    <span className="live-waveform-bar" />
                  </span>
                </div>
              </div>
              <div className="terminal-status-right">
                <span style={{ color: "var(--mut)" }}>
                  OPERATOR:{" "}
                  <span style={{ color: "var(--ink)", fontFamily: "var(--m)" }}>
                    {address
                      ? `${address.slice(0, 6)}…${address.slice(-4)}`
                      : isMainnet
                        ? "DISCONNECTED"
                        : isDemo
                          ? "0x7a3f…c91e"
                          : "NOT CONNECTED"}
                  </span>
                </span>
                {isConnected && !isDemo && !isAuthenticated && (
                  <button
                    type="button"
                    className="pill"
                    style={{
                      fontSize: "10px",
                      padding: "2px 8px",
                      borderColor: "var(--hot)",
                      color: "var(--hot)",
                    }}
                    onClick={() => {
                      void signInWithEthereum();
                    }}
                  >
                    Sign-In (SIWE)
                  </button>
                )}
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

            {/* Talos Safety Interlock / Industrial Emergency Stop Panel */}
            <div
              className={`estop-panel hardware-boot stagger-2 ${isFleetAllFrozen ? "is-frozen" : ""}`}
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
                  disabled={isTxPending || fleetList.length === 0}
                  onClick={handleTalosClick}
                  title={
                    isFleetAllFrozen
                      ? "Click to open Disarm / Unfreeze confirmation"
                      : "Click to open Emergency Stop confirmation"
                  }
                >
                  <div className="estop-btn-core">{isFleetAllFrozen ? "LOCKED" : "E-STOP"}</div>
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
                        ? "TALOS INTERLOCK ENGAGED · FLEET IS FROZEN"
                        : "TALOS SAFETY INTERLOCK · SYSTEM ARMED"}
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
                      ? "All swaps blocked by Uniswap v4 Hook. Press button to open disarm & unfreeze protocol."
                      : `Emergency kill switch covers all ${fleetList.length} machines. Press button to initiate emergency freeze.`}
                  </p>
                </div>
              </div>
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <button
                  type="button"
                  className="btn"
                  style={{
                    background: isFleetAllFrozen ? "#eab308" : "var(--hot)",
                    color: isFleetAllFrozen ? "#050505" : "#EDE8DF",
                    border: `1px solid ${isFleetAllFrozen ? "#ca8a04" : "var(--hot)"}`,
                    fontSize: "12px",
                    fontWeight: 800,
                    letterSpacing: "0.06em",
                    fontFamily: "var(--m)",
                    padding: "10px 18px",
                    boxShadow: isFleetAllFrozen
                      ? "0 0 16px rgba(234, 179, 8, 0.3)"
                      : "0 0 16px rgba(255, 90, 31, 0.35)",
                  }}
                  disabled={isTxPending || fleetList.length === 0}
                  onClick={handleTalosClick}
                >
                  {isTxPending
                    ? "TRANSACTING..."
                    : isFleetAllFrozen
                      ? "DISARM FLEET"
                      : "ENGAGE KILL SWITCH"}
                </button>
              </div>
            </div>

            {/* Frozen Notice Card */}
            {isFleetAllFrozen && (
              <div
                className="card bad hardware-boot stagger-2"
                style={{ marginBottom: "16px", marginTop: "16px" }}
              >
                <b>Fleet frozen</b>
                <p>Every swap is blocked by the hook until you unfreeze.</p>
              </div>
            )}

            {/* Fleet Stats */}
            <div className="stats hardware-boot stagger-3" style={{ marginTop: "16px" }}>
              <div>
                <span className="cap">MACHINES</span>
                <b>
                  <AnimatedNumber
                    value={
                      apiFleetSummary?.fleet && apiFleetSummary.fleet.totalMachines > 0
                        ? apiFleetSummary.fleet.totalMachines
                        : fleetList.length
                    }
                  />
                </b>
              </div>
              <div>
                <span className="cap">EARNED USDG</span>
                <b>
                  $
                  <AnimatedNumber
                    value={
                      apiFleetSummary?.volume
                        ? Math.round(Number(apiFleetSummary.volume.totalUsdgOut || 0) / 1_000_000)
                        : totalEarned
                    }
                  />
                </b>
                {!apiFleetSummary?.volume && isDemo && (
                  <span className="cap" style={{ display: "block" }}>
                    sample sum
                  </span>
                )}
              </div>
              <div>
                <span className="cap">SPENT USDG</span>
                <b>
                  $<AnimatedNumber value={totalSpent} />
                </b>
              </div>
              <div>
                <span className="cap">VIOLATIONS</span>
                <b className={totalViolations > 0 ? "bad" : ""}>
                  <AnimatedNumber value={totalViolations} />
                </b>
              </div>
            </div>

            {/* Section Header & Onboard Button */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginTop: "24px",
                marginBottom: "12px",
                flexWrap: "wrap",
                gap: "12px",
              }}
            >
              <div className="cap">FLEET MACHINES & ON-CHAIN STATUS</div>
              <button
                type="button"
                className="btn"
                style={{ fontSize: "12px", padding: "6px 14px" }}
                onClick={() => {
                  if (isConnected && !isDemo && !isAuthenticated) {
                    showToast("Please Sign-In with Ethereum (SIWE) first.");
                    signInWithEthereum();
                    return;
                  }
                  setShowOnboardForm(!showOnboardForm);
                }}
              >
                {showOnboardForm ? "✕ Close Form" : "+ Onboard Machine"}
              </button>
            </div>

            {/* Onboarding Form Card */}
            {showOnboardForm && (
              <div
                className="card"
                style={{ marginTop: "8px", marginBottom: "20px", borderColor: "var(--hot)" }}
              >
                <div className="cap" style={{ color: "var(--hot)" }}>
                  + ONBOARD HARDWARE MACHINE (MACHINE REGISTRY)
                </div>
                <p style={{ marginTop: "4px", color: "var(--mut)", fontSize: "13px" }}>
                  Register Machine Account (ERC-4337) and hardware session key from Secure Element /
                  TPM to MachineRegistry smart contract.
                </p>
                {isConnected && !isDemo && (
                  <div
                    style={{
                      marginTop: "12px",
                      padding: "12px 14px",
                      background: "rgba(255, 90, 31, 0.06)",
                      border: "1px solid rgba(255, 90, 31, 0.25)",
                      fontSize: "12px",
                      lineHeight: "1.5",
                      color: "var(--ink)",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "8px",
                        marginBottom: "10px",
                      }}
                    >
                      <div>
                        <span
                          style={{ color: "var(--hot)", fontWeight: 700, letterSpacing: "0.04em" }}
                        >
                          REGISTRATION FEE:
                        </span>{" "}
                        MachineRegistry requires a <strong>$2.00 USDG</strong> protocol fee (Step 1:
                        Approve USDG, Step 2: Register).
                      </div>
                      <div
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "8px",
                          background: "var(--bg-panel)",
                          padding: "4px 10px",
                          border: "1px solid var(--ln)",
                          fontFamily: "var(--mono)",
                          fontSize: "12px",
                        }}
                      >
                        <span style={{ color: "var(--mut)", fontSize: "11px" }}>WALLET USDG:</span>
                        <strong style={{ color: usdgBalance >= 2 ? "var(--ink)" : "var(--hot)" }}>
                          {isUsdgBalanceLoading ? "Fetching..." : `$${usdgBalance.toFixed(2)} USDG`}
                        </strong>
                        {usdgBalance >= 2 ? (
                          <span style={{ color: "#22c55e", fontWeight: 700 }}>✓ SUFFICIENT</span>
                        ) : (
                          <span style={{ color: "var(--hot)", fontWeight: 700 }}>
                            ! INSUFFICIENT
                          </span>
                        )}
                      </div>
                    </div>

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: "10px",
                        paddingTop: "8px",
                        borderTop: "1px solid rgba(255, 90, 31, 0.15)",
                      }}
                    >
                      <div style={{ color: "var(--mut)", fontSize: "11px", maxWidth: "420px" }}>
                        {targetChain.id === 46630 ? (
                          usdgBalance >= 2 ? (
                            <span>
                              Your wallet has sufficient testnet USDG. Claim more tokens anytime for
                              paymaster gas deposits or additional nodes.
                            </span>
                          ) : (
                            <span style={{ color: "var(--hot)" }}>
                              You need at least $2.00 USDG to register a machine on-chain. Claim
                              free testnet tokens from the faucet below:
                            </span>
                          )
                        ) : usdgBalance >= 2 ? (
                          <span>
                            Your wallet has sufficient USDG balance to cover on-chain machine
                            registration.
                          </span>
                        ) : (
                          <span style={{ color: "var(--hot)" }}>
                            You need at least $2.00 USDG to register a machine on{" "}
                            {targetChain?.name || "Robinhood"}.
                          </span>
                        )}
                      </div>
                      {targetChain.id === 46630 && usdgAddress && (
                        <button
                          type="button"
                          className="btn hot"
                          onClick={handleClaimFaucet}
                          disabled={isClaimingFaucet || isTxPending}
                          style={{
                            fontSize: "12px",
                            padding: "6px 14px",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "6px",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {isClaimingFaucet
                            ? "💧 Claiming 100 USDG..."
                            : "💧 Claim 100 Test USDG (Faucet)"}
                        </button>
                      )}
                    </div>
                  </div>
                )}
                <form
                  onSubmit={handleOnboardSubmit}
                  style={{
                    marginTop: "16px",
                    display: "flex",
                    flexDirection: "column",
                    gap: "12px",
                  }}
                >
                  <label className="field">
                    Machine Account Address (ERC-4337 Smart Account) *
                    <input
                      type="text"
                      placeholder="0x..."
                      required
                      value={onboardAccount}
                      onChange={(e) => setOnboardAccount(e.target.value.trim())}
                    />
                  </label>
                  <label className="field">
                    Hardware Session Key / Signer Address *
                    <input
                      type="text"
                      placeholder="0x..."
                      required
                      value={onboardSigner}
                      onChange={(e) => setOnboardSigner(e.target.value.trim())}
                    />
                  </label>
                  <label className="field">
                    Hardware Attestation Hash (TPM PCR quote bytes32 — Optional)
                    <input
                      type="text"
                      placeholder="0x0000... (Optional, leave blank if no hardware attestation quote)"
                      value={onboardAttestation}
                      onChange={(e) => setOnboardAttestation(e.target.value.trim())}
                    />
                  </label>
                  <div className="fleet-grid-2col">
                    <label className="field">
                      Per-Swap Cap (USDG)
                      <input
                        type="number"
                        min="1"
                        value={onboardPtx}
                        onChange={(e) => setOnboardPtx(Number(e.target.value))}
                      />
                    </label>
                    <label className="field">
                      Daily Spend Cap (USDG)
                      <input
                        type="number"
                        min="1"
                        value={onboardCap}
                        onChange={(e) => setOnboardCap(Number(e.target.value))}
                      />
                    </label>
                  </div>
                  {Number(onboardPtx) > Number(onboardCap) && (
                    <div style={{ color: "var(--hot)", fontSize: "11px", marginTop: "-4px" }}>
                      ⚠️ Per-swap limit (${onboardPtx}) cannot exceed daily USDG cap (${onboardCap}
                      ).
                    </div>
                  )}
                  <div className="fleet-form-actions">
                    <button
                      type="submit"
                      className="btn"
                      disabled={
                        isOnboarding ||
                        isTxPending ||
                        Number(onboardPtx) > Number(onboardCap) ||
                        (isConnected && !isDemo && usdgBalance < 2)
                      }
                    >
                      {isOnboarding
                        ? "Preparing Transaction..."
                        : !isAuthenticated && !isDemo
                          ? "Sign-In with Ethereum First"
                          : isConnected && !isDemo && usdgBalance < 2
                            ? targetChain?.id === 46630
                              ? "Claim $2 USDG Faucet First"
                              : "Insufficient USDG Balance"
                            : isConnected && !isDemo
                              ? "Sign & Register On-Chain"
                              : isMainnet
                                ? "Connect Wallet to Register"
                                : "Register Machine (Demo)"}
                    </button>
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() => setShowOnboardForm(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* Machines Table or Empty State */}
            {isFleetLoading ? (
              <div
                className="card"
                style={{ marginTop: "16px", textAlign: "center", padding: "28px" }}
              >
                <span className="cap">LOADING FLEET DATA FROM CHAIN…</span>
              </div>
            ) : fleetList.length === 0 ? (
              <div
                className="card"
                style={{ marginTop: "16px", textAlign: "center", padding: "32px 16px" }}
              >
                <b style={{ display: "block", marginBottom: "8px" }}>
                  {DATA_SOURCE === "api"
                    ? "No On-Chain Machines Registered Yet"
                    : "Fleet Is Currently Empty"}
                </b>
                <p
                  style={{
                    color: "var(--mut)",
                    fontSize: "13px",
                    maxWidth: "500px",
                    margin: "0 auto 16px",
                  }}
                >
                  {DATA_SOURCE === "api"
                    ? `This operator fleet has no active Machine Accounts on ${targetChain?.name || "Robinhood"} yet. Click '+ Onboard Machine' above to register your first hardware device.`
                    : "No machines registered in the fleet currently."}
                </p>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    if (isConnected && !isDemo && !isAuthenticated) {
                      showToast("Please Sign-In with Ethereum (SIWE) first.");
                      signInWithEthereum();
                      return;
                    }
                    setShowOnboardForm(true);
                  }}
                >
                  + Onboard First Machine
                </button>
              </div>
            ) : (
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
                    marginBottom: "8px",
                  }}
                >
                  <div style={{ flex: 1, minWidth: "220px", maxWidth: "340px" }}>
                    <input
                      type="text"
                      placeholder="Search machine ID or model..."
                      value={machineSearch}
                      onChange={(e) => {
                        setMachineSearch(e.target.value);
                        setCurrentPage(1);
                      }}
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
                      onClick={() => {
                        setMachineStatusFilter("all");
                        setCurrentPage(1);
                      }}
                    >
                      All ({fleetList.length})
                    </button>
                    <button
                      type="button"
                      className="pill"
                      style={{ fontSize: "11px", padding: "4px 10px" }}
                      aria-pressed={machineStatusFilter === "active"}
                      onClick={() => {
                        setMachineStatusFilter("active");
                        setCurrentPage(1);
                      }}
                    >
                      Active ({fleetList.filter((m) => !m.frozen && !m.revoked).length})
                    </button>
                    <button
                      type="button"
                      className="pill"
                      style={{ fontSize: "11px", padding: "4px 10px" }}
                      aria-pressed={machineStatusFilter === "frozen"}
                      onClick={() => {
                        setMachineStatusFilter("frozen");
                        setCurrentPage(1);
                      }}
                    >
                      Frozen ({fleetList.filter((m) => m.frozen).length})
                    </button>
                  </div>
                </div>

                <div
                  className="card hardware-boot stagger-4"
                  style={{
                    marginTop: "12px",
                    padding: 0,
                    overflow: "hidden",
                    display: "flex",
                    flexDirection: "column",
                  }}
                >
                  {/* Table Scroll Container: Displays Full Without a Vertical Scrollbar */}
                  <div
                    className="tbltop"
                    style={{
                      width: "100%",
                      minHeight: "520px",
                      overflowX: "auto",
                      WebkitOverflowScrolling: "touch",
                      position: "relative",
                    }}
                  >
                    <table
                      className="tbl"
                      style={{
                        width: "100%",
                        minWidth: "680px",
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
                              whiteSpace: "nowrap",
                              fontFamily: "var(--m)",
                              fontSize: "11px",
                              letterSpacing: "0.06em",
                              textTransform: "uppercase",
                              color: "var(--dim)",
                            }}
                          >
                            Machine
                          </th>
                          <th
                            style={{
                              position: "sticky",
                              top: 0,
                              background: "var(--bg-card)",
                              zIndex: 10,
                              padding: "14px 16px",
                              borderBottom: "1px solid var(--ln)",
                              whiteSpace: "nowrap",
                              fontFamily: "var(--m)",
                              fontSize: "11px",
                              letterSpacing: "0.06em",
                              textTransform: "uppercase",
                              color: "var(--dim)",
                            }}
                          >
                            Tier
                          </th>
                          <th
                            style={{
                              position: "sticky",
                              top: 0,
                              background: "var(--bg-card)",
                              zIndex: 10,
                              padding: "14px 16px",
                              borderBottom: "1px solid var(--ln)",
                              whiteSpace: "nowrap",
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
                              whiteSpace: "nowrap",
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
                              whiteSpace: "nowrap",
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
                              textAlign: "right",
                              whiteSpace: "nowrap",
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
                        {paginatedFleet.length === 0 ? (
                          <tr>
                            <td
                              colSpan={6}
                              style={{
                                textAlign: "center",
                                padding: "64px 16px",
                                color: "var(--mut)",
                              }}
                            >
                              No machines match the active search or status filter.
                            </td>
                          </tr>
                        ) : (
                          paginatedFleet.map((m) => {
                            const spendPct = Math.min(
                              100,
                              Math.round(((m.used || 0) / (m.cap || 1)) * 100),
                            );
                            const tierColor =
                              m.tier.toUpperCase() === "GOLD"
                                ? "#ffd166"
                                : m.tier.toUpperCase() === "SILVER"
                                  ? "#a9c3d4"
                                  : "#d79763";
                            const tierBg =
                              m.tier.toUpperCase() === "GOLD"
                                ? "rgba(255, 209, 102, 0.12)"
                                : m.tier.toUpperCase() === "SILVER"
                                  ? "rgba(169, 195, 212, 0.1)"
                                  : "rgba(215, 151, 99, 0.1)";

                            return (
                              <tr key={m.id} style={{ borderBottom: "1px solid var(--ln)" }}>
                                <td style={{ padding: "14px 16px" }}>
                                  <Link
                                    href={`/passport?id=${encodeURIComponent(m.id)}`}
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
                                    <span>{m.id}</span>
                                    <span style={{ color: "var(--hot)", fontSize: "11px" }}>↗</span>
                                  </Link>
                                  <div
                                    style={{
                                      fontSize: "10px",
                                      color: "var(--mut)",
                                      marginTop: "2px",
                                      letterSpacing: "0.04em",
                                      textTransform: "uppercase",
                                    }}
                                  >
                                    {m.type}
                                  </div>
                                </td>
                                <td style={{ padding: "14px 16px" }}>
                                  <span
                                    style={{
                                      fontSize: "10px",
                                      fontWeight: 800,
                                      padding: "3px 8px",
                                      border: `1px solid ${tierColor}`,
                                      color: tierColor,
                                      background: tierBg,
                                      letterSpacing: "0.06em",
                                      display: "inline-block",
                                    }}
                                  >
                                    {m.tier.toUpperCase()}
                                  </span>
                                </td>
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
                                    {(m.e - m.s).toLocaleString("en-US")}
                                  </span>{" "}
                                  <span
                                    style={{
                                      fontSize: "11px",
                                      color: "var(--dim)",
                                      fontWeight: 600,
                                    }}
                                  >
                                    USDG
                                  </span>
                                </td>
                                <td style={{ padding: "14px 16px" }}>
                                  <div style={{ minWidth: "110px", maxWidth: "150px" }}>
                                    <div
                                      style={{
                                        display: "flex",
                                        justifyContent: "space-between",
                                        fontSize: "11px",
                                        fontVariantNumeric: "tabular-nums",
                                        marginBottom: "5px",
                                      }}
                                    >
                                      <span
                                        style={{
                                          fontWeight: 700,
                                          color: "var(--ink)",
                                          fontFamily: "var(--m)",
                                        }}
                                      >
                                        ${m.used}
                                      </span>
                                      <span style={{ color: "var(--dim)", fontSize: "11px" }}>
                                        / ${m.cap}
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
                                          background: spendPct >= 90 ? "var(--bad)" : "var(--hot)",
                                          borderRadius: "2px",
                                          transition: "width 0.3s ease",
                                        }}
                                      />
                                    </div>
                                  </div>
                                </td>
                                <td style={{ padding: "14px 16px" }}>
                                  {m.revoked ? (
                                    <span className="badge bad">REVOKED</span>
                                  ) : m.frozen ? (
                                    <span className="badge warn">FROZEN</span>
                                  ) : (
                                    <span className="badge ok">ACTIVE</span>
                                  )}
                                </td>
                                <td
                                  style={{
                                    padding: "14px 16px",
                                    textAlign: "right",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  <div
                                    style={{
                                      display: "inline-flex",
                                      gap: "8px",
                                      justifyContent: "flex-end",
                                    }}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => toggleFreezeMachine(m.id)}
                                      style={{
                                        border: m.frozen
                                          ? "1px solid var(--hot)"
                                          : "1px solid rgba(255, 90, 31, 0.5)",
                                        background: m.frozen
                                          ? "var(--hot)"
                                          : "rgba(255, 90, 31, 0.06)",
                                        color: m.frozen ? "#050505" : "var(--hot)",
                                        fontWeight: 700,
                                        fontSize: "11px",
                                        height: "28px",
                                        padding: "0 10px",
                                        cursor: "pointer",
                                        borderRadius: "3px",
                                        textTransform: "uppercase",
                                        letterSpacing: "0.04em",
                                        transition: "all 0.15s ease",
                                      }}
                                    >
                                      {m.frozen ? "Unfreeze" : "Freeze"}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => revokeKeyMachine(m.id)}
                                      style={{
                                        border: "1px solid var(--ln-strong)",
                                        background: "transparent",
                                        color: "var(--dim)",
                                        fontWeight: 600,
                                        fontSize: "11px",
                                        height: "28px",
                                        padding: "0 10px",
                                        cursor: "pointer",
                                        borderRadius: "3px",
                                        textTransform: "uppercase",
                                        letterSpacing: "0.04em",
                                        transition: "all 0.15s ease",
                                      }}
                                    >
                                      Revoke key
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Integrated Table Footer: Clear Pagination, Not Clipped */}
                  <div className="fleet-pagination-bar">
                    <span style={{ color: "var(--ink)", fontWeight: 500 }}>
                      Showing{" "}
                      <strong style={{ color: "var(--hot)", fontWeight: 700 }}>
                        {filteredFleet.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}–
                        {Math.min(currentPage * pageSize, filteredFleet.length)}
                      </strong>{" "}
                      of{" "}
                      <strong style={{ color: "var(--ink)", fontWeight: 700 }}>
                        {filteredFleet.length}
                      </strong>{" "}
                      devices
                    </span>
                    <div className="fleet-pagination-nav">
                      <button
                        type="button"
                        className="fleet-pagination-btn"
                        disabled={currentPage <= 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      >
                        ← Prev
                      </button>
                      <span className="fleet-pagination-indicator">
                        {currentPage} / {totalPages}
                      </span>
                      <button
                        type="button"
                        className="fleet-pagination-btn"
                        disabled={currentPage >= totalPages}
                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      >
                        Next →
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* Section Header & Subtitle */}
            <div
              className="hardware-boot stagger-5"
              style={{ marginTop: "40px", marginBottom: "16px" }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "baseline",
                  flexWrap: "wrap",
                  gap: "8px",
                }}
              >
                <div>
                  <span
                    className="cap"
                    style={{ letterSpacing: "0.08em", fontSize: "14px", color: "var(--ink)" }}
                  >
                    FLEET CONTROLS &amp; OPERATIONS
                  </span>
                  <div style={{ fontSize: "12px", color: "var(--mut)", marginTop: "4px" }}>
                    On-chain spend policy enforcement, automated treasury sweeps, compliance audits,
                    and billing.
                  </div>
                </div>
              </div>
            </div>

            {/* TIER 1: CORE ON-CHAIN ENGINES (2 Columns: Spend Policy + SurplusSweeper) */}
            <div className="fleet-grid-tier1 hardware-boot stagger-5">
              {/* Spend Policy Editor */}
              <div
                className="card fleet-policy-card"
                style={{
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                }}
              >
                <div>
                  <div className="fleet-policy-header">
                    <div className="cap fleet-policy-title">
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="var(--hot)"
                        strokeWidth="2"
                        strokeLinecap="round"
                        style={{ display: "inline-block", flexShrink: 0 }}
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
                      <span>SPEND POLICY ENGINE</span>
                    </div>

                    <div className="fleet-policy-badges">
                      {selectedMachine && (
                        <>
                          <span
                            className="fleet-policy-status-pill"
                            style={{
                              color: selectedMachine.frozen ? "var(--bad)" : "var(--ok)",
                              borderColor: selectedMachine.frozen
                                ? "rgba(239, 68, 68, 0.4)"
                                : "rgba(34, 197, 94, 0.4)",
                            }}
                          >
                            {selectedMachine.frozen ? "● FROZEN" : "● UNLOCKED"}
                          </span>
                          <span
                            className="fleet-policy-tier-pill"
                            style={{
                              color:
                                selectedMachine.tier === "Gold"
                                  ? "#FFC266"
                                  : selectedMachine.tier === "Silver"
                                    ? "#CBD0D8"
                                    : "#D79763",
                            }}
                          >
                            {selectedMachine.tier?.toUpperCase() || "BRONZE"}
                          </span>
                        </>
                      )}
                      {selectedMachineId && (
                        <span className="fleet-policy-target-pill">{selectedMachineId}</span>
                      )}
                    </div>
                  </div>

                  <p
                    style={{
                      fontSize: "12px",
                      lineHeight: "1.5",
                      marginBottom: "14px",
                      color: "var(--mut)",
                    }}
                  >
                    Configure per-transaction and daily USDG limits enforced directly on-chain by{" "}
                    <code style={{ color: "var(--ink)", fontSize: "11px" }}>HephHook</code>.
                  </p>

                  <div
                    className="fleet-policy-target-control"
                    ref={policyDropdownRef}
                    style={{ marginBottom: "14px" }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: "6px",
                      }}
                    >
                      <span
                        style={{
                          font: "700 11px var(--m)",
                          color: "var(--dim)",
                          letterSpacing: "0.06em",
                        }}
                      >
                        TARGET MACHINE UNIT
                      </span>
                      {fleetList.length > 0 && (
                        <span
                          style={{ fontSize: "10px", color: "var(--mut)", fontFamily: "var(--m)" }}
                        >
                          [ {currentPolicyIdx >= 0 ? currentPolicyIdx + 1 : 1} OF {fleetList.length}{" "}
                          ]
                        </span>
                      )}
                    </div>

                    <div className="fleet-policy-nav-box">
                      <button
                        type="button"
                        className="fleet-policy-nav-arrow"
                        title="Select previous machine"
                        aria-label="Previous machine unit"
                        disabled={fleetList.length <= 1}
                        onClick={() => {
                          if (prevPolicyMachine) handleSelectMachine(prevPolicyMachine.id);
                        }}
                      >
                        ◀
                      </button>

                      <div className="fleet-policy-custom-select-wrap">
                        <button
                          type="button"
                          className={`fleet-policy-custom-trigger ${policyDropdownOpen ? "is-open" : ""}`}
                          onClick={() => setPolicyDropdownOpen((prev) => !prev)}
                          disabled={fleetList.length === 0}
                          aria-haspopup="listbox"
                          aria-expanded={policyDropdownOpen}
                        >
                          {selectedMachine ? (
                            <div className="fleet-policy-trigger-content">
                              <span className="fleet-policy-trigger-id">
                                <span
                                  className="fleet-policy-trigger-dot"
                                  style={{
                                    background: selectedMachine.frozen ? "var(--bad)" : "var(--ok)",
                                    boxShadow: selectedMachine.frozen
                                      ? "0 0 6px var(--bad)"
                                      : "0 0 6px var(--ok)",
                                  }}
                                />
                                {selectedMachine.id}
                              </span>
                              <span className="fleet-policy-trigger-type">
                                ({selectedMachine.type})
                              </span>
                              <span className="fleet-policy-trigger-addr">
                                {selectedMachine.addr.slice(0, 6)}…{selectedMachine.addr.slice(-4)}
                              </span>
                              <span
                                className="fleet-policy-trigger-tier"
                                style={{
                                  color:
                                    selectedMachine.tier === "Gold"
                                      ? "#FFC266"
                                      : selectedMachine.tier === "Silver"
                                        ? "#CBD0D8"
                                        : "#D79763",
                                }}
                              >
                                {selectedMachine.tier?.toUpperCase() || "BRONZE"}
                              </span>
                            </div>
                          ) : (
                            <span style={{ color: "var(--mut)" }}>No machines available</span>
                          )}

                          <svg
                            width="12"
                            height="12"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className={`fleet-policy-chevron ${policyDropdownOpen ? "is-open" : ""}`}
                            aria-hidden="true"
                          >
                            <polyline points="6 9 12 15 18 9" />
                          </svg>
                        </button>

                        {policyDropdownOpen && fleetList.length > 0 && (
                          <div className="fleet-policy-dropdown-popover" role="listbox">
                            {fleetList.map((m) => {
                              const isSelected = m.id === selectedMachineId;
                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  role="option"
                                  aria-selected={isSelected}
                                  className={`fleet-policy-dropdown-item ${isSelected ? "is-selected" : ""}`}
                                  onClick={() => {
                                    handleSelectMachine(m.id);
                                    setPolicyDropdownOpen(false);
                                  }}
                                >
                                  <div className="fleet-policy-item-left">
                                    <span
                                      className="fleet-policy-item-dot"
                                      style={{
                                        background: m.frozen ? "var(--bad)" : "var(--ok)",
                                      }}
                                    />
                                    <span className="fleet-policy-item-id">{m.id}</span>
                                    <span className="fleet-policy-item-type">({m.type})</span>
                                  </div>

                                  <div className="fleet-policy-item-right">
                                    <span className="fleet-policy-item-addr">
                                      {m.addr.slice(0, 6)}…{m.addr.slice(-4)}
                                    </span>
                                    <span
                                      className="fleet-policy-item-tier"
                                      style={{
                                        color:
                                          m.tier === "Gold"
                                            ? "#FFC266"
                                            : m.tier === "Silver"
                                              ? "#CBD0D8"
                                              : "#D79763",
                                      }}
                                    >
                                      {m.tier?.toUpperCase() || "BRONZE"}
                                    </span>
                                    {isSelected && (
                                      <span className="fleet-policy-item-check">✓</span>
                                    )}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        className="fleet-policy-nav-arrow"
                        title="Select next machine"
                        aria-label="Next machine unit"
                        disabled={fleetList.length <= 1}
                        onClick={() => {
                          if (nextPolicyMachine) handleSelectMachine(nextPolicyMachine.id);
                        }}
                      >
                        ▶
                      </button>
                    </div>
                  </div>

                  <div className="fleet-field-grid-2col">
                    <label className="field" style={{ marginBottom: 0 }}>
                      Per transaction limit ($)
                      <input
                        type="number"
                        min="0"
                        value={perTxInput}
                        onChange={(e) => setPerTxInput(Number(e.target.value))}
                        placeholder="25"
                      />
                    </label>
                    <label className="field" style={{ marginBottom: 0 }}>
                      Daily spend cap ($)
                      <input
                        type="number"
                        min="0"
                        value={perDayInput}
                        onChange={(e) => setPerDayInput(Number(e.target.value))}
                        placeholder="50"
                      />
                    </label>
                  </div>

                  {/* Ratio bar and presets */}
                  <div className="fleet-policy-budget-bar">
                    <div className="fleet-policy-presets-row">
                      <span className="fleet-policy-presets-label">PRESETS:</span>
                      <button
                        type="button"
                        className="fleet-policy-preset-btn"
                        onClick={() => {
                          setPerTxInput(10);
                          setPerDayInput(50);
                        }}
                      >
                        $10 / $50
                      </button>
                      <button
                        type="button"
                        className="fleet-policy-preset-btn"
                        onClick={() => {
                          setPerTxInput(25);
                          setPerDayInput(100);
                        }}
                      >
                        $25 / $100
                      </button>
                      <button
                        type="button"
                        className="fleet-policy-preset-btn"
                        onClick={() => {
                          setPerTxInput(50);
                          setPerDayInput(250);
                        }}
                      >
                        $50 / $250
                      </button>
                    </div>

                    {perTxInput > perDayInput ? (
                      <div className="fleet-policy-warning-msg">
                        ⚠️ Per-swap limit (${perTxInput}) exceeds the daily cap (${perDayInput}).
                      </div>
                    ) : (
                      <div
                        className="fleet-policy-ratio-track"
                        title={`Per-swap is ${Math.round((perTxInput / Math.max(1, perDayInput)) * 100)}% of daily cap`}
                      >
                        <div
                          className="fleet-policy-ratio-fill"
                          style={{
                            width: `${Math.min(100, Math.round((perTxInput / Math.max(1, perDayInput)) * 100))}%`,
                          }}
                        />
                      </div>
                    )}
                  </div>

                  <label className="field" style={{ marginBottom: "6px", marginTop: "12px" }}>
                    Allowed assets (comma-separated tokens · sent on-chain)
                    <input
                      value={allowInput}
                      onChange={(e) => setAllowInput(e.target.value)}
                      placeholder="USDG, 0x..."
                    />
                  </label>

                  {/* Quick Asset Pills */}
                  <div className="fleet-asset-pills-row">
                    <span className="fleet-policy-presets-label">QUICK ADD:</span>
                    <button
                      type="button"
                      className="fleet-policy-preset-btn"
                      onClick={() => {
                        const targetToken =
                          usdgAddress ||
                          (targetChain?.id === 46630
                            ? "0x4b40a882fbdbac52e30865e5d730a996bf5805a2"
                            : "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168");
                        if (!allowInput.includes(targetToken)) {
                          setAllowInput((prev) =>
                            prev === "·" || !prev.trim() ? targetToken : `${prev}, ${targetToken}`,
                          );
                        }
                      }}
                    >
                      + USDG CANONICAL ({targetChain?.id === 4663 ? "0x5fc5…d168" : "0x4b40…05a2"})
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn"
                  style={{
                    border: 0,
                    cursor: "pointer",
                    width: "100%",
                    justifyContent: "center",
                    fontWeight: 700,
                    letterSpacing: "0.04em",
                    marginTop: "16px",
                  }}
                  disabled={isTxPending || fleetList.length === 0}
                  onClick={handleSavePolicy}
                >
                  {isTxPending
                    ? "Saving on-chain..."
                    : !isAuthenticated && !isDemo
                      ? "Sign-In to Save Policy"
                      : "Save policy on-chain"}
                </button>
              </div>

              {/* SurplusSweeper Engine */}
              <div
                className="card"
                style={{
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
                      marginBottom: "12px",
                    }}
                  >
                    <div
                      className="cap"
                      style={{
                        margin: 0,
                        display: "flex",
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
                        style={{ display: "inline-block", flexShrink: 0 }}
                      >
                        <rect x="3" y="3" width="18" height="18" rx="2" />
                        <circle cx="12" cy="12" r="5" />
                        <line x1="12" y1="12" x2="15" y2="9" />
                        <circle cx="12" cy="12" r="1.5" fill="var(--hot)" />
                      </svg>
                      <span>SURPLUSSWEEPER</span>
                      <span className="opt">OPTIONAL</span>
                    </div>
                    <span
                      style={{
                        fontSize: "10px",
                        fontWeight: 700,
                        padding: "2px 8px",
                        border: sweeperOn ? "1px solid var(--ok)" : "1px solid var(--ln)",
                        background: sweeperOn ? "rgba(104, 211, 145, 0.1)" : "var(--bg-input)",
                        color: sweeperOn ? "var(--ok)" : "var(--mut)",
                        borderRadius: "3px",
                      }}
                    >
                      {sweeperOn ? "● SWEEPER ACTIVE" : "○ SWEEPER OFF"}
                    </span>
                  </div>
                  <p style={{ fontSize: "12px", lineHeight: "1.5", marginBottom: "14px" }}>
                    Automated treasury management: revenue above the operating reserve limit is
                    swept to the vault.
                  </p>

                  {/* Scope Selector: This Machine vs All Fleet */}
                  <div
                    style={{
                      display: "flex",
                      gap: "6px",
                      marginBottom: "10px",
                      padding: "4px",
                      background: "var(--bg-input)",
                      border: "1px solid var(--ln)",
                      borderRadius: "4px",
                    }}
                    role="group"
                    aria-label="Sweeper Configuration Scope"
                  >
                    <button
                      type="button"
                      onClick={() => setSweeperScope("machine")}
                      style={{
                        flex: 1,
                        padding: "6px 8px",
                        fontSize: "11px",
                        fontWeight: 700,
                        letterSpacing: "0.03em",
                        borderRadius: "3px",
                        border: 0,
                        cursor: "pointer",
                        background: sweeperScope === "machine" ? "var(--hot)" : "transparent",
                        color: sweeperScope === "machine" ? "#050505" : "var(--mut)",
                        transition: "all 0.15s ease",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "6px",
                      }}
                    >
                      <span>● THIS MACHINE</span>
                      <span
                        style={{
                          fontSize: "10px",
                          opacity: sweeperScope === "machine" ? 0.9 : 0.6,
                        }}
                      >
                        ({selectedMachine?.id || "Unit"})
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSweeperScope("fleet")}
                      style={{
                        flex: 1,
                        padding: "6px 8px",
                        fontSize: "11px",
                        fontWeight: 700,
                        letterSpacing: "0.03em",
                        borderRadius: "3px",
                        border: 0,
                        cursor: "pointer",
                        background: sweeperScope === "fleet" ? "var(--hot)" : "transparent",
                        color: sweeperScope === "fleet" ? "#050505" : "var(--mut)",
                        transition: "all 0.15s ease",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "6px",
                      }}
                    >
                      <span>● ALL FLEET</span>
                      <span
                        style={{
                          fontSize: "10px",
                          opacity: sweeperScope === "fleet" ? 0.9 : 0.6,
                        }}
                      >
                        (Global Default)
                      </span>
                    </button>
                  </div>
                  <div
                    style={{
                      fontSize: "11px",
                      lineHeight: "1.4",
                      color: "var(--mut)",
                      marginBottom: "14px",
                    }}
                  >
                    {sweeperScope === "fleet"
                      ? "Fleet-wide scope: Applies default reserve threshold & destination vault to ALL machines in your fleet (setFleetConfig)."
                      : `Machine override: Applies custom reserve threshold specifically to ${selectedMachine?.id || "this unit"} (setMachineConfig).`}
                  </div>

                  <div className="fleet-field-grid-2col">
                    <label className="field" style={{ marginBottom: 0 }}>
                      Reserve threshold (USDG)
                      <input
                        type="number"
                        min="0"
                        value={sweeperThreshold}
                        onChange={(e) => setSweeperThreshold(Number(e.target.value))}
                        placeholder="500"
                      />
                    </label>
                    <label className="field" style={{ marginBottom: 0 }}>
                      Destination vault
                      <input
                        value={sweeperDestination}
                        onChange={(e) => setSweeperDestination(e.target.value)}
                        placeholder="0x… operator vault"
                      />
                    </label>
                  </div>

                  <div
                    style={{
                      marginTop: "14px",
                      padding: "12px",
                      background: "var(--bg-input)",
                      border: "1px solid var(--ln)",
                      borderRadius: "4px",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "12px",
                      }}
                    >
                      <div>
                        <div style={{ fontSize: "12px", fontWeight: 700, color: "var(--ink)" }}>
                          Auto-Sweep Execution
                        </div>
                        <div style={{ fontSize: "11px", color: "var(--mut)" }}>
                          {sweeperOn
                            ? "Sweeper triggers automatically on excess balance."
                            : "Sweeper is currently disabled."}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="pill"
                        aria-pressed={sweeperOn}
                        onClick={() => setSweeperOn(!sweeperOn)}
                        style={{
                          fontSize: "11px",
                          fontWeight: 700,
                          padding: "6px 14px",
                          border: sweeperOn ? "1px solid var(--ok)" : "1px solid var(--ln-strong)",
                          background: sweeperOn ? "var(--ok)" : "transparent",
                          color: sweeperOn ? "#050505" : "var(--dim)",
                          cursor: "pointer",
                        }}
                      >
                        {sweeperOn ? "Enabled" : "Disabled"}
                      </button>
                    </div>
                  </div>

                  {sweeperScope === "machine" && onChainSweeper && !isDemo && (
                    <div
                      style={{
                        marginTop: "10px",
                        fontSize: "11px",
                        color: "var(--mut)",
                        padding: "8px 10px",
                        background: "rgba(255, 90, 31, 0.05)",
                        border: "1px solid rgba(255, 90, 31, 0.2)",
                        borderRadius: "3px",
                      }}
                    >
                      Machine on-chain state: {onChainSweeper.enabled ? "ACTIVE" : "DISABLED"} ·
                      Reserve: {Number(onChainSweeper.reserveThreshold) / 1_000_000} USDG →{" "}
                      {`${onChainSweeper.destination.slice(0, 6)}…${onChainSweeper.destination.slice(-4)}`}
                    </div>
                  )}
                  {sweeperScope === "fleet" && !isDemo && (
                    <div
                      style={{
                        marginTop: "10px",
                        fontSize: "11px",
                        color: "var(--hot)",
                        padding: "8px 10px",
                        background: "rgba(255, 90, 31, 0.05)",
                        border: "1px solid rgba(255, 90, 31, 0.2)",
                        borderRadius: "3px",
                      }}
                    >
                      Fleet scope active: Saving will configure the on-chain fallback reserve for
                      all machines registered to your operator address.
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  className="btn"
                  style={{
                    border: 0,
                    cursor: "pointer",
                    width: "100%",
                    justifyContent: "center",
                    fontWeight: 700,
                    letterSpacing: "0.04em",
                    marginTop: "16px",
                  }}
                  disabled={
                    isTxPending ||
                    isSavingSweeper ||
                    (sweeperScope === "machine" && fleetList.length === 0)
                  }
                  onClick={() => void handleSaveSweeper()}
                >
                  {isTxPending || isSavingSweeper
                    ? "Saving on-chain..."
                    : !isAuthenticated && !isDemo
                      ? "Sign-In to Save On-Chain"
                      : sweeperScope === "fleet"
                        ? "Save fleet-wide sweeper (All Machines)"
                        : `Save sweeper for ${selectedMachine?.id || "machine"}`}
                </button>
              </div>
            </div>

            {/* TIER 2: FLEET METRICS & AUDIT (3 Columns: Violations + Billing + Reports) */}
            <div className="fleet-grid-tier2 hardware-boot stagger-6">
              {/* Card 1: Policy Violations & Compliance */}
              <div
                className="card"
                style={{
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
                      marginBottom: "10px",
                    }}
                  >
                    <div
                      className="cap"
                      style={{
                        margin: 0,
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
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
                        style={{
                          color: violationsList.length === 0 ? "var(--ok)" : "var(--bad)",
                          display: "inline-block",
                          flexShrink: 0,
                        }}
                      >
                        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                      </svg>
                      <span>POLICY VIOLATIONS</span>
                    </div>
                    <span
                      style={{
                        fontSize: "10px",
                        fontWeight: 700,
                        color: violationsList.length === 0 ? "var(--ok)" : "var(--bad)",
                        border:
                          violationsList.length === 0
                            ? "1px solid var(--ok)"
                            : "1px solid var(--bad)",
                        padding: "2px 6px",
                        borderRadius: "3px",
                      }}
                    >
                      {violationsList.length === 0
                        ? "0 OVERRUNS"
                        : `${violationsList.length} ALERTS`}
                    </span>
                  </div>

                  {violationsList.length > 0 ? (
                    <div style={{ marginTop: "8px" }}>
                      <KeyValue
                        items={violationsList.map((m) => [
                          m.id,
                          `${m.viol} × exceeded cap or allowlist`,
                        ])}
                      />
                    </div>
                  ) : (
                    <div
                      style={{
                        padding: "16px",
                        background: "rgba(104, 211, 145, 0.05)",
                        border: "1px solid rgba(104, 211, 145, 0.25)",
                        borderRadius: "4px",
                        marginTop: "8px",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "8px",
                          color: "var(--ok)",
                          fontWeight: 700,
                          fontSize: "11px",
                        }}
                      >
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="var(--ok)"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          style={{ display: "inline-block", flexShrink: 0 }}
                        >
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                        <span>ALL DEVICES COMPLIANT</span>
                      </div>
                      <p
                        style={{
                          fontSize: "11px",
                          color: "var(--mut)",
                          marginTop: "6px",
                          lineHeight: "1.4",
                        }}
                      >
                        No policy breaches recorded. Fleet remains qualified for Silver (0.15%) and
                        Gold (0.05%) fee discounts.
                      </p>
                    </div>
                  )}
                </div>

                <div
                  style={{
                    fontSize: "11px",
                    color: "var(--mut)",
                    marginTop: "14px",
                    borderTop: "1px solid var(--ln)",
                    paddingTop: "8px",
                  }}
                >
                  Monitored on-chain via Talos Safety Policy.
                </div>
              </div>

              {/* Card 2: Billing & Fleet Pro Quota */}
              <div
                className="card"
                style={{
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
                      marginBottom: "10px",
                    }}
                  >
                    <div
                      className="cap"
                      style={{
                        margin: 0,
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                      }}
                    >
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="var(--hot)"
                        strokeWidth="2"
                        strokeLinecap="round"
                        style={{ display: "inline-block", flexShrink: 0 }}
                      >
                        <rect x="2" y="5" width="20" height="14" rx="2" />
                        <line x1="2" y1="10" x2="22" y2="10" />
                        <circle cx="7" cy="15" r="1" fill="var(--hot)" />
                      </svg>
                      <span>BILLING · FLEET PRO</span>
                    </div>
                    <span
                      style={{
                        fontSize: "10px",
                        fontWeight: 700,
                        padding: "2px 6px",
                        border: "1px solid var(--hot)",
                        background: "rgba(255, 90, 31, 0.1)",
                        color: "var(--hot)",
                        borderRadius: "3px",
                      }}
                    >
                      {apiBillingSub?.plan
                        ? apiBillingSub.plan.toUpperCase()
                        : isDemo && !isMainnet
                          ? "DEMO MODE"
                          : "STARTER"}
                    </span>
                  </div>

                  {apiBillingSub ? (
                    <div>
                      <KeyValue
                        items={[
                          ["Plan tier", `${apiBillingSub.name} (${apiBillingSub.plan})`],
                          [
                            "Active capacity",
                            `${apiBillingSub.activeMachines} / ${apiBillingSub.maxMachines} devices`,
                          ],
                          ["Monthly quota", `$${apiBillingSub.quotaUsdg} USDG`],
                        ]}
                      />
                      {apiBillingQuota && (
                        <div style={{ marginTop: "10px" }}>
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              fontSize: "11px",
                              marginBottom: "4px",
                            }}
                          >
                            <span style={{ color: "var(--mut)" }}>Quota spent</span>
                            <span style={{ color: "var(--ink)", fontWeight: 600 }}>
                              ${apiBillingQuota.spentUsdg} / ${apiBillingQuota.monthlyCapUsdg} USDG
                            </span>
                          </div>
                          <div
                            style={{
                              height: "4px",
                              background: "var(--bg-input)",
                              borderRadius: "2px",
                              overflow: "hidden",
                            }}
                          >
                            <div
                              style={{
                                height: "100%",
                                width: `${Math.min(
                                  100,
                                  Math.round(
                                    (Number(apiBillingQuota.spentUsdg) /
                                      (Number(apiBillingQuota.monthlyCapUsdg) || 1)) *
                                      100,
                                  ),
                                )}%`,
                                background: "var(--hot)",
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div
                      style={{
                        padding: "16px",
                        background: "var(--bg-input)",
                        border: "1px solid var(--ln)",
                        borderRadius: "4px",
                        marginTop: "8px",
                      }}
                    >
                      <div
                        style={{
                          fontSize: "11px",
                          fontWeight: 700,
                          color: "var(--ink)",
                          marginBottom: "4px",
                        }}
                      >
                        {isDemo && !isMainnet
                          ? "Simulated Operator Environment"
                          : "Operator Account Required"}
                      </div>
                      <p style={{ fontSize: "11px", color: "var(--mut)", lineHeight: "1.4" }}>
                        {isDemo && !isMainnet
                          ? "Paymaster gas sponsorship is active in sandbox mode. On mainnet, upgrade to Fleet Pro for up to 500 machines."
                          : "Connect your operator wallet to load real-time paymaster quota and subscription limits."}
                      </p>
                    </div>
                  )}
                </div>

                <div
                  style={{
                    fontSize: "11px",
                    color: "var(--mut)",
                    marginTop: "14px",
                    borderTop: "1px solid var(--ln)",
                    paddingTop: "8px",
                  }}
                >
                  Prepaid gas sponsorship via HephPaymaster.
                </div>
              </div>

              {/* Card 3: Data Export & Reports */}
              <div
                className="card"
                style={{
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
                      marginBottom: "10px",
                    }}
                  >
                    <div
                      className="cap"
                      style={{
                        margin: 0,
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                      }}
                    >
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="var(--dim)"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        style={{ display: "inline-block", flexShrink: 0 }}
                      >
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <polyline points="14 2 14 8 20 8" />
                        <line x1="16" y1="13" x2="8" y2="13" />
                        <line x1="16" y1="17" x2="8" y2="17" />
                      </svg>
                      <span>DATA EXPORT &amp; AUDIT</span>
                    </div>
                    <span
                      style={{
                        fontSize: "10px",
                        fontFamily: "var(--m)",
                        padding: "2px 6px",
                        border: "1px solid var(--ln)",
                        background: "var(--bg-input)",
                        color: "var(--dim)",
                        borderRadius: "3px",
                      }}
                    >
                      CSV SNAPSHOT
                    </span>
                  </div>

                  <p
                    style={{
                      fontSize: "12px",
                      lineHeight: "1.5",
                      color: "var(--mut)",
                      marginTop: "8px",
                    }}
                  >
                    Export a real-time ledger of device balances, fee tiers, public keys, and Talos
                    policies for accounting and compliance.
                  </p>

                  <div
                    style={{
                      marginTop: "12px",
                      padding: "10px 12px",
                      background: "var(--bg-input)",
                      border: "1px solid var(--ln)",
                      borderRadius: "4px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <span style={{ fontSize: "11px", color: "var(--mut)" }}>Export scope</span>
                    <span
                      style={{
                        fontSize: "11px",
                        fontWeight: 700,
                        color: "var(--ink)",
                        fontFamily: "var(--m)",
                      }}
                    >
                      {filteredFleet.length} devices ready
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn"
                  style={{
                    border: "1px solid var(--ln-strong)",
                    cursor: "pointer",
                    marginTop: "16px",
                    width: "100%",
                    justifyContent: "center",
                    fontWeight: 700,
                    letterSpacing: "0.04em",
                    fontSize: "12px",
                    background: "var(--bg-card)",
                    color: "var(--ink)",
                  }}
                  onClick={handleDownloadCsv}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="7 10 12 15 17 10" />
                      <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                    Download Fleet CSV
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Talos Safety Interlock Confirmation Modal (portal to <body> so it is always centered in the viewport) */}
      {showInterlockModal &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="estop-modal-backdrop"
            onClick={() => {
              setShowInterlockModal(false);
              setInterlockConfirmationText("");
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
                    {isFleetAllFrozen ? "TALOS FLEET DISARM PROTOCOL" : "TALOS EMERGENCY INTERLOCK"}
                  </span>
                </div>
                <button
                  type="button"
                  className="estop-modal-close"
                  onClick={() => {
                    setShowInterlockModal(false);
                    setInterlockConfirmationText("");
                  }}
                  aria-label="Close dialog"
                >
                  ✕
                </button>
              </div>

              <h2
                style={{
                  margin: "0 0 14px",
                  fontSize: "26px",
                  fontFamily: "var(--d)",
                  letterSpacing: "0.03em",
                  color: isFleetAllFrozen ? "#eab308" : "var(--hot)",
                  lineHeight: 1.1,
                  textTransform: "uppercase",
                }}
              >
                {isFleetAllFrozen
                  ? "CONFIRM TALOS FLEET RESTORATION"
                  : "FLEET-WIDE EMERGENCY STOP PROTOCOL"}
              </h2>

              <div
                style={{
                  padding: "14px 16px",
                  background: "var(--bg-card)",
                  border: `1px solid ${
                    isFleetAllFrozen ? "rgba(234, 179, 8, 0.35)" : "rgba(255, 90, 31, 0.35)"
                  }`,
                  borderLeft: `4px solid ${isFleetAllFrozen ? "#eab308" : "var(--hot)"}`,
                  marginBottom: "18px",
                  fontSize: "13px",
                  lineHeight: "1.5",
                }}
              >
                {isFleetAllFrozen ? (
                  <p style={{ margin: 0, color: "var(--ink)", fontFamily: "var(--sans)" }}>
                    This action will invoke{" "}
                    <code style={{ fontFamily: "var(--m)", color: "var(--hot)" }}>
                      unfreezeFleet()
                    </code>{" "}
                    on-chain on <strong>MachineRegistry</strong>. All{" "}
                    <strong>{fleetList.length} machines</strong> in your fleet will be restored to
                    active status, and Uniswap v4 Hook will resume accepting swaps.
                  </p>
                ) : (
                  <>
                    <p
                      style={{
                        margin: "0 0 8px",
                        fontWeight: 700,
                        color: "var(--ink)",
                        fontFamily: "var(--sans)",
                      }}
                    >
                      Consequences of executing Emergency Stop:
                    </p>
                    <ul
                      style={{
                        margin: 0,
                        paddingLeft: "18px",
                        color: "var(--dim)",
                        fontSize: "12px",
                        display: "flex",
                        flexDirection: "column",
                        gap: "5px",
                        fontFamily: "var(--sans)",
                      }}
                    >
                      <li>
                        All{" "}
                        <strong style={{ color: "var(--ink)" }}>{fleetList.length} machines</strong>{" "}
                        in your fleet will be frozen immediately on-chain.
                      </li>
                      <li>
                        Uniswap v4 Hook (<code style={{ fontFamily: "var(--m)" }}>HephHook</code>)
                        will revert every swap attempt.
                      </li>
                      <li>HTTP 402 Facilitator will refuse payment authorizations.</li>
                      <li>
                        Autonomous device revenue generation is completely halted until unfrozen.
                      </li>
                    </ul>
                  </>
                )}
              </div>

              {!isFleetAllFrozen && (
                <div className="estop-freeze-box">
                  <label>
                    <span>Type</span>
                    <span className="estop-badge-freeze">FREEZE</span>
                    <span>to confirm:</span>
                  </label>
                  <input
                    type="text"
                    placeholder="FREEZE"
                    value={interlockConfirmationText}
                    onChange={(e) => setInterlockConfirmationText(e.target.value)}
                    style={{
                      maxWidth: "160px",
                      padding: "8px 12px",
                      fontFamily: "var(--m)",
                      fontSize: "12px",
                      textTransform: "uppercase",
                      letterSpacing: "0.08em",
                      background: "var(--bg)",
                      color: "var(--ink)",
                      border: `1px solid ${
                        interlockConfirmationText.trim().toUpperCase() === "FREEZE"
                          ? "var(--hot)"
                          : "var(--ln)"
                      }`,
                      outline: "none",
                    }}
                    autoFocus
                  />
                </div>
              )}

              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: "10px",
                  marginTop: "20px",
                }}
              >
                <button
                  type="button"
                  className="btn ghost"
                  style={{ fontFamily: "var(--m)", fontSize: "12px" }}
                  onClick={() => {
                    setShowInterlockModal(false);
                    setInterlockConfirmationText("");
                  }}
                >
                  ABORT / CANCEL
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{
                    background: isFleetAllFrozen ? "#eab308" : "var(--hot)",
                    color: isFleetAllFrozen ? "#050505" : "#EDE8DF",
                    border: `1px solid ${isFleetAllFrozen ? "#ca8a04" : "var(--hot)"}`,
                    opacity:
                      !isFleetAllFrozen &&
                      interlockConfirmationText.trim().toUpperCase() !== "FREEZE"
                        ? 0.4
                        : 1,
                    cursor:
                      !isFleetAllFrozen &&
                      interlockConfirmationText.trim().toUpperCase() !== "FREEZE"
                        ? "not-allowed"
                        : "pointer",
                    fontFamily: "var(--m)",
                    fontSize: "12px",
                    fontWeight: 800,
                    letterSpacing: "0.06em",
                    boxShadow: isFleetAllFrozen
                      ? "0 0 16px rgba(234, 179, 8, 0.3)"
                      : "0 0 16px rgba(255, 90, 31, 0.35)",
                  }}
                  disabled={
                    !isFleetAllFrozen && interlockConfirmationText.trim().toUpperCase() !== "FREEZE"
                  }
                  onClick={executeInterlockAction}
                >
                  {isFleetAllFrozen ? "CONFIRM FLEET DISARM" : "CONFIRM EMERGENCY STOP"}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </main>
  );
}
