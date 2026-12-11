/** Layout and driving rules of the simulator building. Pure data, used by the 3D scene. */

export interface Point {
  x: number;
  z: number;
}

export type ZoneId = "package" | "charger" | "door";

/** Half the width and depth of the room, in metres. */
export const ROOM = { halfWidth: 7, halfDepth: 5 } as const;
export const ROBOT = { halfWidth: 0.45, halfDepth: 0.66, maxSpeed: 3.2, turnRate: 2.6 } as const;
export const START: Point = { x: 0, z: 1.5 };

/** Where the robot stops to use something. */
export const ZONES: Record<ZoneId, Point> = {
  package: { x: -4.6, z: -2.4 },
  charger: { x: 4.6, z: -2.4 },
  door: { x: 0, z: -3.4 },
};

export const ZONE_IDS = Object.keys(ZONES) as ZoneId[];

export type WallSide = "back" | "left" | "right";

/**
 * Which walls to draw for a camera at this spot. A wall the camera is behind would hide the
 * yard, so it is left out.
 */
export function wallsFacing(camera: Point): Record<WallSide, boolean> {
  return {
    back: camera.z > -ROOM.halfDepth,
    left: camera.x > -ROOM.halfWidth,
    right: camera.x < ROOM.halfWidth,
  };
}

/** Solid furniture, kept along the walls so the middle of the room stays clear. */
export const OBSTACLES: ReadonlyArray<Point & { halfWidth: number; halfDepth: number }> = [
  { x: -6.3, z: -3.9, halfWidth: 0.5, halfDepth: 0.8 }, // package shelf
  { x: 6.3, z: -3.9, halfWidth: 0.5, halfDepth: 0.8 }, // charging station
  { x: 6.5, z: 2.2, halfWidth: 0.35, halfDepth: 0.35 }, // speaker
  { x: -6.2, z: 2.8, halfWidth: 0.6, halfDepth: 1.0 }, // work bench
];

export const ZONE_RADIUS = 1.2;

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function zoneAt(position: Point): ZoneId | null {
  const found = (Object.keys(ZONES) as ZoneId[]).find(
    (id) => distance(position, ZONES[id]) <= ZONE_RADIUS,
  );
  return found ?? null;
}

export interface Drive {
  /** -1 (reverse) to 1 (forward). */
  throttle: number;
  /** -1 (right) to 1 (left). */
  turn: number;
}

/** Wraps an angle to (-PI, PI]. */
export function wrapAngle(angle: number): number {
  const wrapped = Math.atan2(Math.sin(angle), Math.cos(angle));
  return wrapped === -Math.PI ? Math.PI : wrapped;
}

/**
 * Steering towards a target. Heading 0 faces +z and grows towards +x, like a rotation about
 * the y axis. Returns null once the target is reached.
 */
export function steerTo(position: Point, heading: number, target: Point): Drive | null {
  const gap = distance(position, target);
  if (gap < 0.35) return null;
  const wanted = Math.atan2(target.x - position.x, target.z - position.z);
  const error = wrapAngle(wanted - heading);
  const turn = Math.max(-1, Math.min(1, error * 2));
  // Turn on the spot first, then drive; slow down on arrival.
  const throttle = Math.abs(error) > 0.5 ? 0 : Math.min(1, 0.35 + gap / 2);
  return { throttle, turn };
}
