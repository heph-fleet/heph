import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { HashRow, PageHeader } from "@/components/release/ReleaseParts";
import styles from "@/components/release/release.module.css";
import { BAZAAR_CHAIN_ID, vendors } from "@heph/shared/bazaar";
import { formatUtc } from "@/lib/passport-format";
import { fetchVendorStats, listingsOf, NOTICE, RECEIPT_LABEL, requireBazaar } from "@/lib/bazaar";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Bazaar vendor · HEPH",
  robots: { index: false, follow: false },
};

export default async function VendorPage({ params }: { params: Promise<{ vendor: string }> }) {
  requireBazaar();
  const { vendor: id } = await params;
  const vendor = vendors.find((v) => v.id === id);
  if (!vendor) notFound();
  const stats = (await fetchVendorStats())?.[vendor.id];

  return (
    <main id="v-bazaar-vendor" className="view on">
      <div className="wrap page">
        {vendor.logoApproved && vendor.logo ? (
          <img
            src={vendor.logo}
            alt={`${vendor.name} logo`}
            className={styles.vendorLogoLarge}
            style={{ marginBottom: "12px" }}
          />
        ) : null}
        <PageHeader
          eyebrow={`Bazaar · ${vendor.status}`}
          title={vendor.name}
          accent=""
          lead={vendor.description}
          actions={[
            { label: "All vendors", href: "/bazaar" },
            { label: "Vendor website", href: vendor.website, primary: true },
            ...(vendor.termsUrl ? [{ label: "Vendor terms", href: vendor.termsUrl }] : []),
          ]}
        />

        <section className={styles.group}>
          <div className={styles.groupHead}>
            <h3>Services</h3>
          </div>
          <div className={styles.grid}>
            {listingsOf(vendor.id).map((listing) => (
              <article key={listing.id} className={styles.tile}>
                <div className={styles.tileTop}>
                  <span className="cap">{listing.category}</span>
                  <span className={styles.chip}>{listing.status}</span>
                </div>
                <div className={styles.tileBody}>
                  <h4 className={styles.contractName}>{listing.title}</h4>
                  <p>{listing.whatRobotGets}</p>
                  <p>{listing.price}</p>
                  {listing.minTopup ? (
                    <span className="cap">Minimum top-up {listing.minTopup}</span>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.group}>
          <div className={styles.groupHead}>
            <h3>How the robot pays</h3>
          </div>
          <div className={styles.card}>
            <p className={styles.summary}>
              The machine&apos;s own account sends USDG to the vendor&apos;s address.
            </p>
            <div className={styles.tags}>
              {vendor.payAddresses.map((address) => (
                <HashRow
                  key={address}
                  label="Payment address"
                  chainId={BAZAAR_CHAIN_ID}
                  kind="address"
                  value={address}
                />
              ))}
            </div>
          </div>
        </section>

        <section className={styles.group}>
          <div className={styles.groupHead}>
            <h3>How the limits work</h3>
          </div>
          <div className={styles.card}>
            <div className={styles.column}>
              <ul className={styles.items}>
                <li className={styles.item}>
                  The operator enables each vendor and sets its per-payment and daily limits.
                </li>
                <li className={styles.item}>
                  The machine&apos;s account checks the recipient and the limits itself.
                </li>
                <li className={styles.item}>A frozen machine cannot pay any vendor.</li>
              </ul>
            </div>
          </div>
        </section>

        <section className={styles.group}>
          <div className={styles.groupHead}>
            <h3>Machine purchases</h3>
          </div>
          <div className={styles.card}>
            {!stats ? (
              <p className={styles.summary}>Purchase records are unavailable right now.</p>
            ) : stats.purchases === 0 ? (
              <p className={styles.summary}>No machine purchase recorded yet.</p>
            ) : (
              <div className={styles.column}>
                <p className={styles.summary}>
                  {stats.purchases} purchases, {stats.totalUsdg} USDG, from machine records.
                </p>
                <ul className={styles.items}>
                  {stats.recent.map((purchase) => (
                    <li key={`${purchase.txHash}-${purchase.timestamp}`} className={styles.item}>
                      <span>
                        {purchase.amountUsdg} USDG · {formatUtc(purchase.timestamp)}
                      </span>
                      <HashRow
                        label="Payment"
                        chainId={BAZAAR_CHAIN_ID}
                        kind="tx"
                        value={purchase.txHash}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </section>

        {vendor.signsReceipts ? (
          <section className={styles.group}>
            <div className={styles.groupHead}>
              <h3>Receipts verified: {stats?.receiptsVerified ?? "unavailable"}</h3>
            </div>
            <div className={styles.card}>
              <p className={styles.summary}>{RECEIPT_LABEL}</p>
            </div>
          </section>
        ) : null}

        <p className={styles.empty}>{NOTICE}</p>
      </div>
    </main>
  );
}
