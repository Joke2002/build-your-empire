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
