// Turns questions pasted from a document, a website or an AI chat (ChatGPT, Gemini, …) into
// structured questions. Used by the teacher's "paste questions" screen for the live preview
// and again on the server before saving, so both agree on the result.
//
// Understood layouts (Kyrgyz, Russian and English keywords, Latin or Cyrillic letters):
//
//   1. Кыргызстандын борбору?            Question 2: 2 + 2 = ?
//   А) Ош                                 Answer: 4            ← no options → numeric/text
//   Б) Бишкек
//   В) Нарын                              3) Python is compiled.
//   Жооп: Б                               a) True  b) False    Answer: b
//
// Correct option may also be marked inline: "Б) Бишкек *", "+ Бишкек", "[x] Бишкек", "Бишкек ✓".
// A JSON array ([{ "question": "...", "options": [...], "answer": "B" }]) is accepted too.

export type ImportedType = "MULTIPLE_CHOICE" | "TRUE_FALSE" | "NUMERIC" | "SHORT_TEXT" | "CODE_OUTPUT";

export interface ImportedQuestion {
  type: ImportedType;
  prompt: string;
  codeSnippet: string | null;
  options: { text: string; isCorrect: boolean }[];
  answerKey: { value?: number; tolerance?: number; accepted?: string[] };
  explanation: string | null;
  /** Problems the teacher should fix before saving (empty = ready). */
  problems: string[];
  /** 1-based line in the pasted text where the question starts. */
  line: number;
}

export interface ImportResult {
  questions: ImportedQuestion[];
  /** Text blocks that did not look like a question at all. */
  skipped: { line: number; text: string }[];
}

