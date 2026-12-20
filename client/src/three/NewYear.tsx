import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { ROAD_IDS, TILE, footprintFor, type BuildingDefinitionDTO, type CityDTO } from "@empire/shared";
import { HALF, footprintCenter } from "./grid";
import { roadMasks } from "./Roads";
import { weather } from "./weather";
import { soundSources } from "../audio/sound";
import type { Emitter } from "./Life";

// ───────────────────────── Kyrgyz flag (drawn, no image files) ─────────────────────────
let flagTex: THREE.CanvasTexture | null = null;
/** Red field, golden sun with 40 rays and the tunduk of a yurt in the middle. */
export function kyrgyzFlagTexture(): THREE.CanvasTexture | null {
  if (flagTex || typeof document === "undefined") return flagTex;
  const W = 500, H = 300, c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d")!;
  const RED = "#e8112d", GOLD = "#ffef00";
  g.fillStyle = RED; g.fillRect(0, 0, W, H);
  const cx = W / 2, cy = H / 2, R = H * 0.38, r0 = H * 0.2;
  g.fillStyle = GOLD;
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2, w = (Math.PI * 2) / 40 / 2.2;
    g.beginPath(); g.moveTo(cx + Math.cos(a - w) * r0, cy + Math.sin(a - w) * r0); g.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); g.lineTo(cx + Math.cos(a + w) * r0, cy + Math.sin(a + w) * r0); g.fill();
  }
  g.beginPath(); g.arc(cx, cy, H * 0.21, 0, Math.PI * 2); g.fill();
  g.fillStyle = RED; g.beginPath(); g.arc(cx, cy, H * 0.165, 0, Math.PI * 2); g.fill();
  g.fillStyle = GOLD; g.beginPath(); g.arc(cx, cy, H * 0.14, 0, Math.PI * 2); g.fill();
  // tunduk: two sets of three crossing lines
  g.save(); g.beginPath(); g.arc(cx, cy, H * 0.14, 0, Math.PI * 2); g.clip();
  g.strokeStyle = RED; g.lineWidth = H * 0.022;
  for (const s of [-1, 1]) for (const k of [-1, 0, 1]) {
    g.beginPath();
    const off = k * H * 0.05;
    g.moveTo(cx - H * 0.16, cy + off * s); g.quadraticCurveTo(cx, cy + off * s - s * H * 0.06 * (k === 0 ? 0 : 1), cx + H * 0.16, cy + off * s);
    g.stroke();
  }
  for (const k of [-1, 0, 1]) { g.beginPath(); g.moveTo(cx + k * H * 0.05, cy - H * 0.16); g.quadraticCurveTo(cx + k * H * 0.05 - k * H * 0.03, cy, cx + k * H * 0.05, cy + H * 0.16); g.stroke(); }
  g.restore();
  flagTex = new THREE.CanvasTexture(c);
  flagTex.colorSpace = THREE.SRGBColorSpace;
  flagTex.anisotropy = 4;
  return flagTex;
}

