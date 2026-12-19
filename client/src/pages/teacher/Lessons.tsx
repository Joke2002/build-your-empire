import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Circle, Pause, Play, SkipForward, Square, XCircle } from "lucide-react";
import { DIFFICULTIES } from "@empire/shared";
import { AvatarImg, Badge, Button, Card, Empty, Field, Input, PageLoader, Select, cx, fmt, toast } from "../../components/ui";
import { useT } from "../../i18n";
import { api } from "../../lib/api";
import { PageHeader, useApi, useLiveStudents } from "./shared";

interface LessonRow { id: string; title: string; status: string; mode: string; round: number; createdAt: string; class: { id: string; name: string }; quiz: { id: string; title: string } | null; _count: { answers: number } }
const STATUS_TONE: Record<string, "slate" | "green" | "amber" | "blue"> = { DRAFT: "slate", RUNNING: "green", PAUSED: "amber", ENDED: "blue" };

export function Lessons() {
  const { t, err } = useT();
  const [params] = useSearchParams();
  const { data, reload } = useApi<LessonRow[]>("/teacher/lessons");
  const classes = useApi<{ id: string; name: string }[]>("/teacher/classes");
  const quizzes = useApi<{ id: string; title: string }[]>("/teacher/quizzes");
  const [f, setF] = useState({ classId: params.get("classId") ?? "", title: "", quizId: params.get("quizId") ?? "", mode: "SAME", difficulty: "BEGINNER" });
  const [busy, setBusy] = useState(false);
  // Opened from a test ("run live"): use the test's title.
  useEffect(() => { if (f.quizId && !f.title && quizzes.data) { const q = quizzes.data.find((x) => x.id === f.quizId); if (q) setF((x) => ({ ...x, title: q.title })); } }, [quizzes.data, f.quizId, f.title]);
  // With a single class there is nothing to choose.
  useEffect(() => { if (!f.classId && classes.data?.length === 1) setF((x) => ({ ...x, classId: classes.data![0].id })); }, [classes.data, f.classId]);
  const create = async () => {
    setBusy(true);
    try {
      await api("/teacher/lessons", { body: { classId: f.classId, title: f.title, quizId: f.quizId || null, mode: f.mode, difficulty: f.mode === "BY_DIFFICULTY" ? f.difficulty : null } });
      setF({ ...f, title: "" });
      reload();
    } catch (e) { toast(err(e), "error"); } finally { setBusy(false); }
  };
  return (
    <div className="animate-in">
      <PageHeader title={t("navLessons")} />
      <Card className="mb-6 p-5">
        <h2 className="mb-4 font-semibold text-white">{t("newLesson")}</h2>
        <div className="grid gap-3 md:grid-cols-5">
          <Field label={t("className")}><Select value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value })}><option value="">—</option>{classes.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <Field label={t("lessonTitle")}><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label={t("quiz")}><Select value={f.quizId} onChange={(e) => setF({ ...f, quizId: e.target.value })}><option value="">{t("wholeBank")}</option>{quizzes.data?.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}</Select></Field>
          <Field label={t("mode")}><Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{["SAME", "RANDOM", "BY_DIFFICULTY"].map((m) => <option key={m} value={m}>{t(`mode.${m}`)}</option>)}</Select></Field>
          {f.mode === "BY_DIFFICULTY" ? <Field label={t("difficulty")}><Select value={f.difficulty} onChange={(e) => setF({ ...f, difficulty: e.target.value })}>{DIFFICULTIES.map((d) => <option key={d} value={d}>{t(`d.${d}`)}</option>)}</Select></Field> : <div />}
        </div>
        <Button className="mt-4" loading={busy} disabled={!f.classId || !f.title.trim()} onClick={create}>{t("create")}</Button>
      </Card>
      {!data?.length ? <Empty>{t("noData")}</Empty> : (
        <div className="space-y-2">
          {data.map((l) => (
            <Link key={l.id} to={`/teacher/lessons/${l.id}`}>
              <Card className="mb-2 flex flex-wrap items-center justify-between gap-3 p-4 transition hover:border-accent/40">
                <div><div className="font-medium text-white">{l.title}</div><div className="text-xs text-slate-400">{l.class.name} • {l.quiz?.title ?? t("wholeBank")} • {t(`mode.${l.mode}`)}</div></div>
                <div className="flex items-center gap-2"><Badge>{l._count.answers} {t("answersCount")}</Badge><Badge tone={STATUS_TONE[l.status]}>{t(`status.${l.status}`)}</Badge></div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

interface LessonDetail {
  lesson: { id: string; title: string; status: string; round: number; mode: string; classId: string };
  students: { studentId: string; fullName: string; avatar: string; answered: number; correct: number; gold: number; answeredCurrent: boolean; currentCorrect: boolean | null }[];
  totals: { answers: number; correct: number };
  poolSize: number;
  currentQuestion: { prompt: string; type: string; difficulty: string; codeSnippet: string | null; answerKey: { value?: number; tolerance?: number; accepted?: string[]; line?: number }; options: { id: string; text: string; isCorrect: boolean; position: number }[] } | null;
}

/** Live lesson control: start, pause, resume, next question, end — with real-time answer status. */
export function LessonLive() {
  const { id } = useParams();
  const { t, err } = useT();
  const { data, reload } = useApi<LessonDetail>(`/teacher/lessons/${id}`);
  const classIds = useMemo(() => (data ? [data.lesson.classId] : []), [data?.lesson.classId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [cards] = useLiveStudents(classIds, null, (ev, p) => { if (ev === "answer:submitted" && (p as { lessonId?: string }).lessonId === id) reload(); });
  const [busy, setBusy] = useState("");
  if (!data) return <PageLoader />;
  const l = data.lesson;
  const act = async (a: string) => { setBusy(a); try { await api(`/teacher/lessons/${id}/${a}`, { method: "POST" }); await reload(); } catch (e) { toast(err(e), "error"); } finally { setBusy(""); } };
  const answeredNow = data.students.filter((s) => s.answeredCurrent).length;
  const online = new Set(cards.filter((c) => c.online).map((c) => c.id));
  return (
    <div className="animate-in">
      <Link to="/teacher/lessons" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-400 hover:text-white"><ArrowLeft className="size-4" /> {t("navLessons")}</Link>
      <PageHeader title={l.title} subtitle={<>{t(`mode.${l.mode}`)} • {t("round")} {l.round}{l.mode === "SAME" && ` / ${data.poolSize}`}</>} actions={<>
        <Badge tone={STATUS_TONE[l.status]} className="h-10 px-3 text-sm">{t(`status.${l.status}`)}</Badge>
        {l.status === "DRAFT" && <Button loading={busy === "start"} onClick={() => act("start")}><Play className="size-4" /> {t("start")}</Button>}
        {l.status === "RUNNING" && <><Button variant="secondary" loading={busy === "pause"} onClick={() => act("pause")}><Pause className="size-4" /> {t("pause")}</Button><Button loading={busy === "next"} onClick={() => act("next")}><SkipForward className="size-4" /> {t("nextQuestion")}</Button></>}
        {l.status === "PAUSED" && <Button loading={busy === "resume"} onClick={() => act("resume")}><Play className="size-4" /> {t("resume")}</Button>}
        {(l.status === "RUNNING" || l.status === "PAUSED") && <Button variant="danger" loading={busy === "end"} onClick={() => act("end")}><Square className="size-4" /> {t("end")}</Button>}
      </>} />
      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Card className="p-5">
          <div className="text-xs uppercase tracking-wide text-slate-400">{t("currentQuestion")}</div>
          {l.mode !== "SAME" ? <p className="mt-2 text-slate-300">{t("individualQuestions")}</p> : data.currentQuestion ? (
            <div className="mt-2 space-y-3">
              <div className="text-lg text-white">{data.currentQuestion.prompt}</div>
              {data.currentQuestion.codeSnippet && <pre className="code-block rounded-lg bg-navy-950/70 p-3 text-slate-200">{data.currentQuestion.codeSnippet}</pre>}
              <ul className="space-y-1">{[...data.currentQuestion.options].sort((a, b) => a.position - b.position).map((o, i) => <li key={o.id} className={cx("rounded-lg px-3 py-1.5 text-sm", o.isCorrect || data.currentQuestion!.type === "ORDERING" ? "bg-emerald-500/15 text-emerald-200" : "bg-white/5 text-slate-300")}>{data.currentQuestion!.type === "ORDERING" && `${i + 1}. `}{o.text}</li>)}</ul>
              {(() => { const k = data.currentQuestion!.answerKey; const txt = k.value !== undefined ? `${k.value}${k.tolerance ? ` ± ${k.tolerance}` : ""}` : k.accepted?.length ? k.accepted.join(" / ") : k.line ? `#${k.line}` : null;
                return txt && <div className="rounded-lg bg-emerald-500/15 px-3 py-1.5 text-sm text-emerald-200">{t("correct")}: <b>{txt}</b></div>; })()}
            </div>
          ) : <p className="mt-2 text-slate-500">—</p>}
          <div className="mt-5 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-white/5 p-3"><div className="text-2xl font-semibold text-white">{answeredNow}/{data.students.length}</div><div className="text-[11px] text-slate-400">{t("answeredCurrent")}</div></div>
            <div className="rounded-xl bg-white/5 p-3"><div className="text-2xl font-semibold text-white">{data.totals.answers}</div><div className="text-[11px] text-slate-400">{t("questionsAnswered")}</div></div>
            <div className="rounded-xl bg-white/5 p-3"><div className="text-2xl font-semibold text-emerald-300">{data.totals.answers ? Math.round((data.totals.correct / data.totals.answers) * 100) : 0}%</div><div className="text-[11px] text-slate-400">{t("accuracy")}</div></div>
          </div>
        </Card>
        <Card className="p-5">
          <div className="mb-3 text-xs uppercase tracking-wide text-slate-400">{t("liveResults")}</div>
          <div className="space-y-1.5">
            {data.students.map((s) => (
              <div key={s.studentId} className="flex items-center gap-3 rounded-xl bg-white/[.03] px-2 py-1.5">
                <AvatarImg avatar={s.avatar} className="size-9" online={online.has(s.studentId)} />
                <div className="min-w-0 flex-1 truncate text-sm text-white">{s.fullName}</div>
                <span className="text-xs tabular-nums text-slate-400">{s.correct}/{s.answered}</span>
                <span className="w-14 text-right text-xs tabular-nums text-amber-300">+{fmt(s.gold)}</span>
                {s.answeredCurrent ? (s.currentCorrect ? <CheckCircle2 className="size-5 text-emerald-400" /> : <XCircle className="size-5 text-rose-400" />) : <Circle className="size-5 text-slate-600" aria-label={t("waiting")} />}
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
