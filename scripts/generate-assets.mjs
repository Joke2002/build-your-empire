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
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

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
  constructor() { this.parts = new Map(); this.mats = new Map(); this.markers = []; this.wheelSpecs = []; }
  /** A wheel kept as its own node ("wheel_i") so the game can spin it. */
  wheel(x, y, z, r, w) { this.wheelSpecs.push({ x, y, z, r, w }); }
  /** Rounded box resting on y. */
  rbox(m, w, h, d, x = 0, y = 0, z = 0, r = 0.02, ry = 0) { this.add(m, new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2, h / 2, d / 2)), x, y + h / 2, z, ry); }
  /** Invisible point the game animates: "smoke" (chimney top) or "jet" (fountain nozzle). */
  marker(kind, x, y, z) { this.markers.push([kind, x, y, z]); }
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
    this.markers.forEach(([kind, x, y, z], i) => { const o = new THREE.Object3D(); o.name = `${kind}_${i}`; o.position.set(x, y, z); root.add(o); });
    if (this.wheelSpecs.length) {
      const tireM = this.mats.get(this.mat("tire", "#18181a", { roughness: 0.92 }));
      const rimM = this.mats.get(this.mat("rim", "#c9ced4", { roughness: 0.22, metalness: 0.95 }));
      const hubM = this.mats.get(this.mat("hub", "#2b2d31", { roughness: 0.5, metalness: 0.6 }));
      const cache = new Map();
      this.wheelSpecs.forEach(({ x, y, z, r, w }, i) => {
        const g = new THREE.Group(); g.name = `wheel_${i}`; g.position.set(x, y, z);
        const key = `${r}|${w}`;
        if (cache.has(key)) { for (const src of cache.get(key)) { const m = new THREE.Mesh(src.geometry, src.material); m.castShadow = src.castShadow; g.add(m); } root.add(g); return; }
        // tyre: a lathe with rounded shoulders, axis along x
        const pts = []; const hw = w / 2;
        for (let k = 0; k <= 4; k++) { const a = -Math.PI / 2 + (k / 4) * Math.PI; pts.push(new THREE.Vector2(r - 0.025 + Math.cos(a) * 0.025, Math.sin(a) * hw)); }
        pts.unshift(new THREE.Vector2(r * 0.62, -hw)); pts.push(new THREE.Vector2(r * 0.62, hw));
        const tyre = new THREE.LatheGeometry(pts, 16); tyre.rotateZ(Math.PI / 2);
        const tm = new THREE.Mesh(tyre, tireM); tm.castShadow = true; g.add(tm);
        // rim: dish + five spokes + hub, on both faces
        const rimParts = [];
        for (const side of [-1, 1]) {
          const dish = new THREE.CylinderGeometry(r * 0.64, r * 0.64, 0.012, 18); dish.rotateZ(Math.PI / 2); dish.translate(side * (hw - 0.004), 0, 0); rimParts.push(dish);
          for (let k = 0; k < 5; k++) { const sp = new THREE.BoxGeometry(0.012, r * 1.05, 0.03); sp.rotateX((k / 5) * Math.PI * 2); sp.translate(side * (hw + 0.004), 0, 0); rimParts.push(sp); }
        }
        const rimG = mergeGeometries(rimParts.map((q) => { const n = q.index ? q.toNonIndexed() : q; for (const a of Object.keys(n.attributes)) if (a !== "position" && a !== "normal") n.deleteAttribute(a); return n; }));
        g.add(new THREE.Mesh(rimG, rimM));
        const hub = new THREE.CylinderGeometry(r * 0.2, r * 0.2, w + 0.02, 10); hub.rotateZ(Math.PI / 2); g.add(new THREE.Mesh(hub, hubM));
        cache.set(key, [...g.children]);
        root.add(g);
      });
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
/** Thin glowing strip around a roof edge (shines at night: emissive materials are boosted after dusk). */
function neon(M, color, w, d, y, t = 0.06, cx = 0, cz = 0) {
  const n = M.mat("neon_" + color, color, { emissive: color, emissiveIntensity: 0.55, roughness: 0.4 });
  M.box(n, w + 0.02, t, t, cx, y, cz + d / 2 + 0.01); M.box(n, w + 0.02, t, t, cx, y, cz - d / 2 - 0.01);
  M.box(n, t, t, d + 0.02, cx + w / 2 + 0.01, y, cz); M.box(n, t, t, d + 0.02, cx - w / 2 - 0.01, y, cz);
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
  if (o.chimney) { M.box(M.mat("brick", "#8c4a36"), 0.3, 0.9, 0.3, w * 0.3, 0.2 + h + 0.3, -0.35); M.marker("chimney", w * 0.3, 0.2 + h + 1.25, -0.35); }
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
  neon(M, o.spire ? "#f72585" : "#4cc9f0", w + 0.05, d + 0.05, 0.96 + h - 0.05);
  neon(M, "#4cc9f0", w * 0.7, d * 0.7, 0.96 + h + 0.6);
  if (o.spire) M.marker("flag", -w * 0.28, 0.96 + h + 0.6, d * 0.28);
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
  neon(M, o.floors >= 7 ? "#4cc9f0" : "#90e0ef", w + 0.1, d + 0.1, 0.96 + h + 0.2);
  neon(M, "#ffd166", w + 0.12, d + 0.12, 0.92, 0.05);
  if (o.floors >= 7) M.marker("flag", w * 0.3, 0.96 + h + 0.2, -d * 0.3);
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
  neon(M, "#ff4d6d", 5.04, 3.44, 1.86, 0.06, 0, -0.9);
  neon(M, "#ffd166", 5.04, 3.44, 1.58, 0.05, 0, -0.9);
  const sign = M.mat("mallSign", "#ffffff", { emissive: "#ffe8a3", emissiveIntensity: 0.6 });
  M.box(sign, 2.2, 0.35, 0.05, 0, 1.25, 0.86);
  M.marker("flag", -2.0, 1.86, -2.2);
};

/** Bronze monument to a hero on a granite pedestal in a small square. */
G.monument = (M, P, W, D, o) => {
  lot(M, P, W, D);
  const granite = M.mat("granite", "#6b6f76", { roughness: 0.5 }), stone = M.mat("stone", "#d9d3c7"), bronze = M.mat("bronze", "#8c6239", { roughness: 0.35, metalness: 0.8 });
  const plaque = M.mat("plaque", "#c9a227", { metalness: 0.7, roughness: 0.3 });
  M.cyl(stone, W * 0.42, W * 0.44, 0.1, 0, 0.06, 0, 32);
  flowers(M, -W * 0.3, D * 0.3, 8, 0.25); flowers(M, W * 0.3, D * 0.3, 8, 0.25); flowers(M, -W * 0.3, -D * 0.3, 6, 0.2); flowers(M, W * 0.3, -D * 0.3, 6, 0.2);
  const spot = M.mat("spotlight", "#fff3c4", { emissive: "#ffe8a3", emissiveIntensity: 0.4 });
  for (const [x, z] of [[-0.75, 0.75], [0.75, 0.75]]) M.box(spot, 0.12, 0.08, 0.12, x, 0.16, z);
  const ped = o.hero === "manas" ? 1.5 : 1.2;
  M.box(granite, 1.0, ped, 1.0, 0, 0.16, 0); M.box(stone, 1.2, 0.12, 1.2, 0, 0.16 + ped, 0); M.box(stone, 1.25, 0.14, 1.25, 0, 0.12, 0);
  M.box(plaque, 0.55, 0.22, 0.03, 0, 0.16 + ped * 0.55, 0.51);
  const y = 0.28 + ped;
  if (o.hero === "manas") {
    // hero on a rearing horse, spear raised
    M.add(bronze, new THREE.BoxGeometry(0.34, 0.34, 0.85), 0, y + 0.55, 0, 0, -0.35);
    for (const [a, b, rx] of [[-0.11, 0.3, -0.9], [0.11, 0.3, -0.5]]) M.add(bronze, new THREE.BoxGeometry(0.08, 0.42, 0.08), a, y + 0.62, b + 0.1, 0, rx);
    for (const [a, b] of [[-0.11, -0.3], [0.11, -0.3]]) M.box(bronze, 0.08, 0.45, 0.08, a, y, b);
    M.add(bronze, new THREE.BoxGeometry(0.16, 0.42, 0.18), 0, y + 0.95, 0.42, 0, -0.9); M.add(bronze, new THREE.BoxGeometry(0.15, 0.15, 0.32), 0, y + 1.15, 0.58, 0, -0.5);
    M.add(bronze, new THREE.BoxGeometry(0.05, 0.4, 0.05), 0, y + 0.55, -0.48, 0, 0.6); // tail
    M.box(bronze, 0.3, 0.48, 0.22, 0, y + 0.82, -0.05); M.sphere(bronze, 0.11, 0, y + 1.42, -0.05, 12);
    M.add(bronze, new THREE.ConeGeometry(0.12, 0.2, 10), 0, y + 1.58, -0.05); // helmet
    M.add(bronze, new THREE.BoxGeometry(0.42, 0.04, 0.3), 0, y + 1.15, -0.2, 0, 0.3); // cloak
    M.add(bronze, new THREE.CylinderGeometry(0.018, 0.018, 1.5, 6), 0.22, y + 1.55, 0.15, 0, -0.35); // spear
    M.add(bronze, new THREE.ConeGeometry(0.04, 0.16, 6), 0.22, y + 2.27, 0.42, 0, -0.35);
  } else if (o.hero === "barsbek") {
    // standing warrior with a sword and a round shield
    for (const k of [-1, 1]) M.box(bronze, 0.12, 0.55, 0.14, k * 0.09, y, 0);
    M.add(bronze, new THREE.CylinderGeometry(0.2, 0.26, 0.6, 10), 0, y + 0.85, 0);
    M.box(bronze, 0.42, 0.14, 0.24, 0, y + 1.1, 0); M.sphere(bronze, 0.12, 0, y + 1.38, 0, 12);
    M.add(bronze, new THREE.ConeGeometry(0.13, 0.24, 10), 0, y + 1.56, 0);
    M.add(bronze, new THREE.BoxGeometry(0.08, 0.5, 0.08), 0.26, y + 1.15, 0.12, 0, -1.1); // raised arm
    M.add(bronze, new THREE.BoxGeometry(0.04, 0.85, 0.07), 0.28, y + 1.5, 0.55, 0, -1.1); // sword
    M.add(bronze, new THREE.CylinderGeometry(0.24, 0.24, 0.05, 16), -0.3, y + 0.9, 0.08, 0, 0, Math.PI / 2); // shield
    M.add(bronze, new THREE.BoxGeometry(0.5, 0.05, 0.3), 0, y + 1.05, -0.18, 0, 0.5); // cape
  } else {
    // Kurmanjan Datka: long dress and the tall elechek headdress
    M.add(bronze, new THREE.CylinderGeometry(0.16, 0.34, 0.95, 14), 0, y + 0.48, 0);
    M.add(bronze, new THREE.CylinderGeometry(0.15, 0.17, 0.35, 12), 0, y + 1.12, 0);
    M.sphere(bronze, 0.11, 0, y + 1.4, 0, 12);
    M.add(bronze, new THREE.CylinderGeometry(0.14, 0.12, 0.3, 14), 0, y + 1.6, 0); // elechek
    M.add(bronze, new THREE.BoxGeometry(0.06, 0.4, 0.06), 0.2, y + 1.15, 0.12, 0, -0.6, -0.3); // hand forward
    M.add(bronze, new THREE.BoxGeometry(0.06, 0.42, 0.06), -0.2, y + 1.0, 0, 0, 0, 0.2);
    M.add(bronze, new THREE.BoxGeometry(0.46, 0.7, 0.04), 0, y + 1.0, -0.17, 0, 0.15); // shawl
  }
  for (const [x, z] of [[-W * 0.42, -D * 0.1], [W * 0.42, -D * 0.1]]) lamp(M, P, x, z);
  bench(M, P, 0, -D * 0.38, 0);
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
  M.marker("smoke", W / 2 - 0.5, h + 2.7, -D / 2 + 0.5);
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
  M.marker("steam", w / 2 - 0.4, 0.06 + h + 1.25, -0.6);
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
  // ambulance bay: the real ambulance is animated by the game (marker)
  M.box(P.asphalt, 0.9, 0.02, 1.8, 1.3, 0.06, 1.9); M.marker("depot_ambulance", 1.3, 0.06, 1.7);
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
  // the real fire truck / police car is animated by the game (marker)
  if (o.garage) M.marker("depot_fire", 0.6, 0.06, 0.95);
  else M.marker("depot_police", 0.8, 0.06, 1.0);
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
  M.marker("steam", -1.2, 3.3, -1.0); M.marker("smoke", 2.1, 3.5, -1.3);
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
  M.marker("jet", 0, 0.9, 0);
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

// ───────────────────────── New buildings (yurt, townhouses, café, bazaar …) ─────────────────────────
function person(M, x, z, ry = 0, shirt = "#3a86ff", s = 1) {
  const skin = M.mat("skin", "#d9a57b"), pants = M.mat("pants", "#2b2d42"), top = M.mat("shirt_" + shirt, shirt, { roughness: 0.8 });
  const c = Math.cos(ry), sn = Math.sin(ry);
  for (const k of [-1, 1]) M.add(pants, new THREE.BoxGeometry(0.06 * s, 0.3 * s, 0.07 * s), x + k * 0.045 * s * c, 0.15 * s, z - k * 0.045 * s * sn, ry);
  M.add(top, new THREE.BoxGeometry(0.2 * s, 0.26 * s, 0.11 * s), x, 0.43 * s, z, ry);
  M.sphere(skin, 0.075 * s, x, 0.65 * s, z, 10);
}
function horse(M, x, z, ry = 0) {
  const coat = M.mat("horse", "#7b4a2a"), mane = M.mat("mane", "#2b1a10");
  const c = Math.cos(ry), sn = Math.sin(ry), at = (a, b) => [x + a * c + b * sn, z - a * sn + b * c];
  let [px, pz] = at(0, 0); M.add(coat, new THREE.BoxGeometry(0.26, 0.24, 0.62), px, 0.52, pz, ry);
  for (const [a, b] of [[-0.09, 0.24], [0.09, 0.24], [-0.09, -0.24], [0.09, -0.24]]) { [px, pz] = at(a, b); M.add(coat, new THREE.BoxGeometry(0.06, 0.42, 0.06), px, 0.21, pz, ry); }
  [px, pz] = at(0, 0.36); M.add(coat, new THREE.BoxGeometry(0.12, 0.3, 0.12), px, 0.72, pz, ry, -0.5);
  [px, pz] = at(0, 0.46); M.add(coat, new THREE.BoxGeometry(0.11, 0.11, 0.24), px, 0.86, pz, ry);
  [px, pz] = at(0, 0.32); M.add(mane, new THREE.BoxGeometry(0.04, 0.22, 0.1), px, 0.8, pz, ry, -0.5);
  [px, pz] = at(0, -0.33); M.add(mane, new THREE.BoxGeometry(0.05, 0.3, 0.05), px, 0.45, pz, ry, 0.3);
}
function parkedCar(M, P, x, z, ry, color) {
  const body = M.mat("pcar_" + color, color, { roughness: 0.3, metalness: 0.5 });
  M.add(body, new THREE.BoxGeometry(0.6, 0.22, 1.35), x, 0.22, z, ry);
  M.add(P.glass, new THREE.BoxGeometry(0.54, 0.18, 0.7), x - 0.05 * Math.sin(ry), 0.42, z - 0.05 * Math.cos(ry), ry);
  for (const a of [-1, 1]) for (const b of [-1, 1]) M.add(P.dark, new THREE.CylinderGeometry(0.12, 0.12, 0.08, 12), x + a * 0.29 * Math.cos(ry) + b * 0.42 * Math.sin(ry), 0.12, z - a * 0.29 * Math.sin(ry) + b * 0.42 * Math.cos(ry), ry, 0, Math.PI / 2);
}
function flowers(M, x, z, n = 8, r = 0.3) {
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; M.ico(M.mat("flower" + (i % 4), ["#ff6b8b", "#ffd166", "#c77dff", "#ff9f1c"][i % 4], { flat: true }), 0.06, x + Math.cos(a) * r * (0.5 + (i % 3) * 0.25), 0.16, z + Math.sin(a) * r * (0.5 + (i % 3) * 0.25)); }
}
function umbrellaTable(M, P, x, z, color) {
  const wood = M.mat("wood", "#a0703f", { roughness: 0.8 });
  M.cyl(wood, 0.22, 0.22, 0.04, x, 0.36, z, 14); M.cyl(P.dark, 0.02, 0.02, 0.36, x, 0, z, 6);
  M.cyl(P.dark, 0.015, 0.015, 0.9, x, 0.38, z, 6); M.add(M.mat("umb_" + color, color, { roughness: 0.7 }), new THREE.ConeGeometry(0.45, 0.18, 10), x, 1.28, z);
  for (const a of [0, Math.PI]) M.box(wood, 0.14, 0.2, 0.14, x + Math.cos(a) * 0.32, 0.06, z + Math.sin(a) * 0.32);
}

G.yurt = (M, P, W, D) => {
  lot(M, P, W, D, P.grass);
  const felt = M.mat("felt", "#f2ece0", { roughness: 1 }), band = M.mat("band", "#a8322d", { roughness: 0.8 }), wood = M.mat("woodY", "#9c5b2c", { roughness: 0.7 });
  const pattern = M.mat("pattern", "#f2c14e", { roughness: 0.8 });
  M.cyl(P.paving, 1.45, 1.5, 0.08, -0.2, 0.06, -0.2, 32);
  M.cyl(felt, 1.25, 1.25, 0.85, -0.2, 0.14, -0.2, 32);
  M.cyl(band, 1.265, 1.265, 0.14, -0.2, 0.62, -0.2, 32);
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; M.add(pattern, new THREE.OctahedronGeometry(0.05), -0.2 + Math.cos(a) * 1.28, 0.69, -0.2 + Math.sin(a) * 1.28); }
  // dome roof (lathe) with uuk poles and the tunduk crown
  const pts = []; for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push(new THREE.Vector2(1.32 - t * 1.07, 0.99 + Math.sin(t * Math.PI * 0.5) * 0.62 - t * t * 0.05)); }
  M.add(felt, new THREE.LatheGeometry(pts, 32), -0.2, 0, -0.2);
  // decorative felt bands around the dome (roof ropes)
  M.add(band, new THREE.TorusGeometry(1.08, 0.03, 6, 40), -0.2, 1.23, -0.2, 0, Math.PI / 2);
  M.add(band, new THREE.TorusGeometry(0.72, 0.025, 6, 36), -0.2, 1.46, -0.2, 0, Math.PI / 2);
  M.add(wood, new THREE.TorusGeometry(0.25, 0.04, 6, 20), -0.2, 1.58, -0.2, 0, Math.PI / 2);
  M.box(wood, 0.5, 0.03, 0.05, -0.2, 1.6, -0.2); M.box(wood, 0.05, 0.03, 0.5, -0.2, 1.6, -0.2);
  // carved wooden door
  M.add(wood, new THREE.BoxGeometry(0.5, 0.68, 0.06), -0.2, 0.48, -0.2 + 1.25, 0); M.add(pattern, new THREE.BoxGeometry(0.36, 0.06, 0.07), -0.2, 0.7, -0.2 + 1.26, 0);
  M.add(band, new THREE.BoxGeometry(0.58, 0.06, 0.07), -0.2, 0.84, -0.2 + 1.26, 0);
  M.marker("horse", 1.35, 0, 0.9); M.cyl(wood, 0.03, 0.03, 0.8, 1.15, 0.06, 1.45, 6);
  tree(M, P, -1.5, 1.4, 0.7, 1); person(M, 0.6, 1.5, 0.3, "#c1121f");
  M.cyl(P.dark, 0.12, 0.1, 0.18, 1.2, 0.06, -1.3, 10); // kazan
  M.marker("chimney", 1.2, 0.3, -1.3); M.marker("chimney", -0.2, 1.62, -0.2);
};

