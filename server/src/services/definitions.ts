import type { BuildingDefinitionDTO, Localized } from "@empire/shared";
import { prisma } from "../db.js";

let cache: { at: number; defs: Map<string, BuildingDefinitionDTO> } | null = null;
const TTL = 60_000;

/** Building definitions are read from the database (so admins can add more) and cached briefly. */
export async function getDefinitions(): Promise<Map<string, BuildingDefinitionDTO>> {
  if (cache && Date.now() - cache.at < TTL) return cache.defs;
  const rows = await prisma.buildingDefinition.findMany({ orderBy: [{ category: "asc" }, { price: "asc" }] });
  const defs = new Map<string, BuildingDefinitionDTO>();
  for (const r of rows) {
    defs.set(r.id, {
      id: r.id,
      name: r.name as unknown as Localized,
      description: r.description as unknown as Localized,
      category: r.category,
      assetPath: r.assetPath,
      price: r.price,
      footprintW: r.footprintW,
      footprintD: r.footprintD,
      minCityLevel: r.minCityLevel,
      requiredTech: r.requiredTech,
      maxLevel: r.maxLevel,
      incomePerHour: r.incomePerHour,
      population: r.population,
      researchPerHour: r.researchPerHour,
      ...({ active: r.active } as object),
    });
  }
  cache = { at: Date.now(), defs };
  return defs;
}

export function invalidateDefinitions() {
  cache = null;
}
