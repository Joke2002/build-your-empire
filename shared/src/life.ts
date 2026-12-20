// City life: citizen happiness, city events and the group project. Shared by server (rules,
// rewards) and client (display), so both always agree.
import { buildingRect, DECORATION_IDS, ROAD_IDS } from "./rules.js";
import type { BuildingCategory, Difficulty, Localized, PlacedBuilding } from "./types.js";

const L = (en: string, ru: string, ky: string): Localized => ({ en, ru, ky });

// ───────────────────────── Happiness ─────────────────────────

export type Service = "school" | "health" | "park" | "shop" | "road";
export const SERVICES: Service[] = ["school", "health", "park", "shop", "road"];
export const SERVICE_NAMES: Record<Service, Localized> = {
  school: L("School nearby", "Школа рядом", "Жакын жерде мектеп"),
  health: L("Clinic / hospital", "Поликлиника / больница", "Клиника / оорукана"),
  park: L("Park nearby", "Парк рядом", "Жакын жерде парк"),
  shop: L("Shops nearby", "Магазины рядом", "Жакын жерде дүкөн"),
  road: L("Road access", "Выезд к дороге", "Жолго чыгуу"),
};
/** How far (in tiles, centre to centre) a service reaches. */
const RANGE: Record<Exclude<Service, "road">, number> = { school: 12, health: 14, park: 7, shop: 9 };
const HEALTH_IDS = ["hospital", "clinic"];

interface DefLite { category: BuildingCategory; footprintW: number; footprintD: number; population: number }

function serviceOf(id: string, def: DefLite): Exclude<Service, "road"> | null {
  if (HEALTH_IDS.includes(id)) return "health";
  if (def.category === "EDUCATION") return "school";
  if (def.category === "PARKS" && !ROAD_IDS.includes(id)) return "park";
  if (def.category === "COMMERCIAL") return "shop";
  return null;
}

export interface Happiness {
  /** 0..100, weighted by residents. 100 when the city has no homes yet. */
  score: number;
  /** Gold income multiplier: 0.8 (unhappy) … 1.2 (happy). */
  incomeMultiplier: number;
  /** Per home building: which services it has. */
  homes: Record<string, Record<Service, boolean>>;
}

export function incomeMultiplierFor(score: number): number {
  return Math.round((0.8 + (score / 100) * 0.4) * 100) / 100;
}

/** Each home is happy about every service in reach; the city score averages homes by residents. */
export function cityHappiness(buildings: Pick<PlacedBuilding, "id" | "definitionId" | "x" | "z" | "rotation">[], defs: Map<string, DefLite>): Happiness {
  const providers: { s: Exclude<Service, "road">; cx: number; cz: number }[] = [];
  const roads = new Set<string>();
  for (const b of buildings) {
    if (ROAD_IDS.includes(b.definitionId)) { roads.add(`${b.x},${b.z}`); continue; }
    const d = defs.get(b.definitionId);
    if (!d) continue;
    const s = serviceOf(b.definitionId, d);
    if (s) { const r = buildingRect(b, d); providers.push({ s, cx: r.x + r.w / 2, cz: r.z + r.d / 2 }); }
  }
  const homes: Happiness["homes"] = {};
  let weighted = 0, weight = 0;
  for (const b of buildings) {
    const d = defs.get(b.definitionId);
    if (!d || d.category !== "RESIDENTIAL" || DECORATION_IDS.includes(b.definitionId)) continue;
    const r = buildingRect(b, d);
    const cx = r.x + r.w / 2, cz = r.z + r.d / 2;
    const has = { school: false, health: false, park: false, shop: false, road: false } as Record<Service, boolean>;
    for (const p of providers) if (!has[p.s] && Math.hypot(p.cx - cx, p.cz - cz) <= RANGE[p.s]) has[p.s] = true;
    // road touching any side of the footprint
    for (let x = r.x - 1; x <= r.x + r.w && !has.road; x++) for (const z of [r.z - 1, r.z + r.d]) if (roads.has(`${x},${z}`)) has.road = true;
    for (let z = r.z; z < r.z + r.d && !has.road; z++) for (const x of [r.x - 1, r.x + r.w]) if (roads.has(`${x},${z}`)) has.road = true;
    homes[b.id] = has;
    const pct = (SERVICES.filter((s) => has[s]).length / SERVICES.length) * 100;
    const w = Math.max(1, d.population);
    weighted += pct * w; weight += w;
  }
  const score = weight ? Math.round(weighted / weight) : 100;
  return { score, incomeMultiplier: incomeMultiplierFor(score), homes };
}

// ───────────────────────── City events ─────────────────────────

export type CityEventKind = "POWER_OUTAGE" | "WATER_SHORTAGE" | "TRAFFIC_JAM" | "STORM" | "OLYMPIAD" | "FESTIVAL";
export interface CityEventDef { kind: CityEventKind; icon: string; title: Localized; text: Localized; required: number; penalty: boolean }

