import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Sky, SoftShadows } from "@react-three/drei";
import { Sky as SkyObject } from "three/examples/jsm/objects/Sky.js";
import { enhanceMaterial, setSurfaceDetail } from "./surfaces";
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
  const { gl } = useThree();
  // Image-based lighting from a physically based sky: rendered into an environment map (like an
  // HDRI) and refreshed as the sun moves, so metal and glass reflect the real sky colour.
  const env = useMemo(() => {
    const skyScene = new THREE.Scene();
    const sky = new SkyObject(); sky.scale.setScalar(1000); skyScene.add(sky);
    const u = sky.material.uniforms;
    u.turbidity.value = 5; u.rayleigh.value = 1.4; u.mieCoefficient.value = 0.005; u.mieDirectionalG.value = 0.8;
    return { skyScene, sky, pmrem: new THREE.PMREMGenerator(gl), target: null as THREE.WebGLRenderTarget | null, lastDir: new THREE.Vector3(), lastAt: -100 };
  }, [gl]);
  useEffect(() => () => { env.target?.dispose(); env.pmrem.dispose(); scene.environment = null; }, [env, scene]);
  useEffect(() => { setSurfaceDetail(high ? 1 : 0); }, [high]);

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
    weather.sunDir.copy(n > 0.6 ? new THREE.Vector3(-60, 80, -30) : sunPos).normalize();
    const elev = Math.max(0, sunPos.y / sunPos.length());
    weather.golden = n > 0.8 ? 0 : Math.max(0, 1 - elev / 0.45) * (1 - n * 1.2);
    // refresh the sky environment map when the sun has moved enough (cheap enough every few seconds)
    if (env.lastDir.angleTo(sunPos) > (high ? 0.04 : 0.12) || t - env.lastAt > (high ? 8 : 25)) {
      env.lastDir.copy(sunPos); env.lastAt = t;
      env.sky.material.uniforms.sunPosition.value.copy(sunPos);
      env.sky.material.uniforms.turbidity.value = 4 + gloom * 10;
      const next = env.pmrem.fromScene(env.skyScene, 0, 1, 2000);
      env.target?.dispose(); env.target = next;
      scene.environment = next.texture;
    }
    (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = THREE.MathUtils.lerp(0.5, 0.08, n) * (1 - gloom * 0.4);
    if (sun.current) {
      const dusk = Math.max(0, 1 - Math.abs(n - 0.35) * 3) * (n > 0 && n < 1 ? 1 : 0);
      sun.current.position.copy(n > 0.6 ? new THREE.Vector3(-60, 80, -30) : sunPos);
      sun.current.color.copy(SUN_DAY).lerp(SUN_DUSK, dusk).lerp(MOON, Math.max(0, n - 0.5) * 2);
      sun.current.intensity = THREE.MathUtils.lerp(2.1, 0.35, n) * (1 - gloom * 0.7);
    }
    // the sky environment now does most of the ambient light; the hemisphere fills in
    if (hemi.current) hemi.current.intensity = THREE.MathUtils.lerp(0.45, 0.22, n) * (1 - gloom * 0.25) + weather.flash * 2.5;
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
        if (high && m && !Array.isArray(m)) enhanceMaterial(m);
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
        shadow-radius={6}
        shadow-camera-left={-70}
        shadow-camera-right={70}
        shadow-camera-top={70}
        shadow-camera-bottom={-70}
        shadow-camera-far={260}
        shadow-bias={-0.0004}
        shadow-normalBias={0.04}
      />
      {season === "winter" && <Snow count={high ? 2500 : 900} />}
      {high && <SoftShadows size={22} samples={10} focus={0.4} />}
      {high && <LightShafts />}
      {high && <DustMotes />}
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

// ───────────────────────── Volumetric light: sun shafts ─────────────────────────
const shaftTex = (() => {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas"); c.width = 64; c.height = 256;
  const g = c.getContext("2d")!;
  const lin = g.createLinearGradient(0, 0, 0, 256); lin.addColorStop(0, "rgba(255,255,255,0)"); lin.addColorStop(0.25, "rgba(255,255,255,1)"); lin.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = lin; g.fillRect(0, 0, 64, 256);
  g.globalCompositeOperation = "destination-in";
  const side = g.createLinearGradient(0, 0, 64, 0); side.addColorStop(0, "rgba(0,0,0,0)"); side.addColorStop(0.5, "rgba(0,0,0,1)"); side.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = side; g.fillRect(0, 0, 64, 256);
  return new THREE.CanvasTexture(c);
})();

/**
 * God rays: soft beams of sunlight slanting through the air, strongest at sunrise / sunset and
 * after rain. Additive, camera-facing quads aligned to the sun direction (cheap "volumetric" look).
 */
function LightShafts() {
  const N = 9;
  const group = useRef<THREE.Group>(null);
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ map: shaftTex, color: "#ffe2b0", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }), []);
  const geo = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const seeds = useMemo(() => Array.from({ length: N }, (_, i) => ({ x: (Math.sin(i * 12.9) * 0.5) * 70, z: (Math.cos(i * 7.3) * 0.5) * 70, w: 3 + (i % 3) * 2.5, ph: i * 1.7 })), []);
  const tmp = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, clock }) => {
    const g = group.current;
    if (!g) return;
    const strength = (0.25 + weather.golden * 0.75) * (1 - weather.night) * (1 - weather.precip) * (0.4 + Math.min(0.6, weather.clouds));
    mat.opacity = strength * 0.11;
    mat.color.set(weather.golden > 0.5 ? "#ffc58a" : "#fff0d0");
    g.visible = strength > 0.03;
    g.children.forEach((m, i) => {
      const s = seeds[i];
      tmp.set(s.x, 0, s.z).addScaledVector(weather.sunDir, 45);
      m.position.copy(tmp);
      m.up.copy(weather.sunDir);
      m.lookAt(camera.position);
      m.scale.set(s.w * (0.8 + 0.2 * Math.sin(clock.elapsedTime * 0.2 + s.ph)), 110, 1);
    });
  });
  return <group ref={group}>{seeds.map((_, i) => <mesh key={i} geometry={geo} material={mat} renderOrder={5} frustumCulled={false} />)}</group>;
}

