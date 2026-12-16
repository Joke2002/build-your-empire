/**
 * Procedural GLB asset generator for Build Your Empire.
 *
 * IMPORTANT — what these assets are: they are generated, low-poly stylised models assembled
 * from many parametric parts (walls, window frames and glass, sills, roofs, trims, doors,
 * balconies, props) with PBR materials, merged per material and exported as real .glb files.
 * They are a working, consistent placeholder art set — NOT hand-modelled professional assets.
 * Replace any file in client/public/assets/** with an artist-made GLB of the same name
 * (origin at footprint centre, y = 0 ground, 1 tile = 2 m) and the game uses it unchanged.
 *
 *   npm run assets   (runs: tsx scripts/generate-assets.mjs)
 */
import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// GLTFExporter (binary) needs FileReader in Node.
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then((b) => { this.result = b; this.onloadend?.(); this.onload?.({ target: this }); }); }
  readAsDataURL(blob) { blob.arrayBuffer().then((b) => { this.result = `data:${blob.type};base64,${Buffer.from(b).toString("base64")}`; this.onloadend?.(); }); }
};

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "client/public/assets");
const { BUILDINGS } = await import(path.join(ROOT, "shared/src/catalog.ts"));
const TILE = 2;

// ───────────────────────── Builder ─────────────────────────
class Model {
  constructor() { this.parts = new Map(); this.mats = new Map(); }
  mat(key, color, o = {}) {
    if (!this.mats.has(key)) this.mats.set(key, new THREE.MeshStandardMaterial({ name: key, color: new THREE.Color(color), roughness: o.roughness ?? 0.8, metalness: o.metalness ?? 0, ...(o.emissive ? { emissive: new THREE.Color(o.emissive), emissiveIntensity: o.emissiveIntensity ?? 1 } : {}), transparent: !!o.opacity, opacity: o.opacity ?? 1, flatShading: o.flat ?? false }));
    return key;
  }
  add(matKey, geo, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = null) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), s ?? new THREE.Vector3(1, 1, 1));
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(m);
    // No textures are used: keep only position + normal so geometries merge and weld compactly.
    for (const k of Object.keys(g.attributes)) if (!["position", "normal"].includes(k)) g.deleteAttribute(k);
    if (!this.parts.has(matKey)) this.parts.set(matKey, []);
    this.parts.get(matKey).push(g);
  }
  /** Box resting on y (bottom at y). */
  box(m, w, h, d, x = 0, y = 0, z = 0, ry = 0) { this.add(m, new THREE.BoxGeometry(w, h, d), x, y + h / 2, z, ry); }
  cyl(m, rt, rb, h, x = 0, y = 0, z = 0, seg = 16, rx = 0, rz = 0) { this.add(m, new THREE.CylinderGeometry(rt, rb, h, seg), x, y + (rx || rz ? 0 : h / 2), z, 0, rx, rz); }
  sphere(m, r, x, y, z, seg = 12, sy = 1) { this.add(m, new THREE.SphereGeometry(r, seg, Math.max(6, seg / 2)), x, y, z, 0, 0, 0, new THREE.Vector3(1, sy, 1)); }
  ico(m, r, x, y, z, detail = 0, s = null) { this.add(m, new THREE.IcosahedronGeometry(r, detail), x, y, z, 0, 0, 0, s); }
  /** Gable roof: triangular prism along x. */
  gable(m, w, d, h, x, y, z, ry = 0) {
    const s = new THREE.Shape(); s.moveTo(-d / 2, 0); s.lineTo(d / 2, 0); s.lineTo(0, h); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false }); g.translate(0, 0, -w / 2); g.rotateY(Math.PI / 2);
    this.add(m, g, x, y, z, ry);
  }
  /** Hip roof / pyramid. */
  hip(m, w, d, h, x, y, z) { this.add(m, new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1), x, y + h / 2, z, Math.PI / 4, 0, 0, new THREE.Vector3(w, h, d)); }
  toScene(name) {
    const root = new THREE.Group(); root.name = name;
    for (const [key, geos] of this.parts) {
      const merged = mergeVertices(mergeGeometries(geos, false), 1e-4); merged.computeBoundingBox(); merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, this.mats.get(key)); mesh.name = `${name}_${key}`; mesh.castShadow = true; mesh.receiveShadow = true;
      root.add(mesh);
    }
    return root;
  }
}

// ───────────────────────── Shared detail helpers ─────────────────────────
function palette(M) {
  return {
    glass: M.mat("glass", "#2b4a66", { roughness: 0.08, metalness: 0.6 }),
    glassLit: M.mat("glassLit", "#ffd98a", { roughness: 0.2, emissive: "#ffb347", emissiveIntensity: 0.35 }),
    frame: M.mat("frame", "#f3f1ea", { roughness: 0.6 }),
    dark: M.mat("dark", "#2f3338", { roughness: 0.7 }),
    metal: M.mat("metal", "#9aa4ad", { roughness: 0.35, metalness: 0.8 }),
    concrete: M.mat("concrete", "#bfbcb4", { roughness: 0.95 }),
    grass: M.mat("grass", "#6aa84f", { roughness: 1 }),
    paving: M.mat("paving", "#d8d2c4", { roughness: 0.95 }),
    leaf: M.mat("leaf", "#4f8f3a", { roughness: 0.9, flat: true }),
    leaf2: M.mat("leaf2", "#6fae45", { roughness: 0.9, flat: true }),
    trunk: M.mat("trunk", "#6b4a32", { roughness: 0.9 }),
    water: M.mat("water", "#3d8fc6", { roughness: 0.05, metalness: 0.3 }),
    asphalt: M.mat("asphalt", "#3a3d42", { roughness: 0.95 }),
    white: M.mat("white", "#fafafa", { roughness: 0.5 }),
  };
}

/** Windows on all four facades of a box (w × d) for `floors` floors of height fh starting at y0. */
function facadeWindows(M, P, { w, d, x = 0, z = 0, y0 = 0, floors, fh, ww = 0.55, wh = 0.7, spacing = 1.1, lit = 0.25, sides = [0, 1, 2, 3], seed = 1, skipDoor = true }) {
  let rnd = seed;
  const rand = () => ((rnd = (rnd * 9301 + 49297) % 233280) / 233280);
  for (const side of sides) {
    const along = side % 2 === 0 ? w : d;
    const n = Math.max(1, Math.floor((along - 0.4) / spacing));
    for (let f = 0; f < floors; f++) {
      for (let i = 0; i < n; i++) {
        const t = -along / 2 + (along / n) * (i + 0.5);
        if (skipDoor && f === 0 && side === 0 && Math.abs(t) < spacing * 0.6) continue;
        const y = y0 + f * fh + fh * 0.32;
        const off = (side % 2 === 0 ? d : w) / 2 + 0.02;
        const [px, pz, ry] = side === 0 ? [x + t, z + off, 0] : side === 2 ? [x - t, z - off, Math.PI] : side === 1 ? [x + off, z - t, Math.PI / 2] : [x - off, z + t, -Math.PI / 2];
        const g = rand() < lit ? P.glassLit : P.glass;
        M.add(P.frame, new THREE.BoxGeometry(ww + 0.12, wh + 0.12, 0.05), px, y + wh / 2, pz, ry);
        M.add(g, new THREE.BoxGeometry(ww, wh, 0.07), px, y + wh / 2, pz, ry);
        M.add(P.frame, new THREE.BoxGeometry(0.04, wh, 0.09), px, y + wh / 2, pz, ry); // mullion
        M.add(P.frame, new THREE.BoxGeometry(ww + 0.2, 0.06, 0.14), px, y - 0.02, pz, ry); // sill
      }
    }
  }
}

function door(M, P, x, z, ry = 0, color = "#6b4a32", w = 0.7, h = 1.25) {
  const dm = M.mat("door_" + color, color, { roughness: 0.6 });
  M.add(P.frame, new THREE.BoxGeometry(w + 0.16, h + 0.08, 0.06), x, (h + 0.08) / 2, z, ry);
  M.add(dm, new THREE.BoxGeometry(w, h, 0.09), x, h / 2, z, ry);
  M.add(P.metal, new THREE.SphereGeometry(0.035, 8, 6), x + w * 0.35 * Math.cos(ry), h * 0.48, z - w * 0.35 * Math.sin(ry) + 0.06 * Math.cos(ry));
  M.add(P.concrete, new THREE.BoxGeometry(w + 0.5, 0.08, 0.5), x, 0.04, z + 0.2 * Math.cos(ry), ry);
}

function tree(M, P, x, z, s = 1, kind = 0) {
  M.cyl(P.trunk, 0.06 * s, 0.1 * s, 0.7 * s, x, 0, z, 6);
  if (kind === 1) { // conifer
    for (let i = 0; i < 3; i++) M.add(P.leaf, new THREE.ConeGeometry((0.55 - i * 0.13) * s, 0.7 * s, 7), x, (0.9 + i * 0.38) * s, z);
  } else {
    M.ico(P.leaf, 0.5 * s, x, 1.05 * s, z, 1);
    M.ico(P.leaf2, 0.36 * s, x + 0.22 * s, 1.3 * s, z - 0.1 * s, 1);
    M.ico(P.leaf, 0.32 * s, x - 0.2 * s, 1.22 * s, z + 0.15 * s, 1);
  }
}

