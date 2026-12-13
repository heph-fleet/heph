import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, StatStrip } from "@/components/release/ReleaseParts";
import styles from "@/components/release/release.module.css";
import { listings, vendors } from "@heph/shared/bazaar";
import {
  categoriesOf,
  fetchVendorStats,
  NOTICE,
  requireBazaar,
  usedCategories,
  vendorsIn,
} from "@/lib/bazaar";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Bazaar · HEPH",
  description: "Services robots can buy with their own wallets.",
  robots: { index: false, follow: false },
};

export default async function BazaarPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  requireBazaar();
  const { category } = await searchParams;
  const stats = await fetchVendorStats();
  const total = stats ? Object.values(stats).reduce((sum, v) => sum + v.purchases, 0) : null;

  return (
    <main id="v-bazaar" className="view on">
      <div className="wrap page">
        <PageHeader
          eyebrow="Bazaar"
          title="Where machines "
          accent="shop."
          lead="Services robots can buy with their own wallets. Every vendor capped, every purchase onchain."
          actions={[
            { label: "List your service", href: "/bazaar/apply", primary: true },
            { label: "Hire", href: "/bazaar/hire" },
            { label: "How it works", href: "/docs/bazaar" },
          ]}
        />

        <StatStrip
          stats={[
            { label: "Vendors", value: String(vendors.length) },
            { label: "Services", value: String(listings.length) },
            { label: "Machine purchases", value: total === null ? "unavailable" : String(total) },
          ]}
        />

        <nav className={styles.jump} aria-label="Filter by category">
          <span className="cap">Category</span>
          <Link href="/bazaar" className={styles.chip}>
            all
          </Link>
          {usedCategories().map((name) => (
            <Link key={name} href={`/bazaar?category=${name}`} className={styles.chip}>
              {name}
            </Link>
          ))}
        </nav>

        <div className={styles.grid}>
          {vendorsIn(category).map((vendor) => (
            <article key={vendor.id} className={styles.tile}>
              <div className={styles.tileTop}>
                <span className="cap">{categoriesOf(vendor.id).join(" · ")}</span>
                <span className={styles.chip}>{vendor.status}</span>
              </div>
              <div className={styles.tileBody}>
                <div className={styles.vendorNameRow}>
                  {vendor.logoApproved && vendor.logo ? (
                    <img
                      src={vendor.logo}
                      alt={`${vendor.name} logo`}
                      className={styles.vendorLogo}
                    />
                  ) : null}
                  <h3 className={styles.contractName}>{vendor.name}</h3>
                </div>
                <p>{vendor.description}</p>
                <span className="cap">
                  Machine purchases: {stats?.[vendor.id]?.purchases ?? "unavailable"}
                </span>
              </div>
              <div className={styles.tileFoot}>
                <Link href={`/bazaar/${vendor.id}`} className="btn ghost">
                  View services
                </Link>
              </div>
            </article>
          ))}
        </div>

        <p className={styles.empty}>{NOTICE}</p>
      </div>
    </main>
  );
}
