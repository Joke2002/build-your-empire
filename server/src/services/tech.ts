import { DIFFICULTY_RANK, type Difficulty, type KnowledgeRequirement } from "@empire/shared";
import { isUniqueViolation, prisma, studentTransaction, type Tx } from "../db.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/http.js";
import { collectPassiveIncome } from "./city.js";
import { applyResearch, economyForStudent, lockWallet } from "./economy.js";
import { correctBySubject, refreshProgress } from "./progression.js";

/** Correct answers in ANY course with at least the required difficulty (subjects are teacher-defined now). */
function knowledgeProgress(req: KnowledgeRequirement, bySubject: Record<string, number>): number {
  const min = DIFFICULTY_RANK[req.minDifficulty ?? "BEGINNER"];
  return Object.entries(bySubject)
    .filter(([k]) => DIFFICULTY_RANK[k.split(":")[1] as Difficulty] >= min)
    .reduce((t, [, v]) => t + v, 0);
}

export async function techTreeForStudent(studentId: string, tx: Tx | typeof prisma = prisma) {
  const [defs, owned, bySubject, wallet] = await Promise.all([
    tx.technologyDefinition.findMany({ orderBy: [{ col: "asc" }, { row: "asc" }] }),
    tx.studentTechnology.findMany({ where: { studentId } }),
    correctBySubject(tx as Tx, studentId),
    tx.wallet.findUnique({ where: { studentId } }),
  ]);
  const ownedIds = new Set(owned.map((o) => o.techId));
  return defs.map((t) => {
    const knowledge = (t.knowledge as unknown as KnowledgeRequirement[]).map((k) => ({ count: k.count, minDifficulty: k.minDifficulty ?? null, have: Math.min(k.count, knowledgeProgress(k, bySubject)) }));
    const prereqOk = t.prerequisites.every((p) => ownedIds.has(p));
    const knowledgeOk = knowledge.every((k) => k.have >= k.count);
    const researchOk = (wallet?.researchPoints ?? 0) >= t.researchCost;
    return {
      id: t.id, category: t.category, tier: t.tier, name: t.name, description: t.description,
      researchCost: t.researchCost, prerequisites: t.prerequisites, col: t.col, row: t.row, knowledge,
      unlocked: ownedIds.has(t.id), unlockedAt: owned.find((o) => o.techId === t.id)?.unlockedAt ?? null,
      available: !ownedIds.has(t.id) && prereqOk && knowledgeOk && researchOk,
      prereqOk, knowledgeOk, researchOk,
    };
  });
}

/** Unlocks a technology after checking prerequisites, knowledge AND research points (server-side). */
export async function researchTech(studentId: string, techId: string) {
  try {
    return await studentTransaction(studentId, async (tx) => {
      const { economy, classId } = await economyForStudent(studentId, tx);
      const wallet = await lockWallet(tx, studentId);
      await collectPassiveIncome(tx, studentId, wallet, economy);
      const tree = await techTreeForStudent(studentId, tx);
      const t = tree.find((x) => x.id === techId);
      if (!t) throw notFound("TECH_NOT_FOUND");
      if (t.unlocked) throw conflict("ALREADY_UNLOCKED");
      if (!t.prereqOk) throw forbidden("PREREQUISITES_MISSING");
      if (!t.knowledgeOk) throw forbidden("KNOWLEDGE_REQUIREMENTS_MISSING");
      if (wallet.researchPoints < t.researchCost) throw badRequest("INSUFFICIENT_RESEARCH");
      await applyResearch(tx, wallet, -t.researchCost);
      await tx.studentTechnology.create({ data: { studentId, techId } });
      const progress = await refreshProgress(tx, studentId, wallet, economy);
      return { techId, wallet, progress, classId };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("ALREADY_UNLOCKED");
    throw e;
  }
}
