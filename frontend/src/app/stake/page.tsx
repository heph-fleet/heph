"use client";

import { useState, useMemo, useEffect } from "react";
import { formatWalletError } from "@/lib/walletErrors";
import { useChainId, useReadContract, useSendTransaction, usePublicClient } from "wagmi";
import { parseUnits, encodeFunctionData, type Address } from "viem";
import { useWallet } from "@/providers/WalletContext";
import { HEPH_DATA, SAMPLE_MACHINES } from "@/lib/data";
import { DATA_SOURCE, useMachinesList, backendMachineToMachine } from "@/lib/api";
import { findContractAddress, hephStakeAbi } from "@heph/shared/contracts";
import { getActiveChain } from "@heph/shared/chains";
import { KeyValue } from "@/components/ui/SharedUI";

const erc20Abi = [
  {
    name: "balanceOf",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "allowance",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "approve",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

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

const PROPOSED_PARAMS = [
  {
    title: "Minimum stake",
    badge: `$${HEPH_DATA.stake.perMachineUsd} per Gold machine · floor $${HEPH_DATA.stake.floorUsd}`,
    desc: "Half of a machine’s $50 daily cap, so cheating costs more than a day of gains. The floor stops tiny fleets gaming the tier.",
  },
  {
    title: "Valuation",
    badge: "USD value of $HEPH",
    desc: `Use a TWAP price so the requirement holds when the price moves. Target TWAP price: $${HEPH_DATA.stake.demoPriceUsd} USD.`,
  },
  {
    title: "Slashing",
    badge: `${HEPH_DATA.stake.slashPolicyPct}% policy · ${HEPH_DATA.stake.slashFakePct}% fake data`,
    desc: `Policy breaches are mechanical, the hook already sees them. Fake data is judged, so it costs more and has a ${HEPH_DATA.stake.disputeDays}-day dispute window.`,
  },
  {
    title: "Who decides",
    badge: "Guardian multisig (TBD)",
    desc: "The brief says “proven” but not by whom. Proposal: attestation mismatch is automatic, other cases go to a guardian multisig with operator appeal.",
  },
  {
    title: "Unstake",
    badge: `${HEPH_DATA.stake.cooldownDays}-day cooldown`,
    desc: "Stake stays slashable during the cooldown and while a dispute is open (Sec-CTR-03 aligned).",
  },
  {
    title: "Falling short",
    badge: "Drops to Silver",
    desc: "If slashing leaves the stake below the requirement, the fleet falls back to Silver (if its record is clean) on the next swap.",
  },
];

export default function StakePage() {
  const {
    isConnected,
    isDemo,
    connectWallet,
    connectDemo,
    targetChain,
    address,
    disconnectWallet,
  } = useWallet();
  const chainId = useChainId();
  const publicClient = usePublicClient();
  const { sendTransactionAsync } = useSendTransaction();

  const activeChain = useMemo(() => getActiveChain(), []);
  const isMainnet = targetChain?.id === 4663 || activeChain.id === 4663 || chainId === 4663;

  const stakeAddress =
    findContractAddress(chainId, "HephStake") ?? findContractAddress(targetChain?.id, "HephStake");
  const hephTokenAddress =
    findContractAddress(chainId, "HEPH") ?? findContractAddress(targetChain?.id, "HEPH");
  // SEC-FIX-09: Gold tier is locked until the $HEPH token (Pons V2) is issued and the CA is recorded in the SSOT.
  const goldLocked = !hephTokenAddress;

  // Read on-chain when a live wallet is connected; fall back to demo state.
  const liveStakeEnabled = Boolean(isConnected && !isDemo && stakeAddress && address);
  const { data: onChainStake, refetch: refetchStake } = useReadContract({
    address: stakeAddress,
    abi: hephStakeAbi,
    functionName: "stakeOf",
    args: address ? [address as Address] : undefined,
    query: { enabled: liveStakeEnabled },
  });
  const { data: onChainUnbond, refetch: refetchUnbond } = useReadContract({
    address: stakeAddress,
    abi: hephStakeAbi,
    functionName: "unbondRequestOf",
    args: address ? [address as Address] : undefined,
    query: { enabled: liveStakeEnabled },
  });

  // Read the operator's $HEPH balance and allowance when the token is configured
  const isTokenLive = Boolean(hephTokenAddress && isConnected && !isDemo && address);
  const { data: onChainBalance, refetch: refetchBalance } = useReadContract({
    address: hephTokenAddress,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address as Address] : undefined,
    query: { enabled: isTokenLive },
  });
  const { data: onChainAllowance, refetch: refetchAllowance } = useReadContract({
    address: hephTokenAddress,
    abi: erc20Abi,
    functionName: "allowance",
    args: address && stakeAddress ? [address as Address, stakeAddress as Address] : undefined,
    query: { enabled: isTokenLive && Boolean(stakeAddress) },
  });

  const [staked, setStaked] = useState<number>(() => (isMainnet ? 0 : 30000));
  const displayedStake =
    liveStakeEnabled && typeof onChainStake === "bigint"
      ? Number(onChainStake / 10n ** 18n)
      : isMainnet
        ? 0
        : staked;

  const [isTransacting, setIsTransacting] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3200);
  };

  const K = HEPH_DATA.stake;
  const sampleFleet = useMemo(() => SAMPLE_MACHINES.filter((m) => m.fleet), []);
  const { data: apiMachinesRes } = useMachinesList(1, 100);
  const liveFleet = useMemo(() => {
    if (DATA_SOURCE !== "api" || !apiMachinesRes?.data || !Array.isArray(apiMachinesRes.data)) {
      return null;
    }
    return apiMachinesRes.data.map(backendMachineToMachine);
  }, [apiMachinesRes]);
  const fleet = useMemo(
    () => liveFleet ?? (isMainnet ? [] : sampleFleet),
    [liveFleet, isMainnet, sampleFleet],
  );
  const elig = useMemo(() => fleet.filter((m) => m.att && m.days >= 90), [fleet]);

  const [inputAmount, setInputAmount] = useState<number>(10000);
  const [pendingUnstakes, setPendingUnstakes] = useState<number[]>([]);
  const [slashLogs, setSlashLogs] = useState<Array<[string, string]>>([]);
  const [historyTab, setHistoryTab] = useState<"pending" | "slashes">("pending");

  const needUsd = Math.max(K.floorUsd, K.perMachineUsd * elig.length);
  const haveUsd = displayedStake * K.demoPriceUsd;
  const isCovered = haveUsd >= needUsd;

  const onChainUnbondAmount =
    Array.isArray(onChainUnbond) && typeof onChainUnbond[0] === "bigint"
      ? Number(onChainUnbond[0] / 10n ** 18n)
      : 0;

  const handleStake = async () => {
    if (inputAmount <= 0) return;

    if (isMainnet && !stakeAddress) {
      showToast(
        "Staking protocol is queued for activation on Robinhood Mainnet upon Pons V2 public token launch.",
      );
      return;
    }

    if (isConnected && !isDemo && stakeAddress) {
      if (!hephTokenAddress) {
        // The $HEPH token has not launched on Pons V2 · run a friendly preview mode without EVM errors
        if (isMainnet) {
          showToast(
            "Token $HEPH is not yet deployed on mainnet. Staking will activate upon Pons V2 token launch.",
          );
          return;
        }
        setStaked((prev) => prev + inputAmount);
        showToast(
          `Staked +${inputAmount.toLocaleString()} $HEPH (preview mode · on-chain staking activates once $HEPH launches on Pons V2)`,
        );
        return;
      }

      try {
        setIsTransacting(true);
        const amountWei = parseUnits(inputAmount.toString(), 18);

        // 1. Validate the $HEPH token balance
        if (typeof onChainBalance === "bigint" && onChainBalance < amountWei) {
          const userBal = Number(onChainBalance / 10n ** 18n);
          showToast(
            `Insufficient $HEPH balance. You have ${userBal.toLocaleString("en-US")} $HEPH in your wallet.`,
          );
          setIsTransacting(false);
          return;
        }

        // 2. Check and request ERC-20 approval if insufficient (Two-Step Staking)
        const currentAllowance = typeof onChainAllowance === "bigint" ? onChainAllowance : 0n;
        if (currentAllowance < amountWei && sendTransactionAsync) {
          showToast("Step 1/2: Approving $HEPH tokens for HephStake...");
          const approveCalldata = encodeFunctionData({
            abi: erc20Abi,
            functionName: "approve",
            args: [stakeAddress, amountWei],
          });
          const approveTxHash = await sendTransactionAsync({
            to: hephTokenAddress,
            data: approveCalldata,
          });
          showToast("Waiting for $HEPH approval confirmation on-chain...");
          if (publicClient) {
            await publicClient.waitForTransactionReceipt({ hash: approveTxHash });
          }
          await refetchAllowance();
        }

        // 3. Execute the on-chain stake
        showToast("Step 2/2: Staking $HEPH to HephStake...");
        if (sendTransactionAsync) {
          const stakeCalldata = encodeFunctionData({
            abi: hephStakeAbi,
            functionName: "stake",
            args: [amountWei],
          });
          const stakeTxHash = await sendTransactionAsync({
            to: stakeAddress,
            data: stakeCalldata,
          });
          showToast("Confirming stake transaction on-chain...");
          if (publicClient) {
            await publicClient.waitForTransactionReceipt({ hash: stakeTxHash });
          }
          showToast(`Successfully staked ${inputAmount.toLocaleString("en-US")} $HEPH on-chain!`);
          refetchStake();
          refetchBalance();
          refetchAllowance();
        }
      } catch (err) {
        const errRes = formatWalletError(err);
        showToast(
          errRes.isCancelled ? errRes.message : `Failed to stake on-chain: ${errRes.message}`,
        );
      } finally {
        setIsTransacting(false);
      }
    } else {
      if (isMainnet) {
        showToast("Please connect your browser wallet to manage staking on mainnet.");
        return;
      }
      setStaked((prev) => prev + inputAmount);
      showToast(`Staked +${inputAmount.toLocaleString()} $HEPH (demo mode)`);
    }
  };

  const handleUnstake = async () => {
    const toUnstake = Math.min(inputAmount, displayedStake);
    if (toUnstake <= 0) return;

    if (isMainnet && !stakeAddress) {
      showToast("Unstaking is unavailable on mainnet while contract deployment is pending.");
      return;
    }

    if (isConnected && !isDemo && stakeAddress) {
      if (!hephTokenAddress) {
        if (isMainnet) {
          showToast("Token $HEPH is not yet deployed on mainnet.");
          return;
        }
        setStaked((prev) => Math.max(0, prev - toUnstake));
        setPendingUnstakes((prev) => [toUnstake, ...prev]);
        showToast(`Unstake requested: ${toUnstake.toLocaleString()} $HEPH (demo cooldown)`);
        return;
      }

      try {
        setIsTransacting(true);
        showToast("Preparing on-chain unstake request transaction...");
        const amountWei = parseUnits(toUnstake.toString(), 18);
        if (sendTransactionAsync) {
          const unbondCalldata = encodeFunctionData({
            abi: hephStakeAbi,
            functionName: "requestUnstake",
            args: [amountWei],
          });
          const unbondTxHash = await sendTransactionAsync({
            to: stakeAddress,
            data: unbondCalldata,
          });
          showToast("Confirming unstake request on-chain...");
          if (publicClient) {
            await publicClient.waitForTransactionReceipt({ hash: unbondTxHash });
          }
          showToast(
            `Unstake requested: ${toUnstake.toLocaleString("en-US")} $HEPH (${K.cooldownDays}-day cooldown)!`,
          );
          refetchStake();
          refetchUnbond();
        }
      } catch (err) {
        const errRes = formatWalletError(err);
        showToast(
          errRes.isCancelled ? errRes.message : `Failed to unstake on-chain: ${errRes.message}`,
        );
      } finally {
        setIsTransacting(false);
      }
    } else {
      if (isMainnet) {
        showToast("Please connect your browser wallet to manage unstaking on mainnet.");
        return;
      }
      setStaked((prev) => Math.max(0, prev - toUnstake));
      setPendingUnstakes((prev) => [toUnstake, ...prev]);
      showToast(`Unstake requested: ${toUnstake.toLocaleString()} $HEPH (demo cooldown)`);
    }
  };

  const handleSimulateSlash = (type: "policy" | "fake") => {
    const pct = type === "policy" ? K.slashPolicyPct : K.slashFakePct;
    const cut = Math.round((staked * pct) / 100);
    setStaked((prev) => Math.max(0, prev - cut));
    setSlashLogs((prev) => [
      [
        `${type === "policy" ? "Policy violation" : "Fake data"} −${pct}%`,
        `−${cut.toLocaleString("en-US")} $HEPH`,
      ],
      ...prev,
    ]);
  };

  return (
    <main id="v-stake" className="view on">
      {toastMsg && <div className="toast">{toastMsg}</div>}
      <div className="wrap page">
        {/* Unified Industrial Terminal Status Strip */}
        <div className="terminal-status-strip hardware-boot stagger-1">
          <div className="terminal-status-left">
            <span
              className={`terminal-led ${isDemo ? "demo" : isConnected ? "active" : "warning"}`}
            />
            <div className="live-waveform" title="Staking Telemetry Active">
              <span />
              <span />
              <span />
              <span />
            </div>
            <span style={{ color: "var(--ink)", fontWeight: 700 }}>
              {isMainnet
                ? activeChain.name.toUpperCase()
                : DATA_SOURCE === "api"
                  ? (targetChain?.name || activeChain.name).toUpperCase()
                  : "DEMO SIMULATION"}
            </span>
            <span className="terminal-divider">/</span>
            <span style={{ color: isDemo && !isMainnet ? "var(--mut)" : "var(--hot)" }}>
              {isMainnet
                ? isConnected
                  ? "LIVE WEB3 STAKING"
                  : "MAINNET STAKING PROTOCOL"
                : isDemo
                  ? "PREVIEW MODE"
                  : "LIVE WEB3 STAKING"}
            </span>
            <span className="terminal-divider">/</span>
            {hephTokenAddress ? (
              <span style={{ color: "#22c55e", fontWeight: 700 }}>$HEPH LIVE ON-CHAIN</span>
            ) : (
              <span style={{ color: "var(--mut)" }}>$HEPH PONS V2 LAUNCH PENDING</span>
            )}
          </div>
          {isConnected && (
            <div className="terminal-status-right">
              <span style={{ color: "var(--mut)" }}>
                OPERATOR:{" "}
                <span style={{ color: "var(--ink)" }}>
                  {address
                    ? `${address.slice(0, 6)}…${address.slice(-4)}`
                    : isMainnet
                      ? "UNCONNECTED"
                      : "DEMO"}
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
          )}
        </div>
        <h2>
          Stake <span className="hot">$HEPH</span>
        </h2>
        <p className="lead">
          The brief says staking $HEPH unlocks Gold for a whole fleet and that the stake can be
          slashed, but gives no numbers. The values below are a proposal aligned with contract
          timelocks.
        </p>

        {!isConnected ? (
          <div
            className="card hardware-boot stagger-2"
            style={{ maxWidth: "520px", marginTop: "24px" }}
          >
            <b>Operator access</b>
            <p style={{ marginTop: "8px", color: "var(--mut)" }}>
              Connect your Web3 browser wallet to manage and inspect fleet staking tiers on{" "}
              {targetChain?.name || activeChain.name}.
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
          <div id="st" style={{ marginTop: "24px" }}>
            {/* Stats row */}
            <div className="stats hardware-boot stagger-2">
              <div>
                <span className="cap">STAKED</span>
                <b>
                  <AnimatedNumber value={Math.round(displayedStake)} />
                </b>
                <span className="cap">
                  $HEPH · $<AnimatedNumber value={Math.round(haveUsd)} /> ·{" "}
                  {liveStakeEnabled
                    ? "on-chain"
                    : isMainnet
                      ? "mainnet · pending token launch"
                      : "demo"}
                </span>
              </div>
              <div>
                <span className="cap">REQUIRED</span>
                <b>
                  $<AnimatedNumber value={needUsd} />
                </b>
                <span className="cap">
                  ≈ <AnimatedNumber value={Math.round(needUsd / K.demoPriceUsd)} /> $HEPH for{" "}
                  {elig.length} Gold-ready machines
                </span>
              </div>
              <div>
                <span className="cap">GOLD ACTIVE</span>
                <b>
                  <AnimatedNumber value={isCovered ? elig.length : 0} /> / {fleet.length}
                </b>
                <span className="cap">
                  {isCovered
                    ? "stake covers the fleet"
                    : `short by $${Math.ceil(needUsd - haveUsd).toLocaleString("en-US")}`}
                </span>
              </div>
            </div>

            {/* Coverage Progress Bar */}
            <div className="bar2 hardware-boot stagger-2" style={{ marginTop: "16px" }}>
              <i style={{ width: `${Math.min(100, (haveUsd / needUsd) * 100)}%` }} />
            </div>

            {/* Tier Progression Shield Diagram */}
            <div className="tier-progression-grid hardware-boot stagger-3">
              <div className="tier-shield-card">
                <div
                  className="tier-shield-badge"
                  style={{ color: "var(--tier-bronze)", borderColor: "var(--tier-bronze)" }}
                >
                  TIER 1
                </div>
                <div className="tier-shield-name" style={{ color: "var(--tier-bronze)" }}>
                  BRONZE
                </div>
                <div className="tier-shield-fee">0.30% Fee</div>
                <div className="tier-shield-req">Zero Stake · Unattested</div>
              </div>
              <div className="tier-shield-card">
                <div
                  className="tier-shield-badge"
                  style={{ color: "var(--tier-silver)", borderColor: "var(--tier-silver)" }}
                >
                  TIER 2
                </div>
                <div className="tier-shield-name" style={{ color: "var(--tier-silver)" }}>
                  SILVER
                </div>
                <div className="tier-shield-fee">0.15% Fee</div>
                <div className="tier-shield-req">Hardware Attested · TPM Enclave</div>
              </div>
              <div className={`tier-shield-card ${isCovered ? "gold-active" : ""}`}>
                <div
                  className="tier-shield-badge"
                  style={{ color: "var(--tier-gold)", borderColor: "var(--tier-gold)" }}
                >
                  {isCovered ? "ACTIVE TIER" : goldLocked ? "LOCKED · PRE-LAUNCH" : "TIER 3"}
                </div>
                <div className="tier-shield-name" style={{ color: "var(--tier-gold)" }}>
                  GOLD
                </div>
                <div className="tier-shield-fee">0.05% Fee</div>
                <div className="tier-shield-req">
                  {isCovered
                    ? "✓ FULLY BACKED BY FLEET STAKE"
                    : goldLocked
                      ? "Unlocks upon $HEPH token launch (Phase 4)"
                      : "$500 / Machine Stake Required"}
                </div>
              </div>
            </div>

            {/* Split cards: Staking Controls & Logs */}
            <div
              className="split2 hardware-boot stagger-4"
              style={{ alignItems: "start", marginTop: "24px" }}
            >
              <div className="card">
                {hephTokenAddress && isConnected && !isDemo && (
                  <div
                    style={{
                      fontSize: "12px",
                      color: "var(--mut)",
                      marginBottom: "12px",
                      display: "flex",
                      justifyContent: "space-between",
                    }}
                  >
                    <span>Wallet balance:</span>
                    <b style={{ color: "var(--ink)" }}>
                      {typeof onChainBalance === "bigint"
                        ? Number(onChainBalance / 10n ** 18n).toLocaleString("en-US")
                        : "0"}{" "}
                      $HEPH
                    </b>
                  </div>
                )}
                {!hephTokenAddress && isConnected && !isDemo && (
                  <div
                    style={{
                      fontSize: "12px",
                      color: "var(--mut)",
                      border: "1px dashed var(--line)",
                      padding: "10px 12px",
                      marginBottom: "12px",
                      background: "rgba(255, 90, 31, 0.05)",
                      lineHeight: "1.5",
                    }}
                  >
                    <span
                      style={{
                        display: "inline-block",
                        background: "rgba(255, 90, 31, 0.15)",
                        color: "var(--hot)",
                        border: "1px solid var(--hot)",
                        padding: "1px 6px",
                        fontSize: "10px",
                        fontWeight: 700,
                        letterSpacing: "0.05em",
                        marginRight: "8px",
                      }}
                    >
                      PONS V2 TOKENOMICS
                    </span>
                    {isMainnet
                      ? "Token $HEPH contract address will be linked upon public token launch on Pons V2. Mainnet staking will activate on-chain thereafter."
                      : "Token $HEPH contract address will be linked upon public token launch. Staking operates in preview mode."}
                  </div>
                )}
                <label className="field">
                  Amount ($HEPH)
                  <input
                    type="number"
                    min="0"
                    value={inputAmount}
                    onChange={(e) => setInputAmount(Number(e.target.value))}
                  />
                </label>
                <div className="stake-actions-row">
                  <button
                    type="button"
                    className="btn"
                    style={{ border: 0, cursor: "pointer" }}
                    disabled={isTransacting}
                    onClick={handleStake}
                  >
                    {isTransacting ? "Transacting..." : "Stake"}
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={isTransacting}
                    onClick={handleUnstake}
                  >
                    {isTransacting ? "Transacting..." : `Unstake (${K.cooldownDays}-day cooldown)`}
                  </button>
                </div>

                <div
                  className="hazard-stripe-moving"
                  style={{ height: "4px", width: "100%", marginTop: "24px", marginBottom: "12px" }}
                  title="Slash Protocol Guard"
                />
                {isMainnet ? (
                  <div>
                    <div className="cap" style={{ marginBottom: "8px" }}>
                      ON-CHAIN SLASHING CONDITIONS
                    </div>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: "8px",
                        fontSize: "11px",
                      }}
                    >
                      <div
                        style={{
                          border: "1px solid var(--line)",
                          padding: "8px 10px",
                          background: "rgba(255,255,255,0.02)",
                        }}
                      >
                        <b style={{ color: "var(--hot)" }}>Policy Breach (-{K.slashPolicyPct}%)</b>
                        <p style={{ color: "var(--mut)", marginTop: "4px", lineHeight: "1.4" }}>
                          Automatic execution by hook when machine swap breaches Talos daily cap.
                        </p>
                      </div>
                      <div
                        style={{
                          border: "1px solid var(--line)",
                          padding: "8px 10px",
                          background: "rgba(255,255,255,0.02)",
                        }}
                      >
                        <b style={{ color: "var(--hot)" }}>Fake Attestation (-{K.slashFakePct}%)</b>
                        <p style={{ color: "var(--mut)", marginTop: "4px", lineHeight: "1.4" }}>
                          Guardian dispute execution with {K.disputeDays}-day window upon hardware
                          tamper.
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="cap">DEMO: SIMULATE A SLASH</div>
                    <div className="pills">
                      <button
                        type="button"
                        className="pill"
                        onClick={() => handleSimulateSlash("policy")}
                      >
                        Policy violation −{K.slashPolicyPct}%
                      </button>
                      <button
                        type="button"
                        className="pill"
                        onClick={() => handleSimulateSlash("fake")}
                      >
                        Fake data −{K.slashFakePct}%
                      </button>
                    </div>
                  </>
                )}
              </div>

              <div className="card">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "12px",
                    flexWrap: "wrap",
                    gap: "8px",
                  }}
                >
                  <div className="cap">STAKE ACTIVITY LOG</div>
                  <div className="pills" role="tablist">
                    <button
                      type="button"
                      className="pill"
                      style={{ fontSize: "10px", padding: "4px 8px" }}
                      aria-pressed={historyTab === "pending"}
                      onClick={() => setHistoryTab("pending")}
                    >
                      Pending (
                      {pendingUnstakes.length +
                        (liveStakeEnabled && onChainUnbondAmount > 0 ? 1 : 0)}
                      )
                    </button>
                    <button
                      type="button"
                      className="pill"
                      style={{ fontSize: "10px", padding: "4px 8px" }}
                      aria-pressed={historyTab === "slashes"}
                      onClick={() => setHistoryTab("slashes")}
                    >
                      Slash Log ({slashLogs.length})
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    maxHeight: "240px",
                    overflowY: "auto",
                    paddingRight: "4px",
                  }}
                >
                  {historyTab === "pending" ? (
                    <>
                      {liveStakeEnabled && onChainUnbondAmount > 0 && (
                        <p style={{ marginBottom: "8px" }}>
                          {onChainUnbondAmount.toLocaleString("en-US")} $HEPH unbonding on-chain
                          (7-day cooldown).
                        </p>
                      )}
                      {pendingUnstakes.length > 0 ? (
                        <KeyValue
                          items={pendingUnstakes.map((p) => [
                            `${p.toLocaleString("en-US")} $HEPH`,
                            `unlocks in ${K.cooldownDays} days`,
                          ])}
                        />
                      ) : (
                        <p style={{ color: "var(--mut)", fontSize: "13px" }}>
                          No active pending unstake requests.
                        </p>
                      )}
                    </>
                  ) : (
                    <>
                      {slashLogs.length > 0 ? (
                        <KeyValue items={slashLogs} />
                      ) : (
                        <p style={{ color: "var(--mut)", fontSize: "13px" }}>
                          No slash events recorded for this operator.
                        </p>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Proposed Parameters */}
        <h2 style={{ fontSize: "clamp(36px,5vw,64px)", marginTop: "56px" }}>
          Proposed <span className="hot">parameters</span>
        </h2>
        <div className="g hardware-boot stagger-5" id="sp" style={{ marginTop: "20px" }}>
          {PROPOSED_PARAMS.map((c, idx) => (
            <article key={idx} className="card" data-tilt>
              <div className="cap">{c.title}</div>
              <b>{c.badge}</b>
              <p>{c.desc}</p>
            </article>
          ))}
        </div>
      </div>
    </main>
  );
}
