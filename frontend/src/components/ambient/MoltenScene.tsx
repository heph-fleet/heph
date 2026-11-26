"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import * as THREE from "three";
import { activeTheme, canvasPalette, isDarkTheme, type Theme } from "@/lib/theme";

/**
 * Concrete Cube Forge.
 *
 * A cluster of concrete cubes (composition from `concrete-cube`: 4 size tiers, all cubes
 * axis-aligned) that tells its story through 5 scroll steps:
 *   0 MACHINE    one cluster cube glows orange (the machine)
 *   1 ROUTER     12 cubes form a single gate (HephRouter, the only door)
 *   2 HEPHHOOK   the gate becomes 4 rings: Gate, Talos, Kill Switch, Tier (green once passed)
 *   3 V4 POOL    all cubes lie down into a pool; the machine cube melts into gold (USDG)
 *   4 USDG → PAY small gold cubes flow out as payment
 *
 * The scroll contract is unchanged: `window.HEPH = { f, enter, after }` is filled by app/page.tsx.
 * Colors follow the active theme (`--hot`, Gold tier from canvasPalette).
 */

// ---------- helper ----------
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smooth = (x: number) => x * x * (3 - 2 * x);

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Quad<T> = [T, T, T, T];
type CubeMesh = THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>;

interface Cube {
  mesh: CubeMesh;
  pos: Quad<THREE.Vector3>; // position per formation: cluster, gate, hook, pool
  size: Quad<number>;
  ring: number; // hook ring index (0-3), -1 if not part of a ring
  gate: boolean;
  rim: boolean; // pool rim: extended upward
}

interface Floater {
  mesh: CubeMesh;
  home: THREE.Vector3;
  phase: number;
  speed: number;
  index: number;
}

type HephScroll = { f?: number; enter?: number; after?: number; on?: boolean };

const GREEN = new THREE.Color("#3BE08F"); // attestation color, matches TPM-GATEWAY
const FALLBACK_HOT = "#ff5a1f";

/** Uniform cluster scale so it fits the tunnel and pool formations. */
const CL = 0.8;

/** Light intensity multiplier r147 -> r187 (result of visual calibration against concrete-cube). */
const LIGHT_K = 2;

/** bumpScale r147 -> r187: bump scale in r152+ is weaker, so it is raised. */
const BUMP = 6;

/** [count, min size, max size, spread radius], same as concrete-cube. */
const TIERS: Array<[number, number, number, number]> = [
  [6, 1.7, 2.2, 1.9],
  [10, 1.15, 1.55, 2.8],
  [16, 0.7, 1.0, 3.3],
  [18, 0.4, 0.6, 3.6],
];
const FLOATER_COUNT = 16;
const POOL_N = 7; // 7x7 pool = 49 cubes (50-cube cluster, one becomes the machine cube)