G.garage_house = (M, P, W, D) => {
  lot(M, P, W, D, P.grass);
  const wall = M.mat("wall", "#e9e1d3"), roof = M.mat("roof", "#56463a", { roughness: 0.7 }), garage = M.mat("garageDoor", "#cfd4da", { roughness: 0.5, metalness: 0.3 });
  M.box(P.concrete, 2.5, 0.16, 2.1, -0.45, 0.06, -1.3); M.box(wall, 2.4, 2.2, 2.0, -0.45, 0.2, -1.3);
  facadeWindows(M, P, { w: 2.4, d: 2.0, x: -0.45, z: -1.3, y0: 0.2, floors: 2, fh: 1.1, spacing: 0.95, seed: 21 });
  door(M, P, -0.9, -1.3 + 1.03);
  M.gable(roof, 2.8, 2.4, 0.8, -0.45, 2.4, -1.3); M.gable(wall, 2.36, 1.96, 0.7, -0.45, 2.4, -1.3);
  // garage
  M.box(wall, 1.3, 1.15, 1.9, 1.15, 0.06, -1.35); M.box(roof, 1.4, 0.1, 2.0, 1.15, 1.21, -1.35); M.box(garage, 1.0, 0.85, 0.05, 1.15, 0.06, -0.39);
  for (let i = 0; i < 4; i++) M.box(P.metal, 1.0, 0.02, 0.06, 1.15, 0.2 + i * 0.2, -0.36);
  M.box(P.asphalt, 1.1, 0.03, 2.1, 1.15, 0.06, 1.25); parkedCar(M, P, 1.15, 1.25, 0, "#264653");
  M.box(P.paving, 0.5, 0.03, 2.4, -0.9, 0.06, 1.05); for (let i = -1; i <= 1; i += 2) M.box(P.leaf, 0.12, 0.3, 2.6, i * 1.75, 0.06, 1.3);
  tree(M, P, -1.4, 1.7, 0.8); flowers(M, -0.2, 1.6, 8, 0.35);
};