const flagTime = { value: 0 };
const flagWind = { value: 0.5 };
function flagMaterial() {
  const tex = kyrgyzFlagTexture();
  const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: new THREE.Color("#ffffff"), emissiveIntensity: 0.1, side: THREE.DoubleSide, roughness: 0.7 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uFlagT = flagTime; sh.uniforms.uFlagWind = flagWind;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uFlagT;\nuniform float uFlagWind;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        float fx = uv.x; // 0 at the pole, 1 at the free end
        float amp = (0.06 + uFlagWind * 0.12) * fx;
        transformed.z += sin(fx * 7.0 - uFlagT * (4.0 + uFlagWind * 4.0) + position.y * 2.0) * amp;
        transformed.y -= (1.0 - uFlagWind) * 0.12 * fx * fx;`);
  };
  return m;
}

/** A waving Kyrgyz flag on every big mall, business centre and tower (lit up at night). */
export function Flags({ emitters }: { emitters: Emitter[] }) {
  const flags = emitters.filter((e) => e.kind === "flag");
  const mat = useMemo(() => flagMaterial(), []);
  const geo = useMemo(() => new THREE.PlaneGeometry(1.0, 0.6, 24, 6).translate(0.5, 0, 0), []);
  const groups = useRef<(THREE.Group | null)[]>([]);
  useFrame(({ clock }) => {
    flagTime.value = clock.elapsedTime;
    flagWind.value = Math.min(1, weather.wind);
    // the flag turns with the wind; at night a spotlight lights it up
    mat.emissiveIntensity = 0.08 + weather.night * 0.55;
    for (const g of groups.current) if (g) g.rotation.y = -weather.windDir + Math.sin(clock.elapsedTime * 0.3) * 0.15;
  });
  if (!flags.length) return null;
  return (
    <>
      {flags.map((f, i) => (
        <group key={f.seed} position={f.pos} scale={1.7}>
          <mesh position={[0, 0.8, 0]} castShadow><cylinderGeometry args={[0.025, 0.03, 1.6, 8]} /><meshStandardMaterial color="#d9dde3" metalness={0.7} roughness={0.3} /></mesh>
          <mesh position={[0, 1.62, 0]}><sphereGeometry args={[0.05, 10, 8]} /><meshStandardMaterial color="#ffd166" metalness={0.8} roughness={0.25} /></mesh>
          <group ref={(o) => { groups.current[i] = o; }} position={[0, 1.27, 0]}><mesh geometry={geo} material={mat} /></group>
        </group>
      ))}
    </>
  );
}

// ───────────────────────── Ayaz Ata and Kar Kyz (Snegurochka) ─────────────────────────
export function AyazAta({ scale = 1, position, rotation = 0, wave = false }: { scale?: number; position: [number, number, number]; rotation?: number; wave?: boolean }) {
  const arm = useRef<THREE.Group>(null);
  useFrame(({ clock }) => { if (arm.current && wave) arm.current.rotation.z = 2.4 + Math.sin(clock.elapsedTime * 4) * 0.35; });
  return (
    <group position={position} rotation={[0, rotation, 0]} scale={scale}>
      <mesh position={[0, 0.45, 0]} castShadow><coneGeometry args={[0.3, 0.9, 14]} /><meshStandardMaterial color="#c1121f" roughness={0.6} /></mesh>
      <mesh position={[0, 0.05, 0]}><cylinderGeometry args={[0.31, 0.31, 0.08, 14]} /><meshStandardMaterial color="#f8f9fa" /></mesh>
      <mesh position={[0, 0.95, 0]}><sphereGeometry args={[0.15, 14, 12]} /><meshStandardMaterial color="#f1c27d" /></mesh>
      <mesh position={[0, 0.82, 0.1]} rotation={[Math.PI, 0, 0]}><coneGeometry args={[0.13, 0.35, 12]} /><meshStandardMaterial color="#ffffff" roughness={1} /></mesh>
      <mesh position={[0, 1.08, 0]}><cylinderGeometry args={[0.12, 0.16, 0.16, 14]} /><meshStandardMaterial color="#c1121f" /></mesh>
      <mesh position={[0, 1.02, 0]}><torusGeometry args={[0.16, 0.035, 8, 16]} /><meshStandardMaterial color="#ffffff" /></mesh>
      <mesh position={[0.28, 0.6, 0.05]}><cylinderGeometry args={[0.02, 0.02, 1.2, 6]} /><meshStandardMaterial color="#adb5bd" metalness={0.6} /></mesh>
      <mesh position={[0.28, 1.22, 0.05]}><icosahedronGeometry args={[0.06, 0]} /><meshStandardMaterial color="#a2d2ff" emissive="#a2d2ff" emissiveIntensity={0.8} /></mesh>
      <group ref={arm} position={[-0.2, 0.72, 0]} rotation={[0, 0, wave ? 2.4 : 0.3]}><mesh position={[0, -0.18, 0]}><boxGeometry args={[0.08, 0.36, 0.08]} /><meshStandardMaterial color="#c1121f" /></mesh></group>
      <mesh position={[0.35, 0.18, -0.15]}><boxGeometry args={[0.3, 0.3, 0.3]} /><meshStandardMaterial color="#e63946" /></mesh>
    </group>
  );
}
export function KarKyz({ scale = 1, position, rotation = 0 }: { scale?: number; position: [number, number, number]; rotation?: number }) {
  return (
    <group position={position} rotation={[0, rotation, 0]} scale={scale}>
      <mesh position={[0, 0.4, 0]} castShadow><coneGeometry args={[0.24, 0.8, 14]} /><meshStandardMaterial color="#48cae4" roughness={0.5} /></mesh>
      <mesh position={[0, 0.04, 0]}><cylinderGeometry args={[0.25, 0.25, 0.06, 14]} /><meshStandardMaterial color="#ffffff" /></mesh>
      <mesh position={[0, 0.88, 0]}><sphereGeometry args={[0.12, 14, 12]} /><meshStandardMaterial color="#ffdbac" /></mesh>
      <mesh position={[0, 1.0, -0.02]}><cylinderGeometry args={[0.13, 0.11, 0.12, 14, 1, true, -Math.PI / 2, Math.PI]} /><meshStandardMaterial color="#caf0f8" emissive="#90e0ef" emissiveIntensity={0.4} side={THREE.DoubleSide} /></mesh>
      <mesh position={[0, 0.62, -0.1]} rotation={[0.2, 0, 0]}><boxGeometry args={[0.06, 0.5, 0.04]} /><meshStandardMaterial color="#d4a373" /></mesh>
    </group>
  );
}

// ───────────────────────── Decorated firs in parks and squares ─────────────────────────
const BULBS = ["#ff3b30", "#ffcc00", "#34c759", "#0a84ff", "#ff2d92", "#ffffff"].map((c) => new THREE.Color(c));
const PARK_IDS = ["small_park", "large_park", "playground", "botanical_garden", "recreation_center", "fountain"];

export function NewYearCity({ city, defs, high }: { city: CityDTO; defs: Map<string, BuildingDefinitionDTO>; high: boolean }) {
  const spots = useMemo(() => {
    const out: { x: number; z: number; big: boolean }[] = [];
    for (const b of city.buildings) {
      if (!PARK_IDS.includes(b.definitionId)) continue;
      const d = defs.get(b.definitionId);
      if (!d) continue;
      const [w, dd] = footprintFor(d.footprintW, d.footprintD, b.rotation);
      const c = footprintCenter(b.x, b.z, w, dd);
      out.push({ x: c.x + w * 0.55, z: c.z + dd * 0.55, big: w * dd >= 6 });
    }
    return out.slice(0, high ? 24 : 10);
  }, [city.buildings, defs, high]);
  const per = 10;
  const bulbs = useRef<THREE.InstancedMesh>(null);
  const placed = useRef(0);
  useFrame(({ clock }) => {
    const m = bulbs.current;
    if (!m) return;
    if (placed.current !== spots.length) {
      placed.current = spots.length;
      const mx = new THREE.Matrix4();
      spots.forEach((s, i) => { for (let k = 0; k < per; k++) { const lv = Math.floor(k / 4), a = k * 2.4, r = 0.42 - lv * 0.12; mx.makeTranslation(s.x + Math.cos(a) * r, 0.5 + lv * 0.45, s.z + Math.sin(a) * r); m.setMatrixAt(i * per + k, mx); } });
      m.instanceMatrix.needsUpdate = true;
    }
    const step = Math.floor(clock.elapsedTime * 2.5);
    const glow = 0.45 + weather.night * 0.8;
    for (let i = 0; i < spots.length * per; i++) m.setColorAt(i, BULBS[(i + step) % BULBS.length].clone().multiplyScalar(glow));
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });
  if (!spots.length) return null;
  return (
    <>
      {spots.map((s, i) => (
        <group key={i} position={[s.x, 0, s.z]}>
          <mesh position={[0, 0.15, 0]}><cylinderGeometry args={[0.06, 0.08, 0.3, 8]} /><meshStandardMaterial color="#6b4a32" /></mesh>
          {[0, 1, 2].map((k) => <mesh key={k} position={[0, 0.5 + k * 0.42, 0]} castShadow><coneGeometry args={[0.55 - k * 0.14, 0.65, 10]} /><meshStandardMaterial color="#1f6f3a" roughness={0.8} /></mesh>)}
          <mesh position={[0, 1.55, 0]}><octahedronGeometry args={[0.1]} /><meshStandardMaterial color="#ffd60a" emissive="#ffb703" emissiveIntensity={1.2} /></mesh>
          {s.big && <><AyazAta position={[0.9, 0, 0.2]} rotation={-0.4} scale={0.9} wave /><KarKyz position={[-0.8, 0, 0.3]} rotation={0.4} scale={0.85} /></>}
        </group>
      ))}
      <instancedMesh key={spots.length} ref={bulbs} args={[undefined, undefined, spots.length * per]} frustumCulled={false}><sphereGeometry args={[0.045, 8, 6]} /><meshBasicMaterial toneMapped={false} /></instancedMesh>
    </>
  );
}

// ───────────────────────── New Year caravan: three decorated KAMAZ trucks ─────────────────────────
const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
const GAP = 2.7; // distance between the trucks along the road

function Kamaz({ cab, children }: { cab: string; children?: React.ReactNode }) {
  return (
    <group>
      {/* cab (front = +z) */}
      <mesh position={[0, 0.55, 0.85]} castShadow><boxGeometry args={[0.8, 0.62, 0.55]} /><meshStandardMaterial color={cab} roughness={0.4} metalness={0.3} /></mesh>
      <mesh position={[0, 0.66, 1.13]}><boxGeometry args={[0.7, 0.26, 0.02]} /><meshStandardMaterial color="#1b263b" roughness={0.1} metalness={0.6} /></mesh>
      {[-0.28, 0.28].map((x) => <mesh key={x} position={[x, 0.34, 1.13]}><boxGeometry args={[0.12, 0.07, 0.02]} /><meshStandardMaterial name="headlightNY" color="#fff8dc" emissive="#fff3c4" emissiveIntensity={1.2} /></mesh>)}
      {/* platform */}
      <mesh position={[0, 0.3, -0.35]}><boxGeometry args={[0.82, 0.12, 1.75]} /><meshStandardMaterial color="#ced4da" /></mesh>
      <mesh position={[0, 0.2, 0.25]}><boxGeometry args={[0.6, 0.1, 2.6]} /><meshStandardMaterial color="#212529" /></mesh>
      {[0.85, -0.05, -0.85].map((z) => [-0.36, 0.36].map((x) => <mesh key={`${x}${z}`} position={[x, 0.16, z]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.16, 0.16, 0.12, 12]} /><meshStandardMaterial color="#111" /></mesh>))}
      {children}
    </group>
  );
}

/** Three trucks with garlands, the first one carrying a giant Ayaz Ata, driving the city's roads with music. */
export function Caravan({ city }: { city: CityDTO }) {
  const net = useMemo(() => {
    const tiles = city.buildings.filter((b) => ROAD_IDS.includes(b.definitionId)).map((b) => ({ x: b.x, z: b.z }));
    return { tiles, masks: roadMasks(tiles) };
  }, [city.buildings]);
  const trucks = useRef<(THREE.Group | null)[]>([]);
  const garland = useRef<THREE.InstancedMesh>(null);
  const st = useRef<{ path: THREE.Vector3[]; dist: number[]; s: number; tile: { x: number; z: number }; dir: number } | null>(null);
  const PER = 14;
  const local = useMemo(() => Array.from({ length: PER }, (_, k) => { const side = k < PER / 2 ? -1 : 1, j = k % (PER / 2); return new THREE.Vector3(side * 0.42, 0.42, 0.45 - j * 0.24); }), []);

  const centre = (t: { x: number; z: number }) => new THREE.Vector3((t.x + 0.5) * TILE - HALF, 0.06, (t.z + 0.5) * TILE - HALF);
  const pushNext = (s: NonNullable<typeof st.current>) => {
    const m = net.masks.get(`${s.tile.x},${s.tile.z}`) ?? 0;
    const back = (s.dir + 2) % 4;
    const opts = [0, 1, 2, 3].filter((d) => m & (1 << d) && d !== back);
    const d = opts.length ? opts[Math.floor(Math.random() * opts.length)] : back;
    s.tile = { x: s.tile.x + DIRS[d][0], z: s.tile.z + DIRS[d][1] };
    s.dir = d;
    // keep to the right-hand lane
    const right = new THREE.Vector3(-DIRS[d][1], 0, DIRS[d][0]).multiplyScalar(0.45);
    const p = centre(s.tile).add(right);
    const last = s.path[s.path.length - 1];
    s.path.push(p); s.dist.push(s.dist[s.dist.length - 1] + p.distanceTo(last));
  };
  const at = (s: NonNullable<typeof st.current>, d: number, out: THREE.Vector3) => {
    let i = s.dist.findIndex((x) => x >= d);
    if (i <= 0) { out.copy(s.path[0]); return 0; }
    const k = (d - s.dist[i - 1]) / Math.max(1e-6, s.dist[i] - s.dist[i - 1]);
    out.lerpVectors(s.path[i - 1], s.path[i], k);
    return Math.atan2(s.path[i].x - s.path[i - 1].x, s.path[i].z - s.path[i - 1].z);
  };

  const tmp = useMemo(() => ({ p: new THREE.Vector3(), m: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), o: new THREE.Vector3(1, 1, 1), v: new THREE.Vector3() }), []);
  const yaws = useRef([0, 0, 0]);
  useFrame(({ clock }, dtRaw) => {
    if (net.tiles.length < 6) return;
    const dt = Math.min(dtRaw, 0.1);
    if (!st.current) {
      const t0 = net.tiles[Math.floor(Math.random() * net.tiles.length)];
      const s = { path: [centre(t0)], dist: [0], s: GAP * 2 + 0.1, tile: t0, dir: 0 };
      for (let i = 0; i < 8; i++) pushNext(s);
      st.current = s;
    }
    const s = st.current;
    s.s += dt * 1.15;
    while (s.dist[s.dist.length - 1] < s.s + 4) pushNext(s);
    // forget the road far behind the last truck
    while (s.dist.length > 3 && s.dist[1] < s.s - GAP * 3 - 2) { s.path.shift(); s.dist.shift(); }
    for (let i = 0; i < 3; i++) {
      const g = trucks.current[i];
      if (!g) continue;
      const yaw = at(s, s.s - i * GAP, g.position);
      const diff = Math.atan2(Math.sin(yaw - yaws.current[i]), Math.cos(yaw - yaws.current[i]));
      yaws.current[i] += diff * Math.min(1, dt * 5);
      g.rotation.y = yaws.current[i];
      if (i === 0) soundSources.music = g.position;
    }
    // blinking garlands along the platforms
    const gm = garland.current;
    if (gm) {
      const step = Math.floor(clock.elapsedTime * 4);
      let k = 0;
      for (let i = 0; i < 3; i++) {
        const g = trucks.current[i];
        if (!g) continue;
        tmp.q.setFromEuler(tmp.e.set(0, g.rotation.y, 0));
        for (let j = 0; j < PER; j++, k++) {
          tmp.v.copy(local[j]).applyQuaternion(tmp.q).add(g.position);
          gm.setMatrixAt(k, tmp.m.compose(tmp.v, tmp.q, tmp.o));
          gm.setColorAt(k, BULBS[(j + step + i) % BULBS.length].clone().multiplyScalar(0.6 + weather.night * 0.8));
        }
      }
      gm.instanceMatrix.needsUpdate = true;
      if (gm.instanceColor) gm.instanceColor.needsUpdate = true;
    }
  });
  if (net.tiles.length < 6) return null;
  return (
    <group>
      <group ref={(o) => { trucks.current[0] = o; }} scale={0.85}>
        <Kamaz cab="#e63946"><AyazAta position={[0, 0.36, -0.35]} scale={1.35} wave /></Kamaz>
      </group>
      <group ref={(o) => { trucks.current[1] = o; }} scale={0.85}>
        <Kamaz cab="#1d70b8">
          <group position={[0, 0.36, -0.35]}>
            {[0, 1, 2].map((k) => <mesh key={k} position={[0, 0.3 + k * 0.35, 0]}><coneGeometry args={[0.4 - k * 0.1, 0.55, 10]} /><meshStandardMaterial color="#1f6f3a" /></mesh>)}
            <mesh position={[0, 1.25, 0]}><octahedronGeometry args={[0.1]} /><meshStandardMaterial color="#ffd60a" emissive="#ffb703" emissiveIntensity={1.5} /></mesh>
          </group>
        </Kamaz>
      </group>
      <group ref={(o) => { trucks.current[2] = o; }} scale={0.85}>
        <Kamaz cab="#f4a261">
          <KarKyz position={[0, 0.36, -0.1]} scale={1.1} />
          {[["#e63946", -0.25, -0.75], ["#2a9d8f", 0.25, -0.75], ["#ffb703", 0, -0.95]].map(([c, x, z], i) => <mesh key={i} position={[x as number, 0.52, z as number]}><boxGeometry args={[0.26, 0.26, 0.26]} /><meshStandardMaterial color={c as string} /></mesh>)}
        </Kamaz>
      </group>
      <instancedMesh ref={garland} args={[undefined, undefined, PER * 3]} frustumCulled={false}><sphereGeometry args={[0.04, 6, 5]} /><meshBasicMaterial toneMapped={false} /></instancedMesh>
    </group>
  );
}
