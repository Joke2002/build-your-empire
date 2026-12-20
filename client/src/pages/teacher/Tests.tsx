import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AlertTriangle, BarChart3, Check, ClipboardCopy, ClipboardList, FileSpreadsheet, Lock, Pencil, Plus, Presentation, Send, Sparkles, Trash2, Unlock, Users, X } from "lucide-react";
import { DIFFICULTIES, aiPromptTemplate, gradeFor, guessTestTitle, parseQuestionsText, type Difficulty, type ImportedQuestion } from "@empire/shared";
import { Badge, Button, Card, ConfirmDialog, Empty, Field, Input, Modal, PageLoader, Select, Textarea, cx, toast } from "../../components/ui";
import { useLang, useT } from "../../i18n";
import { api } from "../../lib/api";
import { CourseDot, GroupPicker, type ClassLite, type CourseRow } from "./Courses";
import { Bar, PageHeader, useApi } from "./shared";
import { AiGenerate, FileImportButton, JournalButton, PrintTestButton } from "./TeacherTools";
import { ImportByCodeButton, ShareTestButton } from "./Extras";

interface Assignment { id: string; active: boolean; assignedAt: string; dueAt: string | null; class: { id: string; name: string }; students: number; started: number; finished: number }
interface TestRow {
  id: string; title: string; description: string; createdAt: string; questionCount: number; timeLimitMin: number | null; shuffle: boolean;
  course: { id: string; name: string; color: string } | null;
  assignments: Assignment[];
  questions: { question: { id: string; prompt: string; difficulty: Difficulty; type: string; archived: boolean } }[];
}
interface BankQ { id: string; prompt: string; difficulty: Difficulty; type: string; topic: string | null; course: { id: string; name: string } | null }

