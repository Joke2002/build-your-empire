import {
  CHUNK_SIZE, GRID_SIZE, ROAD_IDS, STARTER_CHUNK, buildingRect, demolishRefund, levelMultiplier,
  EVENT_PENALTY, territoryCost, upgradeCost, validatePlacement, type CityDTO, type EconomyConfig, type FootprintRect,
} from "@empire/shared";
import { isUniqueViolation, prisma, studentTransaction, type Tx } from "../db.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/http.js";
import { getDefinitions } from "./definitions.js";
import { applyGold, applyResearch, economyForStudent, lockWallet, type LockedWallet } from "./economy.js";
import { computeStats, refreshProgress, type ProgressEvents } from "./progression.js";
import { activeEvent, maybeStartEvent } from "./life.js";

// ─────────────────────────── Creation ───────────────────────────

/** Creates the student's personal city: 3×3 territory chunks (centre unlocked), starter house and starting gold. */
export async function createCityForStudent(tx: Tx, studentId: string, cityName: string, starterHouseId: string, economy: EconomyConfig) {
  const defs = await getDefinitions();
  const starter = defs.get(starterHouseId);
  if (!starter || starter.category !== "RESIDENTIAL") throw badRequest("INVALID_STARTER_HOUSE");
  const city = await tx.city.create({ data: { studentId, name: cityName } });
  const chunks: { cityId: string; cx: number; cz: number; unlocked: boolean; cost: number; unlockedAt: Date | null }[] = [];
  const n = GRID_SIZE / CHUNK_SIZE;
  for (let cx = 0; cx < n; cx++) for (let cz = 0; cz < n; cz++) {
    const starterChunk = cx === STARTER_CHUNK.cx && cz === STARTER_CHUNK.cz;
    chunks.push({ cityId: city.id, cx, cz, unlocked: starterChunk, cost: starterChunk ? 0 : territoryCost(cx, cz), unlockedAt: starterChunk ? new Date() : null });
  }
  await tx.territory.createMany({ data: chunks });
  // Starter house near the centre of the starter chunk, with a short road in front of it.
  const sx = STARTER_CHUNK.cx * CHUNK_SIZE + 7, sz = STARTER_CHUNK.cz * CHUNK_SIZE + 6;
  await tx.studentBuilding.create({ data: { cityId: city.id, definitionId: starterHouseId, x: sx, z: sz, rotation: 0 } });
  const roadZ = sz + starter.footprintD;
  await tx.studentBuilding.createMany({
    data: Array.from({ length: 6 }, (_, i) => ({ cityId: city.id, definitionId: "road", x: sx - 2 + i, z: roadZ, rotation: 0 })),
  });
  const wallet = await tx.wallet.create({ data: { studentId, gold: 0 } });
  await applyGold(tx, { id: wallet.id, gold: 0, researchPoints: 0, totalEarned: 0 }, studentId, economy.startingGold, "STARTING_BALANCE", "Starting balance");
  return city;
}

// ─────────────────────────── Reading ───────────────────────────

export async function loadCity(studentId: string, tx: Tx | typeof prisma = prisma): Promise<CityDTO> {
  return (await loadCityWithStats(studentId, tx)).city;
}

/** City plus its computed stats (one stats pass instead of two). */
export async function loadCityWithStats(studentId: string, tx: Tx | typeof prisma = prisma) {
  const city = await tx.city.findUnique({
    where: { studentId },
    include: { buildings: { orderBy: { placedAt: "asc" } }, territories: { orderBy: [{ cx: "asc" }, { cz: "asc" }] } },
  });
  if (!city) throw notFound("CITY_NOT_FOUND");
  const stats = await computeStats(tx as Tx, studentId);
  const dto: CityDTO = {
    id: city.id,
    name: city.name,
    level: city.level,
    gridSize: GRID_SIZE,
    chunkSize: CHUNK_SIZE,
    buildings: city.buildings.map((b) => ({ id: b.id, definitionId: b.definitionId, x: b.x, z: b.z, rotation: b.rotation, level: b.level })),
    territories: city.territories.map((t) => ({ id: t.id, cx: t.cx, cz: t.cz, unlocked: t.unlocked, cost: t.cost })),
    population: stats.population,
    incomePerHour: stats.incomePerHour,
    researchPerHour: stats.researchPerHour,
    happiness: stats.happiness,
    taxRate: stats.taxRate,
  };
  return { city: dto, stats };
}

