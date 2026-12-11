"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

type NodeActionState = "CRUISING" | "DRAGGING" | "PINGING" | "OFF_SCREEN";

interface AgentDef {
  id: string;
  name: string;
  color: string;
  role: string;
  defaultStatus: string;
  pingStatus: string;
}

interface AgentRuntime {
  def: AgentDef;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  speed: number;
  state: NodeActionState;
  stateTimer: number;
  statusText: string;
  // Dragging state
  dragStartX: number;
  dragStartY: number;
  dragEndX: number;
  dragEndY: number;
  dragProgress: number;
  // Off-screen cooldown
  cooldownTimer: number;
}

const FLEET_ROSTER: AgentDef[] = [
  {
    id: "node-01",
    name: "NODE-01",
    color: "#FF5A1F", // Hot Orange
    role: "FRAME RUNNER",
    defaultStatus: "PATROLLING · 32px",
    pingStatus: "SYNC 28ms",
  },
  {
    id: "drone-alpha",
    name: "DRONE-ALPHA",
    color: "#D4AF37", // Cyber Gold
    role: "GRID CALIBRATOR",
    defaultStatus: "GRID SNAP · 32px",
    pingStatus: "ALIGN 32×32",
  },
  {
    id: "tpm-gateway",
    name: "TPM-GATEWAY",
    color: "#3BE08F", // Attestation Neon Green
    role: "CRYPTO AUDITOR",
    defaultStatus: "EIP-712 VALID",
    pingStatus: "ATTESTED ON-CHAIN",
  },
  {
    id: "talos-core",
    name: "TALOS-CORE",
    color: "#EDE8DF", // White Steel / Titanium
    role: "SPEND SENTINEL",
    defaultStatus: "TALOS OK · $0 SURPLUS",
    pingStatus: "CAP AUDIT OK",
  },
  {
    id: "node-02",
    name: "NODE-02",
    color: "#FF844B", // Ember Amber
    role: "TELEMETRY BEACON",
    defaultStatus: "LATENCY 24ms",
    pingStatus: "BEACON ACTIVE",
  },
  {
    id: "robot-etna",
    name: "ROBOT-ETNA",
    color: "#E03E3E", // Molten Crimson
    role: "FORGE INSPECTOR",
    defaultStatus: "BURNING V2",
    pingStatus: "FORGE EMBER 840°C",
  },
  {
    id: "dock-sync",
    name: "DOCK-SYNC",
    color: "#64B5F6", // Ice Blue
    role: "ROUTER RELAY",
    defaultStatus: "ROUTER READY",
    pingStatus: "RELAY 100%",
  },
];

function snap32(v: number): number {
  return Math.round(v / 32) * 32;
}

/**
 * Ambient Swarm Multi-Cursor Fleet
 *
 * Operates a swarm of autonomous agent nodes in the depth of the background (z-index: 0)
 * across all internal subpages. Operates beneath the content cards (.card),
 * drawing transient ghost blueprint wireframes, emitting telemetry pings,
 * and is free of disorientation conflicts with the real user cursor.
 */
