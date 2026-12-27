import { useMemo, useRef, useState, type MutableRefObject } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { HALF } from "./grid";
import type { Burst } from "./Life";

const SITE_SECONDS = 12;

/**
 * For ~12 s after a bigger building is placed: a tower crane swings its jib over the site and
 * workers in hard hats walk around and hammer, then everything packs up.
 */
export function Construction({ sites }: { sites: MutableRefObject<Burst[]> }) {
  const [active, setActive] = useState<Burst[]>([]);
  const lastCount = useRef(0);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const live = sites.current.filter((s) => t - s.start < SITE_SECONDS);
    if (live.length !== sites.current.length) sites.current = live;
    if (live.length !== lastCount.current || (live.length && active[0] !== live[0])) { lastCount.current = live.length; setActive(live.slice(-3)); }
  });
  return <>{active.map((s) => <Site key={`${s.start}`} site={s} />)}</>;
}

/** Welding sparks: bright points thrown up from the site that fall back with gravity. */
function Sparks({ at }: { at: THREE.Vector3 }) {
  const N = 60;
  const geo = useMemo(() => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * 3), 3)); return g; }, []);
  const parts = useMemo(() => Array.from({ length: N }, () => ({ p: new THREE.Vector3(0, -99, 0), v: new THREE.Vector3(), life: Math.random() })), []);
  const mat = useMemo(() => new THREE.PointsMaterial({ color: "#ffb347", size: 0.08, sizeAttenuation: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), []);
  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05), arr = geo.attributes.position.array as Float32Array;
    parts.forEach((q, i) => {
      q.life -= dt * 1.6;
      if (q.life <= 0) { q.life = 0.6 + Math.random() * 0.5; q.p.copy(at).add(new THREE.Vector3((Math.random() - 0.5) * 0.3, 0.5, (Math.random() - 0.5) * 0.3)); q.v.set((Math.random() - 0.5) * 2.2, 1.2 + Math.random() * 2, (Math.random() - 0.5) * 2.2); }
      q.v.y -= 6 * dt; q.p.addScaledVector(q.v, dt);
      if (q.p.y < 0.05) { q.p.y = 0.05; q.v.multiplyScalar(0.3); }
      arr.set([q.p.x, q.p.y, q.p.z], i * 3);
    });
    geo.attributes.position.needsUpdate = true;
  });
  return <points geometry={geo} material={mat} frustumCulled={false} />;
}

function Site({ site }: { site: Burst }) {
  const jib = useRef<THREE.Group>(null), hook = useRef<THREE.Group>(null), root = useRef<THREE.Group>(null);
  const workers = useRef<(THREE.Group | null)[]>([]);
  const ext = Math.max(site.w, site.d);
  const height = 5 + ext * 1.4;
  const corner = useMemo(() => new THREE.Vector3(site.pos.x - site.w - 0.6, 0, site.pos.z - site.d - 0.6), [site]);
  const crew = useMemo(() => Array.from({ length: 4 }, (_, i) => ({ a: (i / 4) * Math.PI * 2, r: 0.55 + (i % 2) * 0.25, ph: i * 1.7, shirt: ["#f77f00", "#fcbf49", "#2a9d8f", "#e63946"][i] })), []);
  useFrame(({ clock }) => {
    const age = clock.elapsedTime - site.start;
    // rise in, work, sink away
    const k = Math.min(1, age / 0.8, (SITE_SECONDS - age) / 0.8);
    if (root.current) root.current.scale.setScalar(Math.max(0.001, k));
    if (jib.current) jib.current.rotation.y = Math.sin(age * 0.5) * 1.2 + 0.8;
    if (hook.current) hook.current.position.y = -1.5 - (Math.sin(age * 0.9) + 1) * (height * 0.3);
    crew.forEach((c, i) => {
      const g = workers.current[i];
      if (!g) return;
      const a = c.a + age * 0.25 * (i % 2 ? 1 : -1);
      g.position.set(site.pos.x + Math.cos(a) * site.w * c.r * 1.2, 0.06, site.pos.z + Math.sin(a) * site.d * c.r * 1.2);
      g.rotation.y = -a + (i % 2 ? 0 : Math.PI);
      const arm = g.getObjectByName("arm");
      if (arm) arm.rotation.x = -1.2 + Math.abs(Math.sin(age * 6 + c.ph)) * 1.2; // hammering
    });
  });
  return (
    <group ref={root}>
      <group position={corner}>
        {/* mast */}
        <mesh position={[0, height / 2, 0]} castShadow><boxGeometry args={[0.35, height, 0.35]} /><meshStandardMaterial color="#f2c230" metalness={0.3} roughness={0.5} wireframe={false} /></mesh>
        <mesh position={[0, 0.15, 0]}><boxGeometry args={[1.2, 0.3, 1.2]} /><meshStandardMaterial color="#6c757d" /></mesh>
        <group ref={jib} position={[0, height, 0]}>
          <mesh position={[0, 0.55, 0]}><boxGeometry args={[0.5, 0.6, 0.5]} /><meshStandardMaterial color="#e9c46a" /></mesh>
          <mesh position={[ext * 1.3, 0.2, 0]} castShadow><boxGeometry args={[ext * 2.8, 0.22, 0.25]} /><meshStandardMaterial color="#f2c230" /></mesh>
          <mesh position={[-1.6, 0.2, 0]}><boxGeometry args={[3.2, 0.22, 0.25]} /><meshStandardMaterial color="#f2c230" /></mesh>
          <mesh position={[-2.8, -0.2, 0]}><boxGeometry args={[0.8, 0.6, 0.6]} /><meshStandardMaterial color="#495057" /></mesh>
          <group position={[ext * 1.6, 0, 0]}>
            <mesh position={[0, -0.9, 0]}><cylinderGeometry args={[0.015, 0.015, 1.8, 4]} /><meshStandardMaterial color="#222" /></mesh>
            <group ref={hook} position={[0, -1.5, 0]}>
              <mesh><boxGeometry args={[0.9, 0.25, 0.5]} /><meshStandardMaterial color="#8d6e63" /></mesh>
            </group>
          </group>
        </group>
      </group>
      <Sparks at={site.pos} />
      {crew.map((c, i) => (
        <group key={i} ref={(o) => { workers.current[i] = o; }} scale={0.95}>
          <mesh position={[0, 0.3, 0]}><boxGeometry args={[0.16, 0.42, 0.12]} /><meshStandardMaterial color="#264653" /></mesh>
          <mesh position={[0, 0.68, 0]} castShadow><boxGeometry args={[0.26, 0.36, 0.16]} /><meshStandardMaterial color={c.shirt} /></mesh>
          <mesh position={[0, 0.98, 0]}><boxGeometry args={[0.16, 0.18, 0.16]} /><meshStandardMaterial color="#e0ac69" /></mesh>
          <mesh position={[0, 1.1, 0]}><sphereGeometry args={[0.12, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2]} /><meshStandardMaterial color="#ffd60a" /></mesh>
          <group name="arm" position={[0.17, 0.82, 0]}><mesh position={[0, -0.16, 0]}><boxGeometry args={[0.07, 0.32, 0.07]} /><meshStandardMaterial color={c.shirt} /></mesh></group>
        </group>
      ))}
    </group>
  );
}

