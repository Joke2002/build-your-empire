import { DIFFICULTY_RANK, EV, PROJECT_POINTS, REVIEW_GOLD_SHARE, STREAK_LENGTH, type AnswerResult, type PublicQuestion } from "@empire/shared";
import { addProjectPoints, advanceEvent, dueReviews } from "./life.js";
import type { Lesson } from "../generated/prisma/client.js";
import { isUniqueViolation, prisma, studentTransaction } from "../db.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/http.js";
import { emitTo, rooms } from "../realtime.js";
import { collectPassiveIncome } from "./city.js";
import { applyGold, applyResearch, economyForStudent, lockWallet } from "./economy.js";
import { refreshProgress } from "./progression.js";
import { gradeAnswer, pickForStudent, rewardFor, seededShuffle, toPublicQuestion, type QuestionWithOptions } from "./questions.js";
import { emitStudentProgress } from "./notify.js";

const GRACE_MS = 3000;

/** Question pool of a lesson: its quiz (ordered) or the teacher's whole bank. */
export async function lessonPool(lesson: Lesson): Promise<QuestionWithOptions[]> {
  if (lesson.quizId) {
    const qq = await prisma.quizQuestion.findMany({
      where: { quizId: lesson.quizId, question: { archived: false } },
      orderBy: { position: "asc" },
      include: { question: { include: { options: true } } },
    });
    let pool = qq.map((x) => x.question);
    if (lesson.mode === "BY_DIFFICULTY" && lesson.difficulty) pool = pool.filter((q) => q.difficulty === lesson.difficulty);
    return pool;
  }
  const cls = await prisma.class.findUniqueOrThrow({ where: { id: lesson.classId }, select: { teacherId: true } });
  return prisma.question.findMany({
    where: { teacherId: cls.teacherId, archived: false, ...(lesson.mode === "BY_DIFFICULTY" && lesson.difficulty ? { difficulty: lesson.difficulty } : {}) },
    orderBy: { createdAt: "asc" },
    include: { options: true },
  });
}

/** The question a given student must answer in the lesson's current round. */
export async function assignedQuestion(lesson: Lesson, studentId: string): Promise<QuestionWithOptions | null> {
  if (lesson.mode === "SAME") {
    if (!lesson.currentQuestionId) return null;
    return prisma.question.findUnique({ where: { id: lesson.currentQuestionId }, include: { options: true } });
  }
  const pool = await lessonPool(lesson);
  // Avoid repeating questions the student saw in earlier rounds of this lesson.
  const earlier = await prisma.studentAnswer.findMany({ where: { studentId, lessonId: lesson.id, NOT: { contextKey: `lesson:${lesson.id}:${lesson.round}` } }, select: { questionId: true } });
  const seen = new Set(earlier.map((a) => a.questionId));
  const fresh = pool.filter((q) => !seen.has(q.id));
  return pickForStudent(fresh.length ? fresh : pool, studentId, lesson.id, lesson.round) ?? null;
}

export async function activeLessonForClass(classId: string) {
  return prisma.lesson.findFirst({ where: { classId, status: { in: ["RUNNING", "PAUSED"] } }, orderBy: { startedAt: "desc" } });
}

export interface StudentLessonView {
  lesson: { id: string; title: string; status: string; round: number; mode: string };
  question: PublicQuestion | null;
  answered: boolean;
  deadline: string | null;
}

export async function studentLessonView(studentId: string): Promise<StudentLessonView | null> {
  const { classId, economy } = await economyForStudent(studentId);
  const lesson = await activeLessonForClass(classId);
  if (!lesson) return null;
  const q = lesson.status === "RUNNING" ? await assignedQuestion(lesson, studentId) : null;
  const answered = q ? !!(await prisma.studentAnswer.findUnique({ where: { studentId_questionId_contextKey: { studentId, questionId: q.id, contextKey: `lesson:${lesson.id}:${lesson.round}` } } })) : false;
  const deadline = q?.timeLimitSec && lesson.questionStartedAt ? new Date(lesson.questionStartedAt.getTime() + q.timeLimitSec * 1000).toISOString() : null;
  return {
    lesson: { id: lesson.id, title: lesson.title, status: lesson.status, round: lesson.round, mode: lesson.mode },
    question: q ? toPublicQuestion(q, economy, studentId) : null,
    answered,
    deadline,
  };
}

/**
 * Practice mode: next unanswered question for this group — from the tests given to the group
 * and the teacher's courses taught in it. Falls back to the teacher's whole bank when the
 * teacher has not organised anything yet (older classes).
 */
