import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Sky } from "@react-three/drei";
import * as THREE from "three";
import type { DayNight, Season } from "../store/catalog";
import { updateWeather, weather } from "./weather";

/** One in-game day lasts 6 minutes: long day, dusk, short night, dawn. */
const DAY_SECONDS = 360;
/** 0 = full day … 1 = deep night, for a phase 0..1 of the day. */
function nightness(phase: number): number {
  const s = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  if (phase < 0.66) return 0;
  if (phase < 0.76) return s(0.66, 0.76, phase); // dusk
  if (phase < 0.92) return 1; // night
  return 1 - s(0.92, 1, phase); // dawn
}

const DAY_BG = new THREE.Color("#a9d3f2"), NIGHT_BG = new THREE.Color("#0b1530");
const DAY_FOG = new THREE.Color("#c4e0f5"), NIGHT_FOG = new THREE.Color("#101b38"), RAIN_BG = new THREE.Color("#8d9aa8");
const SUN_DAY = new THREE.Color("#fff4e0"), SUN_DUSK = new THREE.Color("#ff9a5a"), MOON = new THREE.Color("#9fb4ff");
const SKIP_EMISSIVE = new Set(["taillight", "sirenA", "sirenB", "lightRed", "lightBlue"]);
const WINDOW_GLOW = new THREE.Color("#ffc46b");
/** ?time=night / ?time=dusk in the address bar shows that time of day (for teachers' demos). */
const forced = (() => { const v = new URLSearchParams(location.search).get("time"); return v === "night" ? 0.84 : v === "dusk" ? 0.71 : v === "day" ? 0.3 : null; })();
/** Foliage / grass materials recoloured by season (shared by every copy of a model, so this is cheap). */
const SEASON_COLORS: Record<Season, Record<string, string | null>> = {
  summer: { leaf: null, leaf2: null, grass: null },
  autumn: { leaf: "#c8742c", leaf2: "#e0a43a", grass: "#9a9a4e" },
  winter: { leaf: "#e9f0f2", leaf2: "#d6e2e6", grass: "#e6edf0" },
};

/**
 * Sky, sun/moon, fog and night lighting. At night windows, lamps and signs glow brighter
 * (their emissive strength is raised); in winter it snows and foliage turns white.
 */
/** Shared uniform: how lit the office windows are (0 by day → 1 at night). */
const officeNight = { value: 0 };
/**
 * Glass curtain walls of offices and towers get a pattern of lit windows at night: a grid of
 * floors × bays from the world position, each window on or off by a hash (no textures needed).
 */
function patchCurtain(m: THREE.MeshStandardMaterial) {
  if (m.userData.curtainPatched) return;
  m.userData.curtainPatched = true;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uOfficeNight = officeNight;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vCurtainPos;\nvarying vec3 vCurtainN;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vec4 cw = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          cw = instanceMatrix * cw;
        #endif
        vCurtainPos = (modelMatrix * cw).xyz;
        vCurtainN = normalize(mat3(modelMatrix) * objectNormal);`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vCurtainPos;\nvarying vec3 vCurtainN;\nuniform float uOfficeNight;\nfloat cHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }")
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        if (uOfficeNight > 0.01 && abs(vCurtainN.y) < 0.5) {
          float along = abs(vCurtainN.x) > abs(vCurtainN.z) ? vCurtainPos.z : vCurtainPos.x;
          vec2 cell = vec2(floor(along / 0.42), floor(vCurtainPos.y / 0.62));
          vec2 f = vec2(fract(along / 0.42), fract(vCurtainPos.y / 0.62));
          float win = step(0.12, f.x) * step(f.x, 0.88) * step(0.18, f.y) * step(f.y, 0.82);
          float on = step(0.42, cHash(cell + floor(vCurtainPos.xz * 0.05) * 17.0));
          vec3 warm = mix(vec3(1.0, 0.78, 0.45), vec3(0.75, 0.88, 1.0), step(0.8, cHash(cell * 1.7)));
          totalEmissiveRadiance += warm * win * on * uOfficeNight * 1.1;
        }`);
  };
  m.needsUpdate = true;
}

