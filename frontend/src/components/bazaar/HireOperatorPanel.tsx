"use client";

import { useCallback, useEffect, useState } from "react";
import { useChainId, usePublicClient, useSendTransaction } from "wagmi";
import { erc20Abi, formatUnits, type Address, type Hex } from "viem";
import { BAZAAR_CHAIN_ID } from "@heph/shared/bazaar";
import { findContractAddress } from "@heph/shared/contracts";
import { hireEscrowAbi, hireRegistryAbi } from "@heph/shared/contracts";
import { API_BASE_URL } from "@/lib/api";
import { confirmTransaction } from "@/lib/confirm-tx";
import { formatWalletError } from "@/lib/walletErrors";
import {
  activeEscrow,
  buildCreateOffer,
  buildDispute,
  buildFunding,
  buildRefund,
  buildSetActive,
  buildSetWitnessKey,
  checkFundingAmount,
  checkOffer,
  checkWitnessKey,
  jobActions,
  type HireCall,
} from "@/lib/hire-actions";
import {
  formatDuration,
  HIRE_ARBITER_NOTICE,
  HIRE_LABEL,
  HIRE_PROOF_NOTICE,
  HIRE_STATE_LABEL,
  hireUiIsOn,
  shortMachine,
  type HireJob,
  type HireOffer,
} from "@/lib/hire";
import styles from "./bazaar.module.css";

interface Snapshot {
  offers: HireOffer[];
  jobs: HireJob[];
  witnessKey: Address | null;
  allowance: bigint;
  dailyCap: bigint;
}

/**
 * Operator controls for Hire on one machine: offers, the machine's own hiring budget, and the
 * jobs that need an action. Every call is simulated first, then signed by the operator's wallet.
 * Nothing here hires: a machine hires by signing its own intent (see "Prepare a hire").
 * Hidden until both Hire contracts have an address, so it is absent before the mainnet deploy.
 */
