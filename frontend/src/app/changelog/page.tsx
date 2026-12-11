import type { Metadata } from "next";
import { HashRow, PageHeader, StatStrip } from "@/components/release/ReleaseParts";
import styles from "@/components/release/release.module.css";
import {
  chainName,
  formatReleaseDate,
  listReleases,
  releaseAnchor,
  releaseChains,
  resolveContracts,
  plural,
  RSS_PATH,
  SITE_URL,
} from "@/lib/changelog";

export const metadata: Metadata = {
  title: "Changelog · HEPH",
  description: "Every HEPH release, with its onchain source.",
  alternates: {
    canonical: `${SITE_URL}/changelog`,
    types: { "application/rss+xml": RSS_PATH },
  },
};

export default function ChangelogPage() {
  const releases = listReleases();
  const contractCount = releases.reduce((total, r) => total + r.contracts.length, 0);

  return (
    <main id="v-changelog" className="view on">
      <div className="wrap page">
        <PageHeader
          eyebrow="Release history"
          title="Change"
          accent="log"
          lead="Every HEPH release, with its onchain source."
          actions={[
            { label: "View roadmap", href: "/roadmap", primary: true },
            { label: "RSS feed", href: RSS_PATH },
          ]}
        />

        <StatStrip
          stats={[
            { label: "Releases", value: String(releases.length) },
            { label: "Contracts deployed", value: String(contractCount) },
            { label: "Latest release", value: releases[0]?.version ?? "—" },
          ]}
        />

        <nav className={styles.jump} aria-label="Jump to a release">
          <span className="cap">Jump to</span>
          {releases.map((release) => (
            <a
              key={release.version}
              href={`#${releaseAnchor(release.version)}`}
              className={styles.chip}
            >
              {release.version}
            </a>
          ))}
        </nav>

        <ol className={styles.timeline}>
          {releases.map((release) => {
            const contracts = resolveContracts(release);
            const anchor = releaseAnchor(release.version);
            return (
              <li key={release.version} id={anchor} className={styles.entry}>
                <article className={styles.card}>
                  <div className={styles.cardHead}>
                    <h3 className={styles.title}>
                      <span className={styles.version}>{release.version}</span>
                      <a href={`#${anchor}`}>
                        <span className={styles.name}>{release.name}</span>
                      </a>
                    </h3>
                    <time className={styles.date} dateTime={release.releasedAt}>
                      {formatReleaseDate(release.releasedAt)}
                    </time>
                  </div>
                  <p className={styles.summary}>{release.summary}</p>
                  <div className={styles.tags}>
                    {releaseChains(release).map((chainId) => (
                      <span key={chainId} className={styles.chip}>
                        {chainName(chainId)}
                      </span>
                    ))}
                    <span className={styles.chip}>{plural(contracts.length, "new contract")}</span>
                    <span className={styles.chip}>
                      {plural(release.proofs.length, "proof transaction")}
                    </span>
                  </div>

                  <div className={styles.columns}>
                    <section className={styles.column}>
                      <h4 className={styles.columnTitle}>CONTRACTS DEPLOYED</h4>
                      {contracts.length === 0 ? (
                        <p className={styles.empty}>No new contract in this release.</p>
                      ) : (
                        <ul className={styles.items}>
                          {contracts.map((contract) => (
                            <li key={contract.name} className={styles.item}>
                              <span className={styles.itemName}>{contract.name}</span>
                              <span className={styles.itemNote}>{chainName(contract.chainId)}</span>
                              <HashRow
                                chainId={contract.chainId}
                                kind="address"
                                value={contract.address}
                                label={`${contract.name} address`}
                              />
                              <div className={styles.deploy}>
                                Deploy tx
                                <HashRow
                                  chainId={contract.chainId}
                                  kind="tx"
                                  value={contract.deployTx}
                                  label={`${contract.name} deploy transaction`}
                                />
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>

                    <section className={styles.column}>
                      <h4 className={styles.columnTitle}>PROOF TRANSACTIONS</h4>
                      {release.proofs.length === 0 ? (
                        <p className={styles.empty}>
                          The deploy transactions are the proof of this release.
                        </p>
                      ) : (
                        <ul className={styles.items}>
                          {release.proofs.map((proof) => (
                            <li key={proof.tx} className={styles.item}>
                              <span className={styles.itemName}>{proof.label}</span>
                              <span className={styles.itemNote}>{chainName(proof.chainId)}</span>
                              <HashRow
                                chainId={proof.chainId}
                                kind="tx"
                                value={proof.tx}
                                label={`${proof.label} transaction`}
                              />
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  </div>

                  {release.corrections?.map((note) => (
                    <p key={note} className={styles.correction}>
                      {note}
                    </p>
                  ))}
                </article>
              </li>
            );
          })}
        </ol>
      </div>
    </main>
  );
}