function lot(M, P, W, D, mat = null) { M.box(mat ?? P.paving, W, 0.06, D, 0, 0, 0); }
function bench(M, P, x, z, ry = 0) {
  const wood = M.mat("wood", "#a0703f", { roughness: 0.8 });
  M.add(wood, new THREE.BoxGeometry(0.7, 0.05, 0.22), x, 0.28, z, ry);
  M.add(wood, new THREE.BoxGeometry(0.7, 0.18, 0.04), x - 0.1 * Math.sin(ry), 0.42, z - 0.1 * Math.cos(ry), ry);
  M.add(P.dark, new THREE.BoxGeometry(0.05, 0.28, 0.2), x - 0.3 * Math.cos(ry), 0.14, z + 0.3 * Math.sin(ry), ry);
  M.add(P.dark, new THREE.BoxGeometry(0.05, 0.28, 0.2), x + 0.3 * Math.cos(ry), 0.14, z - 0.3 * Math.sin(ry), ry);
}
function lamp(M, P, x, z) {
  M.cyl(P.dark, 0.03, 0.045, 1.6, x, 0, z, 8);
  M.box(P.dark, 0.32, 0.04, 0.08, x + 0.12, 1.6, z);
  M.add(M.mat("bulb", "#fff3c4", { emissive: "#ffd36b", emissiveIntensity: 1.2 }), new THREE.BoxGeometry(0.16, 0.05, 0.1), x + 0.22, 1.575, z);
}
function parapet(M, mat, w, d, y, t = 0.12, h = 0.25) {
  M.box(mat, w, h, t, 0, y, d / 2 - t / 2); M.box(mat, w, h, t, 0, y, -d / 2 + t / 2);
  M.box(mat, t, h, d, w / 2 - t / 2, y, 0); M.box(mat, t, h, d, -w / 2 + t / 2, y, 0);
}
function rooftopUnits(M, P, w, d, y) {
  M.box(P.metal, 0.6, 0.35, 0.5, -w * 0.2, y, -d * 0.15);
  M.box(P.metal, 0.4, 0.3, 0.4, w * 0.22, y, d * 0.18);
  M.cyl(P.metal, 0.12, 0.12, 0.4, w * 0.25, y, -d * 0.25, 10);
}

// ───────────────────────── Building generators ─────────────────────────
const G = {};

G.house = (M, P, W, D, o) => {
  lot(M, P, W, D, P.grass);
  const wall = M.mat("wall", o.wall), roof = M.mat("roof", o.roof, { roughness: 0.7 });
  const w = W * 0.62, d = D * 0.55, fh = 1.25, h = fh * o.floors;
  M.box(P.concrete, w + 0.12, 0.18, d + 0.12, 0, 0.04, -0.15);
  M.box(wall, w, h, d, 0, 0.2, -0.15);
  M.box(P.frame, w + 0.04, 0.08, d + 0.04, 0, 0.2 + h - 0.08, -0.15); // trim
  if (o.accent) M.box(M.mat("accent", o.accent, { roughness: 0.7 }), w * 0.35, h, d + 0.02, w * 0.33, 0.2, -0.15);
  facadeWindows(M, P, { w, d, z: -0.15, y0: 0.2, floors: o.floors, fh, spacing: 1.0, seed: W * 7 + o.floors });
  door(M, P, 0, -0.15 + d / 2 + 0.03);
  const rt = o.roofType;
  if (rt === "gable" || rt === "steep") {
    M.gable(roof, w + 0.35, d + 0.35, rt === "steep" ? 1.3 : 0.85, 0, 0.2 + h, -0.15);
    M.gable(wall, w - 0.02, d - 0.02, (rt === "steep" ? 1.3 : 0.85) - 0.12, 0, 0.2 + h, -0.15);
  } else if (rt === "hip") M.hip(roof, w + 0.45, d + 0.45, 0.9, 0, 0.2 + h, -0.15);
  else { parapet(M, roof, w + 0.06, d + 0.06, 0.2 + h, 0.1, 0.18); M.box(roof, w, 0.06, d, 0, 0.2 + h, -0.15); }
  if (o.chimney) M.box(M.mat("brick", "#8c4a36"), 0.3, 0.9, 0.3, w * 0.3, 0.2 + h + 0.3, -0.35);
  // porch, path, hedge, garden
  M.box(P.paving, 0.5, 0.04, D / 2 - d / 2 + 0.2, 0, 0.06, (D / 2 + (-0.15 + d / 2)) / 2);
  for (let i = -1; i <= 1; i += 2) M.box(P.leaf, 0.12, 0.3, D * 0.85, i * (W / 2 - 0.12), 0.06, 0);
  tree(M, P, W * 0.36, D * 0.33, 0.8);
  M.box(M.mat("mailbox", "#c0392b"), 0.12, 0.12, 0.18, -0.45, 0.6, D / 2 - 0.25); M.cyl(P.dark, 0.02, 0.02, 0.55, -0.45, 0.06, D / 2 - 0.25, 6);
};

G.villa = (M, P, W, D) => {
  lot(M, P, W, D, P.grass);
  const wall = M.mat("wall", "#f5efe4"), roof = M.mat("roof", "#d8cfc0"), wood = M.mat("wood", "#9b6b43");
  M.box(wall, 3.4, 1.4, 2.2, -0.6, 0.06, -0.8); M.box(wall, 2.2, 1.3, 1.8, 0.9, 1.46, -1.0);
  M.box(roof, 3.7, 0.1, 2.5, -0.6, 1.46, -0.8); M.box(roof, 2.5, 0.1, 2.1, 0.9, 2.76, -1.0);
  M.box(wood, 0.9, 1.3, 1.82, 1.55, 1.46, -1.0);
  facadeWindows(M, P, { w: 3.4, d: 2.2, x: -0.6, z: -0.8, y0: 0.06, floors: 1, fh: 1.4, ww: 0.9, wh: 0.9, spacing: 1.2, seed: 3 });
  facadeWindows(M, P, { w: 2.2, d: 1.8, x: 0.9, z: -1.0, y0: 1.46, floors: 1, fh: 1.3, ww: 0.8, wh: 0.8, spacing: 1.1, seed: 4, skipDoor: false });
  door(M, P, -1.5, 0.33, 0, "#4a3426");
  // pool + deck + loungers
  M.box(wood, 3.6, 0.08, 1.9, 0.6, 0.06, 1.65);
  M.box(P.white, 2.4, 0.14, 1.3, 0.9, 0.06, 1.7); M.box(P.water, 2.2, 0.15, 1.1, 0.9, 0.07, 1.7);
  for (let i = 0; i < 2; i++) { M.box(P.white, 0.3, 0.08, 0.75, -1.0 + i * 0.45, 0.2, 1.6); M.box(P.white, 0.3, 0.06, 0.3, -1.0 + i * 0.45, 0.3, 1.25); }
  M.cyl(M.mat("umbrella", "#e8735a"), 0.02, 0.5, 0.2, -0.78, 1.0, 2.25, 10); M.cyl(P.dark, 0.02, 0.02, 1.0, -0.78, 0.1, 2.25, 6);
  tree(M, P, -2.3, -2.3, 1.0, 1); tree(M, P, 2.4, 0.3, 0.8); tree(M, P, -2.4, 1.0, 0.7);
};

G.smart_house = (M, P, W, D) => {
  lot(M, P, W, D, P.grass);
  const wall = M.mat("wall", "#eef1f4"), dark = M.mat("anthracite", "#2d3540");
  const solar = M.mat("solar", "#1d3557", { roughness: 0.2, metalness: 0.7 });
  M.box(wall, 2.4, 1.2, 1.9, 0, 0.06, -0.3);
  M.box(dark, 1.4, 1.0, 1.6, 0.3, 1.26, -0.4);
  M.box(P.glass, 2.42, 0.9, 0.05, 0, 0.2, 0.66); // full-height glass
  for (let i = -2; i <= 2; i++) M.box(dark, 0.05, 0.9, 0.08, i * 0.55, 0.2, 0.68);
  M.box(P.glassLit, 1.3, 0.7, 0.05, 0.3, 1.4, 0.41);
  // tilted solar panels on the roof
  for (let i = 0; i < 3; i++) M.add(solar, new THREE.BoxGeometry(0.42, 0.03, 0.7), -0.25 + i * 0.47, 2.36, -0.4, 0, -0.35);
  M.box(dark, 2.6, 0.08, 2.1, 0, 1.26, -0.3);
  M.box(M.mat("evcharger", "#36d1ff", { emissive: "#36d1ff", emissiveIntensity: 0.4 }), 0.12, 0.5, 0.1, -1.4, 0.06, 0.9);
  M.box(P.asphalt, 0.9, 0.03, 1.0, -1.2, 0.06, 1.3);
  door(M, P, 0.75, 0.67, 0, "#2d3540");
  tree(M, P, 1.4, 1.3, 0.7);
};

G.apartment = (M, P, W, D, o) => {
  lot(M, P, W, D);
  const wall = M.mat("wall", o.wall), trim = M.mat("trim", o.trim), fh = 1.0;
  const w = W * 0.8, d = D * 0.72, h = o.floors * fh;
  M.box(trim, w + 0.1, 0.5, d + 0.1, 0, 0.06, 0);
  M.box(wall, w, h, d, 0, 0.56, 0);
  for (let f = 1; f < o.floors; f++) M.box(trim, w + 0.06, 0.06, d + 0.06, 0, 0.56 + f * fh - 0.03, 0);
  facadeWindows(M, P, { w, d, y0: 0.56, floors: o.floors, fh, spacing: 0.9, ww: 0.5, wh: 0.55, seed: 11 });
  // balconies on the front facade
  for (let f = 1; f < o.floors; f++) for (const bx of [-w / 4, w / 4]) {
    M.box(P.concrete, 0.9, 0.06, 0.4, bx, 0.56 + f * fh, d / 2 + 0.2);
    M.box(P.metal, 0.9, 0.3, 0.03, bx, 0.62 + f * fh, d / 2 + 0.39);
  }
  parapet(M, trim, w, d, 0.56 + h); rooftopUnits(M, P, w, d, 0.56 + h);
  M.box(P.glass, 0.9, 0.45, 0.05, 0, 0.06, d / 2 + 0.03); M.box(trim, 1.3, 0.06, 0.6, 0, 0.56, d / 2 + 0.25);
};