export async function nextPracticeQuestion(studentId: string, courseId?: string): Promise<PublicQuestion | null> {
  const { classId, teacherId, economy } = await economyForStudent(studentId);
  const [assigned, courses] = await Promise.all([
    prisma.quizAssignment.findMany({ where: { classId }, select: { quizId: true, active: true } }),
    prisma.courseClass.findMany({ where: { classId }, select: { courseId: true } }),
  ]);
  // Questions of a test that is open right now are kept for the test (no preview, no double reward).
  const openTests = assigned.filter((a) => a.active).map((a) => a.quizId);
  const legacy = assigned.length ? [] : await prisma.quiz.findMany({ where: { classId }, select: { id: true } });
  const closedTests = [...assigned.filter((a) => !a.active).map((a) => a.quizId), ...legacy.map((q) => q.id)];
  const courseIds = courses.map((c) => c.courseId);
  const answered = await prisma.studentAnswer.findMany({ where: { studentId, contextKey: "practice" }, select: { questionId: true } });
  const scoped = courseIds.length || closedTests.length;
  const where = {
    archived: false,
    teacherId,
    id: { notIn: answered.map((a) => a.questionId) },
    ...(courseId ? { courseId } : {}),
    AND: [
      ...(scoped ? [{ OR: [...(courseIds.length ? [{ courseId: { in: courseIds } }] : []), ...(closedTests.length ? [{ quizQuestions: { some: { quizId: { in: closedTests } } } }] : [])] }] : []),
      ...(openTests.length ? [{ NOT: { quizQuestions: { some: { quizId: { in: openTests } } } } }] : []),
    ],
  };
  const count = await prisma.question.count({ where });
  if (!count) return null;
  const q = await prisma.question.findFirst({ where, include: { options: true, course: { select: { name: true } } }, skip: Math.floor(Math.random() * count), orderBy: [{ difficulty: "asc" }, { id: "asc" }] });
  return q ? toPublicQuestion(q, economy, studentId) : null;
}

// ─────────────────────────── Tests given to the student's group ───────────────────────────

async function activeAssignment(studentId: string, assignmentId: string) {
  const { classId } = await economyForStudent(studentId);
  const a = await prisma.quizAssignment.findFirst({
    where: { id: assignmentId, classId },
    include: { quiz: { include: { course: { select: { name: true, color: true } }, questions: { orderBy: { position: "asc" }, where: { question: { archived: false } }, include: { question: { include: { options: true, course: { select: { name: true } } } } } } } } },
  });
  if (!a) throw notFound("TEST_NOT_FOUND");
  return a;
}

/** Tests the teacher gave to the student's group, with the student's progress. */
export async function studentTests(studentId: string) {
  const { classId } = await economyForStudent(studentId);
  const list = await prisma.quizAssignment.findMany({
    where: { classId, active: true },
    include: { quiz: { select: { id: true, title: true, description: true, timeLimitMin: true, course: { select: { name: true, color: true } }, _count: { select: { questions: { where: { question: { archived: false } } } } } } } },
    orderBy: { assignedAt: "desc" },
  });
  const progress = list.length ? await prisma.studentAnswer.groupBy({ by: ["assignmentId", "isCorrect"], where: { studentId, assignmentId: { in: list.map((a) => a.id) } }, _count: true }) : [];
  return list.map((a) => {
    const mine = progress.filter((p) => p.assignmentId === a.id);
    const answered = mine.reduce((s, p) => s + p._count, 0);
    const total = a.quiz._count.questions;
    return {
      id: a.id, title: a.quiz.title, description: a.quiz.description, courseName: a.quiz.course?.name ?? null, courseColor: a.quiz.course?.color ?? null,
      total, answered, correct: mine.find((p) => p.isCorrect)?._count ?? 0, done: total > 0 && answered >= total,
      assignedAt: a.assignedAt, dueAt: a.dueAt, timeLimitMin: a.quiz.timeLimitMin,
      expired: !!a.dueAt && a.dueAt.getTime() < Date.now(),
    };
  });
}