const ANSWER_RE = /^(?:туура\s+жооп(?:у)?|жооп(?:у)?|правильный\s+ответ|верный\s+ответ|ответ|correct\s+answer|right\s+answer|answer|correct|key|ключ)\s*[:：\-–—=]\s*(.*)$/iu;
const EXPLAIN_RE = /^(?:түшүндүрмө|түшүндүрүү|эскертүү|объяснение|пояснение|решение|explanation|reason|because)\s*[:：\-–—]\s*(.*)$/iu;
// "1.", "1)", "12 -", "№3", "Суроо 1:", "Вопрос 2.", "Question 3)", "Q4:"
const NUMBER_RE = /^(?:(?:суроо|вопрос|question|задание|тапшырма|q)\s*№?\s*(\d{1,3})\s*[.):\-–—]?\s*|№?\s*(\d{1,3})\s*[.)](?:\s+|$)|№\s*(\d{1,3})\s*[:\-–—]?\s*|(\d{1,3})\s*:\s+)(.*)$/iu;
// Option labels: "A)", "a.", "А)", "б.", "(c)", "1)" handled separately, "-" / "•" bullets.
const OPTION_RE = /^(?:\(?([A-Ha-hА-Иа-иЁё])[).:]|\[([ xXхХ✓✔*+])?\]|[-•●▪◦+*])\s*(.+)$/u;
const MARK_RE = /(?:\s*[-–—]?\s*[(\[]?\s*(?:✓|✔️?|✅|☑️?|\*|\+)|(?:\s+[-–—]?\s*|\s*[-–—(\[]\s*)(?:правильн(?:о|ый(?:\s+ответ)?)|туура(?:\s+жооп)?|correct(?:\s+answer)?|верно|верный(?:\s+ответ)?))\s*[)\]]?\s*$/iu;
// "1) вариант" — numeric option labels, only when questions are numbered "1." (see splitBlocks).
const DIGIT_OPTION_RE = /^(\d{1,2})\)\s*(.+)$/u;

// Cyrillic letters that look like Latin ones are treated as the same label (А≈A, В≈B, С≈C, Е≈E …).
const HOMO: Record<string, string> = { А: "A", В: "B", С: "C", Е: "E", Н: "H", К: "K", М: "M", О: "O", Р: "P", Т: "T", Х: "X" };
const normLabel = (l: string) => { const u = l.toUpperCase(); return HOMO[u] ?? u; };

const TRUE_WORDS = ["true", "туура", "ооба", "верно", "правда", "да", "yes", "чын"];
const FALSE_WORDS = ["false", "туура эмес", "жок", "неверно", "ложь", "нет", "no", "жалган"];

function clean(s: string): string {
  return s
    .replace(/\*\*(.+?)\*\*/g, "$1") // markdown bold
    .replace(/__(.+?)__/g, "$1")
    .replace(/^#+\s*/, "") // markdown headings
    .replace(/^>\s?/, "")
    .replace(/\u00a0/g, " ")
    .trim();
}

interface RawBlock { line: number; lines: string[] }

/**
 * When questions are numbered "1." and options "1)", "2)" … both appear; then "N)" lines are
 * options, not new questions.
 */
function hasDigitOptions(lines: string[]): boolean {
  const dot = lines.filter((l) => /^\d{1,3}\.\s/.test(clean(l))).length;
  const paren = lines.filter((l) => /^\d{1,2}\)\s/.test(clean(l))).length;
  return dot > 0 && paren > dot;
}

/** Splits the text into one block per question (by numbering, or by blank lines). */
function splitBlocks(lines: string[], digitOptions: boolean): RawBlock[] {
  const isQuestionStart = (l: string) => NUMBER_RE.test(l) && !OPTION_RE.test(l) && !ANSWER_RE.test(l) && !(digitOptions && DIGIT_OPTION_RE.test(l));
  const numbered = lines.filter((l) => isQuestionStart(clean(l))).length;
  const blocks: RawBlock[] = [];
  let cur: RawBlock | null = null;
  let inCode = false;
  lines.forEach((raw, i) => {
    const l = clean(raw);
    if (/^```/.test(raw.trim())) inCode = !inCode;
    const startsNumbered = !inCode && numbered >= 1 && isQuestionStart(l);
    if (startsNumbered || (!cur && l)) {
      // A numbered line that directly follows an answer/option line starts a new question.
      cur = { line: i + 1, lines: [] };
      blocks.push(cur);
    } else if (!inCode && !l && numbered === 0 && cur && cur.lines.length) {
      cur = null; // blank line separates questions when nothing is numbered
      return;
    }
    if (cur) cur.lines.push(raw);
  });
  return blocks.filter((b) => b.lines.some((l) => clean(l)));
}

function parseNumber(s: string): number | null {
  const t = s.trim().replace(/\s/g, "").replace(",", ".");
  return /^[-+]?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

function parseBlock(b: RawBlock, digitOptions = false): ImportedQuestion | null {
  const promptLines: string[] = [];
  const code: string[] = [];
  const options: { label: string | null; text: string; marked: boolean }[] = [];
  let answer: string | null = null;
  let explanation: string | null = null;
  let inCode = false;
  let section: "prompt" | "options" | "answer" | "explanation" = "prompt";

  // "1) 2+2=?  a) 3  b) 4   Answer: b" — question, options and answer on one line
  const expanded: string[] = [];
  b.lines.forEach((raw, idx) => {
    if (/^\s*```/.test(raw)) { expanded.push(raw); return; }
    let rest = raw;
    const ans = rest.match(/^(.*?\S)\s{2,}((?:answer|ответ|жооп|туура\s+жооп)\s*[:：].*)$/iu);
    const tail = ans ? ans[2] : null;
    if (ans) rest = ans[1];
    if (idx === 0) {
      const split = rest.match(/^(.*?[?？:])\s+(\(?[A-Da-dА-Га-г][).]\s.*)$/u) ?? rest.match(/^(.*?\S)\s{2,}(\(?[A-Da-dА-Га-г][).]\s.*)$/u);
      if (split && [...split[2].matchAll(/(?:^|\s)[A-Da-dА-Га-г][).]\s/gu)].length >= 2) { expanded.push(split[1], split[2]); if (tail) expanded.push(tail); return; }
    }
    expanded.push(rest);
    if (tail) expanded.push(tail);
  });
  expanded.forEach((raw, idx) => {
    if (/^\s*```/.test(raw)) { inCode = !inCode; return; }
    if (inCode) { code.push(raw.replace(/\s+$/, "")); return; }
    let l = clean(raw);
    if (!l) return;
    if (idx === 0) {
      const m = l.match(NUMBER_RE);
      if (m) l = m[5].trim();
      if (!l) return;
    }
    const am = l.match(ANSWER_RE);
    if (am) { answer = am[1].trim(); section = "answer"; return; }
    const em = l.match(EXPLAIN_RE);
    if (em) { explanation = em[1].trim(); section = "explanation"; return; }
    if (section === "explanation") { explanation = `${explanation ?? ""} ${l}`.trim(); return; }
    // Several options on one line: "a) True  b) False"
    const inline = [...l.matchAll(/(?:^|\s{2,}|\t|\s(?=[A-Da-dА-Га-г][).]\s))([A-Da-dА-Га-г])[).]\s*(.+?)(?=(?:\s{2,}|\t|\s)[A-Da-dА-Га-г][).]\s|$)/gu)];
    if (inline.length >= 2 && section !== "answer") {
      for (const m of inline) options.push({ label: m[1], text: m[2].trim(), marked: false });
      section = "options";
      return;
    }
    const dm = digitOptions ? l.match(DIGIT_OPTION_RE) : null;
    if (dm && section !== "answer") {
      let text = dm[2].trim(), marked = false;
      if (MARK_RE.test(text) && text.replace(MARK_RE, "").trim()) { marked = true; text = text.replace(MARK_RE, "").trim(); }
      options.push({ label: dm[1], text, marked });
      section = "options";
      return;
    }
    const om = l.match(OPTION_RE);
    // A dash line is only an option once options started or the prompt is already there.
    if (om && section !== "answer" && (om[1] || om[2] !== undefined || promptLines.length)) {
      let text = om[3].trim();
      let marked = om[2] !== undefined && /[xXхХ✓✔*+]/.test(om[2]);
      if (/^[+]/.test(l) && !om[1]) marked = true;
      if (MARK_RE.test(text) && text.replace(MARK_RE, "").trim()) { marked = true; text = text.replace(MARK_RE, "").trim(); }
      options.push({ label: om[1] ?? null, text, marked });
      section = "options";
      return;
    }
    if (section === "options" && options.length) {
      // continuation of the previous option text
      options[options.length - 1].text += " " + l;
      return;
    }
    if (section === "answer") { if (!answer) answer = l; return; } // text after the answer (AI chatter) is ignored
    promptLines.push(l);
  });

  const prompt = promptLines.join("\n").trim();
  if (!prompt && !code.length) return null;
  const problems: string[] = [];
  const q: ImportedQuestion = {
    type: "MULTIPLE_CHOICE", prompt: prompt || "?", codeSnippet: code.length ? code.join("\n") : null,
    options: [], answerKey: {}, explanation, problems, line: b.line,
  };
  if (prompt.length < 3) problems.push("PROMPT_TOO_SHORT");

  if (options.length >= 2) {
    let correct = options.map((o) => o.marked);
    if (answer !== null) {
      const a = (answer as string).replace(/[.)\s]+$/, "").trim();
      const labels = a.split(/\s*[,;/]\s*|\s+(?:и|жана|and)\s+/u).filter(Boolean);
      const byLabel = labels.map((x) => {
        const lab = x.match(/^\(?([A-Ha-hА-Иа-иЁё])\)?(?:[).:]|\s|$)/u)?.[1];
        if (lab && x.replace(/^\(?[A-Ha-hА-Иа-иЁё]\)?[).:]?\s*/u, "").length <= 0) {
          const i = options.findIndex((o) => o.label && normLabel(o.label) === normLabel(lab));
          if (i >= 0) return i;
          // labels not given → letter position (A/А = 1st …)
          const pos = "ABCDEFGH".indexOf(normLabel(lab)) >= 0 ? "ABCDEFGH".indexOf(normLabel(lab)) : "АБВГДЕЖЗ".indexOf(lab.toUpperCase());
          if (pos >= 0 && pos < options.length && !options.some((o) => o.label)) return pos;
        }
        const di = options.findIndex((o) => o.label === x.replace(/[).]$/, ""));
        if (di >= 0 && /^\d/.test(x)) return di;
        const n = parseNumber(x);
        if (n !== null && Number.isInteger(n) && n >= 1 && n <= options.length && !options.some((o) => o.text.trim() === x)) return n - 1;
        const byText = options.findIndex((o) => o.text.trim().toLocaleLowerCase() === x.trim().toLocaleLowerCase());
        if (byText >= 0) return byText;
        // "Б) Бишкек" as the answer
        const lead = x.match(/^\(?([A-Ha-hА-Иа-иЁё])[).:]\s*(.+)$/u);
        if (lead) {
          const i = options.findIndex((o) => o.label && normLabel(o.label) === normLabel(lead[1]));
          if (i >= 0) return i;
        }
        return -1;
      });
      if (byLabel.some((i) => i >= 0)) correct = options.map((_, i) => byLabel.includes(i));
      else problems.push("ANSWER_NOT_FOUND");
    }
    const nCorrect = correct.filter(Boolean).length;
    if (nCorrect === 0 && !problems.includes("ANSWER_NOT_FOUND")) problems.push("NO_CORRECT_OPTION");
    if (nCorrect > 1) { problems.push("SEVERAL_CORRECT"); const first = correct.indexOf(true); correct = correct.map((_, i) => i === first); }
    if (options.length > 8) problems.push("TOO_MANY_OPTIONS");
    q.options = options.slice(0, 8).map((o, i) => ({ text: o.text.slice(0, 300), isCorrect: correct[i] ?? false }));
    const words = q.options.map((o) => o.text.trim().toLocaleLowerCase().replace(/[.!]$/, ""));
    if (q.options.length === 2 && words.some((w) => TRUE_WORDS.includes(w)) && words.some((w) => FALSE_WORDS.includes(w))) q.type = "TRUE_FALSE";
    return q;
  }

  // No options: numeric / text / code-output answer.
  if (answer === null || !(answer as string).trim()) {
    problems.push(options.length === 1 ? "ONLY_ONE_OPTION" : "ANSWER_MISSING");
    q.type = q.codeSnippet ? "CODE_OUTPUT" : "SHORT_TEXT";
    q.answerKey = { accepted: [] };
    return q;
  }
  const ans = (answer as string).trim();
  const num = parseNumber(ans);
  if (q.codeSnippet) {
    q.type = "CODE_OUTPUT";
    q.answerKey = { accepted: ans.split(/\s*(?:\||;| \/ )\s*/).filter(Boolean).slice(0, 10) };
  } else if (num !== null) {
    q.type = "NUMERIC";
    q.answerKey = { value: num, tolerance: 0 };
  } else {
    q.type = "SHORT_TEXT";
    q.answerKey = { accepted: ans.split(/\s*(?:\||;| \/ | же | или | or )\s*/u).map((x) => x.trim()).filter(Boolean).slice(0, 10) };
  }
  return q;
}

function fromJson(text: string): ImportResult | null {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  if (!/^[[{]/.test(t)) return null;
  let data: unknown;
  try { data = JSON.parse(t); } catch { return null; }
  const arr = Array.isArray(data) ? data : (data as { questions?: unknown[] })?.questions;
  if (!Array.isArray(arr)) return null;
  const lines = arr.map((item, i) => {
    const o = item as Record<string, unknown>;
    const prompt = String(o.question ?? o.prompt ?? o.text ?? o.суроо ?? o.вопрос ?? "");
    const opts = (o.options ?? o.answers ?? o.variants ?? o.варианттар ?? o.варианты ?? []) as unknown[];
    const ans = o.answer ?? o.correct ?? o.correctAnswer ?? o.correct_answer ?? o.жооп ?? o.ответ;
    const block = [`${i + 1}. ${prompt}`];
    if (o.code) block.push("```", String(o.code), "```");
    if (Array.isArray(opts)) opts.forEach((x, k) => block.push(`${"ABCDEFGH"[k] ?? k + 1}) ${typeof x === "object" && x ? String((x as { text?: unknown }).text ?? "") : String(x)}`));
    if (Array.isArray(opts) && opts.some((x) => typeof x === "object" && x && (x as { isCorrect?: boolean }).isCorrect)) {
      const k = opts.findIndex((x) => (x as { isCorrect?: boolean }).isCorrect);
      block.push(`Answer: ${"ABCDEFGH"[k]}`);
    } else if (typeof ans === "number" && Array.isArray(opts) && opts.length && Number.isInteger(ans) && ans >= 0 && ans < opts.length && !opts.includes(ans)) {
      block.push(`Answer: ${"ABCDEFGH"[ans]}`); // 0-based index
    } else if (ans !== undefined && ans !== null) block.push(`Answer: ${String(ans)}`);
    if (o.explanation) block.push(`Explanation: ${String(o.explanation)}`);
    return block.join("\n");
  });
  return parseQuestionsText(lines.join("\n\n"), false);
}

// ── Clean-up of what AI chats typically add ──────────────────────────────────────────────
const LEAD_EMOJI_RE = /^\s*(?:[-•*]\s*)?((?:✅|✔️?|☑️?|✓)|(?:👉|➡️?|🔹|🔸|▶️?|⭐|📌|❓|❗|✏️?|📝|🟢|🔵|💡)+)\s*/u;
const OPTION_LABEL_RE = /^\(?[A-Ha-hА-Иа-иЁё][).:]\s*\S/u;
const OPTIONS_HEADING_RE = /^(?:варианты(?:\s+ответов?)?|варианттар|жооп\s+варианттары|options|choices|answer\s+choices)\s*:?\s*$/iu;
// "Жооптор:", "Туура жооптор:", "Ответы:", "Правильные ответы:", "Answer key:", "Ключ:" — a key for all questions
const KEY_HEAD_RE = /^(?:туура\s+жооптор(?:у)?|жооптор(?:у)?|жооп\s+ачкычы|ачкыч|(?:правильные\s+)?ответы(?:\s+к\s+тесту)?|ключ(?:и)?(?:\s+(?:к\s+тесту|ответов))?|(?:correct\s+)?answers|answer\s+key|key)\s*[:：\-–—]?\s*(.*)$/iu;
// "1 – б", "2) B", "3. в", "4: Бишкек", "| 1 | B |"
const PAIR_RE = /(\d{1,3})\s*(?:[-–—.):=→|]|\s)\s*\|?\s*\(?([A-Ha-hА-Иа-иЁё])(?![\p{L}])\)?/gu;
const PAIR_LINE_RE = /^\|?\s*(?:\d{1,3}\s*(?:[-–—.):=→|]|\s)\s*\|?\s*\(?[A-Ha-hА-Иа-иЁё]\)?\s*\|?\s*[,;]?\s*)+$/u;

/** Normalises one pasted line: emoji bullets, "- A) …" bullets, whole-line bold options, "✅ B) …". */
function normaliseLine(raw: string): string {
  let l = raw.replace(/\u00a0/g, " ");
  let check = false;
  const em = l.match(LEAD_EMOJI_RE);
  if (em) { check = /[✅✔☑✓]/u.test(em[1]); l = l.slice(em[0].length); }
  // "- A) text" → "A) text"
  l = l.replace(/^\s*[-•●▪◦*+]\s+(?=\(?[A-Ha-hА-Иа-иЁё][).:]\s)/u, "");
  // "**b) CSS**" (the AI marked the right option in bold)
  const bold = l.match(/^\s*\*\*\s*(\(?[A-Ha-hА-Иа-иЁё][).:].+?)\s*\*\*\s*$/u);
  if (bold) { l = bold[1]; check = true; }
  if (check && OPTION_LABEL_RE.test(clean(l))) l = `${l} ✓`;
  return l;
}

/** Finds an answer key written after all questions and removes it from the lines. */
function extractKey(lines: string[]): { lines: string[]; key: Map<number, string> } {
  const key = new Map<number, string>();
  const addPairs = (s: string) => { for (const m of s.matchAll(PAIR_RE)) if (!key.has(Number(m[1]))) key.set(Number(m[1]), m[2]); };
  let head = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = clean(lines[i]).replace(/^\|\s*|\s*\|$/g, "");
    if (KEY_HEAD_RE.test(l) && !ANSWER_RE.test(l)) { head = i; break; }
  }
  if (head > 0) {
    const out = lines.slice(0, head);
    const m = clean(lines[head]).match(KEY_HEAD_RE);
    if (m?.[1]) addPairs(m[1]);
    for (const raw of lines.slice(head + 1)) {
      const l = clean(raw);
      if (!l || /^\|?[\s:|-]+\|?$/.test(l)) continue; // table rules
      const free = l.match(/^\|?\s*(\d{1,3})\s*(?:[-–—.):=→|])\s*\|?\s*(.+?)\s*\|?$/u);
      if (PAIR_LINE_RE.test(l)) addPairs(l);
      else if (free) { if (!key.has(Number(free[1]))) key.set(Number(free[1]), free[2]); }
      else if (/^\|/.test(l)) continue; // table header
      else break; // chatter after the key
    }
    if (key.size) return { lines: out, key };
  }
  // no heading: trailing lines made only of "1-B, 2-A" pairs
  let end = lines.length;
  while (end > 0 && !clean(lines[end - 1])) end--;
  let start = end;
  const tableJunk = (l: string) => /^\|/.test(l) && !/[?？]/.test(l) && !PAIR_LINE_RE.test(l); // "| Суроо | Жооп |", "|---|---|"
  while (start > 0 && (PAIR_LINE_RE.test(clean(lines[start - 1])) || (tableJunk(clean(lines[start - 1])) && start < end))) start--;
  const pairCount = lines.slice(start, end).reduce((n, l) => n + [...clean(l).matchAll(PAIR_RE)].length, 0);
  if (start < end && start > 0 && pairCount >= 2) {
    lines.slice(start, end).forEach((l) => addPairs(clean(l)));
    return { lines: lines.slice(0, start), key };
  }
  return { lines, key };
}

/** Parses pasted text into questions. Never throws. */
export function parseQuestionsText(text: string, tryJson = true): ImportResult {
  if (tryJson) { const j = fromJson(text); if (j) return j; }
  const normalised = text.replace(/\r\n?/g, "\n").split("\n").map(normaliseLine).filter((l) => !OPTIONS_HEADING_RE.test(clean(l)));
  const { lines, key } = extractKey(normalised);
  const questions: ImportedQuestion[] = [];
  const skipped: ImportResult["skipped"] = [];
  const digitOptions = hasDigitOptions(lines);
  let ordinal = 0;
  for (const b of splitBlocks(lines, digitOptions)) {
    if (key.size) {
      // put the key's answer into the block (by the question's own number, else by order)
      const first = clean(b.lines[0]).match(NUMBER_RE);
      const num = first ? Number(first[1] ?? first[2] ?? first[3] ?? first[4]) : null;
      const looksLikeQuestion = b.lines.some((l) => OPTION_RE.test(clean(l)));
      if (looksLikeQuestion) ordinal++;
      const k = key.get(num ?? ordinal) ?? (num === null ? undefined : key.get(ordinal));
      if (k && !b.lines.some((l) => ANSWER_RE.test(clean(l)))) b.lines.push(`Answer: ${k}`);
    }
    const q = parseBlock(b, digitOptions);
    if (q) questions.push(q);
    else skipped.push({ line: b.line, text: b.lines.join("\n").slice(0, 200) });
  }
  // Text around the questions ("Sure! Here are 10 questions…", "Good luck!", a "Test: …" heading)
  // is not a question: no options, no answer and no question mark.
  if (questions.some((q) => q.type === "MULTIPLE_CHOICE" || q.type === "TRUE_FALSE")) {
    for (let i = questions.length - 1; i >= 0; i--) {
      const q = questions[i];
      if (q.options.length === 0 && q.problems.includes("ANSWER_MISSING") && !/[?？]/.test(q.prompt)) {
        questions.splice(i, 1);
        skipped.unshift({ line: q.line, text: q.prompt.slice(0, 200) });
      }
    }
  }
  return { questions, skipped };
}

/** A ready-made instruction the teacher can paste into an AI chat to get importable questions. */
export function aiPromptTemplate(lang: "ky" | "ru" | "en", topic: string, count: number): string {
  if (lang === "ru") return `Составь ${count} тестовых вопросов по теме «${topic || "…"}». Строго в таком формате, без лишнего текста:

1. Текст вопроса
A) вариант
B) вариант
C) вариант
D) вариант
Ответ: B
Объяснение: коротко, почему

