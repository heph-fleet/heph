"use client";

import { useEffect, useRef, useState, useMemo } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { useBurnEvents } from "@/lib/api";
import { burnSourceLabel, formatHeph, wholeHeph } from "@/lib/burn-format";
import { activeTheme, canvasPalette, isDarkTheme } from "@/lib/theme";
import { useTheme } from "@/providers/ThemeContext";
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

const FLEET_RAIL_SIZE = 5;

/** "Direct burn" glyph: an address transferring straight to the burn address. */
function RoverIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M8 12 L16 7 L24 12 L24 22 L16 27 L8 22 Z" stroke="currentColor" strokeWidth="2.4" />
      <line x1="16" y1="7" x2="16" y2="3" stroke="currentColor" strokeWidth="2.4" />
      <circle cx="16" cy="3" r="1.3" fill="currentColor" />
    </svg>
  );
}

/** "BurnVault burn" glyph: the vault contract sweeping accumulated fees. */
function VaultIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect x="7" y="13" width="18" height="14" rx="1" stroke="currentColor" strokeWidth="2.4" />
      <path d="M11 13 V9 a5 5 0 0 1 10 0 v4" stroke="currentColor" strokeWidth="2.4" />
    </svg>
  );
}

/** Ambient fleet-rail glyph (illustrative only, not live telemetry — see AGENTS.md §9). */
function DroneIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <circle cx="6" cy="6" r="4" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="26" cy="6" r="4" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="6" cy="26" r="4" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="26" cy="26" r="4" stroke="currentColor" strokeWidth="1.6" />
      <rect x="12" y="12" width="8" height="8" stroke="currentColor" strokeWidth="1.6" />
      <line x1="10" y1="10" x2="6" y2="6" stroke="currentColor" strokeWidth="1.6" />
      <line x1="22" y1="10" x2="26" y2="6" stroke="currentColor" strokeWidth="1.6" />
      <line x1="10" y1="22" x2="6" y2="26" stroke="currentColor" strokeWidth="1.6" />
      <line x1="22" y1="22" x2="26" y2="26" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

