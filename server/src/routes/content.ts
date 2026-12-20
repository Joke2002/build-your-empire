import { Router } from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { DIFFICULTIES, EV, QUESTION_TYPES, SUBJECTS, mergeEconomy } from "@empire/shared";
import { teacherOnly } from "../auth/auth.js";
import { config } from "../config.js";
import { prisma, transaction } from "../db.js";
import { ah, badRequest, notFound, parse } from "../lib/http.js";
import { endLesson, lessonPool, lessonResults, nextQuestion, pauseLesson, resumeLesson, startLesson } from "../services/lessons.js";
import { toPublicQuestion } from "../services/questions.js";
import { emitTo, rooms } from "../realtime.js";
import { ownedClass } from "./teacher.js";

export const contentRouter = Router();
contentRouter.use(...teacherOnly);

// ───────────── Courses ("Нагрузка": the teacher's own subjects and their groups) ─────────────
const courseSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).default(""),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#4f8cff"),
  classIds: z.array(z.string()).max(100).default([]),
});

export async function ownedCourse(teacherId: string, id: string) {
  const c = await prisma.course.findFirst({ where: { id, teacherId } });
  if (!c) throw notFound("COURSE_NOT_FOUND");
  return c;
}

async function assertOwnedClasses(teacherId: string, classIds: string[]) {
  const ids = [...new Set(classIds)];
  const n = await prisma.class.count({ where: { id: { in: ids }, teacherId } });
  if (n !== ids.length) throw notFound("CLASS_NOT_FOUND");
  return ids;
}

contentRouter.get("/courses", ah(async (req, res) => {
  const courses = await prisma.course.findMany({
    where: { teacherId: req.auth!.pid },
    include: { classes: { include: { class: { select: { id: true, name: true } } } }, _count: { select: { questions: { where: { archived: false } }, quizzes: true } } },
    orderBy: { name: "asc" },
  });
  res.json(courses.map((c) => ({ id: c.id, name: c.name, description: c.description, color: c.color, classes: c.classes.map((x) => x.class), questionCount: c._count.questions, quizCount: c._count.quizzes })));
}));

contentRouter.post("/courses", ah(async (req, res) => {
  const b = parse(courseSchema, req.body);
  const classIds = await assertOwnedClasses(req.auth!.pid, b.classIds);
  const c = await prisma.course.create({ data: { teacherId: req.auth!.pid, name: b.name, description: b.description, color: b.color, classes: { create: classIds.map((classId) => ({ classId })) } } });
  res.status(201).json(c);
}));

contentRouter.put("/courses/:id", ah(async (req, res) => {
  const c = await ownedCourse(req.auth!.pid, req.params.id);
  const b = parse(courseSchema, req.body);
  const classIds = await assertOwnedClasses(req.auth!.pid, b.classIds);
  const updated = await transaction(async (tx) => {
    await tx.courseClass.deleteMany({ where: { courseId: c.id } });
    return tx.course.update({ where: { id: c.id }, data: { name: b.name, description: b.description, color: b.color, classes: { create: classIds.map((classId) => ({ classId })) } } });
  });
  res.json(updated);
}));

/** Deleting a course keeps its questions and tests (they just lose the course label). */
contentRouter.delete("/courses/:id", ah(async (req, res) => {
  const c = await ownedCourse(req.auth!.pid, req.params.id);
  await prisma.course.delete({ where: { id: c.id } });
  res.json({ ok: true });
}));