G.complex = (M, P, W, D) => {
  lot(M, P, W, D);
  const a = M.mat("wall", "#d6dde3"), b = M.mat("wall2", "#b9c6d1"), trim = M.mat("trim", "#56687a");
  for (const [x, z, f, mat] of [[-1.3, -1.1, 9, a], [1.3, 1.0, 7, b]]) {
    const h = f * 0.95;
    M.box(trim, 2.2, 0.4, 2.2, x, 0.06, z); M.box(mat, 2.0, h, 2.0, x, 0.46, z);
    facadeWindows(M, P, { w: 2.0, d: 2.0, x, z, y0: 0.46, floors: f, fh: 0.95, spacing: 0.8, ww: 0.45, wh: 0.5, seed: f * 3, skipDoor: false });
    for (let k = 1; k < f; k += 1) M.box(trim, 2.06, 0.05, 2.06, x, 0.46 + k * 0.95, z);
    parapet(M, trim, 2.0, 2.0, 0.46 + h); M.box(P.metal, 0.5, 0.4, 0.5, x, 0.46 + h, z);
  }
  M.box(P.grass, 2.0, 0.03, 1.6, 1.3, 0.06, -1.6); M.box(P.grass, 1.6, 0.03, 2.0, -1.6, 0.06, 1.4);
  tree(M, P, 1.0, -1.6, 0.7); tree(M, P, 1.8, -1.5, 0.6, 1); tree(M, P, -1.6, 1.6, 0.7); bench(M, P, -0.9, 1.8);
};

G.tower = (M, P, W, D, o) => {
  lot(M, P, W, D);
  const glass = M.mat("curtain", o.glass, { roughness: 0.1, metalness: 0.7 }), frame = M.mat("tframe", o.frame, { roughness: 0.4, metalness: 0.4 });
  const w = W * 0.78, d = D * 0.78, fh = 0.62, h = o.floors * fh;
  M.box(P.dark, w + 0.2, 0.9, d + 0.2, 0, 0.06, 0); M.box(P.glassLit, w, 0.7, d + 0.22, 0, 0.12, 0);
  M.box(glass, w, h, d, 0, 0.96, 0);
  for (let f = 0; f <= o.floors; f++) M.box(frame, w + 0.04, 0.05, d + 0.04, 0, 0.96 + f * fh - 0.025, 0);
  for (let i = -2; i <= 2; i++) for (const s of [1, -1]) { M.box(frame, 0.05, h, 0.05, (i * w) / 4.4, 0.96, (s * d) / 2); M.box(frame, 0.05, h, 0.05, (s * w) / 2, 0.96, (i * d) / 4.4); }
  // setback crown + sky garden
  M.box(frame, w * 0.7, 0.6, d * 0.7, 0, 0.96 + h, 0);
  for (let i = 0; i < 4; i++) M.ico(P.leaf, 0.18, -w * 0.4 + i * 0.25, 0.96 + h + 0.12, d * 0.42, 0);
  if (o.spire) M.cyl(P.metal, 0.02, 0.09, 2.2, 0, 1.56 + h, 0, 8);
  else M.box(P.metal, 0.5, 0.4, 0.5, 0, 1.56 + h, 0);
};

G.school = (M, P, W, D, o) => {
  lot(M, P, W, D);
  const wall = M.mat("wall", o.wall), roof = M.mat("roof", o.roof), fh = 1.15;
  const w = W * 0.78, d = D * 0.5, z = -D * 0.18, h = o.floors * fh;
  M.box(wall, w, h, d, 0, 0.06, z);
  M.box(P.white, w + 0.05, 0.12, d + 0.05, 0, 0.06 + h - 0.12, z);
  facadeWindows(M, P, { w, d, z, y0: 0.06, floors: o.floors, fh, ww: 0.7, wh: 0.6, spacing: 1.0, seed: 21 });
  M.gable(roof, w + 0.3, d + 0.3, 0.7, 0, 0.06 + h, z);
  M.gable(wall, w * 0.25, d * 0.2 + 0.4, 0.8, 0, 0.06 + h, z + d / 2 - 0.1, Math.PI / 2);
  M.cyl(P.white, 0.18, 0.18, 0.04, 0, 0.06 + h + 0.35, z + d / 2 + 0.08, 16, Math.PI / 2); // clock
  door(M, P, 0, z + d / 2 + 0.03, 0, "#2f5d8a", 0.9);
  // schoolyard with court markings, flagpole, bike rack
  const court = M.mat("court", "#c96a4b"); M.box(court, w * 0.6, 0.03, D * 0.26, -w * 0.12, 0.06, D * 0.3);
  M.box(P.white, 0.04, 0.035, D * 0.26, -w * 0.12, 0.07, D * 0.3);
  M.cyl(P.metal, 0.02, 0.02, 2.2, w * 0.4, 0.06, D * 0.32, 6); M.box(M.mat("flag", "#e63946"), 0.5, 0.32, 0.02, w * 0.4 + 0.25, 1.9, D * 0.32);
  for (let i = 0; i < 4; i++) M.add(P.metal, new THREE.TorusGeometry(0.12, 0.015, 6, 12, Math.PI), w * 0.25 + i * 0.12, 0.08, D * 0.42, Math.PI / 2);
  tree(M, P, -W / 2 + 0.4, D / 2 - 0.4, 0.7);
};

G.university = (M, P, W, D) => {
  lot(M, P, W, D);
  const stone = M.mat("stone", "#e7dfcf"), roof = M.mat("roof", "#7e8f99", { roughness: 0.5, metalness: 0.3 }), w = W * 0.82, d = D * 0.5, z = -0.6;
  M.box(stone, w + 0.3, 0.35, d + 1.0, 0, 0.06, z + 0.25); // podium + stairs
  for (let s = 0; s < 4; s++) M.box(stone, 3.0, 0.09, 0.25, 0, 0.06 + s * 0.09, z + d / 2 + 0.95 - s * 0.22);
  M.box(stone, w, 2.2, d, 0, 0.41, z);
  facadeWindows(M, P, { w, d, z, y0: 0.41, floors: 2, fh: 1.1, ww: 0.45, wh: 0.7, spacing: 0.85, seed: 31 });
  // portico with columns + pediment
  for (let i = 0; i < 6; i++) { M.cyl(stone, 0.11, 0.13, 2.0, -1.25 + i * 0.5, 0.41, z + d / 2 + 0.45, 12); }
  M.box(stone, 3.0, 0.22, 0.75, 0, 2.41, z + d / 2 + 0.35); M.gable(stone, 3.1, 0.85, 0.55, 0, 2.63, z + d / 2 + 0.35, Math.PI / 2);
  M.box(roof, w + 0.1, 0.15, d + 0.1, 0, 2.61, z);
  // dome
  M.cyl(stone, 0.85, 0.85, 0.6, 0, 2.76, z, 24); M.sphere(roof, 0.82, 0, 3.36, z, 24, 0.85); M.cyl(P.metal, 0.03, 0.06, 0.6, 0, 4.0, z, 8);
  tree(M, P, -w / 2, D / 2 - 0.4, 0.8, 1); tree(M, P, w / 2, D / 2 - 0.4, 0.8, 1);
};

G.lab = (M, P, W, D, o) => {
  lot(M, P, W, D);
  const wall = M.mat("wall", "#f1f4f7"), accent = M.mat("accent", "#2bb3a3", { roughness: 0.4 });
  const w = W * 0.74, d = D * 0.6, h = o.big ? 2.2 : 1.7;
  M.box(wall, w, h, d, 0, 0.06, -0.15); M.box(accent, w + 0.04, 0.12, d + 0.04, 0, 0.06 + h - 0.3, -0.15);
  facadeWindows(M, P, { w, d, z: -0.15, y0: 0.06, floors: 2, fh: h / 2, ww: 0.7, wh: 0.4, spacing: 0.95, seed: 41 });
  M.sphere(P.white, 0.45, w * 0.18, 0.06 + h + 0.05, -0.3, 16, 0.9); M.box(P.dark, 0.25, 0.05, 0.9, w * 0.18, 0.06 + h + 0.4, -0.3);
  for (let i = 0; i < 3; i++) M.cyl(P.metal, 0.06, 0.06, 0.6, -w * 0.3 + i * 0.2, 0.06 + h, -0.4, 8);
  M.box(P.metal, 0.06, 0.8, 0.06, -w * 0.4, 0.06 + h, 0.2); M.add(P.metal, new THREE.CylinderGeometry(0.3, 0.02, 0.2, 12), -w * 0.4, 0.96 + h, 0.2, 0, 0.5);
  door(M, P, 0, -0.15 + d / 2 + 0.03, 0, "#3a4752");
};

G.office = (M, P, W, D, o) => {
  lot(M, P, W, D);
  const glass = M.mat("curtain", o.glass, { roughness: 0.1, metalness: 0.65 }), frame = M.mat("tframe", o.frame, { roughness: 0.5, metalness: 0.3 });
  const w = W * 0.76, d = D * 0.7, fh = 0.75, h = o.floors * fh;
  M.box(frame, w + 0.1, 0.9, d + 0.1, 0, 0.06, 0); M.box(P.glassLit, w * 0.6, 0.65, d + 0.12, 0, 0.1, 0);
  M.box(glass, w, h, d, 0, 0.96, 0);
  for (let f = 0; f <= o.floors; f++) M.box(frame, w + 0.06, 0.07, d + 0.06, 0, 0.96 + f * fh - 0.035, 0);
  const cols = Math.round(w / 0.6);
  for (let i = 0; i <= cols; i++) for (const s of [1, -1]) M.box(frame, 0.05, h, 0.05, -w / 2 + (i * w) / cols, 0.96, (s * d) / 2);
  parapet(M, frame, w, d, 0.96 + h, 0.1, 0.2); rooftopUnits(M, P, w, d, 0.96 + h);
  M.box(frame, 1.0, 0.08, 0.6, 0, 0.9, d / 2 + 0.3);
};

