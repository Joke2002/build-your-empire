import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { footprintFor, type BuildingDefinitionDTO, type CityDTO } from "@empire/shared";
import { footprintCenter } from "./grid";
import { weather } from "./weather";
import type { Emitter } from "./Life";

const seeded = (seed: number) => { let s = seed % 2147483647 || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
type Area = { x0: number; z0: number; x1: number; z1: number };

function areaOf(b: CityDTO["buildings"][number], d: BuildingDefinitionDTO, inset = 0.5): Area {
  const [w, dd] = footprintFor(d.footprintW, d.footprintD, b.rotation);
  const c = footprintCenter(b.x, b.z, w, dd);
  return { x0: c.x - w + inset, z0: c.z - dd + inset, x1: c.x + w - inset, z1: c.z + dd - inset };
}

const DOG_PLACES = ["small_park", "large_park", "playground", "botanical_garden"];
const PIGEON_PLACES = ["fountain", "bazaar", "small_park", "large_park"];

/** Dogs in parks, pigeons that peck on plazas and fly up together, and the horse at the yurt. */
export function Animals({ city, defs, emitters, high }: { city: CityDTO; defs: Map<string, BuildingDefinitionDTO>; emitters: Emitter[]; high: boolean }) {
  const horses = emitters.filter((e) => e.kind === "horse");
  return (
    <>
      <Dogs city={city} defs={defs} max={high ? 10 : 5} />
      <Pigeons city={city} defs={defs} max={high ? 60 : 28} />
      {horses.map((h) => <Horse key={h.seed} at={h.pos} yaw={h.yaw ?? 0} seed={h.seed} />)}
    </>
  );
}

// ───────── Dogs ─────────
interface Dog { area: Area; x: number; z: number; tx: number; tz: number; wait: number; yaw: number; speed: number; color: string; s: number }
const DOG_COLORS = ["#8d5a2b", "#e8d3a7", "#2b2b2b", "#c48a4a", "#f4f1ea"];

function Dogs({ city, defs, max }: { city: CityDTO; defs: Map<string, BuildingDefinitionDTO>; max: number }) {
  const dogs = useMemo(() => {
    const r = seeded(city.buildings.length * 29 + 3);
    const out: Dog[] = [];
    for (const b of city.buildings) {
      const d = defs.get(b.definitionId);
      if (!d || !DOG_PLACES.includes(b.definitionId) || out.length >= max) continue;
      const area = areaOf(b, d);
      const n = b.definitionId === "large_park" ? 2 : 1;
      for (let i = 0; i < n && out.length < max; i++) {
        const x = area.x0 + r() * (area.x1 - area.x0), z = area.z0 + r() * (area.z1 - area.z0);
        out.push({ area, x, z, tx: x, tz: z, wait: r() * 3, yaw: r() * 6, speed: 0.9 + r() * 0.9, color: DOG_COLORS[Math.floor(r() * DOG_COLORS.length)], s: 0.8 + r() * 0.4 });
      }
    }
    return out;
  }, [city.buildings, defs, max]);
  const refs = useRef<(THREE.Group | null)[]>([]);
  useFrame(({ clock }, dtRaw) => {
    const dt = Math.min(dtRaw, 0.1), t = clock.elapsedTime;
    dogs.forEach((g, i) => {
      const obj = refs.current[i];
      if (!obj) return;
      const dx = g.tx - g.x, dz = g.tz - g.z, dist = Math.hypot(dx, dz);
      let moving = false;
      if (g.wait > 0) g.wait -= dt;
      else if (dist < 0.08) { // pick the next spot to run to, then sniff around a bit
        g.tx = g.area.x0 + Math.random() * (g.area.x1 - g.area.x0);
        g.tz = g.area.z0 + Math.random() * (g.area.z1 - g.area.z0);
        g.wait = Math.random() < 0.4 ? 1 + Math.random() * 3 : 0;
      } else {
        const step = Math.min(dist, g.speed * dt);
        g.x += (dx / dist) * step; g.z += (dz / dist) * step;
        const want = Math.atan2(dx, dz);
        g.yaw += Math.atan2(Math.sin(want - g.yaw), Math.cos(want - g.yaw)) * Math.min(1, dt * 8);
        moving = true;
      }
      obj.position.set(g.x, 0.06 + (moving ? Math.abs(Math.sin(t * 14 + i)) * 0.03 : 0), g.z);
      obj.rotation.y = g.yaw;
      const [legs, tail, head] = [obj.getObjectByName("legs"), obj.getObjectByName("tail"), obj.getObjectByName("head")];
      legs?.children.forEach((l, k) => { l.rotation.x = moving ? Math.sin(t * 14 + (k % 2 ? Math.PI : 0) + (k > 1 ? Math.PI : 0)) * 0.6 : 0; });
      if (tail) tail.rotation.y = Math.sin(t * (moving ? 18 : 9)) * 0.6;
      if (head) head.rotation.x = moving ? 0 : 0.35 + Math.sin(t * 2 + i) * 0.15; // sniffing
    });
  });
  return (
    <>
      {dogs.map((g, i) => (
        <group key={i} ref={(o) => { refs.current[i] = o; }} scale={g.s * 0.5}>
          <mesh position={[0, 0.32, 0]} castShadow><boxGeometry args={[0.22, 0.2, 0.5]} /><meshStandardMaterial color={g.color} roughness={0.9} /></mesh>
          <group name="head" position={[0, 0.42, 0.27]}>
            <mesh position={[0, 0.03, 0.06]}><boxGeometry args={[0.18, 0.17, 0.2]} /><meshStandardMaterial color={g.color} /></mesh>
            <mesh position={[0, -0.01, 0.18]}><boxGeometry args={[0.1, 0.08, 0.1]} /><meshStandardMaterial color="#3a2a20" /></mesh>
            {[-0.07, 0.07].map((x) => <mesh key={x} position={[x, 0.13, 0.03]}><boxGeometry args={[0.04, 0.08, 0.05]} /><meshStandardMaterial color="#3a2a20" /></mesh>)}
          </group>
          <group name="tail" position={[0, 0.4, -0.25]}><mesh position={[0, 0.06, -0.06]} rotation={[0.8, 0, 0]}><boxGeometry args={[0.04, 0.04, 0.18]} /><meshStandardMaterial color={g.color} /></mesh></group>
          <group name="legs">
            {[[-0.07, 0.17], [0.07, 0.17], [-0.07, -0.17], [0.07, -0.17]].map(([x, z], k) => (
              <group key={k} position={[x, 0.24, z]}><mesh position={[0, -0.1, 0]}><boxGeometry args={[0.05, 0.2, 0.05]} /><meshStandardMaterial color={g.color} /></mesh></group>
            ))}
          </group>
        </group>
      ))}
    </>
  );
}

// ───────── Pigeons ─────────
interface Flock { area: Area; first: number; count: number; air: number; cooldown: number; cx: number; cz: number }
interface Bird { x: number; z: number; yaw: number; ph: number }

function Pigeons({ city, defs, max }: { city: CityDTO; defs: Map<string, BuildingDefinitionDTO>; max: number }) {
  const { flocks, birds } = useMemo(() => {
    const r = seeded(city.buildings.length * 31 + 11);
    const flocks: Flock[] = [], birds: Bird[] = [];
    for (const b of city.buildings) {
      const d = defs.get(b.definitionId);
      if (!d || !PIGEON_PLACES.includes(b.definitionId) || birds.length >= max) continue;
      const area = areaOf(b, d, 0.3);
      const count = Math.min(max - birds.length, b.definitionId === "bazaar" || b.definitionId === "fountain" ? 8 : 5);
      flocks.push({ area, first: birds.length, count, air: 0, cooldown: 5 + r() * 25, cx: (area.x0 + area.x1) / 2, cz: (area.z0 + area.z1) / 2 });
      for (let i = 0; i < count; i++) birds.push({ x: area.x0 + r() * (area.x1 - area.x0), z: area.z0 + r() * (area.z1 - area.z0), yaw: r() * 6, ph: r() * 6 });
    }
    return { flocks, birds };
  }, [city.buildings, defs, max]);
  const mesh = useRef<THREE.InstancedMesh>(null), wings = useRef<THREE.InstancedMesh>(null);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), p: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1) }), []);
  useFrame(({ clock }, dtRaw) => {
    const dt = Math.min(dtRaw, 0.1), t = clock.elapsedTime;
    if (!mesh.current || !wings.current) return;
    const night = weather.night > 0.6;
    for (const f of flocks) {
      if (f.air > 0) f.air -= dt;
      else if ((f.cooldown -= dt) <= 0) { f.air = 6 + Math.random() * 3; f.cooldown = 15 + Math.random() * 30; } // something scared them
      for (let i = f.first; i < f.first + f.count; i++) {
        const b = birds[i];
        let y = 0.08, flap = 0, pitch = 0;
        if (f.air > 0 && !night) {
          const k = i - f.first, rise = Math.min(1, (6 - Math.abs(f.air - 4.5)) / 1.5);
          const a = t * 0.9 + k * 0.7, rad = 2 + (k % 3) * 0.6;
          const tx = f.cx + Math.cos(a) * rad, tz = f.cz + Math.sin(a) * rad;
          const ty = 0.08 + Math.max(0, Math.min(1, rise)) * (4 + (k % 4) * 0.5);
          b.yaw = Math.atan2(tx - b.x, tz - b.z);
          b.x += (tx - b.x) * Math.min(1, dt * 2); b.z += (tz - b.z) * Math.min(1, dt * 2);
          y = ty; flap = Math.sin(t * 22 + b.ph) * 0.9;
          if (f.air < 1.2) { b.x += (f.area.x0 + ((k * 0.37) % 1) * (f.area.x1 - f.area.x0) - b.x) * Math.min(1, dt * 3); b.z += (f.area.z0 + ((k * 0.61) % 1) * (f.area.z1 - f.area.z0) - b.z) * Math.min(1, dt * 3); }
        } else {
          // walking and pecking
          if (Math.sin(t * 0.7 + b.ph) > 0.6) { b.x += Math.sin(b.yaw) * dt * 0.15; b.z += Math.cos(b.yaw) * dt * 0.15; }
          if (Math.random() < dt * 0.4) b.yaw += (Math.random() - 0.5) * 2;
          b.x = Math.min(f.area.x1, Math.max(f.area.x0, b.x)); b.z = Math.min(f.area.z1, Math.max(f.area.z0, b.z));
          pitch = Math.max(0, Math.sin(t * 6 + b.ph * 3)) * 0.7;
        }
        tmp.q.setFromEuler(tmp.e.set(pitch, b.yaw, 0));
        mesh.current.setMatrixAt(i, tmp.m.compose(tmp.p.set(b.x, y, b.z), tmp.q, tmp.s));
        tmp.q.setFromEuler(tmp.e.set(pitch, b.yaw, flap));
        wings.current.setMatrixAt(i, tmp.m.compose(tmp.p.set(b.x, y + 0.04, b.z), tmp.q, tmp.s));
      }
    }
    mesh.current.instanceMatrix.needsUpdate = true; wings.current.instanceMatrix.needsUpdate = true;
  });
  if (!birds.length) return null;
  return (
    <>
      <instancedMesh key={`p${birds.length}`} ref={mesh} args={[undefined, undefined, birds.length]} frustumCulled={false}>
        <boxGeometry args={[0.09, 0.08, 0.17]} /><meshStandardMaterial color="#8e97a3" roughness={0.8} />
      </instancedMesh>
      <instancedMesh key={`w${birds.length}`} ref={wings} args={[undefined, undefined, birds.length]} frustumCulled={false}>
        <boxGeometry args={[0.3, 0.015, 0.09]} /><meshStandardMaterial color="#6c7480" />
      </instancedMesh>
    </>
  );
}