export function AmbientSwarmFleet() {
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);

  const cursorElementsRef = useRef<{ [id: string]: HTMLDivElement | null }>({});
  const statusElementsRef = useRef<{ [id: string]: HTMLSpanElement | null }>({});
  const blueprintElementsRef = useRef<{ [id: string]: HTMLDivElement | null }>({});
  const badgeElementsRef = useRef<{ [id: string]: HTMLDivElement | null }>({});
  const pingElementsRef = useRef<{ [id: string]: HTMLDivElement | null }>({});

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    // The landing page route "/" uses the standalone SwarmFleet that composes the page
    // The simulator draws its own 3D scene: no ambient cursors on top of it.
    if (!mounted || pathname === "/" || pathname === "/sim") return;

    // Respect the user's accessibility preferences
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    let winW = window.innerWidth;
    let winH = window.innerHeight;

    const handleResize = () => {
      winW = window.innerWidth;
      winH = window.innerHeight;
    };
    window.addEventListener("resize", handleResize);

    // On mobile viewports (< 768px), limit to only 2 nodes to avoid crowding
    const activeDefs = winW < 768 ? FLEET_ROSTER.slice(0, 2) : FLEET_ROSTER;

    // Initialize runtime state for each agent node
    const agents: AgentRuntime[] = activeDefs.map((def, idx) => {
      const startX = snap32((winW / (activeDefs.length + 1)) * (idx + 1));
      const startY = snap32(120 + ((idx * 80) % (winH - 240)));
      return {
        def,
        x: startX,
        y: startY,
        targetX: startX,
        targetY: startY,
        speed: 1.1 + (idx % 3) * 0.35,
        state: "CRUISING",
        stateTimer: 0,
        statusText: def.defaultStatus,
        dragStartX: 0,
        dragStartY: 0,
        dragEndX: 0,
        dragEndY: 0,
        dragProgress: 0,
        cooldownTimer: 0,
      };
    });

    let animFrameId: number;
    let lastTime = performance.now();

    const loop = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      for (let i = 0; i < agents.length; i++) {
        const agent = agents[i];
        const cursorEl = cursorElementsRef.current[agent.def.id];
        const statusEl = statusElementsRef.current[agent.def.id];
        const bpEl = blueprintElementsRef.current[agent.def.id];
        const badgeEl = badgeElementsRef.current[agent.def.id];
        const pingEl = pingElementsRef.current[agent.def.id];

        // -------------------------------------------------------------
        // STATE MACHINE
        // -------------------------------------------------------------
        if (agent.state === "CRUISING") {
          const dx = agent.targetX - agent.x;
          const dy = agent.targetY - agent.y;
          const dist = Math.hypot(dx, dy);

          if (dist > 6) {
            const step = Math.min(dist, agent.speed * 60 * dt);
            agent.x += (dx / dist) * step;
            agent.y += (dy / dist) * step;
          } else {
            // Arrived at the target coordinates, evaluate the next action
            const roll = Math.random();

            if (roll < 0.28) {
              // 1. Action: Draw a Ghost Blueprint Box in Empty Space
              agent.state = "DRAGGING";
              agent.dragStartX = snap32(agent.x);
              agent.dragStartY = snap32(agent.y);

              // Determine the box size (multiples of 32px: width 96-256px, height 64-160px)
              const boxW = (Math.floor(Math.random() * 5) + 3) * 32;
              const boxH = (Math.floor(Math.random() * 3) + 2) * 32;

              // Steer the drag into the safe viewport area
              const signX = agent.dragStartX + boxW > winW - 60 ? -1 : 1;
              const signY = agent.dragStartY + boxH > winH - 60 ? -1 : 1;

              agent.dragEndX = snap32(agent.dragStartX + signX * boxW);
              agent.dragEndY = snap32(agent.dragStartY + signY * boxH);
              agent.dragProgress = 0;
              agent.statusText = "CALIBRATING GRID";
            } else if (roll < 0.52) {
              // 2. Action: Telemetry Ping & On-Chain Verification
              agent.state = "PINGING";
              agent.stateTimer = 1.6;
              agent.statusText = agent.def.pingStatus;
            } else if (roll < 0.68) {
              // 3. Action: Leave the Screen to Patrol Outside & Keep Visual Density
              agent.state = "OFF_SCREEN";
              const edge = Math.floor(Math.random() * 4);
              if (edge === 0) {
                agent.targetX = snap32(agent.x);
                agent.targetY = -90;
              } else if (edge === 1) {
                agent.targetX = winW + 90;
                agent.targetY = snap32(agent.y);
              } else if (edge === 2) {
                agent.targetX = snap32(agent.x);
                agent.targetY = winH + 90;
              } else {
                agent.targetX = -90;
                agent.targetY = snap32(agent.y);
              }
              agent.speed = 2.4;
              agent.statusText = "PATROL ROUTE";
            } else {
              // 4. Leisurely Roam to New 32px Grid Coordinates
              agent.targetX = snap32(Math.random() * (winW - 140) + 70);
              agent.targetY = snap32(Math.random() * (winH - 180) + 90);
              agent.speed = 1.0 + Math.random() * 0.9;
              agent.statusText = agent.def.defaultStatus;
            }
          }
        } else if (agent.state === "DRAGGING") {
          // Box line drawing progress (about 1.2 seconds)
          agent.dragProgress += dt * 0.85;

          if (agent.dragProgress <= 1.0) {
            agent.x = agent.dragStartX + (agent.dragEndX - agent.dragStartX) * agent.dragProgress;
            agent.y = agent.dragStartY + (agent.dragEndY - agent.dragStartY) * agent.dragProgress;

            if (bpEl && badgeEl) {
              const left = Math.min(agent.dragStartX, agent.x);
              const top = Math.min(agent.dragStartY, agent.y);
              const width = Math.max(16, Math.abs(agent.x - agent.dragStartX));
              const height = Math.max(16, Math.abs(agent.y - agent.dragStartY));

              bpEl.style.display = "block";
              bpEl.style.transform = `translate3d(${left}px, ${top}px, 0)`;
              bpEl.style.width = `${width}px`;
              bpEl.style.height = `${height}px`;
              bpEl.style.opacity = "0.85";

              badgeEl.textContent = `[CALIBRATING ${Math.round(width)} × ${Math.round(height)} px]`;
            }
          } else if (agent.dragProgress < 1.7) {
            // The box freezes and blinks briefly, then starts fading smoothly
            const fade = 1 - (agent.dragProgress - 1.0) / 0.7;
            if (bpEl) {
              bpEl.style.opacity = `${Math.max(0, fade * 0.85)}`;
            }
          } else {
            // Calibration done, hide the box and resume patrolling
            if (bpEl) bpEl.style.display = "none";
            agent.state = "CRUISING";
            agent.targetX = snap32(Math.random() * (winW - 140) + 70);
            agent.targetY = snap32(Math.random() * (winH - 180) + 90);
            agent.speed = 1.1 + Math.random() * 0.8;
            agent.statusText = agent.def.defaultStatus;
          }
        } else if (agent.state === "PINGING") {
          agent.stateTimer -= dt;
          const pingProgress = 1 - agent.stateTimer / 1.6;

          if (pingEl) {
            pingEl.style.display = "block";
            const scale = 0.2 + pingProgress * 1.6;
            const opacity = Math.max(0, (1 - pingProgress) * 0.75);
            pingEl.style.transform = `translate3d(${agent.x}px, ${agent.y}px, 0) scale(${scale})`;
            pingEl.style.opacity = `${opacity}`;
          }

          if (agent.stateTimer <= 0) {
            if (pingEl) pingEl.style.display = "none";
            agent.state = "CRUISING";
            agent.targetX = snap32(Math.random() * (winW - 140) + 70);
            agent.targetY = snap32(Math.random() * (winH - 180) + 90);
            agent.statusText = agent.def.defaultStatus;
          }
        } else if (agent.state === "OFF_SCREEN") {
          const dx = agent.targetX - agent.x;
          const dy = agent.targetY - agent.y;
          const dist = Math.hypot(dx, dy);

          if (dist > 8) {
            const step = Math.min(dist, agent.speed * 60 * dt);
            agent.x += (dx / dist) * step;
            agent.y += (dy / dist) * step;
          } else {
            // Already off-screen, compute the rest time (3-6s cooldown)
            if (agent.cooldownTimer <= 0) {
              agent.cooldownTimer = 3.0 + Math.random() * 3.5;
            } else {
              agent.cooldownTimer -= dt;
              if (agent.cooldownTimer <= 0) {
                // Re-entry from a random opposite edge
                const entrySide = Math.floor(Math.random() * 4);
                if (entrySide === 0) {
                  agent.x = snap32(Math.random() * (winW - 100) + 50);
                  agent.y = -40;
                } else if (entrySide === 1) {
                  agent.x = winW + 40;
                  agent.y = snap32(Math.random() * (winH - 100) + 50);
                } else if (entrySide === 2) {
                  agent.x = snap32(Math.random() * (winW - 100) + 50);
                  agent.y = winH + 40;
                } else {
                  agent.x = -40;
                  agent.y = snap32(Math.random() * (winH - 100) + 50);
                }

                agent.state = "CRUISING";
                agent.targetX = snap32(Math.random() * (winW - 140) + 70);
                agent.targetY = snap32(Math.random() * (winH - 180) + 90);
                agent.speed = 1.0 + Math.random() * 0.9;
                agent.statusText = agent.def.defaultStatus;
              }
            }
          }
        }

        // -------------------------------------------------------------
        // DIRECT DOM TRANSFORMS (60 FPS ZERO-OVERHEAD)
        // -------------------------------------------------------------
        if (cursorEl) {
          cursorEl.style.transform = `translate3d(${agent.x}px, ${agent.y}px, 0)`;
        }
        if (statusEl && statusEl.textContent !== agent.statusText) {
          statusEl.textContent = agent.statusText;
        }
      }

      animFrameId = requestAnimationFrame(loop);
    };

    animFrameId = requestAnimationFrame(loop);

    // Page Visibility API: rest the GPU/CPU while the tab is inactive
    const handleVisibility = () => {
      if (document.hidden) {
        cancelAnimationFrame(animFrameId);
      } else {
        lastTime = performance.now();
        animFrameId = requestAnimationFrame(loop);
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      cancelAnimationFrame(animFrameId);
      window.removeEventListener("resize", handleResize);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [mounted, pathname]);

  // Avoid rendering on the landing page "/"
  if (!mounted || pathname === "/" || pathname === "/sim") return null;

  return (
    <div
      className="ambient-swarm-fleet-layer"
      style={{
        position: "fixed",
        inset: 0,
        pointerEvents: "none",
        zIndex: 0,
        overflow: "hidden",
        contain: "strict",
      }}
      aria-hidden="true"
    >
      {/* 1. Ghost Blueprint Wireframe Boxes */}
      {FLEET_ROSTER.map((agent) => (
        <div
          key={`bp-${agent.id}`}
          ref={(el) => {
            blueprintElementsRef.current[agent.id] = el;
          }}
          style={{
            position: "fixed",
            left: 0,
            top: 0,
            display: "none",
            pointerEvents: "none",
            zIndex: 0,
            border: `1px dashed ${agent.color}`,
            background: `${agent.color}0a`,
            willChange: "transform, width, height, opacity",
          }}
        >
          {/* Corner Crosshairs */}
          <span
            style={{
              position: "absolute",
              top: "-8px",
              left: "-6px",
              color: agent.color,
              fontSize: "12px",
              fontWeight: "bold",
              lineHeight: 1,
            }}
          >
            +
          </span>
          <span
            style={{
              position: "absolute",
              top: "-8px",
              right: "-6px",
              color: agent.color,
              fontSize: "12px",
              fontWeight: "bold",
              lineHeight: 1,
            }}
          >
            +
          </span>
          <span
            style={{
              position: "absolute",
              bottom: "-8px",
              left: "-6px",
              color: agent.color,
              fontSize: "12px",
              fontWeight: "bold",
              lineHeight: 1,
            }}
          >
            +
          </span>
          <span
            style={{
              position: "absolute",
              bottom: "-8px",
              right: "-6px",
              color: agent.color,
              fontSize: "12px",
              fontWeight: "bold",
              lineHeight: 1,
            }}
          >
            +
          </span>

          {/* Dynamic Measurement Badge */}
          <div
            ref={(el) => {
              badgeElementsRef.current[agent.id] = el;
            }}
            style={{
              position: "absolute",
              bottom: "-22px",
              right: "0",
              background: "#0c0a09",
              color: agent.color,
              border: `1px solid ${agent.color}`,
              fontFamily: '"Geist Mono", monospace',
              fontSize: "9px",
              fontWeight: 700,
              padding: "1px 6px",
              borderRadius: "2px",
              whiteSpace: "nowrap",
              letterSpacing: "0.04em",
              boxShadow: "0 2px 10px rgba(0,0,0,0.8)",
            }}
          />
        </div>
      ))}

      {/* 2. Telemetry Ping Ripple Rings */}
      {FLEET_ROSTER.map((agent) => (
        <div
          key={`ping-${agent.id}`}
          ref={(el) => {
            pingElementsRef.current[agent.id] = el;
          }}
          style={{
            position: "fixed",
            left: 0,
            top: 0,
            display: "none",
            pointerEvents: "none",
            width: "56px",
            height: "56px",
            marginLeft: "-28px",
            marginTop: "-28px",
            borderRadius: "50%",
            border: `1.5px solid ${agent.color}`,
            boxShadow: `0 0 12px ${agent.color}80`,
            willChange: "transform, opacity",
          }}
        />
      ))}

      {/* 3. Multi-Cursor Node Hardware Agents */}
      {FLEET_ROSTER.map((agent) => (
        <div
          key={agent.id}
          ref={(el) => {
            cursorElementsRef.current[agent.id] = el;
          }}
          style={{
            position: "fixed",
            left: 0,
            top: 0,
            pointerEvents: "none",
            userSelect: "none",
            willChange: "transform",
            zIndex: 0,
          }}
        >
          {/* SVG Precision Pointer Arrow (Brutalist Match) */}
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            style={{ filter: "drop-shadow(0 2px 6px rgba(0,0,0,0.85))" }}
          >
            <path
              d="M3 3L10.5 21L14 13.5L21.5 10L3 3Z"
              fill={agent.color}
              stroke="#050505"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </svg>

          {/* Brutalist Pill Badge Beside Cursor */}
          <div
            style={{
              position: "absolute",
              left: "16px",
              top: "4px",
              display: "flex",
              flexDirection: "column",
              gap: "2px",
              fontFamily: '"Geist Mono", monospace',
              whiteSpace: "nowrap",
            }}
          >
            <span
              style={{
                background: agent.color,
                color: "#050505",
                fontSize: "10px",
                fontWeight: 800,
                padding: "1px 6px",
                borderRadius: "2px",
                letterSpacing: "0.05em",
              }}
            >
              {agent.name}
            </span>
            <span
              ref={(el) => {
                statusElementsRef.current[agent.id] = el;
              }}
              style={{
                background: "var(--bg-card, #0c0a09)",
                color: agent.color,
                border: `1px solid ${agent.color}50`,
                fontSize: "9px",
                padding: "1px 5px",
                borderRadius: "2px",
                boxShadow: "var(--card-shadow, 0 2px 8px rgba(0,0,0,0.4))",
              }}
            >
              {agent.defaultStatus}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
