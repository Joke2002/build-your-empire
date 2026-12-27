import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { footprintFor, type BuildingDefinitionDTO, type CityDTO } from "@empire/shared";
import { HALF, buildingMatrix, footprintCenter } from "./grid";
import { weather } from "./weather";
import { LEAF_SSS_CODE, LEAF_SSS_UNIFORMS, foliageLight } from "./surfaces";
import { soundSources } from "../audio/sound";
import { Animals } from "./Animals";
import { Festive, StreetLights, holidayNow } from "./NightAndHolidays";
import { Construction, Mountains } from "./Scenery";
import { Depots } from "./Depots";
import { Caravan, Flags, NewYearCity } from "./NewYear";

// Buildings whose models contain animated markers (chimneys, fountain jets).
const MARKER_DEFS = ["fountain", "power_plant", "small_factory", "manufacturing_plant", "industrial_complex", "electronics_factory", "robotics_factory", "robotics_laboratory", "cozy_cottage", "yurt", "hospital", "clinic", "police_station", "fire_station", "shopping_center", "office_building", "business_center", "commercial_tower"];
type MarkerKind = "smoke" | "steam" | "chimney" | "jet" | "horse" | "depot" | "flag";
export interface Emitter { kind: MarkerKind; pos: THREE.Vector3; seed: number; yaw?: number; sub?: string }

const seeded = (seed: number) => { let s = seed % 2147483647 || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };

/** Finds smoke/steam/jet markers in the placed buildings' models and in the group monument. */
function useEmitters(city: CityDTO, defs: Map<string, BuildingDefinitionDTO>, landmark: string | null | undefined, landmarkMatrix: THREE.Matrix4): Emitter[] {
  const placed = city.buildings.filter((b) => MARKER_DEFS.includes(b.definitionId) && defs.has(b.definitionId));
  const urls = [...new Set(placed.map((b) => defs.get(b.definitionId)!.assetPath))];
  if (landmark) urls.push(landmark);
  const gltfs = useGLTF(urls.length ? urls : ["/assets/buildings/fountain.glb"]);
  return useMemo(() => {
    const byUrl = new Map<string, { kind: MarkerKind; p: THREE.Vector3; sub?: string }[]>();
    urls.forEach((u, i) => {
      const list: { kind: MarkerKind; p: THREE.Vector3; sub?: string }[] = [];
      gltfs[i]?.scene.traverse((o) => {
        const k = o.name.split("_")[0] as MarkerKind;
        if (["smoke", "steam", "chimney", "jet", "horse", "depot", "flag"].includes(k)) list.push({ kind: k, p: o.position.clone(), sub: k === "depot" ? o.name.split("_")[1] : undefined });
      });
      byUrl.set(u, list);
    });
    const out: Emitter[] = [];
    let seed = 1;
    for (const b of placed) {
      const d = defs.get(b.definitionId)!;
      const m = buildingMatrix(b.x, b.z, b.rotation, d.footprintW, d.footprintD, b.level);
      for (const mk of byUrl.get(d.assetPath) ?? []) out.push({ kind: mk.kind, pos: mk.p.clone().applyMatrix4(m), seed: seed++, yaw: -b.rotation * Math.PI / 2, sub: mk.sub });
    }
    if (landmark) for (const mk of byUrl.get(landmark) ?? []) out.push({ kind: mk.kind, pos: mk.p.clone().applyMatrix4(landmarkMatrix), seed: seed++ });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gltfs, city.buildings, landmark]);
}

// ───────────────────────── Wind: swaying trees ─────────────────────────
const swayUniforms = { uTime: { value: 0 }, uWind: { value: 0.4 } };
const SWAY_MATERIALS = new Set(["leaf", "leaf2"]);