/** "3m ago" / "2h ago" style relative label for a unix-seconds timestamp. */
function agoLabel(unixSeconds: number): string {
  const diffMin = Math.floor((Date.now() - unixSeconds * 1000) / 60000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  return `${Math.floor(diffH / 24)}d ago`;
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
  const { theme } = useTheme();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const railRefs = useRef<Array<HTMLSpanElement | null>>([]);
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
  // Each spawn also flashes a FLEET RAIL unit and falls from that unit's x position —
  // ambient/illustrative only (AGENTS.md §9): the rail is not wired to real fleet telemetry.
  useEffect(() => {
    if (!data) return;
    const fresh = data.recentBurns.filter((b) => !stateRef.current.seenBurnIds.has(b.id));
    for (const b of fresh) stateRef.current.seenBurnIds.add(b.id);
    const stageRect = stageRef.current?.getBoundingClientRect();
    const units = railRefs.current.filter((el): el is HTMLSpanElement => el !== null);

    for (const b of fresh.slice(0, 8)) {
      const amount = wholeHeph(b.amountHeph);
      const magnitude = Math.log10(amount + 1);

      let xFrac = 0.35 + Math.random() * 0.3;
      if (units.length && stageRect && stageRect.width) {
        const unit = units[Math.floor(Math.random() * units.length)];
        unit.classList.add("flash");
        setTimeout(() => unit.classList.remove("flash"), 700);
        const r = unit.getBoundingClientRect();
        xFrac = Math.min(
          0.92,
          Math.max(0.08, (r.left + r.width / 2 - stageRect.left) / stageRect.width),
        );
      }

      stateRef.current.embers.push({
        x: fwRef.current * xFrac,
        y: 30,
        vx: 0,
        vy: 1 + Math.min(2, magnitude / 6),
        a: amount,
        r: 1.5 + Math.min(3, magnitude / 4),
        c: b.source === "burnvault",
      });
    }
  }, [data]);

  const handlePanelMouseMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    const el = panelRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    el.style.transform = `rotateX(${(-py * 4).toFixed(2)}deg) rotateY(${(px * 4).toFixed(2)}deg)`;
  };
  const handlePanelMouseLeave = () => {
    if (panelRef.current) panelRef.current.style.transform = "rotateX(0deg) rotateY(0deg)";
  };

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
      // The containment chamber is now a DOM element (see .burn-chamber below); this must
      // match its CSS height (3px cap + 53px body) so embers stop right at its lip.
      const fy = FH - 56;
      const currentLabel = canvasPalette(activeTheme()).label;

      // Radiant glow at bottom
      const gr = ctx.createRadialGradient(cx, FH, 10, cx, FH, FW * 0.45);
      gr.addColorStop(0, "rgba(255,138,61,0.7)");
      gr.addColorStop(1, "transparent");
      ctx.fillStyle = gr;
      ctx.fillRect(0, FH * 0.4, FW, FH);

      if (canvasMessage) {
        ctx.fillStyle = currentLabel;
        ctx.font = "11px Geist Mono, monospace";
        ctx.textAlign = "center";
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
  const vaultShare =
    data && total ? Math.min(100, (wholeHeph(data.bySource.burnvault) / total) * 100) : 0;
  const latestBurn = data?.recentBurns[0];
  const chamberBg = isDarkTheme(theme) ? "#1a0f0a" : "#e8dfd1";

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

        <span className="cap hot hardware-boot stagger-1">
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
          {/* Fleet → Forge → 0x…dEaD: reactor frame around the embers canvas */}
          <div
            className="map-radar-frame reactor-breathing-core burn-canvas-frame"
            style={{ position: "relative" }}
          >
            <div className="map-corner-marker tl" />
            <div className="map-corner-marker tr" />
            <div className="map-corner-marker bl" />
            <div className="map-corner-marker br" />

            <div className="map-radar-hud-bar">
              <span>
                [ FLEET <b style={{ color: "var(--hot)" }}>→</b> FORGE{" "}
                <b style={{ color: "var(--hot)" }}>→</b> 0x…dEaD ]
              </span>
              <span className="burn-hud-right">
                <span className="burn-hud-stat">
                  EVENTS <b>{data ? data.totalBurnEvents.toLocaleString("en-US") : "—"}</b>
                </span>
                <span className="burn-hud-live" style={{ color: "var(--hot)" }}>
                  {data ? (
                    <>
                      <span className="live-waveform">
                        <span className="live-waveform-bar" />
                        <span className="live-waveform-bar" />
                        <span className="live-waveform-bar" />
                        <span className="live-waveform-bar" />
                      </span>
                      LIVE
                    </>
                  ) : (
                    "○ WAITING"
                  )}
                </span>
              </span>
            </div>

            <div className="burn-legend-row">
              <span className="burn-legend-item" style={{ color: "var(--direct)" }}>
                <RoverIcon />
                Direct burn
              </span>
              <span className="burn-legend-item" style={{ color: "var(--vault)" }}>
                <VaultIcon />
                BurnVault burn
              </span>
              <span className="burn-legend-note">Spark size scales with burn amount</span>
            </div>

            <div
              className="burn-fleet-rail"
              title="Illustrative fleet motion — not live machine telemetry"
            >
              <span className="burn-rail-label">
                FLEET
                <br />
                (ambient)
              </span>
              <div className="burn-fleet-track">
                {Array.from({ length: FLEET_RAIL_SIZE }).map((_, i) => (
                  <span
                    key={i}
                    className="burn-rail-unit"
                    ref={(el) => {
                      railRefs.current[i] = el;
                    }}
                  >
                    {i % 2 === 0 ? <DroneIcon /> : <RoverIcon size={20} />}
                  </span>
                ))}
              </div>
            </div>

            <div className="burn-canvas-stage" ref={stageRef}>
              <div className="burn-stage-grid" />
              <svg className="burn-stage-chute" viewBox="0 0 100 100" preserveAspectRatio="none">
                <line x1="10" y1="2" x2="42" y2="85" />
                <line x1="30" y1="2" x2="46" y2="85" />
                <line x1="50" y1="2" x2="50" y2="85" />
                <line x1="70" y1="2" x2="54" y2="85" />
                <line x1="90" y1="2" x2="58" y2="85" />
              </svg>
              <div className="burn-radar-sweep" />
              <canvas ref={canvasRef} id="fire" aria-label="Embers falling into the burn address" />

              {latestBurn && (
                <div className="burn-event-plate">
                  <div className="sig">
                    event <b>Forged</b>(uint256 amount)
                  </div>
                  <div className="decoded">
                    <b>{formatHeph(latestBurn.amountHeph)}</b>HEPH ·{" "}
                    {burnSourceLabel(latestBurn.source)} · {latestBurn.txHash.slice(0, 10)}… ·{" "}
                    {agoLabel(latestBurn.blockTimestamp)}
                    <span className="cursor">&nbsp;</span>
                  </div>
                </div>
              )}

              <div className="burn-chamber">
                <div className="burn-chamber-cap" />
                <div className="burn-chamber-body" style={{ background: chamberBg }}>
                  <div className="burn-chamber-tape" />
                  <span className="burn-chamber-tag">CONTAINMENT CHAMBER</span>
                  <span className="burn-chamber-addr">0x…dEaD</span>
                </div>
              </div>
            </div>

            <div className="burn-forge-log">
              <div className="burn-forge-log-head">
                <span>FORGE LOG</span>
                <b>last {Math.min(8, data?.recentBurns.length ?? 0)} events</b>
              </div>
              <div className="burn-forge-log-body">
                {data?.recentBurns.slice(0, 8).map((b) => (
                  <div className="burn-log-line" key={b.id}>
                    <span
                      className="ic"
                      style={{ color: b.source === "burnvault" ? "var(--vault)" : "var(--direct)" }}
                    >
                      {b.source === "burnvault" ? <VaultIcon size={12} /> : <RoverIcon size={12} />}
                    </span>
                    <span className="t">{agoLabel(b.blockTimestamp)}</span>
                    <span
                      className="amt"
                      style={{ color: b.source === "burnvault" ? "var(--vault)" : "var(--direct)" }}
                    >
                      +{formatHeph(b.amountHeph)}
                    </span>
                    <span className="src">{burnSourceLabel(b.source)}</span>
                    <span className="tx">{b.txHash.slice(0, 10)}…</span>
                  </div>
                ))}
                {(!data || data.recentBurns.length === 0) && (
                  <div className="burn-log-line">
                    <span className="t">
                      {isLoading ? "Reading the chain…" : "No forge events yet"}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Panel */}
          <div className="burn-panel-tilt-wrap">
            <div
              className="panel hardware-boot stagger-3"
              ref={panelRef}
              onMouseMove={handlePanelMouseMove}
              onMouseLeave={handlePanelMouseLeave}
            >
              <div className="cap">$HEPH BURNED</div>
              <div className="burn-hero-row">
                <div className="burn-hero-glow" />
                <div
                  id="total"
                  className="hot"
                  style={{
                    position: "relative",
                    font: "900 clamp(38px, 8.5vw, 72px)/1 var(--d)",
                    wordBreak: "break-all",
                  }}
                >
                  {total === null ? "—" : <AnimatedNumber value={total} />}
                </div>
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
                  <span className="burn-dt-ic" style={{ color: "var(--direct)" }}>
                    <RoverIcon size={13} />
                  </span>
                  Direct burns
                </dt>
                <dd id="t-p">
                  {data ? formatHeph(data.bySource.direct) : "—"}
                  {data && <span className="burn-pct">· {Math.round(directShare)}%</span>}
                </dd>
                <dt>
                  <span className="burn-dt-ic" style={{ color: "var(--vault)" }}>
                    <VaultIcon size={13} />
                  </span>
                  BurnVault
                </dt>
                <dd id="t-c">
                  {!vaultDeployed
                    ? "Not deployed yet"
                    : data
                      ? formatHeph(data.bySource.burnvault)
                      : "—"}
                  {data && vaultDeployed && (
                    <span className="burn-pct">· {Math.round(vaultShare)}%</span>
                  )}
                </dd>
              </dl>

              <div className="burn-bar2" style={{ marginTop: "12px" }}>
                <i style={{ width: `${directShare}%`, background: "var(--direct)" }} />
                <i style={{ width: `${vaultShare}%`, background: "var(--vault)" }} />
              </div>
              {data && (
                <div className="burn-bar-caps" style={{ marginBottom: "12px" }}>
                  <span>Direct {Math.round(directShare)}%</span>
                  <span>Vault {Math.round(vaultShare)}%</span>
                </div>
              )}

              <div className="cap" style={{ marginTop: data ? "0" : "20px" }}>
                PLANNED FEE RULES (STAGE 2)
              </div>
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
                      <span className="burn-ago">{agoLabel(b.blockTimestamp)}</span>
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
      </div>
    </main>
  );
}