Ровно один правильный вариант в каждом вопросе.`;
  if (lang === "en") return `Write ${count} multiple-choice questions about "${topic || "…"}". Use exactly this format and nothing else:

1. Question text
A) option
B) option
C) option
D) option
Answer: B
Explanation: one short sentence

Exactly one correct option per question.`;
  return `«${topic || "…"}» темасы боюнча ${count} тест суроосун түз. Так ушул форматта жаз, артык текст жазба:

1. Суроонун тексти
A) вариант
B) вариант
C) вариант
D) вариант
Жооп: B
Түшүндүрмө: кыскача эмне үчүн

Ар бир суроодо бир гана туура жооп болсун.`;
}

/** A title for the test guessed from the pasted text ("Тест: Python негиздери", "по теме «…»", a heading). */
export function guessTestTitle(text: string): string | null {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((l) => clean(l.replace(LEAD_EMOJI_RE, ""))).filter(Boolean).slice(0, 6);
  for (const l of lines) {
    if (NUMBER_RE.test(l) || OPTION_RE.test(l)) break; // reached the first question
    const quoted = l.match(/[«"“]([^»"”]{3,80})[»"”]/u);
    if (quoted) return quoted[1].trim();
    const named = l.match(/^(?:тест|test|тема|тема теста|тестин темасы|темасы|topic|quiz)\s*[:：\-–—]\s*(.{3,100})$/iu);
    if (named) return named[1].replace(/[.!:]+$/, "").trim();
  }
  return null;
}