/** Saved tests: create from pasted / AI text or the question bank, give to groups, see results. */
export function Tests() {
  const { t, err } = useT();
  const [params, setParams] = useSearchParams();
  const courseId = params.get("courseId") ?? "";
  const { data, loading, reload } = useApi<TestRow[]>(`/teacher/quizzes${courseId ? `?courseId=${courseId}` : ""}`);
  const courses = useApi<CourseRow[]>("/teacher/courses");
  const classes = useApi<ClassLite[]>("/teacher/classes");
  const [editing, setEditing] = useState<TestRow | "new" | null>(null);
  const [assign, setAssign] = useState<TestRow | null>(null);
  const [results, setResults] = useState<string | null>(null);
  const [del, setDel] = useState<TestRow | null>(null);
  const nav = useNavigate();

  if ((loading && !data) || !courses.data) return <PageLoader />;
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); reload(); } catch (e) { toast(err(e), "error"); } };

  return (
    <div className="animate-in">
      <PageHeader title={t("testsTitle")} subtitle={t("testsHint")} actions={<>
        <Select value={courseId} onChange={(e) => setParams(e.target.value ? { courseId: e.target.value } : {})} className="w-auto min-w-44">
          <option value="">{t("allCourses")}</option>
          {courses.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <ImportByCodeButton onDone={reload} />
        <JournalButton />
        <Button onClick={() => setEditing("new")} data-testid="new-test"><Plus className="size-4" /> {t("newTest")}</Button>
      </>} />

      {!courses.data.length && (
        <Card className="mb-4 flex flex-wrap items-center gap-3 border-amber-300/30 bg-amber-400/10 p-4 text-sm text-amber-100">
          <AlertTriangle className="size-5 shrink-0" /> <span className="flex-1">{t("needCourseFirst")}</span>
          <Link to="/teacher/courses"><Button size="sm" variant="gold"><Plus className="size-4" /> {t("addCourse")}</Button></Link>
        </Card>
      )}

      {!data?.length ? <Empty>{t("noTests")}</Empty> : (
        <div className="grid gap-3 lg:grid-cols-2">
          {data.map((q) => (
            <Card key={q.id} className="flex flex-col p-4" data-testid="test-card">
              <div className="flex items-start gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent"><ClipboardList className="size-5" /></div>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-white">{q.title}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
                    {q.course ? <span className="inline-flex items-center gap-1.5"><CourseDot color={q.course.color} /> {q.course.name}</span> : <span>{t("noCourse")}</span>}
                    <span>•</span><span>{t("questionsN", { n: q.questionCount })}</span>
                    {q.timeLimitMin && <><span>•</span><span>⏱ {t("minutesN", { n: q.timeLimitMin })}</span></>}
                    {q.shuffle && <><span>•</span><span>🔀</span></>}
                  </div>
                  {q.description && <div className="mt-1 line-clamp-2 text-sm text-slate-400">{q.description}</div>}
                </div>
                <div className="flex shrink-0 gap-1">
                  <ShareTestButton quizId={q.id} />
                  <Button size="sm" variant="ghost" onClick={() => setEditing(q)} aria-label={t("edit")}><Pencil className="size-4" /></Button>
                  <Button size="sm" variant="ghost" onClick={() => setDel(q)} aria-label={t("delete")}><Trash2 className="size-4" /></Button>
                </div>
              </div>
              <div className="mt-3 space-y-1.5">
                {!q.assignments.length && <div className="text-xs text-slate-500">{t("notGiven")}</div>}
                {q.assignments.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-white/5 px-3 py-2 text-sm ring-1 ring-white/8">
                    <Users className="size-4 shrink-0 text-slate-400" />
                    <span className="min-w-0 flex-1 truncate text-slate-100">{a.class.name}</span>
                    <Badge tone={a.active ? "green" : "slate"}>{a.active ? t("testOpen") : t("testClosed")}</Badge>
                    <span className="text-xs tabular-nums text-slate-400">{t("finishedOf", { a: a.finished, b: a.students })}</span>
                    {a.dueAt && <span className={cx("text-xs", new Date(a.dueAt) < new Date() ? "text-rose-300" : "text-slate-400")}>⏰ {new Date(a.dueAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</span>}
                    <Button size="sm" variant="ghost" onClick={() => setResults(a.id)} aria-label={t("results")} title={t("results")}><BarChart3 className="size-4" /></Button>
                    <Button size="sm" variant="ghost" onClick={() => act(() => api(`/teacher/assignments/${a.id}`, { method: "PATCH", body: { active: !a.active } }))} aria-label={a.active ? t("closeTest") : t("openTest")} title={a.active ? t("closeTest") : t("openTest")}>{a.active ? <Lock className="size-4" /> : <Unlock className="size-4" />}</Button>
                  </div>
                ))}
              </div>
              <div className="mt-auto flex flex-wrap gap-2 pt-4">
                <Button size="sm" onClick={() => setAssign(q)} data-testid="give-test"><Send className="size-4" /> {t("giveToGroups")}</Button>
                <Button size="sm" variant="secondary" onClick={() => nav(`/teacher/lessons?quizId=${q.id}${q.assignments[0] ? `&classId=${q.assignments[0].class.id}` : ""}`)}><Presentation className="size-4" /> {t("runLive")}</Button>
                <PrintTestButton quizId={q.id} />
              </div>
            </Card>
          ))}
        </div>
      )}

      {editing && <TestEditor test={editing === "new" ? null : editing} courses={courses.data} classes={classes.data ?? []} defaultCourseId={courseId} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); courses.reload(); }} />}
      {assign && <AssignModal test={assign} classes={classes.data ?? []} courses={courses.data} onClose={() => setAssign(null)} onSaved={() => { setAssign(null); reload(); }} />}
      {results && <ResultsModal assignmentId={results} onClose={() => setResults(null)} onChanged={reload} />}
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} danger title={t("delete")} message={del?.title}
        onConfirm={() => act(() => api(`/teacher/quizzes/${del!.id}`, { method: "DELETE" }))} />
    </div>
  );
}

