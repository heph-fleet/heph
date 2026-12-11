/**
 * The 3D building and the rover: three.js for drawing, Rapier for physics. Every model is
 * built here from basic shapes. The scene only reflects state; it never sends anything.
 */
import * as THREE from "three";
import { ROBOT, START, ZONES, steerTo, zoneAt, type Drive, type ZoneId } from "@/lib/sim-world";
import {
  CAMERA_FOV,
  ORBIT_START,
  followPose,
  orbitPose,
  topPose,
  turnOrbit,
  type CameraMode,
  type Orbit,
} from "@/lib/sim-camera";
import { QUALITY_START, judgeQuality, reducedRatio } from "@/lib/sim-quality";
import { SKY_HORIZON, buildArena } from "./arena";
import { buildCrate, createPalette } from "./objects";
import { buildRover } from "./rover";

export type RobotMood = "ready" | "frozen" | "hijacked";

/** Shared with the page: the page writes, the scene reads every frame. */
export interface SimControls {
  drive: Drive;
  /** Zones still to visit by autopilot, in order. Driving by hand cancels it. */
  route: ZoneId[];
  mood: RobotMood;
  carrying: boolean;
  /** A short coloured flash: payment confirmed or attempt blocked. */
  flash: { kind: "paid" | "blocked"; id: number } | null;
  camera: CameraMode;
  /** The visitor's own view in orbit mode. */
  orbit: Orbit;
  /** Raised to put the rover and the crates back where they started. */
  reset: number;
}

export interface SimSceneEvents {
  onArrive(zone: ZoneId): void;
  onZone(zone: ZoneId | null): void;
  /** Frames drawn in the last second, and whether the quality was lowered. */
  onFrameRate?(fps: number, reduced: boolean): void;
  /** The browser took the graphics away (true) or gave them back (false). */
  onLost?(lost: boolean): void;
  /** Where the rover's top is on the screen, in pixels of the stage. */
  onRobotMove?(x: number, y: number, onScreen: boolean): void;
}

export const createControls = (): SimControls => ({
  drive: { throttle: 0, turn: 0 },
  route: [],
  mood: "ready",
  carrying: false,
  flash: null,
  camera: "follow",
  orbit: ORBIT_START,
  reset: 0,
});

export { turnOrbit };

const COLORS = {
  hot: 0xff5a1f,
  cold: 0x1f7bff,
  alarm: 0xff2d2d,
  paid: 0x14b866,
};

const STEP = 1 / 60;