G.townhouses = (M, P, W, D) => {
  lot(M, P, W, D, P.grass);
  const colors = [["#e9c46a", "#7a3e2b"], ["#a8dadc", "#2f4858"], ["#f4a6a6", "#5b3a3a"]];
  const uw = (W - 0.4) / 3, d = D * 0.58, z = -D * 0.15;
  colors.forEach(([wc, rc], i) => {
    const x = -W / 2 + 0.2 + uw * (i + 0.5);
    const wall = M.mat("wall" + i, wc), roof = M.mat("roof" + i, rc, { roughness: 0.7 });
    M.box(wall, uw - 0.04, 2.2, d, x, 0.12, z);
    M.gable(roof, uw + 0.06, d + 0.3, 0.8, x, 2.32, z, Math.PI / 2 * 0); M.gable(wall, uw - 0.08, d - 0.04, 0.7, x, 2.32, z);
    facadeWindows(M, P, { w: uw - 0.04, d, x, z, y0: 0.12, floors: 2, fh: 1.1, spacing: 0.9, seed: 30 + i, sides: [0, 2] });
    door(M, P, x - uw * 0.22, z + d / 2 + 0.03, 0, ["#2a9d8f", "#e76f51", "#264653"][i]);
    M.box(P.concrete, 0.5, 0.12, 0.35, x - uw * 0.22, 0.06, z + d / 2 + 0.2);
    M.box(P.leaf, uw * 0.4, 0.25, 0.25, x + uw * 0.2, 0.06, z + d / 2 + 0.35);
    M.box(P.dark, 0.25, 0.5, 0.25, x + uw * 0.25, 2.5, z - 0.2);
  });
  M.box(P.paving, W, 0.03, 0.5, 0, 0.06, D / 2 - 0.35);
  tree(M, P, -W / 2 + 0.4, D / 2 - 0.5, 0.6); tree(M, P, W / 2 - 0.4, D / 2 - 0.5, 0.6);
};

G.dormitory = (M, P, W, D) => {
  lot(M, P, W, D);
  const brick = M.mat("brick", "#b5654a"), trim = M.mat("trim", "#efe6d8"), fh = 0.95, floors = 4;
  const w = W * 0.85, d = D * 0.56, z = -D * 0.12;
  M.box(trim, w + 0.1, 0.3, d + 0.1, 0, 0.06, z); M.box(brick, w, floors * fh, d, 0, 0.36, z);
  for (let f = 1; f < floors; f++) M.box(trim, w + 0.04, 0.05, d + 0.04, 0, 0.36 + f * fh, z);
  facadeWindows(M, P, { w, d, z, y0: 0.36, floors, fh, spacing: 0.75, ww: 0.42, wh: 0.5, lit: 0.45, seed: 41 });
  M.box(trim, w + 0.14, 0.12, d + 0.14, 0, 0.36 + floors * fh, z); rooftopUnits(M, P, w, d, 0.48 + floors * fh);
  door(M, P, 0, z + d / 2 + 0.03, 0, "#3d5a80", 0.9, 1.0);
  M.box(M.mat("signD", "#3d5a80"), 1.6, 0.3, 0.05, 0, 1.45, z + d / 2 + 0.04);
  M.box(P.white, 1.3, 0.08, 0.06, 0, 1.56, z + d / 2 + 0.07);
  for (let i = 0; i < 4; i++) { const bx = 1.3 + i * 0.3; M.add(P.metal, new THREE.TorusGeometry(0.11, 0.015, 4, 12), bx, 0.17, D / 2 - 0.5, Math.PI / 2); M.add(P.metal, new THREE.TorusGeometry(0.11, 0.015, 4, 12), bx, 0.17, D / 2 - 0.78, Math.PI / 2); }
  person(M, -1.0, D / 2 - 0.55, 0.2, "#ffbe0b"); person(M, -0.7, D / 2 - 0.45, -2.6, "#3a86ff");
  tree(M, P, -W / 2 + 0.4, D / 2 - 0.4, 0.7); tree(M, P, W / 2 - 0.3, D / 2 - 0.35, 0.6);
};

G.res_tower = (M, P, W, D) => {
  lot(M, P, W, D);
  const wall = M.mat("wall", "#e4e1da"), accent = M.mat("accent", "#5c7c99"), floors = 12, fh = 0.85;
  const w = W * 0.7, d = D * 0.7;
  M.box(accent, w + 0.1, 0.9, d + 0.1, 0, 0.06, 0); M.box(P.glass, w - 0.4, 0.7, 0.05, 0, 0.12, d / 2 + 0.06);
  M.box(wall, w, floors * fh, d, 0, 0.96, 0);
  facadeWindows(M, P, { w, d, y0: 0.96, floors, fh, spacing: 0.7, ww: 0.45, wh: 0.5, lit: 0.3, seed: 51, skipDoor: false });
  const balc = M.mat("balcGlass", "#9ec9e8", { opacity: 0.55, roughness: 0.05, metalness: 0.2 });
  for (let f = 0; f < floors; f++) for (const s of [-1, 1]) {
    M.box(P.concrete, 0.8, 0.05, 0.35, s * w * 0.25, 0.96 + f * fh, d / 2 + 0.17);
    M.box(balc, 0.8, 0.28, 0.02, s * w * 0.25, 1.01 + f * fh, d / 2 + 0.34);
  }
  M.box(accent, w + 0.16, 0.2, d + 0.16, 0, 0.96 + floors * fh, 0); rooftopUnits(M, P, w, d, 1.16 + floors * fh);
  M.box(M.mat("canopyT", "#2f3e46"), 1.4, 0.06, 0.6, 0, 0.9, d / 2 + 0.35);
  tree(M, P, -W / 2 + 0.35, D / 2 - 0.35, 0.55); tree(M, P, W / 2 - 0.35, D / 2 - 0.35, 0.55);
};

G.library = (M, P, W, D) => {
  lot(M, P, W, D, P.grass);
  const stone = M.mat("stone", "#ece4d3"), roof = M.mat("roof", "#6d7f8e", { roughness: 0.6 }), wood = M.mat("woodL", "#7a4e2d");
  M.box(stone, 3.0, 0.3, 2.2, 0, 0.06, -0.4); M.box(stone, 2.8, 1.5, 2.0, 0, 0.36, -0.5);
  for (let i = 0; i < 3; i++) M.box(stone, 3.0 - i * 0.2, 0.1, 0.25, 0, 0.06 + i * 0.1, 0.75 - i * 0.12);
  for (let i = 0; i < 6; i++) M.cyl(P.white, 0.09, 0.1, 1.45, -1.15 + i * 0.46, 0.36, 0.42, 12);
  M.box(stone, 2.9, 0.16, 0.5, 0, 1.81, 0.4); M.gable(roof, 3.0, 0.9, 0.45, 0, 1.97, 0.25);
  M.box(roof, 2.9, 0.12, 2.1, 0, 1.86, -0.6);
  M.add(M.mat("domeL", "#8fb3c9", { roughness: 0.3, metalness: 0.4 }), new THREE.SphereGeometry(0.55, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), 0, 1.98, -0.7);
  M.box(wood, 0.6, 1.0, 0.06, 0, 0.36, 0.05); facadeWindows(M, P, { w: 2.8, d: 2.0, z: -0.5, y0: 0.36, floors: 1, fh: 1.5, ww: 0.4, wh: 0.9, spacing: 0.7, sides: [1, 2, 3], seed: 61 });
  // open book statue
  M.box(P.concrete, 0.5, 0.35, 0.3, -1.4, 0.06, 1.4); M.add(P.white, new THREE.BoxGeometry(0.28, 0.02, 0.38), -1.52, 0.47, 1.4, 0, 0, 0.25); M.add(P.white, new THREE.BoxGeometry(0.28, 0.02, 0.38), -1.28, 0.47, 1.4, 0, 0, -0.25);
  bench(M, P, 1.1, 1.4, 0); tree(M, P, 1.6, -1.6, 0.8, 1); person(M, 0.4, 1.3, 2.8, "#8338ec");
};

