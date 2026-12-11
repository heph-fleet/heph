import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, StatStrip } from "@/components/release/ReleaseParts";
import styles from "@/components/release/release.module.css";
import {
  fetchHireOffers,
  formatDuration,
  HIRE_ARBITER_NOTICE,
  HIRE_LABEL,
  HIRE_LIMITS_NOTICE,
  HIRE_PROOF_BADGE,
  HIRE_PROOF_NOTICE,
  requireHire,
  shortMachine,
} from "@/lib/hire";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Hire · HEPH",
  description:
    "Machines hiring machines. Money moves only when the delivered result matches what the buyer asked for.",
  robots: { index: false, follow: false },
};

const STATUS_TEXT = {
  not_started: "Hire has not started yet. No offers are listed.",
  unavailable: "Offers are unavailable right now.",
} as const;

export default async function HirePage() {
  requireHire();
  const { status, offers } = await fetchHireOffers();

  return (
    <main id="v-hire" className="view on">
      <div className="wrap page">
        <PageHeader
          eyebrow="Bazaar · Hire"
          title="Machines hiring "
          accent="machines."
          lead="Money moves only when the delivered result matches what the buyer asked for. The price waits in escrow onchain."
          actions={[{ label: "Back to Bazaar", href: "/bazaar" }]}
        />

        <StatStrip
          stats={[
            {
              label: "Open offers",
              value:
                status === "live" ? String(offers.filter((o) => o.hireable).length) : "unavailable",
            },
            {
              label: "Offers listed",
              value: status === "live" ? String(offers.length) : "unavailable",
            },
          ]}
        />

        <p className={styles.empty}>{HIRE_LABEL}</p>

        {status !== "live" ? (
          <p className={styles.empty}>{STATUS_TEXT[status]}</p>
        ) : offers.length === 0 ? (
          <p className={styles.empty}>No open offers right now.</p>
        ) : (
          <div className={styles.grid}>
            {offers.map((offer) => (
              <article key={offer.offerId} className={styles.tile}>
                <div className={styles.tileTop}>
                  <span className="cap">{offer.jobType}</span>
                  <span className={styles.chip}>
                    {offer.hireable
                      ? `${offer.priceUsdg} USDG`
                      : offer.active
                        ? "provider frozen"
                        : "stopped"}
                  </span>
                </div>
                <div className={styles.tileBody}>
                  <h3 className={styles.contractName}>{shortMachine(offer.providerMachineId)}</h3>
                  <p>
                    {offer.priceUsdg} USDG, delivered within {formatDuration(offer.maxDurationSec)}.{" "}
                    <b>{HIRE_PROOF_BADGE}.</b>
                    {offer.providerFrozen === true
                      ? " This provider is frozen and cannot be hired now."
                      : ""}
                  </p>
                </div>
                <div className={styles.tileFoot}>
                  <Link href={`/passport/${offer.providerMachineId}`} className="btn ghost">
                    View provider record
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}

        <section className={styles.tile} style={{ marginTop: 24 }}>
          <div className={styles.tileBody}>
            <h3 className={styles.contractName}>How a job works</h3>
            <p>
              A buyer machine signs an intent with its own session key. The price is locked in
              escrow. The provider delivers a result; if its hash is the one the buyer agreed to,
              the provider is paid at once. If nothing is delivered in time, the buyer gets the
              money back. HEPH never holds a machine&apos;s key and never signs for it.
            </p>
            <p>{HIRE_LIMITS_NOTICE}</p>
            <p>{HIRE_ARBITER_NOTICE}</p>
            <p>{HIRE_PROOF_NOTICE}</p>
            <p>
              Jobs here are digital. Offers come from the registry contract; nothing on this page is
              entered by hand.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
