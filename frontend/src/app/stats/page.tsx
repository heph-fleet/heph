import type { Metadata } from "next";
import { TEAM_WALLET_PROMISE } from "@heph/shared/config/stats";
import { findContractAddress } from "@heph/shared/contracts";
import { releases } from "@heph/shared/roadmap";
import { PageHeader } from "@/components/release/ReleaseParts";
import { CopyForX } from "@/components/stats/CopyForX";
import { LineChart } from "@/components/stats/LineChart";
import styles from "@/components/stats/stats.module.css";
import {
  apiUrl,
  CATEGORIES,
  CHARTS,
  copyText,
  excludedList,
  fetchFeed,
  fetchHistory,
  fetchSnapshot,
  formatBreakdown,
  formatShort,
  formatTime,
  formatValue,
  HEADLINE_KEYS,
  headlineNote,
  kindShares,
  proofs,
  requireStats,
  type Stat,
  type StatOk,
} from "@/lib/stats";
import { explorerLink, shortHex } from "@/lib/changelog";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Stats · HEPH",
  description: "HEPH in numbers. Every number links to its source.",
  robots: { index: false, follow: false },
};

function KindBar({ stat }: { stat: StatOk }) {
  const shares = kindShares(stat);
  if (!shares) return null;
  return (
    <div className={styles.bar} aria-hidden="true">
      <span className={styles.barRef} style={{ width: `${shares.reference}%` }} />
      <span className={styles.barSim} style={{ width: `${shares.simulation}%` }} />
      <span className={styles.barThird} style={{ width: `${shares.thirdParty}%` }} />
    </div>
  );
}

function Unavailable({ stat }: { stat: Stat }) {
  return (
    <>
      <p className={styles.unavailable}>Data unavailable</p>
      <p className={styles.meta}>
        {stat.status === "unavailable" && stat.lastSuccessAt
          ? `Last read ${formatTime(stat.lastSuccessAt)}`
          : "Not read successfully yet"}
      </p>
    </>
  );
}

/** A main figure: a card with the number, a line of context and the machine-kind bar. */
function Figure({ stat, sub }: { stat: Stat; sub?: string | null }) {
  if (stat.status === "unavailable") {
    return (
      <li className={styles.figure}>
        <h4>{stat.label}</h4>
        <Unavailable stat={stat} />
      </li>
    );
  }
  const kinds = formatBreakdown(stat);
  return (
    <li className={styles.figure}>
      <h4>{stat.label}</h4>
      <span className={styles.value}>{formatValue(stat)}</span>
      {sub ? <p className={styles.sub}>{sub}</p> : null}
      <KindBar stat={stat} />
      {kinds ? <p className={styles.kinds}>{kinds}</p> : null}
      <p className={styles.meta}>
        <span>Block {stat.block.toLocaleString("en-US")}</span>
        <a href={stat.source} target="_blank" rel="noopener noreferrer">
          source ↗
        </a>
      </p>
    </li>
  );
}

/** A figure inside a category: one row with the number, the kind split and the source. */
function Row({ stat }: { stat: Stat }) {
  if (stat.status === "unavailable") {
    return (
      <li className={styles.row}>
        <div className={styles.rowLabel}>
          <h4>{stat.label}</h4>
          <Unavailable stat={stat} />
        </div>
      </li>
    );
  }
  const kinds = formatBreakdown(stat);
  return (
    <li className={styles.row}>
      <div className={styles.rowLabel}>
        <h4>{stat.label}</h4>
        {stat.note ? <p>{stat.note}</p> : null}
      </div>
      <span className={styles.rowValue}>{formatValue(stat)}</span>
      <div className={styles.rowKinds}>
        <KindBar stat={stat} />
        {kinds ? <span>{kinds}</span> : null}
      </div>
      <a className={styles.rowSource} href={stat.source} target="_blank" rel="noopener noreferrer">
        source ↗
      </a>
    </li>
  );
}