/** Builds the scene inside `host`. Resolves to a function that releases everything. */
export async function createSimScene(
  host: HTMLElement,
  controls: SimControls,
  events: SimSceneEvents,
  isCancelled: () => boolean,
): Promise<(() => void) | null> {
  const { default: RAPIER } = await import("@dimforge/rapier3d-compat");
  await RAPIER.init();
  if (isCancelled()) return null;

  const coarse = window.matchMedia("(pointer: coarse)").matches;
  // Visitors who ask for less motion get steady lights instead of pulses.
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const renderer = new THREE.WebGLRenderer({ antialias: !coarse, powerPreference: "default" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2));
  renderer.shadowMap.enabled = !coarse;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.setAttribute("aria-hidden", "true");
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY_HORIZON);
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 160);
  scene.add(new THREE.HemisphereLight(0xe3f0ff, 0xb9a893, 1.75));
  const sun = new THREE.DirectionalLight(0xffe0b5, 2.1);
  sun.position.set(-6, 10, 5);
  sun.castShadow = !coarse;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 });
  scene.add(sun);

  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });

  const solid = (halfX: number, halfY: number, halfZ: number, x: number, y: number, z: number) =>
    world.createCollider(RAPIER.ColliderDesc.cuboid(halfX, halfY, halfZ).setTranslation(x, y, z));

  // ---------- yard ----------
  const arena = buildArena({ logoUrl: "/brand/heph-mark.png", coarse });
  scene.add(arena.group);
  for (const [hx, hy, hz, x, y, z] of arena.solids) solid(hx, hy, hz, x, y, z);
  const rings = arena.rings;

  // Loose crates the rover can push around.
  const CRATES = [
    [-2.4, 0.9],
    [2.6, 1.7],
    [3.2, -0.2],
  ];
  const cargo = createPalette();
  const loose = CRATES.map(([x, z]) => {
    // The picture is a crate standing on the floor; the collision box is centred on the body.
    const mesh = new THREE.Group();
    const picture = buildCrate(cargo, 0.52, 0.5, 0.52);
    picture.position.y = -0.25;
    mesh.add(picture);
    scene.add(mesh);
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(x, 0.3, z).setLinearDamping(2.5),
    );
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.25, 0.25, 0.25).setDensity(0.4), body);
    return { mesh, body };
  });

  // ---------- rover ----------
  const model = buildRover("/brand/heph-mark.png", renderer);
  const { group: rover, wheels, parcel } = model;
  scene.add(rover);
  const glow = new THREE.PointLight(COLORS.hot, 1.2, 4);
  glow.position.set(0, 1.9, 0);
  rover.add(glow);
  // Phones draw no shadows: a soft patch keeps the rover on the ground.
  if (coarse) {
    const patch = new THREE.Mesh(
      new THREE.CircleGeometry(0.85, 32),
      new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
      }),
    );
    patch.rotation.x = -Math.PI / 2;
    patch.position.y = 0.008;
    patch.scale.set(0.85, 1, 1);
    rover.add(patch);
  }

  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(START.x, 0.31, START.z)
      .setRotation({ x: 0, y: 1, z: 0, w: 0 }) // facing the back wall
      .enabledRotations(false, true, false)
      .setCanSleep(false),
  );
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(ROBOT.halfWidth + 0.1, 0.3, ROBOT.halfDepth)
      .setDensity(3)
      .setFriction(0.2),
    body,
  );

  // ---------- effects ----------
  /** A ring that spreads from the rover when a payment is confirmed or blocked. */
  const waveMat = new THREE.MeshBasicMaterial({
    color: COLORS.paid,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const wave = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), waveMat);
  wave.rotation.x = -Math.PI / 2;
  wave.visible = false;
  scene.add(wave);
  /** A cold cage around a frozen rover. */
  const cage = new THREE.Group();
  const cageBox = new THREE.BoxGeometry(1.5, 1.65, 1.85);
  const cageEdges = new THREE.LineSegments(
    new THREE.EdgesGeometry(cageBox),
    new THREE.LineBasicMaterial({ color: COLORS.cold }),
  );
  const cageFill = new THREE.Mesh(
    cageBox,
    new THREE.MeshBasicMaterial({
      color: COLORS.cold,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    }),
  );
  cage.add(cageEdges, cageFill);
  cage.visible = false;
  scene.add(cage);
  /** Slow red light over the whole room during a hijack. */
  const alarm = new THREE.PointLight(COLORS.alarm, 0, 22, 1);
  alarm.position.set(0, 4, 0);
  scene.add(alarm);

  // ---------- loop ----------
  let zone: ZoneId | null = null;
  let flashId = 0;
  let flashColor = COLORS.paid;
  let flashUntil = 0;

  function step(time: number) {
    const q = body.rotation();
    const heading = 2 * Math.atan2(q.y, q.w);
    const at = body.translation();
    const position = { x: at.x, z: at.z };
    let { throttle, turn } = controls.drive;

    if (controls.mood === "frozen") {
      throttle = 0;
      turn = 0;
      controls.route = [];
    } else if (controls.mood === "hijacked") {
      throttle = 0.25 * Math.sin(time * 9);
      turn = Math.sin(time * 6.3) + 0.6 * Math.sin(time * 13);
      controls.route = [];
    } else if (throttle || turn) {
      controls.route = [];
    } else if (controls.route.length) {
      const next = controls.route[0];
      const drive = steerTo(position, heading, ZONES[next]);
      if (drive) {
        ({ throttle, turn } = drive);
      } else {
        controls.route.shift();
        events.onArrive(next);
      }
    }

    const speed = throttle * ROBOT.maxSpeed;
    body.setLinvel(
      { x: Math.sin(heading) * speed, y: body.linvel().y, z: Math.cos(heading) * speed },
      true,
    );
    body.setAngvel({ x: 0, y: turn * ROBOT.turnRate, z: 0 }, true);
    world.step();
    for (const wheel of wheels) wheel.rotation.x += (speed / 0.215) * STEP;

    const current = zoneAt(position);
    if (current !== zone) {
      zone = current;
      events.onZone(zone);
    }
  }

  let resetId = controls.reset;
  function applyReset() {
    if (controls.reset === resetId) return;
    resetId = controls.reset;
    const still = { x: 0, y: 0, z: 0 };
    const place = (item: typeof body, x: number, y: number, z: number, w: number, yy: number) => {
      item.setTranslation({ x, y, z }, true);
      item.setRotation({ x: 0, y: yy, z: 0, w }, true);
      item.setLinvel(still, true);
      item.setAngvel(still, true);
    };
    place(body, START.x, 0.31, START.z, 0, 1);
    loose.forEach((crate, index) => {
      const [x, z] = CRATES[index];
      place(crate.body, x, 0.3, z, 1, 0);
    });
    controls.route = [];
    controls.carrying = false;
  }

  const eye = new THREE.Vector3();
  const look = new THREE.Vector3();
  const goalEye = new THREE.Vector3();
  const goalLook = new THREE.Vector3();
  const onTop = new THREE.Vector3();
  let placed = false;
  /** Moves the camera towards the chosen view; `blend` 1 jumps there. */
  function aim(blend: number) {
    const at = body.translation();
    const q = body.rotation();
    const pose =
      controls.camera === "follow"
        ? followPose({ x: at.x, z: at.z }, 2 * Math.atan2(q.y, q.w), camera.aspect)
        : controls.camera === "top"
          ? topPose(camera.aspect)
          : orbitPose(controls.orbit, camera.aspect);
    goalEye.set(pose.position.x, pose.position.y, pose.position.z);
    goalLook.set(pose.target.x, pose.target.y, pose.target.z);
    const part = placed ? blend : 1;
    placed = true;
    eye.lerp(goalEye, part);
    look.lerp(goalLook, part);
    camera.position.copy(eye);
    camera.lookAt(look);
  }

  function draw(time: number, elapsed: number) {
    const at = body.translation();
    const q = body.rotation();
    rover.position.set(at.x, at.y - 0.31, at.z);
    rover.quaternion.set(q.x, q.y, q.z, q.w);
    for (const crate of loose) {
      const p = crate.body.translation();
      const r = crate.body.rotation();
      crate.mesh.position.set(p.x, p.y, p.z);
      crate.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
    parcel.visible = controls.carrying;

    if (controls.flash && controls.flash.id !== flashId) {
      flashId = controls.flash.id;
      flashColor = controls.flash.kind === "paid" ? COLORS.paid : COLORS.alarm;
      flashUntil = time + 1.4;
    }
    const left = flashUntil - time;
    wave.visible = left > 0 && !calm;
    if (wave.visible) {
      wave.position.set(at.x, 0.03, at.z);
      wave.scale.setScalar(1 + (1.4 - left) * 2.2);
      waveMat.color.setHex(flashColor);
      waveMat.opacity = Math.min(1, left / 1.4);
    }
    cage.visible = controls.mood === "frozen";
    cage.position.set(at.x, 0.84, at.z);
    cage.quaternion.copy(rover.quaternion);
    // Under three pulses a second, so the yard never strobes.
    alarm.intensity = controls.mood === "hijacked" ? 34 + (calm ? 0 : 24 * Math.sin(time * 6)) : 0;
    let color = COLORS.hot;
    if (controls.mood === "frozen") color = COLORS.cold;
    if (controls.mood === "hijacked") {
      color = calm || Math.sin(time * 18) > 0 ? COLORS.alarm : 0x330000;
    }
    if (time < flashUntil) color = flashColor;
    // Normally only the beacon changes; frozen, hijacked and flashes also tint the face.
    const tinted = controls.mood !== "ready" || time < flashUntil;
    model.setLights(color === COLORS.hot ? 0xffa21f : color, tinted ? color : null);
    glow.color.setHex(color);
    glow.intensity = time < flashUntil ? 14 : 1.2;

    for (const [id, mat] of rings) {
      mat.opacity = id === zone ? 1 : 0.62 + 0.14 * Math.sin(time * 2);
    }
    // Dragging answers at once; following the rover is smoothed.
    const speed = controls.camera === "orbit" ? 14 : 4;
    aim(1 - Math.exp(-speed * elapsed));
    arena.update(camera.position);
    renderer.render(scene, camera);
    if (events.onRobotMove) {
      onTop.set(at.x, at.y + 1.05, at.z).project(camera);
      const inside = onTop.z < 1 && Math.abs(onTop.x) < 1 && Math.abs(onTop.y) < 1;
      events.onRobotMove(
        ((onTop.x + 1) / 2) * host.clientWidth,
        ((1 - onTop.y) / 2) * host.clientHeight,
        inside,
      );
    }
  }

  function resize() {
    const width = host.clientWidth || 1;
    const height = host.clientHeight || 1;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);
  resize();

  let frame = 0;
  let last = performance.now();
  let pending = 0;
  let frames = 0;
  let measuredAt = last;
  let onScreen = true;

  let quality = QUALITY_START;
  /** Only phones step down, and only in sharpness. */
  function adjust(fps: number) {
    if (!coarse || quality.reduced) return;
    quality = judgeQuality(quality, fps);
    if (!quality.reduced) return;
    renderer.setPixelRatio(reducedRatio(renderer.getPixelRatio()));
    resize();
  }
  const lost = (event: Event) => {
    event.preventDefault();
    events.onLost?.(true);
  };
  const restored = () => events.onLost?.(false);
  renderer.domElement.addEventListener("webglcontextlost", lost);
  renderer.domElement.addEventListener("webglcontextrestored", restored);

  function tick(now: number) {
    frame = requestAnimationFrame(tick);
    // A long pause (hidden tab) must not become a burst of physics steps.
    pending = Math.min(pending + (now - last) / 1000, STEP * 5);
    const elapsed = Math.min((now - last) / 1000, 0.25);
    last = now;
    if (!onScreen) return;
    applyReset();
    while (pending >= STEP) {
      step(now / 1000);
      pending -= STEP;
    }
    draw(now / 1000, elapsed);
    frames++;
    if (now - measuredAt >= 1000) {
      const fps = Math.round((frames * 1000) / (now - measuredAt));
      adjust(fps);
      events.onFrameRate?.(fps, quality.reduced);
      frames = 0;
      measuredAt = now;
    }
  }
  const visibility = new IntersectionObserver(([entry]) => (onScreen = entry.isIntersecting));
  visibility.observe(host);
  frame = requestAnimationFrame(tick);

  return () => {
    cancelAnimationFrame(frame);
    // Disposing loses the context on purpose; that must not be reported.
    renderer.domElement.removeEventListener("webglcontextlost", lost);
    renderer.domElement.removeEventListener("webglcontextrestored", restored);
    resizeObserver.disconnect();
    visibility.disconnect();
    scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of materials) {
        (m as THREE.MeshBasicMaterial | undefined)?.map?.dispose();
        (m as THREE.MeshStandardMaterial | undefined)?.envMap?.dispose();
        m?.dispose();
      }
    });
    sun.shadow.map?.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
    world.free();
  };
}
