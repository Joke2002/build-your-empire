// Procedural city sound (Web Audio, no audio files): traffic hum and horns near roads, children
// playing near parks and schools, crowds at the stadium and bazaar, rain and thunder, sirens of
// police / ambulance / fire trucks, fireworks, and the New Year caravan's music. Every source has a
// position in the 3D city; its loudness depends on how close the camera is (zooming in = louder).
import * as THREE from "three";

/** Written by the 3D scene every frame. */
export const soundSources = {
  sirens: [] as THREE.Vector3[],
  cars: [] as THREE.Vector3[],
  kids: [] as THREE.Vector3[],
  crowds: [] as THREE.Vector3[],
  music: null as THREE.Vector3 | null,
  listener: new THREE.Vector3(),
  rain: 0,
  day: 1,
  flash: 0,
};

const PREF = "bye.sound";
export const soundPref = { get: () => { try { return localStorage.getItem(PREF) !== "off"; } catch { return true; } }, set: (on: boolean) => { try { localStorage.setItem(PREF, on ? "on" : "off"); } catch { /* private mode */ } } };

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null, brown: AudioBuffer | null = null;
const g: Record<string, GainNode> = {};
let siren: OscillatorNode | null = null;
let kidsFilter: BiquadFilterNode | null = null;
let enabled = false;

function loopSource(buf: AudioBuffer) { const s = ctx!.createBufferSource(); s.buffer = buf; s.loop = true; s.start(0, Math.random() * buf.duration); return s; }
function chain(...nodes: AudioNode[]) { for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); return nodes[nodes.length - 1]; }
function gain(v = 0) { const n = ctx!.createGain(); n.gain.value = v; return n; }
function filter(type: BiquadFilterType, f: number, q = 0.7) { const n = ctx!.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n; }

function build() {
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AC) return false;
  ctx = new AC();
  master = gain(0.7); master.connect(ctx.destination);
  const len = ctx.sampleRate * 3;
  noise = ctx.createBuffer(1, len, ctx.sampleRate);
  brown = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = noise.getChannelData(0), b = brown.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) { d[i] = Math.random() * 2 - 1; last = (last + 0.02 * d[i]) / 1.02; b[i] = last * 3.5; }
  // rain: hiss
  g.rain = gain(); chain(loopSource(noise), filter("highpass", 1400), g.rain, master);
  // traffic: low engine rumble + tyre noise
  g.traffic = gain(); chain(loopSource(brown), filter("lowpass", 260), g.traffic, master);
  g.tyres = gain(); chain(loopSource(noise), filter("bandpass", 900, 0.4), g.tyres, master);
  // crowd: band-passed noise that swells
  g.crowd = gain(); chain(loopSource(noise), filter("bandpass", 650, 0.9), g.crowd, master);
  // children: brighter chatter band, its pitch wanders so it sounds like many voices
  kidsFilter = filter("bandpass", 1700, 2.5);
  g.kids = gain(); chain(loopSource(noise), kidsFilter, g.kids, master);
  // siren
  siren = ctx.createOscillator(); siren.type = "sawtooth"; siren.frequency.value = 700;
  g.siren = gain(); chain(siren, filter("lowpass", 2200), g.siren, master); siren.start();
  g.music = gain(); g.music.connect(master);
  return true;
}

export function setSoundEnabled(on: boolean) {
  enabled = on;
  if (on && !ctx && !build()) return;
  if (ctx) void (on ? ctx.resume() : ctx.suspend());
}
export const soundEnabled = () => enabled;

const closeness = (list: THREE.Vector3[], at: THREE.Vector3, range: number) => {
  let best = 0, sum = 0;
  for (const p of list) { const c = 1 - Math.min(1, p.distanceTo(at) / range); if (c > 0) { sum += c; if (c > best) best = c; } }
  return { best, sum };
};

