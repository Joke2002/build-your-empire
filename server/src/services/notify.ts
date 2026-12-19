import { DECORATION_IDS, EV, ROAD_IDS, type StudentCardDTO } from "@empire/shared";
import { prisma } from "../db.js";
import { emitTo, isOnline, rooms } from "../realtime.js";
import { keyedDebounce } from "../lib/concurrency.js";
import type { LockedWallet } from "./economy.js";
import type { ProgressEvents } from "./progression.js";

/** Same rule as city stats: roads and decorations are not "buildings". */
const NON_BUILDINGS = [...ROAD_IDS, ...DECORATION_IDS];

/** Builds the teacher-dashboard card for many students with a few grouped queries. */
export async function studentCards(where: { classId?: string; classIds?: string[]; studentId?: string }): Promise<StudentCardDTO[]> {
  const members = await prisma.classMembership.findMany({
    where: {
      ...(where.classId ? { classId: where.classId } : {}),
      ...(where.classIds ? { classId: { in: where.classIds } } : {}),
      ...(where.studentId ? { studentId: where.studentId } : {}),
    },
    include: { student: { include: { wallet: true, city: { select: { id: true, level: true } }, user: { select: { lastSeenAt: true, username: true } } } } },
    orderBy: { student: { fullName: "asc" } },
  });
  const ids = members.map((m) => m.studentId);
  if (!ids.length) return [];
  const cityIds = members.map((m) => m.student.city?.id).filter(Boolean) as string[];
  const [buildings, techs, correct] = await Promise.all([
    prisma.studentBuilding.groupBy({ by: ["cityId"], where: { cityId: { in: cityIds }, definitionId: { notIn: NON_BUILDINGS } }, _count: true }),
    prisma.studentTechnology.groupBy({ by: ["studentId"], where: { studentId: { in: ids } }, _count: true }),
    prisma.studentAnswer.groupBy({ by: ["studentId"], where: { studentId: { in: ids }, isCorrect: true }, _count: true }),
  ]);
  return members.map((m) => ({
    id: m.studentId,
    classId: m.classId,
    fullName: m.student.fullName,
    avatar: m.student.avatar,
    level: m.student.city?.level ?? 1,
    gold: m.student.wallet?.gold ?? 0,
    buildingCount: buildings.find((b) => b.cityId === m.student.city?.id)?._count ?? 0,
    techCount: techs.find((t) => t.studentId === m.studentId)?._count ?? 0,
    correctCount: correct.find((c) => c.studentId === m.studentId)?._count ?? 0,
    online: isOnline(m.studentId),
    lastSeenAt: m.student.user.lastSeenAt?.toISOString() ?? null,
    username: m.student.user.username,
  }));
}

/** Teacher cards are refreshed at most once per second per student (fast builders send many changes). */
const cardDebounce = keyedDebounce(1000);

export function pushStudentCard(studentId: string, classId: string) {
  cardDebounce(studentId, async () => {
    const [card] = await studentCards({ studentId });
    if (card) emitTo(rooms.classTeachers(card.classId ?? classId), EV.STUDENT_UPDATED, card);
  });
}

/**
 * Pushes wallet / card / mission / achievement / city updates after a committed change.
 * `by` tells listeners who changed the city: the student's own client ignores its own changes
 * (it already has the new state from the HTTP response), but reloads after a teacher edit.
 */
export async function emitStudentProgress(studentId: string, classId: string, wallet: LockedWallet, progress: ProgressEvents, cityChanged = false, by: "student" | "teacher" = "student") {
  emitTo(rooms.student(studentId), EV.WALLET_UPDATED, { gold: wallet.gold, researchPoints: wallet.researchPoints, totalEarned: wallet.totalEarned });
  for (const m of progress.missionsCompleted) emitTo(rooms.student(studentId), EV.MISSION_COMPLETED, m);
  for (const a of progress.achievements) emitTo(rooms.student(studentId), EV.ACHIEVEMENT_UNLOCKED, { id: a });
  if (cityChanged || progress.levelUp) emitTo(rooms.city(studentId), EV.CITY_UPDATED, { studentId, levelUp: progress.levelUp ?? null, by });
  pushStudentCard(studentId, classId);
}
