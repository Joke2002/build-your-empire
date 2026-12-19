import type { Difficulty, EconomyConfig, Localized, PlacedBuilding, Subject } from "./types.js";

const L = (en: string, ru: string, ky: string): Localized => ({ en, ru, ky });

// ───────────────────────── Economy ─────────────────────────
export const DEFAULT_ECONOMY: EconomyConfig = {
  rewards: { BEGINNER: 10, INTERMEDIATE: 20, ADVANCED: 35, EXPERT: 50 },
  streakBonus: 25,
  missionReward: 100,
  passiveIncomeMultiplier: 1,
  passiveIncomeCapHours: 8,
  demolishRefundPercent: 50,
  startingGold: 500,
  researchPerCorrect: { BEGINNER: 5, INTERMEDIATE: 10, ADVANCED: 18, EXPERT: 25 },
};

export const STREAK_LENGTH = 5;

export function mergeEconomy(partial: unknown): EconomyConfig {
  const p = (partial && typeof partial === "object" ? partial : {}) as Partial<EconomyConfig>;
  return {
    ...DEFAULT_ECONOMY,
    ...p,
    rewards: { ...DEFAULT_ECONOMY.rewards, ...(p.rewards ?? {}) },
    researchPerCorrect: { ...DEFAULT_ECONOMY.researchPerCorrect, ...(p.researchPerCorrect ?? {}) },
  };
}

/** Cost to upgrade a building from `level` to `level + 1`. */
export function upgradeCost(price: number, level: number): number {
  return Math.round(price * 0.6 * level);
}
/** Output multiplier for a building level (income, population, research). */
export function levelMultiplier(level: number): number {
  return 1 + 0.5 * (level - 1);
}
/** Total gold invested in a building (purchase + all upgrades). */
export function totalInvested(price: number, level: number): number {
  let t = price;
  for (let l = 1; l < level; l++) t += upgradeCost(price, l);
  return t;
}
/** Demolition refund: a fixed percentage of everything invested (purchase + upgrades). */
export function demolishRefund(price: number, level: number, percent: number): number {
  return Math.floor((totalInvested(price, level) * Math.max(0, Math.min(100, percent))) / 100);
}

// ───────────────────────── Grid / territory ─────────────────────────
export const GRID_SIZE = 48; // tiles per side
export const CHUNK_SIZE = 16; // territory chunk size (3 × 3 chunks)
export const TILE = 2; // world units per tile
export const STARTER_CHUNK = { cx: 1, cz: 1 };

export function territoryCost(cx: number, cz: number): number {
  const d = Math.abs(cx - STARTER_CHUNK.cx) + Math.abs(cz - STARTER_CHUNK.cz);
  return d === 1 ? 800 : 1600;
}

export function footprintFor(w: number, d: number, rotation: number): [number, number] {
  return rotation % 2 === 0 ? [w, d] : [d, w];
}

export interface FootprintRect { x: number; z: number; w: number; d: number }

export function rectsOverlap(a: FootprintRect, b: FootprintRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.z < b.z + b.d && a.z + a.d > b.z;
}

/**
 * Validates a placement. Shared by client (preview colouring) and server (authoritative check).
 * Returns null when valid, otherwise an error code.
 */
export function validatePlacement(
  rect: FootprintRect,
  others: { rect: FootprintRect; id: string }[],
  unlockedChunks: { cx: number; cz: number }[],
  ignoreId?: string,
): null | "OUT_OF_BOUNDS" | "LOCKED_TERRITORY" | "OVERLAP" {
  if (rect.x < 0 || rect.z < 0 || rect.x + rect.w > GRID_SIZE || rect.z + rect.d > GRID_SIZE) return "OUT_OF_BOUNDS";
  for (let x = rect.x; x < rect.x + rect.w; x++) {
    for (let z = rect.z; z < rect.z + rect.d; z++) {
      const cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
      if (!unlockedChunks.some((c) => c.cx === cx && c.cz === cz)) return "LOCKED_TERRITORY";
    }
  }
  for (const o of others) {
    if (o.id === ignoreId) continue;
    if (rectsOverlap(rect, o.rect)) return "OVERLAP";
  }
  return null;
}

export function buildingRect(b: Pick<PlacedBuilding, "x" | "z" | "rotation">, def: { footprintW: number; footprintD: number }): FootprintRect {
  const [w, d] = footprintFor(def.footprintW, def.footprintD, b.rotation);
  return { x: b.x, z: b.z, w, d };
}

// ───────────────────────── City levels ─────────────────────────
export interface CityStats {
  correctAnswers: number;
  buildings: number; // excluding roads & decorations
  population: number;
  techs: number;
  totalEarned: number;
  hasBuildings: string[]; // definition ids present
}

export interface CityLevelRule {
  level: number;
  name: Localized;
  requires: { correctAnswers: number; buildings: number; population: number; techs: number; totalEarned: number; mustHave: string[][] };
}