// ── one-shot sounds ──
function tone(freq: number, dur: number, vol: number, type: OscillatorType = "square", when = 0, out: AudioNode | null = master) {
  if (!ctx || !out) return;
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
  const e = gain(0); e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(vol, t + 0.01); e.gain.setValueAtTime(vol, t + dur * 0.8); e.gain.linearRampToValueAtTime(0, t + dur);
  o.connect(e).connect(out); o.start(t); o.stop(t + dur + 0.02);
}
function horn(vol: number) { const f = 380 + Math.random() * 120; tone(f, 0.28, vol * 0.25, "square"); tone(f * 1.26, 0.28, vol * 0.18, "square"); if (Math.random() < 0.4) { tone(f, 0.18, vol * 0.25, "square", 0.38); tone(f * 1.26, 0.18, vol * 0.18, "square", 0.38); } }
function kidShout(vol: number) {
  if (!ctx || !master) return;
  const t = ctx.currentTime, o = ctx.createOscillator(); o.type = "triangle";
  const f = 520 + Math.random() * 500;
  o.frequency.setValueAtTime(f, t); o.frequency.linearRampToValueAtTime(f * (Math.random() < 0.5 ? 1.5 : 0.75), t + 0.25);
  const lfo = ctx.createOscillator(); lfo.frequency.value = 9 + Math.random() * 6; const lg = gain(f * 0.04); lfo.connect(lg).connect(o.frequency); lfo.start(t); lfo.stop(t + 0.4);
  const e = gain(0); e.gain.linearRampToValueAtTime(vol * 0.12, t + 0.03); e.gain.exponentialRampToValueAtTime(0.0005, t + 0.35);
  o.connect(filter("lowpass", 3200)).connect(e).connect(master); o.start(t); o.stop(t + 0.4);
}
function thunder(vol: number) {
  if (!ctx || !master || !brown || !noise) return;
  const t = ctx.currentTime + 0.25 + Math.random() * 1.2;
  const crack = ctx.createBufferSource(); crack.buffer = noise;
  const ce = gain(0); ce.gain.setValueAtTime(vol * 0.5, t); ce.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
  crack.connect(filter("lowpass", 2500)).connect(ce).connect(master); crack.start(t, Math.random()); crack.stop(t + 0.4);
  const rumble = ctx.createBufferSource(); rumble.buffer = brown;
  const re = gain(0); re.gain.setValueAtTime(0, t); re.gain.linearRampToValueAtTime(vol * 1.4, t + 0.15); re.gain.exponentialRampToValueAtTime(0.001, t + 3.2);
  rumble.connect(filter("lowpass", 140)).connect(re).connect(master); rumble.start(t, Math.random()); rumble.stop(t + 3.3);
}
/** A firework pop at a position (louder when close). */
export function popSound(at: THREE.Vector3) {
  if (!enabled || !ctx || !master || !noise) return;
  const vol = 1 - Math.min(1, at.distanceTo(soundSources.listener) / 160);
  if (vol <= 0) return;
  const src = ctx.createBufferSource(); src.buffer = noise;
  const e = gain(0); const now = ctx.currentTime;
  e.gain.setValueAtTime(0.35 * vol, now); e.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
  src.connect(filter("lowpass", 900)).connect(e).connect(master); src.start(now, Math.random()); src.stop(now + 0.7);
}

// ── New Year caravan music: "Jingle Bells" (J. Pierpont, 1857 — public domain), synthesized ──
const N: Record<string, number> = { C4: 261.6, D4: 293.7, E4: 329.6, F4: 349.2, G4: 392, A4: 440, B4: 493.9, C5: 523.3, G3: 196, C3: 130.8, F3: 174.6 };
const TUNE: [string, number][] = [
  ["E4", 1], ["E4", 1], ["E4", 2], ["E4", 1], ["E4", 1], ["E4", 2], ["E4", 1], ["G4", 1], ["C4", 1.5], ["D4", 0.5], ["E4", 4],
  ["F4", 1], ["F4", 1], ["F4", 1.5], ["F4", 0.5], ["F4", 1], ["E4", 1], ["E4", 1], ["E4", 0.5], ["E4", 0.5], ["E4", 1], ["D4", 1], ["D4", 1], ["E4", 1], ["D4", 2], ["G4", 2],
  ["E4", 1], ["E4", 1], ["E4", 2], ["E4", 1], ["E4", 1], ["E4", 2], ["E4", 1], ["G4", 1], ["C4", 1.5], ["D4", 0.5], ["E4", 4],
  ["F4", 1], ["F4", 1], ["F4", 1.5], ["F4", 0.5], ["F4", 1], ["E4", 1], ["E4", 1], ["E4", 0.5], ["E4", 0.5], ["G4", 1], ["G4", 1], ["F4", 1], ["D4", 1], ["C4", 4],
];
const BEAT = 0.22;
let musicAt = 0, noteIdx = 0;
function scheduleMusic() {
  if (!ctx || !g.music) return;
  while (musicAt < ctx.currentTime + 0.4) {
    if (musicAt < ctx.currentTime) musicAt = ctx.currentTime + 0.05;
    const [n, beats] = TUNE[noteIdx % TUNE.length];
    const dur = beats * BEAT;
    tone(N[n], dur * 0.9, 0.16, "square", musicAt - ctx.currentTime, g.music);
    tone(N[n] * 2, dur * 0.5, 0.05, "triangle", musicAt - ctx.currentTime, g.music); // bell shimmer
    if (noteIdx % 2 === 0) tone([N.C3, N.G3, N.F3, N.G3][Math.floor(noteIdx / 8) % 4], dur * 0.8, 0.12, "triangle", musicAt - ctx.currentTime, g.music);
    musicAt += dur; noteIdx++;
  }
}