export const CITY_EVENTS: Record<CityEventKind, CityEventDef> = {
  POWER_OUTAGE: { kind: "POWER_OUTAGE", icon: "⚡", required: 3, penalty: true, title: L("Power outage!", "Отключение света!", "Жарык өчтү!"), text: L("Answer 3 questions correctly to repair the grid. Until then income is 25% lower.", "Ответьте верно на 3 вопроса, чтобы починить сеть. До тех пор доход на 25% ниже.", "Тармакты оңдоо үчүн 3 суроого туура жооп бериңиз. Ага чейин киреше 25% аз."), },
  WATER_SHORTAGE: { kind: "WATER_SHORTAGE", icon: "🚱", required: 3, penalty: true, title: L("Water shortage", "Нехватка воды", "Суу жетишпейт"), text: L("Answer 3 questions correctly to fix the pipes. Until then income is 25% lower.", "Ответьте верно на 3 вопроса, чтобы починить трубы. До тех пор доход на 25% ниже.", "Түтүктөрдү оңдоо үчүн 3 суроого туура жооп бериңиз. Ага чейин киреше 25% аз."), },
  TRAFFIC_JAM: { kind: "TRAFFIC_JAM", icon: "🚦", required: 3, penalty: true, title: L("Traffic jam", "Пробки", "Жол тыгыны"), text: L("Answer 3 questions correctly to retime the traffic lights. Until then income is 25% lower.", "Ответьте верно на 3 вопроса, чтобы настроить светофоры. До тех пор доход на 25% ниже.", "Светофорлорду жөндөө үчүн 3 суроого туура жооп бериңиз. Ага чейин киреше 25% аз."), },
  STORM: { kind: "STORM", icon: "🌪️", required: 3, penalty: true, title: L("Storm damage", "Ущерб от бури", "Бороон зыян келтирди"), text: L("Answer 3 questions correctly to clean up. Until then income is 25% lower.", "Ответьте верно на 3 вопроса, чтобы навести порядок. До тех пор доход на 25% ниже.", "Тазалоо үчүн 3 суроого туура жооп бериңиз. Ага чейин киреше 25% аз."), },
  OLYMPIAD: { kind: "OLYMPIAD", icon: "🏅", required: 5, penalty: false, title: L("City olympiad", "Городская олимпиада", "Шаардык олимпиада"), text: L("Answer 5 questions correctly to win the olympiad and a big prize.", "Ответьте верно на 5 вопросов, чтобы выиграть олимпиаду и большой приз.", "Олимпиаданы утуп, чоң сыйлык алуу үчүн 5 суроого туура жооп бериңиз."), },
  FESTIVAL: { kind: "FESTIVAL", icon: "🎉", required: 4, penalty: false, title: L("City festival", "Городской праздник", "Шаар майрамы"), text: L("Answer 4 questions correctly to prepare the festival and earn a bonus.", "Ответьте верно на 4 вопроса, чтобы подготовить праздник и получить бонус.", "Майрамды даярдап, бонус алуу үчүн 4 суроого туура жооп бериңиз."), },
};
export const EVENT_HOURS = 24;
export const EVENT_GAP_HOURS = 6;
export const EVENT_PENALTY = 0.75;
export const eventReward = (kind: CityEventKind, cityLevel: number) => (CITY_EVENTS[kind].penalty ? 60 : 120) + 30 * CITY_EVENTS[kind].required * cityLevel;

/** Which event fits the city right now (problems follow from what the city is missing). */
export function pickCityEvent(c: { buildings: string[]; population: number; roadTiles: number; buildingCount: number }, roll: number): CityEventKind | null {
  if (c.buildingCount < 5) return null;
  const has = (ids: string[]) => ids.some((id) => c.buildings.includes(id));
  const options: CityEventKind[] = [];
  if (!has(["power_plant", "renewable_energy_center"]) && c.buildingCount >= 8) options.push("POWER_OUTAGE");
  if (!has(["water_treatment"]) && c.population >= 60) options.push("WATER_SHORTAGE");
  if (c.roadTiles >= 25) options.push("TRAFFIC_JAM");
  options.push("STORM", "OLYMPIAD", "FESTIVAL");
  return options[Math.floor(roll * options.length) % options.length];
}

// ───────────────────────── Group project ─────────────────────────

export interface GroupProjectDef { id: string; title: Localized; stages: Localized[]; perStudent: number[]; asset: (stage: number) => string }
/** Points each correct answer adds to the group project. */
export const PROJECT_POINTS: Record<Difficulty, number> = { BEGINNER: 1, INTERMEDIATE: 2, ADVANCED: 3, EXPERT: 4 };
export const PROJECT_STAGE_BONUS = 100; // × stage number, to every member

