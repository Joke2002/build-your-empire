// Student-side "social" features: city policy (taxes), visiting classmates' cities with emoji
// reactions, trading gold/research with classmates, group-vs-group weekly competition,
// seasonal challenges and homework hand-in.
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { CITY_REACTIONS, EV, TAX_MAX, TAX_MIN, activeChallenge } from "@empire/shared";
import { studentOnly } from "../auth/auth.js";
import { prisma, studentTransaction, transaction } from "../db.js";
import { ah, badRequest, conflict, forbidden, notFound, parse } from "../lib/http.js";
import { emitTo, rooms } from "../realtime.js";
import { loadCityWithStats, syncStudentThrottled } from "../services/city.js";
import { applyGold, applyResearch, lockWallet } from "../services/economy.js";
import { emitStudentProgress } from "../services/notify.js";

export const socialRouter = Router();
socialRouter.use(...studentOnly);

async function myClass(studentId: string) {
  const m = await prisma.classMembership.findUnique({ where: { studentId }, select: { classId: true, class: { select: { teacherId: true } } } });
  if (!m) throw notFound("STUDENT_NOT_IN_CLASS");
  return { classId: m.classId, teacherId: m.class.teacherId };
}
/** Pushes fresh wallet (and optionally city) numbers to the student's open game and the teacher. */
async function notifyWallet(studentId: string, cityChanged = false) {
  const [w, m] = await Promise.all([
    prisma.wallet.findUniqueOrThrow({ where: { studentId }, select: { id: true, gold: true, researchPoints: true, totalEarned: true } }),
    prisma.classMembership.findUnique({ where: { studentId }, select: { classId: true } }),
  ]);
  if (m) await emitStudentProgress(studentId, m.classId, w, { missionsCompleted: [], achievements: [] }, cityChanged);
}
async function classmate(me: string, other: string) {
  const [a, b] = await Promise.all([myClass(me), prisma.classMembership.findUnique({ where: { studentId: other }, select: { classId: true } })]);
  if (!b || b.classId !== a.classId) throw notFound("STUDENT_NOT_FOUND");
  return a;
}

// ───────────── City policy ─────────────
socialRouter.patch("/city/tax", ah(async (req, res) => {
  const b = parse(z.object({ rate: z.number().int().min(TAX_MIN).max(TAX_MAX) }), req.body);
  const sid = req.auth!.pid;
  // collect income at the old rate first, then change it
  await syncStudentThrottled(sid, 0);
  await prisma.city.update({ where: { studentId: sid }, data: { taxRate: b.rate } });
  const { city } = await loadCityWithStats(sid);
  void notifyWallet(sid, true).catch(() => undefined);
  res.json({ city });
}));

// ───────────── Visiting classmates ─────────────
socialRouter.get("/classmates", ah(async (req, res) => {
  const sid = req.auth!.pid;
  const { classId } = await myClass(sid);
  const members = await prisma.classMembership.findMany({
    where: { classId, studentId: { not: sid } },
    include: { student: { select: { id: true, fullName: true, avatar: true, city: { select: { id: true, name: true, level: true, _count: { select: { buildings: true, reactions: true } } } } } } },
    orderBy: { student: { fullName: "asc" } },
  });
  res.json(members.filter((m) => m.student.city).map((m) => ({
    studentId: m.student.id, fullName: m.student.fullName, avatar: m.student.avatar,
    city: { name: m.student.city!.name, level: m.student.city!.level, buildings: m.student.city!._count.buildings, reactions: m.student.city!._count.reactions },
  })));
}));

socialRouter.get("/classmates/:id/city", ah(async (req, res) => {
  const sid = req.auth!.pid;
  await classmate(sid, req.params.id);
  const { city } = await loadCityWithStats(req.params.id);
  const [profile, reactions, mine] = await Promise.all([
    prisma.studentProfile.findUniqueOrThrow({ where: { id: req.params.id }, select: { fullName: true, avatar: true } }),
    prisma.cityReaction.groupBy({ by: ["emoji"], where: { cityId: city.id }, _count: true }),
    prisma.cityReaction.findUnique({ where: { cityId_fromId: { cityId: city.id, fromId: sid } }, select: { emoji: true } }),
  ]);
  res.json({ owner: profile, city, reactions: Object.fromEntries(reactions.map((r) => [r.emoji, r._count])), mine: mine?.emoji ?? null });
}));

