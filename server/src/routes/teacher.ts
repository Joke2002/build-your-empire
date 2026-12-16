import { Router } from "express";
import QRCode from "qrcode";
import { z } from "zod";
import { DEFAULT_ECONOMY, DIFFICULTIES, EV, SUBJECTS, mergeEconomy } from "@empire/shared";
import { randomCode, randomPin, hashSecret, teacherOnly } from "../auth/auth.js";
import { config } from "../config.js";
import { isUniqueViolation, prisma, transaction } from "../db.js";
import { ah, badRequest, forbidden, notFound, parse } from "../lib/http.js";
import { emitTo, isOnline, onlineIn, rooms } from "../realtime.js";
import { demolishBuilding, loadCity, moveBuilding, syncStudent } from "../services/city.js";
import { applyGold, lockWallet } from "../services/economy.js";
import { leaderboard } from "../services/leaderboard.js";
import { emitStudentProgress, studentCards } from "../services/notify.js";
import { computeStats, correctBySubject } from "../services/progression.js";
import { techTreeForStudent } from "../services/tech.js";

export const teacherRouter = Router();
teacherRouter.use(...teacherOnly);

/** Every class-scoped route goes through this: a teacher only ever sees classes they own. */
export async function ownedClass(teacherId: string, classId: string) {
  const c = await prisma.class.findFirst({ where: { id: classId, teacherId } });
  if (!c) throw notFound("CLASS_NOT_FOUND"); // 404, not 403: don't reveal other teachers' classes
  return c;
}
export async function ownedStudent(teacherId: string, studentId: string) {
  const m = await prisma.classMembership.findFirst({ where: { studentId, class: { teacherId } }, include: { class: true } });
  if (!m) throw notFound("STUDENT_NOT_FOUND");
  return m;
}

const economySchema = z.object({
  rewards: z.object(Object.fromEntries(DIFFICULTIES.map((d) => [d, z.number().int().min(0).max(1000)])) as Record<string, z.ZodNumber>).partial().optional(),
  streakBonus: z.number().int().min(0).max(1000).optional(),
  missionReward: z.number().int().min(0).max(5000).optional(),
  passiveIncomeMultiplier: z.number().min(0).max(5).optional(),
  passiveIncomeCapHours: z.number().min(0).max(72).optional(),
  demolishRefundPercent: z.number().int().min(0).max(100).optional(),
  startingGold: z.number().int().min(0).max(100000).optional(),
  researchPerCorrect: z.object(Object.fromEntries(DIFFICULTIES.map((d) => [d, z.number().int().min(0).max(500)])) as Record<string, z.ZodNumber>).partial().optional(),
});

// ───────────── Dashboard ─────────────
teacherRouter.get("/dashboard", ah(async (req, res) => {
  const teacherId = req.auth!.pid;
  const classes = await prisma.class.findMany({ where: { teacherId }, select: { id: true } });
  const classIds = classes.map((c) => c.id);
  const members = await prisma.classMembership.findMany({ where: { classId: { in: classIds } }, select: { studentId: true } });
  const studentIds = members.map((m) => m.studentId);
  const [activeLessons, answers, correct, recent] = await Promise.all([
    prisma.lesson.count({ where: { classId: { in: classIds }, status: { in: ["RUNNING", "PAUSED"] } } }),
    prisma.studentAnswer.count({ where: { studentId: { in: studentIds } } }),
    prisma.studentAnswer.count({ where: { studentId: { in: studentIds }, isCorrect: true } }),
    prisma.studentProfile.findMany({ where: { id: { in: studentIds }, user: { lastSeenAt: { not: null } } }, orderBy: { user: { lastSeenAt: "desc" } }, take: 8, select: { id: true } }),
  ]);
  const recentCards = recent.length ? await studentCards({ classIds }) : [];
  res.json({
    totalClasses: classIds.length,
    totalStudents: studentIds.length,
    online: onlineIn(studentIds),
    activeLessons,
    totalAnswers: answers,
    accuracy: answers ? Math.round((correct / answers) * 100) : null,
    recentStudents: recent.map((r) => recentCards.find((c) => c.id === r.id)).filter(Boolean),
  });
}));

