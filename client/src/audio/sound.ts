// Tiny procedural sound engine (Web Audio, no audio files): rain, stadium crowd, sirens and
// fireworks. Off by default; turned on from the game menu (a user gesture, as browsers require).
import * as THREE from "three";

/** Positions written by the 3D scene every frame; the engine turns them into volumes. */
export const soundSources = {
  sirens: [] as THREE.Vector3[],
  crowds: [] as THREE.Vector3[],
  listener: new THREE.Vector3(),
  rain: 0,
  day: 1,
};

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;
let rainGain: GainNode | null = null, crowdGain: GainNode | null = null, sirenGain: GainNode | null = null, siren: OscillatorNode | null = null;
let enabled = false;

function noiseSource(c: AudioContext) {
  const src = c.createBufferSource();
  src.buffer = noise; src.loop = true; src.start();
  return src;
}

export function setSoundEnabled(on: boolean) {
  enabled = on;
  if (on && !ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0.6; master.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // rain: high-passed noise
    const r = noiseSource(ctx); const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 1200;
    rainGain = ctx.createGain(); rainGain.gain.value = 0; r.connect(hp).connect(rainGain).connect(master);
    // crowd: band-passed noise that swells
    const cr = noiseSource(ctx); const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 700; bp.Q.value = 0.8;
    crowdGain = ctx.createGain(); crowdGain.gain.value = 0; cr.connect(bp).connect(crowdGain).connect(master);
    // siren: two-tone oscillator
    siren = ctx.createOscillator(); siren.type = "triangle"; siren.frequency.value = 650;
    sirenGain = ctx.createGain(); sirenGain.gain.value = 0; siren.connect(sirenGain).connect(master); siren.start();
  }
  if (ctx) void (on ? ctx.resume() : ctx.suspend());
}

const near = (list: THREE.Vector3[], at: THREE.Vector3, range: number) => list.reduce((best, p) => Math.max(best, 1 - Math.min(1, p.distanceTo(at) / range)), 0);

/** Called every frame by the scene. */
export function updateSound(t: number) {
  if (!enabled || !ctx || !rainGain || !crowdGain || !sirenGain || !siren) return;
  const now = ctx.currentTime;
  rainGain.gain.setTargetAtTime(soundSources.rain * 0.22, now, 0.3);
  const crowd = near(soundSources.crowds, soundSources.listener, 60) * soundSources.day;
  crowdGain.gain.setTargetAtTime(crowd * (0.12 + 0.08 * Math.max(0, Math.sin(t * 0.4))), now, 0.4);
  const s = near(soundSources.sirens, soundSources.listener, 45);
  sirenGain.gain.setTargetAtTime(s * 0.05, now, 0.2);
  siren.frequency.setTargetAtTime(Math.floor(t * 2) % 2 ? 650 : 900, now, 0.02);
}

/** A firework pop at a position (louder when close). */
export function popSound(at: THREE.Vector3) {
  if (!enabled || !ctx || !master || !noise) return;
  const vol = 1 - Math.min(1, at.distanceTo(soundSources.listener) / 140);
  if (vol <= 0) return;
  const src = ctx.createBufferSource(); src.buffer = noise;
  const g = ctx.createGain(); const now = ctx.currentTime;
  g.gain.setValueAtTime(0.35 * vol, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
  const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 900;
  src.connect(lp).connect(g).connect(master); src.start(now, Math.random()); src.stop(now + 0.7);
}
