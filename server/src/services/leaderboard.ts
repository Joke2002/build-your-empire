import { prisma } from "../db.js";
import { badRequest } from "../lib/http.js";

export const LEADERBOARD_CATEGORIES = ["EDUCATION", "CORRECT", "GOLD_EARNED", "TECH", "CITY", "MISSIONS"] as const;

/**
 * Class leaderboard. The default category (EDUCATION) weights correct answers by difficulty,
 * so the ranking rewards learning rather than accumulated money.
 */
export async function leaderboard(classId: string, category: string, period: "all" | "week" | "lesson", lessonId?: string) {
  if (!LEADERBOARD_CATEGORIES.includes(category as never)) throw badRequest("UNKNOWN_CATEGORY");
  if (period === "lesson" && !lessonId) throw badRequest("LESSON_ID_REQUIRED");
  const members = await prisma.classMembership.findMany({ where: { classId }, include: { student: { select: { id: true, fullName: true, avatar: true, city: { select: { level: true } } } } } });
  const ids = members.map((m) => m.studentId);
  const since = period === "week" ? new Date(Date.now() - 7 * 86400_000) : new Date(0);
  const lessonFilter = period === "lesson" ? lessonId! : null;
  const scores = new Map<string, number>(ids.map((id) => [id, 0]));
  const detail = new Map<string, string>();

  if (category === "EDUCATION" || category === "CORRECT") {
    const rows = await prisma.$queryRaw<{ studentId: string; correct: bigint; total: bigint; weighted: bigint }[]>`
      SELECT a."studentId",
        SUM(CASE WHEN a."isCorrect" THEN 1 ELSE 0 END)::bigint correct, COUNT(*)::bigint total,
        SUM(CASE WHEN a."isCorrect" THEN (CASE q."difficulty" WHEN 'BEGINNER' THEN 10 WHEN 'INTERMEDIATE' THEN 20 WHEN 'ADVANCED' THEN 35 ELSE 50 END) ELSE 0 END)::bigint weighted
      FROM "StudentAnswer" a JOIN "Question" q ON q.id = a."questionId"
      WHERE a."studentId" = ANY(${ids}) AND a."answeredAt" >= ${since} AND (${lessonFilter}::text IS NULL OR a."lessonId" = ${lessonFilter})
      GROUP BY a."studentId"`;
    for (const r of rows) {
      const acc = Number(r.total) ? Number(r.correct) / Number(r.total) : 0;
      scores.set(r.studentId, category === "CORRECT" ? Number(r.correct) : Math.round(Number(r.weighted) * (0.5 + 0.5 * acc)));
      detail.set(r.studentId, `${Number(r.correct)}/${Number(r.total)} (${Math.round(acc * 100)}%)`);
    }
  } else if (category === "GOLD_EARNED" && lessonFilter) {
    const rows = await prisma.studentAnswer.groupBy({ by: ["studentId"], where: { studentId: { in: ids }, lessonId: lessonFilter }, _sum: { goldAwarded: true } });
    for (const r of rows) scores.set(r.studentId, r._sum.goldAwarded ?? 0);
  } else if (category === "GOLD_EARNED") {
    const rows = await prisma.goldTransaction.groupBy({
      by: ["studentId"],
      where: { studentId: { in: ids }, createdAt: { gte: since }, type: { in: ["QUESTION_REWARD", "STREAK_BONUS", "MISSION_REWARD", "PASSIVE_INCOME"] } },
      _sum: { amount: true },
    });
    for (const r of rows) scores.set(r.studentId, r._sum.amount ?? 0);
  } else if (category === "TECH") {
    const rows = await prisma.studentTechnology.groupBy({ by: ["studentId"], where: { studentId: { in: ids }, unlockedAt: { gte: since } }, _count: true });
    for (const r of rows) scores.set(r.studentId, r._count);
  } else if (category === "MISSIONS") {
    const rows = await prisma.studentMission.groupBy({ by: ["studentId"], where: { studentId: { in: ids }, completedAt: { gte: since, not: null } }, _count: true });
    for (const r of rows) scores.set(r.studentId, r._count);
  } else if (category === "CITY") {
    const rows = await prisma.$queryRaw<{ studentId: string; n: bigint }[]>`
      SELECT c."studentId", COUNT(b.id)::bigint n FROM "City" c LEFT JOIN "StudentBuilding" b ON b."cityId" = c.id AND b."definitionId" NOT IN ('road','bridge','tree','streetlight')
      WHERE c."studentId" = ANY(${ids}) GROUP BY c."studentId"`;
    for (const r of rows) {
      const lvl = members.find((m) => m.studentId === r.studentId)?.student.city?.level ?? 1;
      scores.set(r.studentId, lvl * 1000 + Number(r.n) * 10);
      detail.set(r.studentId, `Lv ${lvl} · ${Number(r.n)}`);
    }
  }

  const rows = members
    .map((m) => ({ studentId: m.studentId, fullName: m.student.fullName, avatar: m.student.avatar, score: scores.get(m.studentId) ?? 0, detail: detail.get(m.studentId) ?? null }))
    .sort((a, b) => b.score - a.score || a.fullName.localeCompare(b.fullName));
  let rank = 0, prev = Number.NaN;
  return { category, period, rows: rows.map((r, i) => { if (r.score !== prev) { rank = i + 1; prev = r.score; } return { ...r, rank }; }) };
}
