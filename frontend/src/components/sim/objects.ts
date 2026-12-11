/**
 * The things in the yard: the charging station, cargo crates, the horn speaker and the sliding
 * door. Each is a group built from code, standing on y = 0 with its front towards +z.
 */
import * as THREE from "three";
import { block, halo, merged, mergedGeometry, tube } from "./parts";

export interface Palette {
  white: THREE.Material;
  panel: THREE.Material;
  graphite: THREE.Material;
  dark: THREE.Material;
  orange: THREE.Material;
  /** Unlit warm light. */
  glow: THREE.Material;
}

export function createPalette(): Palette {
  const standard = (color: number, roughness: number, metalness = 0.05) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness });
  return {
    // Slightly cool, because the sun in the yard is warm.
    white: standard(0xf0f3f8, 0.5),
    panel: standard(0xd5dae2, 0.6),
    graphite: standard(0x44464c, 0.55, 0.15),
    dark: standard(0x24262b, 0.5, 0.2),
    orange: standard(0xff6a00, 0.45),
    glow: new THREE.MeshBasicMaterial({ color: 0xffc46b, toneMapped: false }),
  };
}

type Point = readonly [x: number, y: number];

/** A flat outline seen from the front, given a thickness along z and centred on z = `at`. */
function plate(outline: readonly Point[], depth: number, at = 0, bevel = 0): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: depth - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 1,
    curveSegments: 1,
  });
  geometry.translate(0, 0, at - (depth - bevel * 2) / 2);
  return geometry;
}

/** A rectangle with cut corners. */
function chamfered(x0: number, y0: number, x1: number, y1: number, cut: number): Point[] {
  return [
    [x0 + cut, y0],
    [x1 - cut, y0],
    [x1, y0 + cut],
    [x1, y1 - cut],
    [x1 - cut, y1],
    [x0 + cut, y1],
    [x0, y1 - cut],
    [x0, y0 + cut],
  ];
}

/** A hard shell cargo crate: white body, dark corner bumpers, an orange latch and stripe. */
export function buildCrate(
  palette: Palette,
  width: number,
  height: number,
  depth: number,
): THREE.Group {
  const group = new THREE.Group();
  const corner = Math.min(width, height, depth) * 0.25;
  const inset = corner * 0.18;
  group.add(
    merged(
      [
        block([width - inset, height - inset, depth - inset], [0, height / 2, 0]),
        // The lid sits a little proud.
        block([width * 0.6, inset * 0.7, depth * 0.6], [0, height - inset * 0.2, 0]),
      ],
      palette.white,
    ),
  );
  const bumpers: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    for (const sy of [0, 1]) {
      for (const sz of [-1, 1]) {
        bumpers.push(
          block(
            [corner, corner, corner],
            [
              (sx * (width - corner)) / 2,
              sy ? height - corner / 2 : corner / 2,
              (sz * (depth - corner)) / 2,
            ],
          ),
        );
      }
    }
    // Side handles.
    bumpers.push(
      block([inset * 0.8, height * 0.16, depth * 0.28], [(sx * width) / 2, height * 0.55, 0]),
    );
  }
  // Seam below the lid.
  bumpers.push(block([width - corner * 1.7, height * 0.025, depth], [0, height * 0.74, 0]));
  group.add(merged(bumpers, palette.graphite));
  const accents: THREE.BufferGeometry[] = [];
  for (const sz of [-1, 1]) {
    const z = (sz * (depth - inset * 0.4)) / 2;
    accents.push(block([width * 0.18, height * 0.09, inset], [0, height * 0.74, z]));
    accents.push(
      plate(
        [
          [-width * 0.28, height * 0.28],
          [width * 0.12, height * 0.28],
          [width * 0.18, height * 0.37],
          [-width * 0.22, height * 0.37],
        ],
        inset * 0.5,
        z + sz * 0.004,
      ),
    );
  }
  group.add(merged(accents, palette.orange));
  return group;
}