// ───────────── Classes ─────────────
const classBody = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).default(""),
});

teacherRouter.get("/classes", ah(async (req, res) => {
  const classes = await prisma.class.findMany({
    where: { teacherId: req.auth!.pid },
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { memberships: true } }, sessions: { where: { status: "ACTIVE" }, take: 1 }, lessons: { where: { status: { in: ["RUNNING", "PAUSED"] } }, take: 1 }, memberships: { select: { studentId: true } } },
  });
  res.json(classes.map(({ memberships, ...c }) => ({
    id: c.id, name: c.name, description: c.description, accessCode: c.accessCode, joinOpen: c.joinOpen, createdAt: c.createdAt,
    studentCount: c._count.memberships, online: onlineIn(memberships.map((m) => m.studentId)),
    activeSession: c.sessions[0] ?? null, activeLesson: c.lessons[0] ?? null,
  })));
}));

async function uniqueCode(): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const c = randomCode(6);
    if (!(await prisma.class.findUnique({ where: { accessCode: c }, select: { id: true } }))) return c;
  }
  throw new Error("Could not generate a unique code");
}

teacherRouter.post("/classes", ah(async (req, res) => {
  const body = parse(classBody, req.body);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const c = await prisma.class.create({ data: { ...body, teacherId: req.auth!.pid, accessCode: await uniqueCode(), economy: DEFAULT_ECONOMY as never } });
      return res.status(201).json(c);
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
    }
  }
  throw new Error("Could not create class");
}));

teacherRouter.get("/classes/:id", ah(async (req, res) => {
  const c = await ownedClass(req.auth!.pid, req.params.id);
  const [session, lesson, students] = await Promise.all([
    prisma.classroomSession.findFirst({ where: { classId: c.id, status: "ACTIVE" } }),
    prisma.lesson.findFirst({ where: { classId: c.id, status: { in: ["RUNNING", "PAUSED"] } } }),
    studentCards({ classId: c.id }),
  ]);
  res.json({ ...c, economy: mergeEconomy(c.economy), joinUrl: `${config.appUrl}/join?code=${c.accessCode}`, activeSession: session, activeLesson: lesson, students });
}));

teacherRouter.patch("/classes/:id", ah(async (req, res) => {
  const c = await ownedClass(req.auth!.pid, req.params.id);
  const body = parse(classBody.partial().extend({ joinOpen: z.boolean().optional(), allowTeacherCityEdits: z.boolean().optional(), economy: economySchema.optional() }), req.body);
  const economy = body.economy ? mergeEconomy({ ...mergeEconomy(c.economy), ...body.economy, rewards: { ...mergeEconomy(c.economy).rewards, ...(body.economy.rewards ?? {}) }, researchPerCorrect: { ...mergeEconomy(c.economy).researchPerCorrect, ...(body.economy.researchPerCorrect ?? {}) } }) : undefined;
  const updated = await prisma.class.update({ where: { id: c.id }, data: { ...body, economy: economy as never } });
  res.json({ ...updated, economy: mergeEconomy(updated.economy) });
}));

teacherRouter.delete("/classes/:id", ah(async (req, res) => {
  const c = await ownedClass(req.auth!.pid, req.params.id);
  const body = parse(z.object({ confirmName: z.string() }), req.body);
  if (body.confirmName.trim() !== c.name) throw badRequest("CONFIRMATION_MISMATCH", "Type the class name to confirm deletion");
  // Students belong to exactly one class: delete their accounts (and cities) with it.
  await transaction(async (tx) => {
    const members = await tx.classMembership.findMany({ where: { classId: c.id }, include: { student: { select: { userId: true } } } });
    await tx.class.delete({ where: { id: c.id } });
    await tx.user.deleteMany({ where: { id: { in: members.map((m) => m.student.userId) } } });
  });
  res.json({ ok: true });
}));