/** Next unanswered question of a test (in the teacher's order) plus progress. */
export async function studentTestView(studentId: string, assignmentId: string) {
  const a = await activeAssignment(studentId, assignmentId);
  const { economy } = await economyForStudent(studentId);
  const answers = await prisma.studentAnswer.findMany({ where: { studentId, assignmentId: a.id }, select: { questionId: true, isCorrect: true, goldAwarded: true } });
  const done = new Set(answers.map((x) => x.questionId));
  let questions = a.quiz.questions.map((x) => x.question);
  if (a.quiz.shuffle) questions = seededShuffle(questions, `${studentId}:${a.id}`);
  // Time limit starts when the student opens the test for the first time.
  let endsAt: Date | null = null;
  if (a.quiz.timeLimitMin && a.active) {
    await prisma.quizAttempt.createMany({ data: [{ assignmentId: a.id, studentId }], skipDuplicates: true });
    const att = await prisma.quizAttempt.findUniqueOrThrow({ where: { assignmentId_studentId: { assignmentId: a.id, studentId } } });
    endsAt = new Date(att.startedAt.getTime() + a.quiz.timeLimitMin * 60_000);
  }
  const expired = (!!a.dueAt && a.dueAt.getTime() < Date.now()) || (!!endsAt && endsAt.getTime() < Date.now());
  const next = a.active && !expired ? questions.find((q) => !done.has(q.id)) : undefined;
  return {
    endsAt: endsAt?.toISOString() ?? null, timeUp: expired && answers.length < questions.length,
    id: a.id, title: a.quiz.title, description: a.quiz.description, courseName: a.quiz.course?.name ?? null, active: a.active,
    total: questions.length, answered: answers.length, correct: answers.filter((x) => x.isCorrect).length, gold: answers.reduce((s, x) => s + x.goldAwarded, 0),
    index: next ? questions.indexOf(next) + 1 : questions.length,
    question: next ? toPublicQuestion(next, economy, studentId + a.id) : null,
  };
}

/**
 * Validates and records an answer. Answers are graded on the server only; the unique
 * (student, question, context) constraint guarantees a single reward per question per context.
 */
