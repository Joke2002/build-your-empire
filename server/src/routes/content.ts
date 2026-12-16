import { Router } from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { DIFFICULTIES, QUESTION_TYPES, SUBJECTS, mergeEconomy } from "@empire/shared";
import { teacherOnly } from "../auth/auth.js";
import { config } from "../config.js";
import { prisma, transaction } from "../db.js";
import { ah, badRequest, notFound, parse } from "../lib/http.js";
import { endLesson, lessonPool, lessonResults, nextQuestion, pauseLesson, resumeLesson, startLesson } from "../services/lessons.js";
import { toPublicQuestion } from "../services/questions.js";
import { ownedClass } from "./teacher.js";

export const contentRouter = Router();
contentRouter.use(...teacherOnly);

// ───────────── Questions ─────────────
const optionSchema = z.object({ text: z.string().trim().min(1).max(300), isCorrect: z.boolean().default(false) });
const questionSchema = z.object({
  type: z.enum(QUESTION_TYPES as [string, ...string[]]),
  subject: z.enum(SUBJECTS as [string, ...string[]]),
  difficulty: z.enum(DIFFICULTIES as [string, ...string[]]),
  prompt: z.string().trim().min(3).max(2000),
  codeSnippet: z.string().max(4000).nullish(),
  imageUrl: z.string().max(500).nullish(),
  explanation: z.string().max(2000).nullish(),
  timeLimitSec: z.number().int().min(5).max(600).nullish(),
  goldReward: z.number().int().min(0).max(1000).nullish(),
  options: z.array(optionSchema).max(8).default([]),
  answerKey: z.object({
    value: z.number().optional(), tolerance: z.number().min(0).optional(),
    accepted: z.array(z.string().trim().min(1).max(300)).max(10).optional(),
    line: z.number().int().min(1).optional(),
  }).default({}),
}).superRefine((q, ctx) => {
  const fail = (m: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message: m });
  switch (q.type) {
    case "MULTIPLE_CHOICE": case "IMAGE":
      if (q.options.length < 2) fail("At least two options are required");
      if (q.options.filter((o) => o.isCorrect).length !== 1) fail("Exactly one option must be correct");
      if (q.type === "IMAGE" && !q.imageUrl) fail("Image questions need an image");
      break;
    case "TRUE_FALSE":
      if (q.options.length !== 2 || q.options.filter((o) => o.isCorrect).length !== 1) fail("True/false needs two options, one correct");
      break;
    case "NUMERIC": if (q.answerKey.value === undefined) fail("Numeric questions need answerKey.value"); break;
    case "SHORT_TEXT": case "CODE_OUTPUT":
      if (!q.answerKey.accepted?.length) fail("Provide at least one accepted answer");
      if (q.type === "CODE_OUTPUT" && !q.codeSnippet) fail("Code output questions need code");
      break;
    case "FIND_ERROR":
      if (!q.codeSnippet) fail("Find-the-error questions need code");
      else if (!q.answerKey.line || q.answerKey.line > q.codeSnippet.split("\n").length) fail("answerKey.line must point to a line of the code");
      break;
    case "ORDERING": if (q.options.length < 3) fail("Ordering questions need at least three items (in the correct order)"); break;
  }
});

async function ownedQuestion(teacherId: string, id: string) {
  const q = await prisma.question.findFirst({ where: { id, teacherId }, include: { options: { orderBy: { position: "asc" } } } });
  if (!q) throw notFound("QUESTION_NOT_FOUND");
  return q;
}

contentRouter.get("/questions", ah(async (req, res) => {
  const f = parse(z.object({ subject: z.string().optional(), difficulty: z.string().optional(), type: z.string().optional(), search: z.string().max(100).optional() }), req.query);
  const qs = await prisma.question.findMany({
    where: {
      teacherId: req.auth!.pid, archived: false,
      ...(f.subject ? { subject: f.subject as never } : {}), ...(f.difficulty ? { difficulty: f.difficulty as never } : {}), ...(f.type ? { type: f.type as never } : {}),
      ...(f.search ? { prompt: { contains: f.search, mode: "insensitive" as const } } : {}),
    },
    include: { options: { orderBy: { position: "asc" } }, _count: { select: { answers: true } } },
    orderBy: { createdAt: "desc" },
  });
  res.json(qs);
}));

