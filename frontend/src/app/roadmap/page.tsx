import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, StatStrip } from "@/components/release/ReleaseParts";
import styles from "@/components/release/release.module.css";
import {
  chainName,
  formatReleaseDate,
  listReleases,
  releaseAnchor,
  releaseChains,
  RSS_PATH,
  SITE_URL,
} from "@/lib/changelog";

export const metadata: Metadata = {
  title: "Roadmap · HEPH",
  description: "HEPH releases that are live today.",
  alternates: { canonical: `${SITE_URL}/roadmap` },
};

export default function RoadmapPage() {
  const releases = listReleases();
  const oldest = releases[releases.length - 1];
  const contractCount = releases.reduce((total, r) => total + r.contracts.length, 0);

  return (
    <main id="v-roadmap" className="view on">
      <div className="wrap page">
        <PageHeader
          eyebrow="Where HEPH is"
          title="Road"
          accent="map"
          lead="Releases that are live today. Each one links to its onchain source in the changelog."
          actions={[
            { label: "See every release", href: "/changelog", primary: true },
            { label: "RSS feed", href: RSS_PATH },
          ]}
        />

        <StatStrip
          stats={[
            { label: "Live releases", value: String(releases.length) },
            { label: "Since", value: oldest ? formatReleaseDate(oldest.releasedAt) : "—" },
            { label: "Contracts deployed", value: String(contractCount) },
          ]}
        />

        <ul className={styles.grid}>
          {releases.map((release) => (
            <li key={release.version} className={styles.tile}>
              <div className={styles.tileTop}>
                <span className={styles.version}>{release.version}</span>
                <span className={styles.live}>LIVE</span>
              </div>
              <div className={styles.tileBody}>
                <h3 className={styles.name}>{release.name}</h3>
                <time className={styles.date} dateTime={release.releasedAt}>
                  {formatReleaseDate(release.releasedAt)}
                </time>
                <p>{release.summary}</p>
                <div>
                  {releaseChains(release).map((chainId) => (
                    <span key={chainId} className={styles.chip} style={{ marginRight: "8px" }}>
                      {chainName(chainId)}
                    </span>
                  ))}
                </div>
              </div>
              <dl className={styles.metrics}>
                <div>
                  <dt>New contracts</dt>
                  <dd>{release.contracts.length}</dd>
                </div>
                <div>
                  <dt>Proof transactions</dt>
                  <dd>{release.proofs.length}</dd>
                </div>
              </dl>
              <div className={styles.tileFoot}>
                <Link
                  href={`/changelog#${releaseAnchor(release.version)}`}
                  className="btn ghost"
                  aria-label={`Details of ${release.version} ${release.name}`}
                >
                  Details →
                </Link>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