// ─────────────────────────── Passive income ───────────────────────────

/**
 * Server-side passive income. Elapsed time since lastIncomeAt (capped) × hourly output.
 * Called lazily whenever the student's state is read or changed — the client never reports income.
 */
export async function collectPassiveIncome(tx: Tx, studentId: string, wallet: LockedWallet, economy: EconomyConfig): Promise<{ gold: number; research: number }> {
  const city = await tx.city.findUnique({ where: { studentId }, select: { id: true, lastIncomeAt: true } });
  if (!city || economy.passiveIncomeMultiplier <= 0) return { gold: 0, research: 0 };
  const now = Date.now();
  const hours = Math.min(economy.passiveIncomeCapHours, (now - city.lastIncomeAt.getTime()) / 3600_000);
  if (hours < 1 / 60) return { gold: 0, research: 0 };
  const stats = await computeStats(tx, studentId);
  const techBonus = await tx.studentTechnology.findFirst({ where: { studentId, techId: "mathematics_2" } });
  // An unsolved city problem (power outage …) lowers income until the student answers questions.
  const ev = await activeEvent(tx, studentId);
  const penalty = ev?.penalty ? EVENT_PENALTY : 1;
  const gold = Math.floor(stats.incomePerHour * hours * economy.passiveIncomeMultiplier * penalty);
  const research = Math.floor(stats.researchPerHour * hours * (techBonus ? 1.1 : 1));
  if (gold < 1 && research < 1) return { gold: 0, research: 0 };
  // Guarded update makes concurrent collections idempotent.
  const upd = await tx.city.updateMany({ where: { id: city.id, lastIncomeAt: city.lastIncomeAt }, data: { lastIncomeAt: new Date(now) } });
  if (upd.count === 0) return { gold: 0, research: 0 };
  if (gold >= 1) await applyGold(tx, wallet, studentId, gold, "PASSIVE_INCOME", `Passive income (${hours.toFixed(2)} h)`);
  if (research >= 1) await applyResearch(tx, wallet, research);
  return { gold, research };
}

// ─────────────────────────── Mutations ───────────────────────────

export interface CityMutationResult<T = unknown> {
  result: T;
  wallet: LockedWallet;
  progress: ProgressEvents;
  classId: string;
}

async function cityContext(tx: Tx, studentId: string) {
  const city = await tx.city.findUnique({ where: { studentId }, include: { buildings: true, territories: true } });
  if (!city) throw notFound("CITY_NOT_FOUND");
  const defs = await getDefinitions();
  const unlocked = city.territories.filter((t) => t.unlocked).map((t) => ({ cx: t.cx, cz: t.cz }));
  const others = city.buildings.map((b) => {
    const d = defs.get(b.definitionId);
    return { id: b.id, rect: d ? buildingRect(b, d) : { x: b.x, z: b.z, w: 1, d: 1 } };
  });
  return { city, defs, unlocked, others };
}

function assertPlacement(rect: FootprintRect, others: { id: string; rect: FootprintRect }[], unlocked: { cx: number; cz: number }[], ignoreId?: string) {
  const err = validatePlacement(rect, others, unlocked, ignoreId);
  if (err) throw badRequest(err, `Invalid placement: ${err}`);
}

/** Runs a city mutation with the wallet locked, then refreshes progression. */
async function mutate<T>(studentId: string, fn: (tx: Tx, wallet: LockedWallet, economy: EconomyConfig) => Promise<T>): Promise<CityMutationResult<T>> {
  return studentTransaction(studentId, async (tx) => {
    const { economy, classId } = await economyForStudent(studentId, tx);
    const wallet = await lockWallet(tx, studentId);
    await collectPassiveIncome(tx, studentId, wallet, economy);
    const result = await fn(tx, wallet, economy);
    const progress = await refreshProgress(tx, studentId, wallet, economy);
    return { result, wallet, progress, classId };
  });
}