G.cafe = (M, P, W, D) => {
  lot(M, P, W, D);
  const wall = M.mat("wall", "#f1e3cf"), wood = M.mat("woodC", "#6f4e37"), awning = M.mat("awning", "#2a9d8f", { roughness: 0.7 });
  M.box(wood, 2.6, 1.35, 1.7, 0, 0.06, -0.9); M.box(wall, 2.5, 0.25, 1.65, 0, 1.41, -0.9);
  M.box(P.glassLit, 2.0, 0.8, 0.05, 0, 0.25, -0.03); for (let i = 0; i <= 4; i++) M.box(wood, 0.05, 0.8, 0.07, -1.0 + i * 0.5, 0.25, -0.02);
  for (let i = 0; i < 10; i++) M.add(i % 2 ? awning : P.white, new THREE.BoxGeometry(0.26, 0.04, 0.7), -1.17 + i * 0.26, 1.15, 0.28, 0, 0.32);
  M.box(M.mat("signC", "#3d2b1f"), 1.2, 0.25, 0.05, 0, 1.47, 0.0); M.add(M.mat("cup", "#fff8e7", { emissive: "#ffd89b", emissiveIntensity: 0.5 }), new THREE.CylinderGeometry(0.08, 0.06, 0.12, 10), 0, 1.6, 0.03);
  umbrellaTable(M, P, -1.1, 1.1, "#e76f51"); umbrellaTable(M, P, 0.0, 1.25, "#f4a261"); umbrellaTable(M, P, 1.1, 1.1, "#e76f51");
  person(M, -0.75, 1.15, -1.2, "#06d6a0"); person(M, 0.35, 1.3, 1.8, "#ef476f");
  for (const x of [-1.6, 1.6]) M.box(M.mat("planter", "#8d6346"), 0.3, 0.3, 0.3, x, 0.06, 0.3), M.ico(P.leaf2, 0.22, x, 0.5, 0.3, 1);
};

G.bazaar = (M, P, W, D) => {
  lot(M, P, W, D);
  const roofs = ["#e63946", "#f4a261", "#2a9d8f", "#457b9d", "#e9c46a", "#8338ec"], wood = M.mat("woodB", "#8b5a2b");
  const fruit = ["#e63946", "#ffb703", "#8ac926", "#fb8500", "#9d4edd"];
  let k = 0;
  for (const row of [-1.6, 0.0]) for (const x of [-1.8, -0.6, 0.6, 1.8]) {
    const c = M.mat("stall" + (k % roofs.length), roofs[k % roofs.length], { roughness: 0.7 });
    M.box(wood, 1.0, 0.45, 0.6, x, 0.06, row);
    for (const sx of [-0.45, 0.45]) for (const sz of [-0.28, 0.28]) M.cyl(wood, 0.025, 0.025, 1.2, x + sx, 0.06, row + sz, 6);
    M.add(c, new THREE.BoxGeometry(1.15, 0.05, 0.85), x, 1.28, row, 0, 0.12);
    for (let i = 0; i < 4; i++) M.ico(M.mat("fruitB" + ((i + k) % fruit.length), fruit[(i + k) % fruit.length], { flat: true }), 0.09, x - 0.33 + i * 0.22, 0.58, row + 0.08);
    M.box(M.mat("crateB", "#b07a45"), 0.3, 0.2, 0.25, x + 0.3, 0.06, row + 0.5);
    k++;
  }
  // entrance arch
  const arch = M.mat("arch", "#2b6cb0"), gold = M.mat("goldB", "#e9c46a", { metalness: 0.6, roughness: 0.3 });
  for (const s of [-1, 1]) M.box(arch, 0.3, 1.9, 0.3, s * 1.6, 0.06, 2.3);
  M.box(arch, 3.5, 0.4, 0.32, 0, 1.96, 2.3); M.box(gold, 2.0, 0.18, 0.34, 0, 2.06, 2.3);
  for (let i = 0; i < 6; i++) person(M, -2 + i * 0.8, 0.95 + (i % 2) * 0.2, i * 1.1, ["#e63946", "#3a86ff", "#ffbe0b", "#06d6a0", "#8338ec", "#fb5607"][i]);
};

G.gas_station = (M, P, W, D) => {
  lot(M, P, W, D, P.asphalt);
  const red = M.mat("brandRed", "#d62828"), white = P.white, glowW = M.mat("canopyLight", "#ffffff", { emissive: "#fff6d5", emissiveIntensity: 0.9 });
  for (const [x, z] of [[-1.3, -0.6], [1.3, -0.6], [-1.3, 0.9], [1.3, 0.9]]) M.box(white, 0.16, 1.7, 0.16, x, 0.06, z);
  M.box(red, 3.3, 0.22, 2.2, 0, 1.76, 0.15); M.box(white, 3.34, 0.06, 2.24, 0, 1.82, 0.15); M.box(glowW, 3.0, 0.02, 1.9, 0, 1.75, 0.15);
  for (const x of [-0.6, 0.6]) {
    M.box(P.concrete, 0.4, 0.12, 1.2, x, 0.06, 0.15);
    for (const z of [-0.2, 0.5]) { M.box(white, 0.26, 0.6, 0.2, x, 0.18, z); M.box(red, 0.27, 0.1, 0.21, x, 0.66, z); M.box(M.mat("screen", "#1b263b", { emissive: "#4cc9f0", emissiveIntensity: 0.5 }), 0.18, 0.1, 0.01, x, 0.5, z + 0.105); }
  }
  // shop + price pylon
  M.box(M.mat("shopWall", "#f1faee"), 1.8, 1.1, 0.9, 1.6, 0.06, -1.3); M.box(P.glassLit, 1.2, 0.6, 0.05, 1.6, 0.2, -0.83); M.box(red, 1.9, 0.15, 1.0, 1.6, 1.16, -1.3);
  M.box(red, 0.5, 2.3, 0.15, -2.4, 0.06, 1.4); for (let i = 0; i < 3; i++) M.box(M.mat("digits", "#111", { emissive: "#ffd60a", emissiveIntensity: 0.8 }), 0.38, 0.18, 0.02, -2.4, 1.6 - i * 0.3, 1.48);
  parkedCar(M, P, -0.25, 0.25, 0, "#457b9d"); parkedCar(M, P, 0.95, 0.4, Math.PI, "#f1f3f5");
};

G.cinema = (M, P, W, D) => {
  lot(M, P, W, D);
  const wall = M.mat("wall", "#2b2d42"), accent = M.mat("accent", "#ef233c"), marquee = M.mat("marquee", "#ffd166", { emissive: "#ffb703", emissiveIntensity: 0.9 });
  M.box(wall, 5.0, 2.6, 3.6, 0, 0.06, -0.8); M.box(accent, 5.06, 0.2, 3.66, 0, 2.66, -0.8);
  M.box(P.glassLit, 2.4, 1.0, 0.05, 0, 0.12, 1.02); for (let i = 0; i <= 4; i++) M.box(P.metal, 0.05, 1.0, 0.07, -1.2 + i * 0.6, 0.12, 1.03);
  M.box(accent, 3.4, 0.12, 1.0, 0, 1.25, 1.45); M.box(marquee, 3.2, 0.35, 0.08, 0, 1.4, 1.95);
  for (let i = 0; i < 14; i++) M.sphere(M.mat("bulbs", "#fff3c4", { emissive: "#ffe8a3", emissiveIntensity: 1.2 }), 0.035, -1.6 + i * 0.246, 1.6, 1.98, 6);
  const posters = ["#4361ee", "#f72585", "#4cc9f0", "#7209b7"];
  posters.forEach((c, i) => { M.box(P.frame, 0.5, 0.75, 0.04, -2.1 + i * 1.4 - (i > 1 ? 0 : 0), 1.3, 1.02 + 0); M.box(M.mat("poster" + i, c, { emissive: c, emissiveIntensity: 0.35 }), 0.42, 0.66, 0.05, -2.1 + i * 1.4, 1.34, 1.03); });
  M.box(accent, 0.6, 2.0, 0.15, 2.2, 1.0, 1.1); M.box(marquee, 0.4, 1.7, 0.16, 2.2, 1.15, 1.12);
  for (let i = 0; i < 4; i++) person(M, -1.2 + i * 0.7, 2.0 + (i % 2) * 0.3, 3.0 + i, ["#ffbe0b", "#3a86ff", "#ff006e", "#8ac926"][i]);
  M.box(M.mat("carpet", "#9d0208"), 1.4, 0.02, 1.2, 0, 0.065, 1.8);
};

G.hotel = (M, P, W, D) => {
  lot(M, P, W, D);
  const wall = M.mat("wall", "#f4ede1"), frame = M.mat("hframe", "#8a6f52"), floors = 7, fh = 0.95;
  const w = W * 0.62, d = D * 0.5, z = -D * 0.15;
  M.box(frame, w + 0.6, 1.0, d + 0.5, 0, 0.06, z); M.box(P.glassLit, w, 0.75, 0.05, 0, 0.15, z + d / 2 + 0.26);
  M.box(wall, w, floors * fh, d, 0, 1.06, z);
  facadeWindows(M, P, { w, d, z, y0: 1.06, floors, fh, spacing: 0.75, ww: 0.42, wh: 0.55, lit: 0.55, seed: 71, skipDoor: false });
  for (let f = 0; f < floors; f++) M.box(frame, w + 0.04, 0.05, d + 0.04, 0, 1.06 + f * fh, z);
  M.box(frame, w + 0.2, 0.3, d + 0.2, 0, 1.06 + floors * fh, z);
  M.box(M.mat("hsign", "#c9a227", { emissive: "#ffd166", emissiveIntensity: 0.7, metalness: 0.6 }), w * 0.6, 0.35, 0.06, 0, 1.06 + floors * fh + 0.35, z + d / 2);
  // entrance canopy, flags, pool
  M.box(frame, 1.6, 0.08, 1.2, 0, 1.0, z + d / 2 + 0.85); for (const s of [-1, 1]) M.cyl(P.metal, 0.03, 0.03, 0.95, s * 0.7, 0.06, z + d / 2 + 1.35, 8);
  ["#e63946", "#2a9d8f", "#ffb703"].forEach((c, i) => { M.cyl(P.metal, 0.02, 0.02, 2.0, -W / 2 + 0.4 + i * 0.35, 0.06, D / 2 - 0.4, 6); M.box(M.mat("flag" + i, c), 0.3, 0.2, 0.02, -W / 2 + 0.55 + i * 0.35, 1.8, D / 2 - 0.4); });
  M.box(P.white, 1.6, 0.12, 1.0, W / 2 - 1.1, 0.06, D / 2 - 0.75); M.box(P.water, 1.45, 0.13, 0.85, W / 2 - 1.1, 0.07, D / 2 - 0.75);
  parkedCar(M, P, 0, z + d / 2 + 1.5, Math.PI / 2, "#1b1b1b");
};