G.institute = (M, P, W, D, o) => {
  lot(M, P, W, D);
  const wall = M.mat("wall", "#e9edf2"), accent = M.mat("accent", o.accent, { roughness: 0.4 });
  M.box(wall, 3.8, 1.6, 2.0, 0, 0.06, -1.3); M.box(wall, 2.0, 2.8, 2.0, -1.5, 0.06, 0.6);
  M.box(P.glass, 1.8, 2.6, 0.06, -1.5, 0.16, 1.62); for (let i = 0; i < 5; i++) M.box(accent, 0.06, 2.6, 0.1, -2.3 + i * 0.4, 0.16, 1.64);
  M.box(accent, 3.82, 0.15, 2.02, 0, 1.5, -1.3); M.box(accent, 2.02, 0.15, 2.02, -1.5, 2.75, 0.6);
  facadeWindows(M, P, { w: 3.8, d: 2.0, z: -1.3, y0: 0.06, floors: 2, fh: 0.75, ww: 0.6, wh: 0.4, spacing: 0.8, seed: 51, sides: [0, 1, 2] });
  M.cyl(accent, 0.5, 0.5, 0.1, 1.2, 0.06, 1.0, 24); M.add(accent, new THREE.TorusKnotGeometry(0.28, 0.07, 48, 8), 1.2, 0.75, 1.0);
  tree(M, P, 2.0, 2.0, 0.6); tree(M, P, 0.2, 2.0, 0.6, 1);
};

G.shop = (M, P, W, D, o) => {
  lot(M, P, W, D);
  const wall = M.mat("wall", o.wall), awning = M.mat("awning", o.awning, { roughness: 0.7 });
  const w = W * (o.wide ? 0.85 : 0.72), d = D * 0.55, z = -D * 0.18;
  M.box(wall, w, 1.3, d, 0, 0.06, z);
  M.box(P.glass, w * 0.8, 0.75, 0.05, 0, 0.2, z + d / 2 + 0.02); for (let i = 0; i <= 4; i++) M.box(P.frame, 0.04, 0.75, 0.07, -w * 0.4 + (i * w * 0.8) / 4, 0.2, z + d / 2 + 0.03);
  for (let i = 0; i < 8; i++) M.add(i % 2 ? awning : P.white, new THREE.BoxGeometry(w / 8, 0.04, 0.6), -w / 2 + w / 16 + (i * w) / 8, 1.08, z + d / 2 + 0.28, 0, 0.3);
  M.box(P.white, w * 0.6, 0.28, 0.06, 0, 1.25, z + d / 2 + 0.03); M.box(awning, w * 0.5, 0.16, 0.07, 0, 1.31, z + d / 2 + 0.05);
  M.box(P.white, w + 0.06, 0.1, d + 0.06, 0, 1.3, z);
  // produce crates & parking
  for (let i = 0; i < 3; i++) { M.box(M.mat("crate", "#b07a45"), 0.3, 0.2, 0.25, -w / 2 + 0.3 + i * 0.35, 0.06, z + d / 2 + 0.35); M.ico(M.mat("fruit" + i, ["#e63946", "#f4a261", "#8ac926"][i], { flat: true }), 0.1, -w / 2 + 0.3 + i * 0.35, 0.3, z + d / 2 + 0.35); }
  M.box(P.asphalt, w, 0.02, D * 0.3, 0, 0.06, D * 0.33); for (let i = -1; i <= 1; i++) M.box(P.white, 0.04, 0.025, D * 0.25, i * 0.7, 0.07, D * 0.33);
};

G.mall = (M, P, W, D) => {
  lot(M, P, W, D);
  const wall = M.mat("wall", "#e8e4dc"), accent = M.mat("accent", "#3a6ea5");
  M.box(wall, 5.0, 1.8, 3.4, 0, 0.06, -0.9); M.box(accent, 5.04, 0.25, 3.44, 0, 1.6, -0.9);
  M.box(P.glass, 2.0, 1.4, 0.06, 0, 0.06, 0.82); M.add(P.glass, new THREE.CylinderGeometry(1.0, 1.0, 2.0, 16, 1, false, 0, Math.PI), 0, 1.86, -0.2, Math.PI / 2, 0, Math.PI / 2, new THREE.Vector3(1, 1, 0.5));
  facadeWindows(M, P, { w: 5.0, d: 3.4, z: -0.9, y0: 0.06, floors: 1, fh: 1.6, ww: 0.8, wh: 0.9, spacing: 1.4, seed: 61, sides: [1, 3] });
  for (let i = 0; i < 4; i++) M.box(M.mat("banner" + i, ["#e76f51", "#2a9d8f", "#e9c46a", "#8338ec"][i]), 0.6, 0.35, 0.05, -1.9 + i * 1.25 + (i > 1 ? 0.6 : -0.6) * 0, 1.0, 0.84);
  M.box(P.asphalt, 5.6, 0.02, 1.4, 0, 0.06, 2.25); for (let i = -3; i <= 3; i++) M.box(P.white, 0.04, 0.025, 1.0, i * 0.75, 0.07, 2.25);
  rooftopUnits(M, P, 5, 3.4, 1.86);
};

G.bank = (M, P, W, D) => {
  lot(M, P, W, D);
  const stone = M.mat("stone", "#ece6da"), roof = M.mat("roof", "#5d6b75");
  M.box(stone, 3.0, 0.3, 2.6, 0, 0.06, -0.3); for (let s = 0; s < 3; s++) M.box(stone, 2.2, 0.1, 0.25, 0, 0.06 + s * 0.1, 1.25 - s * 0.2);
  M.box(stone, 2.6, 1.9, 2.0, 0, 0.36, -0.5);
  for (let i = 0; i < 4; i++) M.cyl(P.white, 0.1, 0.12, 1.7, -0.9 + i * 0.6, 0.36, 0.75, 12);
  M.box(stone, 2.7, 0.2, 0.6, 0, 2.06, 0.6); M.gable(stone, 2.8, 0.7, 0.45, 0, 2.26, 0.6, Math.PI / 2);
  M.box(roof, 2.7, 0.12, 2.1, 0, 2.26, -0.5);
  M.box(M.mat("gold", "#d4af37", { metalness: 0.9, roughness: 0.25 }), 0.9, 0.18, 0.05, 0, 1.85, 0.92);
  door(M, P, 0, 0.5, 0, "#3b2f2f", 0.8, 1.2);
  facadeWindows(M, P, { w: 2.6, d: 2.0, z: -0.5, y0: 0.36, floors: 2, fh: 0.9, ww: 0.35, wh: 0.55, spacing: 0.7, seed: 71, sides: [1, 3] });
};

G.factory = (M, P, W, D, o) => {
  lot(M, P, W, D, P.concrete);
  const wall = M.mat("wall", o.wall), roof = M.mat("roof", o.roof, { roughness: 0.5, metalness: 0.4 }), brick = M.mat("brick", "#8c4a36");
  const w = W * 0.7, d = D * 0.7, h = o.big ? 2.0 : 1.6, n = o.big ? 5 : 3;
  M.box(wall, w, h, d, -W * 0.08, 0.06, -0.1);
  for (let i = 0; i < n; i++) { // saw-tooth roof
    const sx = -W * 0.08 - w / 2 + (w / n) * (i + 0.5);
    M.add(roof, new THREE.BoxGeometry(w / n, 0.06, d * 1.06), sx - 0.05, 0.06 + h + 0.35, -0.1, 0, 0, -0.62);
    M.box(P.glass, 0.05, 0.55, d * 1.02, sx + w / n / 2 - 0.08, 0.06 + h, -0.1);
  }
  facadeWindows(M, P, { w, d, x: -W * 0.08, z: -0.1, y0: 0.06, floors: 1, fh: h, ww: 0.6, wh: 0.5, spacing: 1.1, seed: 81, skipDoor: false });
  M.box(P.metal, 1.0, 1.0, 0.05, -W * 0.08, 0.06, -0.1 + d / 2 + 0.02); for (let i = 0; i < 6; i++) M.box(P.dark, 1.0, 0.02, 0.06, -W * 0.08, 0.16 + i * 0.16, -0.1 + d / 2 + 0.04);
  M.cyl(brick, 0.22, 0.3, h + 2.6, W / 2 - 0.5, 0.06, -D / 2 + 0.5, 14); M.cyl(P.dark, 0.25, 0.25, 0.15, W / 2 - 0.5, h + 2.5, -D / 2 + 0.5, 14);
  for (let i = 0; i < 2; i++) M.box(M.mat("stripe", "#d62828"), 0.47, 0.12, 0.47 * 0, W / 2 - 0.5, h + 1.8 + i * 0.4, -D / 2 + 0.5);
  if (o.silos) for (let i = 0; i < 3; i++) { M.cyl(P.metal, 0.35, 0.35, 2.4, -W / 2 + 0.5 + i * 0.8, 0.06, D / 2 - 0.6, 16); M.sphere(P.metal, 0.35, -W / 2 + 0.5 + i * 0.8, 2.46, D / 2 - 0.6, 16, 0.5); }
  for (let i = 0; i < 3; i++) M.box(M.mat("pallet", "#a0703f"), 0.35, 0.25, 0.35, W / 2 - 0.4, 0.06 + i * 0.25, D / 2 - 0.4 - (i % 2) * 0.05);
};