export function HireOperatorPanel({
  machineId,
  account,
  operator,
  address,
  showToast,
}: {
  machineId: string;
  account: string;
  operator: string;
  address: string | undefined;
  showToast: (message: string) => void;
}) {
  const registry = findContractAddress(BAZAAR_CHAIN_ID, "HireRegistry") as Address | undefined;
  const escrow = findContractAddress(BAZAAR_CHAIN_ID, "HireEscrow") as Address | undefined;
  const chainId = useChainId();
  const publicClient = usePublicClient();
  const { sendTransactionAsync } = useSendTransaction();
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offer, setOffer] = useState({ jobType: "", price: "", durationHours: "" });
  const [witness, setWitness] = useState("");
  const [funding, setFunding] = useState({ allowance: "", dailyCap: "" });
  const [reasons, setReasons] = useState<Record<string, string>>({});

  const isOperator = Boolean(address && address.toLowerCase() === operator.toLowerCase());
  const rightChain = chainId === BAZAAR_CHAIN_ID;
  const mine = machineId.toLowerCase();

  const load = useCallback(async () => {
    if (!registry || !escrow || !publicClient) return;
    try {
      const [offersRes, jobsRes] = await Promise.all([
        fetch(`${API_BASE_URL}/v1/hire/offers?all=1`, { cache: "no-store" }),
        fetch(`${API_BASE_URL}/v1/hire/machines/${machineId}/jobs`, { cache: "no-store" }),
      ]);
      const offers = (await offersRes.json())?.data?.offers as HireOffer[] | undefined;
      const jobs = (await jobsRes.json())?.data?.jobs as HireJob[] | undefined;
      const usdg = (await publicClient.readContract({
        address: escrow,
        abi: hireEscrowAbi,
        functionName: "usdg",
      })) as Address;
      const [key, allowance, dailyCap] = await Promise.all([
        publicClient.readContract({
          address: registry,
          abi: hireRegistryAbi,
          functionName: "witnessKeyOf",
          args: [machineId as Hex],
        }) as Promise<Address>,
        publicClient.readContract({
          address: usdg,
          abi: erc20Abi,
          functionName: "allowance",
          args: [account as Address, escrow],
        }),
        publicClient.readContract({
          address: escrow,
          abi: hireEscrowAbi,
          functionName: "buyerDailyCap",
          args: [machineId as Hex],
        }) as Promise<bigint>,
      ]);
      setSnap({
        offers: (offers ?? []).filter((o) => o.providerMachineId.toLowerCase() === mine),
        jobs: jobs ?? [],
        witnessKey: /^0x0{40}$/i.test(key) ? null : key,
        allowance,
        dailyCap,
      });
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, [registry, escrow, publicClient, machineId, account, mine]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!hireUiIsOn() || !registry || !escrow) return null;

  const disabled = !isOperator || !rightChain || busy;

  /** Simulates every call first, so a refusal shows before the wallet opens. */
  const run = async (calls: HireCall[], done: string) => {
    setBusy(true);
    setError(null);
    try {
      for (const call of calls) {
        await publicClient!.call({ account: address as Address, to: call.to, data: call.data });
        await confirmTransaction(
          publicClient,
          await sendTransactionAsync({ to: call.to, data: call.data }),
        );
      }
      showToast(done);
    } catch (err) {
      const result = formatWalletError(err);
      if (result.isCancelled) showToast("Transaction cancelled.");
      else setError(result.message);
    } finally {
      await load();
      setBusy(false);
    }
  };

  const createOffer = () => {
    const parsed = checkOffer(offer);
    if (!parsed.ok) return setError(parsed.error);
    void run([buildCreateOffer(registry, machineId as Hex, parsed)], "Offer created.");
  };

  const saveWitness = () => {
    const key = checkWitnessKey(witness);
    if (!key) return setError("Witness key: enter a valid address that is not zero.");
    void run([buildSetWitnessKey(registry, machineId as Hex, key)], "Witness key saved.");
  };

  const saveFunding = async () => {
    const allowance = checkFundingAmount(funding.allowance, "Allowance", false);
    const cap = checkFundingAmount(funding.dailyCap, "Daily cap", true);
    if (!allowance.ok) return setError(allowance.error);
    if (!cap.ok) return setError(cap.error);
    try {
      const usdg = (await publicClient!.readContract({
        address: escrow,
        abi: hireEscrowAbi,
        functionName: "usdg",
      })) as Address;
      const { approve, setDailyCap } = buildFunding({
        account: account as Address,
        usdg,
        escrow,
        machineId: machineId as Hex,
        allowanceUnits: allowance.units,
        dailyCapUnits: cap.units,
      });
      void run([approve, setDailyCap], "Hiring budget saved.");
    } catch (err) {
      setError(formatWalletError(err).message);
    }
  };

  const usdg = (units: bigint) => formatUnits(units, 6);
  const escrowNow = snap ? activeEscrow(snap.jobs) : null;

  return (
    <div className="card" style={{ marginTop: 24 }} data-testid="hire-operator">
      <div className="cap" style={{ fontWeight: 700, marginBottom: 6 }}>
        HIRE · OFFERS, BUDGET AND JOBS
      </div>
      <p style={{ color: "var(--mut)", fontSize: 12, margin: "0 0 6px" }}>
        {HIRE_LABEL} {HIRE_ARBITER_NOTICE} {HIRE_PROOF_NOTICE}
      </p>
      <p style={{ color: "var(--mut)", fontSize: 12, margin: "0 0 14px" }}>
        {!isOperator ? "Connect the operator's wallet to change anything here. " : ""}
        {isOperator && !rightChain ? "Switch your wallet to Robinhood Chain. " : ""}
        {loadError ? "Hire data could not be read right now." : ""}
        {snap && escrowNow
          ? `In escrow now: ${usdg(escrowNow.units)} USDG across ${escrowNow.count} job(s).`
          : ""}
      </p>

      <div style={{ borderTop: "1px solid var(--ln)", padding: "12px 0", fontSize: 12 }}>
        <b>Offers of this machine</b>
        {snap && snap.offers.length === 0 ? (
          <p style={{ color: "var(--mut)" }}>No offer yet.</p>
        ) : null}
        {snap?.offers.map((o) => (
          <div key={o.offerId} className={styles.controls} style={{ marginTop: 8 }}>
            <span>
              {o.jobType} · {o.priceUsdg} USDG · {formatDuration(o.maxDurationSec)} ·{" "}
              {o.active ? "active" : "stopped"}
            </span>
            <button
              type="button"
              className="btn ghost"
              disabled={disabled}
              onClick={() =>
                void run(
                  [buildSetActive(registry, o.offerId as Hex, !o.active)],
                  o.active ? "Offer stopped." : "Offer active again.",
                )
              }
            >
              {o.active ? "Stop" : "Start again"}
            </button>
          </div>
        ))}
        <div className={styles.controls} style={{ marginTop: 10 }}>
          <input
            className={styles.input}
            aria-label="Job type"
            placeholder="Job type (data.report)"
            value={offer.jobType}
            disabled={disabled}
            onChange={(e) => setOffer({ ...offer, jobType: e.target.value })}
          />
          <input
            className={styles.input}
            aria-label="Price in USDG"
            inputMode="decimal"
            placeholder="Price (USDG, up to 0.50)"
            value={offer.price}
            disabled={disabled}
            onChange={(e) => setOffer({ ...offer, price: e.target.value })}
          />
          <input
            className={styles.input}
            aria-label="Hours to deliver"
            inputMode="decimal"
            placeholder="Hours to deliver (1 to 168)"
            value={offer.durationHours}
            disabled={disabled}
            onChange={(e) => setOffer({ ...offer, durationHours: e.target.value })}
          />
          <button type="button" className="btn" disabled={disabled} onClick={createOffer}>
            {busy ? "Waiting…" : "Create offer"}
          </button>
        </div>
      </div>

      <div style={{ borderTop: "1px solid var(--ln)", padding: "12px 0", fontSize: 12 }}>
        <b>Witness key</b>{" "}
        <span style={{ color: "var(--mut)" }}>
          {snap ? (snap.witnessKey ?? "not set. This machine cannot deliver jobs.") : "…"}
        </span>
        <div className={styles.controls} style={{ marginTop: 8 }}>
          <input
            className={styles.input}
            aria-label="Witness key address"
            placeholder="0x… address of the key on the machine"
            value={witness}
            disabled={disabled}
            onChange={(e) => setWitness(e.target.value)}
          />
          <button type="button" className="btn" disabled={disabled} onClick={saveWitness}>
            Save
          </button>
        </div>
      </div>

      <div style={{ borderTop: "1px solid var(--ln)", padding: "12px 0", fontSize: 12 }}>
        <b>Hiring budget of this machine</b>{" "}
        <span style={{ color: "var(--mut)" }}>
          {snap
            ? `Allowance ${usdg(snap.allowance)} USDG · daily cap ${usdg(snap.dailyCap)} USDG`
            : "…"}
        </span>
        <p style={{ color: "var(--mut)", margin: "6px 0" }}>
          This lets the escrow take at most the allowance from the machine&apos;s account, and at
          most the daily cap per day. Set the cap to 0 to stop this machine from hiring.
        </p>
        <div className={styles.controls}>
          <input
            className={styles.input}
            aria-label="Allowance in USDG"
            inputMode="decimal"
            placeholder="Allowance (USDG, up to 10)"
            value={funding.allowance}
            disabled={disabled}
            onChange={(e) => setFunding({ ...funding, allowance: e.target.value })}
          />
          <input
            className={styles.input}
            aria-label="Daily cap in USDG"
            inputMode="decimal"
            placeholder="Daily cap (USDG, 0 stops)"
            value={funding.dailyCap}
            disabled={disabled}
            onChange={(e) => setFunding({ ...funding, dailyCap: e.target.value })}
          />
          <button
            type="button"
            className="btn"
            disabled={disabled}
            onClick={() => void saveFunding()}
          >
            Save budget
          </button>
        </div>
      </div>

      <div style={{ borderTop: "1px solid var(--ln)", padding: "12px 0", fontSize: 12 }}>
        <b>Jobs that may need action</b>
        {snap?.jobs
          .filter((job) => {
            const a = jobActions(job, machineId);
            return a.dispute || a.refund;
          })
          .map((job) => {
            const a = jobActions(job, machineId);
            const other =
              job.buyerMachineId?.toLowerCase() === mine
                ? job.providerMachineId
                : job.buyerMachineId;
            return (
              <div key={job.jobId} style={{ marginTop: 8 }}>
                <div>
                  {job.amountUsdg ?? "?"} USDG · {HIRE_STATE_LABEL[job.state] ?? job.state} ·{" "}
                  {other ? shortMachine(other) : "unknown"}
                </div>
                <div className={styles.controls}>
                  {a.dispute ? (
                    <>
                      <input
                        className={styles.input}
                        aria-label="Reason for the dispute"
                        placeholder="Reason (only its hash goes on-chain)"
                        value={reasons[job.jobId] ?? ""}
                        disabled={disabled}
                        onChange={(e) => setReasons({ ...reasons, [job.jobId]: e.target.value })}
                      />
                      <button
                        type="button"
                        className="btn"
                        disabled={disabled || !(reasons[job.jobId] ?? "").trim()}
                        onClick={() =>
                          void run(
                            [buildDispute(escrow, job.jobId as Hex, reasons[job.jobId] ?? "")],
                            "Dispute opened.",
                          )
                        }
                      >
                        Dispute
                      </button>
                    </>
                  ) : null}
                  {a.refund ? (
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={disabled}
                      onClick={() =>
                        void run([buildRefund(escrow, job.jobId as Hex)], "Refund requested.")
                      }
                    >
                      Refund (after the deadline)
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        <p style={{ color: "var(--mut)", marginTop: 8 }}>
          The contract decides each time. A refund before the deadline is refused, and the reason is
          shown here.
        </p>
      </div>

      <div style={{ borderTop: "1px solid var(--ln)", padding: "12px 0", fontSize: 12 }}>
        <b>Prepare a hire</b>
        <p style={{ color: "var(--mut)", margin: "6px 0" }}>
          A machine hires by signing its own intent with its session key; this page cannot hire for
          it. Use the MCP tool or the script, then send the signed intent.
        </p>
        <pre style={{ whiteSpace: "pre-wrap", fontSize: 11, margin: 0 }}>
          {`MCP prepare_hire { offerId, buyerMachineId: "${machineId}", jobSpecHash, expectedResultHash }\nbun scripts/hire.ts prepare-hire <offerId> ${machineId} <jobSpecHash> <expectedResultHash> <folder>`}
        </pre>
      </div>

      {error ? (
        <p role="alert" style={{ color: "var(--bad)", fontSize: 12 }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
