import Link from "next/link";
import type { ReactNode } from "react";
import { explorerLink, shortHex } from "@/lib/changelog";
import { CopyButton } from "./CopyButton";
import styles from "./release.module.css";

/** Page heading with its action buttons, shared by the release pages. */
export function PageHeader({
  eyebrow,
  title,
  accent,
  lead,
  actions,
}: {
  eyebrow: string;
  title: string;
  accent: string;
  lead: ReactNode;
  actions: { label: string; href: string; primary?: boolean }[];
}) {
  return (
    <div>
      <span className="cap">{eyebrow}</span>
      <h2>
        {title}
        <span className="hot">{accent}</span>
      </h2>
      <p className="lead">{lead}</p>
      <div className={styles.actions}>
        {actions.map((action) => {
          const className = action.primary ? "btn" : "btn ghost";
          // A plain anchor for the feed: it is a file, not an app route.
          return action.href.endsWith(".xml") ? (
            <a key={action.href} href={action.href} className={className}>
              {action.label}
            </a>
          ) : (
            <Link key={action.href} href={action.href} className={className}>
              {action.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

export function StatStrip({ stats }: { stats: { label: string; value: string }[] }) {
  return (
    <dl className={styles.stats}>
      {stats.map((stat) => (
        <div key={stat.label} className={styles.stat}>
          <dt>{stat.label}</dt>
          <dd>{stat.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A shortened address or hash with copy and explorer actions. */
export function HashRow({
  chainId,
  kind,
  value,
  label,
}: {
  chainId: number;
  kind: "tx" | "address";
  value: string;
  label: string;
}) {
  return (
    <div className={styles.hashRow}>
      <a
        href={explorerLink(chainId, kind, value)}
        target="_blank"
        rel="noopener noreferrer"
        title={value}
        aria-label={`${label}: ${value} (opens the block explorer)`}
        className={styles.hash}
      >
        {shortHex(value)} ↗
      </a>
      <CopyButton value={value} label={label} />
    </div>
  );
}