// ───────────────────────── Ala-Too range ─────────────────────────
const ROCK = new THREE.Color("#6f7c86"), ROCK_DARK = new THREE.Color("#4e5a63"), GRASS = new THREE.Color("#6f8f4e"), SNOW = new THREE.Color("#f4f7fb");

function noise2(x: number, z: number) {
  // cheap smooth value noise from a few sines (deterministic, no deps)
  return Math.sin(x * 0.045 + 1.3) * Math.cos(z * 0.06 - 0.7) * 0.5 + Math.sin(x * 0.11 + z * 0.07) * 0.28 + Math.sin(x * 0.23 - z * 0.19 + 2.1) * 0.12 + Math.sin(x * 0.53 + z * 0.41) * 0.05;
}

/** A snowy mountain range north of the city (like the Ala-Too seen from Bishkek). Snow line drops in winter. */
export function Mountains({ season }: { season: string }) {
  const geo = useMemo(() => {
    const W = 620, D = 170, SX = 150, SZ = 48;
    const g = new THREE.PlaneGeometry(W, D, SX, SZ).rotateX(-Math.PI / 2);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    const z0 = -HALF - 75; // near edge of the range
    const snowLine = season === "winter" ? 14 : season === "spring" ? 26 : season === "autumn" ? 30 : 36;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), lz = pos.getZ(i); // lz in [-D/2, D/2]
      const depth = (D / 2 - lz) / D; // 0 at near edge → 1 far
      const ridge = Math.sin(Math.min(1, depth * 1.6) * Math.PI * 0.5); // rises from the plain
      const peaks = 0.55 + noise2(x, lz) + Math.max(0, Math.sin(x * 0.028 + 0.4)) * 0.35;
      const h = Math.max(0, ridge * peaks * 62 * (0.75 + depth * 0.5));
      pos.setXYZ(i, x, h - 0.5, z0 - (D / 2 - lz));
      const n = Math.sin(x * 1.7 + lz * 2.3) * 0.5 + 0.5;
      if (h > snowLine + n * 6) c.copy(SNOW);
      else if (h < 5) c.copy(GRASS).lerp(ROCK, h / 5);
      else c.copy(ROCK).lerp(ROCK_DARK, n * 0.6);
      colors.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    g.computeVertexNormals();
    return g;
  }, [season]);
  return (
    <mesh geometry={geo} receiveShadow={false}>
      <meshStandardMaterial vertexColors roughness={0.95} flatShading />
    </mesh>
  );
}