export async function purchaseBuilding(studentId: string, input: { definitionId: string; x: number; z: number; rotation: number; idempotencyKey?: string }) {
  try {
    return await mutate(studentId, async (tx, wallet) => {
      if (input.idempotencyKey) {
        const prev = await tx.goldTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
        if (prev) {
          if (prev.studentId !== studentId) throw conflict("IDEMPOTENCY_KEY_REUSED");
          return { building: prev.buildingId ? await tx.studentBuilding.findUnique({ where: { id: prev.buildingId } }) : null, duplicate: true };
        }
      }
      const { city, defs, unlocked, others } = await cityContext(tx, studentId);
      const def = defs.get(input.definitionId);
      if (!def || (def as unknown as { active?: boolean }).active === false) throw notFound("UNKNOWN_BUILDING");
      if (city.level < def.minCityLevel) throw forbidden("CITY_LEVEL_TOO_LOW", `Requires city level ${def.minCityLevel}`);
      if (def.requiredTech) {
        const t = await tx.studentTechnology.findUnique({ where: { studentId_techId: { studentId, techId: def.requiredTech } } });
        if (!t) throw forbidden("TECH_REQUIRED", `Requires technology ${def.requiredTech}`);
      }
      const rect = buildingRect(input, def);
      assertPlacement(rect, others, unlocked);
      const building = await tx.studentBuilding.create({ data: { cityId: city.id, definitionId: def.id, x: input.x, z: input.z, rotation: input.rotation } });
      await applyGold(tx, wallet, studentId, -def.price, "PURCHASE", `Bought ${def.id}`, { buildingId: building.id, definitionId: def.id, idempotencyKey: input.idempotencyKey });
      await tx.city.update({ where: { id: city.id }, data: { updatedAt: new Date() } });
      return { building, duplicate: false };
    });
  } catch (e) {
    // Two identical requests raced past the idempotency check: the unique key rejected the second one.
    if (isUniqueViolation(e) && input.idempotencyKey) throw conflict("DUPLICATE_PURCHASE");
    throw e;
  }
}