// ───────── Horse at the yurt ─────────
function Horse({ at, yaw, seed }: { at: THREE.Vector3; yaw: number; seed: number }) {
  const neck = useRef<THREE.Group>(null), tail = useRef<THREE.Group>(null), leg = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime + seed;
    // grazes: head goes down to the grass, comes up to look around
    const graze = (Math.sin(t * 0.35) + 1) / 2;
    if (neck.current) { neck.current.rotation.x = 0.2 + graze * 1.0 + Math.sin(t * 3) * 0.04 * graze; neck.current.rotation.y = Math.sin(t * 0.5) * 0.25 * (1 - graze); }
    if (tail.current) { tail.current.rotation.z = Math.sin(t * 2.3) * 0.4; tail.current.rotation.x = 0.3 + Math.sin(t * 1.7) * 0.1; }
    if (leg.current) leg.current.rotation.x = Math.max(0, Math.sin(t * 0.9)) > 0.97 ? -0.5 : 0; // stamps a hoof now and then
  });
  const brown = "#7a4a2a", dark = "#2e1c12";
  return (
    <group position={at} rotation={[0, yaw + Math.PI / 2, 0]} scale={0.55}>
      <mesh position={[0, 0.95, 0]} castShadow><boxGeometry args={[0.38, 0.4, 1.0]} /><meshStandardMaterial color={brown} roughness={0.8} /></mesh>
      {[[-0.13, 0.38], [0.13, 0.38], [-0.13, -0.38]].map(([x, z], k) => (
        <mesh key={k} position={[x, 0.4, z]}><boxGeometry args={[0.1, 0.8, 0.1]} /><meshStandardMaterial color={brown} /></mesh>
      ))}
      <group ref={leg} position={[0.13, 0.8, -0.38]}><mesh position={[0, -0.4, 0]}><boxGeometry args={[0.1, 0.8, 0.1]} /><meshStandardMaterial color={brown} /></mesh></group>
      <group ref={neck} position={[0, 1.1, 0.45]}>
        <mesh position={[0, 0.22, 0.12]} rotation={[-0.5, 0, 0]}><boxGeometry args={[0.2, 0.5, 0.22]} /><meshStandardMaterial color={brown} /></mesh>
        <mesh position={[0, 0.4, 0.36]}><boxGeometry args={[0.18, 0.18, 0.4]} /><meshStandardMaterial color={brown} /></mesh>
        <mesh position={[0, 0.42, 0.08]}><boxGeometry args={[0.05, 0.3, 0.28]} /><meshStandardMaterial color={dark} /></mesh>
      </group>
      <group ref={tail} position={[0, 1.08, -0.5]}><mesh position={[0, -0.22, -0.05]}><boxGeometry args={[0.07, 0.45, 0.07]} /><meshStandardMaterial color={dark} /></mesh></group>
    </group>
  );
}