export function Atmosphere({ high, dayNight, season, weatherMode = "auto", storm = false, outage = false }: { high: boolean; dayNight: DayNight; season: Season; weatherMode?: "auto" | "clear"; storm?: boolean; outage?: boolean }) {
  const { scene } = useThree();
  const sun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const sky = useRef<THREE.Mesh>(null);
  const lastScan = useRef(-10);
  const glowing = useRef<THREE.MeshStandardMaterial[]>([]);
  const windows = useRef<THREE.MeshStandardMaterial[]>([]);
  const bg = useMemo(() => new THREE.Color(), []);
  const fogC = useMemo(() => new THREE.Color(), []);

  useEffect(() => {
    scene.background = new THREE.Color(DAY_BG);
    scene.fog = new THREE.Fog(DAY_FOG, 140, 380);
    return () => { scene.fog = null; };
  }, [scene]);

  // Season colours on shared materials.
  useEffect(() => {
    const apply = () => scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats as THREE.MeshStandardMaterial[]) {
        const target = SEASON_COLORS[season][m?.name];
        if (target === undefined || !m.color) continue;
        if (!m.userData.baseColor) m.userData.baseColor = m.color.getHex();
        m.color.set(target ?? m.userData.baseColor);
      }
    });
    apply();
    const id = setInterval(apply, 3000); // newly placed buildings
    return () => clearInterval(id);
  }, [scene, season]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const phase = forced ?? (dayNight === "day" ? 0.3 : ((t + DAY_SECONDS * 0.25) % DAY_SECONDS) / DAY_SECONDS);
    const n = nightness(phase);
    updateWeather(t, weatherMode, storm);
    weather.night = n; weather.phase = phase; weather.outage = outage;
    const gloom = weather.clouds * 0.35 + weather.precip * 0.35; // overcast / rain darkens the day
    // sun path: rises in the east, sets in the west during the "day" part of the phase
    const dayT = Math.min(1, phase / 0.76);
    const ang = dayT * Math.PI;
    const sunPos = new THREE.Vector3(Math.cos(ang) * 90, Math.max(-20, Math.sin(ang) * 85) + 6, 40);
    if (sun.current) {
      const dusk = Math.max(0, 1 - Math.abs(n - 0.35) * 3) * (n > 0 && n < 1 ? 1 : 0);
      sun.current.position.copy(n > 0.6 ? new THREE.Vector3(-60, 80, -30) : sunPos);
      sun.current.color.copy(SUN_DAY).lerp(SUN_DUSK, dusk).lerp(MOON, Math.max(0, n - 0.5) * 2);
      sun.current.intensity = THREE.MathUtils.lerp(2.1, 0.35, n) * (1 - gloom * 0.7);
    }
    if (hemi.current) hemi.current.intensity = THREE.MathUtils.lerp(0.85, 0.28, n) * (1 - gloom * 0.25) + weather.flash * 2.5;
    const u = (sky.current?.material as THREE.ShaderMaterial | undefined)?.uniforms;
    if (u?.sunPosition) u.sunPosition.value.copy(sunPos);
    bg.copy(DAY_BG).lerp(RAIN_BG, gloom).lerp(NIGHT_BG, n); fogC.copy(DAY_FOG).lerp(RAIN_BG, gloom).lerp(NIGHT_FOG, n);
    if (sky.current) sky.current.visible = n < 0.97 && gloom < 0.55;
    if (scene.fog) (scene.fog as THREE.Fog).far = 380 - weather.precip * 200;
    if (scene.background instanceof THREE.Color) scene.background.copy(bg);
    if (scene.fog) (scene.fog as THREE.Fog).color.copy(fogC);
    // collect glowing materials every few seconds, then scale them with the night
    if (t - lastScan.current > 3) {
      lastScan.current = t;
      const list: THREE.MeshStandardMaterial[] = [];
      const panes: THREE.MeshStandardMaterial[] = [];
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const m = mesh.material as THREE.MeshStandardMaterial;
        // dark window glass of buildings lights up at night (vehicles are marked noGlow)
        if (m && !Array.isArray(m) && m.name === "glass" && !m.userData.noGlow && m.emissive) { panes.push(m); return; }
        if (m && !Array.isArray(m) && m.name === "curtain") patchCurtain(m);
        if (!m || Array.isArray(m) || !m.emissive || SKIP_EMISSIVE.has(m.name)) return;
        if (m.userData.baseEI === undefined) { if (m.emissiveIntensity <= 0 || m.emissive.getHex() === 0) return; m.userData.baseEI = m.emissiveIntensity; }
        list.push(m);
      });
      glowing.current = [...new Set(list)];
      windows.current = [...new Set(panes)];
    }
    // power outage: the city's lights go out
    const glow = outage ? 0.05 : 1 + 2.6 * Math.max(n, gloom * 0.5);
    for (const m of glowing.current) m.emissiveIntensity = m.userData.baseEI * glow;
    // at night (and in heavy gloom) the remaining windows glow warm too; off by day
    const pane = outage ? 0 : Math.max(n, gloom * 0.4) * 0.55;
    for (const m of windows.current) { m.emissive.set(WINDOW_GLOW); m.emissiveIntensity = pane; }
    officeNight.value = outage ? 0 : Math.min(1, Math.max(n * 1.3, (gloom - 0.35) * 1.5, 0));
  });

  return (
    <>
      <Sky ref={sky as never} distance={4500} sunPosition={[80, 60, 40]} turbidity={6} rayleigh={1.2} mieCoefficient={0.004} />
      <hemisphereLight ref={hemi} args={["#e8f2ff", "#5f7f4a", 0.85]} />
      <directionalLight
        ref={sun}
        position={[60, 85, 40]}
        intensity={2.1}
        color="#fff4e0"
        castShadow={high}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-70}
        shadow-camera-right={70}
        shadow-camera-top={70}
        shadow-camera-bottom={-70}
        shadow-camera-far={260}
        shadow-bias={-0.0004}
        shadow-normalBias={0.04}
      />
      {season === "winter" && <Snow count={high ? 2500 : 900} />}
    </>
  );
}