export const ALA_TOO: GroupProjectDef = {
  id: "ala_too",
  title: L("Ala-Too Square", "Площадь Ала-Тоо", "Ала-Тоо аянты"),
  stages: [
    L("Foundation and paving", "Фундамент и мощение", "Пайдубал жана аянт"),
    L("Fountains", "Фонтаны", "Фонтандар"),
    L("Flagpole and flag", "Флагшток и флаг", "Желек жана мамы"),
    L("Trees and lanterns", "Деревья и фонари", "Дарактар жана чырактар"),
    L("The great monument", "Большой монумент", "Улуу эстелик"),
  ],
  /** Cumulative points per class member to finish each stage. */
  perStudent: [6, 15, 28, 45, 70],
  asset: (stage) => `/assets/project/ala_too_${Math.max(0, Math.min(5, stage))}.glb`,
};
export const projectTargets = (students: number) => ALA_TOO.perStudent.map((p) => p * Math.max(5, students));
export function projectStage(points: number, students: number): number {
  return projectTargets(students).filter((t) => points >= t).length;
}

// ───────────────────────── Mistake review ─────────────────────────
/** A wrongly answered question comes back after these delays (review attempt 0, 1, 2…). */
export const REVIEW_DELAYS_HOURS = [6, 24, 72];
export const REVIEW_GOLD_SHARE = 0.5;

// ───────────────────────── City policy: taxes ─────────────────────────
export const TAX_MIN = 0, TAX_MAX = 30, TAX_DEFAULT = 10;
/**
 * Higher taxes bring more gold to the city budget but make citizens unhappy (and unhappy
 * citizens earn less). 10 % is neutral. Students find the balance themselves.
 */
export function taxEffect(rate: number): { incomeFactor: number; happinessDelta: number } {
  const r = Math.max(TAX_MIN, Math.min(TAX_MAX, Math.round(rate)));
  return { incomeFactor: Math.round((0.7 + r * 0.03) * 100) / 100, happinessDelta: (TAX_DEFAULT - r) * 2 };
}

// ───────────────────────── Seasonal challenges ─────────────────────────
export interface SeasonalChallenge { id: string; icon: string; from: [number, number]; to: [number, number]; goal: number; reward: number; title: Localized; text: Localized }
/** Month/day ranges (month 1–12). A range may wrap the new year. */
export const SEASONAL_CHALLENGES: SeasonalChallenge[] = [
  { id: "newyear", icon: "🎄", from: [12, 15], to: [1, 10], goal: 25, reward: 600, title: L("New Year challenge", "Новогодний вызов", "Жаңы жыл сынагы"), text: L("Answer 25 questions correctly during the New Year holidays.", "Ответьте верно на 25 вопросов за новогодние праздники.", "Жаңы жыл майрамында 25 суроого туура жооп бериңиз.") },
  { id: "nooruz", icon: "🌷", from: [3, 14], to: [3, 28], goal: 20, reward: 500, title: L("Nooruz week", "Неделя Нооруза", "Нооруз жумалыгы"), text: L("Answer 20 questions correctly during Nooruz.", "Ответьте верно на 20 вопросов в дни Нооруза.", "Нооруз күндөрү 20 суроого туура жооп бериңиз.") },
  { id: "knowledge", icon: "📚", from: [9, 1], to: [9, 14], goal: 20, reward: 400, title: L("Back to school", "Снова в школу", "Билим күнү"), text: L("Answer 20 questions correctly in the first two weeks of September.", "Ответьте верно на 20 вопросов в первые две недели сентября.", "Сентябрдын алгачкы эки жумасында 20 суроого туура жооп бериңиз.") },
  { id: "victory_spring", icon: "🌱", from: [5, 1], to: [5, 15], goal: 20, reward: 400, title: L("Spring sprint", "Весенний рывок", "Жазгы спринт"), text: L("Answer 20 questions correctly in early May.", "Ответьте верно на 20 вопросов в начале мая.", "Майдын башында 20 суроого туура жооп бериңиз.") },
];
/** The active challenge (if any) with its exact start and end dates. */
export function activeChallenge(now = new Date()): { c: SeasonalChallenge; start: Date; end: Date; key: string } | null {
  const y = now.getFullYear();
  for (const c of SEASONAL_CHALLENGES) {
    const wraps = c.to[0] < c.from[0];
    for (const sy of wraps ? [y - 1, y] : [y]) {
      const start = new Date(sy, c.from[0] - 1, c.from[1]);
      const end = new Date(wraps ? sy + 1 : sy, c.to[0] - 1, c.to[1], 23, 59, 59);
      if (now >= start && now <= end) return { c, start, end, key: `season:${c.id}:${sy}` };
    }
  }
  return null;
}

// ───────────────────────── Visiting classmates' cities ─────────────────────────
/** Fixed reactions only — no free text between students (no room for unkind words). */
export const CITY_REACTIONS = ["👍", "❤️", "🔥", "🏆", "😮"] as const;