G.clean_factory = (M, P, W, D, o) => {
  lot(M, P, W, D);
  const wall = M.mat("wall", "#f4f6f8"), accent = M.mat("accent", o.accent, { roughness: 0.35, metalness: 0.2 });
  const w = W * 0.82, d = D * 0.62, h = o.big ? 2.0 : 1.6;
  M.box(wall, w, h, d, 0, 0.06, -0.25);
  M.box(accent, w + 0.04, 0.18, d + 0.04, 0, 0.06 + h - 0.18, -0.25); M.box(accent, 0.12, h, d + 0.04, -w / 2 + 0.06, 0.06, -0.25);
  M.box(P.glass, w * 0.7, h * 0.5, 0.05, w * 0.08, 0.3, -0.25 + d / 2 + 0.02);
  for (let i = 0; i < 6; i++) M.add(M.mat("solar", "#1d3557", { roughness: 0.2, metalness: 0.7 }), new THREE.BoxGeometry(w / 7, 0.03, d * 0.4), -w / 2 + (w / 6) * (i + 0.5), 0.2 + h, -0.4, 0, 0, 0);
  M.cyl(P.metal, 0.25, 0.25, 1.2, w / 2 - 0.4, 0.06 + h, -0.6, 14);
  M.box(P.asphalt, w, 0.02, D * 0.25, 0, 0.06, D * 0.36); M.box(accent, 0.8, 0.5, 0.45, -w / 4, 0.06, D * 0.36); // delivery van
  M.box(P.glass, 0.25, 0.25, 0.46, -w / 4 + 0.3, 0.3, D * 0.36);
};

G.hospital = (M, P, W, D) => {
  lot(M, P, W, D);
  const wall = M.mat("wall", "#f7f9fb"), red = M.mat("red", "#d62828", { roughness: 0.5 }), teal = M.mat("teal", "#4fa3a5");
  M.box(wall, 4.2, 2.6, 2.4, 0, 0.06, -1.3); M.box(wall, 2.0, 1.4, 1.6, -1.1, 0.06, 0.8);
  facadeWindows(M, P, { w: 4.2, d: 2.4, z: -1.3, y0: 0.06, floors: 3, fh: 0.85, ww: 0.55, wh: 0.45, spacing: 0.8, seed: 91, skipDoor: false });
  M.box(teal, 4.24, 0.1, 2.44, 0, 2.56, -1.3); M.box(teal, 2.04, 0.1, 1.64, -1.1, 1.36, 0.8);
  M.box(red, 0.6, 0.18, 0.05, 0, 2.0, -0.07); M.box(red, 0.18, 0.6, 0.05, 0, 1.79, -0.07);
  M.box(P.glass, 1.6, 0.9, 0.05, -1.1, 0.1, 1.62); M.box(wall, 2.2, 0.08, 0.9, -1.1, 1.0, 1.9);
  // helipad
  M.cyl(P.dark, 0.8, 0.8, 0.06, 0.8, 2.66, -1.3, 24); M.box(P.white, 0.08, 0.02, 0.6, 0.6, 2.72, -1.3); M.box(P.white, 0.08, 0.02, 0.6, 1.0, 2.72, -1.3); M.box(P.white, 0.4, 0.02, 0.08, 0.8, 2.72, -1.3);
  // ambulance
  M.box(P.white, 0.9, 0.5, 0.45, 1.3, 0.12, 1.3); M.box(red, 0.92, 0.08, 0.47, 1.3, 0.35, 1.3); M.box(P.glass, 0.05, 0.2, 0.4, 1.76, 0.38, 1.3);
  for (const wx of [1.0, 1.6]) for (const wz of [1.07, 1.53]) M.cyl(P.dark, 0.09, 0.09, 0.06, wx, 0.15, wz, 10, Math.PI / 2);
  tree(M, P, 1.9, 0.1, 0.6);
};

G.civic = (M, P, W, D, o) => {
  lot(M, P, W, D);
  const wall = M.mat("wall", o.wall), accent = M.mat("accent", o.accent, { roughness: 0.5 });
  M.box(wall, 3.0, 1.6, 2.0, 0, 0.06, -0.8); M.box(accent, 3.04, 0.25, 2.04, 0, 1.45, -0.8);
  facadeWindows(M, P, { w: 3.0, d: 2.0, z: -0.8, y0: 0.06, floors: 2, fh: 0.75, ww: 0.5, wh: 0.4, spacing: 0.8, seed: 101, skipDoor: !o.garage });
  if (o.garage) for (let i = 0; i < 2; i++) { M.box(accent, 0.85, 0.95, 0.05, -0.6 + i * 1.2, 0.06, 0.22); for (let k = 0; k < 5; k++) M.box(P.white, 0.85, 0.02, 0.06, -0.6 + i * 1.2, 0.2 + k * 0.17, 0.24); }
  else door(M, P, 0, 0.22, 0, "#1d3557");
  M.box(accent, 0.5, 0.5, 0.5, 1.0, 1.7, -1.2); M.cyl(P.metal, 0.015, 0.015, 0.8, -1.2, 1.7, -1.4, 6);
  M.box(P.asphalt, 3.0, 0.02, 1.4, 0, 0.06, 1.0);
  if (o.garage) { M.box(M.mat("truck", "#c8322b"), 1.2, 0.55, 0.5, 0.6, 0.15, 1.1); M.box(P.metal, 1.0, 0.06, 0.08, 0.5, 0.72, 1.1); }
  else { M.box(P.white, 0.8, 0.35, 0.4, 0.8, 0.15, 1.1); M.box(accent, 0.82, 0.1, 0.42, 0.8, 0.3, 1.1); M.box(M.mat("siren", "#4d7cff", { emissive: "#4d7cff" }), 0.2, 0.06, 0.15, 0.8, 0.5, 1.1); }
};

G.cityhall = (M, P, W, D) => {
  lot(M, P, W, D);
  const stone = M.mat("stone", "#efe8da"), roof = M.mat("roof", "#4b6a88", { metalness: 0.3, roughness: 0.5 });
  M.box(stone, 5.0, 0.3, 3.4, 0, 0.06, -0.6); M.box(stone, 4.6, 2.0, 2.6, 0, 0.36, -0.9);
  facadeWindows(M, P, { w: 4.6, d: 2.6, z: -0.9, y0: 0.36, floors: 2, fh: 1.0, ww: 0.4, wh: 0.6, spacing: 0.75, seed: 111 });
  for (let i = 0; i < 4; i++) M.cyl(P.white, 0.1, 0.12, 1.8, -0.75 + i * 0.5, 0.36, 0.55, 12);
  M.gable(stone, 2.2, 0.6, 0.5, 0, 2.36, 0.5, Math.PI / 2); M.box(roof, 4.7, 0.12, 2.7, 0, 2.36, -0.9);
  M.box(stone, 1.0, 2.2, 1.0, 0, 2.48, -0.9); M.cyl(P.white, 0.3, 0.3, 0.04, 0, 3.6, -0.38, 18, Math.PI / 2); M.hip(roof, 1.2, 1.2, 1.0, 0, 4.68, -0.9);
  M.cyl(P.metal, 0.02, 0.02, 1.4, 2.0, 0.06, 1.3, 6); M.box(M.mat("flag", "#e63946"), 0.6, 0.38, 0.02, 2.3, 1.1, 1.3);
  M.box(P.water, 1.2, 0.08, 0.6, -1.4, 0.07, 1.4); M.box(P.white, 1.3, 0.1, 0.7, -1.4, 0.05, 1.4);
};

G.power_plant = (M, P, W, D) => {
  lot(M, P, W, D, P.concrete);
  const cool = M.mat("cool", "#d8d6d0"), wall = M.mat("wall", "#9aa3ab"), stripe = M.mat("stripe", "#e9c46a");
  const pts = []; for (let i = 0; i <= 12; i++) { const t = i / 12; pts.push(new THREE.Vector2(1.1 - 0.45 * Math.sin(t * Math.PI * 0.85) , t * 3.2)); }
  M.add(cool, new THREE.LatheGeometry(pts, 28), -1.2, 0.06, -1.0); M.add(stripe, new THREE.CylinderGeometry(0.88, 0.9, 0.15, 28, 1, true), -1.2, 2.6, -1.0);
  M.box(wall, 2.0, 1.6, 1.4, 1.4, 0.06, -0.6); M.cyl(wall, 0.15, 0.2, 3.4, 2.1, 0.06, -1.3, 12);
  for (let i = 0; i < 3; i++) { M.box(P.dark, 0.5, 0.8, 0.5, -1.6 + i * 0.7, 0.06, 1.8); M.box(P.metal, 0.06, 0.3, 0.6, -1.6 + i * 0.7, 0.86, 1.8); }
  for (let i = 0; i < 3; i++) M.cyl(P.metal, 0.03, 0.03, 2.0, 0.4 + i * 1.1, 0.06, 0.9, 6);
  M.box(P.metal, 2.4, 0.03, 0.03, 1.5, 1.9, 0.9);
  facadeWindows(M, P, { w: 2.0, d: 1.4, x: 1.4, z: -0.6, y0: 0.06, floors: 2, fh: 0.8, ww: 0.4, wh: 0.35, spacing: 0.6, seed: 121 });
};