teacherRouter.post("/classes/:id/regenerate-code", ah(async (req, res) => {
  const c = await ownedClass(req.auth!.pid, req.params.id);
  const updated = await prisma.class.update({ where: { id: c.id }, data: { accessCode: await uniqueCode() } });
  res.json({ accessCode: updated.accessCode });
}));

teacherRouter.get("/classes/:id/qr", ah(async (req, res) => {
  const c = await ownedClass(req.auth!.pid, req.params.id);
  const url = `${config.appUrl}/join?code=${c.accessCode}`;
  const dataUrl = await QRCode.toDataURL(url, { width: 512, margin: 1, color: { dark: "#0b1530", light: "#ffffff" } });
  res.json({ url, dataUrl, accessCode: c.accessCode });
}));

teacherRouter.post("/classes/:id/sessions/start", ah(async (req, res) => {
  const c = await ownedClass(req.auth!.pid, req.params.id);
  const existing = await prisma.classroomSession.findFirst({ where: { classId: c.id, status: "ACTIVE" } });
  if (existing) return res.json(existing);
  res.status(201).json(await prisma.classroomSession.create({ data: { classId: c.id } }));
}));

teacherRouter.post("/classes/:id/sessions/end", ah(async (req, res) => {
  const c = await ownedClass(req.auth!.pid, req.params.id);
  await prisma.classroomSession.updateMany({ where: { classId: c.id, status: "ACTIVE" }, data: { status: "ENDED", endedAt: new Date() } });
  res.json({ ok: true });
}));

teacherRouter.get("/classes/:id/stats", ah(async (req, res) => {
  const c = await ownedClass(req.auth!.pid, req.params.id);
  res.json(await classAnalytics([c.id]));
}));

teacherRouter.get("/classes/:id/leaderboard", ah(async (req, res) => {
  const c = await ownedClass(req.auth!.pid, req.params.id);
  const q = parse(z.object({ category: z.string().default("EDUCATION"), period: z.enum(["all", "week", "lesson"]).default("all"), lessonId: z.string().optional() }), req.query);
  res.json(await leaderboard(c.id, q.category, q.period, q.lessonId));
}));

// ───────────── Students ─────────────
teacherRouter.get("/students", ah(async (req, res) => {
  const classes = await prisma.class.findMany({ where: { teacherId: req.auth!.pid }, select: { id: true, name: true } });
  const q = parse(z.object({ classId: z.string().optional() }), req.query);
  if (q.classId && !classes.some((c) => c.id === q.classId)) throw notFound("CLASS_NOT_FOUND");
  const cards = await studentCards(q.classId ? { classId: q.classId } : { classIds: classes.map((c) => c.id) });
  res.json({ classes, students: cards });
}));

/**
 * Teacher → student city. Loads the selected student's own, persisted city (buildings with
 * coordinates, rotations and levels), wallet, statistics, technologies and achievements.
 */
