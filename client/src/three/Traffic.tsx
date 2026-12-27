import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { TILE } from "@empire/shared";
import { HALF } from "./grid";
import { roadMasks, type RoadTile } from "./Roads";
import { weather } from "./weather";
import { soundSources } from "../audio/sound";

// ───────────────────────── Road network & traffic lights ─────────────────────────
// Directions: 0 = N (z−), 1 = E (x+), 2 = S (z+), 3 = W (x−). Traffic drives on the right.
const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
const H = TILE / 2; // half a tile
const right = (d: number) => [-DIRS[d][1], DIRS[d][0]] as const;
const key = (x: number, z: number) => `${x},${z}`;
const center = (x: number, z: number): [number, number] => [(x + 0.5) * TILE - HALF, (z + 0.5) * TILE - HALF];

/** Signal plan: north–south green, yellow, all-red, then east–west green, yellow, all-red. */
const GREEN = 8, YELLOW = 2, ALL_RED = 1.2, CYCLE = 2 * (GREEN + YELLOW + ALL_RED);
export type Light = "G" | "Y" | "R";
export function lightFor(axisNS: boolean, t: number, offset: number): Light {
  const u = (((t + offset) % CYCLE) + CYCLE) % CYCLE;
  const half = GREEN + YELLOW + ALL_RED;
  const mine = axisNS ? u : (u + half) % CYCLE; // EW runs half a cycle later
  return mine < GREEN ? "G" : mine < GREEN + YELLOW ? "Y" : "R";
}

export interface Network {
  set: Set<string>;
  masks: Map<string, number>;
  /** Junctions (3 or 4 connected sides) → signal phase offset. */
  signals: Map<string, number>;
  tiles: RoadTile[];
}

export function useNetwork(tiles: RoadTile[]): Network {
  return useMemo(() => {
    const masks = roadMasks(tiles);
    const signals = new Map<string, number>();
    for (const t of tiles) {
      const m = masks.get(key(t.x, t.z)) ?? 0;
      const degree = [1, 2, 4, 8].filter((b) => m & b).length;
      if (degree >= 3) signals.set(key(t.x, t.z), (((t.x * 7349) ^ (t.z * 3571)) % 97) / 97 * CYCLE);
    }
    return { set: new Set(tiles.map((t) => key(t.x, t.z))), masks, signals, tiles };
  }, [tiles]);
}

