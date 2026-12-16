import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { TILE } from "@empire/shared";
import { HALF } from "./grid";

export interface RoadTile { x: number; z: number }

const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const; // N E S W

/** Neighbour bitmask for each road tile (N=1, E=2, S=4, W=8). */
export function roadMasks(tiles: RoadTile[]): Map<string, number> {
  const set = new Set(tiles.map((t) => `${t.x},${t.z}`));
  const out = new Map<string, number>();
  for (const t of tiles) {
    let m = 0;
    DIRS.forEach(([dx, dz], i) => { if (set.has(`${t.x + dx},${t.z + dz}`)) m |= 1 << i; });
    out.set(`${t.x},${t.z}`, m);
  }
  return out;
}

function Instanced({ matrices, color, geometry, roughness = 0.9, receive = true, onClick }: { matrices: THREE.Matrix4[]; color: string; geometry: THREE.BufferGeometry; roughness?: number; receive?: boolean; onClick?: (index: number) => void }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    matrices.forEach((mx, i) => m.setMatrixAt(i, mx));
    m.count = matrices.length;
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
  }, [matrices]);
  if (!matrices.length) return null;
  return (
    <instancedMesh key={matrices.length} ref={ref} args={[geometry, undefined, matrices.length]} receiveShadow={receive}
      onClick={onClick ? (e) => { if (e.instanceId !== undefined) { e.stopPropagation(); onClick(e.instanceId); } } : undefined}>
      <meshStandardMaterial color={color} roughness={roughness} />
    </instancedMesh>
  );
}

/**
 * Auto-tiling road network: each tile looks at its neighbours and gets asphalt,
 * sidewalks on unconnected sides, lane dashes on straights and zebra crossings at junctions.
 */
export function Roads({ tiles, onTileClick }: { tiles: RoadTile[]; onTileClick?: (t: RoadTile) => void }) {
  const geo = useMemo(() => ({
    asphalt: new THREE.BoxGeometry(TILE, 0.06, TILE),
    walk: new THREE.BoxGeometry(TILE, 0.12, 0.32),
    dash: new THREE.BoxGeometry(0.1, 0.07, 0.55),
    zebra: new THREE.BoxGeometry(0.16, 0.07, 0.6),
  }), []);

  const { asphalt, walks, dashes, zebras } = useMemo(() => {
    const masks = roadMasks(tiles);
    const asphalt: THREE.Matrix4[] = [], walks: THREE.Matrix4[] = [], dashes: THREE.Matrix4[] = [], zebras: THREE.Matrix4[] = [];
    const q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
    for (const t of tiles) {
      const cx = (t.x + 0.5) * TILE - HALF, cz = (t.z + 0.5) * TILE - HALF;
      const m = masks.get(`${t.x},${t.z}`) ?? 0;
      asphalt.push(new THREE.Matrix4().compose(new THREE.Vector3(cx, 0.03, cz), q, one));
      DIRS.forEach(([dx, dz], i) => {
        if (m & (1 << i)) return; // connected: no sidewalk on this side
        const rot = i % 2 === 0 ? 0 : Math.PI / 2;
        walks.push(new THREE.Matrix4().compose(new THREE.Vector3(cx + dx * (TILE / 2 - 0.16), 0.06, cz + dz * (TILE / 2 - 0.16)), new THREE.Quaternion().setFromAxisAngle(up, rot), one));
      });
      const ns = (m & 1 || m & 4) && !(m & 2) && !(m & 8);
      const ew = (m & 2 || m & 8) && !(m & 1) && !(m & 4);
      const degree = [1, 2, 4, 8].filter((b) => m & b).length;
      if (ns) dashes.push(new THREE.Matrix4().compose(new THREE.Vector3(cx, 0.04, cz), q, one));
      else if (ew) dashes.push(new THREE.Matrix4().compose(new THREE.Vector3(cx, 0.04, cz), new THREE.Quaternion().setFromAxisAngle(up, Math.PI / 2), one));
      else if (degree >= 3) {
        DIRS.forEach(([dx, dz], i) => {
          if (!(m & (1 << i))) return;
          for (let k = -2; k <= 2; k++) {
            const along = k * 0.3;
            const pos = i % 2 === 0 ? new THREE.Vector3(cx + along, 0.04, cz + dz * 0.62) : new THREE.Vector3(cx + dx * 0.62, 0.04, cz + along);
            zebras.push(new THREE.Matrix4().compose(pos, new THREE.Quaternion().setFromAxisAngle(up, i % 2 === 0 ? 0 : Math.PI / 2), new THREE.Vector3(1, 1, 0.55)));
          }
        });
      }
    }
    return { asphalt, walks, dashes, zebras };
  }, [tiles]);

  return (
    <group>
      <Instanced matrices={asphalt} color="#3b3f46" geometry={geo.asphalt} onClick={onTileClick ? (i) => onTileClick(tiles[i]) : undefined} />
      <Instanced matrices={walks} color="#c9c4b8" geometry={geo.walk} />
      <Instanced matrices={dashes} color="#f1f1e6" geometry={geo.dash} roughness={0.6} />
      <Instanced matrices={zebras} color="#f5f5f0" geometry={geo.zebra} roughness={0.6} />
    </group>
  );
}
