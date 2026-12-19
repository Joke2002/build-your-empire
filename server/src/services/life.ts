import {
  ALA_TOO, CITY_EVENTS, EV, EVENT_GAP_HOURS, EVENT_HOURS, PROJECT_POINTS, PROJECT_STAGE_BONUS, REVIEW_DELAYS_HOURS,
  eventReward, pickCityEvent, projectStage, projectTargets, type CityEventKind, type Difficulty,
} from "@empire/shared";
import { prisma, studentTransaction, type Tx } from "../db.js";
import { keyedDebounce } from "../lib/concurrency.js";
import { emitTo, rooms } from "../realtime.js";
import { applyGold, lockWallet, type LockedWallet } from "./economy.js";
import { pushStudentCard } from "./notify.js";

// ─────────────────────────── City events ───────────────────────────

export async function activeEvent(tx: Tx | typeof prisma, studentId: string) {
  return tx.cityEvent.findFirst({ where: { studentId, resolvedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" } });
}

export function eventDTO(e: { id: string; kind: string; required: number; progress: number; reward: number; penalty: boolean; expiresAt: Date; resolvedAt: Date | null } | null) {
  if (!e) return null;
  const def = CITY_EVENTS[e.kind as CityEventKind];
  return { id: e.id, kind: e.kind, icon: def?.icon ?? "❗", title: def?.title, text: def?.text, required: e.required, progress: e.progress, reward: e.reward, penalty: e.penalty, expiresAt: e.expiresAt.toISOString(), resolved: !!e.resolvedAt };
}

/** Starts a new event when the city is big enough and the previous one was a while ago. Runs inside the student's transaction. */
export async function maybeStartEvent(tx: Tx, studentId: string, s: { hasBuildings: string[]; population: number; roadTiles: number; buildings: number }, cityLevel: number) {
  const last = await tx.cityEvent.findFirst({ where: { studentId }, orderBy: { createdAt: "desc" } });
  const now = Date.now();
  if (last && (last.resolvedAt === null && last.expiresAt.getTime() > now)) return null; // one at a time
  if (last && now - last.createdAt.getTime() < EVENT_GAP_HOURS * 3600_000) return null;
  const kind = pickCityEvent({ buildings: s.hasBuildings, population: s.population, roadTiles: s.roadTiles, buildingCount: s.buildings }, Math.random());
  if (!kind) return null;
  const def = CITY_EVENTS[kind];
  return tx.cityEvent.create({ data: { studentId, kind, required: def.required, penalty: def.penalty, reward: eventReward(kind, cityLevel), expiresAt: new Date(now + EVENT_HOURS * 3600_000) } });
}

/** A correct answer moves the active event forward; finishing it pays the reward. Inside the student's transaction. */
export async function advanceEvent(tx: Tx, studentId: string, wallet: LockedWallet) {
  const e = await activeEvent(tx, studentId);
  if (!e) return null;
  const progress = e.progress + 1;
  const done = progress >= e.required;
  const upd = await tx.cityEvent.updateMany({ where: { id: e.id, resolvedAt: null, progress: e.progress }, data: { progress, ...(done ? { resolvedAt: new Date() } : {}) } });
  if (!upd.count) return null;
  if (done) await applyGold(tx, wallet, studentId, e.reward, "EVENT_REWARD", `City event: ${e.kind}`);
  return { ...eventDTO({ ...e, progress, resolvedAt: done ? new Date() : null })!, justResolved: done };
}

// ─────────────────────────── Group project ───────────────────────────

const projectDebounce = keyedDebounce(1500);

export async function projectView(classId: string, studentId?: string) {
  const [proj, members] = await Promise.all([
    prisma.classProject.findUnique({ where: { classId }, include: { contributions: { orderBy: { points: "desc" }, take: 10, include: { student: { select: { fullName: true, avatar: true } } } } } }),
    prisma.classMembership.count({ where: { classId } }),
  ]);
  const mine = studentId ? await prisma.projectContribution.findUnique({ where: { classId_studentId: { classId, studentId } } }) : null;
  return {
    id: ALA_TOO.id, title: ALA_TOO.title, stages: ALA_TOO.stages,
    points: proj?.points ?? 0, stage: proj?.stage ?? 0, targets: projectTargets(members), members,
    completedAt: proj?.completedAt ?? null, startedAt: proj?.startedAt ?? null,
    asset: ALA_TOO.asset(proj?.stage ?? 0),
    top: (proj?.contributions ?? []).map((c) => ({ studentId: c.studentId, fullName: c.student.fullName, avatar: c.student.avatar, points: c.points })),
    myPoints: mine?.points ?? 0,
  };
}

/**
 * Adds a correct answer to the group project. Runs after the answer is saved, with single
 * atomic statements (never inside a student's transaction, so a whole class answering at once
 * does not queue on one row). Crossing a stage pays every member a bonus.
 */
export async function addProjectPoints(classId: string, studentId: string, difficulty: Difficulty) {
  const pts = PROJECT_POINTS[difficulty] ?? 1;
  await prisma.$executeRaw`INSERT INTO "ClassProject" ("classId") VALUES (${classId}) ON CONFLICT DO NOTHING`;
  const [row] = await prisma.$queryRaw<{ points: number; stage: number }[]>`
    UPDATE "ClassProject" SET "points" = "points" + ${pts} WHERE "classId" = ${classId} AND "completedAt" IS NULL RETURNING "points", "stage"`;
  if (!row) return; // finished project: waits for the teacher to start a new one
  await prisma.$executeRaw`
    INSERT INTO "ProjectContribution" ("classId", "studentId", "points") VALUES (${classId}, ${studentId}, ${pts})
    ON CONFLICT ("classId", "studentId") DO UPDATE SET "points" = "ProjectContribution"."points" + ${pts}`;
  const members = await prisma.classMembership.count({ where: { classId } });
  const stage = projectStage(row.points, members);
  if (stage > row.stage) {
    const done = stage >= ALA_TOO.stages.length;
    const won = await prisma.classProject.updateMany({ where: { classId, stage: row.stage }, data: { stage, ...(done ? { completedAt: new Date() } : {}) } });
    if (won.count) {
      emitTo(rooms.classStudents(classId), EV.PROJECT_STAGE, { stage, title: ALA_TOO.stages[stage - 1], bonus: PROJECT_STAGE_BONUS * stage });
      emitTo(rooms.classTeachers(classId), EV.PROJECT_STAGE, { stage });
      void payStageBonus(classId, row.stage + 1, stage);
    }
  }
  projectDebounce(classId, async () => {
    const v = await projectView(classId);
    emitTo(rooms.classStudents(classId), EV.PROJECT_UPDATED, { points: v.points, stage: v.stage, targets: v.targets });
    emitTo(rooms.classTeachers(classId), EV.PROJECT_UPDATED, { points: v.points, stage: v.stage, targets: v.targets });
  });
}

async function payStageBonus(classId: string, fromStage: number, toStage: number) {
  const members = await prisma.classMembership.findMany({ where: { classId }, select: { studentId: true } });
  let amount = 0;
  for (let s = fromStage; s <= toStage; s++) amount += PROJECT_STAGE_BONUS * s;
  for (const m of members) {
    try {
      const wallet = await studentTransaction(m.studentId, async (tx) => {
        const w = await lockWallet(tx, m.studentId);
        await applyGold(tx, w, m.studentId, amount, "PROJECT_BONUS", `Group project stage ${toStage}`);
        return w;
      });
      emitTo(rooms.student(m.studentId), EV.WALLET_UPDATED, { gold: wallet.gold, researchPoints: wallet.researchPoints, totalEarned: wallet.totalEarned });
      pushStudentCard(m.studentId, classId);
    } catch (e) { console.error("project bonus failed", m.studentId, e); }
  }
}

export async function resetProject(classId: string) {
  await prisma.classProject.deleteMany({ where: { classId } });
  emitTo(rooms.classStudents(classId), EV.PROJECT_UPDATED, { points: 0, stage: 0 });
}

// ─────────────────────────── Mistake review ───────────────────────────

/** Questions the student got wrong (latest attempt) whose review delay has passed. */
export async function dueReviews(studentId: string, teacherId: string, openTestQuizIds: string[]) {
  const latest = await prisma.$queryRaw<{ questionId: string; isCorrect: boolean; answeredAt: Date }[]>`
    SELECT DISTINCT ON (a."questionId") a."questionId", a."isCorrect", a."answeredAt"
    FROM "StudentAnswer" a JOIN "Question" q ON q.id = a."questionId"
    WHERE a."studentId" = ${studentId} AND q."teacherId" = ${teacherId} AND q."archived" = false
    ORDER BY a."questionId", a."answeredAt" DESC`;
  const wrong = latest.filter((r) => !r.isCorrect);
  if (!wrong.length) return [];
  const blocked = openTestQuizIds.length
    ? new Set((await prisma.quizQuestion.findMany({ where: { quizId: { in: openTestQuizIds } }, select: { questionId: true } })).map((x) => x.questionId))
    : new Set<string>();
  const reviews = await prisma.studentAnswer.groupBy({ by: ["questionId"], where: { studentId, contextKey: { startsWith: "review:" }, questionId: { in: wrong.map((w) => w.questionId) } }, _count: true });
  const now = Date.now();
  return wrong
    .filter((w) => !blocked.has(w.questionId))
    .map((w) => ({ ...w, attempt: reviews.find((r) => r.questionId === w.questionId)?._count ?? 0 }))
    .filter((w) => now - w.answeredAt.getTime() >= REVIEW_DELAYS_HOURS[Math.min(w.attempt, REVIEW_DELAYS_HOURS.length - 1)] * 3600_000)
    .sort((a, b) => a.answeredAt.getTime() - b.answeredAt.getTime());
}