let lastT = 0, hornCd = 2, kidCd = 1, lastFlash = 0;
/** Called every frame by the scene. */
export function updateSound(t: number) {
  if (!enabled || !ctx) return;
  const dt = Math.min(0.1, t - lastT); lastT = t;
  const now = ctx.currentTime, L = soundSources.listener;
  // the camera's height: a city seen from far away is quieter
  const far = Math.min(1, Math.max(0, (L.y - 12) / 60));
  const near = 1 - far * 0.7;
  const set = (k: string, v: number, tc = 0.25) => g[k]?.gain.setTargetAtTime(Math.max(0, v), now, tc);

  set("rain", soundSources.rain * 0.25 * (0.6 + 0.4 * near));
  const cars = closeness(soundSources.cars, L, 26);
  set("traffic", Math.min(1, cars.sum * 0.25) * 0.55 * near);
  set("tyres", Math.min(1, cars.sum * 0.2) * 0.06 * near);
  const crowd = closeness(soundSources.crowds, L, 55).best * soundSources.day;
  set("crowd", crowd * (0.12 + 0.08 * Math.max(0, Math.sin(t * 0.4))) * near, 0.4);
  const kids = closeness(soundSources.kids, L, 30);
  const kidsVol = Math.min(1, kids.sum) * soundSources.day * (1 - soundSources.rain * 0.8) * near;
  set("kids", kidsVol * 0.05, 0.3);
  kidsFilter?.frequency.setTargetAtTime(1500 + Math.sin(t * 3.1) * 400 + Math.sin(t * 7.3) * 250, now, 0.05);
  const s = closeness(soundSources.sirens, L, 50).best;
  set("siren", s * 0.06 * (0.5 + 0.5 * near), 0.2);
  // wail: rises and falls; alternates with a two-tone "hi-lo"
  const wailing = Math.floor(t / 6) % 2 === 0;
  siren?.frequency.setTargetAtTime(wailing ? 650 + 450 * (0.5 + 0.5 * Math.sin(t * 2.2)) : (Math.floor(t * 2) % 2 ? 620 : 860), now, wailing ? 0.05 : 0.01);
  // horns now and then where cars are close
  hornCd -= dt;
  if (hornCd <= 0) { hornCd = 2 + Math.random() * 5; if (cars.best > 0.25) horn(cars.best * near); }
  // children's shouts and laughs
  kidCd -= dt;
  if (kidCd <= 0) { kidCd = 0.25 + Math.random() * 0.9; if (kidsVol > 0.05) kidShout(kidsVol); }
  // thunder follows each lightning flash
  if (soundSources.flash > 0.6 && lastFlash <= 0.6) thunder(0.5 + 0.5 * near);
  lastFlash = soundSources.flash;
  // the New Year caravan's music
  const m = soundSources.music ? 1 - Math.min(1, soundSources.music.distanceTo(L) / 45) : 0;
  set("music", m * 0.8 * (0.5 + 0.5 * near), 0.3);
  if (m > 0) scheduleMusic(); else { musicAt = 0; }
}
