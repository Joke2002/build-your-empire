// Teacher tools that save time: questions from a Word/PDF file, questions written by an AI,
// a printable test, a re-test from the questions most students got wrong, a grade journal,
// many students at once, and reminders about tests that are due.
import { Router } from "express";
import multer from "multer";
import { randomInt } from "node:crypto";
import { z } from "zod";
import { EV, STARTER_HOUSE_IDS, aiPromptTemplate, friendlyPassword, gradeFor, loginBase, mergeEconomy } from "@empire/shared";
import { hashSecret, normalizeName, teacherOnly } from "../auth/auth.js";
import { prisma, transaction } from "../db.js";
import { HttpError, ah, badRequest, notFound, parse } from "../lib/http.js";
import { emitTo, rooms } from "../realtime.js";
import { createCityForStudent } from "../services/city.js";
import { studentCards } from "../services/notify.js";
import { ownedClass } from "./teacher.js";

export const toolsRouter = Router();
toolsRouter.use(teacherOnly);

// ───────────── 1. Questions from a file (Word .docx, PDF, .txt) ─────────────
const docUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });

toolsRouter.post("/import-file", docUpload.single("file"), ah(async (req, res) => {
  const f = req.file;
  if (!f) throw badRequest("FILE_MISSING");
  const name = f.originalname.toLowerCase();
  let text = "";
  if (name.endsWith(".docx")) {
    const mammoth = await import("mammoth");
    text = (await mammoth.extractRawText({ buffer: f.buffer })).value;
  } else if (name.endsWith(".pdf")) {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(f.buffer));
    const r = await extractText(pdf, { mergePages: false });
    text = (Array.isArray(r.text) ? r.text : [r.text]).join("\n");
  } else if (name.endsWith(".txt") || name.endsWith(".md")) {
    text = f.buffer.toString("utf8");
  } else throw badRequest("FILE_UNSUPPORTED", "Use .docx, .pdf or .txt");
  if (name.endsWith(".docx")) text = text.replace(/\n\n/g, "\n"); // mammoth puts a blank line after every paragraph
  text = text.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) throw badRequest("FILE_EMPTY", "No text found in the file (a scanned PDF has only pictures)");
  res.json({ text: text.slice(0, 200_000) });
}));

// ───────────── 2. Questions written by an AI (needs ANTHROPIC_API_KEY on the server) ─────────────
toolsRouter.get("/ai/status", (_req, res) => { res.json({ enabled: !!process.env.ANTHROPIC_API_KEY }); });