export async function submitAnswer(studentId: string, input: { questionId: string; lessonId?: string; assignmentId?: string; review?: boolean; answer: unknown }): Promise<AnswerResult & { classId: string; lessonId: string | null }> {
  const { classId, teacherId, economy } = await economyForStudent(studentId);
  const q = await prisma.question.findFirst({ where: { id: input.questionId, teacherId, archived: false }, include: { options: true } });
  if (!q) throw notFound("QUESTION_NOT_FOUND");

  let contextKey = "practice";
  let lessonId: string | null = null;
  let assignmentId: string | null = null;
  if (input.assignmentId) {
    const a = await prisma.quizAssignment.findFirst({ where: { id: input.assignmentId, classId }, select: { id: true, active: true, dueAt: true, quizId: true, quiz: { select: { timeLimitMin: true } } } });
    if (!a) throw notFound("TEST_NOT_FOUND");
    if (!a.active) throw badRequest("TEST_CLOSED", "The teacher closed this test");
    if (a.dueAt && Date.now() > a.dueAt.getTime() + GRACE_MS) throw badRequest("TEST_CLOSED", "The deadline has passed");
    if (a.quiz.timeLimitMin) {
      const att = await prisma.quizAttempt.findUnique({ where: { assignmentId_studentId: { assignmentId: a.id, studentId } } });
      if (att && Date.now() > att.startedAt.getTime() + a.quiz.timeLimitMin * 60_000 + GRACE_MS) throw badRequest("TIME_EXPIRED", "Time for this test is over");
    }
    const inQuiz = await prisma.quizQuestion.findUnique({ where: { quizId_questionId: { quizId: a.quizId, questionId: q.id } } });
    if (!inQuiz) throw forbidden("QUESTION_NOT_ASSIGNED");
    contextKey = `test:${a.id}`;
    assignmentId = a.id;
  } else if (input.lessonId) {
    const lesson = await prisma.lesson.findFirst({ where: { id: input.lessonId, classId } });
    if (!lesson) throw notFound("LESSON_NOT_FOUND");
    if (lesson.status !== "RUNNING") throw badRequest("LESSON_NOT_RUNNING");
    const assigned = await assignedQuestion(lesson, studentId);
    if (assigned?.id !== q.id) throw forbidden("QUESTION_NOT_ASSIGNED");
    if (q.timeLimitSec && lesson.questionStartedAt && Date.now() > lesson.questionStartedAt.getTime() + q.timeLimitSec * 1000 + GRACE_MS) {
      throw badRequest("TIME_EXPIRED");
    }
    contextKey = `lesson:${lesson.id}:${lesson.round}`;
    lessonId = lesson.id;
  } else if (input.review) {
    // Mistake review: only a question that is due again; each review step is rewarded once.
    const openTests = (await prisma.quizAssignment.findMany({ where: { classId, active: true }, select: { quizId: true } })).map((x) => x.quizId);
    const due = (await dueReviews(studentId, teacherId, openTests)).find((d) => d.questionId === q.id);
    if (!due) throw badRequest("NOT_DUE_FOR_REVIEW");
    contextKey = `review:${q.id}:${due.attempt}`;
  }

  const { correct, correctText } = gradeAnswer(q, input.answer);
  const reward = correct ? Math.round(rewardFor(q, economy) * (input.review && !input.assignmentId && !input.lessonId ? REVIEW_GOLD_SHARE : 1)) : 0;
  const research = correct ? economy.researchPerCorrect[q.difficulty] : 0;

  try {
    const out = await studentTransaction(studentId, async (tx) => {
      const wallet = await lockWallet(tx, studentId);
      await tx.studentAnswer.create({ data: { studentId, questionId: q.id, lessonId, assignmentId, contextKey, answer: (input.answer === undefined || input.answer === null ? "" : input.answer) as never, isCorrect: correct, goldAwarded: reward } });
      const profile = await tx.studentProfile.findUniqueOrThrow({ where: { id: studentId }, select: { currentStreak: true, bestStreak: true } });
      const streak = correct ? profile.currentStreak + 1 : 0;
      await tx.studentProfile.update({ where: { id: studentId }, data: { currentStreak: streak, bestStreak: Math.max(profile.bestStreak, streak) } });
      let streakBonus = 0;
      if (reward > 0) await applyGold(tx, wallet, studentId, reward, "QUESTION_REWARD", `Correct answer (${q.difficulty})`, { questionId: q.id });
      if (correct && streak > 0 && streak % STREAK_LENGTH === 0 && economy.streakBonus > 0) {
        streakBonus = economy.streakBonus;
        await applyGold(tx, wallet, studentId, streakBonus, "STREAK_BONUS", `${streak} correct answers in a row`, { questionId: q.id });
      }
      if (research > 0) await applyResearch(tx, wallet, research);
      const cityEvent = correct ? await advanceEvent(tx, studentId, wallet) : null;
      await collectPassiveIncome(tx, studentId, wallet, economy);
      const progress = await refreshProgress(tx, studentId, wallet, economy);
      return { wallet, streak, streakBonus, progress, cityEvent };
    });
    if (correct) await addProjectPoints(classId, studentId, q.difficulty).catch((e) => console.error("project points failed", e));
    if (out.cityEvent) emitTo(rooms.student(studentId), EV.CITY_EVENT, out.cityEvent);
    emitTo(rooms.classTeachers(classId), EV.ANSWER_SUBMITTED, { studentId, questionId: q.id, lessonId, assignmentId, correct, gold: reward + out.streakBonus });
    if (reward + out.streakBonus > 0) emitTo(rooms.classTeachers(classId), EV.GOLD_AWARDED, { studentId, amount: reward + out.streakBonus, balance: out.wallet.gold });
    await emitStudentProgress(studentId, classId, out.wallet, out.progress);
    return {
      correct, goldAwarded: reward, streakBonus: out.streakBonus, researchAwarded: research,
      explanation: q.explanation, correctAnswerText: correctText, newBalance: out.wallet.gold, streak: out.streak,
      cityEvent: out.cityEvent ? { kind: out.cityEvent.kind, progress: out.cityEvent.progress, required: out.cityEvent.required, reward: out.cityEvent.reward, justResolved: out.cityEvent.justResolved } : null,
      projectPoints: correct ? PROJECT_POINTS[q.difficulty] : 0,
      classId, lessonId,
    };
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("ALREADY_ANSWERED", "This question was already answered");
    throw e;
  }
}

// ─────────────────────────── Teacher lesson control ───────────────────────────

async function publish(lesson: Lesson, event: string) {
  emitTo(rooms.classStudents(lesson.classId), event, { lessonId: lesson.id, status: lesson.status, round: lesson.round });
  emitTo(rooms.classTeachers(lesson.classId), event, { lessonId: lesson.id, status: lesson.status, round: lesson.round });
}

