/** Camera positions of the simulator. Pure maths, used by the 3D scene. */
import { ROOM, wrapAngle, type Point } from "./sim-world";

export type CameraMode = "follow" | "orbit" | "top";

export const CAMERA_MODES: ReadonlyArray<{ id: CameraMode; label: string }> = [
  { id: "follow", label: "Follow" },
  { id: "orbit", label: "Orbit" },
  { id: "top", label: "Top" },
];

/** Vertical field of view in degrees. */
export const CAMERA_FOV = 40;

export interface CameraPose {
  position: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
}

/** Angle around the room (0 looks from the door side) and height angle above the floor. */
export interface Orbit {
  yaw: number;
  pitch: number;
  /** 1 shows the whole room; smaller is closer. */
  zoom: number;
}

export const ORBIT_START: Orbit = { yaw: 0, pitch: 0.89, zoom: 1 };
const PITCH = { min: 0.25, max: 1.45 } as const;
const ZOOM = { min: 0.45, max: 1.35 } as const;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function turnOrbit(orbit: Orbit, yaw: number, pitch: number, zoom = 1): Orbit {
  return {
    yaw: wrapAngle(orbit.yaw + yaw),
    pitch: clamp(orbit.pitch + pitch, PITCH.min, PITCH.max),
    zoom: clamp(orbit.zoom * zoom, ZOOM.min, ZOOM.max),
  };
}

const halfFov = Math.tan(((CAMERA_FOV / 2) * Math.PI) / 180);

/** Distance from which the whole room fits, also on a narrow screen. */
export function roomDistance(aspect: number): number {
  return Math.max((ROOM.halfDepth + 1.2) / halfFov, (ROOM.halfWidth + 0.4) / (halfFov * aspect));
}

export function orbitPose(orbit: Orbit, aspect: number): CameraPose {
  const range = roomDistance(aspect) * orbit.zoom;
  // On a narrow screen the room sits lower, below the status and messages.
  const target = { x: 0, y: 0, z: aspect < 1.2 ? -0.9 : 0.2 };
  const flat = range * Math.cos(orbit.pitch);
  return {
    target,
    position: {
      x: target.x + flat * Math.sin(orbit.yaw),
      y: range * Math.sin(orbit.pitch),
      z: target.z + flat * Math.cos(orbit.yaw),
    },
  };
}

export function topPose(aspect: number): CameraPose {
  const target = { x: 0, y: 0, z: 0 };
  // A tiny tilt keeps "up" on the screen pointing at the back wall.
  return { target, position: { x: 0, y: roomDistance(aspect) * 1.02, z: 0.01 } };
}

/** Swings the follow camera to the side, so the rover's flank and logo are seen. */
export const FOLLOW_SWING = 0.65;

/**
 * Behind the rover, to one side and a little above it, looking ahead. Heading 0 faces +z and grows towards
 * +x. A narrow screen stands further back so the surroundings stay visible.
 */
export function followPose(position: Point, heading: number, aspect: number): CameraPose {
  const back = aspect < 1 ? 7.6 : 5.6;
  const ahead = { x: Math.sin(heading), z: Math.cos(heading) };
  const from = { x: Math.sin(heading + FOLLOW_SWING), z: Math.cos(heading + FOLLOW_SWING) };
  return {
    position: {
      x: position.x - from.x * back,
      y: back * 0.47,
      z: position.z - from.z * back,
    },
    target: { x: position.x + ahead.x * 0.8, y: 0.8, z: position.z + ahead.z * 0.8 },
  };
}