G.clinic = (M, P, W, D) => {
  lot(M, P, W, D);
  const wall = M.mat("wall", "#f8f9fa"), blue = M.mat("cblue", "#4ea8de"), red = M.mat("cross", "#e63946", { emissive: "#e63946", emissiveIntensity: 0.4 });
  M.box(wall, 3.0, 1.9, 2.0, 0, 0.06, -0.6); M.box(blue, 3.06, 0.15, 2.06, 0, 1.96, -0.6); M.box(blue, 3.04, 0.25, 0.04, 0, 0.9, 0.42);
  facadeWindows(M, P, { w: 3.0, d: 2.0, z: -0.6, y0: 0.06, floors: 2, fh: 0.95, spacing: 0.8, ww: 0.5, wh: 0.5, seed: 81 });
  M.box(P.glass, 0.9, 0.8, 0.05, 0, 0.06, 0.42); M.box(blue, 1.4, 0.06, 0.8, 0, 0.95, 0.75);
  M.box(red, 0.5, 0.14, 0.06, 0, 1.55, 0.44); M.box(red, 0.14, 0.5, 0.06, 0, 1.37, 0.44);
  M.marker("depot_ambulance", 1.1, 0.06, 1.25); // animated ambulance
  bench(M, P, -1.1, 1.2, 0); tree(M, P, -1.6, 1.6, 0.6);
};

G.sports_ground = (M, P, W, D) => {
  lot(M, P, W, D, M.mat("trackRed", "#b5473a", { roughness: 1 }));
  const turf = M.mat("turf", "#3f9b4b", { roughness: 1 }), court = M.mat("court", "#3d5a80", { roughness: 0.9 });
  M.box(turf, W * 0.55, 0.03, D * 0.85, -W * 0.2, 0.06, 0);
  M.box(P.white, W * 0.55, 0.035, 0.04, -W * 0.2, 0.065, 0); M.add(P.white, new THREE.TorusGeometry(0.4, 0.02, 4, 24), -W * 0.2, 0.09, 0, 0, Math.PI / 2);
  for (const s of [-1, 1]) { const gz = s * D * 0.42; M.box(P.white, 0.04, 0.45, 0.04, -W * 0.2 - 0.45, 0.06, gz); M.box(P.white, 0.04, 0.45, 0.04, -W * 0.2 + 0.45, 0.06, gz); M.box(P.white, 0.94, 0.04, 0.04, -W * 0.2, 0.49, gz); }
  M.box(court, W * 0.33, 0.03, D * 0.6, W * 0.3, 0.06, 0);
  for (const s of [-1, 1]) { M.cyl(P.metal, 0.03, 0.03, 1.2, W * 0.3, 0.06, s * D * 0.27, 6); M.box(P.white, 0.4, 0.28, 0.03, W * 0.3, 1.2, s * D * 0.26); M.add(M.mat("rim", "#fb5607"), new THREE.TorusGeometry(0.08, 0.012, 4, 14), W * 0.3, 1.08, s * D * 0.24, 0, Math.PI / 2); }
  // fence
  for (const s of [-1, 1]) { M.box(M.mat("fence", "#adb5bd", { opacity: 0.5 }), W, 0.6, 0.02, 0, 0.06, s * (D / 2 - 0.05)); M.box(M.mat("fence", "#adb5bd", { opacity: 0.5 }), 0.02, 0.6, D, s * (W / 2 - 0.05), 0.06, 0); }
  M.sphere(P.white, 0.06, -W * 0.2 + 0.3, 0.12, 0.2, 8);
  for (let i = 0; i < 4; i++) person(M, -W * 0.2 - 0.6 + i * 0.4, -0.8 + (i % 2) * 1.2, i * 1.3, i % 2 ? "#e63946" : "#3a86ff");
  person(M, W * 0.3, 0.5, 3.1, "#ffbe0b");
};

G.flower_bed = (M, P) => {
  M.cyl(M.mat("kerbF", "#c9c4b8"), 0.8, 0.82, 0.16, 0, 0, 0, 20); M.cyl(M.mat("soil", "#5b3a29"), 0.72, 0.72, 0.17, 0, 0, 0, 20);
  flowers(M, 0, 0, 14, 0.6); M.ico(P.leaf2, 0.22, 0, 0.3, 0, 1);
};

G.bench_deco = (M, P) => {
  M.box(P.paving, 1.9, 0.05, 1.9, 0, 0, 0);
  bench(M, P, 0, 0.3, 0); bench(M, P, 0, -0.4, Math.PI); lamp(M, P, 0.7, 0.75);
  M.cyl(P.dark, 0.12, 0.1, 0.35, -0.75, 0.05, 0.7, 10);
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

// ───────────────────────── Group project: Ala-Too square (stages 0–5) ─────────────────────────
function alaToo(stage) {
  const M = new Model(); const P = palette(M);
  const S = 11; // square size (world units)
  const stone = M.mat("stoneA", "#d9cfbf", { roughness: 0.9 }), granite = M.mat("granite", "#a39686", { roughness: 0.7 });
  if (stage === 0) {
    M.box(M.mat("dirt", "#9c7b55", { roughness: 1 }), S, 0.06, S, 0, 0, 0);
    const fence = M.mat("fenceA", "#f4a261");
    for (const s of [-1, 1]) { M.box(fence, S, 0.5, 0.05, 0, 0.06, s * S / 2); M.box(fence, 0.05, 0.5, S, s * S / 2, 0.06, 0); }
    const yellow = M.mat("crane", "#f4c430", { roughness: 0.5, metalness: 0.4 });
    M.box(yellow, 0.3, 5.0, 0.3, -3.5, 0.06, -3.5); M.box(yellow, 5.0, 0.25, 0.25, -1.4, 5.0, -3.5); M.box(P.dark, 0.6, 0.4, 0.6, -4.5, 5.0, -3.5);
    M.cyl(P.dark, 0.01, 0.01, 2.0, 0.6, 3.0, -3.5, 4); M.box(P.concrete, 0.6, 0.3, 0.6, 0.6, 2.7, -3.5);
    for (let i = 0; i < 6; i++) M.box(M.mat("bricksA", "#b5654a"), 0.6, 0.3, 0.4, 2 + (i % 3) * 0.65, 0.06 + Math.floor(i / 3) * 0.3, 2.5);
    return M;
  }
  M.box(stone, S, 0.12, S, 0, 0, 0);
  for (let i = -2; i <= 2; i++) { M.box(granite, S, 0.125, 0.08, 0, 0.001, i * 2.2); M.box(granite, 0.08, 0.125, S, i * 2.2, 0.001, 0); }
  for (let i = 0; i < 3; i++) M.box(stone, 4 - i * 0.6, 0.12, 4 - i * 0.6, 0, 0.12 + i * 0.12, 0);
  if (stage >= 2) for (const s of [-1, 1]) {
    M.cyl(granite, 1.1, 1.15, 0.35, s * 3.5, 0.12, 2.6, 28); M.cyl(P.water, 1.0, 1.0, 0.36, s * 3.5, 0.12, 2.6, 28);
    M.cyl(granite, 0.12, 0.18, 0.9, s * 3.5, 0.46, 2.6, 12); M.marker("jet", s * 3.5, 1.36, 2.6);
  }
  if (stage >= 3) {
    M.cyl(P.metal, 0.06, 0.08, 6.5, 3.8, 0.12, -3.8, 10);
    const red = M.mat("flagRed", "#e8112d", { roughness: 0.7 }), sun = M.mat("flagSun", "#ffef00", { roughness: 0.6 });
    M.box(red, 0.03, 1.1, 1.8, 3.8, 5.4, -3.8 + 0.95); M.cyl(sun, 0.3, 0.3, 0.04, 3.82, 5.95, -3.8 + 0.95, 20, 0, Math.PI / 2);
  }
  if (stage >= 4) {
    for (const [x, z] of [[-4.6, -4.6], [-4.6, 0], [-4.6, 4.6], [4.6, 4.6], [0, 4.6], [-1.8, -4.6]]) tree(M, P, x, z, 1.1, (x + z) % 2 ? 1 : 0);
    for (const [x, z] of [[-2.2, 2.2], [2.2, 2.2], [-2.2, -2.2], [2.2, -2.2]]) lamp(M, P, x, z);
    bench(M, P, -3.5, 0.5, Math.PI / 2); bench(M, P, 3.5, 0.5, -Math.PI / 2);
  }
  if (stage >= 5) {
    const bronze = M.mat("bronze", "#8c6239", { roughness: 0.35, metalness: 0.8 });
    M.box(granite, 1.6, 2.2, 1.6, 0, 0.48, 0); M.box(stone, 1.9, 0.25, 1.9, 0, 2.68, 0);
    // horse and rider (stylised bronze statue)
    const y = 2.93;
    M.box(bronze, 0.45, 0.45, 1.2, 0, y + 0.55, 0);
    for (const [a, b] of [[-0.15, 0.4], [0.15, 0.4], [-0.15, -0.4], [0.15, -0.4]]) M.box(bronze, 0.1, 0.6, 0.1, a, y, b);
    M.add(bronze, new THREE.BoxGeometry(0.22, 0.55, 0.22), 0, y + 1.0, 0.62, 0, -0.6); M.box(bronze, 0.2, 0.2, 0.42, 0, y + 1.2, 0.85);
    M.box(bronze, 0.32, 0.6, 0.25, 0, y + 0.95, -0.1); M.sphere(bronze, 0.14, 0, y + 1.42, -0.1, 12);
    M.add(bronze, new THREE.BoxGeometry(0.06, 0.06, 0.9), 0.22, y + 1.35, 0.15, 0, -0.9);
    M.box(M.mat("plaque", "#c9a227", { metalness: 0.7, roughness: 0.3 }), 0.8, 0.3, 0.03, 0, 1.3, 0.81);
  }
  return M;
}

// ───────────────────────── Detailed vehicles (front = +z) ─────────────────────────
/** Extrudes a side profile (z, y points) across the car width with rounded (bevelled) edges. */
function profile(M, mat, pts, width, x = 0, bevel = 0.03) {
  const sh = new THREE.Shape(); pts.forEach(([z, y], i) => (i ? sh.lineTo(z, y) : sh.moveTo(z, y))); sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 4 });
  g.translate(0, 0, -(width - bevel * 2) / 2); g.rotateY(-Math.PI / 2);
  M.add(mat, g, x, 0, 0);
}
function wheels(M, P, xs, zs, r = 0.13, w = 0.1) {
  for (const x of xs) for (const z of zs) M.wheel(x, r, z, r, w);
}

