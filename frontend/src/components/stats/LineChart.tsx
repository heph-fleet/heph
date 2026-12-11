import type { HistoryPoint } from "@/lib/stats";
import styles from "./stats.module.css";

const W = 600;
const H = 160;
const PAD = 8;

/** A cumulative daily line, drawn on the server from the series the API returns. */
export function LineChart({ title, points }: { title: string; points: HistoryPoint[] | null }) {
  if (!points || points.length === 0) {
    return (
      <figure className={styles.chart}>
        <figcaption className="cap">{title}</figcaption>
        <p className={styles.unavailable}>Data unavailable</p>
      </figure>
    );
  }
  const max = Math.max(1, ...points.map((p) => p.value));
  const step = points.length > 1 ? (W - PAD * 2) / (points.length - 1) : 0;
  const coords = points.map((p, i) => {
    const x = PAD + i * step;
    const y = H - PAD - (p.value / max) * (H - PAD * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const first = points[0]!;
  const last = points[points.length - 1]!;
  return (
    <figure className={styles.chart}>
      <figcaption className="cap">{title}</figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${title}: ${last.value} in total on ${last.day}`}
        className={styles.svg}
      >
        <polyline points={coords.join(" ")} fill="none" stroke="var(--hot)" strokeWidth="2" />
        {points.length === 1 ? (
          <circle
            cx={coords[0]!.split(",")[0]}
            cy={coords[0]!.split(",")[1]}
            r="3"
            fill="var(--hot)"
          />
        ) : null}
      </svg>
      <div className={styles.axis}>
        <span>{first.day}</span>
        <strong>{last.value.toLocaleString("en-US")}</strong>
        <span>{last.day}</span>
      </div>
    </figure>
  );
}