G.water_treatment = (M, P, W, D) => {
  lot(M, P, W, D, P.concrete);
  for (const [x, z] of [[-1.3, -1.3], [1.3, -1.3], [-1.3, 1.2]]) { M.cyl(P.concrete, 1.05, 1.05, 0.4, x, 0.06, z, 28); M.cyl(P.water, 0.95, 0.95, 0.42, x, 0.06, z, 28); M.box(P.metal, 1.9, 0.05, 0.08, x, 0.5, z); }
  const wall = M.mat("wall", "#e1e6ea"); M.box(wall, 1.8, 1.2, 1.4, 1.3, 0.06, 1.2); M.box(M.mat("accent", "#3d8fc6"), 1.84, 0.12, 1.44, 1.3, 1.16, 1.2);
  facadeWindows(M, P, { w: 1.8, d: 1.4, x: 1.3, z: 1.2, y0: 0.06, floors: 1, fh: 1.2, seed: 131 });
  for (let i = 0; i < 4; i++) M.cyl(P.metal, 0.06, 0.06, 2.5, -1.3 + i * 0.85, 0.15, 0, 8, 0, Math.PI / 2);
};

G.station = (M, P, W, D) => {
  lot(M, P, W, D);
  const roof = M.mat("roof", "#e2e8ee", { roughness: 0.3, metalness: 0.4 }), wall = M.mat("wall", "#c9d6e0");
  M.box(wall, 2.4, 1.2, 1.2, -2.2, 0.06, -0.8); facadeWindows(M, P, { w: 2.4, d: 1.2, x: -2.2, z: -0.8, y0: 0.06, floors: 1, fh: 1.2, seed: 141 });
  M.box(P.concrete, 7.4, 0.25, 1.0, 0, 0.06, 0.4); // platform
  M.add(roof, new THREE.CylinderGeometry(0.9, 0.9, 7.2, 16, 1, false, 0, Math.PI), 0, 1.5, 0.4, 0, 0, Math.PI / 2, new THREE.Vector3(1, 1, 0.55));
  for (let i = 0; i < 6; i++) M.cyl(P.metal, 0.04, 0.04, 1.3, -3.4 + i * 1.36, 0.3, 0.4, 8);
  M.box(P.dark, 7.8, 0.05, 0.7, 0, 0.06, 1.35); for (let i = 0; i < 12; i++) M.box(M.mat("sleeper", "#6b4a32"), 0.12, 0.06, 0.8, -3.6 + i * 0.65, 0.06, 1.35);
  M.box(P.metal, 7.8, 0.06, 0.04, 0, 0.12, 1.1); M.box(P.metal, 7.8, 0.06, 0.04, 0, 0.12, 1.6);
  const train = M.mat("train", "#2a9d8f", { roughness: 0.4, metalness: 0.3 });
  M.box(train, 3.0, 0.7, 0.55, 1.2, 0.18, 1.35); M.box(P.glass, 2.6, 0.22, 0.57, 1.2, 0.55, 1.35); M.box(P.white, 3.02, 0.06, 0.57, 1.2, 0.4, 1.35);
};

G.park = (M, P, W, D, o) => {
  lot(M, P, W, D, P.grass);
  M.box(P.paving, W * 0.95, 0.02, 0.35, 0, 0.07, 0); M.box(P.paving, 0.35, 0.02, D * 0.95, 0, 0.07, 0);
  M.cyl(P.paving, 0.6, 0.6, 0.025, 0, 0.065, 0, 20);
  const pos = [];
  const n = o.trees; const g = Math.ceil(Math.sqrt(n));
  for (let i = 0; i < g; i++) for (let k = 0; k < g; k++) if (pos.length < n) pos.push([(-W / 2 + (W / g) * (i + 0.5)) * 0.9 + 0.25, (-D / 2 + (D / g) * (k + 0.5)) * 0.9 + 0.25]);
  pos.forEach(([x, z], i) => { if (Math.abs(x) > 0.45 && Math.abs(z) > 0.45) tree(M, P, x, z, 0.7 + (i % 3) * 0.12, i % 4 === 3 ? 1 : 0); });
  if (o.pond) { M.cyl(P.water, 0.9, 0.9, 0.04, W * 0.22, 0.06, -D * 0.22, 24); M.cyl(P.concrete, 0.98, 0.98, 0.03, W * 0.22, 0.055, -D * 0.22, 24); }
  bench(M, P, 0.6, 0.6, 0); bench(M, P, -0.6, -0.6, Math.PI); lamp(M, P, 0.3, -0.75); lamp(M, P, -0.3, 0.75);
  for (let i = 0; i < 6; i++) M.ico(M.mat("flower" + (i % 3), ["#ff6b8b", "#ffd166", "#c77dff"][i % 3], { flat: true }), 0.07, -0.5 + (i % 3) * 0.12, 0.12, 0.35 + Math.floor(i / 3) * 0.12);
};

G.playground = (M, P, W, D) => {
  lot(M, P, W, D, M.mat("rubber", "#5aa469"));
  const red = M.mat("red", "#e63946"), blue = M.mat("blue", "#457b9d"), yellow = M.mat("yellow", "#f4c430");
  M.box(blue, 0.8, 0.06, 0.8, -0.8, 0.8, -0.8); for (const [x, z] of [[-1.15, -1.15], [-0.45, -1.15], [-1.15, -0.45], [-0.45, -0.45]]) M.cyl(P.metal, 0.03, 0.03, 1.4, x, 0.06, z, 6);
  M.hip(red, 0.95, 0.95, 0.5, -0.8, 1.46, -0.8); M.add(yellow, new THREE.BoxGeometry(0.4, 0.04, 1.4), -0.8, 0.45, 0.1, 0, 0.6);
  for (const x of [0.35, 1.15]) M.add(P.metal, new THREE.CylinderGeometry(0.03, 0.03, 1.2, 6), x, 0.6, -0.8, 0, 0, 0.25 * (x > 1 ? -1 : 1));
  M.box(P.metal, 1.0, 0.04, 0.04, 0.75, 1.15, -0.8); for (const x of [0.55, 0.95]) { M.cyl(P.dark, 0.008, 0.008, 0.7, x, 0.45, -0.8, 4); M.box(red, 0.22, 0.03, 0.1, x, 0.42, -0.8); }
  M.add(yellow, new THREE.TorusGeometry(0.35, 0.05, 8, 20), 0.7, 0.4, 0.8, 0, Math.PI / 2);
  M.box(M.mat("sand", "#e9d8a6"), 1.0, 0.08, 1.0, -0.6, 0.06, 0.9); bench(M, P, 1.4, 1.4, -Math.PI / 4);
};

G.fountain = (M, P, W, D) => {
  lot(M, P, W, D);
  M.cyl(P.white, 0.85, 0.9, 0.25, 0, 0.06, 0, 24); M.cyl(P.water, 0.75, 0.75, 0.26, 0, 0.07, 0, 24);
  M.cyl(P.white, 0.12, 0.16, 0.8, 0, 0.06, 0, 12); M.cyl(P.white, 0.4, 0.3, 0.08, 0, 0.8, 0, 16); M.cyl(P.water, 0.35, 0.35, 0.09, 0, 0.81, 0, 16);
  M.add(M.mat("spray", "#cfe9ff", { opacity: 0.6, roughness: 0.1 }), new THREE.ConeGeometry(0.15, 0.6, 10), 0, 1.15, 0);
};

G.stadium = (M, P, W, D) => {
  lot(M, P, W, D, P.concrete);
  const shell = M.mat("shell", "#e9ecef"), seat = M.mat("seat", "#2a6fdb"), pitch = M.mat("pitch", "#3f9b45");
  const pts = []; for (let i = 0; i <= 8; i++) pts.push(new THREE.Vector2(3.1 + i * 0.09, i * 0.18));
  M.add(seat, new THREE.LatheGeometry(pts, 40), 0, 0.06, 0, 0, 0, 0, new THREE.Vector3(1, 1, 0.8));
  M.add(shell, new THREE.CylinderGeometry(3.95, 3.95, 1.7, 40, 1, true), 0, 0.91, 0, 0, 0, 0, new THREE.Vector3(1, 1, 0.8));
  M.add(shell, new THREE.TorusGeometry(3.9, 0.12, 6, 40), 0, 1.76, 0, 0, Math.PI / 2, 0, new THREE.Vector3(1, 0.8, 1));
  M.box(pitch, 3.8, 0.05, 2.4, 0, 0.06, 0);
  M.box(P.white, 0.04, 0.055, 2.4, 0, 0.07, 0); M.add(P.white, new THREE.TorusGeometry(0.35, 0.02, 4, 24), 0, 0.11, 0, 0, Math.PI / 2);
  for (const s of [-1, 1]) { M.box(P.white, 0.04, 0.3, 0.6, s * 1.85, 0.1, 0); M.cyl(P.metal, 0.04, 0.04, 2.6, s * 3.3, 0.06, s * 2.4, 6); M.box(M.mat("flood", "#fff7d6", { emissive: "#ffe9a8", emissiveIntensity: 0.8 }), 0.5, 0.3, 0.1, s * 3.3, 2.6, s * 2.4); }
};

G.greenhouse = (M, P, W, D) => {
  lot(M, P, W, D, P.grass);
  const glass = M.mat("gh_glass", "#bfe3ff", { opacity: 0.45, roughness: 0.05, metalness: 0.1 });
  M.add(glass, new THREE.SphereGeometry(1.8, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), 0, 0.06, -0.3);
  for (let i = 0; i < 6; i++) M.add(P.white, new THREE.TorusGeometry(1.8, 0.025, 4, 24, Math.PI), 0, 0.06, -0.3, (i * Math.PI) / 6, 0);
  for (let i = 0; i < 7; i++) { const a = i * 0.9; tree(M, P, Math.cos(a) * 0.9, -0.3 + Math.sin(a) * 0.9, 0.55, i % 3 === 0 ? 1 : 0); }
  M.ico(M.mat("palm", "#2d6a4f", { flat: true }), 0.5, 0, 1.0, -0.3, 0); M.cyl(P.trunk, 0.05, 0.08, 0.9, 0, 0.06, -0.3, 6);
  M.box(P.paving, 0.5, 0.02, 1.6, 0, 0.07, 1.6);
};