/** Falling snow around the city (one Points object, moved on the GPU-friendly CPU path). */
function Snow({ count }: { count: number }) {
  const ref = useRef<THREE.Points>(null);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) { p[i * 3] = (Math.random() - 0.5) * 140; p[i * 3 + 1] = Math.random() * 60; p[i * 3 + 2] = (Math.random() - 0.5) * 140; }
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    return g;
  }, [count]);
  useFrame(({ clock }, dt) => {
    const a = geo.attributes.position as THREE.BufferAttribute;
    const arr = a.array as Float32Array;
    const t = clock.elapsedTime;
    for (let i = 0; i < count; i++) {
      arr[i * 3 + 1] -= dt * (3 + (i % 5) * 0.5);
      arr[i * 3] += Math.sin(t * 0.7 + i) * dt * 0.6;
      if (arr[i * 3 + 1] < 0) arr[i * 3 + 1] = 60;
    }
    a.needsUpdate = true;
  });
  useFrame(() => { const m = ref.current?.material as THREE.PointsMaterial | undefined; if (m) m.opacity = 0.35 + 0.6 * weather.precip; });
  return (
    <points ref={ref} geometry={geo} frustumCulled={false}>
      <pointsMaterial color="#ffffff" size={0.35} sizeAttenuation transparent opacity={0.85} depthWrite={false} />
    </points>
  );
}