function patchSway(m: THREE.Material) {
  if (m.userData.sway) return;
  m.userData.sway = true;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = swayUniforms.uTime;
    shader.uniforms.uWind = swayUniforms.uWind;
    shader.vertexShader = "uniform float uTime;\nuniform float uWind;\n" + shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
      vec4 swayOrigin = vec4(0.0, 0.0, 0.0, 1.0);
      #ifdef USE_INSTANCING
        swayOrigin = instanceMatrix * swayOrigin;
      #endif
      swayOrigin = modelMatrix * swayOrigin;
      float swayH = clamp(transformed.y + 0.3, 0.0, 3.0);
      float swayPh = uTime * 1.7 + swayOrigin.x * 0.31 + swayOrigin.z * 0.23 + transformed.y * 0.9;
      transformed.x += sin(swayPh) * 0.05 * swayH * uWind;
      transformed.z += cos(swayPh * 0.83) * 0.035 * swayH * uWind;`);
    // sunlight shining through the leaves (subsurface scattering, faked)
    shader.uniforms.uSunDirV = foliageLight.sunDir;
    shader.uniforms.uSunCol = foliageLight.sunColor;
    shader.uniforms.uSSS = foliageLight.amount;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + LEAF_SSS_UNIFORMS)
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n" + LEAF_SSS_CODE);
  };
  m.customProgramCacheKey = () => "sway-sss";
  m.needsUpdate = true;
}

function WindSway() {
  const { scene } = useThree();
  useEffect(() => {
    const scan = () => scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const m of (Array.isArray(mesh.material) ? mesh.material : [mesh.material])) if (m && SWAY_MATERIALS.has(m.name)) patchSway(m);
    });
    scan();
    const id = setInterval(scan, 2500);
    return () => clearInterval(id);
  }, [scene]);
  useFrame(({ clock, camera }) => {
    swayUniforms.uTime.value = clock.elapsedTime;
    // sun direction in view space for the leaf translucency
    foliageLight.sunDir.value.copy(weather.sunDir).transformDirection(camera.matrixWorldInverse);
    foliageLight.amount.value = (1 - weather.night) * (1 - weather.precip * 0.6);
    swayUniforms.uWind.value = THREE.MathUtils.lerp(swayUniforms.uWind.value, weather.wind, 0.02);
  });
  return null;
}

// ───────────────────────── Fountain water ─────────────────────────
function Jets({ emitters, perJet }: { emitters: Emitter[]; perJet: number }) {
  const jets = emitters.filter((e) => e.kind === "jet");
  const n = jets.length * perJet;
  const geo = useMemo(() => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(Math.max(1, n) * 3), 3)); return g; }, [n]);
  const params = useMemo(() => { const r = seeded(n + 3); return Array.from({ length: n }, () => ({ a: r() * Math.PI * 2, out: 0.25 + r() * 0.35, up: 2.4 + r() * 0.8, ph: r() })); }, [n]);
  useFrame(({ clock }) => {
    const arr = geo.attributes.position.array as Float32Array;
    const t = clock.elapsedTime;
    for (let j = 0; j < jets.length; j++) {
      const o = jets[j].pos;
      for (let k = 0; k < perJet; k++) {
        const i = j * perJet + k, p = params[i];
        const life = ((t * 0.9 + p.ph) % 1) * 1.1;
        arr[i * 3] = o.x + Math.cos(p.a) * p.out * life;
        arr[i * 3 + 1] = Math.max(o.y - 0.6, o.y + p.up * life - 4.9 * life * life * 0.9);
        arr[i * 3 + 2] = o.z + Math.sin(p.a) * p.out * life;
      }
    }
    geo.attributes.position.needsUpdate = true;
  });
  if (!n) return null;
  return <points geometry={geo} frustumCulled={false}><pointsMaterial color="#d8efff" size={0.09} sizeAttenuation transparent opacity={0.85} depthWrite={false} /></points>;
}

// ───────────────────────── Smoke, steam and chimneys ─────────────────────────
const PUFF: Record<Exclude<MarkerKind, "jet" | "horse" | "depot" | "flag">, { life: number; size: number; rise: number; color: string }> = {
  smoke: { life: 5, size: 0.42, rise: 0.9, color: "#6a6e73" },
  steam: { life: 4, size: 0.55, rise: 1.1, color: "#f4f6f8" },
  chimney: { life: 3.2, size: 0.28, rise: 0.6, color: "#a7a9ac" },
};

/** Short-lived dust clouds where a building was just placed. */
export interface Burst { pos: THREE.Vector3; start: number; w: number; d: number }

function Smoke({ emitters, perEmitter, bursts }: { emitters: Emitter[]; perEmitter: number; bursts: React.MutableRefObject<Burst[]> }) {
  const src = emitters.filter((e) => e.kind === "smoke" || e.kind === "steam" || e.kind === "chimney");
  const BURST_PUFFS = 14, MAX_BURSTS = 4;
  const n = src.length * perEmitter + BURST_PUFFS * MAX_BURSTS;
  const ref = useRef<THREE.InstancedMesh>(null);
  const colors = useMemo(() => src.map((e) => new THREE.Color(PUFF[e.kind as Exclude<MarkerKind, "jet" | "horse" | "depot" | "flag">].color)), [src]);
  const dust = useMemo(() => new THREE.Color("#c9b99a"), []);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), s: new THREE.Vector3(), p: new THREE.Vector3() }), []);
  useEffect(() => {
    const mesh = ref.current; if (!mesh) return;
    src.forEach((_, e) => { for (let k = 0; k < perEmitter; k++) mesh.setColorAt(e * perEmitter + k, colors[e]); });
    for (let i = src.length * perEmitter; i < n; i++) mesh.setColorAt(i, dust);
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [src, colors, perEmitter, n, dust]);
  useFrame(({ clock }) => {
    const mesh = ref.current; if (!mesh) return;
    const t = clock.elapsedTime, { m, q, s, p } = tmp;
    const wx = Math.cos(weather.windDir) * weather.wind, wz = Math.sin(weather.windDir) * weather.wind;
    src.forEach((e, ei) => {
      const cfg = PUFF[e.kind as Exclude<MarkerKind, "jet" | "horse" | "depot" | "flag">];
      for (let k = 0; k < perEmitter; k++) {
        const life = ((t + (k / perEmitter) * cfg.life + e.seed * 0.37) % cfg.life) / cfg.life; // 0..1
        const age = life * cfg.life;
        p.set(e.pos.x + wx * age * 0.35 + Math.sin(age * 1.3 + k) * 0.08, e.pos.y + age * cfg.rise, e.pos.z + wz * age * 0.35);
        const size = cfg.size * (0.35 + life * 1.4) * (life > 0.8 ? (1 - life) * 5 : 1);
        s.setScalar(Math.max(0.001, size));
        mesh.setMatrixAt(ei * perEmitter + k, m.compose(p, q, s));
      }
    });
    // construction dust
    const list = bursts.current.filter((b) => t - b.start < 1.6).slice(-MAX_BURSTS);
    bursts.current = list;
    for (let b = 0; b < MAX_BURSTS; b++) for (let k = 0; k < BURST_PUFFS; k++) {
      const i = src.length * perEmitter + b * BURST_PUFFS + k;
      const burst = list[b];
      if (!burst) { mesh.setMatrixAt(i, m.compose(p.set(0, -50, 0), q, s.setScalar(0.001))); continue; }
      const age = (t - burst.start) / 1.6, a = (k / BURST_PUFFS) * Math.PI * 2;
      p.set(burst.pos.x + Math.cos(a) * (0.6 + age * 1.8), 0.25 + age * 0.9 * ((k % 3) + 1) / 2, burst.pos.z + Math.sin(a) * (0.6 + age * 1.8));
      mesh.setMatrixAt(i, m.compose(p, q, s.setScalar(0.35 + age * 0.6 * (1 - age))));
    }
    mesh.instanceMatrix.needsUpdate = true;
  });
  if (!n) return null;
  return (
    <instancedMesh key={n} ref={ref} args={[undefined, undefined, n]} frustumCulled={false}>
      <icosahedronGeometry args={[1, 1]} />
      <meshStandardMaterial transparent opacity={0.45} depthWrite={false} roughness={1} />
    </instancedMesh>
  );
}

// ───────────────────────── Children playing ─────────────────────────
// kids = children playing; adults = grown-ups strolling in the same place (2–3 in every park)
const KID_PLACES: Record<string, { kids: number; ball: boolean; yard?: boolean; adult?: boolean; crowd?: boolean; adults?: number }> = {
  bazaar: { kids: 10, ball: false, adult: true, crowd: true },
  small_park: { kids: 2, ball: false, adults: 2 }, large_park: { kids: 4, ball: true, adults: 3 }, playground: { kids: 5, ball: false, adults: 1 },
  sports_ground: { kids: 7, ball: true, crowd: true }, botanical_garden: { kids: 1, ball: false, adults: 3 }, recreation_center: { kids: 3, ball: false, adults: 2 },
  elementary_school: { kids: 6, ball: true, yard: true }, high_school: { kids: 5, ball: true, yard: true }, sports_stadium: { kids: 10, ball: true, adult: true, crowd: true },
};
const KID_SHIRTS = ["#ff595e", "#ffca3a", "#8ac926", "#1982c4", "#6a4c93", "#ff924c", "#f15bb5", "#00bbf9"];
const SKIN = ["#f1c27d", "#e0ac69", "#c68642", "#ffdbac", "#8d5524"];
const HAIR = ["#2b1a10", "#4a3121", "#111111", "#a0522d", "#d4a373"];

interface Kid { area: { x0: number; z0: number; x1: number; z1: number }; x: number; z: number; tx: number; tz: number; wait: number; yaw: number; phase: number; jump: number; speed: number; adult?: boolean }
interface Ball { a: number; b: number; t: number; x: number; z: number; y: number }

function Kids({ city, defs, max }: { city: CityDTO; defs: Map<string, BuildingDefinitionDTO>; max: number }) {
  const { kids, balls } = useMemo(() => {
    const r = seeded(city.buildings.length * 17 + 5);
    const kids: Kid[] = [];
    const balls: Ball[] = [];
    const crowds: THREE.Vector3[] = [];
    const kidSpots: THREE.Vector3[] = [];
    // every place first gets a few people (so no park or schoolyard is ever empty), then the rest fill up to the cap
    const places: { place: (typeof KID_PLACES)[string]; area: Kid["area"]; idx: number[]; adults: number[] }[] = [];
    for (const b of city.buildings) {
      const place = KID_PLACES[b.definitionId];
      const d = defs.get(b.definitionId);
      if (!place || !d) continue;
      const [w, dd] = footprintFor(d.footprintW, d.footprintD, b.rotation);
      const c = footprintCenter(b.x, b.z, w, dd);
      let area = { x0: c.x - w + 0.5, z0: c.z - dd + 0.5, x1: c.x + w - 0.5, z1: c.z + dd - 0.5 };
      if (place.yard) {
        // schoolyard: the strip in front of the building (model front is local +z)
        const front = new THREE.Vector3(0, 0, d.footprintD - 0.6).applyAxisAngle(new THREE.Vector3(0, 1, 0), -b.rotation * Math.PI / 2);
        const fx = c.x + front.x, fz = c.z + front.z;
        const along = Math.abs(front.x) > Math.abs(front.z);
        area = along ? { x0: fx - 0.4, x1: fx + 0.4, z0: c.z - dd + 0.6, z1: c.z + dd - 0.6 } : { x0: c.x - w + 0.6, x1: c.x + w - 0.6, z0: fz - 0.4, z1: fz + 0.4 };
      }
      places.push({ place, area, idx: [], adults: [] });
      if (place.crowd) crowds.push(new THREE.Vector3(c.x, 0, c.z));
      else if (!place.adult) kidSpots.push(new THREE.Vector3((area.x0 + area.x1) / 2, 0, (area.z0 + area.z1) / 2));
    }
    const add = (pl: (typeof places)[number], adult: boolean) => {
      const { area } = pl;
      const x = area.x0 + r() * (area.x1 - area.x0), z = area.z0 + r() * (area.z1 - area.z0);
      (adult && !pl.place.adult ? pl.adults : pl.idx).push(kids.length);
      kids.push({ area, x, z, tx: x, tz: z, wait: r() * 2, yaw: r() * 6, phase: r() * 6, jump: 0, speed: adult ? 0.35 + r() * 0.4 : 0.7 + r() * 0.6, adult });
    };
    for (const pl of places) { // guaranteed share
      for (let i = 0; i < Math.min(pl.place.kids, 3) && kids.length < max; i++) add(pl, !!pl.place.adult);
      for (let i = 0; i < (pl.place.adults ?? 0) && kids.length < max; i++) add(pl, true);
    }
    for (const pl of places) // the rest, as far as the cap allows
      for (let i = Math.min(pl.place.kids, 3); i < pl.place.kids && kids.length < max; i++) add(pl, !!pl.place.adult);
    for (const pl of places) if (pl.place.ball && pl.idx.length >= 2) balls.push({ a: pl.idx[0], b: pl.idx[1], t: r(), x: 0, z: 0, y: 0 });
    soundSources.crowds = crowds;
    soundSources.kids = kidSpots;
    return { kids, balls };
  }, [city.buildings, defs, max]);

  const looks = useMemo(() => {
    const r = seeded(kids.length * 7 + 1);
    const pick = (a: string[]) => new THREE.Color(a[Math.floor(r() * a.length)]);
    return kids.map((k) => ({ skin: pick(SKIN), hair: pick(HAIR), shirt: pick(KID_SHIRTS), pants: pick(["#264653", "#2b2d42", "#e76f51", "#457b9d"]), s: k.adult ? 0.92 + r() * 0.14 : 0.55 + r() * 0.12 }));
  }, [kids]);

  const parts = { head: useRef<THREE.InstancedMesh>(null), hair: useRef<THREE.InstancedMesh>(null), torso: useRef<THREE.InstancedMesh>(null), armL: useRef<THREE.InstancedMesh>(null), armR: useRef<THREE.InstancedMesh>(null), legL: useRef<THREE.InstancedMesh>(null), legR: useRef<THREE.InstancedMesh>(null) };
  const ballRef = useRef<THREE.InstancedMesh>(null);
  const rnd = useMemo(() => seeded(99), []);
  const tmp = useMemo(() => ({ base: new THREE.Matrix4(), m: new THREE.Matrix4(), part: new THREE.Matrix4(), rot: new THREE.Matrix4(), q: new THREE.Quaternion(), up: new THREE.Vector3(0, 1, 0), v: new THREE.Vector3(), sv: new THREE.Vector3() }), []);

  useEffect(() => {
    looks.forEach((l, i) => {
      parts.head.current?.setColorAt(i, l.skin); parts.hair.current?.setColorAt(i, l.hair); parts.torso.current?.setColorAt(i, l.shirt);
      parts.armL.current?.setColorAt(i, l.shirt); parts.armR.current?.setColorAt(i, l.shirt); parts.legL.current?.setColorAt(i, l.pants); parts.legR.current?.setColorAt(i, l.pants);
    });
    for (const r of Object.values(parts)) if (r.current?.instanceColor) r.current.instanceColor.needsUpdate = true;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [looks]);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const { base, m, part, rot, q, up, v, sv } = tmp;
    // children go home at night and when it pours
    const away = weather.night > 0.55 || weather.precip > 0.6;
    kids.forEach((k, i) => {
      if (k.wait > 0) {
        k.wait -= dt;
        if (!k.adult && rnd() < dt * 0.8 && k.jump <= 0) k.jump = 0.45; // hop
      } else {
        const dx = k.tx - k.x, dz = k.tz - k.z, dist = Math.hypot(dx, dz);
        if (dist < 0.05) { k.wait = 0.4 + rnd() * 2.2; k.tx = k.area.x0 + rnd() * (k.area.x1 - k.area.x0); k.tz = k.area.z0 + rnd() * (k.area.z1 - k.area.z0); }
        else {
          const st = Math.min(dist, k.speed * dt);
          k.x += (dx / dist) * st; k.z += (dz / dist) * st;
          const target = Math.atan2(dx, dz);
          k.yaw += Math.atan2(Math.sin(target - k.yaw), Math.cos(target - k.yaw)) * Math.min(1, dt * 12);
          k.phase += dt * k.speed * 16;
        }
      }
      if (k.jump > 0) k.jump -= dt;
      const hop = k.jump > 0 ? Math.sin((1 - k.jump / 0.45) * Math.PI) * 0.18 : 0;
      const moving = k.wait > 0 ? 0 : 1;
      const swing = Math.sin(k.phase) * 0.8 * moving;
      const s = looks[i].s * (away ? 0.0001 : 1);
      base.compose(v.set(k.x, 0.1 + hop, k.z), q.setFromAxisAngle(up, k.yaw), sv.set(s, s, s));
      const set = (mesh: THREE.InstancedMesh | null, x: number, y: number, z: number, angle = 0, drop = 0) => {
        if (!mesh) return;
        m.copy(base).multiply(part.makeTranslation(x, y, z)).multiply(rot.makeRotationX(angle)).multiply(part.makeTranslation(0, -drop, 0));
        mesh.setMatrixAt(i, m);
      };
      set(parts.legL.current, -0.045, 0.33, 0, swing, 0.16); set(parts.legR.current, 0.045, 0.33, 0, -swing, 0.16);
      set(parts.torso.current, 0, 0.47, 0);
      set(parts.armL.current, -0.13, 0.58, 0, k.jump > 0 ? -2.6 : -swing, 0.12); set(parts.armR.current, 0.13, 0.58, 0, k.jump > 0 ? -2.6 : swing, 0.12);
      set(parts.head.current, 0, 0.72, 0, 0); set(parts.hair.current, 0, 0.75, -0.012);
    });
    for (const r of Object.values(parts)) if (r.current) r.current.instanceMatrix.needsUpdate = true;
    // balls fly between two children
    balls.forEach((b, i) => {
      b.t += dt * 0.9;
      if (b.t >= 1) { b.t = 0; [b.a, b.b] = [b.b, b.a]; }
      const A = kids[b.a], B = kids[b.b];
      b.x = A.x + (B.x - A.x) * b.t; b.z = A.z + (B.z - A.z) * b.t; b.y = 0.15 + Math.abs(Math.sin(b.t * Math.PI * 2)) * 0.45;
      ballRef.current?.setMatrixAt(i, m.compose(v.set(b.x, b.y, b.z), q.identity(), sv.setScalar(away ? 0.0001 : 1)));
    });
    if (ballRef.current) ballRef.current.instanceMatrix.needsUpdate = true;
  });

  if (!kids.length) return null;
  const n = kids.length;
  const mat = <meshStandardMaterial roughness={0.8} />;
  return (
    <group>
      <instancedMesh key={`kl${n}`} ref={parts.legL} args={[undefined, undefined, n]} frustumCulled={false}><boxGeometry args={[0.07, 0.32, 0.08]} />{mat}</instancedMesh>
      <instancedMesh key={`kr${n}`} ref={parts.legR} args={[undefined, undefined, n]} frustumCulled={false}><boxGeometry args={[0.07, 0.32, 0.08]} />{mat}</instancedMesh>
      <instancedMesh key={`kt${n}`} ref={parts.torso} args={[undefined, undefined, n]} castShadow frustumCulled={false}><boxGeometry args={[0.2, 0.27, 0.12]} />{mat}</instancedMesh>
      <instancedMesh key={`ka${n}`} ref={parts.armL} args={[undefined, undefined, n]} frustumCulled={false}><boxGeometry args={[0.055, 0.25, 0.06]} />{mat}</instancedMesh>
      <instancedMesh key={`kb${n}`} ref={parts.armR} args={[undefined, undefined, n]} frustumCulled={false}><boxGeometry args={[0.055, 0.25, 0.06]} />{mat}</instancedMesh>
      <instancedMesh key={`kh${n}`} ref={parts.head} args={[undefined, undefined, n]} frustumCulled={false}><sphereGeometry args={[0.085, 12, 10]} />{mat}</instancedMesh>
      <instancedMesh key={`kk${n}`} ref={parts.hair} args={[undefined, undefined, n]} frustumCulled={false}><sphereGeometry args={[0.088, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55]} />{mat}</instancedMesh>
      {balls.length > 0 && (
        <instancedMesh key={`bl${balls.length}`} ref={ballRef} args={[undefined, undefined, balls.length]} castShadow frustumCulled={false}>
          <sphereGeometry args={[0.055, 12, 10]} />
          <meshStandardMaterial color="#ffffff" roughness={0.5} />
        </instancedMesh>
      )}
    </group>
  );
}

// ───────────────────────── Rain, clouds, birds, boats ─────────────────────────
function Rain({ count }: { count: number }) {
  const { camera } = useThree();
  const ref = useRef<THREE.LineSegments>(null);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) { const x = (Math.random() - 0.5) * 90, y = Math.random() * 40, z = (Math.random() - 0.5) * 90; p.set([x, y, z, x, y - 0.6, z], i * 6); }
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    return g;
  }, [count]);
  const mat = useMemo(() => new THREE.LineBasicMaterial({ color: "#b9c9dc", transparent: true, opacity: 0, depthWrite: false }), []);
  useFrame((_, dt) => {
    const amount = weather.precip;
    mat.opacity = amount * 0.55;
    if (ref.current) { ref.current.visible = amount > 0.02; ref.current.position.set(Math.round(camera.position.x / 10) * 10, 0, Math.round(camera.position.z / 10) * 10 - 20); }
    if (amount <= 0.02) return;
    const a = geo.attributes.position.array as Float32Array;
    const wx = Math.cos(weather.windDir) * weather.wind * 0.25, wz = Math.sin(weather.windDir) * weather.wind * 0.25;
    for (let i = 0; i < count; i++) {
      let y = a[i * 6 + 1] - dt * 26;
      if (y < 0) y += 40;
      a[i * 6 + 1] = y; a[i * 6 + 4] = y - 0.6;
      a[i * 6 + 3] = a[i * 6] + wx; a[i * 6 + 5] = a[i * 6 + 2] + wz;
    }
    geo.attributes.position.needsUpdate = true;
  });
  return <lineSegments ref={ref} geometry={geo} material={mat} frustumCulled={false} />;
}

function Clouds({ count }: { count: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const mat = useRef<THREE.MeshStandardMaterial>(null);
  const blobs = useMemo(() => {
    const r = seeded(31);
    const out: { cx: number; cz: number; y: number; dx: number; dz: number; s: number; cloud: number }[] = [];
    for (let c = 0; c < count; c++) {
      const cx = (r() - 0.5) * 260, cz = (r() - 0.5) * 260, y = 42 + r() * 14;
      for (let k = 0; k < 5; k++) out.push({ cx, cz, y: y + r() * 2, dx: (r() - 0.5) * 9, dz: (r() - 0.5) * 5, s: 3 + r() * 3.5, cloud: c });
    }
    return out;
  }, [count]);
  const grey = useMemo(() => new THREE.Color(), []);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3() }), []);
  useFrame(({ clock }) => {
    const mesh = ref.current; if (!mesh) return;
    const t = clock.elapsedTime, { m, q, p, s } = tmp;
    const drift = t * (0.6 + weather.wind * 1.5);
    const shown = Math.ceil(count * (0.35 + 0.65 * weather.clouds));
    blobs.forEach((b, i) => {
      let x = b.cx + b.dx + Math.cos(weather.windDir) * drift; let z = b.cz + b.dz + Math.sin(weather.windDir) * drift;
      x = ((x + 150) % 300 + 300) % 300 - 150; z = ((z + 150) % 300 + 300) % 300 - 150;
      const visible = b.cloud < shown;
      mesh.setMatrixAt(i, m.compose(p.set(x, b.y, z), q, s.set(b.s * 1.6, b.s * 0.55, b.s).multiplyScalar(visible ? 1 + weather.clouds * 0.4 : 0.0001)));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mat.current) mat.current.color.copy(grey.set("#ffffff").lerp(new THREE.Color("#6b7280"), weather.clouds * weather.precip + weather.clouds * 0.25).multiplyScalar(1 - weather.night * 0.75));
  });
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, blobs.length]} frustumCulled={false}>
      <icosahedronGeometry args={[1, 2]} />
      <meshStandardMaterial ref={mat} roughness={1} transparent opacity={0.92} depthWrite={false} fog={false} />
    </instancedMesh>
  );
}

function Birds({ count }: { count: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    // a simple "V" (two wings) facing +z
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0.15, -0.5, 0.05, -0.1, 0, 0, -0.05, 0, 0, 0.15, 0, 0, -0.05, 0.5, 0.05, -0.1]), 3));
    g.computeVertexNormals();
    return g;
  }, []);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), p: new THREE.Vector3(), s: new THREE.Vector3() }), []);
  useFrame(({ clock }) => {
    const mesh = ref.current; if (!mesh) return;
    const t = clock.elapsedTime, { m, q, e, p, s } = tmp;
    const hide = weather.night > 0.6 || weather.precip > 0.5;
    for (let i = 0; i < count; i++) {
      const a = t * 0.12 + (i % 2 ? 0.03 : -0.03) * Math.floor(i / 2);
      const r = 34 + (i % 4) * 1.3;
      p.set(Math.cos(a) * r - Math.floor(i / 2) * 0.9 * Math.sin(a), 24 + Math.sin(t * 0.7 + i) * 0.8, Math.sin(a) * r + Math.floor(i / 2) * 0.9 * Math.cos(a));
      e.set(0, -a, 0); q.setFromEuler(e);
      const flap = 0.6 + Math.abs(Math.sin(t * 9 + i)) * 0.7;
      mesh.setMatrixAt(i, m.compose(p, q, s.set(1.4, flap * 1.4, 1.4).multiplyScalar(hide ? 0.0001 : 1)));
    }
    mesh.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh ref={ref} args={[geo, undefined, count]} frustumCulled={false}>
      <meshBasicMaterial color="#1f2429" side={THREE.DoubleSide} />
    </instancedMesh>
  );
}

function Boats() {
  const boats = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const g = boats.current; if (!g) return;
    const t = clock.elapsedTime;
    g.children.forEach((b, i) => {
      const dir = i % 2 ? -1 : 1, speed = 1.6 + i * 0.4;
      b.position.x = ((t * speed * dir + i * 70 + 150) % 300 + 300) % 300 - 150;
      b.position.y = -0.02 + Math.sin(t * 1.8 + i) * 0.04;
      b.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      b.rotation.z = Math.sin(t * 1.3 + i) * 0.03;
    });
  });
  const boat = (hull: string, cabin: string, z: number) => (
    <group position={[0, 0, HALF + 18 + z]}>
      <mesh castShadow position={[0, 0.12, 0]}><boxGeometry args={[0.9, 0.3, 2.4]} /><meshStandardMaterial color={hull} /></mesh>
      <mesh position={[0, 0.12, 1.25]} rotation-y={Math.PI / 4}><boxGeometry args={[0.64, 0.3, 0.64]} /><meshStandardMaterial color={hull} /></mesh>
      <mesh castShadow position={[0, 0.48, -0.3]}><boxGeometry args={[0.7, 0.45, 0.9]} /><meshStandardMaterial color={cabin} /></mesh>
      <mesh position={[0, 0.55, 0.16]}><boxGeometry args={[0.6, 0.18, 0.02]} /><meshStandardMaterial color="#2b4a66" roughness={0.1} metalness={0.5} /></mesh>
    </group>
  );
  return <group ref={boats}>{boat("#e63946", "#f8f9fa", -2.5)}{boat("#1d3557", "#f1faee", 2.8)}</group>;
}

// ───────────────────────── Everything together ─────────────────────────

/**
 * The living city: wind in the trees, fountain water, chimney smoke and steam, children playing
 * in parks and schoolyards, rain, clouds, birds and boats on the river, dust when a building is placed.
 */
export function Life({ city, defs, high, landmark, season }: { city: CityDTO; defs: Map<string, BuildingDefinitionDTO>; high: boolean; landmark?: string | null; season: string }) {
  const landmarkMatrix = useMemo(() => new THREE.Matrix4().compose(new THREE.Vector3(0, 0, -HALF - 9), new THREE.Quaternion(), new THREE.Vector3(1.15, 1.15, 1.15)), []);
  const newYear = useMemo(() => holidayNow() === "newyear", []);
  const emitters = useEmitters(city, defs, landmark, landmarkMatrix);
  // dust when a new building appears (not on first load)
  const bursts = useRef<Burst[]>([]);
  const sites = useRef<Burst[]>([]);
  const known = useRef<Set<string> | null>(null);
  const { clock } = useThree();
  useEffect(() => {
    const ids = new Set(city.buildings.map((b) => b.id));
    if (known.current) {
      for (const b of city.buildings) {
        if (known.current.has(b.id)) continue;
        const d = defs.get(b.definitionId);
        if (!d || b.definitionId === "road") continue;
        const [w, dd] = footprintFor(d.footprintW, d.footprintD, b.rotation);
        const ev = { pos: footprintCenter(b.x, b.z, w, dd), start: clock.elapsedTime, w, d: dd };
        bursts.current.push(ev);
        if (w * dd >= 4) sites.current.push(ev); // cranes and workers for bigger buildings
      }
    }
    known.current = ids;
  }, [city.buildings, defs, clock]);
  return (
    <>
      <WindSway />
      <Jets emitters={emitters} perJet={high ? 70 : 30} />
      <Smoke emitters={emitters} perEmitter={high ? 9 : 5} bursts={bursts} />
      <Kids city={city} defs={defs} max={high ? 130 : 60} />
      {season !== "winter" && <Rain count={high ? 2600 : 1000} />}
      <Clouds count={high ? 14 : 8} />
      <Birds count={high ? 12 : 6} />
      <Boats />
      <StreetLights city={city} high={high} />
      <Festive high={high} />
      <Animals city={city} defs={defs} emitters={emitters} high={high} />
      <Construction sites={sites} />
      <Depots emitters={emitters} />
      <Flags emitters={emitters} />
      {newYear && <><NewYearCity city={city} defs={defs} high={high} /><Caravan city={city} /></>}
      <Mountains season={season} />
    </>
  );
}
