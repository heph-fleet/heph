"use client";

export default function Error({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="view on">
      <div className="wrap page" style={{ maxWidth: "640px", padding: "48px 20px" }}>
        <div className="card" style={{ borderColor: "var(--hot)" }}>
          <div className="cap" style={{ color: "var(--hot)", fontWeight: 800 }}>
            HEPH // CLIENT RECOVERY
          </div>
          <h2 style={{ margin: "10px 0 8px" }}>Something went wrong loading this view.</h2>
          <p style={{ color: "var(--mut)", fontSize: "13px", lineHeight: 1.6 }}>
            Core protocol facts: HEPH provides hardware-bound identities, Talos spend limits, and
            autonomous machine settlements on Robinhood Chain.
          </p>
          <div style={{ display: "flex", gap: "10px", marginTop: "16px", flexWrap: "wrap" }}>
            <button type="button" className="btn" onClick={() => reset()}>
              Try again
            </button>
            <a href="/token" className="btn ghost">
              View $HEPH Token ↗
            </a>
            <a href="/docs" className="btn ghost">
              Read Docs ↗
            </a>
          </div>
        </div>
      </div>
    </main>
  );
}
