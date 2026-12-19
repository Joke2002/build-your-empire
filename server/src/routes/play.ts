import { Router } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { z } from "zod";
import { EV, GRID_SIZE, REVIEW_GOLD_SHARE, type Localized } from "@empire/shared";
import { studentOnly } from "../auth/auth.js";
import { prisma } from "../db.js";
import { ah, parse } from "../lib/http.js";
import { emitTo, rooms } from "../realtime.js";
import {
  demolishBuilding, loadCityWithStats, moveBuilding, placeRoads, purchaseBuilding, syncStudentThrottled, unlockTerritory, upgradeBuilding, type CityMutationResult,
} from "../services/city.js";
import { economyForStudent } from "../services/economy.js";
import { leaderboard } from "../services/leaderboard.js";
import { nextPracticeQuestion, studentLessonView, studentTestView, studentTests, submitAnswer } from "../services/lessons.js";
import { emitStudentProgress } from "../services/notify.js";
import { dayKey } from "../services/progression.js";
import { activeEvent, dueReviews, eventDTO, projectView } from "../services/life.js";
import { toPublicQuestion } from "../services/questions.js";
import { researchTech, techTreeForStudent } from "../services/tech.js";

export const playRouter = Router();
playRouter.use(...studentOnly);
// Generous per-student limiter against scripted spam (keyed by account, not IP).
playRouter.use(rateLimit({ windowMs: 60_000, limit: 240, keyGenerator: (req) => req.auth?.pid ?? ipKeyGenerator(req.ip ?? ""), standardHeaders: "draft-7", legacyHeaders: false, message: { error: "TOO_MANY_REQUESTS" } }));

const coord = z.number().int().min(0).max(GRID_SIZE - 1);
const rotation = z.number().int().min(0).max(3);

async function stateFor(studentId: string) {
  const { economy } = await economyForStudent(studentId);
  const [profile, wallet, { city, stats }, missions, achievements, techs] = await Promise.all([
    prisma.studentProfile.findUniqueOrThrow({ where: { id: studentId }, include: { membership: { include: { class: { select: { id: true, name: true } } } } } }),
    prisma.wallet.findUniqueOrThrow({ where: { studentId } }),
    loadCityWithStats(studentId),
    missionsFor(studentId, economy),
    prisma.studentAchievement.findMany({ where: { studentId }, include: { achievement: true }, orderBy: { unlockedAt: "asc" } }),
    prisma.studentTechnology.findMany({ where: { studentId }, select: { techId: true } }),
  ]);
  const [lesson, event] = await Promise.all([studentLessonView(studentId), activeEvent(prisma, studentId)]);
  return {
    event: eventDTO(event),
    profile: { id: profile.id, fullName: profile.fullName, avatar: profile.avatar, currentStreak: profile.currentStreak, bestStreak: profile.bestStreak, classId: profile.membership?.class.id, className: profile.membership?.class.name },
    wallet: { gold: wallet.gold, researchPoints: wallet.researchPoints, totalEarned: wallet.totalEarned },
    city,
    unlockedTechs: techs.map((t) => t.techId),
    missions,
    achievements: achievements.map((a) => ({ id: a.achievementId, icon: a.achievement.icon, title: a.achievement.title as Localized, unlockedAt: a.unlockedAt })),
    lesson,
    economy: { demolishRefundPercent: economy.demolishRefundPercent },
    // Progress toward the next city level (what the student has vs. what is required).
    stats: { correctAnswers: stats.correctAnswers, buildings: stats.buildings, population: stats.population, techs: stats.techs, totalEarned: stats.totalEarned },
  };
}

async function missionsFor(studentId: string, economyIn?: Awaited<ReturnType<typeof economyForStudent>>["economy"]) {
  const today = dayKey();
  const [missions, progress] = await Promise.all([
    prisma.mission.findMany({ where: { active: true }, orderBy: [{ type: "asc" }, { id: "asc" }] }),
    prisma.studentMission.findMany({ where: { studentId, OR: [{ periodKey: today }, { periodKey: "once" }] } }),
  ]);
  const economy = economyIn ?? (await economyForStudent(studentId)).economy;
  return missions.map((m) => {
    const p = progress.find((x) => x.missionId === m.id && x.periodKey === (m.type === "DAILY" ? today : "once"));
    return { id: m.id, type: m.type, title: m.title, description: m.description, target: (m.goal as { target: number }).target, progress: p?.progress ?? 0, completed: !!p?.completedAt, reward: m.reward ?? economy.missionReward };
  });
}

/** Emits real-time updates after a committed city change and returns the fresh state. */
async function afterCityChange(studentId: string, r: CityMutationResult, extraEvent?: [string, unknown]) {
  await emitStudentProgress(studentId, r.classId, r.wallet, r.progress, true);
  if (extraEvent) emitTo(rooms.classTeachers(r.classId), extraEvent[0], extraEvent[1]);
  return { ...(await stateFor(studentId)), progress: r.progress };
}

playRouter.get("/state", ah(async (req, res) => {
  const studentId = req.auth!.pid;
  const r = await syncStudentThrottled(studentId); // passive income + progression are computed on the server
  if (r && (r.progress.levelUp || r.progress.missionsCompleted.length || r.progress.achievements.length)) await emitStudentProgress(studentId, r.classId, r.wallet, r.progress);
  res.json({ ...(await stateFor(studentId)), progress: r?.progress ?? { missionsCompleted: [], achievements: [] } });
}));