// ───────────────────────── Floating dust in the sunlight ─────────────────────────
function DustMotes() {
  const count = 500;
  const ref = useRef<THREE.Points>(null);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) { p[i * 3] = (Math.random() - 0.5) * 90; p[i * 3 + 1] = Math.random() * 12; p[i * 3 + 2] = (Math.random() - 0.5) * 90; }
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    return g;
  }, []);
  const mat = useMemo(() => new THREE.PointsMaterial({ color: "#fff3d6", size: 0.09, sizeAttenuation: true, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }), []);
  useFrame(({ clock }, dt) => {
    const a = geo.attributes.position as THREE.BufferAttribute, arr = a.array as Float32Array, t = clock.elapsedTime;
    const wx = Math.cos(weather.windDir) * weather.wind * 0.6, wz = Math.sin(weather.windDir) * weather.wind * 0.6;
    for (let i = 0; i < count; i++) {
      arr[i * 3] += (wx + Math.sin(t * 0.5 + i) * 0.15) * dt;
      arr[i * 3 + 1] += Math.sin(t * 0.7 + i * 1.3) * 0.08 * dt;
      arr[i * 3 + 2] += (wz + Math.cos(t * 0.4 + i) * 0.15) * dt;
      if (arr[i * 3] > 45) arr[i * 3] -= 90; if (arr[i * 3] < -45) arr[i * 3] += 90;
      if (arr[i * 3 + 2] > 45) arr[i * 3 + 2] -= 90; if (arr[i * 3 + 2] < -45) arr[i * 3 + 2] += 90;
    }
    a.needsUpdate = true;
    mat.opacity = (0.25 + weather.golden * 0.5) * (1 - weather.night) * (1 - weather.precip);
  });
  return <points ref={ref} geometry={geo} material={mat} frustumCulled={false} />;
}
