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
