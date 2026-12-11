"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { formatUnits } from "viem";
import { BAZAAR_CHAIN_ID } from "@heph/shared/bazaar";
import { getExplorerBaseUrl } from "@heph/shared/chains";
import { API_BASE_URL } from "@/lib/api";
import { formatUtc, shortHex } from "@/lib/passport-format";
import type { VendorAccount } from "@/lib/vendor-account";
import styles from "./bazaar.module.css";

interface Purchase {
  vendorId: string;
  amountUsdg: string;
  txHash: string;
  timestamp: number;
}

/** The passport's Bazaar tab: limits from the account, purchases from machine records. */
export function PassportBazaarPanel({
  machineId,
  account,
}: {
  machineId: string;
  account: VendorAccount;
}) {
  // undefined while loading, null when the records cannot be read.
  const [purchases, setPurchases] = useState<Purchase[] | null | undefined>(undefined);

  useEffect(() => {
    let mounted = true;
    fetch(`${API_BASE_URL}/v1/bazaar/machines/${machineId}`, { cache: "no-store" })
      .then(async (res) => (res.ok ? (await res.json()).data.recentPurchases : null))
      .catch(() => null)
      .then((list) => mounted && setPurchases(list));
    return () => {
      mounted = false;
    };
  }, [machineId]);

  const enabled = account.vendors.filter((v) => v.daily > 0n);
  const usdg = (units: bigint) => `${formatUnits(units, 6)} USDG`;

  return (
    <>
      <div className="card tbltop">
        <div className="cap" style={{ marginBottom: 12, fontWeight: 700 }}>
          ENABLED VENDORS · READ FROM THE MACHINE ACCOUNT
        </div>
        {enabled.length === 0 ? (
          <p style={{ color: "var(--mut)", fontSize: 12 }}>No vendor is enabled right now.</p>
        ) : (
          <table className={`tbl ${styles.table}`}>
            <thead>
              <tr>
                <th>Vendor</th>
                <th>Per payment</th>
                <th>Per day</th>
                <th>Left today</th>
              </tr>
            </thead>
            <tbody>
              {enabled.map((v) => (
                <tr key={v.id}>
                  <td data-label="Vendor">
                    <Link href={`/bazaar/${v.id}`} style={{ color: "var(--hot)" }}>
                      {v.name}
                    </Link>
                  </td>
                  <td data-label="Per payment">{usdg(v.perPayment)}</td>
                  <td data-label="Per day">{usdg(v.daily)}</td>
                  <td data-label="Left today">{usdg(v.remainingToday)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card tbltop" style={{ marginTop: 20 }}>
        <div className="cap" style={{ marginBottom: 12, fontWeight: 700 }}>
          RECENT MACHINE PURCHASES
        </div>
        {!purchases?.length ? (
          <p style={{ color: "var(--mut)", fontSize: 12 }}>
            {purchases === undefined
              ? "Loading purchase records…"
              : purchases === null
                ? "Purchase records are unavailable right now."
                : "No machine purchase recorded yet."}
          </p>
        ) : (
          <table className={`tbl ${styles.table}`}>
            <thead>
              <tr>
                <th>Vendor</th>
                <th>Amount</th>
                <th>Timestamp (UTC)</th>
                <th>Explorer</th>
              </tr>
            </thead>
            <tbody>
              {purchases.map((p) => (
                <tr key={`${p.txHash}-${p.timestamp}`}>
                  <td data-label="Vendor">
                    {account.vendors.find((v) => v.id === p.vendorId)?.name ?? p.vendorId}
                  </td>
                  <td data-label="Amount">{p.amountUsdg} USDG</td>
                  <td data-label="Time">{formatUtc(p.timestamp)}</td>
                  <td data-label="Explorer">
                    <a
                      href={`${getExplorerBaseUrl(BAZAAR_CHAIN_ID)}/tx/${p.txHash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "var(--hot)" }}
                    >
                      {shortHex(p.txHash)} ↗
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