export default async function StatsPage() {
  requireStats();
  const [snapshot, feed, ...series] = await Promise.all([
    fetchSnapshot(),
    fetchFeed(),
    ...CHARTS.map((chart) => fetchHistory(chart.key)),
  ]);
  const stats = snapshot?.stats ?? [];
  const now = Date.now();
  const headline = HEADLINE_KEYS.map((key) => stats.find((s) => s.key === key)).filter(
    (s): s is StatOk => s?.status === "ok",
  );
  const seriesOf = (key: string) => series[CHARTS.findIndex((c) => c.key === key)] ?? null;
  const claims = proofs(stats);
  const present = CATEGORIES.filter((c) => stats.some((s) => s.category === c.id));
  const excluded = excludedList(stats);
  const token = findContractAddress(4663, "HEPH");

  return (
    <main id="v-stats" className="view on">
      <div className="wrap page">
        <PageHeader
          eyebrow="Stats · live from Robinhood Chain"
          title="HEPH in "
          accent="numbers."
          lead="Every number links to its source. Computed from the chain and from HEPH records, never typed in."
          actions={[
            { label: "How we count", href: "#how-we-count", primary: true },
            { label: "Changelog", href: "/changelog" },
          ]}
        />

        {snapshot ? (
          <p className={styles.status}>
            <strong>
              <span className={styles.dot} aria-hidden="true" />
              Updated {formatTime(snapshot.asOf)}
            </strong>
            <span>
              {snapshot.block ? `Block ${snapshot.block.toLocaleString("en-US")} · ` : ""}
              refreshed every 10 minutes
            </span>
          </p>
        ) : (
          <p className={styles.banner} role="status">
            Data unavailable. The figures could not be read just now, so none are shown.
          </p>
        )}

        {claims.length > 0 ? (
          <ul className={styles.proofs} aria-label="Proofs">
            {claims.map((claim) => (
              <li key={claim.key} className={styles.proof}>
                <span>Proof</span>
                <strong>{claim.value}</strong>
                <p>{claim.text}</p>
                <a
                  href={apiUrl(`/v1/stats/${claim.key}/items`)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  source ↗
                </a>
              </li>
            ))}
          </ul>
        ) : null}

        {headline.length > 0 ? (
          <section className={styles.section} aria-label="Main figures">
            <div className={styles.sectionHead}>
              <h3>Main figures</h3>
              <p className={styles.legend}>
                <span>
                  <i className={styles.ref} />
                  REF
                </span>
                <span>
                  <i className={styles.sim} />
                  SIM
                </span>
                <span>
                  <i className={styles.third} />
                  Third-party
                </span>
              </p>
            </div>
            <ul className={styles.grid}>
              {headline.map((stat) => (
                <Figure
                  key={stat.key}
                  stat={stat}
                  sub={headlineNote(stat, stats, seriesOf(stat.key), now)}
                />
              ))}
            </ul>
          </section>
        ) : null}

        {present.length > 0 ? (
          <nav className={styles.jump} aria-label="Categories">
            <span>JUMP TO</span>
            {present.map((category) => (
              <a key={category.id} href={`#${category.id}`}>
                {category.title}
              </a>
            ))}
          </nav>
        ) : null}

        {snapshot ? (
          <div className={styles.split}>
            {feed.length > 0 ? (
              <section className={styles.splitMain} aria-label="Recent activity">
                <div className={styles.sectionHead}>
                  <h3>Recent activity</h3>
                </div>
                <ul className={styles.feed}>
                  {feed.map((event) => (
                    <li key={`${event.tag}-${event.url}`}>
                      <a href={event.url} target="_blank" rel="noopener noreferrer">
                        <span className={styles.tag}>{event.tag}</span>
                        <span className={styles.feedText}>
                          {event.label}
                          {event.kind ? <small>{event.kind} machine</small> : null}
                        </span>
                        <span className={styles.feedWhen}>
                          {formatShort(event.timestamp)}
                          {event.txHash ? <small>{shortHex(event.txHash)} ↗</small> : null}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <section className={styles.splitSide} aria-label="Daily totals">
              <div className={styles.sectionHead}>
                <h3>Day by day</h3>
              </div>
              <div className={styles.charts}>
                {CHARTS.map((chart, index) => (
                  <LineChart key={chart.key} title={chart.title} points={series[index] ?? null} />
                ))}
              </div>
            </section>
          </div>
        ) : null}

        {CATEGORIES.map((category) => {
          const inCategory = stats.filter((s) => s.category === category.id);
          if (inCategory.length === 0) return null;
          const text = copyText(category, stats, releases, now);
          return (
            <section
              key={category.id}
              id={category.id}
              className={styles.section}
              aria-label={category.title}
            >
              <div className={styles.sectionHead}>
                <h3>
                  {category.title}
                  <small>
                    {inCategory.length} figure{inCategory.length === 1 ? "" : "s"}
                  </small>
                </h3>
                {text ? <CopyForX text={text} label={category.title} /> : null}
              </div>
              <ul className={styles.rows}>
                {inCategory.map((stat) => (
                  <Row key={stat.key} stat={stat} />
                ))}
              </ul>
              {category.id === "token" && token ? (
                <p className={styles.promise}>
                  Team wallet promise: holds at least{" "}
                  {TEAM_WALLET_PROMISE.minHeph.toLocaleString("en-US")} $HEPH until{" "}
                  {formatDay(TEAM_WALLET_PROMISE.until)}. Checked {TEAM_WALLET_PROMISE.checkedEvery}{" "}
                  by {TEAM_WALLET_PROMISE.checkedBy}.{" "}
                  <a
                    href={`${TEAM_WALLET_PROMISE.keptUrl}${token}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    See it on Sigil Kept ↗
                  </a>
                </p>
              ) : null}
            </section>
          );
        })}

        <section id="how-we-count" className={styles.section} aria-label="How we count">
          <div className={styles.howGrid}>
            <div>
              <div className={styles.sectionHead}>
                <h3>How we count</h3>
              </div>
              <div className={styles.how}>
                <ul>
                  <li>
                    Every number is computed from Robinhood Chain and Anamnesis records. None is
                    typed by hand.
                  </li>
                  <li>
                    Machines are shown by kind: reference (REF, owned by HEPH), simulation (SIM) and
                    third-party. They are never added into one number without that split.
                  </li>
                  <li>
                    A machine purchase is a payment from a machine&apos;s own account to a listed
                    vendor address. A payment from an operator wallet is not counted.
                  </li>
                  <li>
                    If a source cannot be read, the figure says &quot;Data unavailable&quot; and the
                    time it last worked. An old number is never shown as new.
                  </li>
                  <li>
                    Figures from the indexer can trail the newest block by a short time. Each figure
                    shows the block it was read at.
                  </li>
                  <li>Memory chains intact checks that every record links to the one before it.</li>
                </ul>
                <pre className={styles.code}>
                  {`# no API key needed\nGET /v1/stats\nGET /v1/stats/<key>/items\nGET /v1/stats/history?key=<key>`}
                </pre>
                <p>
                  <a href={apiUrl("/v1/stats")} target="_blank" rel="noopener noreferrer">
                    {apiUrl("/v1/stats")} ↗
                  </a>
                </p>
              </div>
            </div>
            <div>
              <div className={styles.sectionHead}>
                <h3>Test transactions left out</h3>
              </div>
              <div className={styles.how}>
                {excluded.length > 0 ? (
                  <ul>
                    {excluded.map((item) => (
                      <li key={item.tx}>
                        <a
                          href={explorerLink(4663, "tx", item.tx)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {shortHex(item.tx)} ↗
                        </a>{" "}
                        {item.reason}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>None.</p>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

function formatDay(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
