import {
  ACHIEVEMENTS, CITY_LEVELS, DECORATION_IDS, ROAD_IDS, cityHappiness, computeCityLevel, incomeMultiplierFor, taxEffect, levelMultiplier,
  type CityStats, type EconomyConfig, type MissionSeed, type Subject,
} from "@empire/shared";
import { config } from "../config.js";
import type { Tx } from "../db.js";
import { applyGold, type LockedWallet } from "./economy.js";
import { getDefinitions } from "./definitions.js";

export function dayKey(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: config.APP_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

export async function correctBySubject(tx: Tx, studentId: string): Promise<Record<string, number>> {
  const rows = await tx.$queryRaw<{ subject: Subject; difficulty: string; n: bigint }[]>`
    SELECT q."subject", q."difficulty", COUNT(*)::bigint AS n
    FROM "StudentAnswer" a JOIN "Question" q ON q."id" = a."questionId"
    WHERE a."studentId" = ${studentId} AND a."isCorrect" = true
    GROUP BY q."subject", q."difficulty"`;
  const out: Record<string, number> = {};
  for (const r of rows) out[`${r.subject}:${r.difficulty}`] = Number(r.n);
  return out;
}

export async function computeStats(tx: Tx, studentId: string): Promise<CityStats & { incomePerHour: number; researchPerHour: number; happiness: number; roadTiles: number; taxRate: number }> {
  const defs = await getDefinitions();
  const [city, correct, techs, wallet] = await Promise.all([
    tx.city.findUnique({ where: { studentId }, select: { taxRate: true, buildings: { select: { id: true, definitionId: true, level: true, x: true, z: true, rotation: true } } } }),
    tx.studentAnswer.count({ where: { studentId, isCorrect: true } }),
    tx.studentTechnology.count({ where: { studentId } }),
    tx.wallet.findUnique({ where: { studentId }, select: { totalEarned: true } }),
  ]);
  let population = 0, buildings = 0, incomePerHour = 0, researchPerHour = 0, roadTiles = 0;
  const has = new Set<string>();
  for (const b of city?.buildings ?? []) {
    const d = defs.get(b.definitionId);
    if (!d) continue;
    const m = levelMultiplier(b.level);
    population += Math.round(d.population * m);
    incomePerHour += d.incomePerHour * m;
    researchPerHour += d.researchPerHour * m;
    has.add(b.definitionId);
    if (!ROAD_IDS.includes(b.definitionId) && !DECORATION_IDS.includes(b.definitionId)) buildings++;
    else if (ROAD_IDS.includes(b.definitionId)) roadTiles++;
  }
  // Citizens with schools, clinics, parks, shops and a road nearby are happier and earn more.
  // Taxes: more gold for the budget, but citizens get less happy (which lowers earnings again).
  const happy = cityHappiness(city?.buildings ?? [], defs);
  const tax = taxEffect(city?.taxRate ?? 10);
  const happiness = Math.max(0, Math.min(100, happy.score + tax.happinessDelta));
  incomePerHour *= incomeMultiplierFor(happiness) * tax.incomeFactor;
  return {
    correctAnswers: correct, buildings, population, techs,
    totalEarned: wallet?.totalEarned ?? 0, hasBuildings: [...has],
    incomePerHour: Math.round(incomePerHour), researchPerHour: Math.round(researchPerHour),
    happiness, roadTiles, taxRate: city?.taxRate ?? 10,
  };
}

export interface ProgressEvents {
  levelUp?: { from: number; to: number };
  missionsCompleted: { id: string; reward: number }[];
  achievements: string[];
}

/**
 * Recomputes city level, missions and achievements after any change.
 * Must be called inside a transaction that already holds the student's wallet lock.
 */
export async function refreshProgress(tx: Tx, studentId: string, wallet: LockedWallet, economy: EconomyConfig): Promise<ProgressEvents> {
  const events: ProgressEvents = { missionsCompleted: [], achievements: [] };
  const stats = await computeStats(tx, studentId);

  // ── City level (never decreases once reached) ──
  const city = await tx.city.findUnique({ where: { studentId }, select: { id: true, level: true } });
  if (city) {
    const lvl = computeCityLevel(stats);
    if (lvl > city.level) {
      await tx.city.update({ where: { id: city.id }, data: { level: lvl } });
      events.levelUp = { from: city.level, to: lvl };
    }
  }
  const cityLevel = Math.max(city?.level ?? 1, events.levelUp?.to ?? 0);

  // ── Missions ──
  const today = dayKey();
  const since = new Date(Date.now() - 36 * 3600_000);
  const missions = await tx.mission.findMany({ where: { active: true } });
  const existing = await tx.studentMission.findMany({ where: { studentId, OR: [{ periodKey: today }, { periodKey: "once" }] } });
  const defs = await getDefinitions();

  // Today's activity (filtered by local day key in JS to respect APP_TIMEZONE).
  let todayData: null | { answers: number; earned: number; built: string[]; techs: number } = null;
  const loadToday = async () => {
    if (todayData) return todayData;
    const [answers, txs, built, techs] = await Promise.all([
      tx.studentAnswer.findMany({ where: { studentId, answeredAt: { gte: since } }, select: { answeredAt: true } }),
      tx.goldTransaction.findMany({ where: { studentId, createdAt: { gte: since }, amount: { gt: 0 }, type: { in: ["QUESTION_REWARD", "STREAK_BONUS", "PASSIVE_INCOME"] } }, select: { amount: true, createdAt: true } }),
      tx.goldTransaction.findMany({ where: { studentId, createdAt: { gte: since }, type: "PURCHASE" }, select: { definitionId: true, createdAt: true } }),
      tx.studentTechnology.findMany({ where: { studentId, unlockedAt: { gte: since } }, select: { unlockedAt: true } }),
    ]);
    todayData = {
      answers: answers.filter((a) => dayKey(a.answeredAt) === today).length,
      earned: txs.filter((t) => dayKey(t.createdAt) === today).reduce((s, t) => s + t.amount, 0),
      built: built.filter((t) => dayKey(t.createdAt) === today).map((t) => t.definitionId ?? ""),
      techs: techs.filter((t) => dayKey(t.unlockedAt) === today).length,
    };
    return todayData;
  };

  for (const m of missions) {
    const goal = m.goal as MissionSeed["goal"];
    const periodKey = m.type === "DAILY" ? today : "once";
    const row = existing.find((e) => e.missionId === m.id && e.periodKey === periodKey);
    if (row?.completedAt) continue;
    let progress = 0;
    switch (goal.kind) {
      case "ANSWER_QUESTIONS": progress = (await loadToday()).answers; break;
      case "EARN_GOLD": progress = (await loadToday()).earned; break;
      case "UNLOCK_TECH": progress = (await loadToday()).techs; break;
      case "BUILD_CATEGORY": progress = (await loadToday()).built.filter((id) => defs.get(id)?.category === goal.category).length; break;
      case "BUILD_ANY": progress = (await loadToday()).built.length; break;
      case "HAVE_BUILDINGS": progress = (goal.ids ?? []).filter((alt) => alt.split("|").some((id) => stats.hasBuildings.includes(id))).length; break;
      case "HAVE_TECH": {
        const owned = await tx.studentTechnology.findMany({ where: { studentId, techId: { in: goal.ids ?? [] } }, select: { techId: true } });
        progress = owned.length; break;
      }
      case "ROAD_TILES": progress = await tx.studentBuilding.count({ where: { city: { studentId }, definitionId: { in: ROAD_IDS } } }); break;
      case "PARK_COUNT": progress = await tx.studentBuilding.count({ where: { city: { studentId }, definitionId: { in: ["small_park", "large_park", "botanical_garden", "playground"] } } }); break;
      case "CORRECT_ANSWERS": progress = stats.correctAnswers; break;
    }
    progress = Math.min(progress, goal.target);
    const completed = progress >= goal.target;
    const reward = completed ? (m.reward ?? economy.missionReward) : 0;
    if (!row) {
      if (progress === 0) continue;
      await tx.studentMission.create({ data: { studentId, missionId: m.id, periodKey, progress, completedAt: completed ? new Date() : null, rewarded: reward } });
    } else if (row.progress !== progress || completed) {
      // Guarded update: only the transition to "completed" pays out (no double rewards).
      const res = await tx.studentMission.updateMany({ where: { id: row.id, completedAt: null }, data: { progress, completedAt: completed ? new Date() : null, rewarded: reward } });
      if (res.count === 0) continue;
    }
    if (completed && reward > 0) {
      await applyGold(tx, wallet, studentId, reward, "MISSION_REWARD", `Mission: ${m.id}`);
      events.missionsCompleted.push({ id: m.id, reward });
    }
  }

  // ── Achievements ──
  const owned = new Set((await tx.studentAchievement.findMany({ where: { studentId }, select: { achievementId: true } })).map((a) => a.achievementId));
  const missing = ACHIEVEMENTS.filter((a) => !owned.has(a.id));
  if (missing.length) {
    const bySubject = await correctBySubject(tx, studentId);
    const intermediatePlus = Object.entries(bySubject).filter(([k]) => !k.endsWith(":BEGINNER")).reduce((t, [, v]) => t + v, 0);
    const profile = await tx.studentProfile.findUnique({ where: { id: studentId }, select: { bestStreak: true } });
    const purchased = await tx.goldTransaction.count({ where: { studentId, type: "PURCHASE" } });
    const checks: Record<string, boolean> = {
      first_building: purchased > 0,
      gold_1000: stats.totalEarned >= 1000,
      math_master: stats.correctAnswers >= 20,
      logic_expert: intermediatePlus >= 15,
      tech_pioneer: stats.techs >= 3,
      city_architect: stats.buildings >= 15,
      empire_builder: cityLevel >= CITY_LEVELS.length,
      streak_5: (profile?.bestStreak ?? 0) >= 5,
    };
    for (const a of missing) {
      if (!checks[a.id]) continue;
      await tx.studentAchievement.create({ data: { studentId, achievementId: a.id } });
      events.achievements.push(a.id);
    }
  }
  return events;
}