function AssignModal({ test, classes, courses, onClose, onSaved }: { test: TestRow; classes: ClassLite[]; courses: CourseRow[]; onClose: () => void; onSaved: () => void }) {
  const { t, err } = useT();
  const given = test.assignments.map((a) => a.class.id);
  const preferred = courses.find((c) => c.id === test.course?.id)?.classes.map((c) => c.id);
  const [ids, setIds] = useState<string[]>([]);
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} wide title={`${t("giveToGroups")} — ${test.title}`} footer={<><Button variant="secondary" onClick={onClose}>{t("cancel")}</Button><Button loading={busy} disabled={!ids.length} data-testid="confirm-give"
      onClick={async () => { setBusy(true); try { await api(`/teacher/quizzes/${test.id}/assign`, { body: { classIds: ids, dueAt: due ? new Date(due).toISOString() : null } }); toast(t("saved"), "success"); onSaved(); } catch (e) { toast(err(e), "error"); } finally { setBusy(false); } }}><Send className="size-4" /> {t("giveToGroups")}</Button></>}>
      <div className="space-y-3">
        {given.length > 0 && <div className="flex flex-wrap gap-1.5 text-xs text-slate-400">{test.assignments.map((a) => <Badge key={a.id} tone={a.active ? "green" : "slate"}><Check className="size-3" /> {a.class.name}</Badge>)}</div>}
        <GroupPicker classes={classes} value={ids} onChange={setIds} preferred={preferred} />
        <Field label={t("dueAtLabel")}><Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} className="max-w-64" /></Field>
      </div>
    </Modal>
  );
}

interface Results {
  assignment: { id: string; active: boolean; class: { id: string; name: string }; quiz: { id: string; title: string } };
  total: number;
  students: { studentId: string; fullName: string; answered: number; correct: number; score: number; gold: number; finishedAt: string | null; answers: Record<string, boolean> }[];
  questions: { id: string; prompt: string; answered: number; correct: number }[];
}

function ResultsModal({ assignmentId, onClose, onChanged }: { assignmentId: string; onClose: () => void; onChanged: () => void }) {
  const { t, err } = useT();
  const { data, reload } = useApi<Results>(`/teacher/assignments/${assignmentId}/results`);
  const [remove, setRemove] = useState(false);
  const [retesting, setRetesting] = useState(false);
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); reload(); onChanged(); } catch (e) { toast(err(e), "error"); } };
  return (
    <Modal open onClose={onClose} wide="xl" title={data ? `${data.assignment.quiz.title} — ${data.assignment.class.name}` : t("results")}
      footer={data && <>
        <Button variant="ghost" className="mr-auto text-rose-300" onClick={() => setRemove(true)}><X className="size-4" /> {t("removeFromGroup")}</Button>
        <Button variant="secondary" loading={retesting} disabled={!data.questions.some((q) => q.answered && q.correct / q.answered < 0.6)} title={t("retestHint")} data-testid="retest"
          onClick={async () => { setRetesting(true); try { const r = await api<{ questions: number }>(`/teacher/assignments/${assignmentId}/retest`, { body: { threshold: 60, assign: true } }); toast(t("retestCreated", { n: r.questions, g: data.assignment.class.name }), "success"); onChanged(); } catch (e) { toast(err(e), "error"); } finally { setRetesting(false); } }}>↻ {t("retest")}</Button>
        <Button variant="secondary" onClick={() => exportResults(data, t).catch((e) => toast(err(e), "error"))} data-testid="export-excel"><FileSpreadsheet className="size-4" /> {t("exportExcel")}</Button>
        <Button variant="secondary" onClick={() => act(() => api(`/teacher/assignments/${assignmentId}`, { method: "PATCH", body: { active: !data.assignment.active } }))}>{data.assignment.active ? <><Lock className="size-4" /> {t("closeTest")}</> : <><Unlock className="size-4" /> {t("openTest")}</>}</Button>
      </>}>
      {!data ? <PageLoader /> : (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-1.5">
            {data.students.map((s) => (
              <div key={s.studentId} className="grid grid-cols-[1fr_auto_28px_56px] items-center gap-3 rounded-xl bg-white/5 px-3 py-2 text-sm">
                <span className="truncate text-slate-100">{s.fullName}</span>
                <span className="text-xs tabular-nums text-slate-400">{s.answered}/{data.total}</span>
                <span className="text-center text-base font-bold text-white" title={t("gradeCol")}>{s.answered ? gradeFor(s.score) : ""}</span>
                <span className={cx("text-right font-semibold tabular-nums", !s.answered ? "text-slate-500" : s.score >= 80 ? "text-emerald-300" : s.score >= 50 ? "text-amber-300" : "text-rose-300")}>{s.answered ? `${s.score}%` : "—"}</span>
              </div>
            ))}
          </div>
          <div className="space-y-2">
            {data.questions.map((q, i) => (
              <div key={q.id} className="text-sm">
                <div className="flex gap-2 text-slate-200"><span className="text-slate-500">{i + 1}.</span><span className="line-clamp-2 flex-1">{q.prompt}</span><span className="shrink-0 tabular-nums text-slate-400">{q.answered ? Math.round((q.correct / q.answered) * 100) : 0}%</span></div>
                <Bar value={q.correct} max={Math.max(1, q.answered)} color="bg-emerald-400" />
              </div>
            ))}
          </div>
        </div>
      )}
      <ConfirmDialog open={remove} onClose={() => setRemove(false)} danger title={t("removeFromGroup")} message={data?.assignment.class.name}
        onConfirm={async () => { await api(`/teacher/assignments/${assignmentId}`, { method: "DELETE" }); onChanged(); onClose(); }} />
    </Modal>
  );
}

