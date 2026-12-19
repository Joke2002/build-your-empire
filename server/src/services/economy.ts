import { mergeEconomy, type EconomyConfig } from "@empire/shared";
import type { TransactionType } from "../generated/prisma/enums.js";
import { prisma, type Tx } from "../db.js";
import { badRequest, notFound } from "../lib/http.js";

export interface LockedWallet { id: string; gold: number; researchPoints: number; totalEarned: number }

/**
 * Locks the student's wallet row for the rest of the transaction (SELECT … FOR UPDATE).
 * Every gold- or city-mutating operation takes this lock first, so all changes for one
 * student are serialized — this prevents double spending and racing placements.
 */
export async function lockWallet(tx: Tx, studentId: string): Promise<LockedWallet> {
  const rows = await tx.$queryRaw<LockedWallet[]>`
    SELECT "id", "gold", "researchPoints", "totalEarned" FROM "Wallet" WHERE "studentId" = ${studentId} FOR UPDATE`;
  if (!rows[0]) throw notFound("WALLET_NOT_FOUND");
  return rows[0];
}

interface TxExtras { questionId?: string; buildingId?: string; definitionId?: string; idempotencyKey?: string }

/** Earning types count toward totalEarned (used for progression & leaderboards). Refunds do not. */
const EARNING: TransactionType[] = ["QUESTION_REWARD", "STREAK_BONUS", "MISSION_REWARD", "PASSIVE_INCOME", "TEACHER_ADJUSTMENT", "PROJECT_BONUS", "EVENT_REWARD"];

export async function applyGold(
  tx: Tx,
  wallet: LockedWallet,
  studentId: string,
  amount: number,
  type: TransactionType,
  reason: string,
  extras: TxExtras = {},
) {
  if (!Number.isInteger(amount)) throw new Error("amount must be an integer");
  if (amount < 0 && wallet.gold + amount < 0) throw badRequest("INSUFFICIENT_GOLD", "Not enough gold");
  wallet.gold += amount;
  if (amount > 0 && EARNING.includes(type)) wallet.totalEarned += amount;
  await tx.wallet.update({ where: { id: wallet.id }, data: { gold: wallet.gold, totalEarned: wallet.totalEarned } });
  return tx.goldTransaction.create({
    data: { studentId, amount, type, reason, balanceAfter: wallet.gold, ...extras },
  });
}

export async function applyResearch(tx: Tx, wallet: LockedWallet, delta: number) {
  if (delta < 0 && wallet.researchPoints + delta < 0) throw badRequest("INSUFFICIENT_RESEARCH", "Not enough research points");
  wallet.researchPoints += delta;
  await tx.wallet.update({ where: { id: wallet.id }, data: { researchPoints: wallet.researchPoints } });
}

export async function economyForStudent(studentId: string, tx: Tx | typeof prisma = prisma): Promise<{ classId: string; teacherId: string; economy: EconomyConfig; allowTeacherCityEdits: boolean }> {
  const m = await tx.classMembership.findUnique({
    where: { studentId },
    select: { classId: true, class: { select: { economy: true, teacherId: true, allowTeacherCityEdits: true } } },
  });
  if (!m) throw notFound("STUDENT_NOT_IN_CLASS");
  return { classId: m.classId, teacherId: m.class.teacherId, economy: mergeEconomy(m.class.economy), allowTeacherCityEdits: m.class.allowTeacherCityEdits };
}
