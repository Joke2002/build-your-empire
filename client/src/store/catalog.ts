import { create } from "zustand";
import type { BuildingDefinitionDTO, CityLevelRule, Localized } from "@empire/shared";
import { api } from "../lib/api";

interface Catalog {
  buildings: BuildingDefinitionDTO[];
  cityLevels: CityLevelRule[];
  achievements: { id: string; icon: string; title: Localized; description: Localized }[];
  techCategories: Record<string, Localized>;
}

/** Building definitions come from the server database (not hardcoded in the client). */
export const useCatalog = create<{ catalog: Catalog | null; byId: Map<string, BuildingDefinitionDTO>; load: () => Promise<void> }>((set, get) => ({
  catalog: null,
  byId: new Map(),
  load: async () => {
    if (get().catalog) return;
    const c = await api<Catalog>("/catalog");
    set({ catalog: c, byId: new Map(c.buildings.map((b) => [b.id, b])) });
  },
}));

/** Graphics quality preference (device setting, not game data). */
export const useQuality = create<{ quality: "low" | "high"; setQuality: (q: "low" | "high") => void }>((set) => ({
  quality: (localStorage.getItem("bye.quality") as "low" | "high") ?? (matchMedia("(pointer: coarse)").matches ? "low" : "high"),
  setQuality: (quality) => {
    localStorage.setItem("bye.quality", quality);
    set({ quality });
  },
}));

export type DayNight = "auto" | "day";
export type SeasonPref = "auto" | "summer" | "autumn" | "winter";
export type Season = Exclude<SeasonPref, "auto">;
/** Day/night and season preference (device setting). */
export type WeatherPref = "auto" | "clear";
export const useAtmosPrefs = create<{ dayNight: DayNight; season: SeasonPref; weather: WeatherPref; set: (p: Partial<{ dayNight: DayNight; season: SeasonPref; weather: WeatherPref }>) => void }>((set) => ({
  dayNight: (localStorage.getItem("bye.dayNight") as DayNight) ?? "auto",
  season: (localStorage.getItem("bye.season") as SeasonPref) ?? "auto",
  weather: (localStorage.getItem("bye.weather") as WeatherPref) ?? "auto",
  set: (p) => {
    if (p.dayNight) localStorage.setItem("bye.dayNight", p.dayNight);
    if (p.season) localStorage.setItem("bye.season", p.season);
    if (p.weather) localStorage.setItem("bye.weather", p.weather);
    set(p);
  },
}));
/** Real season from the calendar (Kyrgyzstan: Dec–Feb winter, Sep–Nov autumn). */
export function currentSeason(pref: SeasonPref, d = new Date()): Season {
  if (pref !== "auto") return pref;
  const m = d.getMonth();
  return m === 11 || m <= 1 ? "winter" : m >= 8 && m <= 10 ? "autumn" : "summer";
}
