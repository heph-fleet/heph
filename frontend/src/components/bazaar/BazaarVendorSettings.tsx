"use client";

import { useState } from "react";
import { useChainId, usePublicClient, useSendTransaction } from "wagmi";
import { encodeFunctionData, formatUnits, type Address, type Hex } from "viem";
import { BAZAAR_CHAIN_ID, vendorKey } from "@heph/shared/bazaar";
import { hephAccountV3Abi } from "@heph/shared/contracts";
import { confirmTransaction } from "@/lib/confirm-tx";
import { formatWalletError } from "@/lib/walletErrors";
import { parseVendorLimits, useVendorAccount, type VendorState } from "@/lib/vendor-account";
import styles from "./bazaar.module.css";

/** Anvil: which vendors a machine's account may pay. Only the account owner can change it. */
export function BazaarVendorSettings({
  account,
  address,
  showToast,
}: {
  account: string;
  address: string | undefined;
  showToast: (message: string) => void;
}) {
  const { data, refetch } = useVendorAccount(account);
  const chainId = useChainId();
  const publicClient = usePublicClient();
  const { sendTransactionAsync } = useSendTransaction();
  const [inputs, setInputs] = useState<Record<string, { perPayment: string; daily: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!data) return null;
  const isOwner = address?.toLowerCase() === data.owner.toLowerCase();
  const rightChain = chainId === BAZAAR_CHAIN_ID;
  const usdg = (units: bigint) => formatUnits(units, 6);

  /** Simulates, sends and waits, so a refusal shows before the wallet opens. */
  const send = async (calldata: Hex) => {
    const to = account as Address;
    await publicClient!.call({ account: address as Address, to, data: calldata });
    await confirmTransaction(publicClient, await sendTransactionAsync({ to, data: calldata }));
  };

  const run = async (vendorId: string, calls: Hex[], done: string) => {
    setBusy(vendorId);
    setError(null);
    try {
      for (const calldata of calls) await send(calldata);
      showToast(done);
    } catch (err) {
      const result = formatWalletError(err);
      if (result.isCancelled) showToast("Transaction cancelled.");
      else setError(result.message);
    } finally {
      await refetch();
      setBusy(null);
    }
  };

  const setVendor = (id: string, perPayment: bigint, daily: bigint) =>
    encodeFunctionData({
      abi: hephAccountV3Abi,
      functionName: "setVendor",
      args: [vendorKey(id), perPayment, daily],
    });

  const save = (vendor: VendorState) => {
    const input = inputs[vendor.id] ?? { perPayment: "", daily: "" };
    const parsed = parseVendorLimits(
      input.perPayment,
      input.daily,
      data.dailyLimit - data.allocatedDaily + vendor.daily,
    );
    if (!parsed.ok) return setError(`${vendor.name}: ${parsed.error}`);
    const calls = [setVendor(vendor.id, parsed.perPayment, parsed.daily)];
    if (!vendor.addressAllowed && vendor.payAddress) {
      calls.unshift(
        encodeFunctionData({
          abi: hephAccountV3Abi,
          functionName: "setVendorRecipient",
          args: [vendorKey(vendor.id), vendor.payAddress, true],
        }),
      );
    }
    void run(vendor.id, calls, `${vendor.name} limits saved.`);
  };

  return (
    <div className="card" style={{ marginTop: 24 }} data-testid="bazaar-vendors">
      <div className="cap" style={{ fontWeight: 700, marginBottom: 6 }}>
        BAZAAR VENDORS
      </div>
      <p style={{ color: "var(--mut)", fontSize: 12, margin: "0 0 14px" }}>
        This machine can pay only the vendors enabled here, within their limits. Given to vendors:{" "}
        {usdg(data.allocatedDaily)} of {usdg(data.dailyLimit)} USDG per day.
        {!isOwner ? " Connect the account owner's wallet to change them." : ""}
        {isOwner && !rightChain ? " Switch your wallet to Robinhood Chain to change them." : ""}
      </p>
      {data.vendors.map((vendor) => {
        const on = vendor.daily > 0n;
        const input = inputs[vendor.id] ?? { perPayment: "", daily: "" };
        const disabled = !isOwner || !rightChain || busy !== null;
        return (
          <div
            key={vendor.id}
            style={{ borderTop: "1px solid var(--ln)", padding: "12px 0", fontSize: 12 }}
          >
            <b>{vendor.name}</b>{" "}
            <span style={{ color: on ? "var(--ok)" : "var(--mut)" }}>
              {on
                ? `Enabled · ${usdg(vendor.perPayment)} per payment · ${usdg(vendor.daily)} per day · ${usdg(vendor.remainingToday)} left today`
                : "Not enabled"}
            </span>
            <div className={styles.controls}>
              {(["perPayment", "daily"] as const).map((field) => (
                <input
                  key={field}
                  inputMode="decimal"
                  aria-label={`${vendor.name} ${field === "daily" ? "daily" : "per payment"} limit in USDG`}
                  placeholder={field === "daily" ? "Per day (USDG)" : "Per payment (USDG)"}
                  value={input[field]}
                  disabled={disabled}
                  onChange={(e) =>
                    setInputs({ ...inputs, [vendor.id]: { ...input, [field]: e.target.value } })
                  }
                  className={styles.input}
                />
              ))}
              <button
                type="button"
                className="btn"
                disabled={disabled}
                onClick={() => save(vendor)}
              >
                {busy === vendor.id ? "Waiting…" : on ? "Update" : "Enable"}
              </button>
              {on ? (
                <button
                  type="button"
                  className="btn ghost"
                  disabled={disabled}
                  onClick={() =>
                    void run(vendor.id, [setVendor(vendor.id, 0n, 0n)], `${vendor.name} disabled.`)
                  }
                >
                  Disable
                </button>
              ) : null}
            </div>
          </div>
        );
      })}
      {error ? (
        <p role="alert" style={{ color: "var(--bad)", fontSize: 12 }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