toolsRouter.post("/ai/generate", ah(async (req, res) => {
  const b = parse(z.object({ topic: z.string().trim().min(2).max(300), count: z.number().int().min(1).max(40).default(10), lang: z.enum(["ky", "ru", "en"]).default("ky"), level: z.string().max(60).optional() }), req.body);
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw badRequest("AI_NOT_CONFIGURED", "The server has no AI key");
  const prompt = `${aiPromptTemplate(b.lang, b.topic, b.count)}${b.level ? `\n\n${b.lang === "ru" ? "Уровень" : b.lang === "en" ? "Level" : "Деңгээли"}: ${b.level}` : ""}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90_000);
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: ctrl.signal,
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: process.env.AI_MODEL || "claude-haiku-5-5", max_tokens: 8000, messages: [{ role: "user", content: prompt }] }),
    });
    if (!r.ok) { console.error("AI request failed", r.status, (await r.text()).slice(0, 300)); throw badRequest("AI_FAILED"); }
    const data = (await r.json()) as { content?: { type: string; text?: string }[] };
    const text = (data.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n").trim();
    if (!text) throw badRequest("AI_FAILED");
    res.json({ text });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    console.error("AI request error", e);
    throw badRequest("AI_FAILED");
  } finally { clearTimeout(timer); }
}));

// ───────────── 3. Full test for printing (options and answers included) ─────────────
toolsRouter.get("/quizzes/:id/full", ah(async (req, res) => {
  const quiz = await prisma.quiz.findFirst({
    where: { id: req.params.id, teacherId: req.auth!.pid },
    include: { course: { select: { name: true } }, questions: { orderBy: { position: "asc" }, include: { question: { include: { options: { orderBy: { position: "asc" } } } } } } },
  });
  if (!quiz) throw notFound("QUIZ_NOT_FOUND");
  res.json({
    id: quiz.id, title: quiz.title, description: quiz.description, course: quiz.course?.name ?? null, timeLimitMin: quiz.timeLimitMin,
    questions: quiz.questions.map((x) => x.question).filter((q) => !q.archived).map((q) => ({
      id: q.id, type: q.type, prompt: q.prompt, codeSnippet: q.codeSnippet, imageUrl: q.imageUrl,
      options: q.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect })), answerKey: q.answerKey,
    })),
  });
}));

// ───────────── 4. Re-test from the questions most of the group got wrong ─────────────
toolsRouter.post("/assignments/:id/retest", ah(async (req, res) => {
  const b = parse(z.object({ threshold: z.number().int().min(10).max(100).default(60), assign: z.boolean().default(true) }), req.body ?? {});
  const a = await prisma.quizAssignment.findFirst({
    where: { id: req.params.id, quiz: { teacherId: req.auth!.pid } },
    include: { quiz: { include: { questions: { orderBy: { position: "asc" }, include: { question: { select: { id: true, archived: true } } } } } } },
  });
  if (!a) throw notFound("ASSIGNMENT_NOT_FOUND");
  const ids = a.quiz.questions.map((x) => x.question).filter((q) => !q.archived).map((q) => q.id);
  const answers = await prisma.studentAnswer.findMany({ where: { assignmentId: a.id }, select: { questionId: true, isCorrect: true } });
  const weak = ids.filter((id) => {
    const qa = answers.filter((x) => x.questionId === id);
    return qa.length > 0 && (qa.filter((x) => x.isCorrect).length / qa.length) * 100 < b.threshold;
  });
  if (!weak.length) throw badRequest("NOTHING_TO_RETEST", "No question was answered badly by the group");
  const quiz = await prisma.quiz.create({
    data: {
      teacherId: req.auth!.pid, title: `↻ ${a.quiz.title}`.slice(0, 120), description: a.quiz.description, courseId: a.quiz.courseId,
      timeLimitMin: a.quiz.timeLimitMin, shuffle: true,
      questions: { create: weak.map((questionId, position) => ({ questionId, position })) },
      ...(b.assign ? { assignments: { create: [{ classId: a.classId }] } } : {}),
    },
  });
  if (b.assign) emitTo(rooms.classStudents(a.classId), EV.TESTS_CHANGED, {});
  res.status(201).json({ id: quiz.id, title: quiz.title, questions: weak.length });
}));

// ───────────── 5. Grade journal of a group: every test, every student ─────────────
toolsRouter.get("/classes/:id/journal", ah(async (req, res) => {
  const c = await ownedClass(req.auth!.pid, req.params.id);
  const [members, assignments] = await Promise.all([
    prisma.classMembership.findMany({ where: { classId: c.id }, include: { student: { select: { id: true, fullName: true } } }, orderBy: { student: { fullName: "asc" } } }),
    prisma.quizAssignment.findMany({ where: { classId: c.id }, orderBy: { assignedAt: "asc" }, include: { quiz: { select: { title: true, questions: { select: { question: { select: { archived: true } } } } } } } }),
  ]);
  const answers = assignments.length ? await prisma.studentAnswer.groupBy({ by: ["assignmentId", "studentId", "isCorrect"], where: { assignmentId: { in: assignments.map((a) => a.id) } }, _count: true }) : [];
  const tests = assignments.map((a) => ({ id: a.id, title: a.quiz.title, assignedAt: a.assignedAt, dueAt: a.dueAt, total: a.quiz.questions.filter((q) => !q.question.archived).length }));
  res.json({
    class: { id: c.id, name: c.name },
    tests,
    students: members.map((m) => {
      const cells = tests.map((t) => {
        const mine = answers.filter((x) => x.assignmentId === t.id && x.studentId === m.studentId);
        const answered = mine.reduce((s, x) => s + x._count, 0);
        const correct = mine.filter((x) => x.isCorrect).reduce((s, x) => s + x._count, 0);
        if (!answered) return null;
        const percent = t.total ? Math.round((correct / t.total) * 100) : 0;
        return { percent, grade: gradeFor(percent), finished: answered >= t.total };
      });
      const done = cells.filter((x): x is NonNullable<typeof x> => !!x);
      const avg = done.length ? Math.round(done.reduce((s, x) => s + x.percent, 0) / done.length) : null;
      return { studentId: m.studentId, fullName: m.student.fullName, cells, average: avg, grade: avg === null ? null : gradeFor(avg) };
    }),
  });
}));

// ───────────── 6. Many students at once (a pasted list of names) ─────────────
toolsRouter.post("/classes/:id/students/bulk", ah(async (req, res) => {
  const c = await ownedClass(req.auth!.pid, req.params.id);
  const b = parse(z.object({ names: z.array(z.string().trim().min(2).max(80).regex(/^[\p{L}\p{M}\s'.-]+$/u)).min(1).max(60) }), req.body);
  const existing = new Set((await prisma.classMembership.findMany({ where: { classId: c.id }, select: { normalizedName: true } })).map((m) => m.normalizedName));
  const created: { fullName: string; username: string; password: string }[] = [];
  const skipped: { fullName: string; reason: string }[] = [];
  const rnd = () => randomInt(0, 1_000_000) / 1_000_000;
  for (const raw of b.names) {
    const fullName = raw.replace(/\s+/g, " ");
    if (existing.has(normalizeName(fullName))) { skipped.push({ fullName, reason: "NAME_TAKEN" }); continue; }
    // unique login: name.surname, name.surname2, …
    const base = loginBase(fullName).replace(/^(.{0,26}).*$/, "$1");
    let username = base.length >= 3 ? base : `${base}student`;
    for (let n = 2; await prisma.user.findUnique({ where: { username }, select: { id: true } }); n++) username = `${base}${n}`;
    const password = friendlyPassword(rnd);
    try {
      const st = await transaction(async (tx) => {
        const user = await tx.user.create({ data: { role: "STUDENT", username, passwordHash: await hashSecret(password) } });
        const s = await tx.studentProfile.create({ data: { userId: user.id, fullName, avatar: "explorer" } });
        await tx.classMembership.create({ data: { classId: c.id, studentId: s.id, normalizedName: normalizeName(fullName) } });
        await createCityForStudent(tx, s.id, fullName.split(" ")[1] ?? fullName.split(" ")[0], STARTER_HOUSE_IDS[0], mergeEconomy(c.economy));
        return s;
      });
      existing.add(normalizeName(fullName));
      created.push({ fullName, username, password });
      const [card] = await studentCards({ studentId: st.id });
      emitTo(rooms.classTeachers(c.id), EV.STUDENT_JOINED, card);
    } catch (e) {
      console.error("bulk student failed", e);
      skipped.push({ fullName, reason: "FAILED" });
    }
  }
  res.status(201).json({ class: { id: c.id, name: c.name }, created, skipped });
}));

// ───────────── 7. Reminders: tests that are due soon and who has not finished ─────────────
toolsRouter.get("/reminders", ah(async (req, res) => {
  const now = Date.now();
  const assignments = await prisma.quizAssignment.findMany({
    where: { active: true, quiz: { teacherId: req.auth!.pid }, dueAt: { gte: new Date(now - 24 * 3600_000), lte: new Date(now + 3 * 24 * 3600_000) } },
    orderBy: { dueAt: "asc" },
    include: { quiz: { select: { title: true, questions: { select: { question: { select: { archived: true } } } } } }, class: { select: { id: true, name: true, memberships: { select: { student: { select: { id: true, fullName: true } } } } } } },
  });
  const counts = assignments.length ? await prisma.studentAnswer.groupBy({ by: ["assignmentId", "studentId"], where: { assignmentId: { in: assignments.map((a) => a.id) } }, _count: true }) : [];
  res.json(assignments.map((a) => {
    const total = a.quiz.questions.filter((q) => !q.question.archived).length;
    const done = new Set(counts.filter((x) => x.assignmentId === a.id && x._count >= total).map((x) => x.studentId));
    const pending = a.class.memberships.map((m) => m.student).filter((s) => !done.has(s.id)).sort((x, y) => x.fullName.localeCompare(y.fullName));
    return { id: a.id, title: a.quiz.title, class: { id: a.class.id, name: a.class.name }, dueAt: a.dueAt, students: a.class.memberships.length, finished: done.size, pending: pending.map((s) => s.fullName) };
  }));
}));
