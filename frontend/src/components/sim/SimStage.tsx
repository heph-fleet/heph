"use client";

import { useEffect, useRef, useState, type RefObject, type ReactNode } from "react";
import { CAMERA_MODES, type CameraMode } from "@/lib/sim-camera";
import type { ZoneId } from "@/lib/sim-world";
import { createSimScene, turnOrbit, type SimControls } from "./scene";
import { SimIcon } from "./SimIcons";

type Held = "forward" | "back" | "left" | "right";

const KEYS: Record<string, Held> = {
  KeyW: "forward",
  ArrowUp: "forward",
  KeyS: "back",
  ArrowDown: "back",
  KeyA: "left",
  ArrowLeft: "left",
  KeyD: "right",
  ArrowRight: "right",
};

const PAD: Array<{ held: Held; label: string; icon: string }> = [
  { held: "left", label: "Turn left", icon: "◀" },
  { held: "forward", label: "Drive forward", icon: "▲" },
  { held: "back", label: "Drive back", icon: "▼" },
  { held: "right", label: "Turn right", icon: "▶" },
];

/** The 3D view with keyboard and touch driving. */
export function SimStage({
  controls,
  onArrive,
  onZone,
  card,
  dock,
  frozen,
  children,
}: {
  /** Small panel that floats beside the robot. */
  card?: ReactNode;
  /** The main actions, shown inside the stage while it fills the screen. */
  dock?: ReactNode;
  frozen: boolean;
  /** Status, messages and the latest transaction, drawn over the scene. */
  children?: ReactNode;
  controls: RefObject<SimControls>;
  onArrive: (zone: ZoneId) => void;
  onZone: (zone: ZoneId | null) => void;
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const held = useRef(new Set<Held>());
  const handlers = useRef({ onArrive, onZone });
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [fps, setFps] = useState<string | null>(null);
  const [camera, setCamera] = useState<CameraMode>("follow");
  const [expanded, setExpanded] = useState(false);
  const floating = useRef<HTMLDivElement | null>(null);
  const drag = useRef(new Map<number, { x: number; y: number }>());
  const isFrozen = useRef(frozen);

  useEffect(() => {
    isFrozen.current = frozen;
  }, [frozen]);

  function choose(mode: CameraMode) {
    if (controls.current) controls.current.camera = mode;
    setCamera(mode);
  }

  /** Puts the robot and the crates back. A frozen robot stays where it is. */
  function reset() {
    if (controls.current && !isFrozen.current) controls.current.reset += 1;
  }

  // A full screen stage: the page behind must not scroll, and Escape leaves it.
  useEffect(() => {
    if (!expanded) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    // The page content sits below the site header; this class lifts it above while expanded.
    root.classList.add("sim-expanded");
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onEscape);
    return () => {
      root.style.overflow = before;
      root.classList.remove("sim-expanded");
      window.removeEventListener("keydown", onEscape);
    };
  }, [expanded]);

  // Orbit: drag to turn, wheel or two fingers to zoom.
  useEffect(() => {
    const element = host.current;
    if (!element || camera !== "orbit") return;
    const points = drag.current;
    const turn = (yaw: number, pitch: number, zoom = 1) => {
      const shared = controls.current;
      if (shared) shared.orbit = turnOrbit(shared.orbit, yaw, pitch, zoom);
    };
    const spread = () => {
      const [a, b] = [...points.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    const down = (event: PointerEvent) => {
      element.setPointerCapture(event.pointerId);
      points.set(event.pointerId, { x: event.clientX, y: event.clientY });
    };
    const move = (event: PointerEvent) => {
      const last = points.get(event.pointerId);
      if (!last) return;
      const before = points.size === 2 ? spread() : 0;
      points.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (points.size === 2) {
        const after = spread();
        if (before && after) turn(0, 0, before / after);
        return;
      }
      turn((last.x - event.clientX) * 0.008, (event.clientY - last.y) * 0.006);
    };
    const up = (event: PointerEvent) => points.delete(event.pointerId);
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      turn(0, 0, event.deltaY > 0 ? 1.08 : 0.92);
    };
    element.addEventListener("pointerdown", down);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", up);
    element.addEventListener("pointercancel", up);
    element.addEventListener("wheel", wheel, { passive: false });
    return () => {
      points.clear();
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", up);
      element.removeEventListener("pointercancel", up);
      element.removeEventListener("wheel", wheel);
    };
  }, [camera, controls]);

  /** Moves the floating card with the robot, without a React render on every frame. */
  const follow = useRef((x: number, y: number, onScreen: boolean) => {
    const element = floating.current;
    const frame = element?.parentElement;
    if (!element || !frame) return;
    element.style.visibility = onScreen ? "visible" : "hidden";
    // To the upper right of the robot, kept inside the stage and clear of the overlays.
    const hud = frame.querySelector<HTMLElement>(".sim-hud");
    const clear = hud ? hud.offsetLeft + hud.offsetWidth + 10 : 10;
    const maxX = frame.clientWidth - element.offsetWidth - 10;
    const maxY = frame.clientHeight - element.offsetHeight - 10;
    const left = Math.min(maxX, Math.max(clear, x + 70));
    const top = Math.min(maxY, Math.max(58, y - element.offsetHeight - 40));
    element.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  });

  useEffect(() => {
    handlers.current = { onArrive, onZone };
  }, [onArrive, onZone]);

  useEffect(() => {
    const element = host.current;
    const shared = controls.current;
    if (!element || !shared) return;
    let cancelled = false;
    let dispose: (() => void) | null = null;
    // `?fps=1` shows the frame rate, for the phone performance test.
    const showFps = new URLSearchParams(window.location.search).has("fps");
    createSimScene(
      element,
      shared,
      {
        onArrive: (zone) => handlers.current.onArrive(zone),
        onZone: (zone) => handlers.current.onZone(zone),
        onFrameRate: showFps
          ? (rate, reduced) => setFps(`${rate} fps · ${reduced ? "reduced" : "full"} quality`)
          : undefined,
        onLost: (lost) => setStatus(lost ? "failed" : "ready"),
        onRobotMove: (x, y, onScreen) => follow.current(x, y, onScreen),
      },
      () => cancelled,
    )
      .then((release) => {
        if (!release) return;
        if (cancelled) return release();
        dispose = release;
        setStatus("ready");
      })
      .catch((error) => {
        console.warn("[HEPH] simulator 3D view unavailable", error);
        if (!cancelled) setStatus("failed");
      });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [controls]);

  function apply() {
    const keys = held.current;
    if (!controls.current) return;
    controls.current.drive = {
      throttle: Number(keys.has("forward")) - Number(keys.has("back")) * 0.7,
      turn: Number(keys.has("left")) - Number(keys.has("right")),
    };
  }

  function set(key: Held, down: boolean) {
    if (down) held.current.add(key);
    else held.current.delete(key);
    apply();
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = KEYS[event.code];
      const wantsReset = event.code === "KeyR";
      if ((!key && !wantsReset) || event.metaKey || event.ctrlKey || event.altKey) return;
      // Arrow keys keep scrolling the page while another control has the focus.
      const focus = document.activeElement;
      if (focus && focus !== document.body && !host.current?.parentElement?.contains(focus)) return;
      event.preventDefault();
      if (key) set(key, event.type === "keydown");
      else if (event.type === "keydown" && !event.repeat) reset();
    };
    const release = () => {
      held.current.clear();
      apply();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", release);
    };
    // `set`, `apply` and `reset` only touch refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className={`sim-stage ${expanded ? "sim-stage-full" : ""}`}>
      <div
        ref={host}
        className={`sim-canvas ${camera === "orbit" ? "sim-orbit" : ""}`}
        tabIndex={0}
        role="application"
        aria-label="3D view of the delivery robot. Drive with the arrow keys or W, A, S, D."
      />
      {status !== "ready" && (
        <p className="sim-stage-note mono">
          {status === "loading"
            ? "Loading the 3D view…"
            : "The 3D view is not available on this device. The actions below still work."}
        </p>
      )}
      {card && status === "ready" && (
        <div ref={floating} className="sim-float">
          {card}
        </div>
      )}
      <div className="sim-hud">
        {/* The label of the page is covered in full screen, so the stage repeats it. */}
        {expanded && (
          <p className="sim-full-label mono">
            Simulation machine · Virtual robot · real transactions · demo budget capped
          </p>
        )}
        {children}
      </div>
      <div className="sim-views">
        <div role="group" aria-label="Camera">
          {CAMERA_MODES.map((mode) => (
            <button
              key={mode.id}
              type="button"
              aria-pressed={camera === mode.id}
              aria-label={`${mode.label} camera`}
              onClick={() => choose(mode.id)}
            >
              <SimIcon name={mode.id} />
              <span>{mode.label}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="sim-view-reset"
          aria-label="Reset the robot position"
          title="Reset the robot position (R)"
          disabled={frozen}
          onClick={reset}
        >
          <SimIcon name="reset" />
        </button>
        <button
          type="button"
          aria-label={expanded ? "Leave full screen" : "Full screen"}
          title={expanded ? "Leave full screen (Esc)" : "Full screen"}
          onClick={() => setExpanded((on) => !on)}
        >
          <SimIcon name={expanded ? "shrink" : "expand"} />
        </button>
      </div>
      <p className="sim-keys mono" aria-hidden="true">
        <kbd>W</kbd>
        <kbd>A</kbd>
        <kbd>S</kbd>
        <kbd>D</kbd> move <kbd>R</kbd> reset
        {camera === "orbit" ? " · drag to turn, scroll to zoom" : ""}
      </p>
      {expanded && dock && <div className="sim-full-dock">{dock}</div>}
      {fps !== null && <span className="sim-fps mono">{fps}</span>}
      <div className="sim-pad" role="group" aria-label="Driving controls">
        {PAD.map((button) => (
          <button
            key={button.held}
            type="button"
            aria-label={button.label}
            className={`sim-pad-${button.held}`}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              set(button.held, true);
            }}
            onPointerUp={() => set(button.held, false)}
            onPointerCancel={() => set(button.held, false)}
            onLostPointerCapture={() => set(button.held, false)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") set(button.held, true);
            }}
            onKeyUp={() => set(button.held, false)}
            onContextMenu={(event) => event.preventDefault()}
          >
            {button.icon}
          </button>
        ))}
      </div>
    </div>
  );
}