export function MoltenScene() {
  const pathname = usePathname();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // The 3D scene is only loaded on the homepage. Subpages do not render #gl.
  const isHomepage = pathname === "/";

  useEffect(() => {
    if (!isHomepage) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // ---------- renderer, camera, light ----------
    // Some environments (headless browsers, no-GPU VMs, crawlers) have no WebGL.
    // Without this guard the thrown error unmounts the whole homepage.
    const renderer = (() => {
      try {
        return new THREE.WebGLRenderer({
          canvas,
          antialias: true,
          alpha: true,
          preserveDrawingBuffer: true,
        });
      } catch (err) {
        console.warn("[HEPH] WebGL unavailable, skipping 3D background", err);
        return null;
      }
    })();
    if (!renderer) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
    camera.position.set(0, 0.8, 13);
    camera.lookAt(0, 0, 0);

    // Intensity is matched to concrete-cube (three r147, legacy lighting) via LIGHT_K
    const hemi = new THREE.HemisphereLight(0xfffaf2, 0xcfc7ba, 0.95 * LIGHT_K);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff6ea, 1.9 * LIGHT_K);
    key.position.set(-7, 12, 8);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, {
      left: -12,
      right: 12,
      top: 12,
      bottom: -12,
      near: 1,
      far: 40,
    });
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.03;
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xe8eef5, 0.45 * LIGHT_K);
    fill.position.set(8, 3, 6);
    scene.add(fill);

    const root = new THREE.Group();
    scene.add(root);

    // Invisible floor: only receives shadows
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.2 });
    const groundGeo = new THREE.PlaneGeometry(80, 80);
    const ground = new THREE.Mesh(groundGeo, shadowMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -3.4;
    ground.receiveShadow = true;
    root.add(ground);

    // ---------- embers: glowing orange ember particles floating upward ----------
    const EMBER_COUNT = 700;
    const emberPos = new Float32Array(EMBER_COUNT * 3);
    const emberSp: number[] = [];
    const emberRnd = mulberry32(42);
    for (let i = 0; i < EMBER_COUNT; i++) {
      emberPos[i * 3] = (emberRnd() - 0.5) * 14;
      emberPos[i * 3 + 1] = (emberRnd() - 0.5) * 12;
      emberPos[i * 3 + 2] = (emberRnd() - 0.5) * 10;
      emberSp.push(0.005 + emberRnd() * 0.012);
    }
    const emberGeo = new THREE.BufferGeometry();
    emberGeo.setAttribute("position", new THREE.BufferAttribute(emberPos, 3));
    const emberMat = new THREE.PointsMaterial({
      color: new THREE.Color(FALLBACK_HOT),
      size: 0.045,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const embers = new THREE.Points(emberGeo, emberMat);
    scene.add(embers);

    // ---------- procedural concrete texture (same as concrete-cube) ----------
    const makeConcrete = (seed: number) => {
      const r = mulberry32(seed);
      const S = 512;
      const c = document.createElement("canvas");
      c.width = c.height = S;
      const g = c.getContext("2d");
      if (g) {
        g.fillStyle = "#9b9992";
        g.fillRect(0, 0, S, S);
        const img = g.getImageData(0, 0, S, S);
        for (let i = 0; i < img.data.length; i += 4) {
          const n = (r() - 0.5) * 40;
          img.data[i] += n;
          img.data[i + 1] += n;
          img.data[i + 2] += n;
        }
        g.putImageData(img, 0, 0);
        for (let k = 0; k < 70; k++) {
          const x = r() * S;
          const y = r() * S;
          const rad = 20 + r() * 90;
          const gr = g.createRadialGradient(x, y, 0, x, y, rad);
          gr.addColorStop(0, r() > 0.5 ? "rgba(220,218,210,.10)" : "rgba(60,58,54,.10)");
          gr.addColorStop(1, "rgba(0,0,0,0)");
          g.fillStyle = gr;
          g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
        }
        for (let p = 0; p < 160; p++) {
          g.fillStyle = `rgba(35,33,30,${0.25 + r() * 0.4})`;
          g.beginPath();
          g.arc(r() * S, r() * S, 0.6 + r() * 1.8, 0, Math.PI * 2);
          g.fill();
        }
        g.strokeStyle = "rgba(50,48,44,.55)";
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(S / 2, 0);
        g.lineTo(S / 2, S);
        g.moveTo(0, S / 2);
        g.lineTo(S, S / 2);
        g.stroke();
        g.strokeStyle = "rgba(40,38,34,.5)";
        g.lineWidth = 6;
        g.strokeRect(0, 0, S, S);
      }
      const t = new THREE.CanvasTexture(c);
      t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      return t;
    };

    const textures: THREE.Texture[] = [];
    const baseMats = [101, 202, 303].map((seed) => {
      const map = makeConcrete(seed);
      map.colorSpace = THREE.SRGBColorSpace;
      const bump = map.clone();
      bump.colorSpace = THREE.NoColorSpace;
      bump.needsUpdate = true;
      textures.push(map, bump);
      return new THREE.MeshStandardMaterial({
        map,
        bumpMap: bump,
        bumpScale: BUMP,
        roughness: 0.96,
        metalness: 0,
      });
    });

    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const materials: THREE.MeshStandardMaterial[] = [];

    // Material is cloned per cube so each cube can glow on its own (texture stays shared)
    const makeMesh = (size: number, matIndex: number): CubeMesh => {
      const mat = baseMats[matIndex].clone();
      materials.push(mat);
      const mesh = new THREE.Mesh(boxGeo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.scale.setScalar(size);
      root.add(mesh);
      return mesh;
    };

    // ---------- cluster: random number sequence identical to concrete-cube ----------
    const rnd = mulberry32(11);
    const range = (a: number, b: number) => a + (b - a) * rnd();
    const pickMat = () => Math.floor(rnd() * baseMats.length);

    interface Raw {
      p: THREE.Vector3;
      s: number;
      mat: number;
    }
    const raw: Raw[] = [];
    TIERS.forEach(([count, smin, smax, rad]) => {
      for (let i = 0; i < count; i++) {
        let u = 0;
        let v = 0;
        let w = 0;
        let tries = 0;
        do {
          u = range(-1, 1);
          v = range(-1, 1);
          w = range(-1, 1);
          tries++;
        } while (u * u + v * v + w * w > 1 && tries < 30);
        let x = u * rad * 1.05;
        const y = v * rad * 0.92;
        const z = w * rad * 0.92;
        if (x > 1.5) x += range(0, 1.3); // right side starts to disperse
        const s = range(smin, smax);
        raw.push({ p: new THREE.Vector3(x, y, z), s, mat: pickMat() });
      }
    });

    // Small cubes floating away (same as concrete-cube)
    const floaters: Floater[] = [];
    for (let i = 0; i < FLOATER_COUNT; i++) {
      const s = range(0.2, 0.42);
      const x = range(4.2, 8.2);
      const y = range(-3, 3);
      const z = range(-3, 3);
      const mesh = makeMesh(s * CL, pickMat());
      mesh.rotation.set(range(-0.5, 0.5), range(-0.5, 0.5), range(-0.5, 0.5));
      const phase = rnd() * 6.28;
      const speed = range(0.4, 0.9);
      // pulled closer so they stay on screen next to the hero text
      floaters.push({
        mesh,
        home: new THREE.Vector3(x, y, z).multiplyScalar(CL * 0.8),
        phase,
        speed,
        index: i,
      });
    }

    // Machine cube: a medium-sized cluster cube that faces the camera most and is clearly visible
    let heroIdx = 0;
    let best = -Infinity;
    raw.forEach((r, i) => {
      if (r.s < 0.7 || r.s > 1.55) return;
      const score = r.p.x * 0.35 + r.p.y * 0.2 + r.p.z * 0.9;
      if (score > best) {
        best = score;
        heroIdx = i;
      }
    });
    const heroRaw = raw[heroIdx];
    const hero = makeMesh(heroRaw.s * CL, heroRaw.mat);
    const heroStart = heroRaw.p.clone().multiplyScalar(CL);
    const heroSize0 = heroRaw.s * CL;
    // Machine cube keyframes: [u, x, y, z, size]
    const HERO_KEYS: Array<[number, number, number, number, number]> = [
      [0, heroStart.x, heroStart.y, heroStart.z, heroSize0],
      [1, 0, 0, 2.4, 0.6],
      [1.5, 0, 0, 2.4, 0.6],
      [2.5, 0, 0, -2.6, 0.5],
      [3, 0, -0.62, 0, 0.4],
      [4, 0, -0.62, 0, 0.4],
    ];

    // The rest (49 cubes) are shuffled with a separate generator so the cluster does not change
    const rnd2 = mulberry32(7);
    const rest = raw.filter((_, i) => i !== heroIdx);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(rnd2() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }

    // Push the remaining cubes away from the tunnel axis so the gate/rings are not covered
    const clearTunnel = (v: THREE.Vector3, minR: number, back: number) => {
      const r = Math.hypot(v.x, v.y) || 0.001;
      const nr = minR + r * 0.55;
      return new THREE.Vector3((v.x / r) * nr, (v.y / r) * nr, v.z - back);
    };

    const SQUARE = [
      [-1, -1],
      [0, -1],
      [1, -1],
      [1, 0],
      [1, 1],
      [0, 1],
      [-1, 1],
      [-1, 0],
    ];

    const cubes: Cube[] = rest.map((q, i) => {
      const mesh = makeMesh(q.s * CL, q.mat);
      const p0 = q.p.clone().multiplyScalar(CL);
      const s0 = q.s * CL;
      // formation 1: 12 cubes become a circular gate
      let p1: THREE.Vector3;
      let s1: number;
      if (i < 12) {
        const a = (i / 12) * Math.PI * 2;
        p1 = new THREE.Vector3(Math.cos(a) * 1.5, Math.sin(a) * 1.5, 0);
        s1 = 0.55;
      } else {
        p1 = clearTunnel(p0, 2.7, 0.8);
        s1 = s0 * 0.8;
      }
      // formation 2: 32 cubes become 4 square rings
      let p2: THREE.Vector3;
      let s2: number;
      if (i < 32) {
        const [sx, sy] = SQUARE[i & 7];
        p2 = new THREE.Vector3(sx * 0.75, sy * 0.75, 1.4 - (i >> 3) * 1.1);
        s2 = 0.55;
      } else {
        p2 = clearTunnel(p0, 2.4, 1.2);
        s2 = s0 * 0.7;
      }
      // formation 3: 7x7 pool, rim extended upward
      const gx = i % POOL_N;
      const gz = Math.floor(i / POOL_N);
      const rim = gx === 0 || gx === POOL_N - 1 || gz === 0 || gz === POOL_N - 1;
      const half = (POOL_N - 1) / 2;
      const p3 = new THREE.Vector3((gx - half) * 0.75, -1.2, (gz - half) * 0.75);
      return {
        mesh,
        pos: [p0, p1, p2, p3],
        size: [s0, s1, s2, 0.72],
        ring: i < 32 ? i >> 3 : -1,
        gate: i < 12,
        rim,
      };
    });

    // ---------- theme ----------
    const hot = new THREE.Color(FALLBACK_HOT);
    const gold = new THREE.Color("#ffc266");
    let tint = 1;
    let appliedTheme: Theme | null = null;
    const applyTheme = (theme: Theme) => {
      appliedTheme = theme;
      const dark = isDarkTheme(theme);
      const palette = canvasPalette(theme);
      const cssHot = getComputedStyle(document.documentElement).getPropertyValue("--hot").trim();
      hot.set(/^#[0-9a-f]{6}$/i.test(cssHot) ? cssHot : FALLBACK_HOT);
      emberMat.color.copy(hot);
      gold.set(palette.tier.Gold);
      tint = dark ? 0.72 : 1;
      shadowMat.opacity = dark ? 0.38 : 0.2;
      hemi.intensity = (dark ? 0.7 : 0.95) * LIGHT_K;
      renderer.toneMappingExposure = dark ? 1 : 1.1;
    };

    const tmpC = new THREE.Color();
    /** Set the light inside the cube; returns how bright it is (0-1) to darken the albedo. */
    const glow = (
      mat: THREE.MeshStandardMaterial,
      hotAmt: number,
      green: number,
      rimHot: number,
      goldT: number,
    ): number => {
      mat.emissive
        .copy(hot)
        .lerp(gold, goldT)
        .multiplyScalar(hotAmt + rimHot);
      if (green > 0) mat.emissive.add(tmpC.copy(GREEN).multiplyScalar(green));
      return Math.min(1, (hotAmt + rimHot) * 2 + green * 1.2);
    };

    // ---------- resize + pointer ----------
    const handleResize = () => {
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
    };
    handleResize();
    window.addEventListener("resize", handleResize);

    let mx = 0;
    let my = 0;
    const handlePointerMove = (e: PointerEvent) => {
      mx = e.clientX / window.innerWidth - 0.5;
      my = e.clientY / window.innerHeight - 0.5;
    };
    window.addEventListener("pointermove", handlePointerMove);

    // ---------- loop ----------
    let animId = 0;
    let t = 0;
    let idleAngle = 0;
    let wasSleeping = false;
    const tmp = new THREE.Vector3();

    root.scale.setScalar(0.85);

    const tick = () => {
      animId = requestAnimationFrame(tick);

      const S = (window as unknown as { HEPH?: HephScroll }).HEPH || {};
      if (S.on === false) return;

      const after = S.after || 0;

      // Put the render loop to sleep from the "Every myth..." section downward so laptop GPUs do not overheat
      const isSleeping = after >= 0.96;
      if (isSleeping) {
        if (!wasSleeping) {
          // Render one final static frame, then turn off shadow calculation
          renderer.shadowMap.autoUpdate = false;
          renderer.render(scene, camera);
          wasSleeping = true;
        }
        // Make sure the canvas opacity style stays up to date
        const isRevealed =
          !canvas.classList.contains("swarm-bg-target") ||
          canvas.classList.contains("swarm-revealed");
        canvas.style.opacity = isRevealed ? `${1 - 0.85 * after}` : "0";
        return; // DONE: 0% WebGL GPU computation in the lower sections!
      }

      if (wasSleeping) {
        renderer.shadowMap.autoUpdate = true;
        wasSleeping = false;
      }

      if (!reducedMotion) t += 0.016;

      const theme = activeTheme();
      if (theme !== appliedTheme) applyTheme(theme);

      const f = S.f || 0;
      const narrow = window.innerWidth < 860;

      // u: 0..4, the center of step k is exactly at u = k (aligned with activeStep in page.tsx)
      const u = clamp(f * 5 - 0.5, 0, 4);
      const k = Math.min(Math.floor(u), 3);
      const k2 = Math.min(k + 1, 3);
      const q = smooth(u - k);
      const poolMix = k === 3 ? 1 : k2 === 3 ? q : 0;

      // heroBlend: 1 in the Hero, decays smoothly to 0 when entering the 5 steps
      const heroBlend = 1 - smooth(clamp(u * 1.8));

      if (!reducedMotion) {
        // Continuous rotation in the hero
        idleAngle += 0.0035 * heroBlend;

        // update the ember particles
        for (let i = 0; i < EMBER_COUNT; i++) {
          emberPos[i * 3 + 1] += emberSp[i];
          if (emberPos[i * 3 + 1] > 6) emberPos[i * 3 + 1] = -6;
        }
        emberGeo.attributes.position.needsUpdate = true;
      }

      const targetScale = narrow ? 0.6 : 0.85;
      root.scale.setScalar(root.scale.x + (targetScale - root.scale.x) * 0.08);
      root.position.x += ((narrow ? 0 : 2.2) - root.position.x) * 0.08;

      // Subtle levitation breathing in the hero
      const levitate = Math.sin(t * 0.9) * 0.09 * heroBlend;
      root.position.y += ((narrow ? 1.9 : 0) + levitate - root.position.y) * 0.08;

      // Continuous 360 rotation in the hero that decays and locks straight while the formation is read
      const baseFormRotY = -0.66 + 0.2 * clamp(u);
      root.rotation.y =
        baseFormRotY + (idleAngle + Math.sin(t * 0.25) * 0.1) * heroBlend + mx * 0.2;
      root.rotation.x =
        0.1 + Math.sin(t * 0.4) * 0.04 * heroBlend + my * 0.12 + 0.4 * smooth(clamp(u - 2));

      // machine cube
      let h = 0;
      while (h < HERO_KEYS.length - 2 && u > HERO_KEYS[h + 1][0]) h++;
      const a = HERO_KEYS[h];
      const b = HERO_KEYS[h + 1];
      const hh = smooth(clamp((u - a[0]) / (b[0] - a[0])));
      const lerp = (i: number) => a[i] + (b[i] - a[i]) * hh;
      const heroZ = lerp(3);
      hero.position.set(lerp(1), lerp(2), heroZ);
      hero.scale.setScalar(lerp(4));
      const goldT = clamp(u - 2.6);
      const heroPulse = Math.sin(t * 2.8) * (0.12 + 0.08 * heroBlend);
      const heroGlow = glow(hero.material, 0.45 + heroPulse, 0, 0, goldT);
      hero.material.color
        .setRGB(1, 1, 1)
        .lerp(gold, goldT * 0.35)
        .multiplyScalar(tint * (1 - 0.8 * heroGlow));

      // cluster -> gate -> rings -> pool
      const gateW = Math.max(0, 1 - Math.abs(u - 1));
      const poolW = clamp(u - 2.2);
      const fade = 1 - smooth(clamp((u - 2.5) / 0.5));
      const hookOn = smooth(clamp((u - 1.3) / 0.3)); // rings only react during the HEPHHOOK step
      for (const c of cubes) {
        tmp.lerpVectors(c.pos[k], c.pos[k2], q);
        const s = c.size[k] + (c.size[k2] - c.size[k]) * q;
        const stretch = c.rim ? 1 + 0.9 * poolMix : 1; // pool rim is taller
        c.mesh.position.set(tmp.x, tmp.y + ((stretch - 1) * s) / 2, tmp.z);
        c.mesh.scale.set(s, s * stretch, s);
        const lit =
          c.ring >= 0 ? clamp((1.4 - c.ring * 1.1 + 0.3 - heroZ) * 2.2) * fade * hookOn : 0;
        const lum = glow(
          c.mesh.material,
          c.gate ? 0.14 * gateW : 0,
          lit * 0.6,
          c.rim ? 0.1 * poolW : 0,
          0,
        );
        c.mesh.material.color.setScalar(tint * (1 - 0.7 * lum));
      }

      // small cubes: float in the hero, then become the payment (USDG) stream in step 5
      const pay = smooth(clamp(u - 3));
      for (const d of floaters) {
        const s = (t * 0.25 + d.index / FLOATER_COUNT) % 1;
        const by = d.home.y + Math.sin(t * d.speed + d.phase) * 0.12;
        const sx = 1.6 + s * 5;
        const sy = -0.5 + Math.sin(d.index * 1.7) * 0.4 + s * 0.3;
        const sz = ((d.index % 4) - 1.5) * 0.5;
        d.mesh.position.set(
          d.home.x + (sx - d.home.x) * pay,
          by + (sy - by) * pay,
          d.home.z + (sz - d.home.z) * pay,
        );
        if (!reducedMotion) d.mesh.rotation.y += 0.0015;
        const dl = glow(d.mesh.material, 0, 0, 0.3 * pay, 1);
        d.mesh.material.color
          .setRGB(1, 1, 1)
          .lerp(gold, pay * 0.35)
          .multiplyScalar(tint * (1 - 0.5 * dl));
      }

      // SwarmFleet controls the canvas reveal via the swarm-revealed class
      const isRevealed =
        !canvas.classList.contains("swarm-bg-target") ||
        canvas.classList.contains("swarm-revealed");
      canvas.style.opacity = isRevealed ? `${1 - 0.85 * after}` : "0";
      renderer.render(scene, camera);
    };

    tick();

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("pointermove", handlePointerMove);
      materials.forEach((m) => m.dispose());
      baseMats.forEach((m) => m.dispose());
      textures.forEach((tx) => tx.dispose());
      shadowMat.dispose();
      boxGeo.dispose();
      groundGeo.dispose();
      emberGeo.dispose();
      emberMat.dispose();
      renderer.dispose();
    };
  }, [isHomepage]);

  if (!isHomepage) return null;

  return <canvas id="gl" ref={canvasRef} className="swarm-bg-target" aria-hidden="true" />;
}
