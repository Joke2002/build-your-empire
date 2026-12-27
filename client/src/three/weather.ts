import * as THREE from "three";
// Shared, per-frame weather & time-of-day state. One driver writes it every frame; lighting,
// rain, snow, clouds, wind-swayed trees and the playing children read it. A plain mutable object
// (not React state) because it changes 60 times a second.

export interface WeatherState {
  /** 0 = clear … 1 = fully overcast */
  clouds: number;
  /** 0 … 1 rain (or heavy snow in winter) */
  precip: number;
  /** wind strength 0.2 … 1.8 */
  wind: number;
  /** wind direction (radians, world XZ) */
  windDir: number;
  /** 0 = day … 1 = night (written by Atmosphere) */
  night: number;
  /** time of day 0..1 (0.66–0.76 dusk, 0.76–0.92 night, 0.92–1 dawn) */
  phase: number;
  /** Power outage event: street lamps go dark. */
  outage: boolean;
  /** 0 … 1 lightning flash brightness */
  flash: number;
  time: number;
  /** direction towards the sun (or moon at night), normalised, world space */
  sunDir: THREE.Vector3;
  /** 0 … 1 how low the sun is (golden hour) — drives light shafts and colour grading */
  golden: number;
}

export const weather: WeatherState = { clouds: 0.3, precip: 0, wind: 0.4, windDir: 0.6, night: 0, phase: 0.3, outage: false, flash: 0, time: 0, sunDir: new THREE.Vector3(0.5, 0.7, 0.3).normalize(), golden: 0 };

/** Ten-minute weather cycle: clear spell, clouds gather, rain, clearing up. */
const CYCLE = 600;
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

let nextFlash = 0;
/** ?weather=rain in the address bar shows rain right away (for demos). */
const forcedRain = typeof location !== "undefined" && new URLSearchParams(location.search).get("weather") === "rain";
export function updateWeather(t: number, mode: "auto" | "clear", storm: boolean) {
  weather.time = t;
  let clouds: number, precip: number, wind: number;
  if (storm || forcedRain) { clouds = 1; precip = 1; wind = 1.7; }
  else if (mode === "clear") { clouds = 0.25; precip = 0; wind = 0.4; }
  else {
    const u = ((t + 120) % CYCLE + CYCLE) % CYCLE;
    const gather = smooth(330, 390, u) * (1 - smooth(510, 570, u));
    const rain = smooth(380, 410, u) * (1 - smooth(490, 520, u));
    clouds = 0.25 + 0.75 * gather;
    precip = rain;
    wind = 0.4 + 0.9 * gather + 0.15 * Math.sin(t * 0.21);
  }
  weather.clouds = clouds; weather.precip = precip; weather.wind = wind;
  weather.windDir = 0.6 + Math.sin(t * 0.013) * 0.4;
  // lightning during heavy rain
  if (precip > 0.8 && (storm || mode === "auto") && t > nextFlash) {
    weather.flash = 1;
    nextFlash = t + 4 + Math.random() * 9;
  }
  weather.flash = Math.max(0, weather.flash - 0.08);
}
