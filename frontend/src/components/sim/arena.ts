/**
 * The delivery yard in daylight: sky, concrete walls, low barriers on the open side, a painted
 * floor with three zones, the HEPH logo, lamps and a little greenery. Everything is built from
 * code. Static parts are merged by material to keep the number of draw calls low.
 */
import * as THREE from "three";
import { OBSTACLES, ROOM, ZONES, ZONE_IDS, wallsFacing, type WallSide } from "@/lib/sim-world";
import type { ZoneId } from "@/lib/sim-world";
import { buildCharger, buildCrate, buildDoor, buildSpeaker, createPalette } from "./objects";
import { bake, block, halo, logoTexture, merged, mergedGeometry } from "./parts";

export const SKY_HORIZON = 0xdbe9f5;
const WALL = { height: 1.9, thickness: 0.3 } as const;
const ORANGE = 0xff6a00;

/** A fixed box the robot cannot pass: half sizes, then centre. */
export type Solid = readonly [hx: number, hy: number, hz: number, x: number, y: number, z: number];

export interface Arena {
  group: THREE.Group;
  solids: Solid[];
  /** The glow of each zone ring; the scene brightens the one the robot stands in. */
  rings: Map<ZoneId, THREE.MeshBasicMaterial>;
  /** Hides the walls that would stand between the camera and the yard. */
  update(camera: { x: number; z: number }): void;
}

function canvasTexture(
  width: number,
  height: number,
  paint: (context: CanvasRenderingContext2D) => void,
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context) paint(context);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** A repeatable pseudo random sequence, so the yard looks the same on every visit. */
function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

/** Blue sky with a few soft clouds, painted on the inside of a large sphere. */
function sky(): THREE.Mesh {
  const map = canvasTexture(1024, 512, (g) => {
    const fade = g.createLinearGradient(0, 0, 0, 512);
    fade.addColorStop(0, "#5f9ee6");
    fade.addColorStop(0.32, "#93c1f0");
    fade.addColorStop(0.5, "#e3eff9");
    fade.addColorStop(0.72, "#c3dbf2");
    fade.addColorStop(1, "#a9caec");
    g.fillStyle = fade;
    g.fillRect(0, 0, 1024, 512);
    const random = sequence(7);
    for (let cloud = 0; cloud < 12; cloud++) {
      const cx = random() * 1024;
      const cy = 130 + random() * 90;
      for (let puff = 0; puff < 9; puff++) {
        const x = cx + (random() - 0.5) * 110;
        const y = cy + (random() - 0.5) * 22;
        const r = 14 + random() * 26;
        const soft = g.createRadialGradient(x, y, 0, x, y, r);
        soft.addColorStop(0, "rgba(255,255,255,0.75)");
        soft.addColorStop(1, "rgba(255,255,255,0)");
        g.fillStyle = soft;
        g.fillRect(x - r, y - r, r * 2, r * 2);
      }
    }
  });
  return new THREE.Mesh(
    new THREE.SphereGeometry(70, 32, 16),
    new THREE.MeshBasicMaterial({ map, side: THREE.BackSide, fog: false, toneMapped: false }),
  );
}