/** Progression depends on knowledge, buildings, population, research and earnings — never gold alone. */
export const CITY_LEVELS: CityLevelRule[] = [
  { level: 1, name: L("Village", "Деревня", "Айыл"), requires: { correctAnswers: 0, buildings: 0, population: 0, techs: 0, totalEarned: 0, mustHave: [] } },
  { level: 2, name: L("Small Town", "Посёлок", "Шаарча"), requires: { correctAnswers: 8, buildings: 4, population: 15, techs: 0, totalEarned: 300, mustHave: [] } },
  { level: 3, name: L("City", "Город", "Шаар"), requires: { correctAnswers: 25, buildings: 10, population: 50, techs: 2, totalEarned: 1500, mustHave: [["elementary_school", "high_school"]] } },
  { level: 4, name: L("Metropolis", "Мегаполис", "Мегаполис"), requires: { correctAnswers: 60, buildings: 20, population: 200, techs: 6, totalEarned: 6000, mustHave: [["hospital"], ["university", "cs_institute"]] } },
  { level: 5, name: L("Future Empire", "Империя будущего", "Келечек империясы"), requires: { correctAnswers: 120, buildings: 32, population: 500, techs: 11, totalEarned: 20000, mustHave: [["ai_research_center", "robotics_laboratory", "renewable_energy_center"]] } },
];

export function meetsLevel(stats: CityStats, rule: CityLevelRule): boolean {
  const r = rule.requires;
  return (
    stats.correctAnswers >= r.correctAnswers &&
    stats.buildings >= r.buildings &&
    stats.population >= r.population &&
    stats.techs >= r.techs &&
    stats.totalEarned >= r.totalEarned &&
    r.mustHave.every((anyOf) => anyOf.some((id) => stats.hasBuildings.includes(id)))
  );
}

export function computeCityLevel(stats: CityStats): number {
  let level = 1;
  for (const rule of CITY_LEVELS) if (meetsLevel(stats, rule)) level = rule.level; else break;
  return level;
}

// ───────────────────────── Missions & achievements ─────────────────────────
export type MissionGoalKind =
  | "ANSWER_QUESTIONS" | "CORRECT_ANSWERS" | "EARN_GOLD" | "BUILD_CATEGORY" | "BUILD_ANY"
  | "UNLOCK_TECH" | "HAVE_BUILDINGS" | "ROAD_TILES" | "PARK_COUNT" | "HAVE_TECH";

export interface MissionSeed {
  id: string;
  type: "DAILY" | "SPECIAL";
  title: Localized;
  description: Localized;
  goal: { kind: MissionGoalKind; target: number; category?: string; ids?: string[] };
  reward: number | null; // null = use class missionReward
}

export const MISSIONS: MissionSeed[] = [
  { id: "daily_answer_10", type: "DAILY", title: L("Daily Scholar", "Ежедневный учёный", "Күнүмдүк окумуштуу"), description: L("Answer 10 questions today.", "Ответьте на 10 вопросов сегодня.", "Бүгүн 10 суроого жооп бериңиз."), goal: { kind: "ANSWER_QUESTIONS", target: 10 }, reward: null },
  { id: "daily_earn_100", type: "DAILY", title: L("Gold Rush", "Золотая лихорадка", "Алтын дүрбөлөңү"), description: L("Earn 100 gold today.", "Заработайте 100 золота сегодня.", "Бүгүн 100 алтын табыңыз."), goal: { kind: "EARN_GOLD", target: 100 }, reward: 50 },
  { id: "daily_build_house", type: "DAILY", title: L("New Neighbours", "Новые соседи", "Жаңы коңшулар"), description: L("Build one residential building today.", "Постройте один жилой дом сегодня.", "Бүгүн бир турак үй куруңуз."), goal: { kind: "BUILD_CATEGORY", target: 1, category: "RESIDENTIAL" }, reward: 60 },
  { id: "daily_unlock_tech", type: "DAILY", title: L("Inventor", "Изобретатель", "Ойлоп табуучу"), description: L("Unlock one technology today.", "Откройте одну технологию сегодня.", "Бүгүн бир технология ачыңыз."), goal: { kind: "UNLOCK_TECH", target: 1 }, reward: null },
  { id: "special_school_hospital", type: "SPECIAL", title: L("Caring City", "Заботливый город", "Камкор шаар"), description: L("Have a school and a hospital.", "Постройте школу и больницу.", "Мектеп жана оорукана куруңуз."), goal: { kind: "HAVE_BUILDINGS", target: 2, ids: ["elementary_school|high_school", "hospital"] }, reward: 200 },
  { id: "special_roads", type: "SPECIAL", title: L("Road Network", "Дорожная сеть", "Жол тармагы"), description: L("Build 20 road tiles.", "Постройте 20 участков дороги.", "20 жол бөлүгүн куруңуз."), goal: { kind: "ROAD_TILES", target: 20 }, reward: 150 },
  { id: "special_university", type: "SPECIAL", title: L("Higher Education", "Высшее образование", "Жогорку билим"), description: L("Construct a university.", "Постройте университет.", "Университет куруңуз."), goal: { kind: "HAVE_BUILDINGS", target: 1, ids: ["university"] }, reward: 300 },
  { id: "special_robotics", type: "SPECIAL", title: L("Rise of the Robots", "Восстание роботов", "Роботтордун доору"), description: L("Unlock Robotics.", "Откройте робототехнику.", "Робототехниканы ачыңыз."), goal: { kind: "HAVE_TECH", target: 1, ids: ["robotics_1"] }, reward: 400 },
  { id: "special_green_city", type: "SPECIAL", title: L("Green City", "Зелёный город", "Жашыл шаар"), description: L("Have 5 parks or gardens.", "Имейте 5 парков или садов.", "5 парк же бак болсун."), goal: { kind: "PARK_COUNT", target: 5 }, reward: 250 },
];

