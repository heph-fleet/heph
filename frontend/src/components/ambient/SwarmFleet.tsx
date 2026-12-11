"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { isAutomatedClient, SWARM_HERO_FALLBACK_MS } from "@/lib/swarm";

type AgentPhase = "IDLE" | "FLYING_TO_START" | "DRAGGING_BOX" | "LOCKED";

interface AgentState {
  id: string;
  name: string;
  color: string;
  role: string;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  status: string;
  phase: AgentPhase;
  assignedEl: HTMLElement | null;
  dragStartX: number;
  dragStartY: number;
  dragEndX: number;
  dragEndY: number;
  dragProgress: number; // 0 to 1
  docLeft: number;
  docTop: number;
  docWidth: number;
  docHeight: number;
  idleAngle: number;
  idleRadius: number;
}

export function SwarmFleet() {
  const [mounted, setMounted] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const isPausedRef = useRef(false);

  // 4 Autonomous Hardware Node Agents
  const agentsRef = useRef<AgentState[]>([
    {
      id: "node-01",
      name: "NODE-01",
      color: "#FF5A1F", // Hot Molten Orange
      role: "FRAME BUILDER",
      x: 100,
      y: 200,
      targetX: 100,
      targetY: 200,
      status: "PATROLLING",
      phase: "IDLE",
      assignedEl: null,
      dragStartX: 0,
      dragStartY: 0,
      dragEndX: 0,
      dragEndY: 0,
      dragProgress: 0,
      docLeft: 0,
      docTop: 0,
      docWidth: 0,
      docHeight: 0,
      idleAngle: 0,
      idleRadius: 40,
    },
    {
      id: "drone-alpha",
      name: "DRONE-ALPHA",
      color: "#D4AF37", // Cyber Gold
      role: "RULER ALIGNER",
      x: 400,
      y: 300,
      targetX: 400,
      targetY: 300,
      status: "PATROLLING",
      phase: "IDLE",
      assignedEl: null,
      dragStartX: 0,
      dragStartY: 0,
      dragEndX: 0,
      dragEndY: 0,
      dragProgress: 0,
      docLeft: 0,
      docTop: 0,
      docWidth: 0,
      docHeight: 0,
      idleAngle: Math.PI * 0.5,
      idleRadius: 50,
    },
    {
      id: "tpm-gateway",
      name: "TPM-GATEWAY",
      color: "#3BE08F", // Attestation Neon Green
      role: "CRYPTO TERMINAL",
      x: 700,
      y: 250,
      targetX: 700,
      targetY: 250,
      status: "PATROLLING",
      phase: "IDLE",
      assignedEl: null,
      dragStartX: 0,
      dragStartY: 0,
      dragEndX: 0,
      dragEndY: 0,
      dragProgress: 0,
      docLeft: 0,
      docTop: 0,
      docWidth: 0,
      docHeight: 0,
      idleAngle: Math.PI,
      idleRadius: 45,
    },
    {
      id: "talos-core",
      name: "TALOS-CORE",
      color: "#EDE8DF", // White Steel
      role: "POLICY CALIBRATOR",
      x: 900,
      y: 400,
      targetX: 900,
      targetY: 400,
      status: "PATROLLING",
      phase: "IDLE",
      assignedEl: null,
      dragStartX: 0,
      dragStartY: 0,
      dragEndX: 0,
      dragEndY: 0,
      dragProgress: 0,
      docLeft: 0,
      docTop: 0,
      docWidth: 0,
      docHeight: 0,
      idleAngle: Math.PI * 1.5,
      idleRadius: 50,
    },
  ]);

  const cursorElementsRef = useRef<{ [id: string]: HTMLDivElement | null }>({});
  const blueprintElementsRef = useRef<{ [id: string]: HTMLDivElement | null }>({});

  const togglePause = useCallback(() => {
    isPausedRef.current = !isPausedRef.current;
    setIsPaused(isPausedRef.current);
    if (isPausedRef.current) {
      // Instantly reveal all elements when paused
      document.querySelectorAll(".swarm-target").forEach((el) => {
        el.classList.add("swarm-revealed");
      });
      Object.values(blueprintElementsRef.current).forEach((el) => {
        if (el) el.style.display = "none";
      });
    }
  }, []);

  /** Elements already built, so a re-render that rewrites their classes cannot hide them. */
  const builtRef = useRef(new WeakSet<Element>());

  const replayBuild = useCallback(() => {
    builtRef.current = new WeakSet<Element>();
    // Reset all targets back to unrevealed state
    document.querySelectorAll(".swarm-target").forEach((el) => {
      el.classList.remove("swarm-revealed");
    });
    document.querySelectorAll(".swarm-bg-target").forEach((el) => {
      el.classList.remove("swarm-revealed");
    });
    // Reset agent assignments
    for (const agent of agentsRef.current) {
      agent.phase = "IDLE";
      agent.assignedEl = null;
      agent.dragProgress = 0;
      agent.status = "PATROLLING";
    }
    Object.values(blueprintElementsRef.current).forEach((el) => {
      if (el) el.style.display = "none";
    });
  }, []);

  useEffect(() => {
    document.documentElement.dataset.swarmReady = "1";
    // No animation for reduced motion, crawlers, or automated browsers.
    if (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      isAutomatedClient(navigator.userAgent, navigator.webdriver)
    ) {
      document.documentElement.classList.add("swarm-off");
      document.querySelectorAll(".swarm-target, .swarm-bg-target").forEach((el) => {
        el.classList.add("swarm-revealed");
      });
      return;
    }
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;

    const W = window.innerWidth;
    agentsRef.current[0].x = W * 0.1;
    agentsRef.current[0].y = 32;
    agentsRef.current[1].x = W * 0.35;
    agentsRef.current[1].y = 32;
    agentsRef.current[2].x = W * 0.72;
    agentsRef.current[2].y = 260;
    agentsRef.current[3].x = W * 0.88;
    agentsRef.current[3].y = 32;

    let animId: number;
    let lastTime = performance.now();
    let lastScrollY = window.scrollY;
    let scrollSpeed = 0;

    const handleScroll = () => {
      const curY = window.scrollY;
      scrollSpeed = Math.abs(curY - lastScrollY);
      lastScrollY = curY;

      // Fast-scroll safeguard: if an element has scrolled past the top of the viewport,
      // reveal it immediately so content is never skipped or missing
      document.querySelectorAll<HTMLElement>(".swarm-target:not(.swarm-revealed)").forEach((el) => {
        if (el.closest("header") || el.getAttribute("data-swarm-stage") === "header-frame") return;
        const r = el.getBoundingClientRect();
        if (r.bottom < 0) {
          el.classList.add("swarm-revealed");
          if (el.getAttribute("data-swarm-stage") === "hero-core") {
            document.querySelectorAll(".swarm-bg-target").forEach((bg) => {
              bg.classList.add("swarm-revealed");
            });
          }
        }
      });

      // Safeguard for the 3D ambient background (#gl & .spot): if the user scrolls past the hero, make sure it is revealed
      if (curY > 150) {
        document.querySelectorAll(".swarm-bg-target:not(.swarm-revealed)").forEach((bg) => {
          bg.classList.add("swarm-revealed");
        });
      }
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    handleScroll();
    const anchorTimer = setTimeout(handleScroll, 150);

    const keepBuilt = new MutationObserver((changes) => {
      for (const { target } of changes) {
        const el = target as Element;
        if (el.classList.contains("swarm-revealed")) {
          builtRef.current.add(el);
        } else if (builtRef.current.has(el) && el.classList.contains("swarm-target")) {
          el.classList.add("swarm-revealed");
        }
      }
    });
    keepBuilt.observe(document.body, { subtree: true, attributeFilter: ["class"] });

    // Safety fallback: if the swarm is stalled or slow (for example a background tab),
    // show the header, the hero and the 3D scene anyway.
    const heroSafetyTimer = setTimeout(() => {
      document
        .querySelectorAll<HTMLElement>(
          "header.swarm-target, header .swarm-target, #top, #top .swarm-target, #hero-3d-target",
        )
        .forEach((el) => {
          el.classList.add("swarm-revealed");
        });
      document.querySelectorAll(".swarm-bg-target").forEach((bg) => {
        bg.classList.add("swarm-revealed");
      });
    }, SWARM_HERO_FALLBACK_MS);

    // Main 60 FPS animation loop
    const loop = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      const winH = window.innerHeight;
      const winW = window.innerWidth;

      if (!isPausedRef.current) {
        // Helper to check if an element is visible and eligible for swarm construction
        const isTargetVisible = (el: HTMLElement | null): boolean => {
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return r.width >= 10 && r.height >= 8;
        };

        // Determine active stage in the hierarchical assembly line
        const headerFrame = document.querySelector<HTMLElement>(
          '[data-swarm-stage="header-frame"]',
        );
        const headerFrameDone = !headerFrame || headerFrame.classList.contains("swarm-revealed");

        const pendingHeaderItems = Array.from(
          document.querySelectorAll<HTMLElement>(
            '[data-swarm-stage="header-item"]:not(.swarm-revealed)',
          ),
        ).filter((el) => {
          if (!isTargetVisible(el)) {
            el.classList.add("swarm-revealed");
            return false;
          }
          return true;
        });
        const headerItemsDone = headerFrameDone && pendingHeaderItems.length === 0;

        const heroFrame = document.querySelector<HTMLElement>('[data-swarm-stage="hero-frame"]');
        const heroFrameDone = !heroFrame || heroFrame.classList.contains("swarm-revealed");

        const heroCore = document.querySelector<HTMLElement>('[data-swarm-stage="hero-core"]');
        let heroCoreDone = !heroCore || heroCore.classList.contains("swarm-revealed");
        if (heroCore && !heroCoreDone && !isTargetVisible(heroCore)) {
          heroCore.classList.add("swarm-revealed");
          document.querySelectorAll(".swarm-bg-target").forEach((bg) => {
            bg.classList.add("swarm-revealed");
          });
          heroCoreDone = true;
        }

        const pendingHeroItems = Array.from(
          document.querySelectorAll<HTMLElement>(
            '[data-swarm-stage="hero-item"]:not(.swarm-revealed)',
          ),
        ).filter((el) => {
          if (!isTargetVisible(el)) {
            el.classList.add("swarm-revealed");
            return false;
          }
          return true;
        });
        const heroItemsDone = heroFrameDone && heroCoreDone && pendingHeroItems.length === 0;

        let activeStage:
          "HEADER_FRAME" | "HEADER_ITEMS" | "HERO_FRAME" | "HERO_ITEMS" | "SCROLL_CONTENT" =
          "HEADER_FRAME";

        if (window.scrollY > 250) {
          activeStage = "SCROLL_CONTENT";
        } else if (!headerFrameDone) {
          activeStage = "HEADER_FRAME";
        } else if (!headerItemsDone) {
          activeStage = "HEADER_ITEMS";
        } else if (!heroFrameDone || !heroCoreDone) {
          activeStage = "HERO_FRAME";
        } else if (!heroItemsDone) {
          activeStage = "HERO_ITEMS";
        } else {
          activeStage = "SCROLL_CONTENT";
        }

        // 1. Scan for unrevealed target elements in viewport only if there are idle agents
        const hasIdleAgent = agentsRef.current.some((a) => a.phase === "IDLE");
        const candidates: { el: HTMLElement; rect: DOMRect }[] = [];

        if (hasIdleAgent) {
          const unbuiltTargets = Array.from(
            document.querySelectorAll<HTMLElement>(".swarm-target:not(.swarm-revealed)"),
          );

          for (const el of unbuiltTargets) {
            const stage = el.getAttribute("data-swarm-stage");

            // Enforce strict stage gating when at the top of the page
            if (activeStage === "HEADER_FRAME") {
              if (stage !== "header-frame") continue;
            } else if (activeStage === "HEADER_ITEMS") {
              if (stage !== "header-item") continue;
            } else if (activeStage === "HERO_FRAME") {
              if (stage !== "hero-frame" && stage !== "hero-core") continue;
            } else if (activeStage === "HERO_ITEMS") {
              if (stage !== "hero-item") continue;
            }

            // Enforce parent card dependency: inner item cannot be built until parent card is revealed!
            const parentCardId = el.getAttribute("data-swarm-parent");
            if (parentCardId) {
              const parentCard = document.querySelector<HTMLElement>(
                `[data-swarm-card="${parentCardId}"]`,
              );
              if (!parentCard || !parentCard.classList.contains("swarm-revealed")) {
                continue;
              }
            }

            const r = el.getBoundingClientRect();
            // Filter out elements scrolled out of view or too small
            if (r.width < 14 || r.height < 10) continue;
            if (r.top < winH && r.bottom > 0) {
              candidates.push({ el, rect: r });
            }
          }
        }

        // 2. Assign target to idle agents
        for (const agent of agentsRef.current) {
          if (agent.phase === "IDLE" && candidates.length > 0) {
            // Find an element not currently assigned to any agent
            const available = candidates.find(
              (c) => !agentsRef.current.some((a) => a.assignedEl === c.el),
            );

            if (available) {
              const r = available.rect;
              const scrollY = window.scrollY;
              const scrollX = window.scrollX;
              agent.assignedEl = available.el;
              agent.phase = "FLYING_TO_START";
              agent.docLeft = r.left + scrollX;
              agent.docTop = r.top + scrollY;
              agent.docWidth = r.width;
              agent.docHeight = r.height;
              agent.dragStartX = r.left;
              agent.dragStartY = r.top;
              agent.dragEndX = r.left + r.width;
              agent.dragEndY = r.top + r.height;
              agent.dragProgress = 0;

              // Target top-left corner first
              agent.targetX = r.left;
              agent.targetY = r.top;

              const stage = available.el.getAttribute("data-swarm-stage");
              const isInner = Boolean(available.el.getAttribute("data-swarm-parent"));
              const tag = available.el.tagName.toLowerCase();
              const isHeader = Boolean(available.el.closest("header"));

              if (stage === "header-frame") {
                agent.status = "ASSEMBLING HEADER FRAME";
              } else if (stage === "hero-core") {
                agent.status = "CALIBRATING 3D MOLTEN CORE";
              } else if (stage === "hero-frame") {
                agent.status = "STRUCTURING HERO SECTOR";
              } else if (isInner) {
                const text = available.el.textContent?.trim().slice(0, 14) || "DETAIL";
                agent.status = `ETCHING [${text}]`;
              } else if (isHeader) {
                if (available.el.classList.contains("logo")) {
                  agent.status = "FORGING LOGO";
                } else if (available.el.id === "wal") {
                  agent.status = "CONNECTING WALLET GATE";
                } else if (available.el.classList.contains("apply")) {
                  agent.status = "BUILDING PILOT ACTION";
                } else {
                  const text = available.el.textContent?.trim().slice(0, 10) || "LINK";
                  agent.status = `LINKING [${text}]`;
                }
              } else if (available.el.classList.contains("hud")) {
                agent.status = "INITIALIZING HUD";
              } else if (available.el.classList.contains("mq")) {
                agent.status = "SYNCHRONIZING TICKER";
              } else if (tag.startsWith("h")) {
                agent.status = "LOCKING HEADING";
              } else if (available.el.classList.contains("card")) {
                agent.status = "DRAGGING CARD FRAME";
              } else if (available.el.classList.contains("btn")) {
                agent.status = "ASSEMBLING ACTION";
              } else {
                const text = available.el.textContent?.trim().slice(0, 12) || "COMPONENT";
                agent.status = `BUILDING [${text}]`;
              }
            }
          }
        }

        // 3. Update physics and dragging for each agent (Direct GPU DOM via translate3d)
        for (const agent of agentsRef.current) {
          const bpEl = blueprintElementsRef.current[agent.id];

          if (agent.assignedEl) {
            // Document-relative coordinates: zero layout thrashing / no per-frame getBoundingClientRect()!
            const curLeft = agent.docLeft - window.scrollX;
            const curTop = agent.docTop - window.scrollY;
            const curBottom = curTop + agent.docHeight;

            // Abandon if scrolled completely out of view
            if (curBottom < -40 || curTop > winH + 40) {
              agent.phase = "IDLE";
              agent.assignedEl = null;
              agent.status = "PATROLLING";
              if (bpEl) bpEl.style.display = "none";
              continue;
            }

            // Update live rect coordinates as user scrolls
            agent.dragStartX = curLeft;
            agent.dragStartY = curTop;
            agent.dragEndX = curLeft + agent.docWidth;
            agent.dragEndY = curTop + agent.docHeight;

            if (agent.phase === "FLYING_TO_START") {
              if (bpEl) bpEl.style.display = "none";
              // Smooth lerp to top-left corner
              agent.targetX = agent.dragStartX;
              agent.targetY = agent.dragStartY;
              agent.x += (agent.targetX - agent.x) * 0.24;
              agent.y += (agent.targetY - agent.y) * 0.24;

              const dist = Math.hypot(agent.targetX - agent.x, agent.targetY - agent.y);
              if (dist < 10) {
                // Arrived at start corner, begin dragging box
                agent.phase = "DRAGGING_BOX";
                agent.dragProgress = 0;
              }
            } else if (agent.phase === "DRAGGING_BOX") {
              // Advance drag progress smoothly over ~150-420ms
              const stage = agent.assignedEl.getAttribute("data-swarm-stage");
              const isInner = Boolean(agent.assignedEl.getAttribute("data-swarm-parent"));
              let dragRate = 2.8;
              if (stage === "header-frame") {
                dragRate = 4.2; // Quick sweep across full-width header
              } else if (stage === "header-item") {
                dragRate = 3.8; // Snappy item locks
              } else if (stage === "hero-core") {
                dragRate = 3.0; // Deliberate calibration box for 3D core
              } else if (isInner) {
                dragRate = 4.8; // Ultra-fast micro assembly (~0.15s per inner line/chip)
              } else if (agent.docWidth < 140 && agent.docHeight < 60) {
                dragRate = 3.8;
              }
              agent.dragProgress += dt * dragRate;

              // Cubic easing for realistic hand-drag feel
              const t = Math.min(1, agent.dragProgress);
              const easeT = 1 - Math.pow(1 - t, 3);

              // Current cursor drag position
              agent.x = agent.dragStartX + (agent.dragEndX - agent.dragStartX) * easeT;
              agent.y = agent.dragStartY + (agent.dragEndY - agent.dragStartY) * easeT;

              // Calculated live box dimensions
              const currentW = Math.max(0, agent.x - agent.dragStartX);
              const currentH = Math.max(0, agent.y - agent.dragStartY);

              if (bpEl) {
                bpEl.style.display = "block";
                bpEl.style.transform = `translate3d(${agent.dragStartX}px, ${agent.dragStartY}px, 0)`;
                bpEl.style.width = `${currentW}px`;
                bpEl.style.height = `${currentH}px`;
                const labelEl = bpEl.querySelector<HTMLElement>(".blueprint-size-badge");
                if (labelEl) {
                  labelEl.textContent = `${Math.round(currentW)} × ${Math.round(currentH)} px`;
                }
              }

              if (agent.dragProgress >= 1) {
                // Box drag completed! REVEAL THE ACTUAL COMPONENT NOW!
                agent.assignedEl.classList.add("swarm-revealed");

                // If this element was the 3D Molten Core anchor, reveal the 3D Canvas and Ambient Spotlight!
                if (agent.assignedEl.getAttribute("data-swarm-stage") === "hero-core") {
                  document.querySelectorAll(".swarm-bg-target").forEach((bg) => {
                    bg.classList.add("swarm-revealed");
                  });
                }

                agent.phase = "IDLE";
                agent.assignedEl = null;
                agent.dragProgress = 0;
                agent.status = "VERIFIED [BUILT]";
                if (bpEl) bpEl.style.display = "none";
              }
            }
          } else {
            // IDLE FLOCKING / CHASING SCROLL STATE
            if (bpEl) bpEl.style.display = "none";
            agent.idleAngle += dt * 0.95;
            const ox = Math.cos(agent.idleAngle) * agent.idleRadius;
            const oy = Math.sin(agent.idleAngle) * agent.idleRadius;

            if (scrollSpeed > 25) {
              agent.status = "CHASING SCROLL";
              agent.targetY = winH * 0.5 + oy * 2;
            } else if (agent.status === "VERIFIED [BUILT]") {
              agent.targetX = agent.x + ox * 0.3;
              agent.targetY = agent.y + oy * 0.3;
            } else {
              agent.status = "PATROLLING";
              const anchorX = (winW * (agentsRef.current.indexOf(agent) + 1)) / 5;
              agent.targetX = anchorX + ox;
              agent.targetY = winH * 0.42 + oy;
            }

            // Critically-damped organic lerp
            agent.x += (agent.targetX - agent.x) * 0.12;
            agent.y += (agent.targetY - agent.y) * 0.12;
          }

          // Direct DOM transform update for ultra-smooth 60 FPS
          const cursorEl = cursorElementsRef.current[agent.id];
          if (cursorEl) {
            cursorEl.style.transform = `translate3d(${agent.x}px, ${agent.y}px, 0)`;
            const statusEl = cursorEl.querySelector(".agent-status-label");
            if (statusEl) {
              statusEl.textContent = agent.status;
            }
          }
        }

        scrollSpeed *= 0.88;
      }

      animId = requestAnimationFrame(loop);
    };

    animId = requestAnimationFrame(loop);

    return () => {
      clearTimeout(anchorTimer);
      clearTimeout(heroSafetyTimer);
      keepBuilt.disconnect();
      cancelAnimationFrame(animId);
      window.removeEventListener("scroll", handleScroll);
    };
  }, [mounted]);

  if (!mounted) return null;

  return createPortal(
    <>
      {/* 1. Dynamic Dragged Blueprint Boxes (Live expanding as cursor drags them!) */}
      <div
        className="fixed inset-0 pointer-events-none z-[9990] overflow-hidden"
        aria-hidden="true"
      >
        {agentsRef.current.map((agent) => (
          <div
            key={`bp-${agent.id}`}
            ref={(el) => {
              blueprintElementsRef.current[agent.id] = el;
            }}
            style={{
              display: "none",
              position: "fixed",
              left: 0,
              top: 0,
              border: `1.5px dashed ${agent.color}`,
              background: `${agent.color}08`, // subtle transparent tint during drag
              boxShadow: `0 0 15px ${agent.color}35`,
              pointerEvents: "none",
              willChange: "transform, width, height",
            }}
          >
            {/* Top-Left Corner Anchor Crosshair */}
            <span
              style={{
                position: "absolute",
                top: "-7px",
                left: "-7px",
                color: agent.color,
                fontSize: "13px",
                fontFamily: "monospace",
                lineHeight: 1,
              }}
            >
              +
            </span>

            {/* Bottom-Right Crosshair attached to dragging corner */}
            <span
              style={{
                position: "absolute",
                bottom: "-7px",
                right: "-7px",
                color: agent.color,
                fontSize: "13px",
                fontFamily: "monospace",
                lineHeight: 1,
              }}
            >
              +
            </span>

            {/* Live Size Badge (Updates in real-time as box is dragged!) */}
            <div
              className="blueprint-size-badge"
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
      </div>

      {/* 2. Light DOM Multi-Cursor Agents (Zero Canvas, Pure GPU translate3d) */}
      <div
        className="fixed inset-0 pointer-events-none z-[9995] overflow-hidden"
        aria-hidden="true"
      >
        {agentsRef.current.map((agent) => (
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
              transition: "opacity 0.2s ease",
              opacity: isPaused ? 0.2 : 1,
            }}
          >
            {/* SVG Precision Pointer Arrow */}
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
                top: "6px",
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
                className="agent-status-label"
                style={{
                  background: "var(--bg-card)",
                  color: agent.color,
                  border: `1px solid ${agent.color}50`,
                  fontSize: "9px",
                  padding: "1px 5px",
                  borderRadius: "2px",
                  boxShadow: "var(--card-shadow, 0 2px 8px rgba(0,0,0,0.4))",
                }}
              >
                {agent.status}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* 3. Floating Brutalist HUD Controller Widget */}
      <div
        style={{
          position: "fixed",
          bottom: "20px",
          right: "20px",
          zIndex: 9999,
          background: "var(--bg-card)",
          border: "1px solid var(--ln-strong)",
          padding: "7px 12px",
          display: "flex",
          alignItems: "center",
          gap: "10px",
          fontFamily: '"Geist Mono", monospace',
          fontSize: "11px",
          color: "var(--ink)",
          boxShadow: "var(--card-shadow, 0 4px 20px rgba(0,0,0,0.15))",
          letterSpacing: "0.04em",
          userSelect: "none",
        }}
      >
        <span
          style={{
            display: "inline-block",
            width: "7px",
            height: "7px",
            borderRadius: "50%",
            background: isPaused ? "var(--dim)" : "#FF5A1F",
            boxShadow: isPaused ? "none" : "0 0 8px #FF5A1F",
          }}
        />
        <span>SWARM: {isPaused ? "PAUSED" : "4 NODES ACTIVE"}</span>

        <button
          type="button"
          onClick={togglePause}
          style={{
            background: "transparent",
            border: "1px solid var(--ln)",
            color: isPaused ? "var(--ok)" : "var(--mut)",
            padding: "2px 8px",
            fontFamily: '"Geist Mono", monospace',
            fontSize: "10px",
            fontWeight: 600,
            cursor: "pointer",
            transition: "all 0.15s ease",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.borderColor = "#FF5A1F";
            e.currentTarget.style.color = "#FF5A1F";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = "var(--ln)";
            e.currentTarget.style.color = isPaused ? "var(--ok)" : "var(--mut)";
          }}
        >
          [{isPaused ? "RESUME" : "PAUSE"}]
        </button>

        <button
          type="button"
          onClick={replayBuild}
          title="Replay Swarm Build sequence"
          style={{
            background: "transparent",
            border: "1px solid var(--ln)",
            color: "var(--mut)",
            padding: "2px 8px",
            fontFamily: '"Geist Mono", monospace',
            fontSize: "10px",
            fontWeight: 600,
            cursor: "pointer",
            transition: "all 0.15s ease",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.borderColor = "#D4AF37";
            e.currentTarget.style.color = "#D4AF37";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = "var(--ln)";
            e.currentTarget.style.color = "var(--mut)";
          }}
        >
          [REPLAY]
        </button>
      </div>
    </>,
    document.body,
  );
}