socialRouter.post("/classmates/:id/react", ah(async (req, res) => {
  const sid = req.auth!.pid;
  if (req.params.id === sid) throw badRequest("OWN_CITY");
  await classmate(sid, req.params.id);
  const b = parse(z.object({ emoji: z.enum(CITY_REACTIONS as unknown as [string, ...string[]]).nullable() }), req.body);
  const city = await prisma.city.findUniqueOrThrow({ where: { studentId: req.params.id }, select: { id: true } });
  if (b.emoji === null) await prisma.cityReaction.deleteMany({ where: { cityId: city.id, fromId: sid } });
  else {
    await prisma.cityReaction.upsert({ where: { cityId_fromId: { cityId: city.id, fromId: sid } }, create: { cityId: city.id, fromId: sid, emoji: b.emoji }, update: { emoji: b.emoji } });
    const me = await prisma.studentProfile.findUniqueOrThrow({ where: { id: sid }, select: { fullName: true } });
    emitTo(rooms.student(req.params.id), EV.CITY_REACTION, { from: me.fullName, emoji: b.emoji });
  }
  res.json({ ok: true });
}));

// ───────────── Trading ─────────────
const MAX_OPEN = 5;
const tradeInclude = { from: { select: { id: true, fullName: true, avatar: true } }, to: { select: { id: true, fullName: true } } };

socialRouter.get("/trades", ah(async (req, res) => {
  const sid = req.auth!.pid;
  const { classId } = await myClass(sid);
  const [open, mine] = await Promise.all([
    prisma.tradeOffer.findMany({ where: { classId, status: "OPEN", OR: [{ toId: null }, { toId: sid }, { fromId: sid }] }, include: tradeInclude, orderBy: { createdAt: "desc" }, take: 60 }),
    prisma.tradeOffer.findMany({ where: { classId, status: "DONE", OR: [{ fromId: sid }, { toId: sid }] }, include: tradeInclude, orderBy: { doneAt: "desc" }, take: 15 }),
  ]);
  res.json({ open, history: mine });
}));

const amount = (max: number) => z.number().int().min(0).max(max).default(0);
socialRouter.post("/trades", ah(async (req, res) => {
  const sid = req.auth!.pid;
  const b = parse(z.object({ giveGold: amount(5000), giveResearch: amount(500), wantGold: amount(5000), wantResearch: amount(500), toId: z.string().nullish() }), req.body);
  if (b.giveGold + b.giveResearch === 0 || b.wantGold + b.wantResearch === 0) throw badRequest("TRADE_EMPTY", "Give something and ask for something");
  if ((b.giveGold && b.wantGold) || (b.giveResearch && b.wantResearch)) throw badRequest("TRADE_SAME", "Swap gold for research or research for gold");
  const { classId } = await myClass(sid);
  if (b.toId) { if (b.toId === sid) throw badRequest("OWN_CITY"); await classmate(sid, b.toId); }
  if (await prisma.tradeOffer.count({ where: { fromId: sid, status: "OPEN" } }) >= MAX_OPEN) throw conflict("TOO_MANY_TRADES", `At most ${MAX_OPEN} open offers`);
  const w = await prisma.wallet.findUniqueOrThrow({ where: { studentId: sid } });
  if (w.gold < b.giveGold) throw badRequest("INSUFFICIENT_GOLD");
  if (w.researchPoints < b.giveResearch) throw badRequest("INSUFFICIENT_RESEARCH");
  const t = await prisma.tradeOffer.create({ data: { classId, fromId: sid, toId: b.toId ?? null, giveGold: b.giveGold, giveResearch: b.giveResearch, wantGold: b.wantGold, wantResearch: b.wantResearch }, include: tradeInclude });
  emitTo(rooms.classStudents(classId), EV.TRADES_CHANGED, {});
  res.status(201).json(t);
}));

socialRouter.post("/trades/:id/cancel", ah(async (req, res) => {
  const sid = req.auth!.pid;
  const t = await prisma.tradeOffer.findFirst({ where: { id: req.params.id, fromId: sid, status: "OPEN" } });
  if (!t) throw notFound("TRADE_NOT_FOUND");
  await prisma.tradeOffer.update({ where: { id: t.id }, data: { status: "CANCELLED" } });
  emitTo(rooms.classStudents(t.classId), EV.TRADES_CHANGED, {});
  res.json({ ok: true });
}));