contentRouter.post("/questions", ah(async (req, res) => {
  const b = parse(questionSchema, req.body);
  const q = await prisma.question.create({
    data: {
      teacherId: req.auth!.pid, type: b.type as never, subject: b.subject as never, difficulty: b.difficulty as never, prompt: b.prompt,
      codeSnippet: b.codeSnippet ?? null, imageUrl: b.imageUrl ?? null, explanation: b.explanation ?? null, timeLimitSec: b.timeLimitSec ?? null,
      goldReward: b.goldReward ?? null, answerKey: b.answerKey as never,
      options: { create: b.options.map((o, i) => ({ text: o.text, isCorrect: b.type === "ORDERING" ? false : o.isCorrect, position: i })) },
    },
    include: { options: true },
  });
  res.status(201).json(q);
}));

contentRouter.put("/questions/:id", ah(async (req, res) => {
  const existing = await ownedQuestion(req.auth!.pid, req.params.id);
  const b = parse(questionSchema, req.body);
  const q = await transaction(async (tx) => {
    await tx.questionOption.deleteMany({ where: { questionId: existing.id } });
    return tx.question.update({
      where: { id: existing.id },
      data: {
        type: b.type as never, subject: b.subject as never, difficulty: b.difficulty as never, prompt: b.prompt,
        codeSnippet: b.codeSnippet ?? null, imageUrl: b.imageUrl ?? null, explanation: b.explanation ?? null, timeLimitSec: b.timeLimitSec ?? null,
        goldReward: b.goldReward ?? null, answerKey: b.answerKey as never,
        options: { create: b.options.map((o, i) => ({ text: o.text, isCorrect: b.type === "ORDERING" ? false : o.isCorrect, position: i })) },
      },
      include: { options: true },
    });
  });
  res.json(q);
}));

/** Questions with recorded answers are archived (keeps history intact); unused ones are deleted. */
contentRouter.delete("/questions/:id", ah(async (req, res) => {
  const q = await ownedQuestion(req.auth!.pid, req.params.id);
  const used = await prisma.studentAnswer.count({ where: { questionId: q.id } });
  if (used) await prisma.question.update({ where: { id: q.id }, data: { archived: true } });
  else await prisma.question.delete({ where: { id: q.id } });
  res.json({ ok: true, archived: used > 0 });
}));

contentRouter.get("/questions/:id/preview", ah(async (req, res) => {
  const q = await ownedQuestion(req.auth!.pid, req.params.id);
  res.json(toPublicQuestion(q, mergeEconomy({}), "preview"));
}));

contentRouter.get("/questions/:id/answers", ah(async (req, res) => {
  const q = await ownedQuestion(req.auth!.pid, req.params.id);
  const answers = await prisma.studentAnswer.findMany({ where: { questionId: q.id }, include: { student: { select: { fullName: true, avatar: true } } }, orderBy: { answeredAt: "desc" }, take: 200 });
  res.json(answers);
}));

// ───────────── Image upload ─────────────
fs.mkdirSync(config.UPLOAD_DIR, { recursive: true });
const MIME_EXT: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };
const upload = multer({
  storage: multer.diskStorage({
    destination: config.UPLOAD_DIR,
    filename: (_req, file, cb) => cb(null, randomUUID() + MIME_EXT[file.mimetype]),
  }),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype in MIME_EXT),
});
contentRouter.post("/uploads/image", upload.single("image"), ah(async (req, res) => {
  if (!req.file) throw badRequest("INVALID_IMAGE", "PNG, JPEG, WebP or GIF up to 2 MB");
  res.status(201).json({ url: `/uploads/${path.basename(req.file.filename)}` });
}));

// ───────────── Quizzes ─────────────
const quizSchema = z.object({ title: z.string().trim().min(1).max(120), classId: z.string().nullish(), questionIds: z.array(z.string()).max(200).default([]) });

async function validateQuizInput(teacherId: string, b: z.infer<typeof quizSchema>) {
  if (b.classId) await ownedClass(teacherId, b.classId);
  const n = await prisma.question.count({ where: { id: { in: b.questionIds }, teacherId } });
  if (n !== new Set(b.questionIds).size) throw badRequest("INVALID_QUESTIONS");
}

contentRouter.get("/quizzes", ah(async (req, res) => {
  res.json(await prisma.quiz.findMany({
    where: { teacherId: req.auth!.pid },
    include: { class: { select: { id: true, name: true } }, questions: { orderBy: { position: "asc" }, include: { question: { select: { id: true, prompt: true, subject: true, difficulty: true, type: true } } } } },
    orderBy: { createdAt: "desc" },
  }));
}));