/**
 * Smooth car body: cross-sections along the car's length (rounded trapezoids), interpolated with
 * Catmull-Rom so the body flows like a real car instead of a stack of boxes.
 * keys: [z, yBottom, yTop, halfWidthBottom, halfWidthTop, cornerRadius]
 */
function loft(M, mat, keys, steps = 28, around = 6) {
  const lerpKey = (t) => {
    const n = keys.length - 1, f = t * n, i = Math.min(n - 1, Math.floor(f)), u = f - i;
    const k0 = keys[Math.max(0, i - 1)], k1 = keys[i], k2 = keys[i + 1], k3 = keys[Math.min(n, i + 2)];
    return k1.map((_, j) => {
      const p0 = k0[j], p1 = k1[j], p2 = k2[j], p3 = k3[j];
      return 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);
    });
  };
  const ring = ([z, y0, y1, w0, w1, r]) => {
    r = Math.max(0.004, Math.min(r, (y1 - y0) / 2.05, w0 * 0.95, w1 * 0.95));
    const corners = [[w0 - r, y0 + r, -Math.PI / 2, 0], [w1 - r, y1 - r, 0, Math.PI / 2], [-w1 + r, y1 - r, Math.PI / 2, Math.PI], [-w0 + r, y0 + r, Math.PI, Math.PI * 1.5]];
    const pts = [];
    for (const [cx, cy, a0, a1] of corners) for (let k = 0; k <= around; k++) { const a = a0 + (a1 - a0) * (k / around); pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, z]); }
    return pts;
  };
  const rings = []; for (let i = 0; i <= steps; i++) rings.push(ring(lerpKey(i / steps)));
  const N = rings[0].length, pos = [], idx = [];
  for (const rg of rings) for (const p of rg) pos.push(...p);
  for (let i = 0; i < steps; i++) for (let k = 0; k < N; k++) {
    const a = i * N + k, b = i * N + ((k + 1) % N), c = (i + 1) * N + k, d = (i + 1) * N + ((k + 1) % N);
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  M.add(mat, g);
  // end caps (flat, own normals)
  for (const [rg, dir] of [[rings[0], -1], [rings[steps], 1]]) {
    const cz = rg[0][2]; const cy = rg.reduce((s, p) => s + p[1], 0) / N;
    const cp = [0, cy, cz], cpos = [], cidx = [];
    cpos.push(...cp); for (const p of rg) cpos.push(...p);
    for (let k = 0; k < N; k++) { const a = 1 + k, b = 1 + ((k + 1) % N); if (dir > 0) cidx.push(0, a, b); else cidx.push(0, b, a); }
    const cg = new THREE.BufferGeometry(); cg.setAttribute("position", new THREE.Float32BufferAttribute(cpos, 3)); cg.setIndex(cidx); cg.computeVertexNormals();
    M.add(mat, cg);
  }
}

/** Realistic passenger car built from smooth lofted panels, glass greenhouse, pillars and trim. */
function realCar(color, kind = "sedan") {
  const M = new Model(); const P = palette(M);
  const body = M.mat("body", color, { roughness: 0.18, metalness: 0.65 });
  const trimD = M.mat("trimDark", "#16181b", { roughness: 0.55 }), chrome = M.mat("chrome", "#e6e9ec", { roughness: 0.12, metalness: 1 });
  const glass = M.mat("glass", "#1d2b38", { roughness: 0.05, metalness: 0.7 });
  const head = M.mat("headlight", "#fffbe8", { emissive: "#fff1c1", emissiveIntensity: 1.2, roughness: 0.1 });
  const tail = M.mat("taillight", "#b3001b", { emissive: "#ff1f3d", emissiveIntensity: 0.35, roughness: 0.2 });
  const suv = kind === "suv", hatch = kind === "hatch";
  const L = hatch ? 0.64 : 0.76, W = suv ? 0.35 : 0.32, belt = suv ? 0.42 : 0.35, clear = suv ? 0.12 : 0.09, roof = suv ? 0.72 : hatch ? 0.58 : 0.565;
  // lower body: nose low, rising to the beltline, trunk/hatch at the back
  loft(M, body, [
    [-L, clear + 0.04, belt - 0.03, W - 0.05, W - 0.07, 0.05],
    [-L + 0.06, clear + 0.01, belt, W - 0.01, W - 0.03, 0.06],
    [-L * 0.55, clear, belt + 0.005, W, W - 0.02, 0.07],
    [0, clear, belt, W, W - 0.02, 0.07],
    [L * 0.5, clear, belt - 0.03, W, W - 0.03, 0.07],
    [L - 0.08, clear + 0.01, belt - 0.07, W - 0.02, W - 0.05, 0.06],
    [L, clear + 0.04, belt - 0.11, W - 0.07, W - 0.09, 0.04],
  ], 30, 5);
  // greenhouse (glass) with tumblehome: narrower at the roof
  const ws = hatch ? 0.26 : 0.3, rr = hatch ? -L + 0.04 : suv ? -L + 0.06 : -0.52, roofF = hatch ? 0.06 : 0.05, roofR = hatch ? -L + 0.1 : suv ? -L + 0.12 : -0.3;
  const gw = W - 0.035, gt = W - 0.09;
  loft(M, glass, [
    [rr, belt - 0.01, belt + 0.01, gw, gw - 0.01, 0.02],
    [roofR, belt - 0.01, roof - 0.005, gw, gt, 0.05],
    [(roofR + roofF) / 2, belt - 0.01, roof + 0.008, gw, gt, 0.05],
    [roofF, belt - 0.01, roof - 0.005, gw, gt, 0.05],
    [ws, belt - 0.01, belt + 0.01, gw, gw - 0.01, 0.02],
  ], 22, 4);
  // roof skin, pillars
  loft(M, body, [[roofR + 0.02, roof - 0.03, roof + 0.012, gt + 0.01, gt - 0.01, 0.03], [(roofR + roofF) / 2, roof - 0.02, roof + 0.02, gt + 0.012, gt - 0.008, 0.03], [roofF - 0.02, roof - 0.03, roof + 0.012, gt + 0.01, gt - 0.01, 0.03]], 10, 3);
  for (const s of [-1, 1]) {
    // blacked-out B-pillar between the side windows (follows the tumblehome)
    M.add(trimD, new THREE.BoxGeometry(0.012, roof - belt - 0.02, 0.05), s * ((gw + gt) / 2 + 0.006), (belt + roof) / 2, hatch ? -0.18 : -0.1, 0, 0, s * 0.16);
    // wheel arch trim, side skirt, door seams and handles
    for (const z of [-L * 0.62, L * 0.62]) { const arch = new THREE.TorusGeometry(suv ? 0.175 : 0.155, 0.018, 6, 14, Math.PI); arch.rotateY(Math.PI / 2); M.add(trimD, arch, s * (W + 0.002), suv ? 0.15 : 0.13, z); }
    M.rbox(trimD, 0.02, 0.035, L * 0.7, s * (W - 0.004), clear + 0.005, 0, 0.01);
    M.box(trimD, 0.004, belt - clear - 0.06, 0.004, s * (W + 0.001), clear + 0.04, 0.03);
    M.box(trimD, 0.004, belt - clear - 0.06, 0.004, s * (W + 0.001), clear + 0.04, hatch ? -0.3 : -0.33);
    for (const z of [0.0, hatch ? -0.33 : -0.36]) M.rbox(chrome, 0.012, 0.014, 0.05, s * (W + 0.004), belt - 0.06, z + 0.06, 0.006);
    M.rbox(body, 0.06, 0.04, 0.07, s * (gw + 0.035), belt + 0.02, ws - 0.04, 0.012); // mirror
    // lights: headlight lens wrapped to the side, tail strip
    M.rbox(head, 0.11, 0.045, 0.04, s * (W - 0.11), belt - 0.105, L - 0.03, 0.015);
    M.rbox(chrome, 0.12, 0.05, 0.03, s * (W - 0.11), belt - 0.11, L - 0.045, 0.012);
    M.rbox(tail, 0.12, 0.04, 0.03, s * (W - 0.1), belt - 0.07, -L + 0.012, 0.012);
  }
  // bumpers, grille, plates
  M.rbox(trimD, W * 2 - 0.05, 0.07, 0.07, 0, clear + 0.0, L - 0.01, 0.03);
  M.rbox(trimD, W * 2 - 0.05, 0.07, 0.07, 0, clear + 0.0, -L + 0.01, 0.03);
  M.rbox(trimD, W * 0.9, 0.06, 0.02, 0, belt - 0.15, L + 0.008, 0.01);
  for (let i = 0; i < 3; i++) M.box(chrome, W * 0.88, 0.006, 0.006, 0, belt - 0.145 + i * 0.018, L + 0.02);
  const pl = M.mat("plate", "#f8f9fa", { roughness: 0.4 });
  M.box(pl, 0.17, 0.05, 0.012, 0, clear + 0.08, L + 0.03); M.box(pl, 0.17, 0.05, 0.012, 0, belt - 0.14, -L - 0.004);
  if (suv) { for (const s of [-1, 1]) M.rbox(chrome, 0.02, 0.02, -roofR + roofF - 0.04, s * (gt - 0.03), roof + 0.012, (roofR + roofF) / 2, 0.008); }
  wheels(M, P, [-W + 0.045, W - 0.045], [-L * 0.62, L * 0.62], suv ? 0.155 : 0.135, 0.09);
  if (kind === "taxi") {
    const sign = M.mat("taxiSign", "#fffbe6", { emissive: "#ffd60a", emissiveIntensity: 0.8 });
    M.rbox(sign, 0.26, 0.07, 0.11, 0, roof + 0.02, (roofR + roofF) / 2, 0.02);
    const check = M.mat("checker", "#1b1b1b");
    for (let i = 0; i < 8; i++) for (const s of [-1, 1]) if (i % 2) M.box(check, 0.004, 0.035, 0.06, s * (W + 0.003), belt - 0.07, -0.24 + i * 0.06);
  }
  if (kind === "police") {
    const blue = M.mat("policeBlue", "#1d3557"), lr = M.mat("lightRed", "#ff1744", { emissive: "#ff1744", emissiveIntensity: 1 }), lb = M.mat("lightBlue", "#2979ff", { emissive: "#2979ff", emissiveIntensity: 1 });
    for (const s of [-1, 1]) M.box(blue, 0.004, 0.08, L * 1.3, s * (W + 0.003), belt - 0.14, 0);
    const mid = (roofR + roofF) / 2;
    M.rbox(trimD, 0.42, 0.035, 0.1, 0, roof + 0.015, mid, 0.015); M.rbox(lr, 0.18, 0.05, 0.085, -0.1, roof + 0.03, mid, 0.02); M.rbox(lb, 0.18, 0.05, 0.085, 0.1, roof + 0.03, mid, 0.02);
  }
  return M;
}
function carLights(M, w, zf, zr, y = 0.27, yr = 0.29) {
  const head = M.mat("headlight", "#fffbe8", { emissive: "#fff1c1", emissiveIntensity: 1.2, roughness: 0.2 });
  const tail = M.mat("taillight", "#b3001b", { emissive: "#ff1f3d", emissiveIntensity: 0.35, roughness: 0.3 });
  for (const s of [-1, 1]) { M.box(head, 0.13, 0.06, 0.03, s * (w / 2 - 0.1), y, zf); M.box(tail, 0.14, 0.06, 0.03, s * (w / 2 - 0.09), yr, zr); }
}
function plates(M, P, zf, zr, y = 0.17) { const pl = M.mat("plate", "#f8f9fa", { roughness: 0.5 }); M.box(pl, 0.2, 0.06, 0.02, 0, y, zf); M.box(pl, 0.2, 0.06, 0.02, 0, y, zr); }