teacherRouter.get("/students/:studentId/city", ah(async (req, res) => {
  const m = await ownedStudent(req.auth!.pid, req.params.studentId);
  const studentId = m.studentId;
  await syncStudent(studentId); // bring passive income & progression up to date before inspection
  const [profile, city, wallet, techTree, achievements, bySubject, answers, stats, recentTx] = await Promise.all([
    prisma.studentProfile.findUniqueOrThrow({ where: { id: studentId }, include: { user: { select: { lastSeenAt: true, createdAt: true } } } }),
    loadCity(studentId),
    prisma.wallet.findUniqueOrThrow({ where: { studentId } }),
    techTreeForStudent(studentId),
    prisma.studentAchievement.findMany({ where: { studentId }, include: { achievement: true }, orderBy: { unlockedAt: "asc" } }),
    correctBySubject(prisma as never, studentId),
    prisma.studentAnswer.groupBy({ by: ["isCorrect"], where: { studentId }, _count: true }),
    computeStats(prisma as never, studentId),
    prisma.goldTransaction.findMany({ where: { studentId }, orderBy: { createdAt: "desc" }, take: 15 }),
  ]);
  const total = answers.reduce((s, a) => s + a._count, 0);
  const correct = answers.find((a) => a.isCorrect)?._count ?? 0;
  const subjects = Object.fromEntries(SUBJECTS.map((s) => [s, Object.entries(bySubject).filter(([k]) => k.startsWith(s + ":")).reduce((t, [, v]) => t + v, 0)]));
  res.json({
    student: { id: profile.id, fullName: profile.fullName, avatar: profile.avatar, currentStreak: profile.currentStreak, bestStreak: profile.bestStreak, lastSeenAt: profile.user.lastSeenAt, joinedAt: profile.user.createdAt, online: isOnline(studentId) },
    class: { id: m.class.id, name: m.class.name, allowTeacherCityEdits: m.class.allowTeacherCityEdits, demolishRefundPercent: mergeEconomy(m.class.economy).demolishRefundPercent },
    city,
    wallet: { gold: wallet.gold, researchPoints: wallet.researchPoints, totalEarned: wallet.totalEarned },
    education: { totalAnswers: total, correctAnswers: correct, accuracy: total ? Math.round((correct / total) * 100) : null, bySubject: subjects },
    stats,
    technologies: techTree.filter((t) => t.unlocked).map((t) => ({ id: t.id, name: t.name, category: t.category, unlockedAt: t.unlockedAt })),
    achievements: achievements.map((a) => ({ id: a.achievementId, icon: a.achievement.icon, title: a.achievement.title, unlockedAt: a.unlockedAt })),
    recentTransactions: recentTx,
  });
}));

/** Teacher edits are off by default and must be enabled per class. Purchases are never made on a student's behalf. */
async function assertEditable(teacherId: string, studentId: string) {
  const m = await ownedStudent(teacherId, studentId);
  if (!m.class.allowTeacherCityEdits) throw forbidden("TEACHER_EDITING_DISABLED", "Enable teacher city editing in the class settings first");
  return m;
}

teacherRouter.patch("/students/:studentId/buildings/:buildingId", ah(async (req, res) => {
  const m = await assertEditable(req.auth!.pid, req.params.studentId);
  const pos = parse(z.object({ x: z.number().int(), z: z.number().int(), rotation: z.number().int().min(0).max(3) }), req.body);
  const r = await moveBuilding(m.studentId, req.params.buildingId, pos);
  await emitStudentProgress(m.studentId, r.classId, r.wallet, r.progress, true);
  res.json(r.result);
}));

teacherRouter.delete("/students/:studentId/buildings/:buildingId", ah(async (req, res) => {
  const m = await assertEditable(req.auth!.pid, req.params.studentId);
  const r = await demolishBuilding(m.studentId, req.params.buildingId);
  await emitStudentProgress(m.studentId, r.classId, r.wallet, r.progress, true);
  res.json(r.result);
}));

teacherRouter.post("/students/:studentId/gold", ah(async (req, res) => {
  const m = await ownedStudent(req.auth!.pid, req.params.studentId);
  const body = parse(z.object({ amount: z.number().int().min(-10000).max(10000).refine((n) => n !== 0), reason: z.string().trim().min(3).max(200) }), req.body);
  const wallet = await transaction(async (tx) => {
    const w = await lockWallet(tx, m.studentId);
    await applyGold(tx, w, m.studentId, body.amount, "TEACHER_ADJUSTMENT", `Teacher: ${body.reason}`);
    return w;
  });
  await emitStudentProgress(m.studentId, m.classId, wallet, { missionsCompleted: [], achievements: [] });
  if (body.amount > 0) emitTo(rooms.classTeachers(m.classId), EV.GOLD_AWARDED, { studentId: m.studentId, amount: body.amount, balance: wallet.gold });
  res.json({ gold: wallet.gold });
}));

