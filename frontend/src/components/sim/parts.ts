/** Small building blocks shared by the rover and the yard. */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { recolorMark } from "@/lib/sim-logo";

export function block(
  size: readonly [number, number, number],
  at: readonly [number, number, number],
): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(...size);
  geometry.translate(...at);
  return geometry;
}

export function tube(
  radius: number,
  height: number,
  at: readonly [number, number, number],
  axis: "x" | "y" = "y",
  segments = 20,
): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(radius, radius, height, segments);
  if (axis === "x") geometry.rotateZ(Math.PI / 2);
  geometry.translate(...at);
  return geometry;
}

export function merged(parts: THREE.BufferGeometry[], material: THREE.Material): THREE.Mesh {
  const flat = parts.map((part) => (part.index ? part.toNonIndexed() : part));
  const geometry = mergeGeometries(flat, false);
  for (const part of new Set([...parts, ...flat])) part.dispose();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** The mark and the word on a transparent picture, filled in once the image has loaded. */
export function logoTexture(url: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 160;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const paint = canvas.getContext("2d", { willReadFrequently: true });
  if (!paint) return texture;
  const word = () => {
    paint.fillStyle = "#141312";
    paint.font = "800 128px 'Big Shoulders Display', 'Arial Narrow', Arial, sans-serif";
    paint.textBaseline = "middle";
    paint.fillText("HEPH", 176, 86, 320);
    texture.needsUpdate = true;
  };
  const image = new Image();
  image.onload = () => {
    paint.drawImage(image, 4, 0, 160, 160);
    const data = paint.getImageData(0, 0, 160 + 4, 160);
    recolorMark(data.data);
    paint.putImageData(data, 0, 0);
    word();
  };
  image.onerror = word;
  image.src = url;
  return texture;
}

/** A round soft glow that always faces the camera. */
export function halo(color: number, size: number): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const paint = canvas.getContext("2d");
  if (paint) {
    const fade = paint.createRadialGradient(32, 32, 0, 32, 32, 32);
    fade.addColorStop(0, "rgba(255,255,255,0.85)");
    fade.addColorStop(0.4, "rgba(255,255,255,0.28)");
    fade.addColorStop(1, "rgba(255,255,255,0)");
    paint.fillStyle = fade;
    paint.fillRect(0, 0, 64, 64);
  }
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(canvas),
      color,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.6,
    }),
  );
  sprite.scale.setScalar(size);
  return sprite;
}

/** Merges geometries for a mesh whose material the caller provides. */
export function mergedGeometry(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map((part) => (part.index ? part.toNonIndexed() : part));
  const geometry = mergeGeometries(flat, false);
  for (const part of new Set([...parts, ...flat])) part.dispose();
  return geometry;
}

/**
 * Joins the plain opaque meshes under `root` to save draw calls, without changing how they look:
 * meshes that share a surface (shine, metal, reflections) become one mesh with a colour per
 * corner. Textured, glowing, transparent, two sided and instanced meshes stay as they are, and so
 * does everything under a child marked `userData.separate`.
 */
export function bake(root: THREE.Group): void {
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  const surfaces = new Map<string, THREE.Mesh[]>();
  const visit = (object: THREE.Object3D) => {
    const mesh = object as THREE.Mesh;
    const own = mesh.material as THREE.MeshStandardMaterial | undefined;
    const plain =
      mesh.isMesh &&
      !(mesh as unknown as THREE.InstancedMesh).isInstancedMesh &&
      own?.isMeshStandardMaterial &&
      !own.map &&
      !own.transparent &&
      own.side === THREE.FrontSide &&
      own.emissive.getHex() === 0;
    if (plain) {
      const surface = [own.roughness, own.metalness, own.envMap?.uuid, own.envMapIntensity].join();
      surfaces.set(surface, [...(surfaces.get(surface) ?? []), mesh]);
    }
    for (const child of object.children) if (!child.userData.separate) visit(child);
  };
  visit(root);
  for (const found of surfaces.values()) {
    if (found.length < 2) continue;
    const pieces = found.map((mesh) => {
      const own = mesh.material as THREE.MeshStandardMaterial;
      const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      geometry.applyMatrix4(toRoot.clone().multiply(mesh.matrixWorld));
      // A mesh that was joined before already carries its colours: they must be kept.
      const painted = own.vertexColors && geometry.hasAttribute("color");
      for (const name of Object.keys(geometry.attributes)) {
        const keep = name === "position" || name === "normal" || (painted && name === "color");
        if (!keep) geometry.deleteAttribute(name);
      }
      if (!painted) {
        const { r, g, b } = own.color;
        const count = geometry.attributes.position.count;
        const colors = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) colors.set([r, g, b], i * 3);
        geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      }
      return geometry;
    });
    const material = (found[0].material as THREE.MeshStandardMaterial).clone();
    material.color.setHex(0xffffff);
    material.vertexColors = true;
    for (const mesh of found) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    const joined = new THREE.Mesh(mergedGeometry(pieces), material);
    joined.castShadow = true;
    joined.receiveShadow = true;
    root.add(joined);
  }
}
