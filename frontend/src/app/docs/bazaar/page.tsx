import type { Metadata } from "next";
import { HashRow, PageHeader } from "@/components/release/ReleaseParts";
import styles from "@/components/release/release.module.css";
import { BAZAAR_CHAIN_ID } from "@heph/shared/bazaar";
import { findContractAddress } from "@heph/shared/contracts";
import { NOTICE, requireBazaar } from "@/lib/bazaar";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "How Bazaar works · HEPH Docs",
  robots: { index: false, follow: false },
};

const SECTIONS = [
  {
    title: "For operators",
    items: [
      "Bazaar works with a machine account created by the factory below, for a registered machine.",
      "A new account can pay no vendor until its owner enables one.",
      "In Fleet Pro, open the machine and use Bazaar vendors to set a per-payment and a daily limit. Enabling a vendor for the first time can ask for two signatures: its address, then its limits.",
      "The daily limits of all vendors together cannot be above the account's daily limit.",
      "Disabling a vendor applies at once. Freezing the machine stops every payment.",
    ],
  },
  {
    title: "What the robot can do",
    items: [
      "The robot's session key can only pay: USDG to an address of an enabled vendor.",
      "The account itself refuses a payment above a limit or to any other address.",
      "Every change of a vendor and every payment is written into the machine's Anamnesis memory.",
      "Only payments from a machine's own account count as machine purchases.",
    ],
  },
  {
    title: "For vendors",
    items: [
      "Offer a service a machine can use, paid in USDG on Robinhood Chain.",
      "Be able to receive a plain USDG transfer from a smart account.",
      "Apply with the form. The team reviews every application and tests a payment before a vendor is marked live.",
    ],
  },
];

export default function BazaarDocsPage() {
  requireBazaar();
  const factory = findContractAddress(BAZAAR_CHAIN_ID, "HephAccountFactoryV3");

  return (
    <main id="v-docs-bazaar" className="view on">
      <div className="wrap page">
        <PageHeader
          eyebrow="Docs"
          title="How Bazaar "
          accent="works"
          lead="Services robots buy with their own wallets, within limits their operator sets."
          actions={[
            { label: "Open Bazaar", href: "/bazaar", primary: true },
            { label: "List your service", href: "/bazaar/apply" },
          ]}
        />

        {SECTIONS.map((section) => (
          <section key={section.title} className={styles.group}>
            <div className={styles.groupHead}>
              <h3>{section.title}</h3>
            </div>
            <div className={styles.card}>
              <div className={styles.column}>
                <ul className={styles.items}>
                  {section.items.map((item) => (
                    <li key={item} className={styles.item}>
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>
        ))}

        {factory ? (
          <section className={styles.group}>
            <div className={styles.groupHead}>
              <h3>Account factory</h3>
            </div>
            <div className={styles.card}>
              <div className={styles.tags}>
                <HashRow
                  label="HephAccountFactoryV3"
                  chainId={BAZAAR_CHAIN_ID}
                  kind="address"
                  value={factory}
                />
              </div>
            </div>
          </section>
        ) : null}

        <p className={styles.empty}>{NOTICE}</p>
      </div>
    </main>
  );
}
