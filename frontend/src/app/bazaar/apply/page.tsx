import type { Metadata } from "next";
import Link from "next/link";
import { requireBazaar } from "@/lib/bazaar";
import { ApplyForm } from "./ApplyForm";
import styles from "./apply.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "List your service · HEPH Bazaar",
  robots: { index: false, follow: false },
};

export default function ApplyPage() {
  requireBazaar();
  return (
    <main id="v-bazaar-apply" className="view on">
      <div className="wrap page">
        <div className={styles.card}>
          <div className={styles.head}>
            <span className="cap">Bazaar</span>
            <h1 className={styles.title}>
              List your <em>service</em>
            </h1>
            <p className={styles.lead}>
              Tell us what robots can buy from you. Applications go to the HEPH team and are not
              published automatically.
            </p>
            <Link href="/bazaar" className={styles.back}>
              ← All vendors
            </Link>
          </div>
          <ApplyForm />
        </div>
      </div>
    </main>
  );
}
