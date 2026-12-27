import { forwardRef, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import { Bloom, EffectComposer, N8AO, SMAA, ToneMapping, Vignette } from "@react-three/postprocessing";
import { BlendFunction, Effect, ToneMappingMode } from "postprocessing";
import * as THREE from "three";
import { weather } from "./weather";

// ───────────────────────── Cinematic colour grade ─────────────────────────
// Lift / gamma / gain, a gentle filmic S-curve, teal shadows + warm highlights (split toning),
// a touch more saturation, and grading that follows the time of day: golden at sunrise/sunset,
// cool blue at night, slightly desaturated in the rain.
const gradeFrag = /* glsl */ `
uniform float uSat, uContrast, uWarm, uNight, uRain, uExposure;
vec3 splitTone(vec3 c, float luma) {
  vec3 shadowTint = vec3(-0.035, 0.012, 0.045);   // teal shadows
  vec3 highTint = vec3(0.05, 0.02, -0.04);        // warm highlights
  return c + shadowTint * (1.0 - smoothstep(0.0, 0.5, luma)) + highTint * smoothstep(0.45, 1.0, luma);
}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = inputColor.rgb * uExposure;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = splitTone(c, luma);
  // time of day
  c = mix(c, c * vec3(1.12, 0.98, 0.82), uWarm);           // golden hour
  c = mix(c, c * vec3(0.78, 0.9, 1.22), uNight * 0.6);      // moonlight blue
  // saturation (less in the rain)
  luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(luma), c, uSat - uRain * 0.25);
  // filmic S-curve around mid grey
  c = clamp(c, 0.0, 1.0);
  c = mix(c, c * c * (3.0 - 2.0 * c), uContrast);
  outputColor = vec4(c, inputColor.a);
}`;

class ColorGradeEffect extends Effect {
  constructor() {
    super("ColorGrade", gradeFrag, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ["uSat", new THREE.Uniform(1.12)], ["uContrast", new THREE.Uniform(0.35)], ["uWarm", new THREE.Uniform(0)],
        ["uNight", new THREE.Uniform(0)], ["uRain", new THREE.Uniform(0)], ["uExposure", new THREE.Uniform(1)],
      ]),
    });
  }
}
const ColorGrade = forwardRef<ColorGradeEffect>(function ColorGrade(_, ref) {
  const effect = useMemo(() => new ColorGradeEffect(), []);
  useFrame(() => {
    const u = effect.uniforms;
    u.get("uWarm")!.value = THREE.MathUtils.lerp(u.get("uWarm")!.value, weather.golden * 0.55, 0.05);
    u.get("uNight")!.value = weather.night;
    u.get("uRain")!.value = weather.precip;
    u.get("uExposure")!.value = 1 + weather.flash * 0.8;
  });
  return <primitive ref={ref} object={effect} dispose={null} />;
});

/**
 * Post-processing (high quality only): ambient occlusion in corners and under objects (N8AO),
 * bloom on lights, the colour grade, a soft vignette and SMAA anti-aliasing.
 */
export function PostFX() {
  return (
    <EffectComposer multisampling={0} enableNormalPass={false}>
      <N8AO halfRes aoRadius={2.2} distanceFalloff={0.6} intensity={2.2} aoSamples={12} denoiseSamples={4} color="#1a1408" />
      <Bloom mipmapBlur intensity={0.6} luminanceThreshold={1.6} luminanceSmoothing={0.3} radius={0.65} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      <ColorGrade />
      <Vignette eskil={false} offset={0.25} darkness={0.55} />
      <SMAA />
    </EffectComposer>
  );
}
