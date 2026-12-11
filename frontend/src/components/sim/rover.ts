/**
 * The delivery rover, built from code: a white faceted body, a black sensor front with two eyes and
 * a light bar, six chunky wheels, a roof rack and an amber beacon. Ground is y = 0 and the front
 * faces +z. Static parts are merged by material to keep the number of draw calls low.
 */
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { buildCrate, createPalette } from "./objects";
import { block, halo, logoTexture, merged, tube } from "./parts";

const WHEEL = { radius: 0.215, width: 0.22, x: 0.43, spacing: [-0.46, 0, 0.46] } as const;
const WIDTH = { body: 0.82, chassis: 0.58, face: 0.72 } as const;
/** Height of the top of the roof rack, where a parcel rests. */
const DECK_TOP = 1.07;

export interface Rover {
  group: THREE.Group;
  /** Turn `rotation.x` to roll them. */
  wheels: THREE.Object3D[];
  parcel: THREE.Object3D;
  /** Colours the beacon, and the face when the rover is not in its normal state. */
  setLights(beacon: number, face: number | null): void;
}

type Point = readonly [z: number, y: number];

/** A side outline (front to the right) extruded across the rover, with slightly softened edges. */
function slab(outline: readonly Point[], width: number, bevel = 0.018): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y)));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 2,
    curveSegments: 1,
  });
  geometry.translate(0, 0, -(width - bevel * 2) / 2);
  // The shape was drawn in x/y: turn it so that x becomes the rover's length.
  geometry.rotateY(-Math.PI / 2);
  return geometry;
}