/** The charging station: a white pillar with a dark lit front, a cable and orange feet. */
export function buildCharger(palette: Palette): THREE.Group {
  const group = new THREE.Group();
  group.add(
    merged(
      [block([1.04, 0.12, 0.72], [0, 0.06, 0]), block([0.9, 0.06, 0.6], [0, 0.15, 0])],
      palette.graphite,
    ),
  );
  group.add(
    merged([plate(chamfered(-0.4, 0.17, 0.4, 1.85, 0.13), 0.46, -0.01, 0.025)], palette.white),
  );
  group.add(
    merged([plate(chamfered(-0.29, 0.24, 0.29, 1.73, 0.09), 0.04, 0.23)], palette.graphite),
  );
  group.add(
    merged(
      [
        plate(chamfered(-0.23, 0.94, 0.23, 1.66, 0.05), 0.02, 0.255),
        plate(chamfered(-0.14, 0.34, 0.14, 0.84, 0.03), 0.02, 0.252),
        // The cable holster on the right side.
        block([0.1, 0.34, 0.26], [0.43, 1.08, 0]),
      ],
      palette.dark,
    ),
  );
  const bolt = plate(
    [
      [0.02, 1.57],
      [-0.11, 1.27],
      [-0.015, 1.28],
      [-0.05, 1.03],
      [0.12, 1.36],
      [0.02, 1.35],
      [0.08, 1.57],
    ],
    0.012,
    0.272,
  );
  const lights = [bolt, block([0.34, 0.035, 0.02], [0, 1.78, 0.245])];
  for (const x of [-0.355, 0.355]) lights.push(block([0.025, 0.7, 0.02], [x, 1.18, 0.232]));
  group.add(new THREE.Mesh(mergedGeometry(lights), palette.glow));
  const shine = halo(0xff8a1a, 0.75);
  shine.position.set(0, 1.31, 0.34);
  group.add(shine);
  const feet: THREE.BufferGeometry[] = [block([0.2, 0.05, 0.03], [0, 1.88, 0.18])];
  for (const side of [-1, 1]) {
    feet.push(
      plate(
        [
          [side * 0.34, 0.12],
          [side * 0.5, 0.12],
          [side * 0.47, 0.42],
          [side * 0.4, 0.46],
          [side * 0.4, 0.18],
        ],
        0.3,
        0.1,
      ),
    );
  }
  group.add(merged(feet, palette.orange));
  // Cable from the holster, down in a loop and up to the plug.
  const path = new THREE.CatmullRomCurve3(
    [
      [0.47, 0.96, 0],
      [0.5, 0.55, 0.03],
      [0.56, 0.3, 0.09],
      [0.66, 0.42, 0.13],
      [0.62, 0.86, 0.12],
      [0.55, 1.08, 0.09],
    ].map(([x, y, z]) => new THREE.Vector3(x, y, z)),
  );
  group.add(merged([new THREE.TubeGeometry(path, 40, 0.032, 8)], palette.dark));
  const grip = block([0.1, 0.24, 0.12], [0, 0, 0]);
  grip.rotateZ(0.5);
  grip.translate(0.52, 1.17, 0.08);
  group.add(merged([grip, tube(0.055, 0.1, [0.46, 1.25, 0.08], "x", 12)], palette.graphite));
  return group;
}

