/** In-memory fixed-window rate limit per key (IP). Sufficient for a single replica (R-PASS-14). */
export function createRateLimiter(opts: {
  limit: number;
  windowMs: number;
  now?: () => number;
  maxKeys?: number;
}) {
  const now = opts.now ?? Date.now;
  const maxKeys = opts.maxKeys ?? 10_000;
  const buckets = new Map<string, { start: number; count: number }>();
  return {
    hit(key: string): { ok: true } | { ok: false; retryAfterSec: number } {
      const t = now();
      if (buckets.size > maxKeys) {
        for (const [k, b] of buckets) if (t - b.start >= opts.windowMs) buckets.delete(k);
        if (buckets.size > maxKeys) buckets.clear(); // memory bound: reset rather than grow without limit
      }
      const b = buckets.get(key);
      if (!b || t - b.start >= opts.windowMs) {
        buckets.set(key, { start: t, count: 1 });
        return { ok: true };
      }
      b.count++;
      if (b.count > opts.limit) {
        return {
          ok: false,
          retryAfterSec: Math.max(1, Math.ceil((b.start + opts.windowMs - t) / 1000)),
        };
      }
      return { ok: true };
    },
  };
}
