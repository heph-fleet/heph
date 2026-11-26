"use client";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          backgroundColor: "#050505",
          color: "#EDE8DF",
          fontFamily: "monospace",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "24px",
        }}
      >
        <div
          style={{
            maxWidth: "560px",
            border: "1px solid #FF5A1F",
            padding: "24px",
            backgroundColor: "#0E0D0C",
          }}
        >
          <div style={{ color: "#FF5A1F", fontWeight: 800, fontSize: "12px", marginBottom: "8px" }}>
            HEPH PROTOCOL // SAFE FALLBACK
          </div>
          <h1 style={{ fontSize: "20px", margin: "0 0 12px" }}>HEPH · Money for Physical AI</h1>
          <p style={{ color: "#B8B0A6", fontSize: "13px", lineHeight: 1.6, margin: "0 0 16px" }}>
            A browser rendering issue interrupted the interactive view. Core resources remain
            available below.
          </p>
          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                background: "#FF5A1F",
                color: "#050505",
                border: "none",
                padding: "8px 14px",
                fontWeight: 700,
                cursor: "pointer",
                fontFamily: "monospace",
              }}
            >
              Try again
            </button>
            <a
              href="/token"
              style={{
                color: "#EDE8DF",
                border: "1px solid #3A3632",
                padding: "8px 14px",
                textDecoration: "none",
              }}
            >
              Token Page ↗
            </a>
            <a
              href="/docs"
              style={{
                color: "#EDE8DF",
                border: "1px solid #3A3632",
                padding: "8px 14px",
                textDecoration: "none",
              }}
            >
              Documentation ↗
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