teacherRouter.post("/students/:studentId/reset-pin", ah(async (req, res) => {
  const m = await ownedStudent(req.auth!.pid, req.params.studentId);
  const pin = randomPin();
  const s = await prisma.studentProfile.findUniqueOrThrow({ where: { id: m.studentId }, select: { userId: true } });
  await prisma.user.update({ where: { id: s.userId }, data: { passwordHash: await hashSecret(pin) } });
  res.json({ pin });
}));

teacherRouter.delete("/students/:studentId", ah(async (req, res) => {
  const m = await ownedStudent(req.auth!.pid, req.params.studentId);
  const s = await prisma.studentProfile.findUniqueOrThrow({ where: { id: m.studentId }, select: { userId: true } });
  await prisma.user.delete({ where: { id: s.userId } }); // cascades to profile, city, wallet, answers…
  res.json({ ok: true });
}));

// ───────────── Analytics ─────────────
export async function classAnalytics(classIds: string[]) {
  const members = await prisma.classMembership.findMany({ where: { classId: { in: classIds } }, select: { studentId: true } });
  const ids = members.map((m) => m.studentId);
  const since = new Date(Date.now() - 14 * 86400_000);
  const [bySubject, byDifficulty, perDay, hardest] = await Promise.all([
    prisma.$queryRaw<{ subject: string; total: bigint; correct: bigint }[]>`
      SELECT q."subject", COUNT(*)::bigint total, SUM(CASE WHEN a."isCorrect" THEN 1 ELSE 0 END)::bigint correct
      FROM "StudentAnswer" a JOIN "Question" q ON q.id = a."questionId" WHERE a."studentId" = ANY(${ids}) GROUP BY q."subject"`,
    prisma.$queryRaw<{ difficulty: string; total: bigint; correct: bigint }[]>`
      SELECT q."difficulty", COUNT(*)::bigint total, SUM(CASE WHEN a."isCorrect" THEN 1 ELSE 0 END)::bigint correct
      FROM "StudentAnswer" a JOIN "Question" q ON q.id = a."questionId" WHERE a."studentId" = ANY(${ids}) GROUP BY q."difficulty"`,
    prisma.$queryRaw<{ day: string; total: bigint; correct: bigint }[]>`
      SELECT to_char(date_trunc('day', a."answeredAt"), 'YYYY-MM-DD') AS day, COUNT(*)::bigint total, SUM(CASE WHEN a."isCorrect" THEN 1 ELSE 0 END)::bigint correct
      FROM "StudentAnswer" a WHERE a."studentId" = ANY(${ids}) AND a."answeredAt" >= ${since} GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ id: string; prompt: string; subject: string; total: bigint; correct: bigint }[]>`
      SELECT q.id, q.prompt, q."subject", COUNT(*)::bigint total, SUM(CASE WHEN a."isCorrect" THEN 1 ELSE 0 END)::bigint correct
      FROM "StudentAnswer" a JOIN "Question" q ON q.id = a."questionId" WHERE a."studentId" = ANY(${ids})
      GROUP BY q.id HAVING COUNT(*) >= 2 ORDER BY (SUM(CASE WHEN a."isCorrect" THEN 1 ELSE 0 END)::float / COUNT(*)) ASC LIMIT 5`,
  ]);
  const n = (r: { total: bigint; correct: bigint }) => ({ total: Number(r.total), correct: Number(r.correct), accuracy: Number(r.total) ? Math.round((Number(r.correct) / Number(r.total)) * 100) : 0 });
  return {
    students: ids.length,
    bySubject: bySubject.map((r) => ({ subject: r.subject, ...n(r) })),
    byDifficulty: byDifficulty.map((r) => ({ difficulty: r.difficulty, ...n(r) })),
    perDay: perDay.map((r) => ({ day: r.day, ...n(r) })),
    hardestQuestions: hardest.map((r) => ({ id: r.id, prompt: r.prompt, subject: r.subject, ...n(r) })),
  };
}

teacherRouter.get("/analytics", ah(async (req, res) => {
  const classes = await prisma.class.findMany({ where: { teacherId: req.auth!.pid }, select: { id: true } });
  res.json(await classAnalytics(classes.map((c) => c.id)));
}));