/** Results as a real .xlsx file: one row per student, ✓/✗ per question, score and gold. */
async function exportResults(data: Results, t: (k: string, v?: Record<string, string | number>) => string) {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const head = [t("student"), t("answeredCol"), t("correctAnswers"), `${t("score")} %`, t("gradeCol"), t("gold"), t("finishedAtCol"), ...data.questions.map((_, i) => `${i + 1}`)];
  const rows = [
    head.map((value) => ({ value, fontWeight: "bold" as const })),
    ...data.students.map((s) => [
      { value: s.fullName }, { value: s.answered }, { value: s.correct }, { value: s.score }, { value: s.answered ? gradeFor(s.score) : "" }, { value: s.gold },
      { value: s.finishedAt ? new Date(s.finishedAt).toLocaleString() : "" },
      ...data.questions.map((q) => ({ value: q.id in s.answers ? (s.answers[q.id] ? "✓" : "✗") : "" })),
    ]),
    [],
    ...data.questions.map((q, i) => [{ value: `${i + 1}` }, { value: q.prompt }, { value: q.answered ? `${Math.round((q.correct / q.answered) * 100)}%` : "" }]),
  ];
  const safe = `${data.assignment.quiz.title} - ${data.assignment.class.name}`.replace(/[^\p{L}\p{N} _.-]/gu, "").slice(0, 80) || "results";
  const write = writeXlsxFile as unknown as (rows: unknown[], o: unknown) => { toBlob: () => Promise<Blob> };
  const blob = await write(rows, { sheet: "Results", columns: [{ width: 28 }, { width: 11 }, { width: 11 }, { width: 9 }, { width: 7 }, { width: 9 }, { width: 18 }, ...data.questions.map(() => ({ width: 5 }))] }).toBlob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `${safe}.xlsx`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ─────────────────────────── Create / edit a test ───────────────────────────

interface Draft extends ImportedQuestion { key: number }

/** Problems that still block saving (the parser's notes disappear once the teacher fixed the question). */
function issues(q: Draft): string[] {
  const out: string[] = [];
  if (q.prompt.trim().length < 3) out.push("PROMPT_TOO_SHORT");
  if (q.type === "MULTIPLE_CHOICE" || q.type === "TRUE_FALSE") {
    if (q.options.length < 2) out.push("ONLY_ONE_OPTION");
    else if (q.options.filter((o) => o.isCorrect).length !== 1) out.push(q.problems.includes("ANSWER_NOT_FOUND") ? "ANSWER_NOT_FOUND" : "NO_CORRECT_OPTION");
  } else if (q.type === "NUMERIC") {
    if (q.answerKey.value === undefined || !Number.isFinite(q.answerKey.value)) out.push("ANSWER_MISSING");
  } else if (!q.answerKey.accepted?.length) out.push("ANSWER_MISSING");
  return out;
}

function TestEditor({ test, courses, classes, defaultCourseId, onClose, onSaved }: { test: TestRow | null; courses: CourseRow[]; classes: ClassLite[]; defaultCourseId?: string; onClose: () => void; onSaved: () => void }) {
  const { t, err } = useT();
  const lang = useLang((s) => s.lang);
  // One screen: paste the text and the test is ready; title, course and groups are filled in automatically.
  const lastCourse = (() => { try { return localStorage.getItem("bye.lastCourse") ?? ""; } catch { return ""; } })();
  const [courseId, setCourseId] = useState(test?.course?.id ?? defaultCourseId ?? (courses.length === 1 ? courses[0].id : courses.some((c) => c.id === lastCourse) ? lastCourse : ""));
  const [titleTouched, setTitleTouched] = useState(!!test);
  const course = courses.find((c) => c.id === courseId);
  const [title, setTitle] = useState(test?.title ?? "");
  const [description, setDescription] = useState(test?.description ?? "");
  const [classIds, setClassIds] = useState<string[]>([]);
  const [difficulty, setDifficulty] = useState<Difficulty>("BEGINNER");
  const [timeLimit, setTimeLimit] = useState(test?.timeLimitMin ? String(test.timeLimitMin) : "");
  const [shuffle, setShuffle] = useState(test?.shuffle ?? false);
  const [due, setDue] = useState("");
  const [tab, setTab] = useState<"paste" | "bank">("paste");
  const [text, setText] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [kept, setKept] = useState<{ id: string; prompt: string }[]>(test?.questions.filter((x) => !x.question.archived).map((x) => ({ id: x.question.id, prompt: x.question.prompt })) ?? []);
  const [busy, setBusy] = useState(false);
  const [aiTopic, setAiTopic] = useState("");
  const [aiCount, setAiCount] = useState(10);
  const [topic, setTopic] = useState("");
  const [bankTopic, setBankTopic] = useState("");
  const [randomN, setRandomN] = useState(10);
  const topics = useApi<{ topic: string; count: number }[]>("/teacher/questions/topics");
  const bankQs = new URLSearchParams({ ...(courseId ? { courseId } : {}), ...(bankTopic ? { topic: bankTopic } : {}) }).toString();
  const bank = useApi<BankQ[]>(tab === "bank" ? `/teacher/questions${bankQs ? `?${bankQs}` : ""}` : null);

  // When the course changes on a new test, pre-select the groups of that course.
  useEffect(() => { if (!test && course) setClassIds(course.classes.map((c) => c.id)); }, [course, test]);

  // Live preview of the pasted text.
  useEffect(() => {
    const h = setTimeout(() => {
      if (!text.trim()) { setDrafts([]); return; }
      setDrafts(parseQuestionsText(text).questions.map((q, i) => ({ ...q, key: i })));
      if (!titleTouched) setTitle(guessTestTitle(text) ?? (course ? `${course.name} — ${new Date().toLocaleDateString()}` : t("newTest")));
    }, 250);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const blocking = drafts.filter((d) => issues(d).length).length;
  const total = kept.length + drafts.length;
  const setDraft = (key: number, patch: Partial<Draft>) => setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const prompt = useMemo(() => aiPromptTemplate(lang, aiTopic || course?.name || "", aiCount), [lang, aiTopic, course, aiCount]);

  const save = async () => {
    if (blocking) { toast(t("problemsCount", { n: blocking }), "error"); return; }
    setBusy(true);
    try {
      const body = {
        title: title.trim(), description: description.trim(), courseId: courseId || null, classIds,
        timeLimitMin: timeLimit ? Math.max(1, Math.min(300, Number(timeLimit))) : null, shuffle, dueAt: due ? new Date(due).toISOString() : null,
        questionIds: kept.map((k) => k.id),
        newQuestions: drafts.map((d) => ({ type: d.type, difficulty, topic: topic.trim() || null, prompt: d.prompt.trim(), codeSnippet: d.codeSnippet, explanation: d.explanation, options: d.options, answerKey: d.answerKey })),
      };
      await api(test ? `/teacher/quizzes/${test.id}` : "/teacher/quizzes", { method: test ? "PUT" : "POST", body });
      try { if (courseId) localStorage.setItem("bye.lastCourse", courseId); } catch { /* private mode */ }
      toast(t("testSaved"), "success");
      onSaved();
    } catch (e) {
      const m = (e as { message?: string }).message;
      toast(m && /Question \d+/.test(m) ? `${err(e)} — ${m}` : err(e), "error");
    } finally { setBusy(false); }
  };

  const footer = (
      <>
        <span className="w-full text-sm text-slate-400 sm:mr-auto sm:w-auto">{t("testQuestionsN", { n: total })}{blocking > 0 && <span className="ml-2 text-rose-300">• {t("problemsCount", { n: blocking })}</span>}</span>
        {blocking > 0 && <Button variant="secondary" onClick={() => setDrafts(drafts.filter((d) => !issues(d).length))} data-testid="drop-broken">{t("dropBroken", { n: blocking })}</Button>}
        <Button loading={busy} disabled={!total || !title.trim() || blocking > 0} onClick={save} data-testid="save-test">{classIds.length ? <><Send className="size-4" /> <span className="sm:hidden">{t("save")}</span><span className="hidden sm:inline">{t("saveAndAssign")}</span></> : t("save")}</Button>
      </>
  );

  return (
    <Modal open onClose={onClose} wide="xl" title={<span className="flex items-center gap-2">{test ? t("editTest") : t("newTest")}</span>} footer={footer}>
      {(
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_220px]">
            <Field label={t("testTitle")}><Input value={title} onChange={(e) => { setTitle(e.target.value); setTitleTouched(true); }} maxLength={120} placeholder={t("titleAuto")} data-testid="test-title" /></Field>
            <Field label={t("testCourse")}><Select value={courseId} onChange={(e) => setCourseId(e.target.value)} data-testid="test-course"><option value="">{t("noCourse")}</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          </div>
          <details className="rounded-xl border border-white/10 bg-white/[0.03] p-3" open={!!test}>
            <summary className="cursor-pointer text-sm font-medium text-slate-200">{t("testSettings")} <span className="font-normal text-slate-400">— {classIds.length ? t("groupsN", { n: classIds.length }) : t("groupsLater")}{timeLimit ? ` · ${timeLimit} ${t("minShort")}` : ""}</span></summary>
            <div className="mt-3 space-y-3">
              <Field label={t("chooseGroups")}><GroupPicker classes={classes} value={classIds} onChange={setClassIds} preferred={course?.classes.map((c) => c.id)} /></Field>
              <TestOptions {...{ timeLimit, setTimeLimit, shuffle, setShuffle, due, setDue }} />
              <div className="grid gap-3 sm:grid-cols-[200px_1fr]">
                <Field label={t("difficultyForAll")}><Select value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty)}>{DIFFICULTIES.map((d) => <option key={d} value={d}>{t(`d.${d}`)}</option>)}</Select></Field>
                <Field label={t("topicForNew")} hint={t("topicHint")}><Input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={60} list="topic-list" data-testid="test-topic" /><datalist id="topic-list">{topics.data?.map((x) => <option key={x.topic} value={x.topic} />)}</datalist></Field>
                <Field label={t("testDescription")}><Textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} className="min-h-10" /></Field>
              </div>
            </div>
          </details>
          {kept.length > 0 && (
            <div className="space-y-1">
              <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{t("testQuestionsN", { n: kept.length })}</div>
              <div className="max-h-44 space-y-1 overflow-y-auto">
                {kept.map((k, i) => (
                  <div key={k.id} className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-1.5 text-sm">
                    <span className="text-slate-500">{i + 1}.</span><span className="min-w-0 flex-1 truncate text-slate-200">{k.prompt}</span>
                    <button onClick={() => setKept(kept.filter((x) => x.id !== k.id))} className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white" aria-label={t("removeQuestion")}><X className="size-4" /></button>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="inline-flex rounded-xl border border-white/10 bg-white/5 p-0.5">
            {(["paste", "bank"] as const).map((k) => <button key={k} onClick={() => setTab(k)} className={cx("rounded-lg px-3 py-1.5 text-sm font-medium", tab === k ? "bg-accent text-white" : "text-slate-400")}>{k === "paste" ? t("pasteTab") : t("bankTab")}</button>)}
          </div>
          {tab === "paste" ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2"><p className="flex-1 text-sm text-slate-400">{t("pasteHint")}</p><FileImportButton onText={setText} /></div>
                <Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={t("pastePlaceholder")} className="code-block min-h-64 lg:min-h-80" spellCheck={false} data-testid="paste-area" />
                <details className="rounded-xl bg-violet-500/10 p-3 ring-1 ring-violet-300/20">
                  <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium text-violet-100"><Sparkles className="size-4" /> {t("aiHelper")}</summary>
                  <div className="mt-3 space-y-2">
                    <p className="text-xs text-slate-400">{t("aiHelperHint")}</p>
                    <div className="grid grid-cols-[1fr_90px] gap-2">
                      <Input value={aiTopic} onChange={(e) => setAiTopic(e.target.value)} placeholder={`${t("aiTopic")}: ${course?.name ?? ""}`} />
                      <Input type="number" min={1} max={50} value={aiCount} onChange={(e) => setAiCount(Math.max(1, Math.min(50, Number(e.target.value) || 10)))} aria-label={t("aiCount")} />
                    </div>
                    <AiGenerate topic={aiTopic || course?.name || ""} count={aiCount} lang={lang} onText={setText} />
                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-navy-950/70 p-2 text-xs text-slate-300">{prompt}</pre>
                    <Button size="sm" variant="secondary" onClick={async () => { try { await navigator.clipboard.writeText(prompt); toast(t("copied"), "success"); } catch { toast(prompt, "info"); } }}><ClipboardCopy className="size-4" /> {t("copy")}</Button>
                  </div>
                </details>
              </div>
              <div className="space-y-2">
                {drafts.length > 0 && <div className="flex flex-wrap gap-2 text-sm"><Badge tone="green">{t("parsedCount", { n: drafts.length })}</Badge>{blocking > 0 && <Badge tone="rose">{t("problemsCount", { n: blocking })}</Badge>}<span className="text-xs text-slate-500">{t("markCorrectHint")}</span></div>}
                <div className="max-h-[28rem] space-y-2 overflow-y-auto pr-1" data-testid="parsed-list">
                  {drafts.map((d, i) => <DraftCard key={d.key} d={d} n={kept.length + i + 1} onChange={(p) => setDraft(d.key, p)} onRemove={() => setDrafts(drafts.filter((x) => x.key !== d.key))} />)}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Select value={bankTopic} onChange={(e) => setBankTopic(e.target.value)} className="w-auto min-w-44" data-testid="bank-topic"><option value="">{t("allTopics")}</option>{topics.data?.map((x) => <option key={x.topic} value={x.topic}>{x.topic} ({x.count})</option>)}</Select>
              <span className="text-slate-400">{t("randomPick")}</span>
              <Input type="number" min={1} max={100} value={randomN} onChange={(e) => setRandomN(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} className="h-9 w-20" />
              <Button size="sm" variant="secondary" disabled={!bank.data?.length} data-testid="random-pick" onClick={() => {
                const pool = (bank.data ?? []).filter((q) => !kept.some((k) => k.id === q.id));
                for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
                const add = pool.slice(0, randomN).map((q) => ({ id: q.id, prompt: q.prompt }));
                setKept([...kept, ...add]); toast(t("addedN", { n: add.length }), "success");
              }}>🎲 {t("addRandom")}</Button>
            </div>
            <div className="max-h-[28rem] space-y-1 overflow-y-auto rounded-xl border border-white/10 p-2">
              {!bank.data ? <PageLoader /> : !bank.data.length ? <Empty>{t("noQuestions")}</Empty> : bank.data.map((q) => {
                const on = kept.some((k) => k.id === q.id);
                return (
                  <label key={q.id} className={cx("flex cursor-pointer items-start gap-2 rounded-lg p-2 text-sm", on ? "bg-accent/15" : "hover:bg-white/5")}>
                    <input type="checkbox" checked={on} onChange={() => setKept(on ? kept.filter((k) => k.id !== q.id) : [...kept, { id: q.id, prompt: q.prompt }])} className="mt-0.5 size-4 accent-accent" />
                    <span className="flex-1 text-slate-200">{q.prompt}</span>{q.topic && <Badge tone="violet">{q.topic}</Badge>}<Badge>{t(`d.${q.difficulty}`)}</Badge>
                  </label>
                );
              })}
            </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function TestOptions({ timeLimit, setTimeLimit, shuffle, setShuffle, due, setDue }: { timeLimit: string; setTimeLimit: (v: string) => void; shuffle: boolean; setShuffle: (v: boolean) => void; due: string; setDue: (v: string) => void }) {
  const { t } = useT();
  return (
    <div className="grid gap-3 sm:grid-cols-[240px_1fr]">
      <Field label={t("testTimeLimit")}><Input type="number" min={1} max={300} value={timeLimit} onChange={(e) => setTimeLimit(e.target.value)} placeholder="—" data-testid="test-time-limit" /></Field>
      <Field label={t("dueAtLabel")}><Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      <label className="flex items-center gap-2 text-sm text-slate-200 sm:col-span-2"><input type="checkbox" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} className="size-4 accent-accent" /> {t("shuffleQ")}</label>
    </div>
  );
}

function DraftCard({ d, n, onChange, onRemove }: { d: Draft; n: number; onChange: (p: Partial<Draft>) => void; onRemove: () => void }) {
  const { t } = useT();
  const bad = issues(d);
  const notes = d.problems.filter((p) => p === "SEVERAL_CORRECT" || p === "TOO_MANY_OPTIONS");
  return (
    <div className={cx("rounded-xl p-3 ring-1", bad.length ? "bg-rose-500/8 ring-rose-400/40" : "bg-white/5 ring-white/10")} data-testid="parsed-question">
      <div className="flex items-start gap-2">
        <span className="mt-1.5 text-xs text-slate-500">{n}.</span>
        <Textarea value={d.prompt} onChange={(e) => onChange({ prompt: e.target.value })} className="min-h-10 flex-1 py-1.5 text-sm" rows={Math.min(4, d.prompt.split("\n").length)} />
        <button onClick={onRemove} className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white" aria-label={t("removeQuestion")}><Trash2 className="size-4" /></button>
      </div>
      {d.codeSnippet && <pre className="code-block mt-2 max-h-24 overflow-auto rounded-lg bg-navy-950/70 p-2 text-xs text-slate-300">{d.codeSnippet}</pre>}
      <div className="mt-2 pl-5">
        <div className="mb-1.5"><Badge>{t(`qt.${d.type}`)}</Badge></div>
        {d.options.length > 0 ? (
          <div className="grid gap-1">
            {d.options.map((o, i) => (
              <button key={i} type="button" onClick={() => onChange({ options: d.options.map((x, k) => ({ ...x, isCorrect: k === i })), problems: d.problems.filter((p) => p !== "ANSWER_NOT_FOUND" && p !== "NO_CORRECT_OPTION") })}
                className={cx("flex items-center gap-2 rounded-lg px-2 py-1 text-left text-sm transition", o.isCorrect ? "bg-emerald-500/20 text-emerald-100 ring-1 ring-emerald-400/40" : "text-slate-300 hover:bg-white/8")}>
                <span className={cx("grid size-4 shrink-0 place-items-center rounded-full border", o.isCorrect ? "border-emerald-300 bg-emerald-400 text-navy-950" : "border-slate-500")}>{o.isCorrect && <Check className="size-3" />}</span>{o.text}
              </button>
            ))}
          </div>
        ) : d.type === "NUMERIC" ? (
          <Input type="number" step="any" value={d.answerKey.value ?? ""} onChange={(e) => onChange({ answerKey: { value: e.target.value === "" ? undefined : Number(e.target.value), tolerance: 0 } })} className="h-8 max-w-40" />
        ) : (
          <Input value={(d.answerKey.accepted ?? []).join(" | ")} onChange={(e) => onChange({ answerKey: { accepted: e.target.value.split("|").map((x) => x.trim()).filter(Boolean) } })} className="h-8" placeholder={t("acceptedAnswers")} />
        )}
        {d.explanation && <div className="mt-1.5 text-xs text-slate-400">💡 {d.explanation}</div>}
        {bad.map((p) => <div key={p} className="mt-1.5 flex items-center gap-1.5 text-xs text-rose-300"><AlertTriangle className="size-3.5" /> {t(`prob.${p}`)}</div>)}
        {!bad.length && notes.map((p) => <div key={p} className="mt-1.5 text-xs text-amber-300">{t(`prob.${p}`)}</div>)}
      </div>
    </div>
  );
}