G.rec_center = (M, P, W, D) => {
  lot(M, P, W, D);
  const wall = M.mat("wall", "#f2e9dc"), accent = M.mat("accent", "#e76f51");
  M.box(wall, 3.4, 1.4, 1.6, 0, 0.06, -1.0); M.add(accent, new THREE.BoxGeometry(3.5, 0.08, 1.8), 0, 1.6, -1.0, 0, 0.08);
  facadeWindows(M, P, { w: 3.4, d: 1.6, z: -1.0, y0: 0.06, floors: 1, fh: 1.4, ww: 0.8, wh: 0.7, spacing: 1.1, seed: 151 });
  door(M, P, 0, -0.17, 0, "#e76f51");
  M.box(P.white, 2.6, 0.12, 1.2, 0, 0.06, 0.9); M.box(P.water, 2.4, 0.13, 1.0, 0, 0.07, 0.9);
  for (let i = 0; i < 4; i++) M.box(i % 2 ? P.white : accent, 2.4, 0.01, 0.03, 0, 0.21, 0.5 + i * 0.25);
};

G.tree_deco = (M, P) => { M.cyl(P.grass, 0.45, 0.45, 0.04, 0, 0.02, 0, 12); tree(M, P, 0, 0, 1.0); };
G.streetlight = (M, P) => { M.cyl(P.concrete, 0.12, 0.14, 0.08, 0, 0, 0, 10); lamp(M, P, 0, 0); };
G.road = (M, P) => { M.box(P.asphalt, 2, 0.05, 2); M.box(P.white, 0.12, 0.055, 0.6, 0, 0, 0); };
G.bridge = (M, P) => {
  M.box(P.water, 2, 0.02, 2, 0, -0.1);
  M.box(P.concrete, 2, 0.12, 1.8, 0, 0.1); M.box(P.asphalt, 2, 0.04, 1.6, 0, 0.22);
  for (const s of [-1, 1]) { M.box(P.metal, 2, 0.05, 0.05, 0, 0.6, s * 0.85); for (let i = 0; i < 5; i++) M.box(P.metal, 0.04, 0.4, 0.04, -0.9 + i * 0.45, 0.22, s * 0.85); }
  M.box(P.concrete, 0.3, 0.3, 1.4, 0, -0.2, 0);
};
G.parking = (M, P, W, D) => {
  lot(M, P, W, D, P.asphalt);
  for (let i = 0; i < 5; i++) M.box(P.white, 0.05, 0.02, 1.2, -1.6 + i * 0.8, 0.065, -0.9);
  for (let i = 0; i < 3; i++) { const c = M.mat("car" + i, ["#e63946", "#457b9d", "#f4a261"][i], { roughness: 0.3, metalness: 0.5 }); M.box(c, 0.5, 0.22, 0.9, -1.2 + i * 1.6, 0.1, -0.9); M.box(P.glass, 0.44, 0.16, 0.5, -1.2 + i * 1.6, 0.32, -0.95); }
  M.box(P.leaf, 3.8, 0.25, 0.2, 0, 0.06, 1.7);
};
G.bus_stop = (M, P) => {
  M.box(P.paving, 1.9, 0.08, 1.2, 0, 0, 0);
  const glass = M.mat("shelter", "#bfe3ff", { opacity: 0.5, roughness: 0.05 });
  M.box(glass, 1.4, 1.0, 0.04, 0, 0.1, -0.4); M.box(glass, 0.04, 1.0, 0.5, -0.7, 0.1, -0.15);
  M.box(M.mat("roofb", "#2a9d8f"), 1.6, 0.06, 0.7, 0, 1.12, -0.15); M.box(M.mat("woodb", "#a0703f"), 1.1, 0.05, 0.25, 0, 0.45, -0.28);
  M.cyl(P.metal, 0.025, 0.025, 1.6, 0.85, 0.08, 0.35, 6); M.box(M.mat("sign", "#2a9d8f"), 0.3, 0.3, 0.03, 0.85, 1.55, 0.35);
};

G.dome_lab = (M, P, W, D, o) => {
  lot(M, P, W, D);
  const accent = M.mat("accent", o.accent, { emissive: o.accent, emissiveIntensity: 0.4, roughness: 0.3 }), shell = M.mat("shell", "#eef2f7", { roughness: 0.3, metalness: 0.2 });
  M.cyl(shell, 2.2, 2.3, 0.5, 0, 0.06, 0, 32); M.add(M.mat("domeglass", "#9db7ff", { opacity: 0.55, roughness: 0.05, metalness: 0.3 }), new THREE.SphereGeometry(1.9, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2), 0, 0.56, 0);
  for (let i = 0; i < 8; i++) M.add(shell, new THREE.TorusGeometry(1.9, 0.03, 4, 28, Math.PI), 0, 0.56, 0, (i * Math.PI) / 8);
  M.add(accent, new THREE.TorusGeometry(2.25, 0.05, 6, 40), 0, 0.56, 0, 0, Math.PI / 2);
  M.cyl(accent, 0.25, 0.4, 1.4, 0, 0.56, 0, 12); M.ico(accent, 0.35, 0, 2.2, 0, 1);
  for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2 + 0.4; M.box(shell, 0.6, 0.7, 0.6, Math.cos(a) * 2.6, 0.06, Math.sin(a) * 2.6); }
};

G.space_center = (M, P, W, D) => {
  lot(M, P, W, D, P.concrete);
  const white = M.mat("rocket", "#f8f9fa", { roughness: 0.35 }), red = M.mat("red", "#d62828"), steel = M.mat("steel", "#6c757d", { metalness: 0.8, roughness: 0.3 });
  M.cyl(P.dark, 1.3, 1.4, 0.3, 1.6, 0.06, -1.6, 24);
  M.cyl(white, 0.32, 0.32, 3.6, 1.6, 0.36, -1.6, 20); M.add(red, new THREE.ConeGeometry(0.32, 0.9, 20), 1.6, 4.4, -1.6);
  for (let i = 0; i < 3; i++) { const a = (i * Math.PI * 2) / 3; M.add(red, new THREE.BoxGeometry(0.05, 0.7, 0.45), 1.6 + Math.cos(a) * 0.35, 0.75, -1.6 + Math.sin(a) * 0.35, -a); }
  M.box(steel, 0.35, 4.6, 0.35, 0.8, 0.36, -1.6); for (let i = 0; i < 5; i++) M.box(steel, 0.6, 0.05, 0.1, 1.05, 0.8 + i * 0.8, -1.6);
  M.box(M.mat("wall", "#e9ecef"), 3.4, 1.4, 1.8, -1.6, 0.06, 1.6); facadeWindows(M, P, { w: 3.4, d: 1.8, x: -1.6, z: 1.6, y0: 0.06, floors: 2, fh: 0.7, seed: 161 });
  M.sphere(P.white, 0.8, -1.8, 0.2, -1.6, 20, 1); M.cyl(P.white, 0.82, 0.82, 0.6, -1.8, 0.06, -1.6, 20);
  M.add(P.dark, new THREE.BoxGeometry(0.5, 0.06, 1.3), -1.8, 0.95, -1.6, 0, 0, 0.6);
};

G.renewable = (M, P, W, D) => {
  lot(M, P, W, D, P.grass);
  const solar = M.mat("solar", "#1d3557", { roughness: 0.2, metalness: 0.7 }), white = M.mat("turbine", "#f8f9fa");
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) { M.add(solar, new THREE.BoxGeometry(0.6, 0.03, 0.45), -2.1 + c * 0.7, 0.4, 0.4 + r * 0.7, 0, -0.5); M.cyl(P.metal, 0.02, 0.02, 0.35, -2.1 + c * 0.7, 0.06, 0.4 + r * 0.7, 4); }
  for (const [x, z, h] of [[1.6, -1.6, 3.6], [-1.4, -1.8, 3.2], [2.2, 1.0, 3.0]]) {
    M.cyl(white, 0.05, 0.1, h, x, 0.06, z, 10); M.box(white, 0.15, 0.15, 0.32, x, 0.06 + h - 0.07, z);
    for (let b = 0; b < 3; b++) M.add(white, new THREE.BoxGeometry(0.06, 1.1, 0.02).translate(0, 0.55, 0), x, 0.06 + h, z + 0.18, 0, 0, (b * Math.PI * 2) / 3);
  }
  M.box(M.mat("wall", "#e9f5ee"), 1.2, 0.8, 0.8, 0.9, 0.06, 0.6); M.box(M.mat("accent", "#2bb37a"), 1.24, 0.1, 0.84, 0.9, 0.86, 0.6);
};