export interface AchievementSeed { id: string; icon: string; title: Localized; description: Localized }

export const ACHIEVEMENTS: AchievementSeed[] = [
  { id: "first_building", icon: "🏠", title: L("First Building", "Первое здание", "Биринчи имарат"), description: L("Place your first purchased building.", "Постройте первое купленное здание.", "Биринчи сатып алынган имаратты куруңуз.") },
  { id: "gold_1000", icon: "💰", title: L("First 1000 Gold", "Первые 1000 золота", "Биринчи 1000 алтын"), description: L("Earn 1000 gold in total.", "Заработайте всего 1000 золота.", "Жалпы 1000 алтын табыңыз.") },
  { id: "math_master", icon: "📐", title: L("Knowledge Master", "Мастер знаний", "Билим чебери"), description: L("Answer 20 questions correctly.", "Дайте 20 верных ответов.", "20 суроого туура жооп бериңиз.") },
  { id: "logic_expert", icon: "🧩", title: L("Expert", "Эксперт", "Эксперт"), description: L("Answer 15 intermediate-or-harder questions correctly.", "15 верных ответов на вопросы среднего уровня и выше.", "Орто жана андан оор 15 суроого туура жооп.") },
  { id: "tech_pioneer", icon: "🔬", title: L("Technology Pioneer", "Пионер технологий", "Технология пионери"), description: L("Unlock 3 technologies.", "Откройте 3 технологии.", "3 технология ачыңыз.") },
  { id: "city_architect", icon: "🏗️", title: L("City Architect", "Архитектор города", "Шаар архитектору"), description: L("Own 15 buildings.", "Имейте 15 зданий.", "15 имаратка ээ болуңуз.") },
  { id: "empire_builder", icon: "👑", title: L("Empire Builder", "Строитель империи", "Империя куруучу"), description: L("Reach the Future Empire level.", "Достигните уровня «Империя будущего».", "«Келечек империясы» деңгээлине жетиңиз.") },
  { id: "streak_5", icon: "🔥", title: L("On Fire", "В ударе", "Отто"), description: L("Answer 5 questions in a row correctly.", "5 верных ответов подряд.", "Катары менен 5 туура жооп.") },
];

export const SUBJECT_NAMES: Record<Subject, Localized> = {
  MATH: L("Mathematics", "Математика", "Математика"),
  LOGIC: L("Logic", "Логика", "Логика"),
  ALGORITHMS: L("Algorithms", "Алгоритмы", "Алгоритмдер"),
  CS: L("Computer Science", "Информатика", "Информатика"),
  PROGRAMMING: L("Programming", "Программирование", "Программалоо"),
  IT: L("Information Technology", "Информационные технологии", "Маалыматтык технологиялар"),
};

export const DIFFICULTY_RANK: Record<Difficulty, number> = { BEGINNER: 0, INTERMEDIATE: 1, ADVANCED: 2, EXPERT: 3 };

export const AVATARS = [
  { id: "explorer", name: L("Explorer", "Исследователь", "Изилдөөчү"), color: "#e0a458" },
  { id: "scientist", name: L("Scientist", "Учёный", "Окумуштуу"), color: "#f2f2f2" },
  { id: "engineer", name: L("Engineer", "Инженер", "Инженер"), color: "#f5c518" },
  { id: "architect", name: L("Architect", "Архитектор", "Архитектор"), color: "#5b8def" },
  { id: "programmer", name: L("Programmer", "Программист", "Программист"), color: "#3ecf8e" },
  { id: "inventor", name: L("Futuristic Inventor", "Изобретатель будущего", "Келечектин ойлоп табуучусу"), color: "#b17cff" },
] as const;

export const DECORATION_IDS = ["tree", "streetlight", "fountain", "flower_bed", "bench"];
export const ROAD_IDS = ["road", "bridge"];