// ───────────── City ─────────────
playRouter.post("/city/buildings", ah(async (req, res) => {
  const b = parse(z.object({ definitionId: z.string().max(60), x: coord, z: coord, rotation, idempotencyKey: z.string().uuid().optional() }), req.body);
  const r = await purchaseBuilding(req.auth!.pid, b);
  res.status(201).json(await afterCityChange(req.auth!.pid, r, [EV.BUILDING_PURCHASED, { studentId: req.auth!.pid, definitionId: b.definitionId }]));
}));

playRouter.post("/city/roads", ah(async (req, res) => {
  const b = parse(z.object({ tiles: z.array(z.object({ x: coord, z: coord })).min(1).max(200), definitionId: z.enum(["road", "bridge"]).default("road") }), req.body);
  const r = await placeRoads(req.auth!.pid, b.tiles, b.definitionId);
  res.status(201).json(await afterCityChange(req.auth!.pid, r));
}));

playRouter.patch("/city/buildings/:id", ah(async (req, res) => {
  const b = parse(z.object({ x: coord, z: coord, rotation }), req.body);
  const r = await moveBuilding(req.auth!.pid, req.params.id, b);
  res.json(await afterCityChange(req.auth!.pid, r));
}));

playRouter.post("/city/buildings/:id/upgrade", ah(async (req, res) => {
  const r = await upgradeBuilding(req.auth!.pid, req.params.id);
  res.json(await afterCityChange(req.auth!.pid, r));
}));

playRouter.delete("/city/buildings/:id", ah(async (req, res) => {
  const r = await demolishBuilding(req.auth!.pid, req.params.id);
  res.json({ ...(await afterCityChange(req.auth!.pid, r)), refund: r.result.refund });
}));

playRouter.post("/city/territories/:id/unlock", ah(async (req, res) => {
  const r = await unlockTerritory(req.auth!.pid, req.params.id);
  res.json(await afterCityChange(req.auth!.pid, r));
}));

// ───────────── Questions ─────────────
playRouter.get("/practice", ah(async (req, res) => {
  const q = parse(z.object({ courseId: z.string().max(60).optional() }), req.query);
  res.json({ question: await nextPracticeQuestion(req.auth!.pid, q.courseId) });
}));

// ───────────── Mistake review ─────────────
playRouter.get("/review", ah(async (req, res) => {
  const studentId = req.auth!.pid;
  const { classId, teacherId, economy } = await economyForStudent(studentId);
  const openTests = (await prisma.quizAssignment.findMany({ where: { classId, active: true }, select: { quizId: true } })).map((x) => x.quizId);
  const due = await dueReviews(studentId, teacherId, openTests);
  const next = due[0] ? await prisma.question.findUnique({ where: { id: due[0].questionId }, include: { options: true, course: { select: { name: true } } } }) : null;
  const q = next ? toPublicQuestion(next, economy, studentId + "review" + due[0].attempt) : null;
  res.json({ due: due.length, question: q ? { ...q, reward: Math.round(q.reward * REVIEW_GOLD_SHARE) } : null });
}));

// ───────────── Group project ─────────────
playRouter.get("/project", ah(async (req, res) => {
  const { classId } = await economyForStudent(req.auth!.pid);
  res.json(await projectView(classId, req.auth!.pid));
}));

// ───────────── Tests given by the teacher ─────────────
playRouter.get("/tests", ah(async (req, res) => res.json(await studentTests(req.auth!.pid))));
playRouter.get("/tests/:id", ah(async (req, res) => res.json(await studentTestView(req.auth!.pid, req.params.id))));

playRouter.get("/lesson", ah(async (req, res) => {
  res.json(await studentLessonView(req.auth!.pid));
}));

playRouter.post("/answer", ah(async (req, res) => {
  const b = parse(z.object({ questionId: z.string().max(60), lessonId: z.string().max(60).optional(), assignmentId: z.string().max(60).optional(), review: z.boolean().optional(), answer: z.unknown() }), req.body);
  const { classId: _c, lessonId: _l, ...result } = await submitAnswer(req.auth!.pid, b);
  res.json(result);
}));

// ───────────── Technology ─────────────
playRouter.get("/tech", ah(async (req, res) => {
  const wallet = await prisma.wallet.findUniqueOrThrow({ where: { studentId: req.auth!.pid } });
  res.json({ researchPoints: wallet.researchPoints, techs: await techTreeForStudent(req.auth!.pid) });
}));

playRouter.post("/tech/:id/research", ah(async (req, res) => {
  const r = await researchTech(req.auth!.pid, req.params.id);
  await emitStudentProgress(req.auth!.pid, r.classId, r.wallet, r.progress, true);
  emitTo(rooms.classTeachers(r.classId), EV.TECH_UNLOCKED, { studentId: req.auth!.pid, techId: r.techId });
  emitTo(rooms.student(req.auth!.pid), EV.TECH_UNLOCKED, { techId: r.techId });
  res.json({ researchPoints: r.wallet.researchPoints, techs: await techTreeForStudent(req.auth!.pid), progress: r.progress });
}));

// ───────────── Missions / leaderboard / history ─────────────
playRouter.get("/missions", ah(async (req, res) => res.json(await missionsFor(req.auth!.pid))));

playRouter.get("/leaderboard", ah(async (req, res) => {
  const { classId } = await economyForStudent(req.auth!.pid);
  const q = parse(z.object({ category: z.string().default("EDUCATION"), period: z.enum(["all", "week"]).default("all") }), req.query);
  res.json(await leaderboard(classId, q.category, q.period));
}));

playRouter.get("/transactions", ah(async (req, res) => {
  res.json(await prisma.goldTransaction.findMany({ where: { studentId: req.auth!.pid }, orderBy: { createdAt: "desc" }, take: 50 }));
}));