G.twist_tower = (M, P, W, D, o) => {
  lot(M, P, W, D);
  const glass = M.mat("curtain", "#3b4f6b", { roughness: 0.08, metalness: 0.8 }), accent = M.mat("accent", o.accent, { emissive: o.accent, emissiveIntensity: 0.7, roughness: 0.3 }), frame = M.mat("tframe", "#dfe7ef", { metalness: 0.5, roughness: 0.3 });
  const floors = o.tall ? 30 : 22, fh = 0.5, w = W * (o.tall ? 0.6 : 0.42), d = D * (o.tall ? 0.6 : 0.42);
  M.box(frame, W * 0.8, 0.8, D * 0.8, 0, 0.06, 0); M.box(P.glassLit, W * 0.6, 0.6, D * 0.82, 0, 0.1, 0);
  for (let f = 0; f < floors; f++) {
    const a = f * 0.045, s = 1 - (f / floors) * 0.25;
    M.add(glass, new THREE.BoxGeometry(w * s, fh * 0.92, d * s), 0, 0.86 + f * fh + fh / 2, 0, a);
    M.add(f % 6 === 5 ? accent : frame, new THREE.BoxGeometry(w * s + 0.05, 0.05, d * s + 0.05), 0, 0.86 + (f + 1) * fh, 0, a);
  }
  M.cyl(accent, 0.02, 0.08, 1.8, 0, 0.86 + floors * fh, 0, 8); M.ico(accent, 0.12, 0, 2.7 + floors * fh, 0, 1);
};

// ───────────────────────── Avatars & vehicles ─────────────────────────
function avatar(id) {
  const M = new Model(); const P = palette(M);
  const skin = M.mat("skin", { explorer: "#e0ac69", scientist: "#f1c27d", engineer: "#c68642", architect: "#ffdbac", programmer: "#8d5524", inventor: "#e0ac69" }[id]);
  const shirt = M.mat("shirt", { explorer: "#8a7a4a", scientist: "#5aa9e6", engineer: "#f08c00", architect: "#3a5a98", programmer: "#2b2d42", inventor: "#7b2cbf" }[id], { roughness: 0.85 });
  const pants = M.mat("pants", { explorer: "#5c4a2e", scientist: "#343a40", engineer: "#1d3557", architect: "#495057", programmer: "#3d405b", inventor: "#212529" }[id]);
  const hair = M.mat("hair", { explorer: "#5a3825", scientist: "#3b2a20", engineer: "#1a1a1a", architect: "#a67c52", programmer: "#111111", inventor: "#e9ecef" }[id]);
  const shoe = M.mat("shoe", "#2b2b2b");
  for (const s of [-1, 1]) {
    M.add(pants, new THREE.CapsuleGeometry(0.09, 0.42, 4, 10), s * 0.11, 0.33, 0);
    M.box(shoe, 0.15, 0.08, 0.24, s * 0.11, 0, 0.03);
    M.add(shirt, new THREE.CapsuleGeometry(0.07, 0.38, 4, 10), s * 0.3, 0.92, 0, 0, 0, s * 0.18);
    M.sphere(skin, 0.075, s * 0.34, 0.66, 0, 10);
  }
  M.add(shirt, new THREE.CapsuleGeometry(0.2, 0.36, 6, 14), 0, 0.92, 0, 0, 0, 0, new THREE.Vector3(1, 1, 0.72));
  M.cyl(skin, 0.06, 0.07, 0.1, 0, 1.18, 0, 10);
  M.sphere(skin, 0.19, 0, 1.42, 0, 20);
  for (const s of [-1, 1]) { M.sphere(M.mat("eye", "#1b1b1b"), 0.025, s * 0.07, 1.45, 0.17, 8); M.sphere(skin, 0.04, s * 0.19, 1.42, 0, 8); }
  M.add(M.mat("mouth", "#a0444a"), new THREE.TorusGeometry(0.045, 0.01, 4, 10, Math.PI), 0, 1.37, 0.175, 0, 0, Math.PI);
  M.add(hair, new THREE.SphereGeometry(0.2, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2.1), 0, 1.45, -0.01);
  switch (id) {
    case "explorer": M.cyl(M.mat("hat", "#a3824a"), 0.34, 0.34, 0.02, 0, 1.56, 0, 20); M.cyl(M.mat("hat", "#a3824a"), 0.15, 0.19, 0.16, 0, 1.57, 0, 16); M.box(M.mat("pack", "#6b4a32"), 0.3, 0.36, 0.14, 0, 0.78, -0.2); break;
    case "scientist": M.add(P.white, new THREE.CylinderGeometry(0.23, 0.3, 0.75, 16, 1, true), 0, 0.82, 0, 0, 0, 0, new THREE.Vector3(1, 1, 0.78)); M.add(M.mat("goggles", "#89c2d9", { roughness: 0.1, metalness: 0.3 }), new THREE.TorusGeometry(0.05, 0.015, 6, 12), -0.07, 1.46, 0.18); M.add(M.mat("goggles", "#89c2d9"), new THREE.TorusGeometry(0.05, 0.015, 6, 12), 0.07, 1.46, 0.18); break;
    case "engineer": M.add(M.mat("helmet", "#ffd60a", { roughness: 0.4 }), new THREE.SphereGeometry(0.22, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), 0, 1.5, 0); M.cyl(M.mat("helmet", "#ffd60a"), 0.27, 0.27, 0.02, 0, 1.5, 0.03, 20); M.box(M.mat("vest", "#d8f3dc"), 0.06, 0.4, 0.02, -0.1, 0.75, 0.15); M.box(M.mat("vest", "#d8f3dc"), 0.06, 0.4, 0.02, 0.1, 0.75, 0.15); break;
    case "architect": M.add(M.mat("tube", "#a8dadc"), new THREE.CylinderGeometry(0.04, 0.04, 0.6, 10), 0.32, 0.8, 0.12, 0, 0.6, 0.2); M.add(M.mat("glasses", "#222"), new THREE.TorusGeometry(0.04, 0.008, 4, 12), -0.07, 1.45, 0.18); M.add(M.mat("glasses", "#222"), new THREE.TorusGeometry(0.04, 0.008, 4, 12), 0.07, 1.45, 0.18); break;
    case "programmer": M.add(M.mat("phones", "#ef476f", { roughness: 0.4 }), new THREE.TorusGeometry(0.21, 0.025, 6, 20, Math.PI), 0, 1.45, 0); for (const s of [-1, 1]) M.cyl(M.mat("phones", "#ef476f"), 0.06, 0.06, 0.05, s * 0.21, 1.42, 0, 12, 0, Math.PI / 2); M.box(M.mat("laptop", "#adb5bd", { metalness: 0.7, roughness: 0.3 }), 0.3, 0.02, 0.2, 0.3, 0.6, 0.12); break;
    case "inventor": M.add(M.mat("visor", "#36d1ff", { emissive: "#36d1ff", emissiveIntensity: 0.9, roughness: 0.1 }), new THREE.BoxGeometry(0.3, 0.06, 0.05), 0, 1.46, 0.17); for (const s of [-1, 1]) { M.cyl(P.metal, 0.07, 0.07, 0.42, s * 0.1, 0.72, -0.21, 12); M.add(M.mat("flame", "#ff9f1c", { emissive: "#ff6b00" }), new THREE.ConeGeometry(0.05, 0.15, 8), s * 0.1, 0.45, -0.21, 0, Math.PI); } break;
  }
  return M;
}

function car(color) {
  const M = new Model(); const P = palette(M);
  const body = M.mat("body", color, { roughness: 0.3, metalness: 0.5 });
  M.box(body, 0.6, 0.22, 1.1, 0, 0.1, 0); M.box(body, 0.54, 0.2, 0.6, 0, 0.32, -0.05); M.box(P.glass, 0.55, 0.16, 0.61, 0, 0.34, -0.05);
  for (const x of [-0.29, 0.29]) for (const z of [-0.33, 0.35]) M.cyl(P.dark, 0.1, 0.1, 0.08, x, 0.1, z, 12, 0, Math.PI / 2);
  M.box(M.mat("lights", "#fff3c4", { emissive: "#ffe8a3", emissiveIntensity: 1 }), 0.5, 0.05, 0.02, 0, 0.2, 0.56);
  return M;
}
function bus() {
  const M = new Model(); const P = palette(M);
  const body = M.mat("body", "#f4c430", { roughness: 0.4 });
  M.box(body, 0.7, 0.7, 2.0, 0, 0.12, 0); M.box(P.glass, 0.71, 0.28, 1.8, 0, 0.45, 0); M.box(P.white, 0.72, 0.05, 2.02, 0, 0.36, 0);
  for (const x of [-0.35, 0.35]) for (const z of [-0.65, 0.65]) M.cyl(P.dark, 0.13, 0.13, 0.08, x, 0.13, z, 12, 0, Math.PI / 2);
  return M;
}

// ───────────────────────── Export ─────────────────────────
async function exportGLB(model, name, file) {
  const scene = model.toScene(name);
  const exporter = new GLTFExporter();
  const glb = await exporter.parseAsync(scene, { binary: true });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(glb));
  return fs.statSync(file).size;
}

const buildings = BUILDINGS;
let total = 0;
for (const b of buildings) {
  const M = new Model(); const P = palette(M);
  const gen = G[b.model.kind];
  if (!gen) throw new Error(`No generator for ${b.model.kind}`);
  gen(M, P, b.footprint[0] * TILE - 0.2, b.footprint[1] * TILE - 0.2, b.model);
  total += await exportGLB(M, b.id, path.join(OUT, "buildings", `${b.id}.glb`));
}
for (const id of ["explorer", "scientist", "engineer", "architect", "programmer", "inventor"]) total += await exportGLB(avatar(id), id, path.join(OUT, "avatars", `${id}.glb`));
for (const [n, c] of [["car_red", "#e63946"], ["car_blue", "#457b9d"], ["car_white", "#f1f3f5"], ["car_green", "#2a9d8f"]]) total += await exportGLB(car(c), n, path.join(OUT, "vehicles", `${n}.glb`));
total += await exportGLB(bus(), "bus", path.join(OUT, "vehicles", "bus.glb"));
console.log(`Generated ${buildings.length} buildings, 6 avatars, 5 vehicles — ${(total / 1024).toFixed(0)} KB total → ${path.relative(ROOT, OUT)}`);