export async function startLesson(lessonId: string) {
  const lesson = await prisma.lesson.findUniqueOrThrow({ where: { id: lessonId } });
  if (lesson.status !== "DRAFT") throw badRequest("LESSON_ALREADY_STARTED");
  const other = await activeLessonForClass(lesson.classId);
  if (other) throw conflict("ANOTHER_LESSON_ACTIVE", "End the active lesson first");
  const pool = await lessonPool(lesson);
  if (!pool.length) throw badRequest("EMPTY_QUESTION_POOL", "This lesson has no questions");
  const session = await prisma.classroomSession.findFirst({ where: { classId: lesson.classId, status: "ACTIVE" } });
  const updated = await prisma.lesson.update({
    where: { id: lesson.id },
    data: { status: "RUNNING", round: 1, startedAt: new Date(), questionStartedAt: new Date(), currentQuestionId: lesson.mode === "SAME" ? pool[0].id : null, sessionId: session?.id ?? null },
  });
  await publish(updated, EV.LESSON_STARTED);
  await publish(updated, EV.QUESTION_PUBLISHED);
  return updated;
}

export async function nextQuestion(lessonId: string) {
  const lesson = await prisma.lesson.findUniqueOrThrow({ where: { id: lessonId } });
  if (lesson.status !== "RUNNING") throw badRequest("LESSON_NOT_RUNNING");
  const pool = await lessonPool(lesson);
  const round = lesson.round + 1;
  if (lesson.mode === "SAME" && round > pool.length) return endLesson(lessonId);
  const updated = await prisma.lesson.update({
    where: { id: lesson.id },
    data: { round, questionStartedAt: new Date(), currentQuestionId: lesson.mode === "SAME" ? pool[round - 1].id : null },
  });
  await publish(updated, EV.QUESTION_PUBLISHED);
  return updated;
}

export async function pauseLesson(lessonId: string) {
  const upd = await prisma.lesson.updateMany({ where: { id: lessonId, status: "RUNNING" }, data: { status: "PAUSED", pausedAt: new Date() } });
  if (!upd.count) throw badRequest("LESSON_NOT_RUNNING");
  const lesson = await prisma.lesson.findUniqueOrThrow({ where: { id: lessonId } });
  await publish(lesson, EV.LESSON_PAUSED);
  return lesson;
}

export async function resumeLesson(lessonId: string) {
  const lesson = await prisma.lesson.findUniqueOrThrow({ where: { id: lessonId } });
  if (lesson.status !== "PAUSED") throw badRequest("LESSON_NOT_PAUSED");
  // Shift the question start so paused time does not eat into the time limit.
  const pausedFor = lesson.pausedAt ? Date.now() - lesson.pausedAt.getTime() : 0;
  const updated = await prisma.lesson.update({
    where: { id: lessonId },
    data: { status: "RUNNING", pausedAt: null, questionStartedAt: lesson.questionStartedAt ? new Date(lesson.questionStartedAt.getTime() + pausedFor) : new Date() },
  });
  await publish(updated, EV.LESSON_RESUMED);
  return updated;
}

export async function endLesson(lessonId: string) {
  const lesson = await prisma.lesson.update({ where: { id: lessonId }, data: { status: "ENDED", endedAt: new Date(), currentQuestionId: null } });
  await publish(lesson, EV.LESSON_ENDED);
  return lesson;
}

export async function lessonResults(lessonId: string) {
  const lesson = await prisma.lesson.findUniqueOrThrow({ where: { id: lessonId } });
  const [members, answers] = await Promise.all([
    prisma.classMembership.findMany({ where: { classId: lesson.classId }, include: { student: { select: { id: true, fullName: true, avatar: true } } } }),
    prisma.studentAnswer.findMany({ where: { lessonId }, include: { question: { select: { prompt: true, difficulty: true, subject: true } } }, orderBy: { answeredAt: "asc" } }),
  ]);
  const currentKey = `lesson:${lesson.id}:${lesson.round}`;
  return {
    lesson,
    students: members.map((m) => {
      const mine = answers.filter((a) => a.studentId === m.studentId);
      return {
        studentId: m.studentId, fullName: m.student.fullName, avatar: m.student.avatar,
        answered: mine.length, correct: mine.filter((a) => a.isCorrect).length,
        gold: mine.reduce((s, a) => s + a.goldAwarded, 0),
        answeredCurrent: mine.some((a) => a.contextKey === currentKey),
        currentCorrect: mine.find((a) => a.contextKey === currentKey)?.isCorrect ?? null,
      };
    }),
    totals: { answers: answers.length, correct: answers.filter((a) => a.isCorrect).length },
  };
}

export { DIFFICULTY_RANK };