contentRouter.post("/quizzes", ah(async (req, res) => {
  const b = parse(quizSchema, req.body);
  await validateQuizInput(req.auth!.pid, b);
  const quiz = await prisma.quiz.create({ data: { teacherId: req.auth!.pid, title: b.title, classId: b.classId ?? null, questions: { create: [...new Set(b.questionIds)].map((questionId, position) => ({ questionId, position })) } } });
  res.status(201).json(quiz);
}));

contentRouter.put("/quizzes/:id", ah(async (req, res) => {
  const quiz = await prisma.quiz.findFirst({ where: { id: req.params.id, teacherId: req.auth!.pid } });
  if (!quiz) throw notFound("QUIZ_NOT_FOUND");
  const b = parse(quizSchema, req.body);
  await validateQuizInput(req.auth!.pid, b);
  const updated = await transaction(async (tx) => {
    await tx.quizQuestion.deleteMany({ where: { quizId: quiz.id } });
    return tx.quiz.update({ where: { id: quiz.id }, data: { title: b.title, classId: b.classId ?? null, questions: { create: [...new Set(b.questionIds)].map((questionId, position) => ({ questionId, position })) } } });
  });
  res.json(updated);
}));

contentRouter.delete("/quizzes/:id", ah(async (req, res) => {
  const quiz = await prisma.quiz.findFirst({ where: { id: req.params.id, teacherId: req.auth!.pid } });
  if (!quiz) throw notFound("QUIZ_NOT_FOUND");
  await prisma.quiz.delete({ where: { id: quiz.id } });
  res.json({ ok: true });
}));

// ───────────── Lessons ─────────────
async function ownedLesson(teacherId: string, id: string) {
  const l = await prisma.lesson.findFirst({ where: { id, class: { teacherId } } });
  if (!l) throw notFound("LESSON_NOT_FOUND");
  return l;
}

contentRouter.get("/lessons", ah(async (req, res) => {
  const f = parse(z.object({ classId: z.string().optional() }), req.query);
  res.json(await prisma.lesson.findMany({
    where: { class: { teacherId: req.auth!.pid }, ...(f.classId ? { classId: f.classId } : {}) },
    include: { class: { select: { id: true, name: true } }, quiz: { select: { id: true, title: true } }, _count: { select: { answers: true } } },
    orderBy: { createdAt: "desc" }, take: 100,
  }));
}));

contentRouter.post("/lessons", ah(async (req, res) => {
  const b = parse(z.object({
    classId: z.string(), title: z.string().trim().min(1).max(120), quizId: z.string().nullish(),
    mode: z.enum(["SAME", "RANDOM", "BY_DIFFICULTY"]).default("SAME"), difficulty: z.enum(DIFFICULTIES as [string, ...string[]]).nullish(),
  }), req.body);
  await ownedClass(req.auth!.pid, b.classId);
  if (b.quizId && !(await prisma.quiz.findFirst({ where: { id: b.quizId, teacherId: req.auth!.pid } }))) throw notFound("QUIZ_NOT_FOUND");
  if (b.mode === "BY_DIFFICULTY" && !b.difficulty) throw badRequest("DIFFICULTY_REQUIRED");
  const lesson = await prisma.lesson.create({ data: { classId: b.classId, title: b.title, quizId: b.quizId ?? null, mode: b.mode, difficulty: (b.difficulty ?? null) as never } });
  res.status(201).json(lesson);
}));

contentRouter.get("/lessons/:id", ah(async (req, res) => {
  const l = await ownedLesson(req.auth!.pid, req.params.id);
  const [results, pool] = await Promise.all([lessonResults(l.id), lessonPool(l)]);
  const current = l.currentQuestionId ? pool.find((q) => q.id === l.currentQuestionId) ?? null : null;
  res.json({ ...results, poolSize: pool.length, currentQuestion: current });
}));

contentRouter.post("/lessons/:id/:action", ah(async (req, res) => {
  const l = await ownedLesson(req.auth!.pid, req.params.id);
  const actions = { start: startLesson, next: nextQuestion, pause: pauseLesson, resume: resumeLesson, end: endLesson } as const;
  const fn = actions[req.params.action as keyof typeof actions];
  if (!fn) throw notFound("UNKNOWN_ACTION");
  res.json(await fn(l.id));
}));
