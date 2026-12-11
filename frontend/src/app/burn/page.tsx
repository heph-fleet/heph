"use client";

import { useEffect, useRef, useState, useMemo } from "react";
import { useBurnEvents } from "@/lib/api";
import { burnSourceLabel, formatHeph, wholeHeph } from "@/lib/burn-format";
import { activeTheme, canvasPalette } from "@/lib/theme";
import { getActiveChain, getExplorerBaseUrl } from "@heph/shared/chains";
import { findContractAddress } from "@heph/shared/contracts";

interface Ember {
  x: number;
  y: number;
  vx: number;
  vy: number;
  a: number; // amount
  r: number; // radius
  c: boolean; // true = BurnVault, false = direct burn
}

function AnimatedNumber({ value }: { value: number }) {
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    let startTime: number | null = null;
    let animId: number;
    const duration = 750;

    const animate = (now: number) => {
      if (!startTime) startTime = now;
      const progress = Math.min(1, (now - startTime) / duration);
      const ease = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      setDisplay(Math.round(value * ease));

      if (progress < 1) {
        animId = requestAnimationFrame(animate);
      }
    };

    animId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animId);
  }, [value]);

  return <>{display.toLocaleString("en-US")}</>;
}

export default function BurnTrackerPage() {
  const activeChain = useMemo(() => getActiveChain(), []);
  const explorer = useMemo(() => getExplorerBaseUrl(activeChain.id), [activeChain.id]);
  const vaultDeployed = Boolean(findContractAddress(activeChain.id, "BurnVault"));
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fwRef = useRef(800);

  const { data, isLoading } = useBurnEvents();

  const stateRef = useRef({ embers: [] as Ember[], seenBurnIds: new Set<string>() });
  const canvasMessage = data
    ? data.recentBurns.length === 0
      ? "NO BURNS FOUND ONCHAIN"
      : null
    : isLoading
      ? "READING THE CHAIN…"
      : "BURN DATA UNAVAILABLE";

  // Embers are spawned only for real burns, so the animation reflects onchain activity.
  useEffect(() => {
    if (!data) return;
    const fresh = data.recentBurns.filter((b) => !stateRef.current.seenBurnIds.has(b.id));
    for (const b of fresh) stateRef.current.seenBurnIds.add(b.id);
    for (const b of fresh.slice(0, 8)) {
      const amount = wholeHeph(b.amountHeph);
      const magnitude = Math.log10(amount + 1);
      stateRef.current.embers.push({
        // Horizontal position is decorative; ember count and size come from the burn data.
        x: fwRef.current * (0.35 + Math.random() * 0.3),
        y: 30,
        vx: 0,
        vy: 1 + Math.min(2, magnitude / 6),
        a: amount,
        r: 1.5 + Math.min(3, magnitude / 4),
        c: b.source === "burnvault",
      });
    }
  }, [data]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;

    let animId: number;
    let FW = 0;
    let FH = 0;

    const fitCanvas = () => {
      const d = Math.min(window.devicePixelRatio || 1, 2);
      const r = cv.getBoundingClientRect();
      cv.width = r.width * d;
      cv.height = r.height * d;
      ctx.setTransform(d, 0, 0, d, 0, 0);
      FW = r.width;
      FH = r.height;
    };

    fitCanvas();
    fwRef.current = cv.getBoundingClientRect().width || 800;
    window.addEventListener("resize", fitCanvas);

    const render = () => {
      ctx.clearRect(0, 0, FW, FH);
      const cx = FW / 2;
      const fy = FH - 70;
      const currentLabel = canvasPalette(activeTheme()).label;

      // Radiant glow at bottom
      const gr = ctx.createRadialGradient(cx, FH, 10, cx, FH, FW * 0.45);
      gr.addColorStop(0, "rgba(255,138,61,0.7)");
      gr.addColorStop(1, "transparent");
      ctx.fillStyle = gr;
      ctx.fillRect(0, FH * 0.4, FW, FH);

      // BurnVault chamber box with breathing heat core (Adaptive across light and dark themes)
      const tNow = performance.now() / 1000;
      const chamberPulse = Math.sin(tNow * 3.5) * 8;
      const currentTheme = activeTheme();
      const isDark =
        currentTheme === "dark" || currentTheme === "switchboard" || currentTheme === "hologram";
      ctx.shadowColor = "#FF5A1F";
      ctx.shadowBlur = 14 + chamberPulse;
      ctx.fillStyle = isDark ? "#1A0F0A" : "#e8dfd1";
      ctx.fillRect(cx - 90, fy, 180, 70);
      ctx.fillStyle = "#FF5A1F";
      ctx.fillRect(cx - 90, fy, 180, 3);
      ctx.shadowBlur = 0;

      ctx.fillStyle = currentLabel;
      ctx.font = "11px Geist Mono, monospace";
      ctx.textAlign = "center";
      ctx.fillText("0x…dEaD", cx, fy + 40);

      if (canvasMessage) {
        ctx.fillText(canvasMessage, cx, FH / 2);
      } else {
        // Update and draw embers
        stateRef.current.embers = stateRef.current.embers.filter((p) => {
          p.vx += (cx - p.x) * 0.0006;
          p.x += p.vx + Math.sin(p.y * 0.05) * 0.4;
          p.y += p.vy + (p.y > FH * 0.5 ? 1.2 : 0);

          ctx.fillStyle = p.c ? "rgba(255,154,107,0.95)" : "rgba(255,210,122,0.95)";
          ctx.shadowColor = "#FF5A1F";
          ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, 6.283);
          ctx.fill();
          ctx.shadowBlur = 0;

          return p.y < fy;
        });
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", fitCanvas);
    };
  }, [canvasMessage]);

  const total = data ? wholeHeph(data.totalHephBurned) : null;
  const directShare =
    data && total ? Math.min(100, (wholeHeph(data.bySource.direct) / total) * 100) : 0;

  return (
    <main id="v-burn" className="view on">
      <div className="wrap page">
        {/* Unified Industrial Terminal Status Strip */}
        <div className="terminal-status-strip hardware-boot stagger-1">
          <div className="terminal-status-left">
            <span className="terminal-led active" />
            <span style={{ color: "var(--ink)", fontWeight: 700 }}>$HEPH BURN TRACKER</span>
            <span className="terminal-divider">/</span>
            <span style={{ color: "var(--hot)" }}>
              {activeChain.name.toUpperCase()} {activeChain.id}
            </span>
            <span className="terminal-divider">/</span>
            <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
              <span style={{ color: "var(--mut)" }}>ONCHAIN BURN STREAM</span>
              <span className="live-waveform" title="Live Burn Telemetry">
                <span className="live-waveform-bar" />
                <span className="live-waveform-bar" />
                <span className="live-waveform-bar" />
                <span className="live-waveform-bar" />
              </span>
            </div>
          </div>
          <div className="terminal-status-right">
            <span style={{ color: "var(--dim)", fontSize: "11px" }}>
              SOURCE: <b style={{ color: "var(--ink)" }}>{data ? "ONCHAIN" : "UNAVAILABLE"}</b>
            </span>
          </div>
        </div>

        <span className="cap hardware-boot stagger-1">
          {activeChain.name.toUpperCase()} · $HEPH SENT TO THE BURN ADDRESS 0x…dEaD
        </span>
        <h2 className="hardware-boot stagger-1">
          Burn <span className="hot">Tracker</span>
        </h2>
        <p className="lead hardware-boot stagger-1">
          $HEPH sent to the burn address is out of circulation for good. Total supply stays the
          same; the burned tokens can never move again.
        </p>

        <div className="split hardware-boot stagger-2">
          {/* Falling Embers Canvas in Reactor Core Frame */}
          <div className="map-radar-frame reactor-breathing-core" style={{ position: "relative" }}>
            <div className="map-corner-marker tl" />
            <div className="map-corner-marker tr" />
            <div className="map-corner-marker bl" />
            <div className="map-corner-marker br" />
            <div className="map-radar-hud-bar">
              <span>[ BURN ADDRESS // ONCHAIN RECORD ]</span>
              <span style={{ color: "var(--hot)" }}>{data ? "● LIVE" : "○ WAITING"}</span>
            </div>
            <canvas ref={canvasRef} id="fire" aria-label="Embers falling into the burn address" />
          </div>

          {/* Panel */}
          <div className="panel hardware-boot stagger-3">
            <div className="cap">$HEPH BURNED</div>
            <div
              id="total"
              className="hot"
              style={{
                font: "900 clamp(38px, 8.5vw, 72px)/1 var(--d)",
                wordBreak: "break-all",
              }}
            >
              {total === null ? "—" : <AnimatedNumber value={total} />}
            </div>
            {!data && (
              <p className="cap" role="status" style={{ marginTop: "8px" }}>
                {isLoading ? "Reading the chain…" : "Burn data is unavailable right now."}
              </p>
            )}

            <div className="cap" style={{ marginTop: "24px" }}>
              BY SOURCE
            </div>
            <dl>
              <dt>
                <span className="sw" style={{ background: "#FFD27A" }} />
                Direct burns
              </dt>
              <dd id="t-p">{data ? formatHeph(data.bySource.direct) : "—"}</dd>
              <dt>
                <span className="sw" style={{ background: "#FF9A6B" }} />
                BurnVault
              </dt>
              <dd id="t-c">
                {!vaultDeployed
                  ? "Not deployed yet"
                  : data
                    ? formatHeph(data.bySource.burnvault)
                    : "—"}
              </dd>
            </dl>

            <div className="bar2" style={{ marginTop: "12px", marginBottom: "20px" }}>
              <i id="bc" style={{ width: `${directShare}%` }} />
            </div>

            <div className="cap">PLANNED FEE RULES (STAGE 2)</div>
            <dl>
              <dt>Creator fee</dt>
              <dd>30% burn · 70% treasury</dd>
              <dt>Protocol revenue</dt>
              <dd>20% burn · 80% operations</dd>
            </dl>

            <div className="cap" style={{ marginTop: "24px" }}>
              BURNS{data ? ` (${data.totalBurnEvents})` : ""}
            </div>
            <ul className="feed" id="ev">
              {data?.recentBurns.slice(0, 10).map((b) => (
                <li key={b.id}>
                  <span>
                    {formatHeph(b.amountHeph)} HEPH · {burnSourceLabel(b.source)} ·{" "}
                    {new Date(b.blockTimestamp * 1000).toISOString().slice(0, 10)}
                  </span>
                  <a
                    href={`${explorer}/tx/${b.txHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "var(--hot)", textDecoration: "underline" }}
                  >
                    tx {b.txHash.slice(0, 10)}…
                  </a>
                </li>
              ))}
              {data && data.recentBurns.length === 0 && (
                <li>
                  <span>No burns found</span>
                </li>
              )}
            </ul>
            {data && !data.historyComplete && (
              <p className="cap" style={{ marginTop: "8px" }}>
                The total is read from the burn address balance. This list may be incomplete.
              </p>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
