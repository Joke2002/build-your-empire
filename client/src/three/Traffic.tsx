import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { TILE } from "@empire/shared";
import { HALF } from "./grid";
import type { RoadTile } from "./Roads";

const CAR_MODELS = ["/assets/vehicles/car_red.glb", "/assets/vehicles/car_blue.glb", "/assets/vehicles/car_white.glb", "/assets/vehicles/car_green.glb", "/assets/vehicles/bus.glb"];
const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

interface Agent { x: number; z: number; nx: number; nz: number; t: number; speed: number; dir: number }

function makeAgents(tiles: RoadTile[], n: number, seed: number): Agent[] {
  if (tiles.length < 2) return [];
  const out: Agent[] = [];
  for (let i = 0; i < n; i++) {
    const t = tiles[(i * 7919 + seed) % tiles.length];
    out.push({ x: t.x, z: t.z, nx: t.x, nz: t.z, t: 1, speed: 0.6 + ((i * 37) % 10) / 25, dir: i % 4 });
  }
  return out;
}

function step(a: Agent, set: Set<string>) {
  a.x = a.nx; a.z = a.nz;
  const options = DIRS.map(([dx, dz], i) => ({ i, x: a.x + dx, z: a.z + dz })).filter((o) => set.has(`${o.x},${o.z}`));
  const forward = options.filter((o) => o.i !== (a.dir + 2) % 4);
  const pool = forward.length ? forward : options;
  if (!pool.length) return;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  a.nx = pick.x; a.nz = pick.z; a.dir = pick.i; a.t = 0;
}

/** Cars and buses driving along the road network (right-hand traffic). */
export function Traffic({ tiles, count }: { tiles: RoadTile[]; count: number }) {
  const gltfs = useGLTF(CAR_MODELS);
  const set = useMemo(() => new Set(tiles.map((t) => `${t.x},${t.z}`)), [tiles]);
  const agents = useMemo(() => makeAgents(tiles, Math.min(count, Math.floor(tiles.length / 3)), tiles.length), [tiles, count]);
  const refs = useRef<(THREE.Group | null)[]>([]);
  const scenes = useMemo(() => agents.map((_, i) => gltfs[i % gltfs.length].scene.clone()), [agents, gltfs]);

  useFrame((_, dt) => {
    agents.forEach((a, i) => {
      a.t += dt * a.speed;
      if (a.t >= 1) step(a, set);
      const g = refs.current[i];
      if (!g) return;
      const k = Math.min(1, a.t);
      const [dx, dz] = DIRS[a.dir];
      // Offset to the right-hand lane.
      const ox = -dz * 0.45, oz = dx * 0.45;
      g.position.set(((a.x + (a.nx - a.x) * k) + 0.5) * TILE - HALF + ox, 0.07, ((a.z + (a.nz - a.z) * k) + 0.5) * TILE - HALF + oz);
      const target = Math.atan2(dx, dz);
      g.rotation.y += Math.atan2(Math.sin(target - g.rotation.y), Math.cos(target - g.rotation.y)) * Math.min(1, dt * 10);
    });
  });

  return <group>{scenes.map((s, i) => <primitive key={i} object={s} ref={(r: THREE.Group) => { refs.current[i] = r; }} scale={0.9} />)}</group>;
}

/** Pedestrians strolling on sidewalks (simple instanced figures). */
export function Pedestrians({ tiles, count }: { tiles: RoadTile[]; count: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const headRef = useRef<THREE.InstancedMesh>(null);
  const set = useMemo(() => new Set(tiles.map((t) => `${t.x},${t.z}`)), [tiles]);
  const agents = useMemo(() => makeAgents(tiles, Math.min(count, Math.floor(tiles.length / 2)), tiles.length * 3).map((a) => ({ ...a, speed: 0.18 + a.speed * 0.1, side: Math.random() > 0.5 ? 1 : -1 })), [tiles, count]);
  const colors = useMemo(() => agents.map((_, i) => new THREE.Color(["#e76f51", "#2a9d8f", "#e9c46a", "#457b9d", "#8338ec", "#f4a261"][i % 6])), [agents]);
  const m = useMemo(() => new THREE.Matrix4(), []);
  useFrame((state, dt) => {
    const body = ref.current, head = headRef.current;
    if (!body || !head) return;
    agents.forEach((a, i) => {
      a.t += dt * a.speed;
      if (a.t >= 1) step(a, set);
      const k = Math.min(1, a.t);
      const [dx, dz] = DIRS[a.dir];
      const ox = -dz * 0.82 * a.side, oz = dx * 0.82 * a.side;
      const bob = Math.abs(Math.sin(state.clock.elapsedTime * 8 + i)) * 0.03;
      const x = ((a.x + (a.nx - a.x) * k) + 0.5) * TILE - HALF + ox, z = ((a.z + (a.nz - a.z) * k) + 0.5) * TILE - HALF + oz;
      m.makeTranslation(x, 0.32 + bob, z); body.setMatrixAt(i, m);
      m.makeTranslation(x, 0.58 + bob, z); head.setMatrixAt(i, m);
      body.setColorAt(i, colors[i]);
    });
    body.instanceMatrix.needsUpdate = true; head.instanceMatrix.needsUpdate = true;
    if (body.instanceColor) body.instanceColor.needsUpdate = true;
  });
  if (!agents.length) return null;
  return (
    <group>
      <instancedMesh key={`b${agents.length}`} ref={ref} args={[undefined, undefined, agents.length]} castShadow>
        <capsuleGeometry args={[0.08, 0.3, 3, 8]} />
        <meshStandardMaterial roughness={0.8} />
      </instancedMesh>
      <instancedMesh key={`h${agents.length}`} ref={headRef} args={[undefined, undefined, agents.length]}>
        <sphereGeometry args={[0.07, 10, 8]} />
        <meshStandardMaterial color="#e0ac69" roughness={0.7} />
      </instancedMesh>
    </group>
  );
}