socialRouter.post("/trades/:id/accept", ah(async (req, res) => {
  const sid = req.auth!.pid;
  const { classId } = await myClass(sid);
  const done = await transaction(async (tx) => {
    // lock the offer, then both wallets in a fixed order (no deadlocks)
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "TradeOffer" WHERE "id" = ${req.params.id} AND "status" = 'OPEN' FOR UPDATE`;
    if (!rows[0]) throw notFound("TRADE_NOT_FOUND");
    const t = await tx.tradeOffer.findUniqueOrThrow({ where: { id: rows[0].id } });
    if (t.classId !== classId || t.fromId === sid || (t.toId && t.toId !== sid)) throw forbidden("TRADE_NOT_FOR_YOU");
    const [a, b] = [t.fromId, sid].sort();
    const wa = await lockWallet(tx, a), wb = await lockWallet(tx, b);
    const seller = a === t.fromId ? wa : wb, buyer = a === t.fromId ? wb : wa;
    if (seller.gold < t.giveGold || seller.researchPoints < t.giveResearch) throw badRequest("TRADE_SELLER_SHORT", "The offer's owner no longer has enough");
    if (buyer.gold < t.wantGold || buyer.researchPoints < t.wantResearch) throw badRequest(buyer.gold < t.wantGold ? "INSUFFICIENT_GOLD" : "INSUFFICIENT_RESEARCH");
    const note = `Trade ${t.id.slice(0, 8)}`;
    if (t.giveGold) { await applyGold(tx, seller, t.fromId, -t.giveGold, "TRADE", note); await applyGold(tx, buyer, sid, t.giveGold, "TRADE", note); }
    if (t.wantGold) { await applyGold(tx, buyer, sid, -t.wantGold, "TRADE", note); await applyGold(tx, seller, t.fromId, t.wantGold, "TRADE", note); }
    if (t.giveResearch) { await applyResearch(tx, seller, -t.giveResearch); await applyResearch(tx, buyer, t.giveResearch); }
    if (t.wantResearch) { await applyResearch(tx, buyer, -t.wantResearch); await applyResearch(tx, seller, t.wantResearch); }
    return tx.tradeOffer.update({ where: { id: t.id }, data: { status: "DONE", toId: sid, doneAt: new Date() }, include: tradeInclude });
  });
  emitTo(rooms.classStudents(classId), EV.TRADES_CHANGED, {});
  emitTo(rooms.student(done.fromId), EV.TRADE_DONE, { by: done.to?.fullName ?? "" });
  for (const id of [done.fromId, sid]) void notifyWallet(id).catch(() => undefined);
  res.json(done);
}));

// ───────────── Group vs group: this week's correct answers ─────────────
/** Monday 00:00 in Bishkek (UTC+6, no daylight saving). */
export function weekStart(now = new Date()): Date {
  const local = new Date(now.getTime() + 6 * 3600_000);
  const day = (local.getUTCDay() + 6) % 7; // Monday = 0
  const monday = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - day);
  return new Date(monday - 6 * 3600_000);
}

export async function competition(teacherId: string, now = new Date()) {
  const since = weekStart(now), prevSince = new Date(since.getTime() - 7 * 24 * 3600_000);
  const classes = await prisma.class.findMany({ where: { teacherId }, select: { id: true, name: true, _count: { select: { memberships: true } } } });
  const count = async (from: Date, to: Date) => {
    const rows = await prisma.$queryRaw<{ classId: string; n: bigint }[]>`
      SELECT m."classId", COUNT(*)::bigint AS n FROM "StudentAnswer" a JOIN "ClassMembership" m ON m."studentId" = a."studentId"
      JOIN "Class" c ON c."id" = m."classId"
      WHERE c."teacherId" = ${teacherId} AND a."isCorrect" = true AND a."answeredAt" >= ${from} AND a."answeredAt" < ${to}
      GROUP BY m."classId"`;
    return new Map(rows.map((r) => [r.classId, Number(r.n)]));
  };
  const [cur, prev] = await Promise.all([count(since, new Date(since.getTime() + 7 * 24 * 3600_000)), count(prevSince, since)]);
  const rank = (m: Map<string, number>) => classes.map((c) => ({ id: c.id, name: c.name, students: c._count.memberships, correct: m.get(c.id) ?? 0, perStudent: c._count.memberships ? Math.round(((m.get(c.id) ?? 0) / c._count.memberships) * 10) / 10 : 0 }))
    .sort((a, b) => b.perStudent - a.perStudent || b.correct - a.correct);
  const last = rank(prev);
  return { weekStart: since, standings: rank(cur), lastWinner: last[0] && last[0].correct > 0 ? { id: last[0].id, name: last[0].name } : null };
}

socialRouter.get("/competition", ah(async (req, res) => {
  const { classId, teacherId } = await myClass(req.auth!.pid);
  res.json({ myClassId: classId, ...(await competition(teacherId)) });
}));

// ───────────── Seasonal challenge ─────────────
async function seasonView(sid: string) {
  const a = activeChallenge();
  if (!a) return null;
  const [progress, claimed] = await Promise.all([
    prisma.studentAnswer.count({ where: { studentId: sid, isCorrect: true, answeredAt: { gte: a.start, lte: a.end } } }),
    prisma.goldTransaction.findFirst({ where: { studentId: sid, reason: a.key }, select: { id: true } }),
  ]);
  return { id: a.c.id, icon: a.c.icon, title: a.c.title, text: a.c.text, goal: a.c.goal, reward: a.c.reward, endsAt: a.end, progress: Math.min(progress, a.c.goal), claimed: !!claimed };
}
socialRouter.get("/season", ah(async (req, res) => { res.json(await seasonView(req.auth!.pid)); }));
socialRouter.post("/season/claim", ah(async (req, res) => {
  const sid = req.auth!.pid;
  const a = activeChallenge();
  if (!a) throw notFound("NO_CHALLENGE");
  await studentTransaction(sid, async (tx) => {
    const w = await lockWallet(tx, sid);
    if (await tx.goldTransaction.findFirst({ where: { studentId: sid, reason: a.key }, select: { id: true } })) throw conflict("ALREADY_CLAIMED");
    const n = await tx.studentAnswer.count({ where: { studentId: sid, isCorrect: true, answeredAt: { gte: a.start, lte: a.end } } });
    if (n < a.c.goal) throw badRequest("CHALLENGE_NOT_DONE");
    await applyGold(tx, w, sid, a.c.reward, "EVENT_REWARD", a.key);
  });
  void notifyWallet(sid).catch(() => undefined);
  res.json(await seasonView(sid));
}));

// ───────────── Homework (student side) ─────────────
const photo = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1.5 * 1024 * 1024, files: 1 }, fileFilter: (_req, f, cb) => cb(null, ["image/jpeg", "image/png", "image/webp"].includes(f.mimetype)) });

socialRouter.get("/homework", ah(async (req, res) => {
  const sid = req.auth!.pid;
  const { classId } = await myClass(sid);
  const list = await prisma.homework.findMany({ where: { classId }, orderBy: { createdAt: "desc" }, take: 30, include: { submissions: { where: { studentId: sid }, select: { id: true, text: true, imageUrl: true, submittedAt: true, grade: true, feedback: true, gradedAt: true } } } });
  res.json(list.map(({ submissions, ...h }) => ({ ...h, mine: submissions[0] ?? null })));
}));

socialRouter.post("/homework/:id/submit", photo.single("photo"), ah(async (req, res) => {
  const sid = req.auth!.pid;
  const { classId } = await myClass(sid);
  const hw = await prisma.homework.findFirst({ where: { id: req.params.id, classId } });
  if (!hw) throw notFound("HOMEWORK_NOT_FOUND");
  const text = String(req.body?.text ?? "").slice(0, 20_000);
  // Stored in the database (not on disk): the server's disk is wiped on every deploy.
  const imageUrl = req.file ? `data:${req.file.mimetype};base64,${req.file.buffer.toString("base64")}` : undefined;
  if (!text.trim() && !imageUrl) throw badRequest("HOMEWORK_EMPTY", "Write an answer or attach a photo");
  const prev = await prisma.homeworkSubmission.findUnique({ where: { homeworkId_studentId: { homeworkId: hw.id, studentId: sid } } });
  if (prev?.gradedAt) throw conflict("HOMEWORK_GRADED", "Already graded");
  const sub = await prisma.homeworkSubmission.upsert({
    where: { homeworkId_studentId: { homeworkId: hw.id, studentId: sid } },
    create: { homeworkId: hw.id, studentId: sid, text, imageUrl: imageUrl ?? null },
    update: { text, ...(imageUrl ? { imageUrl } : {}), submittedAt: new Date() },
  });
  emitTo(rooms.classTeachers(classId), EV.HOMEWORK_SUBMITTED, { homeworkId: hw.id });
  res.status(201).json({ id: sub.id, submittedAt: sub.submittedAt });
}));

