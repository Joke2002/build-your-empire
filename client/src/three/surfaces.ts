// Physically based surfaces without any texture files:
//  • procedural, tileable noise → normal maps (bumpy concrete, stone grain, wood fibres, asphalt)
//  • the same noise drives roughness variation (worn patches)
//  • applied tri-planar from the world position, so the generated models need no UV maps
//  • metal shines, stone/wood/plaster stay matte (roughness + metalness per material kind)
//  • leaves let the sun shine through (fake subsurface scattering)
import * as THREE from "three";

// ───────────────────────── tileable fBm noise ─────────────────────────
function hash(x: number, y: number, s: number) { const h = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return h - Math.floor(h); }
/** Value noise that tiles every `period` cells. */
function vnoise(x: number, y: number, period: number, seed: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const w = (a: number) => ((a % period) + period) % period;
  const a = hash(w(xi), w(yi), seed), b = hash(w(xi + 1), w(yi), seed), c = hash(w(xi), w(yi + 1), seed), d = hash(w(xi + 1), w(yi + 1), seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

type Kind = "fine" | "stone" | "wood";
/** Height field (0..1) of size×size for a surface kind; tiles seamlessly. */
function heightField(size: number, kind: Kind): Float32Array {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let v = 0, amp = 0.5, f = kind === "fine" ? 8 : 4, sum = 0;
    for (let o = 0; o < 5; o++) {
      const sx = kind === "wood" ? f * 0.25 : f; // wood: long fibres along x
      v += amp * vnoise((x / size) * sx, (y / size) * f * (kind === "wood" ? 4 : 1), Math.max(1, Math.round(kind === "wood" ? sx : f)), o + (kind === "stone" ? 11 : kind === "wood" ? 23 : 3));
      sum += amp; amp *= 0.55; f *= 2;
    }
    v /= sum;
    if (kind === "stone") v = Math.pow(v, 1.6) + 0.15 * Math.abs(Math.sin(v * 18)); // pits and veins
    if (kind === "wood") v = 0.5 + 0.5 * Math.sin(v * 22 + (y / size) * 40);
    h[y * size + x] = v;
  }
  return h;
}

/** RGBA texture: normal in RGB, roughness variation in A. */
function detailTexture(kind: Kind, strength: number): THREE.DataTexture {
  const size = 128;
  const h = heightField(size, kind);
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * strength, dy = (at(x, y + 1) - at(x, y - 1)) * strength;
    const n = new THREE.Vector3(-dx, -dy, 1).normalize();
    const i = (y * size + x) * 4;
    data[i] = (n.x * 0.5 + 0.5) * 255; data[i + 1] = (n.y * 0.5 + 0.5) * 255; data[i + 2] = (n.z * 0.5 + 0.5) * 255;
    data[i + 3] = at(x, y) * 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

let TEX: Record<Kind, THREE.DataTexture> | null = null;
function textures() { return (TEX ??= { fine: detailTexture("fine", 5), stone: detailTexture("stone", 9), wood: detailTexture("wood", 4) }); }

// ───────────────────────── material kinds ─────────────────────────
interface Look { kind: Kind; scale: number; normal: number; rough: [number, number]; metal?: number; roughVar: number }
const METAL = /^(metal|chrome|rim|hub|frame|steel|rail|pipe|antenna|ladder|bronze|plaque|signPole|pole)/i;
const LOOKS: { test: RegExp; look: Look }[] = [
  { test: /^(glass|curtain|glassLit|windshield)/i, look: { kind: "fine", scale: 0.4, normal: 0.04, rough: [0.04, 0.08], metal: 0.6, roughVar: 0.1 } },
  { test: METAL, look: { kind: "fine", scale: 1.5, normal: 0.12, rough: [0.15, 0.3], metal: 0.95, roughVar: 0.35 } },
  { test: /^(body|car|paint|policeBlue|amb|truck|bus)/i, look: { kind: "fine", scale: 0.6, normal: 0.04, rough: [0.15, 0.22], metal: 0.6, roughVar: 0.15 } },
  { test: /(wood|bench|log|plank|door|trunk|fence|deck|bark)/i, look: { kind: "wood", scale: 1.6, normal: 0.6, rough: [0.75, 0.9], metal: 0, roughVar: 0.25 } },
  { test: /(stone|granite|rock|brick|cobble|pedestal|marble|paving|plaza|tile|kerb|curb)/i, look: { kind: "stone", scale: 0.9, normal: 0.7, rough: [0.82, 0.95], metal: 0, roughVar: 0.2 } },
  { test: /(asphalt|road|parking|lot|ground|dirt|sand|track)/i, look: { kind: "fine", scale: 1.2, normal: 0.55, rough: [0.88, 0.98], metal: 0, roughVar: 0.15 } },
  { test: /(roof|shingle)/i, look: { kind: "stone", scale: 1.3, normal: 0.5, rough: [0.7, 0.85], metal: 0, roughVar: 0.3 } },
  { test: /(wall|concrete|plaster|facade|base|trim|parapet|frame2|column|stucco|accent|white|cream)/i, look: { kind: "fine", scale: 0.8, normal: 0.45, rough: [0.78, 0.9], metal: 0, roughVar: 0.25 } },
  { test: /^(tire|tyre|rubber)/i, look: { kind: "fine", scale: 3, normal: 0.4, rough: [0.9, 0.95], metal: 0, roughVar: 0.1 } },
];

const shared = { strength: { value: 1 } };
/** Overall surface detail strength (0 turns it off, used by the low quality setting). */
export function setSurfaceDetail(v: number) { shared.strength.value = v; }

/** Adds tri-planar normal + roughness detail to a material, keeping any shader patch it already has. */
export function enhanceMaterial(m: THREE.MeshStandardMaterial) {
  if (!m || !(m as THREE.MeshStandardMaterial).isMeshStandardMaterial || m.userData.surfaced) return;
  m.userData.surfaced = true;
  if (m.transparent && m.opacity < 0.9) return;
  const name = m.name ?? "";
  const hit = LOOKS.find((l) => l.test.test(name));
  if (!hit) return;
  const look = hit.look;
  // physically sensible roughness / metalness
  m.roughness = THREE.MathUtils.clamp(m.roughness, look.rough[0], look.rough[1]);
  if (look.metal !== undefined) m.metalness = look.metal;
  m.envMapIntensity = look.metal && look.metal > 0.5 ? 1.2 : 0.7;
  if (look.normal < 0.05) return; // glass & paint: just the PBR values
  const tex = textures()[look.kind];
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev?.call(m, sh, r);
    sh.uniforms.uSurfTex = { value: tex };
    sh.uniforms.uSurfScale = { value: look.scale };
    sh.uniforms.uSurfNormal = { value: look.normal };
    sh.uniforms.uSurfRough = { value: look.roughVar };
    sh.uniforms.uSurfOn = shared.strength;
    if (!sh.vertexShader.includes("vSurfPos")) {
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vSurfPos;\nvarying vec3 vSurfN;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
          vec4 sw = vec4(transformed, 1.0);
          vec3 sn = objectNormal;
          #ifdef USE_INSTANCING
            sw = instanceMatrix * sw; sn = mat3(instanceMatrix) * sn;
          #endif
          vSurfPos = (modelMatrix * sw).xyz;
          vSurfN = normalize(mat3(modelMatrix) * sn);`);
    }
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vSurfPos; varying vec3 vSurfN;
        uniform sampler2D uSurfTex; uniform float uSurfScale, uSurfNormal, uSurfRough, uSurfOn;
        vec4 surfSample(out vec3 wnOut) {
          vec3 wn = normalize(vSurfN);
          vec3 bw = pow(abs(wn), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
          vec4 tx = texture2D(uSurfTex, vSurfPos.zy * uSurfScale);
          vec4 ty = texture2D(uSurfTex, vSurfPos.xz * uSurfScale);
          vec4 tz = texture2D(uSurfTex, vSurfPos.xy * uSurfScale);
          // whiteout blend of the three tangent-space normals into world space
          vec3 nx = tx.xyz * 2.0 - 1.0, ny = ty.xyz * 2.0 - 1.0, nz = tz.xyz * 2.0 - 1.0;
          nx = vec3(nx.xy + wn.zy, abs(nx.z) * wn.x);
          ny = vec3(ny.xy + wn.xz, abs(ny.z) * wn.y);
          nz = vec3(nz.xy + wn.xy, abs(nz.z) * wn.z);
          wnOut = normalize(nx.zyx * bw.x + ny.xzy * bw.y + nz.xyz * bw.z);
          return tx * bw.x + ty * bw.y + tz * bw.z;
        }`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        vec3 surfWN; vec4 surfS = surfSample(surfWN);
        roughnessFactor = clamp(roughnessFactor * (1.0 + (surfS.a - 0.5) * 2.0 * uSurfRough * uSurfOn), 0.03, 1.0);`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        {
          vec3 surfViewN = normalize((viewMatrix * vec4(surfWN, 0.0)).xyz);
          normal = normalize(mix(normal, surfViewN, uSurfNormal * uSurfOn));
        }`);
    // roughness is read before the normal maps: make sure the sample exists for both
    if (!sh.fragmentShader.includes("surfS = surfSample")) return;
  };
  const prevKey = m.customProgramCacheKey?.bind(m);
  m.customProgramCacheKey = () => `${prevKey ? prevKey() : ""}|surf:${look.kind}`;
  m.needsUpdate = true;
}

// ───────────────────────── leaves: light shining through ─────────────────────────
export const foliageLight = { sunDir: { value: new THREE.Vector3(0.5, 0.7, 0.3) }, sunColor: { value: new THREE.Color("#fff4e0") }, amount: { value: 1 } };
/** Shader lines (for the leaf material patch) that add back-lit translucency: subsurface scattering, faked. */
export const LEAF_SSS_UNIFORMS = "uniform vec3 uSunDirV; uniform vec3 uSunCol; uniform float uSSS;";
export const LEAF_SSS_CODE = `
  {
    vec3 V = normalize(vViewPosition);
    vec3 Ls = normalize(uSunDirV);
    // light arriving from behind the leaf (seen against the sun) and light passing through thin leaves
    float back = pow(clamp(dot(-V, -Ls) * 0.5 + 0.5, 0.0, 1.0), 6.0);
    float thru = clamp(dot(-normal, Ls), 0.0, 1.0);
    vec3 sss = diffuseColor.rgb * uSunCol * (back * 0.9 + thru * 0.35) * uSSS;
    totalEmissiveRadiance += sss * vec3(0.85, 1.0, 0.55);
  }`;
