import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { ROAD_IDS, TILE, type CityDTO } from "@empire/shared";
import { HALF } from "./grid";
import { roadMasks } from "./Roads";
import { lightPoolMaterial } from "./Traffic";
import { weather } from "./weather";
import { popSound } from "../audio/sound";
import { AyazAta, KarKyz } from "./NewYear";

const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

// ───────────────────────── Holidays ─────────────────────────
export type Holiday = "newyear" | "nooruz" | null;
/** New Year: 15 Dec – 10 Jan; Nooruz: 15–25 March. `?holiday=newyear|nooruz|none` overrides (demos). */
export function holidayNow(d = new Date()): Holiday {
  const q = typeof location !== "undefined" ? new URLSearchParams(location.search).get("holiday") : null;
  if (q === "newyear" || q === "nooruz") return q;
  if (q === "none") return null;
  const m = d.getMonth(), day = d.getDate();
  if ((m === 11 && day >= 15) || (m === 0 && day <= 10)) return "newyear";
  if (m === 2 && day >= 15 && day <= 25) return "nooruz";
  return null;
}

// ───────────────────────── Street lights ─────────────────────────
const BULB_DAY = new THREE.Color("#5b6168"), BULB_NIGHT = new THREE.Color("#fff3c8");
const GARLAND = ["#ff3b30", "#ffcc00", "#34c759", "#0a84ff", "#ff2d92"].map((c) => new THREE.Color(c));

/**
 * A lamp post on every other road tile, on the side with a sidewalk. Lamps and the light pools
 * they throw on the road switch on at dusk and off at sunrise. During holidays the posts carry
 * blinking garlands.
 */
export function StreetLights({ city, high }: { city: CityDTO; high: boolean }) {
  const lamps = useMemo(() => {
    const tiles = city.buildings.filter((b) => ROAD_IDS.includes(b.definitionId)).map((b) => ({ x: b.x, z: b.z }));
    const masks = roadMasks(tiles);
    const out: { px: number; pz: number; hx: number; hz: number; yaw: number }[] = [];
    for (const t of tiles) {
      if ((t.x + t.z) % 2) continue;
      const m = masks.get(`${t.x},${t.z}`) ?? 0;
      const side = [0, 1, 2, 3].find((d) => !(m & (1 << d)));
      if (side === undefined) continue; // junction: no free corner
      const cx = (t.x + 0.5) * TILE - HALF, cz = (t.z + 0.5) * TILE - HALF;
      const [dx, dz] = DIRS[side];
      out.push({ px: cx + dx * 0.88, pz: cz + dz * 0.88, hx: cx + dx * 0.45, hz: cz + dz * 0.45, yaw: Math.atan2(-dx, -dz) });
    }
    return out.slice(0, high ? 400 : 160);
  }, [city.buildings, high]);
  const holiday = useMemo(() => holidayNow(), []);
  const pole = useRef<THREE.InstancedMesh>(null), head = useRef<THREE.InstancedMesh>(null), bulb = useRef<THREE.InstancedMesh>(null), pools = useRef<THREE.InstancedMesh>(null), garland = useRef<THREE.InstancedMesh>(null);
  const poolMat = useMemo(() => lightPoolMaterial("#ffdc8a"), []);
  const PER = 5; // garland bulbs per post

  useEffect(() => {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
    lamps.forEach((l, i) => {
      q.setFromEuler(e.set(0, l.yaw, 0));
      pole.current?.setMatrixAt(i, m.compose(v.set(l.px, 1.0, l.pz), q, one));
      head.current?.setMatrixAt(i, m.compose(v.set((l.px + l.hx) / 2, 1.98, (l.pz + l.hz) / 2), q, one));
      bulb.current?.setMatrixAt(i, m.compose(v.set(l.hx, 1.93, l.hz), q, one));
      pools.current?.setMatrixAt(i, m.compose(v.set(l.hx, 0.075, l.hz), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)), one));
      for (let k = 0; k < PER; k++) {
        const a = k * 1.9;
        garland.current?.setMatrixAt(i * PER + k, m.compose(v.set(l.px + Math.cos(a) * 0.07, 0.35 + k * 0.32, l.pz + Math.sin(a) * 0.07), q, one));
      }
    });
    for (const r of [pole, head, bulb, pools, garland]) if (r.current) { r.current.instanceMatrix.needsUpdate = true; r.current.computeBoundingSphere(); }
  }, [lamps]);

  const lastOn = useRef(-1);
  useFrame(({ clock }) => {
    const on = weather.outage ? 0 : Math.min(1, Math.max(weather.night, weather.precip * 0.5) * 1.4);
    poolMat.opacity = on * 0.6;
    if (pools.current) pools.current.visible = on > 0.03;
    const key = Math.round(on * 20);
    if (key !== lastOn.current && bulb.current) {
      lastOn.current = key;
      const c = BULB_DAY.clone().lerp(BULB_NIGHT, on);
      for (let i = 0; i < lamps.length; i++) bulb.current.setColorAt(i, c);
      if (bulb.current.instanceColor) bulb.current.instanceColor.needsUpdate = true;
    }
    if (holiday && garland.current) {
      const step = Math.floor(clock.elapsedTime * 2);
      for (let i = 0; i < lamps.length * PER; i++) garland.current.setColorAt(i, GARLAND[(i + step) % GARLAND.length].clone().multiplyScalar(0.35 + 0.65 * Math.max(on, 0.25)));
      if (garland.current.instanceColor) garland.current.instanceColor.needsUpdate = true;
    }
  });

  if (!lamps.length) return null;
  const n = lamps.length;
  return (
    <group>
      <instancedMesh key={`sp${n}`} ref={pole} args={[undefined, undefined, n]} castShadow><cylinderGeometry args={[0.035, 0.05, 2.0, 6]} /><meshStandardMaterial color="#3d434b" roughness={0.5} metalness={0.5} /></instancedMesh>
      <instancedMesh key={`sh${n}`} ref={head} args={[undefined, undefined, n]}><boxGeometry args={[0.08, 0.06, 0.5]} /><meshStandardMaterial color="#3d434b" /></instancedMesh>
      <instancedMesh key={`sb${n}`} ref={bulb} args={[undefined, undefined, n]}><boxGeometry args={[0.16, 0.05, 0.12]} /><meshBasicMaterial toneMapped={false} /></instancedMesh>
      <instancedMesh key={`pl${n}`} ref={pools} args={[undefined, undefined, n]} material={poolMat}><planeGeometry args={[2.3, 2.3]} /></instancedMesh>
      {holiday && <instancedMesh key={`g${n}`} ref={garland} args={[undefined, undefined, n * PER]}><sphereGeometry args={[0.045, 8, 6]} /><meshBasicMaterial toneMapped={false} /></instancedMesh>}
    </group>
  );
}

