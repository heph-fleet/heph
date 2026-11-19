"use client";

import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { DATA_SOURCE, useBurnEvents } from "@/lib/api";
import { activeTheme, canvasPalette } from "@/lib/theme";
import { getActiveChain } from "@heph/shared/chains";

interface Ember {
  x: number;
  y: number;
  vx: number;
  vy: number;
  a: number; // amount
  r: number; // radius
  c: boolean; // true = creator fee, false = protocol rev
}

interface BurnEventItem {
  text: string;
  tx: string;
  color?: string;
}

type StreamMode = "Live on-chain" | "Sample stream" | "Pre-launch";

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
  const isMainnet = activeChain.id === 4663;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fwRef = useRef(800);
  const [streamMode, setStreamMode] = useState<StreamMode>(() =>
    isMainnet || DATA_SOURCE === "api" ? "Live on-chain" : "Sample stream",
  );
  const [totalForged, setTotalForged] = useState<number>(0);
  const [creatorBurned, setCreatorBurned] = useState<number>(0);
  const [protocolBurned, setProtocolBurned] = useState<number>(0);
  const [events, setEvents] = useState<BurnEventItem[]>([]);

  const availableModes = useMemo<readonly StreamMode[]>(() => {
    if (isMainnet) {
      return ["Live on-chain", "Pre-launch"] as const;
    }
    return DATA_SOURCE === "api"
      ? (["Live on-chain", "Sample stream", "Pre-launch"] as const)
      : (["Sample stream", "Pre-launch"] as const);
  }, [isMainnet]);

  useEffect(() => {
    if (isMainnet && streamMode === "Sample stream") {
      setStreamMode("Live on-chain");
    }
  }, [isMainnet, streamMode]);

  const { data: apiBurnData } = useBurnEvents();

  const stateRef = useRef({
    streamMode,
    creatorBurned: 0,
    protocolBurned: 0,
    shownTotal: 0,
    embers: [] as Ember[],
    seenBurnIds: new Set<string>(),
  });

  stateRef.current.streamMode = streamMode;

  const pushEvent = useCallback((item: BurnEventItem) => {
    setEvents((prev) => [item, ...prev.slice(0, 6)]);
  }, []);

  const handleModeChange = (newMode: StreamMode) => {
    setStreamMode(newMode);
    stateRef.current.embers = [];
    stateRef.current.creatorBurned = 0;
    stateRef.current.protocolBurned = 0;
    stateRef.current.shownTotal = 0;
    stateRef.current.seenBurnIds.clear();
    stateRef.current.protocolBurned = 0;
    stateRef.current.shownTotal = 0;
    setCreatorBurned(0);
    setProtocolBurned(0);
    setTotalForged(0);
    setEvents([]);

    if (newMode === "Pre-launch") {
      setEvents([
        {
          text: "No Forged events yet",
          tx: "launch WK 10",
        },
      ]);
    } else if (
      newMode === "Live on-chain" &&
      (!apiBurnData || apiBurnData.recentBurns.length === 0)
    ) {
      setEvents([
        {
          text: "No Forged events yet",
          tx: `${activeChain.name} (Chain ${activeChain.id})`,
          color: "var(--mut)",
        },
      ]);
    }
  };

  // Sync live burns when streamMode is Live on-chain.
  // Visual embers are only spawned for NEW burns (not random) so the animation
  // reflects real on-chain activity.
  useEffect(() => {
    if (streamMode === "Live on-chain" && apiBurnData) {
      const rawTotal = BigInt(apiBurnData.totalBurnedHeph || "0");
      const numTotal = rawTotal > 10n ** 15n ? Number(rawTotal / 10n ** 18n) : Number(rawTotal);
      setTotalForged(numTotal);

      // Estimate 30% creator fee / 20% protocol fee distribution
      setCreatorBurned(Math.round(numTotal * 0.6));
      setProtocolBurned(Math.round(numTotal * 0.4));

      if (apiBurnData.recentBurns.length > 0) {
        const fresh = apiBurnData.recentBurns.filter(
          (b) => !stateRef.current.seenBurnIds.has(`${b.txHash}:${b.amountHeph}`),
        );
        for (const b of fresh) {
          stateRef.current.seenBurnIds.add(`${b.txHash}:${b.amountHeph}`);
        }
        // Spawn one ember per new burn, size proportional to the amount (log scale).
        for (const b of fresh.slice(0, 8)) {
          const amt = Number(b.amountHeph || "0");
          const mag = Number.isFinite(amt) && amt > 0 ? Math.log10(amt + 1) : 1;
          stateRef.current.embers.push({
            // Horizontal position is decorative; ember count & size = real burn data.
            x: fwRef.current * (0.35 + Math.random() * 0.3),
            y: 30,
            vx: 0,
            vy: 1 + Math.min(2, mag / 6),
            a: amt,
            r: 1.5 + Math.min(3, mag / 4),
            c: false,
          });
        }
        setEvents(
          apiBurnData.recentBurns.slice(0, 6).map((b) => ({
            text: `Forged(${b.amountHeph}) · ${b.source}`,
            tx: `tx ${b.txHash.slice(0, 10)}…`,
            color: b.source.toLowerCase().includes("creator") ? "#FF9A6B" : "#FFD27A",
          })),
        );
      } else {
        setEvents([
          {
            text: "No Forged events yet",
            tx: `${activeChain.name} (Chain ${activeChain.id})`,
            color: "var(--mut)",
          },
        ]);
      }
    }
  }, [streamMode, apiBurnData, activeChain.id, activeChain.name]);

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
      const currentMode = stateRef.current.streamMode;
      const isPrelaunch = currentMode === "Pre-launch";
      const currentLabel = canvasPalette(activeTheme()).label;
      const isLiveEmpty =
        currentMode === "Live on-chain" && (!apiBurnData || apiBurnData.recentBurns.length === 0);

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
      ctx.fillText("BURNVAULT", cx, fy + 40);
      ctx.fillText("CREATOR FEE 30%", FW * 0.25, 24);
      ctx.fillText("PROTOCOL REV 20%", FW * 0.75, 24);

      if (isPrelaunch) {
        ctx.fillText("NO BURNS YET · $HEPH LAUNCHES WK 10 (PONS V2)", cx, FH / 2);
      } else if (isLiveEmpty) {
        ctx.fillText(
          `NO BURNS YET ON ${activeChain.name.toUpperCase()} · BURNVAULT READY`,
          cx,
          FH / 2,
        );
      } else {
        // Only Sample stream mode spawns random embers. Live mode
        // only shows embers from real on-chain burns (pushed by
        // the sync effect above), so there is no fake activity.
        if (currentMode === "Sample stream" && Math.random() < 0.25) {
          const isCreator = Math.random() < 0.5;
          stateRef.current.embers.push({
            x: FW * (isCreator ? 0.25 : 0.75) + (Math.random() - 0.5) * 60,
            y: 30,
            vx: 0,
            vy: 1 + Math.random() * 1.5,
            a: 50 + Math.floor(Math.random() * 350),
            r: 1.5 + Math.random() * 2.5,
            c: isCreator,
          });
        }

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

          if (p.y >= fy) {
            if (currentMode === "Sample stream") {
              if (p.c) {
                stateRef.current.creatorBurned += p.a;
              } else {
                stateRef.current.protocolBurned += p.a;
              }

              const randHex = Math.floor(Math.random() * 1e8).toString(16);
              pushEvent({
                text: `Forged(${p.a}) · ${p.c ? "creator fee" : "protocol rev"}`,
                tx: `tx 0x${randHex}`,
                color: p.c ? "#FF9A6B" : "#FFD27A",
              });
            }
            return false;
          }
          return true;
        });

        if (currentMode === "Sample stream") {
          const currentTotal = stateRef.current.creatorBurned + stateRef.current.protocolBurned;
          stateRef.current.shownTotal += (currentTotal - stateRef.current.shownTotal) * 0.1;

          setTotalForged(Math.round(stateRef.current.shownTotal));
          setCreatorBurned(stateRef.current.creatorBurned);
          setProtocolBurned(stateRef.current.protocolBurned);
        }
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", fitCanvas);
    };
  }, [pushEvent, apiBurnData, activeChain.name]);

  const totalSum = creatorBurned + protocolBurned;
  const creatorPct = totalSum > 0 ? (creatorBurned / totalSum) * 100 : 0;

  return (
    <main id="v-burn" className="view on">
      <div className="wrap page">
        {/* Unified Industrial Terminal Status Strip */}
        <div className="terminal-status-strip hardware-boot stagger-1">
          <div className="terminal-status-left">
            <span className="terminal-led active" />
            <span style={{ color: "var(--ink)", fontWeight: 700 }}>
              BURNVAULT INCINERATION ENGINE
            </span>
            <span className="terminal-divider">/</span>
            <span style={{ color: "var(--hot)" }}>
              {streamMode === "Live on-chain"
                ? `${activeChain.name.toUpperCase()} ${activeChain.id}`
                : "EMBERS SIMULATION"}
            </span>
            <span className="terminal-divider">/</span>
            <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
              <span style={{ color: "var(--mut)" }}>Forged(uint256) STREAM</span>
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
              MODE: <b style={{ color: "var(--ink)" }}>{streamMode.toUpperCase()}</b>
            </span>
          </div>
        </div>

        <span className="cap hardware-boot stagger-1">
          {streamMode === "Live on-chain"
            ? `${activeChain.name.toUpperCase()} · EVERY BURN EMITS Forged(uint256 amount)`
            : "SAMPLE DATA · EVERY BURN EMITS Forged(uint256 amount)"}
        </span>
        <h2 className="hardware-boot stagger-1">
          Burn <span className="hot">Tracker</span>
        </h2>
        <p className="lead hardware-boot stagger-1">
          Fees fall into the BurnVault as embers and $HEPH is burned, split by fee source.
        </p>

        <div className="split hardware-boot stagger-2">
          {/* Falling Embers Canvas in Reactor Core Frame */}
          <div className="map-radar-frame reactor-breathing-core" style={{ position: "relative" }}>
            <div className="map-corner-marker tl" />
            <div className="map-corner-marker tr" />
            <div className="map-corner-marker bl" />
            <div className="map-corner-marker br" />
            <div className="map-radar-hud-bar">
              <span>[ BURNVAULT INCINERATOR CORE // 100% BURN RECORD ]</span>
              <span style={{ color: "var(--hot)" }}>● RECEPTOR ACTIVE</span>
            </div>
            <canvas ref={canvasRef} id="fire" aria-label="Embers falling into the BurnVault" />
          </div>

          {/* Panel */}
          <div className="panel hardware-boot stagger-3">
            <div className="pills">
              {availableModes.map((m) => (
                <button
                  key={m}
                  type="button"
                  className="pill"
                  aria-pressed={streamMode === m}
                  onClick={() => handleModeChange(m)}
                >
                  {m}
                </button>
              ))}
            </div>

            <div className="cap" style={{ marginTop: "16px" }}>
              $HEPH FORGED
            </div>
            <div
              id="total"
              className="hot"
              style={{
                font: "900 clamp(38px, 8.5vw, 72px)/1 var(--d)",
                wordBreak: "break-all",
              }}
            >
              <AnimatedNumber value={totalForged} />
            </div>

            <div className="cap" style={{ marginTop: "24px" }}>
              BY SOURCE {streamMode === "Live on-chain" ? "(ESTIMATED SPLIT)" : ""}
            </div>
            <dl>
              <dt>
                <span className="sw" style={{ background: "#FF9A6B" }} />
                Creator fee
              </dt>
              <dd id="t-c">
                <AnimatedNumber value={creatorBurned} />
              </dd>
              <dt>
                <span className="sw" style={{ background: "#FFD27A" }} />
                Protocol revenue
              </dt>
              <dd id="t-p">
                <AnimatedNumber value={protocolBurned} />
              </dd>
            </dl>

            <div className="bar2" style={{ marginTop: "12px", marginBottom: "20px" }}>
              <i id="bc" style={{ width: `${creatorPct}%` }} />
            </div>

            <dl>
              <dt>Creator fee</dt>
              <dd>30% burn · 70% treasury</dd>
              <dt>Protocol revenue</dt>
              <dd>20% burn · 80% operations</dd>
            </dl>

            <p className="cap" style={{ margin: "16px 0 0" }}>
              Forged(uint256) carries only the amount. Splitting by source needs the sender path or
              an extra event field (a proposal, not in the brief).
            </p>

            <div className="cap" style={{ marginTop: "24px" }}>
              EVENTS
            </div>
            <ul className="feed" id="ev">
              {events.map((ev, idx) => (
                <li key={idx}>
                  <span>{ev.text}</span>
                  <span style={{ color: ev.color }}>{ev.tx}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </main>
  );
}