function sedan(color, kind = "sedan") {
  const M = new Model(); const P = palette(M);
  const body = M.mat("body", color, { roughness: 0.25, metalness: 0.55 }), trimD = M.mat("trimDark", "#202326", { roughness: 0.6 });
  const W = kind === "suv" ? 0.7 : 0.64;
  const L = kind === "hatch" ? 0.62 : kind === "suv" ? 0.74 : 0.74;
  if (kind === "suv") {
    profile(M, body, [[-L, 0.14], [L, 0.14], [L + 0.02, 0.36], [L - 0.1, 0.46], [-L + 0.04, 0.47], [-L - 0.01, 0.36]], W);
    profile(M, P.glass, [[0.36, 0.46], [0.16, 0.7], [-0.6, 0.71], [-0.7, 0.47]], W - 0.07, 0, 0.02);
    M.box(body, W - 0.08, 0.04, 0.82, 0, 0.71, -0.23); for (const s of [-1, 1]) M.box(trimD, 0.03, 0.03, 0.8, s * (W / 2 - 0.08), 0.75, -0.23);
    wheels(M, P, [-W / 2 + 0.04, W / 2 - 0.04], [-0.46, 0.46], 0.15);
  } else if (kind === "hatch") {
    profile(M, body, [[-L, 0.12], [L, 0.12], [L + 0.02, 0.3], [L - 0.1, 0.36], [-L + 0.02, 0.38], [-L - 0.01, 0.3]], W);
    profile(M, P.glass, [[0.3, 0.36], [0.08, 0.56], [-0.46, 0.57], [-0.6, 0.38]], W - 0.07, 0, 0.02);
    M.box(body, W - 0.08, 0.035, 0.5, 0, 0.56, -0.19);
    wheels(M, P, [-W / 2 + 0.04, W / 2 - 0.04], [-0.38, 0.4]);
  } else {
    profile(M, body, [[-L, 0.12], [L, 0.12], [L + 0.02, 0.29], [L - 0.12, 0.35], [-L + 0.06, 0.37], [-L - 0.01, 0.3]], W);
    profile(M, P.glass, [[0.3, 0.35], [0.06, 0.55], [-0.36, 0.555], [-0.56, 0.37]], W - 0.07, 0, 0.02);
    M.box(body, W - 0.08, 0.035, 0.42, 0, 0.555, -0.15);
    wheels(M, P, [-W / 2 + 0.04, W / 2 - 0.04], [-0.46, 0.46]);
  }
  for (const s of [-1, 1]) { M.box(body, 0.04, 0.17, 0.035, s * (W / 2 - 0.05), 0.37, -0.06); M.box(body, 0.06, 0.05, 0.07, s * (W / 2 + 0.01), 0.4, 0.26); } // B-pillars, mirrors
  M.box(trimD, W - 0.06, 0.08, 0.06, 0, 0.12, L + 0.0); M.box(trimD, W - 0.06, 0.08, 0.06, 0, 0.12, -L - 0.0); // bumpers
  M.box(trimD, W * 0.45, 0.06, 0.02, 0, 0.24, L + 0.03); // grille
  carLights(M, W, L + 0.025, -L - 0.025, kind === "suv" ? 0.33 : 0.25, kind === "suv" ? 0.36 : 0.28);
  plates(M, P, L + 0.035, -L - 0.035);
  if (kind === "taxi") {
    const sign = M.mat("taxiSign", "#fffbe6", { emissive: "#ffd60a", emissiveIntensity: 0.8 });
    M.box(sign, 0.28, 0.08, 0.12, 0, 0.59, -0.15);
    const check = M.mat("checker", "#1b1b1b");
    for (let i = 0; i < 6; i++) for (const s of [-1, 1]) if (i % 2) M.box(check, 0.005, 0.04, 0.08, s * (W / 2 + 0.002), 0.27, -0.24 + i * 0.08);
  }
  if (kind === "police") {
    const blue = M.mat("policeBlue", "#1d3557"), lr = M.mat("lightRed", "#ff1744", { emissive: "#ff1744", emissiveIntensity: 1 }), lb = M.mat("lightBlue", "#2979ff", { emissive: "#2979ff", emissiveIntensity: 1 });
    for (const s of [-1, 1]) M.box(blue, 0.006, 0.09, 0.8, s * (W / 2 + 0.003), 0.24, 0);
    M.box(trimD, 0.4, 0.04, 0.1, 0, 0.575, -0.12); M.box(lr, 0.17, 0.05, 0.08, -0.1, 0.6, -0.12); M.box(lb, 0.17, 0.05, 0.08, 0.1, 0.6, -0.12);
  }
  return M;
}
function van(color) {
  const M = new Model(); const P = palette(M);
  const body = M.mat("body", color, { roughness: 0.35, metalness: 0.3 }), trimD = M.mat("trimDark", "#202326");
  profile(M, body, [[-0.86, 0.14], [0.86, 0.14], [0.88, 0.4], [0.62, 0.78], [-0.86, 0.82]], 0.7);
  profile(M, P.glass, [[0.84, 0.42], [0.62, 0.74], [0.42, 0.75], [0.42, 0.43]], 0.72, 0, 0.0);
  M.box(trimD, 0.66, 0.09, 0.06, 0, 0.12, 0.87); M.box(trimD, 0.66, 0.09, 0.06, 0, 0.12, -0.87);
  M.box(M.mat("logo", "#e63946"), 0.006, 0.18, 0.6, 0.355, 0.45, -0.25); M.box(M.mat("logo", "#e63946"), 0.006, 0.18, 0.6, -0.355, 0.45, -0.25);
  wheels(M, P, [-0.31, 0.31], [-0.55, 0.55], 0.14); carLights(M, 0.7, 0.885, -0.88, 0.3, 0.32); plates(M, P, 0.89, -0.89);
  return M;
}
function pickup(color) {
  const M = new Model(); const P = palette(M);
  const body = M.mat("body", color, { roughness: 0.3, metalness: 0.5 }), trimD = M.mat("trimDark", "#202326");
  profile(M, body, [[-0.86, 0.15], [0.86, 0.15], [0.88, 0.38], [0.75, 0.46], [-0.86, 0.46]], 0.7);
  profile(M, body, [[0.4, 0.46], [0.22, 0.72], [-0.2, 0.73], [-0.22, 0.46]], 0.68, 0, 0.02);
  profile(M, P.glass, [[0.36, 0.48], [0.21, 0.69], [-0.18, 0.7], [-0.19, 0.48]], 0.7, 0, 0.0);
  M.box(trimD, 0.6, 0.02, 0.6, 0, 0.47, -0.55); M.box(trimD, 0.68, 0.1, 0.06, 0, 0.13, 0.88); M.box(trimD, 0.68, 0.1, 0.06, 0, 0.13, -0.88);
  wheels(M, P, [-0.31, 0.31], [-0.55, 0.55], 0.16); carLights(M, 0.7, 0.885, -0.88, 0.33, 0.36); plates(M, P, 0.89, -0.89);
  return M;
}
function busDetailed() {
  const M = new Model(); const P = palette(M);
  const body = M.mat("body", "#f4c430", { roughness: 0.4, metalness: 0.2 }), stripe = M.mat("stripe", "#1d3557"), trimD = M.mat("trimDark", "#202326");
  profile(M, body, [[-1.45, 0.14], [1.45, 0.14], [1.48, 0.95], [1.38, 1.02], [-1.45, 1.02]], 0.78, 0, 0.05);
  for (const s of [-1, 1]) {
    M.box(P.glass, 0.03, 0.32, 2.4, s * 0.41, 0.58, -0.1);
    for (let i = 0; i < 7; i++) M.box(body, 0.035, 0.32, 0.05, s * 0.415, 0.58, -1.25 + i * 0.37);
    M.box(stripe, 0.03, 0.07, 2.9, s * 0.41, 0.36, 0);
  }
  M.box(P.glass, 0.7, 0.42, 0.02, 0, 0.5, 1.475); M.box(M.mat("dest", "#111", { emissive: "#ffb703", emissiveIntensity: 0.8 }), 0.5, 0.08, 0.02, 0, 0.94, 1.48);
  M.box(M.mat("doorB", "#2b2d42"), 0.03, 0.62, 0.35, 0.415, 0.2, 1.05); M.box(M.mat("doorB", "#2b2d42"), 0.03, 0.62, 0.35, 0.415, 0.2, -0.2);
  M.box(trimD, 0.74, 0.1, 0.06, 0, 0.13, 1.47); M.box(trimD, 0.74, 0.1, 0.06, 0, 0.13, -1.47);
  wheels(M, P, [-0.35, 0.35], [-0.95, 0.95], 0.16); carLights(M, 0.78, 1.49, -1.47, 0.28, 0.3);
  return M;
}
function truck() {
  const M = new Model(); const P = palette(M);
  const cab = M.mat("body", "#457b9d", { roughness: 0.35, metalness: 0.4 }), box = M.mat("container", "#f1f3f5", { roughness: 0.7 }), trimD = M.mat("trimDark", "#202326");
  profile(M, cab, [[0.75, 0.2], [1.25, 0.2], [1.27, 0.62], [1.12, 0.92], [0.75, 0.94]], 0.76, 0, 0.04);
  M.box(P.glass, 0.7, 0.24, 0.02, 0, 0.66, 1.2);
  M.box(box, 0.8, 0.95, 1.85, 0, 0.24, -0.25); for (let i = 0; i < 6; i++) M.box(M.mat("rib", "#ced4da"), 0.81, 0.95, 0.02, 0, 0.24, -1.1 + i * 0.34);
  M.box(M.mat("logoT", "#2a9d8f"), 0.82, 0.25, 1.0, 0, 0.6, -0.25);
  M.box(trimD, 0.8, 0.08, 2.4, 0, 0.14, 0.05);
  wheels(M, P, [-0.34, 0.34], [-0.85, -0.5, 1.0], 0.17); carLights(M, 0.76, 1.29, -1.18, 0.35, 0.3);
  return M;
}
/** Light bar halves that flash in turn (game toggles materials "sirenA" / "sirenB"). */
function lightBar(M, y, z, w = 0.42) {
  const a = M.mat("sirenA", "#ff1744", { emissive: "#ff1744", emissiveIntensity: 0.3 }), b = M.mat("sirenB", "#2979ff", { emissive: "#2979ff", emissiveIntensity: 0.3 });
  M.box(M.mat("trimDark", "#202326"), w + 0.04, 0.04, 0.12, 0, y, z); M.box(a, w / 2, 0.06, 0.1, -w / 4, y + 0.03, z); M.box(b, w / 2, 0.06, 0.1, w / 4, y + 0.03, z);
}
function fireTruck() {
  const M = new Model(); const P = palette(M);
  const red = M.mat("body", "#c1121f", { roughness: 0.35, metalness: 0.35 }), trimD = M.mat("trimDark", "#202326"), chrome = M.mat("chrome", "#d9dde1", { metalness: 0.9, roughness: 0.2 });
  profile(M, red, [[0.7, 0.2], [1.35, 0.2], [1.37, 0.62], [1.25, 0.95], [0.7, 0.97]], 0.78, 0, 0.04);
  M.box(P.glass, 0.72, 0.26, 0.02, 0, 0.66, 1.3); M.box(red, 0.8, 0.7, 2.0, 0, 0.22, -0.35);
  for (const sd of [-1, 1]) { M.box(chrome, 0.01, 0.5, 1.8, sd * 0.405, 0.3, -0.35); for (let i = 0; i < 4; i++) M.box(trimD, 0.012, 0.45, 0.02, sd * 0.41, 0.33, -1.2 + i * 0.5); }
  // ladder on the roof
  for (const sd of [-0.18, 0.18]) M.box(chrome, 0.04, 0.04, 2.2, sd, 1.0, -0.2);
  for (let i = 0; i < 10; i++) M.box(chrome, 0.36, 0.025, 0.025, 0, 1.0, -1.25 + i * 0.23);
  M.box(M.mat("stripeW", "#ffffff"), 0.81, 0.06, 2.0, 0, 0.5, -0.35);
  lightBar(M, 0.98, 1.05, 0.5);
  wheels(M, P, [-0.34, 0.34], [-0.95, -0.55, 0.95], 0.17); carLights(M, 0.78, 1.39, -1.36, 0.36, 0.3); plates(M, P, 1.4, -1.37);
  return M;
}
function ambulance() {
  const M = new Model(); const P = palette(M);
  const body = M.mat("body", "#f8f9fa", { roughness: 0.35, metalness: 0.2 }), red = M.mat("redStripe", "#e63946"), trimD = M.mat("trimDark", "#202326");
  profile(M, body, [[-0.95, 0.14], [0.92, 0.14], [0.95, 0.42], [0.7, 0.8], [-0.95, 0.86]], 0.72);
  profile(M, P.glass, [[0.92, 0.44], [0.7, 0.76], [0.5, 0.77], [0.5, 0.45]], 0.74, 0, 0.0);
  for (const sd of [-1, 1]) { M.box(red, 0.006, 0.1, 1.6, sd * 0.365, 0.42, -0.1); M.box(red, 0.006, 0.24, 0.07, sd * 0.366, 0.6, -0.45); M.box(red, 0.006, 0.07, 0.24, sd * 0.366, 0.685, -0.45); }
  M.box(trimD, 0.68, 0.09, 0.06, 0, 0.12, 0.96); M.box(trimD, 0.68, 0.09, 0.06, 0, 0.12, -0.96);
  lightBar(M, 0.87, 0.45, 0.46);
  wheels(M, P, [-0.32, 0.32], [-0.6, 0.6], 0.14); carLights(M, 0.72, 0.965, -0.965, 0.32, 0.36); plates(M, P, 0.97, -0.97);
  return M;
}
function schoolBus() {
  const M = new Model(); const P = palette(M);
  const body = M.mat("body", "#ffb703", { roughness: 0.4, metalness: 0.2 }), black = M.mat("busBlack", "#1b1b1b"), trimD = M.mat("trimDark", "#202326");
  profile(M, body, [[-1.3, 0.14], [1.0, 0.14], [1.02, 0.5], [1.45, 0.5], [1.48, 0.2], [1.48, 0.14], [1.48, 0.5], [1.0, 0.55], [0.98, 1.0], [-1.3, 1.0]], 0.78, 0, 0.05);
  M.box(body, 0.72, 0.36, 0.5, 0, 0.14, 1.22);
  for (const sd of [-1, 1]) { M.box(P.glass, 0.03, 0.28, 2.0, sd * 0.41, 0.6, -0.2); for (let i = 0; i < 6; i++) M.box(body, 0.035, 0.28, 0.05, sd * 0.415, 0.6, -1.15 + i * 0.38); for (const y of [0.32, 0.5]) M.box(black, 0.03, 0.04, 2.6, sd * 0.41, y, -0.15); }
  M.box(P.glass, 0.7, 0.36, 0.02, 0, 0.58, 1.0); M.box(M.mat("signS", "#111", { emissive: "#ffd60a", emissiveIntensity: 0.6 }), 0.5, 0.08, 0.02, 0, 0.93, 1.0);
  M.box(M.mat("stopSign", "#d62828"), 0.02, 0.18, 0.18, -0.43, 0.55, 0.6);
  M.box(trimD, 0.74, 0.1, 0.06, 0, 0.13, 1.5); M.box(trimD, 0.74, 0.1, 0.06, 0, 0.13, -1.32);
  wheels(M, P, [-0.35, 0.35], [-0.85, 1.05], 0.16); carLights(M, 0.72, 1.5, -1.33, 0.32, 0.3);
  return M;
}
function sweeper() {
  const M = new Model(); const P = palette(M);
  const body = M.mat("body", "#f77f00", { roughness: 0.4, metalness: 0.2 }), trimD = M.mat("trimDark", "#202326");
  profile(M, body, [[-0.75, 0.2], [0.55, 0.2], [0.57, 0.5], [0.45, 0.85], [-0.75, 0.88]], 0.66, 0, 0.04);
  M.box(P.glass, 0.6, 0.28, 0.02, 0, 0.55, 0.52); M.box(M.mat("tank", "#e9ecef"), 0.62, 0.4, 0.6, 0, 0.6, -0.45);
  const brush = M.mat("brush", "#f4d35e", { roughness: 1 });
  for (const sd of [-1, 1]) { M.cyl(brush, 0.2, 0.2, 0.05, sd * 0.32, 0.03, 0.62, 14); M.box(trimD, 0.05, 0.25, 0.05, sd * 0.32, 0.08, 0.62); }
  M.box(M.mat("beacon", "#ff9f1c", { emissive: "#ff9f1c", emissiveIntensity: 0.6 }), 0.12, 0.08, 0.12, 0, 0.9, 0.1);
  wheels(M, P, [-0.3, 0.3], [-0.45, 0.35], 0.13); carLights(M, 0.66, 0.59, -0.79, 0.4, 0.35);
  return M;
}
export const VEHICLES = [
  ["sedan_red", () => realCar("#b5121b")], ["sedan_blue", () => realCar("#1d4e89")], ["sedan_white", () => realCar("#eef1f4")], ["sedan_black", () => realCar("#141417")], ["sedan_silver", () => realCar("#a9b1ba")],
  ["hatch_green", () => realCar("#2a9d8f", "hatch")], ["hatch_orange", () => realCar("#f77f00", "hatch")], ["hatch_sky", () => realCar("#8ecae6", "hatch")],
  ["suv_grey", () => realCar("#5c677d", "suv")], ["suv_maroon", () => realCar("#6a040f", "suv")], ["suv_olive", () => realCar("#606c38", "suv")],
  ["taxi", () => realCar("#ffc300", "taxi")], ["police", () => realCar("#f8f9fa", "police")],
  ["van_white", () => van("#f8f9fa")], ["pickup_blue", () => pickup("#3a6ea5")], ["bus", () => busDetailed()], ["truck", () => truck()],
  ["fire_truck", () => fireTruck()], ["ambulance", () => ambulance()], ["school_bus", () => schoolBus()], ["sweeper", () => sweeper()],
];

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
for (let st = 0; st <= 5; st++) total += await exportGLB(alaToo(st), `ala_too_${st}`, path.join(OUT, "project", `ala_too_${st}.glb`));
for (const [n, make] of VEHICLES) total += await exportGLB(make(), n, path.join(OUT, "vehicles", `${n}.glb`));
// Old simple cars are no longer used by the client.
for (const old of ["car_red", "car_blue", "car_white", "car_green"]) fs.rmSync(path.join(OUT, "vehicles", `${old}.glb`), { force: true });
console.log(`Generated ${buildings.length} buildings, 6 avatars, ${VEHICLES.length} vehicles — ${(total / 1024).toFixed(0)} KB total → ${path.relative(ROOT, OUT)}`);