/** Places several road tiles in one transaction (drag-to-paint). Invalid tiles are skipped. */
export async function placeRoads(studentId: string, tiles: { x: number; z: number }[], definitionId = "road") {
  if (!ROAD_IDS.includes(definitionId)) throw badRequest("NOT_A_ROAD");
  return mutate(studentId, async (tx, wallet) => {
    const { city, defs, unlocked, others } = await cityContext(tx, studentId);
    const def = defs.get(definitionId)!;
    if (city.level < def.minCityLevel) throw forbidden("CITY_LEVEL_TOO_LOW");
    const placed: { x: number; z: number }[] = [];
    const seen = new Set<string>();
    for (const t of tiles) {
      const k = `${t.x},${t.z}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const rect = { x: t.x, z: t.z, w: 1, d: 1 };
      if (validatePlacement(rect, others, unlocked)) continue;
      if (wallet.gold < def.price * (placed.length + 1)) break;
      placed.push(t);
      others.push({ id: k, rect });
    }
    if (!placed.length) throw badRequest("NO_VALID_TILES");
    await tx.studentBuilding.createMany({ data: placed.map((t) => ({ cityId: city.id, definitionId, x: t.x, z: t.z, rotation: 0 })) });
    await applyGold(tx, wallet, studentId, -def.price * placed.length, "PURCHASE", `Built ${placed.length} × ${definitionId}`, { definitionId });
    return { placed: placed.length };
  });
}

export async function moveBuilding(studentId: string, buildingId: string, pos: { x: number; z: number; rotation: number }) {
  return mutate(studentId, async (tx) => {
    const { city, defs, unlocked, others } = await cityContext(tx, studentId);
    const b = city.buildings.find((x) => x.id === buildingId);
    if (!b) throw notFound("BUILDING_NOT_FOUND"); // also covers buildings of other students
    const def = defs.get(b.definitionId)!;
    assertPlacement(buildingRect(pos, def), others, unlocked, b.id);
    return tx.studentBuilding.update({ where: { id: b.id }, data: { x: pos.x, z: pos.z, rotation: pos.rotation } });
  });
}

export async function upgradeBuilding(studentId: string, buildingId: string) {
  return mutate(studentId, async (tx, wallet) => {
    const b = await tx.studentBuilding.findFirst({ where: { id: buildingId, city: { studentId } } });
    if (!b) throw notFound("BUILDING_NOT_FOUND");
    const def = (await getDefinitions()).get(b.definitionId)!;
    if (b.level >= def.maxLevel) throw badRequest("MAX_LEVEL");
    const cost = upgradeCost(def.price, b.level);
    // Guarded update on the current level prevents a double upgrade from a repeated click.
    const upd = await tx.studentBuilding.updateMany({ where: { id: b.id, level: b.level }, data: { level: b.level + 1 } });
    if (!upd.count) throw conflict("ALREADY_UPGRADED");
    await applyGold(tx, wallet, studentId, -cost, "UPGRADE", `Upgraded ${def.id} to level ${b.level + 1}`, { buildingId: b.id, definitionId: def.id });
    return { ...b, level: b.level + 1 };
  });
}

export async function demolishBuilding(studentId: string, buildingId: string) {
  return mutate(studentId, async (tx, wallet, economy) => {
    const b = await tx.studentBuilding.findFirst({ where: { id: buildingId, city: { studentId } } });
    if (!b) throw notFound("BUILDING_NOT_FOUND");
    const def = (await getDefinitions()).get(b.definitionId)!;
    const refund = demolishRefund(def.price, b.level, economy.demolishRefundPercent);
    await tx.studentBuilding.delete({ where: { id: b.id } });
    if (refund > 0) await applyGold(tx, wallet, studentId, refund, "REFUND", `Demolished ${def.id} (${economy.demolishRefundPercent}% refund)`, { definitionId: def.id });
    return { refund };
  });
}

export async function unlockTerritory(studentId: string, territoryId: string) {
  return mutate(studentId, async (tx, wallet) => {
    const t = await tx.territory.findFirst({ where: { id: territoryId, city: { studentId } }, include: { city: { include: { territories: true } } } });
    if (!t) throw notFound("TERRITORY_NOT_FOUND");
    if (t.unlocked) throw badRequest("ALREADY_UNLOCKED");
    const adjacent = t.city.territories.some((o) => o.unlocked && Math.abs(o.cx - t.cx) + Math.abs(o.cz - t.cz) === 1);
    if (!adjacent) throw badRequest("NOT_ADJACENT", "Unlock a neighbouring territory first");
    const upd = await tx.territory.updateMany({ where: { id: t.id, unlocked: false }, data: { unlocked: true, unlockedAt: new Date() } });
    if (!upd.count) throw conflict("ALREADY_UNLOCKED");
    await applyGold(tx, wallet, studentId, -t.cost, "TERRITORY", `Unlocked territory ${t.cx},${t.cz}`);
    return { territoryId: t.id };
  });
}

/** Touch: collects passive income and refreshes progression. */
export async function syncStudent(studentId: string) {
  return mutate(studentId, async (tx) => {
    const [stats, city] = await Promise.all([computeStats(tx, studentId), tx.city.findUnique({ where: { studentId }, select: { level: true } })]);
    const started = await maybeStartEvent(tx, studentId, stats, city?.level ?? 1);
    return started ? { startedEvent: started.id } : null;
  });
}

/**
 * Same as syncStudent but skipped when the student was synced moments ago: the game polls
 * /state after reconnects and teachers open city views often, and every sync is a write
 * transaction. Returns null when skipped.
 */
const lastSync = new Map<string, number>();
export async function syncStudentThrottled(studentId: string, minIntervalMs = 20_000) {
  const now = Date.now();
  if (now - (lastSync.get(studentId) ?? 0) < minIntervalMs) {
    // Still sync when passive income is due (cheap single-row check).
    const c = await prisma.city.findUnique({ where: { studentId }, select: { lastIncomeAt: true } });
    if (!c || now - c.lastIncomeAt.getTime() < 120_000) return null;
  }
  lastSync.set(studentId, now);
  if (lastSync.size > 5000) for (const [k, v] of lastSync) if (now - v > 600_000) lastSync.delete(k);
  return syncStudent(studentId);
}

export { levelMultiplier };
