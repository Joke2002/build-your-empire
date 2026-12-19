import { createHash } from "node:crypto";
import type { EconomyConfig, PublicQuestion } from "@empire/shared";
import type { Question, QuestionOption } from "../generated/prisma/client.js";

export type QuestionWithOptions = Question & { options: QuestionOption[]; course?: { name: string } | null };

export function seededShuffle<T>(arr: T[], seed: string): T[] {
  const out = [...arr];
  let h = createHash("sha256").update(seed).digest();
  for (let i = out.length - 1; i > 0; i--) {
    if (i % 16 === 0) h = createHash("sha256").update(h).digest();
    const j = h[i % 32] % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function rewardFor(q: Pick<Question, "goldReward" | "difficulty">, economy: EconomyConfig): number {
  return q.goldReward ?? economy.rewards[q.difficulty];
}

/** Strips every piece of answer information before a question is sent to a student. */
export function toPublicQuestion(q: QuestionWithOptions, economy: EconomyConfig, seed: string): PublicQuestion {
  const opts = [...q.options].sort((a, b) => a.position - b.position).map((o) => ({ id: o.id, text: o.text }));
  const shuffle = q.type === "ORDERING" || q.type === "MULTIPLE_CHOICE" || q.type === "IMAGE";
  return {
    id: q.id,
    type: q.type,
    subject: q.subject,
    courseName: q.course?.name ?? null,
    difficulty: q.difficulty,
    prompt: q.prompt,
    codeSnippet: q.codeSnippet,
    imageUrl: q.imageUrl,
    timeLimitSec: q.timeLimitSec,
    reward: rewardFor(q, economy),
    options: shuffle ? seededShuffle(opts, seed + q.id) : opts,
  };
}

const norm = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();

/** Server-side grading for all eight question types. */
export function gradeAnswer(q: QuestionWithOptions, answer: unknown): { correct: boolean; correctText: string } {
  const key = (q.answerKey ?? {}) as { value?: number; tolerance?: number; accepted?: string[]; line?: number };
  switch (q.type) {
    case "MULTIPLE_CHOICE":
    case "TRUE_FALSE":
    case "IMAGE": {
      const right = q.options.filter((o) => o.isCorrect);
      const chosen = typeof answer === "string" ? answer : (answer as { optionId?: string })?.optionId;
      return { correct: right.some((o) => o.id === chosen), correctText: right.map((o) => o.text).join(", ") };
    }
    case "NUMERIC": {
      const raw = typeof answer === "number" ? answer : Number(String((answer as { value?: unknown })?.value ?? answer).replace(",", "."));
      const tol = key.tolerance ?? 0;
      return { correct: Number.isFinite(raw) && key.value !== undefined && Math.abs(raw - key.value) <= tol + 1e-9, correctText: String(key.value) };
    }
    case "SHORT_TEXT":
    case "CODE_OUTPUT": {
      const text = typeof answer === "string" ? answer : String((answer as { text?: unknown })?.text ?? "");
      const accepted = key.accepted ?? [];
      return { correct: text.length > 0 && accepted.some((a) => norm(a) === norm(text)), correctText: accepted[0] ?? "" };
    }
    case "FIND_ERROR": {
      const line = typeof answer === "number" ? answer : Number((answer as { line?: unknown })?.line);
      return { correct: line === key.line, correctText: `line ${key.line}` };
    }
    case "ORDERING": {
      const order = Array.isArray(answer) ? answer : (answer as { order?: unknown })?.order;
      const correct = [...q.options].sort((a, b) => a.position - b.position);
      const ok = Array.isArray(order) && order.length === correct.length && correct.every((o, i) => o.id === order[i]);
      return { correct: ok, correctText: correct.map((o) => o.text).join(" → ") };
    }
  }
}

/** Deterministic per-student pick so a student cannot reroll a randomized lesson question. */
export function pickForStudent<T>(pool: T[], studentId: string, lessonId: string, round: number): T | undefined {
  if (!pool.length) return undefined;
  const h = createHash("sha256").update(`${studentId}:${lessonId}:${round}`).digest();
  return pool[h.readUInt32BE(0) % pool.length];
}
