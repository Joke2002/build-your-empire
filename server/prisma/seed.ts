/**
 * Seed script: game definitions (buildings, technologies, missions, achievements) + DEMO data.
 * Idempotent: definitions are upserted; demo data is only created if the demo teacher doesn't exist.
 *
 *   npm run db:seed              → definitions + demo data
 *   SEED_DEMO=false npm run db:seed → definitions only (production)
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { ACHIEVEMENTS, BUILDINGS, DEFAULT_ECONOMY, MISSIONS, TECHS } from "@empire/shared";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { SEED_QUESTIONS } from "./seed-questions.js";

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

export const DEMO = {
  teacherEmail: "demo.teacher@empire.dev",
  teacherPassword: "DemoTeacher123!",
  classCode: "DEMO42",
  students: [
    { name: "Aibek Toktogulov", username: "aibek", avatar: "engineer", house: "modern_house", password: "aibek123" },
    { name: "Aizada Bekova", username: "aizada", avatar: "scientist", house: "cozy_cottage", password: "aizada123" },
    { name: "Nurlan Asanov", username: "nurlan", avatar: "programmer", house: "future_smart_house", password: "nurlan123" },
  ],
};

async function seedDefinitions() {
  for (const b of BUILDINGS) {
    const data = {
      name: b.name, description: b.description, category: b.category, assetPath: `/assets/buildings/${b.id}.glb`,
      price: b.price, footprintW: b.footprint[0], footprintD: b.footprint[1], minCityLevel: b.minCityLevel, requiredTech: b.requiredTech ?? null,
      maxLevel: b.maxLevel, incomePerHour: b.incomePerHour, population: b.population, researchPerHour: b.researchPerHour,
    };
    await prisma.buildingDefinition.upsert({ where: { id: b.id }, create: { id: b.id, ...data }, update: data });
  }
  for (const t of TECHS) {
    const data = { category: t.category, tier: t.tier, name: t.name, description: t.description, researchCost: t.researchCost, knowledge: t.knowledge as never, prerequisites: t.prerequisites, col: t.col, row: t.row };
    await prisma.technologyDefinition.upsert({ where: { id: t.id }, create: { id: t.id, ...data }, update: data });
  }
  for (const m of MISSIONS) {
    const data = { type: m.type, title: m.title, description: m.description, goal: m.goal as never, reward: m.reward };
    await prisma.mission.upsert({ where: { id: m.id }, create: { id: m.id, ...data }, update: data });
  }
  for (const a of ACHIEVEMENTS) {
    const data = { icon: a.icon, title: a.title, description: a.description };
    await prisma.achievement.upsert({ where: { id: a.id }, create: { id: a.id, ...data }, update: data });
  }
  console.log(`✓ ${BUILDINGS.length} buildings, ${TECHS.length} technologies, ${MISSIONS.length} missions, ${ACHIEVEMENTS.length} achievements`);
}

async function seedDemo() {
  if (await prisma.user.findUnique({ where: { email: DEMO.teacherEmail } })) {
    // Give demo students created before logins existed their demo login + password.
    for (const s of DEMO.students) {
      const m = await prisma.classMembership.findFirst({ where: { class: { accessCode: DEMO.classCode }, normalizedName: s.name.toLowerCase() }, include: { student: { select: { userId: true, user: { select: { username: true } } } } } });
      if (m && !m.student.user.username) await prisma.user.update({ where: { id: m.student.userId }, data: { username: s.username, passwordHash: await bcrypt.hash(s.password, 10) } });
    }
    console.log("• Demo data already present — skipped");
    return;
  }
  const teacherUser = await prisma.user.create({
    data: { role: "TEACHER", email: DEMO.teacherEmail, passwordHash: await bcrypt.hash(DEMO.teacherPassword, 10), teacher: { create: { fullName: "Demo Teacher (DEMO ACCOUNT)", language: "ky" } } },
    include: { teacher: true },
  });
  const teacherId = teacherUser.teacher!.id;
  const cls = await prisma.class.create({ data: { teacherId, name: "DEMO — Grade 9 Informatics", description: "Development/demo class. Safe to delete.", accessCode: DEMO.classCode, economy: DEFAULT_ECONOMY as never } });

  const questionIds: string[] = [];
  for (const q of SEED_QUESTIONS) {
    const created = await prisma.question.create({
      data: {
        teacherId, type: q.type, subject: q.subject, difficulty: q.difficulty, prompt: q.prompt, codeSnippet: q.codeSnippet ?? null,
        imageUrl: q.imageUrl ?? null, explanation: q.explanation, timeLimitSec: q.timeLimitSec ?? null, answerKey: (q.answerKey ?? {}) as never,
        options: { create: (q.options ?? []).map((o, i) => ({ text: o.text, isCorrect: !!o.isCorrect, position: i })) },
      },
    });
    questionIds.push(created.id);
  }
  await prisma.quiz.create({ data: { teacherId, classId: null, title: "DEMO — Warm-up quiz (mixed)", questions: { create: questionIds.filter((_, i) => i % 5 === 0).map((questionId, position) => ({ questionId, position })) } } });

  // Demo students are created through the real API flow in tests; here we create them directly
  // with the same structure (city, territories, starter house, wallet, starting balance).
  const { createCityForStudent } = await import("../src/services/city.js");
  for (const s of DEMO.students) {
    const user = await prisma.user.create({ data: { role: "STUDENT", username: s.username, passwordHash: await bcrypt.hash(s.password, 10) } });
    const student = await prisma.studentProfile.create({ data: { userId: user.id, fullName: s.name, avatar: s.avatar } });
    await prisma.classMembership.create({ data: { classId: cls.id, studentId: student.id, normalizedName: s.name.toLowerCase() } });
    await prisma.$transaction((tx) => createCityForStudent(tx, student.id, s.name.split(" ")[0], s.house, DEFAULT_ECONOMY));
  }
  console.log(`✓ DEMO teacher ${DEMO.teacherEmail} / ${DEMO.teacherPassword}, class code ${DEMO.classCode}, ${SEED_QUESTIONS.length} questions, ${DEMO.students.length} demo students`);
}

async function main() {
  await seedDefinitions();
  if (process.env.SEED_DEMO !== "false") await seedDemo();
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