/** A horn speaker on a short pole. The horn points towards +z. */
export function buildSpeaker(palette: Palette): THREE.Group {
  const group = new THREE.Group();
  group.add(
    merged(
      [
        block([0.52, 0.1, 0.52], [0, 0.05, 0]),
        block([0.22, 0.1, 0.22], [0, 0.15, 0]),
        tube(0.055, 1.05, [0, 0.7, 0], "y", 14),
        block([0.2, 0.2, 0.24], [0, 1.3, 0]),
      ],
      palette.graphite,
    ),
  );
  const feet: THREE.BufferGeometry[] = [block([0.1, 0.2, 0.02], [0, 0.82, 0.1])];
  for (const x of [-0.22, 0.22]) {
    for (const z of [-0.22, 0.22]) feet.push(block([0.11, 0.115, 0.11], [x, 0.06, z]));
  }
  group.add(merged(feet, palette.orange));
  group.add(merged([block([0.19, 0.26, 0.09], [0, 0.82, 0.055])], palette.panel));
  // The flared horn, open at the front.
  const horn = new THREE.CylinderGeometry(0.31, 0.09, 0.42, 4, 1, true);
  horn.rotateY(Math.PI / 4);
  horn.rotateX(Math.PI / 2);
  horn.translate(0, 1.3, 0.3);
  const flare = new THREE.Mesh(horn, palette.white.clone());
  (flare.material as THREE.Material).side = THREE.DoubleSide;
  flare.castShadow = true;
  group.add(flare);
  const rim: THREE.BufferGeometry[] = [];
  for (const y of [-0.22, 0.22]) rim.push(block([0.48, 0.045, 0.05], [0, 1.3 + y, 0.51]));
  for (const x of [-0.22, 0.22]) rim.push(block([0.045, 0.48, 0.05], [x, 1.3, 0.51]));
  group.add(merged(rim, palette.white));
  const core = tube(0.13, 0.16, [0, 0, 0], "y", 18);
  core.rotateX(Math.PI / 2);
  core.translate(0, 1.3, 0.36);
  group.add(merged([core], palette.dark));
  const dot = tube(0.085, 0.05, [0, 0, 0], "y", 16);
  dot.rotateX(Math.PI / 2);
  dot.translate(0, 1.3, 0.46);
  group.add(merged([dot], palette.orange));
  return group;
}

/** A double sliding door with hazard stripes, drawn against a wall that lies at z = 0. */
export function buildDoor(palette: Palette): THREE.Group {
  const group = new THREE.Group();
  const frame = (side: number): Point[] => [
    [side * 1.22, 0],
    [side * 1.55, 0],
    [side * 1.55, 1.58],
    [side * 1.42, 1.74],
    [side * 1.22, 1.74],
  ];
  group.add(
    merged(
      [
        plate(frame(-1), 0.22, 0.11, 0.015),
        plate(frame(1), 0.22, 0.11, 0.015),
        block([2.5, 0.18, 0.2], [0, 1.65, 0.1]),
      ],
      palette.white,
    ),
  );
  const inner: THREE.BufferGeometry[] = [
    block([2.44, 0.11, 0.17], [0, 1.52, 0.085]),
    block([0.035, 1.46, 0.1], [0, 0.74, 0.05]),
    block([1.1, 0.14, 0.1], [0, 1.69, 0.18]),
    block([3.22, 0.09, 0.3], [0, 0.045, 0.15]),
  ];
  for (const x of [-1.18, 1.18]) inner.push(block([0.1, 1.55, 0.17], [x, 0.78, 0.085]));
  group.add(merged(inner, palette.graphite));
  group.add(
    merged(
      [-0.575, 0.575].map((x) => block([1.1, 1.38, 0.06], [x, 0.77, 0.04])),
      palette.panel,
    ),
  );
  // Slanted stripes that mirror each other on the two panels.
  const accents: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const x = 0.12 + i * 0.27;
      accents.push(
        plate(
          [
            [side * x, 0.52],
            [side * (x + 0.13), 0.52],
            [side * (x + 0.02), 0.74],
            [side * (x - 0.11), 0.74],
          ],
          0.012,
          0.076,
        ),
      );
    }
    accents.push(block([0.06, 0.3, 0.05], [side * 1.04, 0.74, 0.1]));
    accents.push(
      plate(
        [
          [side * 1.36, 0.09],
          [side * 1.62, 0.09],
          [side * 1.55, 0.24],
          [side * 1.36, 0.32],
        ],
        0.24,
        0.14,
      ),
    );
  }
  group.add(merged(accents, palette.orange));
  group.add(new THREE.Mesh(block([0.62, 0.045, 0.02], [0, 1.69, 0.24]), palette.glow));
  const shine = halo(0xff8a1a, 0.9);
  shine.scale.set(1.2, 0.35, 1);
  shine.position.set(0, 1.69, 0.3);
  group.add(shine);
  return group;
}
