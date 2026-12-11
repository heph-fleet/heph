"use client";

import { useEffect, useRef, useState, useMemo, useCallback } from "react";
import Link from "next/link";
import { SAMPLE_MACHINES, MACHINE_TYPES, MACHINE_TIERS, type Machine } from "@/lib/data";
import {
  DATA_SOURCE,
  fetchMachineActivity,
  fullIdOf,
  useMachinesList,
  backendMachineToMachine,
} from "@/lib/api";
import { useTheme } from "@/providers/ThemeContext";
import { unitPhase } from "@/lib/canvas-math";
import { canvasPalette } from "@/lib/theme";
import { getActiveChain } from "@heph/shared/chains";

const RG = ["Gold", "Silver", "Bronze"] as const;
const RF = [0.26, 0.6, 0.94];

/** Angle normalization: convert to radians if the value is in degrees (> PI). */
function toRad(angle: number): number {
  return Math.abs(angle) > Math.PI ? (angle * Math.PI) / 180 : angle;
}

/** Hex #rrggbb + alpha → rgba(). For per-theme canvas colors. */
function hexA(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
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

interface FeedItem {
  id: string;
  action: string;
  amount: string;
  color?: string;
}

export default function ForgeMapPage() {
  const activeChain = useMemo(() => getActiveChain(), []);
  const isMainnet = activeChain.id === 4663;
  const { theme } = useTheme();
  const pal = useMemo(() => canvasPalette(theme), [theme]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<"cluster" | "globe">("cluster");
  const [filterTier, setFilterTier] = useState<string>("All");
  const [filterType, setFilterType] = useState<string>("All");
  const [selectedMachine, setSelectedMachine] = useState<Machine | null>(null);
  const [hoveredMachine, setHoveredMachine] = useState<Machine | null>(null);
  const [feedItems, setFeedItems] = useState<FeedItem[]>([]);
  const [isPointerDragging, setIsPointerDragging] = useState(false);

  // Local drag state for globe
  const dragRef = useRef<{ isDragging: boolean; lastX: number; moved: number; rot: number }>({
    isDragging: false,
    lastX: 0,
    moved: 0,
    rot: 0,
  });

  const hoveredRef = useRef<Machine | null>(null);

  // Live machines from API if DATA_SOURCE === "api"
  const { data: apiMachinesRes } = useMachinesList(1, 100);

  const allMachines = useMemo(() => {
    if (DATA_SOURCE === "api") {
      if (!apiMachinesRes?.data || !Array.isArray(apiMachinesRes.data)) return [];
      return apiMachinesRes.data.map(backendMachineToMachine);
    }
    return isMainnet ? [] : SAMPLE_MACHINES;
  }, [apiMachinesRes, isMainnet]);

  // Filtered machines
  const visibleMachines = useMemo(() => {
    return allMachines.filter(
      (m) =>
        (filterTier === "All" || m.tier === filterTier) &&
        (filterType === "All" || m.type === filterType),
    );
  }, [allMachines, filterTier, filterType]);

  const totalEarned = useMemo(() => allMachines.reduce((acc, m) => acc + m.e, 0), [allMachines]);
  const totalSpent = useMemo(() => allMachines.reduce((acc, m) => acc + m.s, 0), [allMachines]);
  const totalFrozen = useMemo(() => allMachines.filter((m) => m.frozen).length, [allMachines]);

  // Helper projection for globe
  const projectGlobe = useCallback(
    (lat: number, lon: number, R: number, cx: number, cy: number, rot: number) => {
      const a = lon + rot;
      const X = Math.cos(lat) * Math.sin(a);
      const Y = Math.sin(lat);
      const Z = Math.cos(lat) * Math.cos(a);
      const tl = 0.4;
      const y2 = Y * Math.cos(tl) - Z * Math.sin(tl);
      const z2 = Y * Math.sin(tl) + Z * Math.cos(tl);
      return [cx + X * R, cy - y2 * R, z2] as [number, number, number];
    },
    [],
  );

  // Clusters layout
  const layoutClusters = useCallback(
    (t: number, W: number, HH: number, cols: number, machines: Machine[]) => {
      const rows = 4 / cols;
      const cw = W / cols;
      const ch = HH / rows;
      const r = Math.min(cw, ch) * 0.4;

      MACHINE_TYPES.forEach((ty, ci) => {
        const ox = ((ci % cols) + 0.5) * cw;
        const oy = (Math.floor(ci / cols) + 0.5) * ch + 10;

        RG.forEach((tr, ri) => {
          const list = machines.filter((m) => m.type === ty && m.tier === tr);
          list.forEach((m, k) => {
            const a = (k / (list.length || 1)) * 6.283 + ri * 1.3 + t * (ri % 2 ? -0.1 : 0.1);
            const rr = r * RF[ri];
            m.p = [ox + Math.cos(a) * rr, oy + Math.sin(a) * rr + Math.sin(t * 2 + k) * 2];
            m.o = [ox, oy, r];
          });
        });
      });
    },
    [],
  );

  // Canvas size and rendering loop
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;

    let animId: number;
    let W = 0;
    let HH = 0;
    let cols = 2;

    const fitCanvas = () => {
      const parent = cv.parentElement;
      const narrow = parent ? parent.clientWidth < 560 : false;
      cols = narrow ? 1 : 2;
      cv.style.height = `${
        mode === "cluster" && narrow ? 520 : Math.min(560, window.innerHeight * 0.7)
      }px`;

      const d = Math.min(window.devicePixelRatio || 1, 2);
      const r = cv.getBoundingClientRect();
      cv.width = r.width * d;
      cv.height = r.height * d;
      ctx.setTransform(d, 0, 0, d, 0, 0);
      W = r.width;
      HH = r.height;
    };

    fitCanvas();
    window.addEventListener("resize", fitCanvas);

    const isVisible = (m: Machine) =>
      (filterTier === "All" || m.tier === filterTier) &&
      (filterType === "All" || m.type === filterType);

    const isFront = (m: Machine) => m.p && (mode !== "globe" || (m.p[2] ?? 0) > 0);

    const drawGlobe = () => {
      const R = Math.min(W, HH) * 0.38;
      const cx = W / 2;
      const cy = HH / 2;
      if (!dragRef.current.isDragging) {
        dragRef.current.rot += 0.003;
      }

      const gl = ctx.createRadialGradient(cx, cy, R * 0.6, cx, cy, R * 1.3);
      gl.addColorStop(0, "rgba(255,90,31,0.18)");
      gl.addColorStop(1, "transparent");
      ctx.fillStyle = gl;
      ctx.fillRect(0, 0, W, HH);

      for (let la = -80; la <= 80; la += 10) {
        for (let lo = 0; lo < 360; lo += 5) {
          const p = projectGlobe(la * 0.01745, lo * 0.01745, R, cx, cy, dragRef.current.rot);
          if (p[2] > 0) {
            ctx.fillStyle = hexA(pal.fg, 0.08 + p[2] * 0.4);
            ctx.fillRect(p[0], p[1], 1.6, 1.6);
          }
        }
      }

      // Radar Sonar Sweep for Globe
      const tNow = performance.now() / 1000;
      const sweepAngle = (tNow * 0.85) % (Math.PI * 2);
      ctx.save();
      ctx.translate(cx, cy);
      // Sweep beam line
      ctx.strokeStyle = "rgba(255, 90, 31, 0.45)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(sweepAngle) * R * 1.15, Math.sin(sweepAngle) * R * 1.15);
      ctx.stroke();
      // Sweep sector gradient tail
      const sweepTail = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 1.15);
      sweepTail.addColorStop(0, "rgba(255, 90, 31, 0.12)");
      sweepTail.addColorStop(1, "transparent");
      ctx.fillStyle = sweepTail;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, R * 1.15, sweepAngle - 0.45, sweepAngle);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      allMachines.forEach((m) => {
        m.p = projectGlobe(toRad(m.lat), toRad(m.lon), R, cx, cy, dragRef.current.rot);
      });
    };

    const drawClusters = (t: number) => {
      layoutClusters(t, W, HH, cols, allMachines);

      const rows = 4 / cols;
      const cw = W / cols;
      const ch = HH / rows;
      const r = Math.min(cw, ch) * 0.4;

      MACHINE_TYPES.forEach((ty, ci) => {
        const ox = ((ci % cols) + 0.5) * cw;
        const oy = (Math.floor(ci / cols) + 0.5) * ch + 10;

        const gr = ctx.createRadialGradient(ox, oy, 0, ox, oy, r * 1.2);
        gr.addColorStop(0, "rgba(255,90,31,0.22)");
        gr.addColorStop(1, "transparent");
        ctx.fillStyle = gr;
        ctx.fillRect(ox - r * 1.3, oy - r * 1.3, r * 2.6, r * 2.6);

        ctx.strokeStyle = hexA(pal.fg, 0.14);
        RF.forEach((f) => {
          ctx.beginPath();
          ctx.arc(ox, oy, r * f, 0, 6.283);
          ctx.stroke();
        });

        ctx.fillStyle = pal.label;
        ctx.font = "11px Geist Mono, monospace";
        ctx.textAlign = "center";
        const count = allMachines.filter((m) => m.type === ty && isVisible(m)).length;
        ctx.fillText(`${ty.toUpperCase()} · ${count}`, ox, oy - r - 8);
      });

      // Ambient surveillance sweep for cluster mode
      const cx = W / 2;
      const cy = HH / 2;
      const sweepAngle = (t * 0.45) % (Math.PI * 2);
      ctx.save();
      ctx.translate(cx, cy);
      const sweepR = Math.max(W, HH) * 0.55;
      ctx.strokeStyle = "rgba(255, 90, 31, 0.18)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(sweepAngle) * sweepR, Math.sin(sweepAngle) * sweepR);
      ctx.stroke();
      ctx.restore();
    };

    const render = () => {
      const t = performance.now() / 1000;
      ctx.clearRect(0, 0, W, HH);

      if (mode === "globe") {
        drawGlobe();
      } else {
        drawClusters(t);
      }

      if (allMachines.length === 0) {
        ctx.fillStyle = pal.label;
        ctx.font = "12px Geist Mono, monospace";
        ctx.textAlign = "center";
        ctx.fillText(
          DATA_SOURCE === "api"
            ? `${activeChain.name.toUpperCase()} · NO MACHINES REGISTERED YET`
            : "NO MACHINES FOUND",
          W / 2,
          HH / 2,
        );
      }

      // Render nodes with z-sorting in globe mode for accurate 3D depth
      const nodesToRender =
        mode === "globe"
          ? [...allMachines].sort((a, b) => (a.p?.[2] ?? 0) - (b.p?.[2] ?? 0))
          : allMachines;

      nodesToRender.forEach((m) => {
        if (!isVisible(m) || !isFront(m) || !m.p) return;
        const [px, py] = m.p;

        // Pulsing radar ping echo rings for active machines
        if (!m.frozen) {
          const pingPhase = unitPhase(t * 0.8 + (m.lat || 0) * 0.06 + (m.lon || 0) * 0.06);
          ctx.strokeStyle = pal.tier[m.tier];
          ctx.globalAlpha = Math.max(0, 1 - pingPhase) * 0.5;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(px, py, 4 + pingPhase * 16, 0, 6.283);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }

        ctx.fillStyle = pal.tier[m.tier];
        ctx.globalAlpha = 0.25 + 0.2 * Math.sin(t * 2 + m.lon);
        ctx.beginPath();
        ctx.arc(px, py, 9, 0, 6.283);
        ctx.fill();

        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(px, py, 4, 0, 6.283);
        ctx.fill();

        if (m.frozen) {
          ctx.strokeStyle = "#FF3B30";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(px, py, 8, 0, 6.283);
          ctx.stroke();
          ctx.lineWidth = 1;
        }
      });

      // Highlight selected or hovered machine
      const target = hoveredRef.current || selectedMachine;
      if (target && isVisible(target) && isFront(target) && target.p) {
        ctx.strokeStyle = pal.select;
        ctx.strokeRect(target.p[0] - 12, target.p[1] - 12, 24, 24);
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", fitCanvas);
    };
  }, [
    mode,
    filterTier,
    filterType,
    selectedMachine,
    projectGlobe,
    layoutClusters,
    allMachines,
    pal,
    activeChain.name,
  ]);

  // Hit-testing / node picking
  const pickNode = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const cv = canvasRef.current;
      if (!cv) return null;
      const r = cv.getBoundingClientRect();
      const px = e.clientX - r.left;
      const py = e.clientY - r.top;

      let best: Machine | null = null;
      let bd = 22;

      allMachines.forEach((m) => {
        const isVis =
          (filterTier === "All" || m.tier === filterTier) &&
          (filterType === "All" || m.type === filterType);
        const isFr = m.p && (mode !== "globe" || (m.p[2] ?? 0) > 0);
        if (!isVis || !isFr || !m.p) return;

        const d = Math.hypot(m.p[0] - px, m.p[1] - py);
        if (d < bd) {
          // In globe mode, prioritize node closer to camera (higher z) if distances are similar
          if (mode === "globe" && best && best.p && Math.abs(d - bd) < 5) {
            if ((m.p[2] ?? 0) > (best.p[2] ?? 0)) {
              best = m;
              bd = d;
            }
          } else {
            bd = d;
            best = m;
          }
        }
      });

      return best;
    },
    [filterTier, filterType, mode, allMachines],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (mode !== "globe") return;
    dragRef.current.isDragging = true;
    dragRef.current.moved = 0;
    dragRef.current.lastX = e.clientX;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Fallback if browser prevents capture
    }
    setIsPointerDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current.isDragging) {
      const dx = e.clientX - dragRef.current.lastX;
      dragRef.current.moved += Math.abs(dx);
      dragRef.current.rot += dx * 0.006;
      dragRef.current.lastX = e.clientX;
    }
    const hit = pickNode(e);
    hoveredRef.current = hit;
    setHoveredMachine(hit);
  };

  const handlePointerUp = (e?: React.PointerEvent<HTMLCanvasElement>) => {
    if (e && e.currentTarget && e.currentTarget.hasPointerCapture(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Fallback
      }
    }
    dragRef.current.isDragging = false;
    setIsPointerDragging(false);
  };

  const handleClick = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current.moved > 6) {
      dragRef.current.moved = 0;
      return;
    }
    const hit = pickNode(e);
    if (hit) {
      setSelectedMachine(hit);
    }
  };

  // Live feed: real on-chain transactions when DATA_SOURCE === "api",
  // simulation only for sample data mode.
  useEffect(() => {
    if (DATA_SOURCE !== "api") {
      const acts = [
        "↻ swap REWARD → USDG",
        "⚡ pay charging dock",
        "◇ pay map-api · data",
        "✕ swap blocked · over cap",
      ];

      const timer = setInterval(() => {
        const candidates = visibleMachines.length ? visibleMachines : allMachines;
        const m = candidates[Math.floor(Math.random() * candidates.length)];
        if (!m) return;
        const k = Math.floor(Math.random() * 4);

        const isBlocked = k === 3;
        const amount = isBlocked
          ? "REVERTED"
          : `${k ? "−" : "+"}${(Math.random() * 45 + 1).toFixed(2)}`;
        const color = isBlocked ? "#FF6B6B" : k ? "" : "#3BE08F";

        setFeedItems((prev) => [
          {
            id: m.id,
            action: acts[k],
            amount,
            color,
          },
          ...prev.slice(0, 5),
        ]);
      }, 1600);

      return () => clearInterval(timer);
    }

    // API mode: fetch real on-chain swap activity (max. 12 machines × 4 events).
    let cancelled = false;
    async function loadLiveFeed() {
      const targets = (visibleMachines.length ? visibleMachines : allMachines).slice(0, 12);
      if (targets.length === 0) {
        if (!cancelled) {
          setFeedItems([
            {
              id: activeChain.name.toUpperCase(),
              action: "Pilot not started · Awaiting on-chain activity",
              amount: "IDLE",
              color: "var(--mut)",
            },
          ]);
        }
        return;
      }
      try {
        const settled = await Promise.allSettled(
          targets.map((m) => fetchMachineActivity(fullIdOf(m), 4)),
        );
        const items = settled
          .flatMap((r, i) =>
            r.status === "fulfilled" ? r.value.map((a) => ({ a, machine: targets[i]! })) : [],
          )
          .sort((x, y) => y.a.blockTimestamp - x.a.blockTimestamp)
          .slice(0, 6)
          .map(({ a, machine }) => ({
            id: machine.id,
            action: "↻ swap → USDG",
            amount: `+${Number(a.usdgOut) / 1_000_000}`,
            color: "#3BE08F",
          }));
        if (!cancelled) {
          setFeedItems(
            items.length > 0
              ? items
              : [
                  {
                    id: activeChain.name.toUpperCase(),
                    action: "Pilot not started · Awaiting on-chain activity",
                    amount: "IDLE",
                    color: "var(--mut)",
                  },
                ],
          );
        }
      } catch {
        if (!cancelled) setFeedItems([]);
      }
    }
    void loadLiveFeed();
    const timer = setInterval(loadLiveFeed, 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [visibleMachines, allMachines, activeChain.name]);

  const displayMachine = hoveredMachine || selectedMachine;

  return (
    <main id="v-map" className="view on">
      <div className="wrap page">
        {/* Unified Industrial Terminal Status Strip */}
        <div className="terminal-status-strip hardware-boot stagger-1">
          <div className="terminal-status-left">
            <span className="terminal-led active" />
            <span style={{ color: "var(--ink)", fontWeight: 700 }}>FORGE SURVEILLANCE RADAR</span>
            <span className="terminal-divider">/</span>
            <span style={{ color: "var(--hot)" }}>
              {DATA_SOURCE === "api"
                ? `${activeChain.name.toUpperCase()} ${activeChain.id}`
                : "SIMULATION MATRIX"}
            </span>
            <span className="terminal-divider">/</span>
            <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
              <span style={{ color: "var(--mut)" }}>ACTIVE TELEMETRY</span>
              <span className="live-waveform" title="Live Orbital Sensor">
                <span className="live-waveform-bar" />
                <span className="live-waveform-bar" />
                <span className="live-waveform-bar" />
                <span className="live-waveform-bar" />
              </span>
            </div>
          </div>
          <div className="terminal-status-right">
            <span style={{ color: "var(--dim)", fontSize: "11px" }}>
              RADAR MODE: <b style={{ color: "var(--ink)" }}>{mode.toUpperCase()} VIEW</b>
            </span>
          </div>
        </div>

        <span className="cap hot hardware-boot stagger-1">
          {isMainnet || DATA_SOURCE === "api"
            ? `LIVE ${activeChain.name.toUpperCase()} · HOOK ACTIVITY`
            : "SAMPLE DATA · NO MAINNET FLEET YET"}
        </span>
        <h2 className="hardware-boot stagger-1">
          The <span className="hot">Forge Map</span>
        </h2>
        <p className="lead hardware-boot stagger-1">
          Every registered machine, coloured by tier. Switch between the cluster view and the globe.
          Hover or tap a node for its passport summary.
        </p>

        {/* Global Stats */}
        <div className="stats hardware-boot stagger-2" id="mstats">
          <div>
            <span className="cap">REGISTERED MACHINES</span>
            <b>
              <AnimatedNumber value={allMachines.length} />
            </b>
          </div>
          <div>
            <span className="cap">TOTAL USDG EARNED</span>
            <b>
              <AnimatedNumber value={totalEarned} />
            </b>
          </div>
          <div>
            <span className="cap">TOTAL USDG SPENT</span>
            <b>
              <AnimatedNumber value={totalSpent} />
            </b>
          </div>
          <div>
            <span className="cap">SHOWING</span>
            <b>
              <AnimatedNumber value={visibleMachines.length} />
            </b>
          </div>
          <div>
            <span className="cap">FROZEN</span>
            <b>
              <AnimatedNumber value={totalFrozen} />
            </b>
          </div>
        </div>

        {/* Filter Pills */}
        <div className="pills hardware-boot stagger-3" role="group" aria-label="Filter by tier">
          {["All", ...MACHINE_TIERS].map((t) => (
            <button
              key={t}
              type="button"
              className="pill"
              aria-pressed={filterTier === t}
              onClick={() => setFilterTier(t)}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="pills hardware-boot stagger-3" role="group" aria-label="Filter by type">
          {["All", ...MACHINE_TYPES].map((y) => (
            <button
              key={y}
              type="button"
              className="pill"
              aria-pressed={filterType === y}
              onClick={() => setFilterType(y)}
            >
              {y}
            </button>
          ))}
        </div>

        {/* Split View: Map + Sidebar Panel */}
        <div className="split hardware-boot stagger-4">
          <div className="mapbox map-radar-frame">
            <div className="map-corner-marker tl" />
            <div className="map-corner-marker tr" />
            <div className="map-corner-marker bl" />
            <div className="map-corner-marker br" />
            <div className="mapbar">
              <span className="cap" id="mnote">
                <span className="hide-mobile">
                  {mode === "cluster"
                    ? "CLUSTERED BY MACHINE TYPE · RINGS BY TIER"
                    : "DRAG TO SPIN · POSITIONS ILLUSTRATIVE (REGISTRY HAS NO LOCATION)"}
                </span>
                <span className="show-mobile-only">
                  {mode === "cluster" ? "CLUSTER VIEW · BY TIER" : "DRAG TO SPIN GLOBE"}
                </span>
              </span>
              <div className="seg" role="group" aria-label="Map view">
                <button
                  type="button"
                  data-m="cluster"
                  aria-pressed={mode === "cluster"}
                  onClick={() => setMode("cluster")}
                >
                  Clusters
                </button>
                <button
                  type="button"
                  data-m="globe"
                  aria-pressed={mode === "globe"}
                  onClick={() => setMode("globe")}
                >
                  Globe
                </button>
              </div>
            </div>

            <canvas
              ref={canvasRef}
              id="cl"
              style={{
                cursor: mode === "globe" ? (isPointerDragging ? "grabbing" : "grab") : "pointer",
              }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onPointerLeave={(e) => {
                handlePointerUp(e);
                hoveredRef.current = null;
                setHoveredMachine(null);
              }}
              onClick={handleClick}
            />
          </div>

          {/* Sidebar Passport Preview */}
          <div className="panel">
            <div className="cap">MACHINE PASSPORT</div>
            <div id="pp-id" style={{ font: "900 40px var(--d)" }}>
              {displayMachine ? displayMachine.id : "Select a node"}
            </div>

            <dl>
              <dt>Type</dt>
              <dd>{displayMachine ? displayMachine.type : "-"}</dd>
              <dt>Tier</dt>
              <dd className={displayMachine ? `t-${displayMachine.tier}` : ""}>
                {displayMachine
                  ? `${displayMachine.tier.toUpperCase()}${
                      displayMachine.frozen ? " · FROZEN" : ""
                    }`
                  : "-"}
              </dd>
              <dt>Earned</dt>
              <dd>{displayMachine ? `${displayMachine.e.toLocaleString("en-US")} USDG` : "-"}</dd>
              <dt>Spent</dt>
              <dd>{displayMachine ? `${displayMachine.s.toLocaleString("en-US")} USDG` : "-"}</dd>
            </dl>

            {displayMachine && (
              <Link
                className="btn ghost"
                id="pp-link"
                style={{ marginTop: "12px", display: "inline-flex" }}
                href={`/passport?id=${encodeURIComponent(fullIdOf(displayMachine))}`}
              >
                Open full Passport
              </Link>
            )}

            <div className="cap" style={{ marginTop: "24px" }}>
              LEGEND
            </div>
            <div id="legend">
              {MACHINE_TIERS.map((t) => (
                <div key={t} className="kv">
                  <span>
                    <i className="sw" style={{ background: pal.tier[t] }} />
                    {t}
                    {mode === "cluster"
                      ? ` · ${
                          t === "Gold" ? "core ring" : t === "Silver" ? "middle ring" : "outer ring"
                        }`
                      : ""}
                  </span>
                  <span>{allMachines.filter((m) => m.tier === t).length}</span>
                </div>
              ))}
              <div className="kv">
                <span>
                  <i className="sw" style={{ background: "none", border: "2px solid #FF3B30" }} />
                  Frozen (kill switch)
                </span>
                <span>{totalFrozen}</span>
              </div>
            </div>

            <div className="cap" style={{ marginTop: "24px" }}>
              {DATA_SOURCE === "api" ? "ON-CHAIN ACTIVITY" : "SIMULATED FEED"}
            </div>
            <ul className="feed" id="feed">
              {feedItems.map((item, idx) => (
                <li key={idx}>
                  <span>
                    {item.id} {item.action}
                  </span>
                  <span style={{ color: item.color }}>{item.amount}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </main>
  );
}