/** Concrete slabs, lane markings, the hatched charging bay, zone discs and their names. */
function floorTexture(): THREE.CanvasTexture {
  const scale = 100;
  const width = ROOM.halfWidth * 2 * scale;
  const height = ROOM.halfDepth * 2 * scale;
  const px = (x: number) => (x + ROOM.halfWidth) * scale;
  const pz = (z: number) => (z + ROOM.halfDepth) * scale;
  return canvasTexture(width, height, (g) => {
    g.fillStyle = "#b9b8b5";
    g.fillRect(0, 0, width, height);
    const random = sequence(11);
    for (let i = 0; i < 5200; i++) {
      g.fillStyle = random() > 0.5 ? "rgba(255,255,255,0.10)" : "rgba(40,36,30,0.07)";
      const size = 1 + random() * 3;
      g.fillRect(random() * width, random() * height, size, size);
    }
    g.strokeStyle = "rgba(60,55,50,0.22)";
    g.lineWidth = 3;
    for (let x = 0; x <= width; x += 233) g.strokeRect(x, -4, 0.1, height + 8);
    for (let y = 0; y <= height; y += 250) g.strokeRect(-4, y, width + 8, 0.1);

    // Lanes: a dashed centre line from the door to the open side, with solid edges.
    g.strokeStyle = "rgba(250,248,244,0.9)";
    g.lineWidth = 9;
    g.setLineDash([46, 34]);
    g.beginPath();
    g.moveTo(px(0), pz(-1.4));
    g.lineTo(px(0), pz(ROOM.halfDepth));
    g.stroke();
    g.setLineDash([]);
    g.lineWidth = 6;
    for (const x of [-1.5, 1.5]) {
      g.beginPath();
      g.moveTo(px(x), pz(-0.9));
      g.lineTo(px(x), pz(ROOM.halfDepth - 0.55));
      g.stroke();
    }
    g.strokeRect(px(-ROOM.halfWidth + 0.45), pz(-ROOM.halfDepth + 0.45), width - 90, height - 90);

    // Hatched keep clear bay in front of the charger.
    g.save();
    g.beginPath();
    g.rect(px(3.1), pz(-0.75), 330, 62);
    g.clip();
    g.strokeStyle = "#ff7a14";
    g.lineWidth = 22;
    for (let x = px(3.1) - 80; x < px(6.6); x += 56) {
      g.beginPath();
      g.moveTo(x, pz(-0.75) + 70);
      g.lineTo(x + 70, pz(-0.75) - 8);
      g.stroke();
    }
    g.restore();
    g.strokeStyle = "rgba(250,248,244,0.9)";
    g.lineWidth = 5;
    g.strokeRect(px(3.1), pz(-0.75), 330, 62);

    g.textAlign = "center";
    g.textBaseline = "middle";
    for (const id of ZONE_IDS) {
      const { x, z } = ZONES[id];
      g.fillStyle = "#6d6a66";
      g.beginPath();
      g.arc(px(x), pz(z), 98, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = "rgba(250,248,244,0.95)";
      g.lineWidth = 8;
      g.setLineDash([40, 26]);
      g.beginPath();
      g.arc(px(x), pz(z), 114, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = "#26231f";
      g.font = "800 46px 'Big Shoulders Display', 'Arial Narrow', Arial, sans-serif";
      g.fillText(id.toUpperCase(), px(x), pz(z) + 148);
    }
  });
}

/** Faint tie holes and stains on the concrete panels. */
function concreteTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(256, 256, (g) => {
    g.fillStyle = "#d3d1cd";
    g.fillRect(0, 0, 256, 256);
    const random = sequence(23);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = random() > 0.5 ? "rgba(255,255,255,0.16)" : "rgba(80,74,66,0.09)";
      const size = 1 + random() * 4;
      g.fillRect(random() * 256, random() * 256, size, size);
    }
    g.fillStyle = "rgba(80,74,66,0.35)";
    for (const x of [40, 216]) {
      for (const y of [44, 212]) {
        g.beginPath();
        g.arc(x, y, 4, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.fillStyle = "rgba(70,64,56,0.35)";
    g.fillRect(0, 0, 2, 256);
  });
  texture.wrapS = THREE.RepeatWrapping;
  return texture;
}

export function buildArena(options: { logoUrl: string; coarse: boolean }): Arena {
  const { halfWidth: w, halfDepth: d } = ROOM;
  const group = new THREE.Group();
  const solids: Solid[] = [];
  const standard = (color: number, roughness = 0.85, map?: THREE.Texture) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.05, map: map ?? null });

  const concrete = concreteTexture();
  const wallMat = standard(0xffffff, 0.9, concrete);
  const capMat = standard(0xa9a6a1);
  const graphite = standard(0x45474c, 0.6);
  const white = standard(0xf0ede8, 0.55);
  const orange = standard(ORANGE, 0.5);
  const lampGlow = new THREE.MeshBasicMaterial({ color: 0xffc46b, toneMapped: false });
  const leaf = standard(0x5c8f3a, 0.9);

  group.add(sky());

  // ---------- floor ----------
  // The yard stands against the sky: there is no ground around it.
  const slab = new THREE.Mesh(
    new THREE.BoxGeometry(w * 2 + WALL.thickness * 2, 0.2, d * 2 + WALL.thickness * 2),
    standard(0xa4a19c),
  );
  slab.position.y = -0.105;
  group.add(slab);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(w * 2, d * 2),
    standard(0xffffff, 0.62, floorTexture()),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.001;
  floor.receiveShadow = true;
  group.add(floor);
  solids.push([w, 0.1, d, 0, -0.1, 0]);
  // The walls and the barriers: nothing leaves the yard.
  solids.push(
    [w + 0.3, 1, 0.15, 0, 1, -d - 0.15],
    [w + 0.3, 1, 0.15, 0, 1, d + 0.15],
    [0.15, 1, d, -w - 0.15, 1, 0],
    [0.15, 1, d, w + 0.15, 1, 0],
  );

  // ---------- walls ----------
  const logo = new THREE.MeshBasicMaterial({
    map: logoTexture(options.logoUrl),
    transparent: true,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const walls = new Map<WallSide, { full: THREE.Group; curb: THREE.Mesh }>();
  /** A wall is drawn along x with its face towards +z, then turned into place. */
  function wall(side: WallSide, length: number, at: [number, number], turn: number) {
    const full = new THREE.Group();
    const face = new THREE.PlaneGeometry(length, WALL.height);
    const uv = face.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * (length / WALL.height));
    face.translate(0, WALL.height / 2, WALL.thickness / 2 + 0.001);
    const panel = new THREE.Mesh(face, wallMat);
    panel.receiveShadow = true;
    full.add(panel);
    const trim: THREE.BufferGeometry[] = [
      block([length + 0.3, WALL.height - 0.02, WALL.thickness], [0, WALL.height / 2 - 0.01, 0]),
    ];
    full.add(merged(trim, capMat));
    full.add(
      merged([block([length + 0.4, 0.09, WALL.thickness + 0.12], [0, WALL.height, 0])], capMat),
    );
    // A rail along the top.
    const rail: THREE.BufferGeometry[] = [
      block([length, 0.035, 0.035], [0, WALL.height + 0.34, 0]),
    ];
    for (let x = -length / 2; x <= length / 2 + 0.01; x += length / 12) {
      rail.push(block([0.035, 0.32, 0.035], [x, WALL.height + 0.18, 0]));
    }
    full.add(merged(rail, graphite));
    // Orange and graphite curb stones at the foot of the wall.
    const stones: [THREE.BufferGeometry[], THREE.BufferGeometry[]] = [[], []];
    const count = Math.floor(length / 0.5);
    for (let i = 0; i < count; i++) {
      const x = -length / 2 + (i + 0.5) * (length / count);
      stones[i % 2].push(
        block([length / count - 0.03, 0.16, 0.12], [x, 0.08, WALL.thickness / 2 + 0.06]),
      );
    }
    full.add(merged(stones[0], orange), merged(stones[1], graphite));
    full.position.set(at[0], 0, at[1]);
    full.rotation.y = turn;
    const curb = merged([block([length + 0.4, 0.16, WALL.thickness], [0, 0.08, 0])], capMat);
    curb.position.copy(full.position);
    curb.rotation.copy(full.rotation);
    curb.visible = false;
    // Walls are shown and hidden one by one, so they are joined one by one.
    full.userData.separate = true;
    curb.userData.separate = true;
    group.add(full, curb);
    walls.set(side, { full, curb });
    return full;
  }

  const back = wall("back", w * 2, [0, -d - 0.15], 0);
  const left = wall("left", d * 2, [-w - 0.15, 0], Math.PI / 2);
  const right = wall("right", d * 2, [w + 0.15, 0], -Math.PI / 2);
  const faceZ = WALL.thickness / 2;

  /** Lamps with a warm glow. */
  function lamps(parent: THREE.Group, positions: number[]) {
    const housing: THREE.BufferGeometry[] = [];
    const light: THREE.BufferGeometry[] = [];
    for (const x of positions) {
      housing.push(block([0.42, 0.1, 0.16], [x, 1.48, faceZ + 0.08]));
      light.push(block([0.34, 0.035, 0.1], [x, 1.415, faceZ + 0.09]));
      const glow = halo(0xffa84a, 0.75);
      glow.position.set(x, 1.38, faceZ + 0.2);
      parent.add(glow);
    }
    parent.add(merged(housing, graphite), new THREE.Mesh(mergedGeometry(light), lampGlow));
  }
  lamps(back, [-2, 2, 5]);
  lamps(left, [-2.6, 0.4, 3]);
  lamps(right, [-3, 0, 3]);

  // The logo, large on the back wall and again on the left wall.
  for (const [parent, x, size] of [
    [back, -3.55, 2.3],
    [left, 1.7, 2.1],
  ] as const) {
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(size, size * 0.3125), logo);
    sign.position.set(x, 1.02, faceZ + 0.012);
    parent.add(sign);
  }
  // Three slanted orange bars, the yard's marking.
  function chevrons(parent: THREE.Group, x: number) {
    const bars = [0, 0.34, 0.68].map((offset) => {
      const shape = new THREE.Shape();
      shape.moveTo(0, 0);
      shape.lineTo(0.16, 0);
      shape.lineTo(-0.14, 0.5);
      shape.lineTo(-0.3, 0.5);
      const geometry = new THREE.ShapeGeometry(shape);
      geometry.translate(x + offset, 0.78, faceZ + 0.01);
      return geometry;
    });
    parent.add(new THREE.Mesh(mergedGeometry(bars), orange));
  }
  chevrons(back, 3.2);
  chevrons(right, -1.2);

  const palette = createPalette();
  // The sliding door in the middle of the back wall.
  const door = buildDoor(palette);
  door.position.z = faceZ;
  back.add(door);

  // Vines hanging over the wall tops.
  const vines: Array<[THREE.Group, number, number]> = [
    [back, -6, 0.9],
    [back, 4.1, 0.6],
    [left, -1.4, 0.8],
    [right, 2, 0.7],
  ];
  const random = sequence(41);
  const leafShape = new THREE.IcosahedronGeometry(0.075, 0);
  const perVine = options.coarse ? 28 : 60;
  const dummy = new THREE.Object3D();
  for (const [parent, x, spread] of vines) {
    const cluster = new THREE.InstancedMesh(leafShape, leaf, perVine);
    for (let i = 0; i < perVine; i++) {
      const drop = random() ** 1.6;
      dummy.position.set(
        x + (random() - 0.5) * spread * (1 - drop * 0.6),
        WALL.height + 0.08 - drop * 0.85,
        faceZ + 0.04 + random() * 0.08,
      );
      dummy.rotation.set(random() * 3, random() * 3, random() * 3);
      dummy.scale.set(1, 0.55, 0.8 + random() * 0.5);
      dummy.updateMatrix();
      cluster.setMatrixAt(i, dummy.matrix);
    }
    parent.add(cluster);
  }

  // ---------- low barriers on the open side ----------
  const bases: THREE.BufferGeometry[] = [];
  const barriers: THREE.BufferGeometry[] = [];
  const stripes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const x = -w + 0.9 + i * ((w * 2 - 1.8) / 7);
    bases.push(block([1.38, 0.1, 0.36], [x, 0.05, d + 0.2]));
    barriers.push(block([1.35, 0.11, 0.32], [x, 0.155, d + 0.2]));
    barriers.push(block([1.25, 0.16, 0.2], [x, 0.28, d + 0.2]));
    stripes.push(block([0.8, 0.07, 0.012], [x, 0.28, d + 0.095]));
  }
  group.add(merged(bases, graphite), merged(barriers, white), merged(stripes, orange));

  // ---------- planters ----------
  const pots: THREE.BufferGeometry[] = [];
  const foliage: THREE.BufferGeometry[] = [];
  for (const [x, z] of [
    [-w + 0.4, -0.9],
    [w - 0.4, -1.9],
    [-w + 0.4, d - 0.4],
    [w - 0.4, d - 0.4],
  ] as const) {
    pots.push(block([0.5, 0.36, 0.5], [x, 0.18, z]));
    solids.push([0.25, 0.4, 0.25, x, 0.4, z]);
    for (let i = 0; i < 9; i++) {
      const blade = new THREE.ConeGeometry(0.075, 0.46, 5);
      blade.translate(0, 0.23, 0);
      blade.rotateZ((random() - 0.5) * 1.3);
      blade.rotateX((random() - 0.5) * 1.3);
      blade.translate(x + (random() - 0.5) * 0.16, 0.36, z + (random() - 0.5) * 0.16);
      foliage.push(blade);
    }
  }
  group.add(merged(pots, white), merged(foliage, leaf));

  // ---------- objects ----------
  for (const o of OBSTACLES) solids.push([o.halfWidth, 0.6, o.halfDepth, o.x, 0.6, o.z]);
  const [shelf, station, speaker, depot] = OBSTACLES;
  function place(object: THREE.Group, x: number, z: number, turn = 0, y = 0) {
    object.position.set(x, y, z);
    object.rotation.y = turn;
    group.add(object);
  }
  // The charger looks towards its bay and the camera side.
  place(buildCharger(palette), station.x - 0.05, station.z + 0.05, -0.8);
  place(buildSpeaker(palette), speaker.x, speaker.z, -Math.PI / 2);
  // The package point: a stack of crates.
  place(buildCrate(palette, 0.8, 0.55, 0.72), shelf.x, shelf.z - 0.4);
  place(buildCrate(palette, 0.8, 0.55, 0.72), shelf.x, shelf.z + 0.4, 0.08);
  place(buildCrate(palette, 0.72, 0.5, 0.66), shelf.x - 0.03, shelf.z - 0.1, -0.12, 0.55);
  // A second stack waits by the other wall.
  place(buildCrate(palette, 0.95, 0.6, 0.85), depot.x, depot.z - 0.5, 0.05);
  place(buildCrate(palette, 0.95, 0.6, 0.85), depot.x, depot.z + 0.45, -0.07);
  place(buildCrate(palette, 0.82, 0.52, 0.74), depot.x - 0.02, depot.z, 0.16, 0.6);

  // ---------- zone rings ----------
  const rings = new Map<ZoneId, THREE.MeshBasicMaterial>();
  for (const id of ZONE_IDS) {
    const glowMat = new THREE.MeshBasicMaterial({
      color: ORANGE,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      toneMapped: false,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.78, 0.9, 56), glowMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(ZONES[id].x, 0.012, ZONES[id].z);
    group.add(ring);
    rings.set(id, glowMat);
  }

  // Everything that never moves becomes a few meshes.
  for (const { full } of walls.values()) bake(full);
  bake(group);

  return {
    group,
    solids,
    rings,
    update(camera) {
      const shown = wallsFacing(camera);
      for (const [side, { full, curb }] of walls) {
        full.visible = shown[side];
        curb.visible = !shown[side];
      }
    },
  };
}
