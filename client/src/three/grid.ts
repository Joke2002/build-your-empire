import * as THREE from "three";
import { GRID_SIZE, TILE, footprintFor } from "@empire/shared";

export const HALF = (GRID_SIZE * TILE) / 2;

/** World-space centre of a footprint whose top-left tile is (x, z). */
export function footprintCenter(x: number, z: number, w: number, d: number): THREE.Vector3 {
  return new THREE.Vector3((x + w / 2) * TILE - HALF, 0, (z + d / 2) * TILE - HALF);
}

export function tileFromWorld(p: THREE.Vector3): { x: number; z: number } {
  return { x: Math.floor((p.x + HALF) / TILE), z: Math.floor((p.z + HALF) / TILE) };
}

/** Top-left tile for a footprint centred under the pointer. */
export function anchorFromPointer(p: THREE.Vector3, w: number, d: number): { x: number; z: number } {
  return { x: Math.round((p.x + HALF) / TILE - w / 2), z: Math.round((p.z + HALF) / TILE - d / 2) };
}

export function buildingMatrix(x: number, z: number, rotation: number, fw: number, fd: number, level = 1): THREE.Matrix4 {
  const [w, d] = footprintFor(fw, fd, rotation);
  const c = footprintCenter(x, z, w, d);
  const s = 1 + 0.07 * (level - 1);
  return new THREE.Matrix4().compose(c, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -rotation * (Math.PI / 2)), new THREE.Vector3(1, s, 1));
}

// ───────────────────────── Natural ground around the city ─────────────────────────
const RIVER_Z = HALF + 18;
function h2(x: number, y: number) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = h2(xi, yi), b = h2(xi + 1, yi), c = h2(xi, yi + 1), d = h2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** Procedural fBm noise 0..1 (smooth rolling shapes). */
export function fbm(x: number, z: number, oct = 5) {
  let v = 0, amp = 0.5, f = 1, sum = 0;
  for (let i = 0; i < oct; i++) { v += amp * vnoise(x * f, z * f); sum += amp; amp *= 0.5; f *= 2.03; }
  return v / sum;
}
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/**
 * Ground height: the city, the Ala-Too square and the riverside stay flat (buildings sit on a
 * level grid); further out the land rolls into hills made of procedural noise; the river is a bed.
 */
export function terrainHeight(x: number, z: number): number {
  const dx = Math.max(0, Math.abs(x) - (HALF + 8));
  const dz = Math.max(0, -z - (HALF + 22), z - (HALF + 32));
  const out = Math.hypot(dx, dz);
  const hills = (fbm(x * 0.018, z * 0.018) - 0.35) * 14 + (fbm(x * 0.07 + 7, z * 0.07 - 3, 3) - 0.5) * 1.6;
  let y = Math.max(-0.2, hills) * smooth(0, 45, out);
  const r = Math.abs(z - RIVER_Z);
  y *= smooth(9, 18, r);                       // banks flatten towards the river
  if (r < 7.5) y = -0.55 * smooth(7.5, 5, r);   // river bed under the water
  return y;
}
