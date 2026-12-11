import type { Metadata } from "next";
import Link from "next/link";
import { HashRow, PageHeader, StatStrip } from "@/components/release/ReleaseParts";
import styles from "@/components/release/release.module.css";
import {
  chainName,
  contractPurpose,
  formatReleaseDate,
  listReleases,
  plural,
  releaseAnchor,
  resolveContracts,
  SITE_URL,
} from "@/lib/changelog";

export const metadata: Metadata = {
  title: "Contracts · HEPH",
  description: "Contracts deployed by each HEPH release.",
  alternates: { canonical: `${SITE_URL}/docs/contracts` },
};

export default function ContractsPage() {
  // Oldest release first, so the core contracts lead the list.
  const rows = [...listReleases()]
    .reverse()
    .flatMap((release) => resolveContracts(release).map((contract) => ({ ...contract, release })));
  const chainIds = [...new Set(rows.map((row) => row.chainId))];

  return (
    <main id="v-contracts" className="view on">
      <div className="wrap page">
        <PageHeader
          eyebrow="Docs"
          title="Con"
          accent="tracts"
          lead="Every contract listed in the changelog, grouped by chain. Check source verification on the block explorer."
          actions={[
            { label: "View changelog", href: "/changelog", primary: true },
            { label: "Docs", href: "/docs" },
          ]}
        />

        <StatStrip
          stats={[
            { label: "Contracts", value: String(rows.length) },
            { label: "Chains", value: String(chainIds.length) },
          ]}
        />

        {chainIds.map((chainId) => {
          const onChain = rows.filter((row) => row.chainId === chainId);
          return (
            <section key={chainId} className={styles.group}>
              <div className={styles.groupHead}>
                <h3>{chainName(chainId)}</h3>
                <span className="cap">
                  Chain ID {chainId} · {plural(onChain.length, "contract")}
                </span>
              </div>
              <ul className={styles.grid}>
                {onChain.map((row) => (
                  <li key={row.name} className={styles.tile}>
                    <div className={styles.tileTop}>
                      <Link
                        href={`/changelog#${releaseAnchor(row.release.version)}`}
                        className={styles.version}
                      >
                        {row.release.version}
                      </Link>
                      <span className={styles.date}>{row.release.name}</span>
                    </div>
                    <div className={styles.tileBody}>
                      <h4 className={styles.contractName}>{row.name}</h4>
                      <p>{contractPurpose(row.name)}</p>
                      <HashRow
                        chainId={row.chainId}
                        kind="address"
                        value={row.address}
                        label={`${row.name} address`}
                      />
                    </div>
                    <div className={styles.tileFoot}>
                      <div className={styles.deploy} style={{ marginTop: 0 }}>
                        Deployed {formatReleaseDate(row.release.releasedAt)} · tx
                        <HashRow
                          chainId={row.chainId}
                          kind="tx"
                          value={row.deployTx}
                          label={`${row.name} deploy transaction`}
                        />
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </main>
  );
}