/** Path across one tile: quadratic Bézier from the entry edge (din) to the exit edge (dout), in a lane. */
interface Curve { p0: [number, number]; p1: [number, number]; p2: [number, number]; len: number }
const curveCache = new Map<string, Curve>();
function curve(din: number, dout: number, lane: number): Curve {
  const k = `${din}${dout}${lane}`;
  const hit = curveCache.get(k);
  if (hit) return hit;
  const [rix, riz] = right(din), [rox, roz] = right(dout);
  const p0: [number, number] = [-DIRS[din][0] * H + rix * lane, -DIRS[din][1] * H + riz * lane];
  const p2: [number, number] = [DIRS[dout][0] * H + rox * lane, DIRS[dout][1] * H + roz * lane];
  let p1: [number, number];
  if (din === dout) p1 = [(p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2];
  else if (dout === (din + 2) % 4) p1 = [DIRS[din][0] * H * 0.9, DIRS[din][1] * H * 0.9]; // U-turn at a dead end
  else p1 = [rix * lane + rox * lane, riz * lane + roz * lane]; // corner: where both lane lines cross
  let len = 0, px = p0[0], pz = p0[1];
  for (let i = 1; i <= 10; i++) {
    const s = i / 10, a = (1 - s) * (1 - s), b = 2 * (1 - s) * s, c = s * s;
    const x = a * p0[0] + b * p1[0] + c * p2[0], z = a * p0[1] + b * p1[1] + c * p2[1];
    len += Math.hypot(x - px, z - pz); px = x; pz = z;
  }
  const out = { p0, p1, p2, len: Math.max(0.3, len) };
  curveCache.set(k, out);
  return out;
}
function evalCurve(c: Curve, s: number, out: { x: number; z: number; tx: number; tz: number }) {
  const a = (1 - s) * (1 - s), b = 2 * (1 - s) * s, cc = s * s;
  out.x = a * c.p0[0] + b * c.p1[0] + cc * c.p2[0];
  out.z = a * c.p0[1] + b * c.p1[1] + cc * c.p2[1];
  out.tx = 2 * (1 - s) * (c.p1[0] - c.p0[0]) + 2 * s * (c.p2[0] - c.p1[0]);
  out.tz = 2 * (1 - s) * (c.p1[1] - c.p0[1]) + 2 * s * (c.p2[1] - c.p1[1]);
}

/** Picks where to go next from a tile (mostly straight on, never back unless it is a dead end). */
function chooseExit(net: Network, x: number, z: number, din: number, rnd: () => number): number {
  const m = net.masks.get(key(x, z)) ?? 0;
  const opts: number[] = [];
  for (let d = 0; d < 4; d++) if (m & (1 << d) && d !== (din + 2) % 4) { opts.push(d); if (d === din) opts.push(d, d); }
  if (!opts.length) return (din + 2) % 4;
  return opts[Math.floor(rnd() * opts.length)];
}

function seeded(seed: number) {
  let s = seed % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

// ───────────────────────── Traffic lights ─────────────────────────

const LAMP_ON = [new THREE.Color("#ff3b30"), new THREE.Color("#ffcc00"), new THREE.Color("#30ff7a")];
const LAMP_OFF = [new THREE.Color("#3a1414"), new THREE.Color("#3a3212"), new THREE.Color("#123a20")];

/** A signal head on the right-hand corner of every approach to a junction. */
export function TrafficLights({ net }: { net: Network }) {
  const heads = useMemo(() => {
    const out: { x: number; z: number; yaw: number; ns: boolean; offset: number }[] = [];
    for (const [k, offset] of net.signals) {
      const [tx, tz] = k.split(",").map(Number);
      const [cx, cz] = center(tx, tz);
      const m = net.masks.get(k) ?? 0;
      for (let side = 0; side < 4; side++) {
        if (!(m & (1 << side))) continue;
        const din = (side + 2) % 4; // cars coming from that side drive in direction din
        const [rx, rz] = right(din);
        out.push({
          x: cx - DIRS[din][0] * H * 0.93 + rx * H * 0.93,
          z: cz - DIRS[din][1] * H * 0.93 + rz * H * 0.93,
          yaw: Math.atan2(-DIRS[din][0], -DIRS[din][1]), // faces the approaching cars
          ns: din % 2 === 0, offset,
        });
      }
    }
    return out;
  }, [net]);
  const pole = useRef<THREE.InstancedMesh>(null), box = useRef<THREE.InstancedMesh>(null), arm = useRef<THREE.InstancedMesh>(null);
  const lamps = [useRef<THREE.InstancedMesh>(null), useRef<THREE.InstancedMesh>(null), useRef<THREE.InstancedMesh>(null)];
  const lastState = useRef<string>("");

  useEffect(() => {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    heads.forEach((h, i) => {
      q.setFromAxisAngle(up, h.yaw);
      pole.current?.setMatrixAt(i, m.compose(new THREE.Vector3(h.x, 0.75, h.z), q, one));
      const fx = Math.sin(h.yaw), fz = Math.cos(h.yaw);
      box.current?.setMatrixAt(i, m.compose(new THREE.Vector3(h.x + fx * 0.04, 1.32, h.z + fz * 0.04), q, one));
      arm.current?.setMatrixAt(i, m.compose(new THREE.Vector3(h.x - fx * 0.02, 1.6, h.z - fz * 0.02), q, one));
      lamps.forEach((l, k) => l.current?.setMatrixAt(i, m.compose(new THREE.Vector3(h.x + fx * 0.1, 1.46 - k * 0.135, h.z + fz * 0.1), q, one)));
    });
    for (const r of [pole, box, arm, ...lamps]) if (r.current) { r.current.instanceMatrix.needsUpdate = true; r.current.computeBoundingSphere(); }
    lastState.current = "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heads]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    let sig = "";
    const states = heads.map((h) => lightFor(h.ns, t, h.offset));
    sig = states.join("");
    if (sig === lastState.current) return; // only touch the GPU when a light changes
    lastState.current = sig;
    states.forEach((s, i) => {
      lamps[0].current?.setColorAt(i, s === "R" ? LAMP_ON[0] : LAMP_OFF[0]);
      lamps[1].current?.setColorAt(i, s === "Y" ? LAMP_ON[1] : LAMP_OFF[1]);
      lamps[2].current?.setColorAt(i, s === "G" ? LAMP_ON[2] : LAMP_OFF[2]);
    });
    for (const l of lamps) if (l.current?.instanceColor) l.current.instanceColor.needsUpdate = true;
  });

  if (!heads.length) return null;
  const n = heads.length;
  return (
    <group>
      <instancedMesh key={`p${n}`} ref={pole} args={[undefined, undefined, n]} castShadow>
        <cylinderGeometry args={[0.035, 0.045, 1.5, 8]} />
        <meshStandardMaterial color="#3d434b" roughness={0.5} metalness={0.6} />
      </instancedMesh>
      <instancedMesh key={`a${n}`} ref={arm} args={[undefined, undefined, n]}>
        <boxGeometry args={[0.07, 0.04, 0.07]} />
        <meshStandardMaterial color="#3d434b" />
      </instancedMesh>
      <instancedMesh key={`b${n}`} ref={box} args={[undefined, undefined, n]} castShadow>
        <boxGeometry args={[0.16, 0.46, 0.12]} />
        <meshStandardMaterial color="#1f2328" roughness={0.6} />
      </instancedMesh>
      {lamps.map((r, k) => (
        <instancedMesh key={`l${k}${n}`} ref={r} args={[undefined, undefined, n]}>
          <sphereGeometry args={[0.05, 10, 8]} />
          <meshBasicMaterial toneMapped={false} />
        </instancedMesh>
      ))}
    </group>
  );
}

// ───────────────────────── Cars ─────────────────────────

/** Vehicle models and how often each appears in traffic. */
const VEHICLES: [string, number][] = [
  ["sedan_red", 3], ["sedan_blue", 3], ["sedan_white", 4], ["sedan_black", 3], ["sedan_silver", 3],
  ["hatch_green", 2], ["hatch_orange", 2], ["hatch_sky", 2], ["suv_grey", 2], ["suv_maroon", 2], ["suv_olive", 1],
  ["taxi", 2], ["police", 1], ["van_white", 1], ["pickup_blue", 1], ["bus", 1], ["truck", 1],
];
/** Phones (low quality) download only a few models. */
const LITE = new Set(["sedan_white", "sedan_red", "hatch_green", "suv_grey", "taxi", "bus"]);
function fleet(lite: boolean) {
  const list = VEHICLES.filter(([n]) => !lite || LITE.has(n));
  return { list, urls: list.map(([n]) => `/assets/vehicles/${n}.glb`), pool: list.flatMap(([, w], i) => Array<number>(w).fill(i)) };
}

/** Service vehicles that appear when the city has the matching building. */
export const SPECIALS: Record<string, { emergency: boolean; morningOnly?: boolean }> = {
  fire_truck: { emergency: true }, ambulance: { emergency: true }, police: { emergency: true }, school_bus: { emergency: false }, sweeper: { emergency: false, morningOnly: true },
};
const EMERGENCY_LIGHTS = new Set(["sirenA", "sirenB", "lightRed", "lightBlue"]);

// Shared headlight beam (night only): a soft cone plus a light pool on the road.
const beamMat = new THREE.MeshBasicMaterial({ color: "#fff1c4", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
const poolTex = (() => {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d")!; const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,240,200,1)"); gr.addColorStop(1, "rgba(255,240,200,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();
export const lightPoolMaterial = (color: string) => new THREE.MeshBasicMaterial({ map: poolTex, color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
const poolMat = lightPoolMaterial("#ffe9b0");
const beamGeo = new THREE.ConeGeometry(0.5, 2.0, 16, 1, true).rotateX(-Math.PI / 2).translate(0, 0, 1.0);
const poolGeo = new THREE.PlaneGeometry(1.5, 2.6).rotateX(-Math.PI / 2);
// motion blur streak: fades out behind the car (alpha gradient along its length)
const blurGeo = new THREE.PlaneGeometry(0.6, 1).translate(0, -0.5, 0);
const blurTex = (() => {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas"); c.width = 16; c.height = 64;
  const g = c.getContext("2d")!; const gr = g.createLinearGradient(0, 0, 0, 64);
  gr.addColorStop(0, "#ffffff"); gr.addColorStop(1, "#000000");
  g.fillStyle = gr; g.fillRect(0, 0, 16, 64);
  const side = g.createLinearGradient(0, 0, 16, 0); side.addColorStop(0, "rgba(0,0,0,0.9)"); side.addColorStop(0.5, "rgba(0,0,0,0)"); side.addColorStop(1, "rgba(0,0,0,0.9)");
  g.fillStyle = side; g.fillRect(0, 0, 16, 64);
  return new THREE.CanvasTexture(c);
})();

interface Car {
  x: number; z: number; din: number; dout: number; s: number; v: number; vmax: number;
  model: number; halfLen: number; stuck: number; ghost: number;
  emergency?: boolean; morningOnly?: boolean; hidden?: boolean;
  // per-frame scratch
  wx: number; wz: number; fx: number; fz: number;
}

const LANE = 0.5;
const ACCEL = 2.2, BRAKE = 7, COMFORT = 3.2;

/** Cars that follow the roads, keep their distance and stop at red lights. */
export function Traffic({ net, count, lite = false, specials = [] }: { net: Network; count: number; lite?: boolean; specials?: string[] }) {
  const specialKey = specials.join(",");
  const { list: models, urls, pool } = useMemo(() => {
    const f = fleet(lite);
    const extra = specialKey ? specialKey.split(",") : [];
    return { list: [...f.list, ...extra.map((n) => [n, 0] as [string, number])], urls: [...f.urls, ...extra.map((n) => `/assets/vehicles/${n}.glb`)], pool: f.pool };
  }, [lite, specialKey]);
  const gltfs = useGLTF(urls);
  const halfLens = useMemo(() => gltfs.map((g) => {
    const b = new THREE.Box3().setFromObject(g.scene);
    return Math.max(0.5, (b.max.z - b.min.z) / 2);
  }), [gltfs]);

  const cars = useMemo<Car[]>(() => {
    const tiles = net.tiles;
    if (tiles.length < 2) return [];
    const rnd = seeded(tiles.length * 131 + 7);
    const n = Math.min(count, Math.floor(tiles.length / 3));
    const used = new Set<string>();
    const out: Car[] = [];
    for (let i = 0; i < n * 3 && out.length < n; i++) {
      const t = tiles[Math.floor(rnd() * tiles.length)];
      const m = net.masks.get(key(t.x, t.z)) ?? 0;
      const dirs = [0, 1, 2, 3].filter((d) => m & (1 << d));
      if (!dirs.length) continue;
      const din = dirs[Math.floor(rnd() * dirs.length)];
      if (used.has(`${t.x},${t.z},${din}`)) continue;
      used.add(`${t.x},${t.z},${din}`);
      const model = pool[Math.floor(rnd() * pool.length)];
      const big = models[model][0] === "bus" || models[model][0] === "truck";
      out.push({
        x: t.x, z: t.z, din, dout: chooseExit(net, t.x, t.z, din, rnd), s: rnd() * 0.6, v: 0,
        // some drivers are in a hurry: they speed on straight roads (and get motion blur)
        vmax: (big ? 1.9 : 2.3) + rnd() * 0.6 + (!big && rnd() < 0.3 ? 1.3 : 0), model, halfLen: halfLens[model], stuck: 0, ghost: 0,
        wx: 0, wz: 0, fx: 0, fz: 1,
      });
    }
    // one of each service vehicle the city has a building for
    models.forEach(([name, weight], model) => {
      const sp = SPECIALS[name];
      if (!sp || weight !== 0) return; // only the extras added for this city's buildings
      const t = tiles[Math.floor(rnd() * tiles.length)];
      const m = net.masks.get(key(t.x, t.z)) ?? 0;
      const dirs = [0, 1, 2, 3].filter((d) => m & (1 << d));
      if (!dirs.length) return;
      const din = dirs[Math.floor(rnd() * dirs.length)];
      out.push({ x: t.x, z: t.z, din, dout: chooseExit(net, t.x, t.z, din, rnd), s: rnd() * 0.6, v: 0, vmax: sp.emergency ? 3.0 : 1.9, model, halfLen: halfLens[model], stuck: 0, ghost: 0, wx: 0, wz: 0, fx: 0, fz: 1, emergency: sp.emergency, morningOnly: sp.morningOnly });
    });
    return out;
  }, [net, count, halfLens, pool, models]);

  // Each car gets its own clone; tail-light materials are cloned too so each car can brake on its own.
  const instances = useMemo(() => cars.map((c) => {
    const obj = gltfs[c.model].scene.clone(true);
    let tail: THREE.MeshStandardMaterial | null = null;
    const sirens: THREE.MeshStandardMaterial[] = [];
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mat?.name === "glass") mat.userData.noGlow = true; // car windows don't light up like homes
      if (mat?.name === "taillight") { tail = mat.clone(); mesh.material = tail; }
      if (EMERGENCY_LIGHTS.has(mat?.name) && c.emergency !== false) { const m2 = mat.clone(); m2.userData.half = /A|Red/.test(mat.name) ? 0 : 1; mesh.material = m2; sirens.push(m2); }
    });
    // headlight beams and the light they throw on the road (shown at night)
    const beams = new THREE.Group();
    for (const sx of [-0.2, 0.2]) { const b = new THREE.Mesh(beamGeo, beamMat); b.position.set(sx, 0.27, c.halfLen - 0.05); beams.add(b); }
    const pool = new THREE.Mesh(poolGeo, poolMat); pool.position.set(0, 0.03, c.halfLen + 1.3); beams.add(pool);
    obj.add(beams);
    // spinning wheels
    const wheels: THREE.Object3D[] = [];
    obj.traverse((o) => { if (/^wheel_/.test(o.name)) wheels.push(o); });
    // motion blur: a streak of the body colour behind fast cars, stretched by speed
    let bodyColor = new THREE.Color("#888888");
    obj.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (m?.name === "body") bodyColor = m.color.clone(); });
    const blurMat = new THREE.MeshBasicMaterial({ color: bodyColor, alphaMap: blurTex, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    const blur = new THREE.Group();
    const top = new THREE.Mesh(blurGeo, blurMat); top.rotation.x = Math.PI / 2; top.position.y = 0.32; blur.add(top);
    const side = new THREE.Mesh(blurGeo, blurMat); side.rotation.y = Math.PI / 2; side.rotation.z = Math.PI / 2; side.scale.set(0.55, 1, 1); side.position.y = 0.3; blur.add(side);
    blur.position.z = -c.halfLen; blur.visible = false;
    obj.add(blur);
    return { obj, tail: tail as THREE.MeshStandardMaterial | null, sirens, beams, wheels, blur, blurMat };
  }), [cars, gltfs]);
  useEffect(() => () => instances.forEach((i) => { i.tail?.dispose(); i.blurMat.dispose(); i.sirens.forEach((m) => m.dispose()); }), [instances]);

  const rnd = useMemo(() => seeded(977), []);
  const p = useMemo(() => ({ x: 0, z: 0, tx: 0, tz: 1 }), []);

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const t = clock.elapsedTime;
    // 1) world position + heading of every car
    for (const c of cars) {
      const cv = curve(c.din, c.dout, LANE);
      evalCurve(cv, c.s, p);
      const [cx, cz] = center(c.x, c.z);
      c.wx = cx + p.x; c.wz = cz + p.z;
      const l = Math.hypot(p.tx, p.tz) || 1;
      c.fx = p.tx / l; c.fz = p.tz / l;
    }
    // street sweepers work only early in the morning
    const morning = weather.phase > 0.9 || weather.phase < 0.12;
    for (const c of cars) if (c.morningOnly) c.hidden = !morning;
    // headlights at night (and in heavy rain)
    const lights = Math.max(weather.night, weather.precip * 0.6);
    beamMat.opacity = lights * 0.12; poolMat.opacity = lights * 0.55;
    // 2) speed: free road, car ahead, red light
    cars.forEach((c, i) => {
      const cv = curve(c.din, c.dout, LANE);
      const turning = c.din !== c.dout;
      let target = turning ? c.vmax * 0.55 : c.vmax;
      let limitedByCar = false;
      // car ahead in the same direction
      if (c.ghost <= 0) {
        let gap = Infinity, leadV = 0;
        for (let j = 0; j < cars.length; j++) {
          if (j === i) continue;
          const o = cars[j];
          if (o.hidden || c.hidden) continue;
          const dx = o.wx - c.wx, dz = o.wz - c.wz;
          const along = dx * c.fx + dz * c.fz;
          if (along <= 0 || along > 4) continue;
          if (Math.abs(dx * c.fz - dz * c.fx) > 0.42) continue; // not in my lane
          if (c.fx * o.fx + c.fz * o.fz < 0.2) continue; // oncoming / crossing
          const g = along - c.halfLen - o.halfLen - 0.3;
          if (g < gap) { gap = g; leadV = o.v; }
        }
        if (gap < Infinity) {
          const safe = Math.sqrt(2 * COMFORT * Math.max(0, gap)) + Math.min(leadV, 0.5);
          if (safe < target) { target = gap <= 0 ? 0 : safe; limitedByCar = true; }
        }
      } else c.ghost -= dt;
      // traffic light at the junction we are about to enter
      const nx = c.x + DIRS[c.dout][0], nz = c.z + DIRS[c.dout][1];
      const offset = net.signals.get(key(nx, nz));
      if (offset !== undefined && !net.signals.has(key(c.x, c.z)) && !c.emergency) { // fire trucks & ambulances drive through
        const light = lightFor(c.dout % 2 === 0, t, offset);
        const toLine = (1 - c.s) * cv.len - c.halfLen - 0.08;
        const canStop = toLine > (c.v * c.v) / (2 * BRAKE) - 0.05;
        if (light === "R" || (light === "Y" && canStop && toLine > 0.4)) {
          if (toLine > -0.3) target = Math.min(target, toLine <= 0.02 ? 0 : Math.sqrt(2 * COMFORT * toLine));
        }
      }
      const before = c.v;
      if (c.v > target) c.v = Math.max(target, c.v - BRAKE * dt);
      else c.v = Math.min(target, c.v + ACCEL * dt);
      // break up rare gridlocks (e.g. two cars nose to nose in a U-turn): let one creep through
      if (c.v < 0.03 && limitedByCar) { c.stuck += dt; if (c.stuck > 7) { c.ghost = 2.5; c.stuck = 0; } } else c.stuck = 0;
      const inst = instances[i];
      if (inst?.sirens.length) {
        const on = Math.floor(t * 4) % 2;
        for (const m of inst.sirens) m.emissiveIntensity = m.userData.half === on ? 3.2 : 0.15;
        if (c.emergency) soundSources.sirens.push(inst.obj.position);
      }
      const tail = inst?.tail;
      if (tail) tail.emissiveIntensity = c.v < before - 1e-4 || c.v < 0.05 ? 2.6 : 0.35;
      // 3) advance along the tile, hop to the next tile at the end
      c.s += (c.v * dt) / cv.len;
      if (c.s >= 1) {
        const nx2 = c.x + DIRS[c.dout][0], nz2 = c.z + DIRS[c.dout][1];
        if (net.set.has(key(nx2, nz2))) { c.x = nx2; c.z = nz2; c.din = c.dout; }
        else c.din = c.dout; // road was removed under the car: turn around in place
        c.s = c.s - 1;
        c.dout = chooseExit(net, c.x, c.z, c.din, rnd);
        if (!net.set.has(key(c.x, c.z))) c.s = 0;
      }
    });
    // 4) move the models
    cars.forEach((c, i) => {
      const obj = instances[i]?.obj;
      if (!obj) return;
      obj.position.set(c.wx, 0.06, c.wz);
      obj.visible = !c.hidden;
      if (!c.hidden && soundSources.cars.length < 40) soundSources.cars.push(obj.position);
      instances[i].beams.visible = Math.max(weather.night, weather.precip * 0.6) > 0.05;
      const target = Math.atan2(c.fx, c.fz);
      obj.rotation.y += Math.atan2(Math.sin(target - obj.rotation.y), Math.cos(target - obj.rotation.y)) * Math.min(1, dt * 14);
      const inst = instances[i];
      for (const w of inst.wheels) w.rotation.x += (c.v * dt) / 0.14;
      // motion blur streak above ~2.6 units/s
      const k = Math.max(0, Math.min(1, (c.v - 2.6) / 1.2));
      inst.blur.visible = k > 0.02 && !c.hidden;
      if (inst.blur.visible) { inst.blurMat.opacity = 0.32 * k; inst.blur.scale.set(1, 1, 0.4 + k * 1.4); }
    });
  });

  return <group>{instances.map((inst, i) => <primitive key={i} object={inst.obj} />)}</group>;
}

// ───────────────────────── Pedestrians ─────────────────────────

interface Walker { x: number; z: number; din: number; dout: number; s: number; v: number; vmax: number; side: number; phase: number; wx: number; wz: number; yaw: number }
const SKIN = ["#f1c27d", "#e0ac69", "#c68642", "#8d5524", "#ffdbac"];
const HAIR = ["#2b1a10", "#4a3121", "#111111", "#a0522d", "#d4a373", "#6b4423"];
const SHIRT = ["#e63946", "#457b9d", "#2a9d8f", "#f4a261", "#8338ec", "#ffbe0b", "#ffffff", "#264653", "#06d6a0", "#ef476f", "#3a86ff"];
const PANTS = ["#2b2d42", "#1d3557", "#3d405b", "#6c584c", "#22223b", "#495057"];

/**
 * People walking on the sidewalks with swinging arms and legs; they wait at junctions until the
 * light for their direction is green. Drawn with a few instanced meshes (cheap on phones).
 */
export function Pedestrians({ net, count }: { net: Network; count: number }) {
  const walkers = useMemo<Walker[]>(() => {
    const tiles = net.tiles;
    if (tiles.length < 2) return [];
    const rnd = seeded(tiles.length * 71 + 3);
    const n = Math.min(count, Math.floor(tiles.length / 1.5));
    const out: Walker[] = [];
    for (let i = 0; i < n; i++) {
      const tl = tiles[Math.floor(rnd() * tiles.length)];
      const m = net.masks.get(key(tl.x, tl.z)) ?? 0;
      const dirs = [0, 1, 2, 3].filter((d) => m & (1 << d));
      const din = dirs.length ? dirs[Math.floor(rnd() * dirs.length)] : 0;
      out.push({ x: tl.x, z: tl.z, din, dout: chooseExit(net, tl.x, tl.z, din, rnd), s: rnd(), v: 0, vmax: 0.42 + rnd() * 0.22, side: rnd() > 0.5 ? 1 : -1, phase: rnd() * 6, wx: 0, wz: 0, yaw: 0 });
    }
    return out;
  }, [net, count]);
  const looks = useMemo(() => {
    const rnd = seeded(walkers.length * 13 + 5);
    const pick = (a: string[]) => new THREE.Color(a[Math.floor(rnd() * a.length)]);
    return walkers.map(() => ({ skin: pick(SKIN), hair: pick(HAIR), shirt: pick(SHIRT), pants: pick(PANTS), h: 0.92 + rnd() * 0.16 }));
  }, [walkers]);

  const head = useRef<THREE.InstancedMesh>(null), hair = useRef<THREE.InstancedMesh>(null), torso = useRef<THREE.InstancedMesh>(null);
  const armL = useRef<THREE.InstancedMesh>(null), armR = useRef<THREE.InstancedMesh>(null), legL = useRef<THREE.InstancedMesh>(null), legR = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    looks.forEach((l, i) => {
      head.current?.setColorAt(i, l.skin); hair.current?.setColorAt(i, l.hair); torso.current?.setColorAt(i, l.shirt);
      armL.current?.setColorAt(i, l.shirt); armR.current?.setColorAt(i, l.shirt); legL.current?.setColorAt(i, l.pants); legR.current?.setColorAt(i, l.pants);
    });
    for (const r of [head, hair, torso, armL, armR, legL, legR]) if (r.current?.instanceColor) r.current.instanceColor.needsUpdate = true;
  }, [looks]);

  const rnd = useMemo(() => seeded(4243), []);
  const tmp = useMemo(() => ({ p: { x: 0, z: 0, tx: 0, tz: 1 }, base: new THREE.Matrix4(), m: new THREE.Matrix4(), part: new THREE.Matrix4(), rot: new THREE.Matrix4(), q: new THREE.Quaternion(), up: new THREE.Vector3(0, 1, 0) }), []);

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const t = clock.elapsedTime;
    const { p, base, m, part, rot, q, up } = tmp;
    walkers.forEach((w, i) => {
      const lane = 0.8 * w.side;
      const cv = curve(w.din, w.dout, lane);
      // wait at the kerb until the light for our walking direction is green
      let target = w.vmax;
      const nx = w.x + DIRS[w.dout][0], nz = w.z + DIRS[w.dout][1];
      const off = net.signals.get(key(nx, nz));
      if (off !== undefined && !net.signals.has(key(w.x, w.z)) && lightFor(w.dout % 2 === 0, t, off) !== "G") {
        const toKerb = (1 - w.s) * cv.len - 0.12;
        if (toKerb > -0.05) target = toKerb <= 0.02 ? 0 : Math.min(target, toKerb * 2);
      }
      w.v += Math.sign(target - w.v) * Math.min(Math.abs(target - w.v), dt * 1.5);
      w.s += (w.v * dt) / cv.len;
      if (w.s >= 1) {
        const nx2 = w.x + DIRS[w.dout][0], nz2 = w.z + DIRS[w.dout][1];
        if (net.set.has(key(nx2, nz2))) { w.x = nx2; w.z = nz2; }
        w.din = w.dout; w.s -= 1;
        w.dout = chooseExit(net, w.x, w.z, w.din, rnd);
      }
      evalCurve(curve(w.din, w.dout, lane), Math.min(1, w.s), p);
      const [cx, cz] = center(w.x, w.z);
      w.wx = cx + p.x; w.wz = cz + p.z;
      const targetYaw = Math.atan2(p.tx, p.tz);
      w.yaw += Math.atan2(Math.sin(targetYaw - w.yaw), Math.cos(targetYaw - w.yaw)) * Math.min(1, dt * 10);
      const walking = w.v / w.vmax;
      w.phase += dt * w.v * 13;
      const swing = Math.sin(w.phase) * 0.55 * walking;
      const bob = Math.abs(Math.cos(w.phase)) * 0.018 * walking;
      const s = looks[i].h;
      base.compose(new THREE.Vector3(w.wx, 0.1 + bob, w.wz), q.setFromAxisAngle(up, w.yaw), new THREE.Vector3(s, s, s));
      const set = (mesh: THREE.InstancedMesh | null, x: number, y: number, z: number, angle = 0, pivotDrop = 0) => {
        if (!mesh) return;
        m.copy(base).multiply(part.makeTranslation(x, y, z)).multiply(rot.makeRotationX(angle)).multiply(part.makeTranslation(0, -pivotDrop, 0));
        mesh.setMatrixAt(i, m);
      };
      set(legL.current, -0.045, 0.33, 0, swing, 0.16);
      set(legR.current, 0.045, 0.33, 0, -swing, 0.16);
      set(torso.current, 0, 0.47, 0);
      set(armL.current, -0.13, 0.58, 0, -swing * 0.8, 0.12);
      set(armR.current, 0.13, 0.58, 0, swing * 0.8, 0.12);
      set(head.current, 0, 0.7, 0);
      set(hair.current, 0, 0.73, -0.012);
    });
    for (const r of [head, hair, torso, armL, armR, legL, legR]) if (r.current) r.current.instanceMatrix.needsUpdate = true;
  });

  if (!walkers.length) return null;
  const n = walkers.length;
  const mat = <meshStandardMaterial roughness={0.8} />;
  return (
    <group>
      <instancedMesh key={`ll${n}`} ref={legL} args={[undefined, undefined, n]} castShadow frustumCulled={false}><boxGeometry args={[0.07, 0.32, 0.08]} />{mat}</instancedMesh>
      <instancedMesh key={`lr${n}`} ref={legR} args={[undefined, undefined, n]} castShadow frustumCulled={false}><boxGeometry args={[0.07, 0.32, 0.08]} />{mat}</instancedMesh>
      <instancedMesh key={`t${n}`} ref={torso} args={[undefined, undefined, n]} castShadow frustumCulled={false}><boxGeometry args={[0.2, 0.27, 0.12]} />{mat}</instancedMesh>
      <instancedMesh key={`al${n}`} ref={armL} args={[undefined, undefined, n]} frustumCulled={false}><boxGeometry args={[0.055, 0.25, 0.06]} />{mat}</instancedMesh>
      <instancedMesh key={`ar${n}`} ref={armR} args={[undefined, undefined, n]} frustumCulled={false}><boxGeometry args={[0.055, 0.25, 0.06]} />{mat}</instancedMesh>
      <instancedMesh key={`h${n}`} ref={head} args={[undefined, undefined, n]} castShadow frustumCulled={false}><sphereGeometry args={[0.072, 12, 10]} />{mat}</instancedMesh>
      <instancedMesh key={`hr${n}`} ref={hair} args={[undefined, undefined, n]} frustumCulled={false}><sphereGeometry args={[0.075, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55]} />{mat}</instancedMesh>
    </group>
  );
}