/** A tyre with a rounded shoulder and blocks of tread; its axle lies along x. */
function tyreGeometry(): THREE.BufferGeometry[] {
  const { radius, width } = WHEEL;
  const half = width / 2;
  const profile = [
    [radius * 0.6, -half],
    [radius * 0.86, -half],
    [radius * 0.95, -half * 0.72],
    [radius * 0.95, half * 0.72],
    [radius * 0.86, half],
    [radius * 0.6, half],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const body = new THREE.LatheGeometry(profile, 28);
  body.rotateZ(Math.PI / 2);
  const parts: THREE.BufferGeometry[] = [body];
  const blocks = 14;
  for (let i = 0; i < blocks; i++) {
    for (const side of [-1, 1]) {
      const tread = new THREE.BoxGeometry(width * 0.42, radius * 0.11, radius * 0.24);
      // Angled blocks, mirrored left and right, shifted by half a step.
      tread.rotateY(side * 0.45);
      tread.translate(side * width * 0.22, radius * 0.945, 0);
      tread.rotateX(((i + (side > 0 ? 0.5 : 0)) / blocks) * Math.PI * 2);
      parts.push(tread);
    }
  }
  return parts;
}

/** A soft studio room to reflect in the paint. Lights only the rover's own materials. */
function reflections(renderer: THREE.WebGLRenderer): THREE.Texture {
  const generator = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const texture = generator.fromScene(room, 0.04).texture;
  room.dispose();
  generator.dispose();
  return texture;
}

export function buildRover(logoUrl: string, renderer: THREE.WebGLRenderer): Rover {
  const environment = reflections(renderer);
  const standard = (color: number, roughness: number, metalness = 0.1) =>
    new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      envMap: environment,
      envMapIntensity: 0.45,
    });
  const white = standard(0xf1eee9, 0.42);
  const panel = standard(0xfbfaf7, 0.36);
  const gloss = standard(0x1b1e24, 0.16, 0.45);
  const matte = standard(0x2b2e34, 0.62, 0.15);
  const rubber = standard(0x222325, 0.88, 0);
  const steel = standard(0x6a6f77, 0.4, 0.6);
  const orange = standard(0xff7a1a, 0.4);
  orange.emissive.setHex(0x7a2e00);
  const eyes = new THREE.MeshBasicMaterial({ color: 0xfff3d6 });
  const bar = new THREE.MeshBasicMaterial({ color: 0xdfe8ff });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff8a00,
    emissive: 0xff7a00,
    emissiveIntensity: 0.85,
    roughness: 0.3,
  });

  const group = new THREE.Group();

  // ---------- white shell ----------
  const shell = slab(
    [
      [-0.55, 0.5],
      [0.55, 0.5],
      [0.55, 0.6],
      [0.5, 0.86],
      [0.34, 0.94],
      [-0.4, 0.94],
      [-0.54, 0.85],
      [-0.58, 0.77],
      [-0.58, 0.54],
    ],
    WIDTH.body,
    0.035,
  );
  group.add(merged([shell], white));

  // Raised side panels, where the logo sits.
  const plate = slab(
    [
      [-0.46, 0.6],
      [0.3, 0.6],
      [0.37, 0.66],
      [0.37, 0.82],
      [0.28, 0.88],
      [-0.4, 0.88],
      [-0.48, 0.81],
      [-0.48, 0.63],
    ],
    WIDTH.body + 0.018,
    0.006,
  );
  const hatch = slab(
    [
      [-0.595, 0.6],
      [-0.57, 0.6],
      [-0.57, 0.84],
      [-0.595, 0.8],
    ],
    0.58,
    0.004,
  );
  group.add(merged([plate, hatch], panel));

  // ---------- black front, roof and chassis ----------
  const visor = slab(
    [
      [0.43, 0.575],
      [0.665, 0.575],
      [0.678, 0.62],
      [0.662, 0.82],
      [0.6, 0.905],
      [0.46, 0.95],
      [0.35, 0.945],
      [0.44, 0.84],
    ],
    WIDTH.face,
    0.045,
  );
  const lamp = block([WIDTH.face, 0.09, 0.14], [0, 0.543, 0.563]);
  group.add(merged([visor, lamp], gloss));

  const chassis = slab(
    [
      [-0.56, 0.24],
      [-0.5, 0.19],
      [0.56, 0.19],
      [0.645, 0.28],
      [0.645, 0.515],
      [-0.575, 0.515],
      [-0.575, 0.3],
    ],
    WIDTH.chassis,
    0.02,
  );
  const deck = slab(
    [
      [-0.36, 0.92],
      [0.34, 0.92],
      [0.28, 1.015],
      [-0.3, 1.015],
    ],
    0.5,
    0.015,
  );
  const rack: THREE.BufferGeometry[] = [deck, block([0.34, 0.03, 0.34], [0, 1.03, -0.02])];
  for (const side of [-1, 1]) {
    rack.push(block([0.04, 0.035, 0.52], [side * 0.22, 1.045, -0.01]));
    // Mud guard above the wheels.
    rack.push(block([0.11, 0.035, 1.18], [side * 0.34, 0.49, 0]));
    for (const z of WHEEL.spacing) rack.push(tube(0.05, 0.2, [side * 0.31, WHEEL.radius, z], "x"));
  }
  group.add(merged([chassis, ...rack], matte));

  // Grille slats and screws.
  const trim: THREE.BufferGeometry[] = [];
  for (const y of [0.3, 0.355, 0.41]) trim.push(block([0.32, 0.02, 0.012], [0, y, 0.648]));
  for (const side of [-1, 1]) {
    for (const y of [0.29, 0.47]) {
      trim.push(tube(0.014, 0.012, [side * (WIDTH.chassis / 2), y, 0.52], "x", 10));
      trim.push(tube(0.014, 0.012, [side * (WIDTH.chassis / 2), y, -0.46], "x", 10));
    }
  }
  group.add(merged(trim, steel));

  // ---------- orange accents ----------
  const accents: THREE.BufferGeometry[] = [block([0.2, 0.03, 0.012], [0, 0.43, -0.592])];
  for (const side of [-1, 1]) {
    const x = side * (WIDTH.body / 2);
    accents.push(block([0.014, 0.038, 0.17], [x, 0.545, -0.47]));
    accents.push(block([0.014, 0.026, 0.1], [x, 0.535, 0.45]));
  }
  group.add(merged(accents, orange));

  // ---------- lights ----------
  // Two rounded eyes.
  const face = [-0.15, 0.15].map((x) => {
    const eye = new THREE.CapsuleGeometry(0.021, 0.12, 4, 10);
    eye.rotateZ(Math.PI / 2);
    eye.scale(1, 1, 0.35);
    eye.translate(x, 0.735, 0.675);
    return eye;
  });
  group.add(new THREE.Mesh(mergeGeometries(face), eyes));
  face.forEach((part) => part.dispose());
  group.add(new THREE.Mesh(block([0.6, 0.062, 0.016], [0, 0.545, 0.638]), bar));
  const barGlow = halo(0xbcd0ff, 1);
  barGlow.scale.set(0.82, 0.16, 1);
  barGlow.position.set(0, 0.545, 0.69);
  group.add(barGlow);

  // ---------- beacon, at the rear right corner ----------
  group.add(
    merged(
      [
        tube(0.05, 0.05, [-0.29, 0.955, -0.45]),
        tube(0.022, 0.24, [-0.29, 1.07, -0.45]),
        tube(0.056, 0.04, [-0.29, 1.2, -0.45]),
        tube(0.04, 0.018, [-0.29, 1.34, -0.45]),
      ],
      matte,
    ),
  );
  group.add(new THREE.Mesh(tube(0.047, 0.115, [-0.29, 1.275, -0.45]), beaconMat));
  const beaconGlow = halo(0xff8a00, 0.4);
  beaconGlow.position.set(-0.29, 1.275, -0.45);
  group.add(beaconGlow);

  // ---------- logo on both sides ----------
  const logo = new THREE.MeshBasicMaterial({
    map: logoTexture(logoUrl),
    transparent: true,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  for (const side of [-1, 1]) {
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.1875), logo);
    decal.position.set(side * (WIDTH.body / 2 + 0.011), 0.74, -0.055);
    decal.rotation.y = (side * Math.PI) / 2;
    group.add(decal);
  }

  // ---------- wheels ----------
  const tyre = merged(tyreGeometry(), rubber);
  const hub = merged(
    [
      tube(WHEEL.radius * 0.6, WHEEL.width * 0.86, [0, 0, 0], "x", 24),
      tube(WHEEL.radius * 0.36, WHEEL.width * 1.02, [0, 0, 0], "x", 20),
    ],
    matte,
  );
  const details: THREE.BufferGeometry[] = [];
  for (const face of [-1, 1]) {
    const ring = new THREE.TorusGeometry(WHEEL.radius * 0.5, 0.011, 8, 28);
    ring.rotateY(Math.PI / 2);
    ring.translate(face * (WHEEL.width * 0.44), 0, 0);
    details.push(ring);
    for (let i = 0; i < 5; i++) {
      const angle = (i / 5) * Math.PI * 2;
      const out = WHEEL.radius * 0.24;
      details.push(
        tube(
          0.014,
          0.012,
          [face * (WHEEL.width * 0.515), Math.cos(angle) * out, Math.sin(angle) * out],
          "x",
          8,
        ),
      );
    }
  }
  const bolts = merged(details, steel);
  const wheels = [-1, 1].flatMap((side) =>
    WHEEL.spacing.map((z) => {
      const wheel = new THREE.Group();
      wheel.add(tyre.clone(), hub.clone(), bolts.clone());
      wheel.position.set(side * WHEEL.x, WHEEL.radius, z);
      group.add(wheel);
      return wheel;
    }),
  );

  const parcel = buildCrate(createPalette(), 0.46, 0.3, 0.4);
  parcel.position.set(0, DECK_TOP - 0.005, -0.02);
  parcel.visible = false;
  group.add(parcel);

  return {
    group,
    wheels,
    parcel,
    setLights(beacon, tint) {
      beaconMat.color.setHex(beacon);
      beaconMat.emissive.setHex(beacon);
      beaconGlow.material.color.setHex(beacon);
      barGlow.material.color.setHex(tint ?? 0xbcd0ff);
      eyes.color.setHex(tint ?? 0xfff3d6);
      bar.color.setHex(tint ?? 0xdfe8ff);
    },
  };
}