// ───────────── Questions ─────────────
const optionSchema = z.object({ text: z.string().trim().min(1).max(300), isCorrect: z.boolean().default(false) });
const questionSchema = z.object({
  type: z.enum(QUESTION_TYPES as [string, ...string[]]),
  /** Optional legacy field; teachers pick one of their own courses instead. */
  subject: z.enum(SUBJECTS as [string, ...string[]]).optional(),
  courseId: z.string().nullish(),
  difficulty: z.enum(DIFFICULTIES as [string, ...string[]]),
  prompt: z.string().trim().min(3).max(2000),
  codeSnippet: z.string().max(4000).nullish(),
  imageUrl: z.string().max(500).nullish(),
  explanation: z.string().max(2000).nullish(),
  timeLimitSec: z.number().int().min(5).max(600).nullish(),
  goldReward: z.number().int().min(0).max(1000).nullish(),
  topic: z.string().trim().max(60).nullish(),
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
type QuestionInput = z.infer<typeof questionSchema>;

function questionData(b: QuestionInput) {
  return {
    type: b.type as never, subject: (b.subject ?? "CS") as never, difficulty: b.difficulty as never, prompt: b.prompt,
    courseId: b.courseId ?? null,
    codeSnippet: b.codeSnippet || null, imageUrl: b.imageUrl || null, explanation: b.explanation || null, timeLimitSec: b.timeLimitSec ?? null,
    goldReward: b.goldReward ?? null, answerKey: b.answerKey as never, topic: b.topic?.trim() || null,
    options: { create: b.options.map((o, i) => ({ text: o.text, isCorrect: b.type === "ORDERING" ? false : o.isCorrect, position: i })) },
  };
}

async function ownedQuestion(teacherId: string, id: string) {
  const q = await prisma.question.findFirst({ where: { id, teacherId }, include: { options: { orderBy: { position: "asc" } }, course: { select: { name: true } } } });
  if (!q) throw notFound("QUESTION_NOT_FOUND");
  return q;
}

contentRouter.get("/questions", ah(async (req, res) => {
  const f = parse(z.object({ courseId: z.string().optional(), difficulty: z.string().optional(), type: z.string().optional(), search: z.string().max(100).optional(), topic: z.string().max(60).optional() }), req.query);
  const qs = await prisma.question.findMany({
    where: {
      teacherId: req.auth!.pid, archived: false,
      ...(f.courseId === "none" ? { courseId: null } : f.courseId ? { courseId: f.courseId } : {}),
      ...(f.difficulty ? { difficulty: f.difficulty as never } : {}), ...(f.type ? { type: f.type as never } : {}),
      ...(f.search ? { prompt: { contains: f.search, mode: "insensitive" as const } } : {}),
      ...(f.topic ? { topic: f.topic } : {}),
    },
    include: { options: { orderBy: { position: "asc" } }, course: { select: { id: true, name: true, color: true } }, _count: { select: { answers: true } } },
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  res.json(qs);
}));

contentRouter.post("/questions", ah(async (req, res) => {
  const b = parse(questionSchema, req.body);
  if (b.courseId) await ownedCourse(req.auth!.pid, b.courseId);
  const q = await prisma.question.create({ data: { teacherId: req.auth!.pid, ...questionData(b) }, include: { options: true } });
  res.status(201).json(q);
}));

contentRouter.put("/questions/:id", ah(async (req, res) => {
  const existing = await ownedQuestion(req.auth!.pid, req.params.id);
  const b = parse(questionSchema, req.body);
  if (b.courseId) await ownedCourse(req.auth!.pid, b.courseId);
  const q = await transaction(async (tx) => {
    await tx.questionOption.deleteMany({ where: { questionId: existing.id } });
    return tx.question.update({ where: { id: existing.id }, data: questionData(b), include: { options: true } });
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

// ───────────── Tests (saved quizzes) and giving them to groups ─────────────
const quizSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).default(""),
  courseId: z.string().nullish(),
  /** Legacy single-class field from older clients; becomes an assignment. */
  classId: z.string().nullish(),
  /** Groups to give the test to right away. */
  classIds: z.array(z.string()).max(100).optional(),
  questionIds: z.array(z.string()).max(300).default([]),
  timeLimitMin: z.number().int().min(1).max(300).nullish(),
  shuffle: z.boolean().default(false),
  /** Deadline for the groups given the test now (ISO date-time). */
  dueAt: z.string().datetime().nullish(),
  /** New questions created together with the test (e.g. pasted from an AI chat). */
  newQuestions: z.array(z.unknown()).max(300).default([]),
});

async function validateQuizInput(teacherId: string, b: z.infer<typeof quizSchema>) {
  if (b.courseId) await ownedCourse(teacherId, b.courseId);
  const classIds = await assertOwnedClasses(teacherId, [...(b.classIds ?? []), ...(b.classId ? [b.classId] : [])]);
  const ids = [...new Set(b.questionIds)];
  const n = await prisma.question.count({ where: { id: { in: ids }, teacherId } });
  if (n !== ids.length) throw badRequest("INVALID_QUESTIONS");
  // Validate every new question and report which one is wrong (1-based) so the teacher can fix it.
  const newQuestions: QuestionInput[] = b.newQuestions.map((raw, i) => {
    const r = questionSchema.safeParse({ ...(raw as object), courseId: b.courseId ?? null });
    if (!r.success) throw badRequest("INVALID_QUESTION", `Question ${i + 1}: ${r.error.issues.map((x) => x.message).join("; ")}`, { index: i, issues: r.error.flatten() });
    return r.data;
  });
  if (!ids.length && !newQuestions.length) throw badRequest("EMPTY_TEST", "Add at least one question");
  return { classIds, ids, newQuestions };
}

const quizInclude = {
  course: { select: { id: true, name: true, color: true } },
  class: { select: { id: true, name: true } },
  assignments: { include: { class: { select: { id: true, name: true, _count: { select: { memberships: true } } } } }, orderBy: { assignedAt: "asc" as const } },
  questions: { orderBy: { position: "asc" as const }, include: { question: { select: { id: true, prompt: true, subject: true, difficulty: true, type: true, archived: true } } } },
};

function notifyTests(classIds: string[]) {
  for (const id of classIds) emitTo(rooms.classStudents(id), EV.TESTS_CHANGED, {});
}

contentRouter.get("/quizzes", ah(async (req, res) => {
  const f = parse(z.object({ courseId: z.string().optional() }), req.query);
  const quizzes = await prisma.quiz.findMany({ where: { teacherId: req.auth!.pid, ...(f.courseId ? { courseId: f.courseId } : {}) }, include: quizInclude, orderBy: { createdAt: "desc" } });
  // How many students finished / started each assignment.
  const aIds = quizzes.flatMap((q) => q.assignments.map((a) => a.id));
  const rows = aIds.length ? await prisma.studentAnswer.groupBy({ by: ["assignmentId", "studentId"], where: { assignmentId: { in: aIds } }, _count: true }) : [];
  res.json(quizzes.map((q) => {
    const total = q.questions.filter((x) => !x.question.archived).length;
    return {
      ...q,
      questionCount: total,
      assignments: q.assignments.map((a) => {
        const mine = rows.filter((r) => r.assignmentId === a.id);
        return { id: a.id, active: a.active, assignedAt: a.assignedAt, dueAt: a.dueAt, class: { id: a.class.id, name: a.class.name }, students: a.class._count.memberships, started: mine.length, finished: mine.filter((r) => r._count >= total).length };
      }),
    };
  }));
}));

contentRouter.post("/quizzes", ah(async (req, res) => {
  const b = parse(quizSchema, req.body);
  const v = await validateQuizInput(req.auth!.pid, b);
  const quiz = await transaction(async (tx) => {
    const created: string[] = [];
    for (const nq of v.newQuestions) created.push((await tx.question.create({ data: { teacherId: req.auth!.pid, ...questionData(nq) }, select: { id: true } })).id);
    const all = [...v.ids, ...created];
    return tx.quiz.create({
      data: {
        teacherId: req.auth!.pid, title: b.title, description: b.description, courseId: b.courseId ?? null,
        timeLimitMin: b.timeLimitMin ?? null, shuffle: b.shuffle,
        questions: { create: all.map((questionId, position) => ({ questionId, position })) },
        assignments: { create: v.classIds.map((classId) => ({ classId, dueAt: b.dueAt ? new Date(b.dueAt) : null })) },
      },
      include: quizInclude,
    });
  });
  notifyTests(v.classIds);
  res.status(201).json(quiz);
}));

contentRouter.put("/quizzes/:id", ah(async (req, res) => {
  const quiz = await prisma.quiz.findFirst({ where: { id: req.params.id, teacherId: req.auth!.pid } });
  if (!quiz) throw notFound("QUIZ_NOT_FOUND");
  const b = parse(quizSchema, req.body);
  const v = await validateQuizInput(req.auth!.pid, b);
  const updated = await transaction(async (tx) => {
    const created: string[] = [];
    for (const nq of v.newQuestions) created.push((await tx.question.create({ data: { teacherId: req.auth!.pid, ...questionData(nq) }, select: { id: true } })).id);
    await tx.quizQuestion.deleteMany({ where: { quizId: quiz.id } });
    for (const classId of v.classIds) await tx.quizAssignment.upsert({ where: { quizId_classId: { quizId: quiz.id, classId } }, create: { quizId: quiz.id, classId, dueAt: b.dueAt ? new Date(b.dueAt) : null }, update: {} });
    return tx.quiz.update({
      where: { id: quiz.id },
      data: { title: b.title, description: b.description, courseId: b.courseId ?? null, timeLimitMin: b.timeLimitMin ?? null, shuffle: b.shuffle, questions: { create: [...v.ids, ...created].map((questionId, position) => ({ questionId, position })) } },
      include: quizInclude,
    });
  });
  notifyTests(updated.assignments.map((a) => a.classId));
  res.json(updated);
}));

contentRouter.delete("/quizzes/:id", ah(async (req, res) => {
  const quiz = await prisma.quiz.findFirst({ where: { id: req.params.id, teacherId: req.auth!.pid }, include: { assignments: { select: { classId: true } } } });
  if (!quiz) throw notFound("QUIZ_NOT_FOUND");
  await prisma.quiz.delete({ where: { id: quiz.id } });
  notifyTests(quiz.assignments.map((a) => a.classId));
  res.json({ ok: true });
}));

/** Give a saved test to (more) groups. Already-given groups are re-activated. */
contentRouter.post("/quizzes/:id/assign", ah(async (req, res) => {
  const quiz = await prisma.quiz.findFirst({ where: { id: req.params.id, teacherId: req.auth!.pid } });
  if (!quiz) throw notFound("QUIZ_NOT_FOUND");
  const b = parse(z.object({ classIds: z.array(z.string()).min(1).max(100), dueAt: z.string().datetime().nullish() }), req.body);
  const classIds = await assertOwnedClasses(req.auth!.pid, b.classIds);
  await transaction(async (tx) => {
    for (const classId of classIds) {
      await tx.quizAssignment.upsert({
        where: { quizId_classId: { quizId: quiz.id, classId } },
        create: { quizId: quiz.id, classId, dueAt: b.dueAt ? new Date(b.dueAt) : null },
        update: { active: true, ...(b.dueAt !== undefined ? { dueAt: b.dueAt ? new Date(b.dueAt) : null } : {}) },
      });
    }
  });
  notifyTests(classIds);
  res.json(await prisma.quiz.findUniqueOrThrow({ where: { id: quiz.id }, include: quizInclude }));
}));

async function ownedAssignment(teacherId: string, id: string) {
  const a = await prisma.quizAssignment.findFirst({ where: { id, quiz: { teacherId } }, include: { quiz: { include: { questions: { orderBy: { position: "asc" }, include: { question: { select: { id: true, prompt: true, difficulty: true, type: true, archived: true } } } } } }, class: { select: { id: true, name: true } } } });
  if (!a) throw notFound("ASSIGNMENT_NOT_FOUND");
  return a;
}

contentRouter.patch("/assignments/:id", ah(async (req, res) => {
  const a = await ownedAssignment(req.auth!.pid, req.params.id);
  const b = parse(z.object({ active: z.boolean().optional(), dueAt: z.string().datetime().nullish() }), req.body);
  const upd = await prisma.quizAssignment.update({ where: { id: a.id }, data: { ...(b.active !== undefined ? { active: b.active } : {}), ...(b.dueAt !== undefined ? { dueAt: b.dueAt ? new Date(b.dueAt) : null } : {}) } });
  notifyTests([a.classId]);
  res.json(upd);
}));

/** Takes the test away from a group. Answers already given stay in the students' history. */
contentRouter.delete("/assignments/:id", ah(async (req, res) => {
  const a = await ownedAssignment(req.auth!.pid, req.params.id);
  await prisma.quizAssignment.delete({ where: { id: a.id } });
  notifyTests([a.classId]);
  res.json({ ok: true });
}));

/** Results of one group for one test: per student and per question. */
contentRouter.get("/assignments/:id/results", ah(async (req, res) => {
  const a = await ownedAssignment(req.auth!.pid, req.params.id);
  const questions = a.quiz.questions.map((x) => x.question).filter((q) => !q.archived);
  const [members, answers] = await Promise.all([
    prisma.classMembership.findMany({ where: { classId: a.classId }, include: { student: { select: { id: true, fullName: true, avatar: true } } }, orderBy: { student: { fullName: "asc" } } }),
    prisma.studentAnswer.findMany({ where: { assignmentId: a.id }, select: { studentId: true, questionId: true, isCorrect: true, goldAwarded: true, answeredAt: true } }),
  ]);
  res.json({
    assignment: { id: a.id, active: a.active, dueAt: a.dueAt, assignedAt: a.assignedAt, class: a.class, quiz: { id: a.quiz.id, title: a.quiz.title } },
    total: questions.length,
    students: members.map((m) => {
      const mine = answers.filter((x) => x.studentId === m.studentId);
      const correct = mine.filter((x) => x.isCorrect).length;
      return {
        studentId: m.studentId, fullName: m.student.fullName, avatar: m.student.avatar,
        answered: mine.length, correct, score: questions.length ? Math.round((correct / questions.length) * 100) : 0,
        gold: mine.reduce((s, x) => s + x.goldAwarded, 0),
        finishedAt: mine.length >= questions.length && mine.length ? new Date(Math.max(...mine.map((x) => x.answeredAt.getTime()))) : null,
        answers: Object.fromEntries(mine.map((x) => [x.questionId, x.isCorrect])),
      };
    }),
    questions: questions.map((q) => {
      const qa = answers.filter((x) => x.questionId === q.id);
      return { id: q.id, prompt: q.prompt, difficulty: q.difficulty, answered: qa.length, correct: qa.filter((x) => x.isCorrect).length };
    }),
  });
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