const sparkTex = (() => {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas"); c.width = c.height = 32;
  const g = c.getContext("2d")!; const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.35, "rgba(255,255,255,0.8)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
})();

// ───────────────────────── Fireworks, New Year tree, Nooruz flags ─────────────────────────
interface Rocket { x: number; z: number; top: number; start: number; color: THREE.Color; burst: boolean }

export function Festive({ high }: { high: boolean }) {
  const holiday = useMemo(() => holidayNow(), []);
  const PER = high ? 90 : 50, MAX = 6;
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX * (PER + 1) * 3), 3));
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(MAX * (PER + 1) * 3), 3));
    return g;
  }, [PER]);
  const dirs = useMemo(() => Array.from({ length: PER }, () => new THREE.Vector3().randomDirection().multiplyScalar(0.7 + Math.random() * 0.3)), [PER]);
  const rockets = useRef<Rocket[]>([]);
  const nextLaunch = useRef(0);
  const ornaments = useRef<THREE.InstancedMesh>(null);
  const star = useRef<THREE.MeshStandardMaterial>(null);

  useFrame(({ clock }) => {
    if (!holiday) return;
    const t = clock.elapsedTime;
    const pos = geo.attributes.position.array as Float32Array, col = geo.attributes.color.array as Float32Array;
    if (weather.night > 0.5 && weather.precip < 0.5 && t > nextLaunch.current) {
      nextLaunch.current = t + 0.8 + Math.random() * 1.4;
      if (rockets.current.length < MAX) rockets.current.push({ x: (Math.random() - 0.5) * 70, z: (Math.random() - 0.5) * 70 - 10, top: 22 + Math.random() * 12, start: t, color: new THREE.Color().setHSL(Math.random(), 1, 0.6), burst: false });
    }
    rockets.current = rockets.current.filter((r) => t - r.start < 4.2);
    for (let k = 0; k < MAX; k++) {
      const r = rockets.current[k];
      const base = k * (PER + 1);
      if (!r) { for (let i = 0; i <= PER; i++) { col[(base + i) * 3] = col[(base + i) * 3 + 1] = col[(base + i) * 3 + 2] = 0; } continue; }
      const age = t - r.start;
      if (age < 1.3) { // rising rocket
        pos.set([r.x, (age / 1.3) * r.top, r.z], base * 3); col.set([1, 0.85, 0.5], base * 3);
        for (let i = 1; i <= PER; i++) col.set([0, 0, 0], (base + i) * 3);
      } else {
        if (!r.burst) { r.burst = true; popSound(new THREE.Vector3(r.x, r.top, r.z)); }
        const a = age - 1.3, fade = Math.max(0, 1 - a / 2.9);
        col.set([0, 0, 0], base * 3);
        for (let i = 1; i <= PER; i++) {
          const d = dirs[i - 1];
          pos.set([r.x + d.x * a * 7, r.top + d.y * a * 7 - 2.2 * a * a, r.z + d.z * a * 7], (base + i) * 3);
          col.set([r.color.r * fade, r.color.g * fade, r.color.b * fade], (base + i) * 3);
        }
      }
    }
    geo.attributes.position.needsUpdate = true; geo.attributes.color.needsUpdate = true;
    // blinking tree ornaments and star
    if (ornaments.current) {
      const step = Math.floor(t * 1.5);
      for (let i = 0; i < 24; i++) ornaments.current.setColorAt(i, GARLAND[(i + step) % GARLAND.length]);
      if (ornaments.current.instanceColor) ornaments.current.instanceColor.needsUpdate = true;
    }
    if (star.current) star.current.emissiveIntensity = 0.8 + Math.sin(t * 3) * 0.4 + weather.night * 1.5;
  });

  const ornamentMatrices = useMemo(() => Array.from({ length: 24 }, (_, i) => {
    const level = Math.floor(i / 8), a = (i % 8) * (Math.PI / 4) + level * 0.4, r = 1.7 - level * 0.5;
    return new THREE.Matrix4().makeTranslation(Math.cos(a) * r, 1.0 + level * 1.4, Math.sin(a) * r);
  }), []);
  useEffect(() => { ornamentMatrices.forEach((m, i) => ornaments.current?.setMatrixAt(i, m)); if (ornaments.current) ornaments.current.instanceMatrix.needsUpdate = true; }, [ornamentMatrices, holiday]);

  if (!holiday) return null;
  const treePos: [number, number, number] = [15, 0, -HALF - 9];
  return (
    <group>
      <points geometry={geo} frustumCulled={false}>
        <pointsMaterial size={0.7} map={sparkTex} alphaTest={0.01} vertexColors transparent blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </points>
      {holiday === "newyear" ? (
        <group position={treePos}>
          <mesh position={[0, 0.4, 0]}><cylinderGeometry args={[0.25, 0.3, 0.8, 10]} /><meshStandardMaterial color="#6b4a32" /></mesh>
          {[0, 1, 2, 3].map((i) => (
            <mesh key={i} position={[0, 1.4 + i * 1.25, 0]} castShadow><coneGeometry args={[2.3 - i * 0.5, 2.0, 12]} /><meshStandardMaterial name="leaf" color="#1f6f3a" roughness={0.8} /></mesh>
          ))}
          <mesh position={[0, 6.4, 0]}><octahedronGeometry args={[0.45]} /><meshStandardMaterial ref={star} color="#ffd60a" emissive="#ffb703" emissiveIntensity={1} /></mesh>
          <instancedMesh ref={ornaments} args={[undefined, undefined, 24]}><sphereGeometry args={[0.16, 10, 8]} /><meshBasicMaterial toneMapped={false} /></instancedMesh>
          <AyazAta position={[2.6, 0, 1.2]} rotation={-0.5} scale={1.4} wave />
          <KarKyz position={[-2.5, 0, 1.3]} rotation={0.5} scale={1.3} />
          {[[-1.2, 0.8], [1.1, 1.0], [0.2, 1.5]].map(([x, z], i) => (
            <mesh key={i} position={[x, 0.25, z]}><boxGeometry args={[0.5, 0.5, 0.5]} /><meshStandardMaterial color={["#e63946", "#457b9d", "#ffb703"][i]} /></mesh>
          ))}
        </group>
      ) : (
        <group position={treePos}>
          {/* Nooruz: festive flags on tall poles */}
          {[-3, 0, 3].map((x, i) => (
            <group key={i} position={[x, 0, 0]}>
              <mesh position={[0, 2.5, 0]}><cylinderGeometry args={[0.05, 0.06, 5, 8]} /><meshStandardMaterial color="#adb5bd" metalness={0.6} /></mesh>
              <mesh position={[0.55, 4.5, 0]}><boxGeometry args={[1.0, 0.6, 0.02]} /><meshStandardMaterial color={["#e8112d", "#2a9d8f", "#ffd60a"][i]} /></mesh>
            </group>
          ))}
        </group>
      )}
    </group>
  );
}
