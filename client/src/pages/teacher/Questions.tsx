import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ClipboardList, ImagePlus, Pencil, Plus, Trash2 } from "lucide-react";
import { DIFFICULTIES, QUESTION_TYPES, type Difficulty, type QuestionType } from "@empire/shared";
import { Badge, Button, Card, ConfirmDialog, Empty, Field, Input, Modal, PageLoader, Select, Textarea, cx, toast } from "../../components/ui";
import { useT } from "../../i18n";
import { api, assetUrl } from "../../lib/api";
import { PageHeader, useApi } from "./shared";
import { CourseDot, type CourseRow } from "./Courses";

interface Q {
  id: string; type: QuestionType; courseId?: string | null; course?: { id: string; name: string; color: string } | null; difficulty: Difficulty; prompt: string; codeSnippet: string | null; imageUrl: string | null;
  explanation: string | null; timeLimitSec: number | null; goldReward: number | null;
  answerKey: { value?: number; tolerance?: number; accepted?: string[]; line?: number };
  options: { id: string; text: string; isCorrect: boolean; position: number }[]; _count?: { answers: number };
}

const DIFF_TONE: Record<Difficulty, "green" | "blue" | "amber" | "rose"> = { BEGINNER: "green", INTERMEDIATE: "blue", ADVANCED: "amber", EXPERT: "rose" };

export function QuestionBank() {
  const { t, err } = useT();
  const [filter, setFilter] = useState({ courseId: "", difficulty: "", type: "", search: "" });
  const courses = useApi<CourseRow[]>("/teacher/courses");
  const qs = new URLSearchParams(Object.entries(filter).filter(([, v]) => v)).toString();
  const { data, loading, reload } = useApi<Q[]>(`/teacher/questions?${qs}`);
  const [editing, setEditing] = useState<Partial<Q> | null>(null);
  const [del, setDel] = useState<Q | null>(null);

  return (
    <div className="animate-in">
      <PageHeader title={t("navQuestions")} actions={<>
        <Link to="/teacher/tests"><Button variant="secondary"><ClipboardList className="size-4" /> {t("navTests")}</Button></Link>
        <Button onClick={() => setEditing({ type: "MULTIPLE_CHOICE", courseId: filter.courseId && filter.courseId !== "none" ? filter.courseId : courses.data?.[0]?.id ?? null, difficulty: "BEGINNER", options: [] })}><Plus className="size-4" /> {t("newQuestion")}</Button>
      </>} />

          <div className="mb-4 grid gap-2 sm:grid-cols-4">
            <Input placeholder={t("search")} value={filter.search} onChange={(e) => setFilter({ ...filter, search: e.target.value })} />
            <Select value={filter.courseId} onChange={(e) => setFilter({ ...filter, courseId: e.target.value })}><option value="">{t("allCourses")}</option>{courses.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="none">{t("noCourse")}</option></Select>
            <Select value={filter.difficulty} onChange={(e) => setFilter({ ...filter, difficulty: e.target.value })}><option value="">{t("difficulty")}: {t("all")}</option>{DIFFICULTIES.map((s) => <option key={s} value={s}>{t(`d.${s}`)}</option>)}</Select>
            <Select value={filter.type} onChange={(e) => setFilter({ ...filter, type: e.target.value })}><option value="">{t("type")}: {t("all")}</option>{QUESTION_TYPES.map((s) => <option key={s} value={s}>{t(`qt.${s}`)}</option>)}</Select>
          </div>
          {loading && !data ? <PageLoader /> : !data?.length ? <Empty>{t("noQuestions")}</Empty> : (
            <div className="space-y-2">
              {data.map((q) => (
                <Card key={q.id} className="flex items-start gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap gap-1.5">{q.course && <Badge tone="blue"><CourseDot color={q.course.color} /> {q.course.name}</Badge>}<Badge tone={DIFF_TONE[q.difficulty]}>{t(`d.${q.difficulty}`)}</Badge><Badge>{t(`qt.${q.type}`)}</Badge>{q._count && <Badge tone="slate">{q._count.answers} {t("answersCount")}</Badge>}</div>
                    <div className="mt-2 text-sm text-white">{q.prompt}</div>
                    {q.codeSnippet && <pre className="code-block mt-2 max-h-28 overflow-auto rounded-lg bg-navy-950/70 p-2 text-slate-300">{q.codeSnippet}</pre>}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(q)} aria-label={t("edit")}><Pencil className="size-4" /></Button>
                    <Button size="sm" variant="ghost" onClick={() => setDel(q)} aria-label={t("delete")}><Trash2 className="size-4" /></Button>
                  </div>
                </Card>
              ))}
            </div>
          )}

      {editing && <QuestionEditor q={editing} courses={courses.data ?? []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} danger title={t("delete")} message={del?.prompt}
        onConfirm={async () => { try { await api(`/teacher/questions/${del!.id}`, { method: "DELETE" }); reload(); } catch (e) { toast(err(e), "error"); } }} />
    </div>
  );
}

function QuestionEditor({ q, courses, onClose, onSaved }: { q: Partial<Q>; courses: CourseRow[]; onClose: () => void; onSaved: () => void }) {
  const { t, err } = useT();
  const [f, setF] = useState({
    type: q.type ?? "MULTIPLE_CHOICE", courseId: q.courseId ?? q.course?.id ?? "", difficulty: q.difficulty ?? "BEGINNER", prompt: q.prompt ?? "",
    codeSnippet: q.codeSnippet ?? "", imageUrl: q.imageUrl ?? "", explanation: q.explanation ?? "", timeLimitSec: q.timeLimitSec?.toString() ?? "", goldReward: q.goldReward?.toString() ?? "",
    options: (q.options?.length ? [...q.options].sort((a, b) => a.position - b.position).map((o) => ({ text: o.text, isCorrect: o.isCorrect })) : [{ text: "", isCorrect: true }, { text: "", isCorrect: false }]),
    accepted: (q.answerKey?.accepted ?? []).join("\n"), value: q.answerKey?.value?.toString() ?? "", tolerance: q.answerKey?.tolerance?.toString() ?? "", line: q.answerKey?.line?.toString() ?? "",
  });
  const [busy, setBusy] = useState(false);
  const type = f.type as QuestionType;
  const usesOptions = ["MULTIPLE_CHOICE", "IMAGE", "ORDERING", "TRUE_FALSE"].includes(type);
  const setType = (tp: QuestionType) => setF({ ...f, type: tp, options: tp === "TRUE_FALSE" ? [{ text: t("trueLabel"), isCorrect: true }, { text: t("falseLabel"), isCorrect: false }] : tp === "ORDERING" && f.options.length < 3 ? [...f.options, { text: "", isCorrect: false }] : f.options });
  const codeLines = useMemo(() => f.codeSnippet.split("\n"), [f.codeSnippet]);

  const save = async () => {
    setBusy(true);
    const body = {
      type: f.type, courseId: f.courseId || null, difficulty: f.difficulty, prompt: f.prompt, codeSnippet: f.codeSnippet || null, imageUrl: f.imageUrl || null, explanation: f.explanation || null,
      timeLimitSec: f.timeLimitSec ? Number(f.timeLimitSec) : null, goldReward: f.goldReward ? Number(f.goldReward) : null,
      options: usesOptions ? f.options.filter((o) => o.text.trim()) : [],
      answerKey: type === "NUMERIC" ? { value: Number(f.value), tolerance: f.tolerance ? Number(f.tolerance) : 0 }
        : type === "SHORT_TEXT" || type === "CODE_OUTPUT" ? { accepted: f.accepted.split("\n").map((s) => s.trim()).filter(Boolean) }
        : type === "FIND_ERROR" ? { line: Number(f.line) } : {},
    };
    try {
      await api(q.id ? `/teacher/questions/${q.id}` : "/teacher/questions", { method: q.id ? "PUT" : "POST", body });
      onSaved();
    } catch (e) {
      const d = (e as { details?: { formErrors?: string[] } }).details;
      toast(d?.formErrors?.join(" • ") || err(e), "error");
    } finally { setBusy(false); }
  };

  const upload = async (file: File) => {
    const fd = new FormData(); fd.append("image", file);
    try { const r = await api<{ url: string }>("/teacher/uploads/image", { form: fd }); setF({ ...f, imageUrl: r.url }); } catch (e) { toast(err(e), "error"); }
  };

  return (
    <Modal open onClose={onClose} wide title={q.id ? t("editQuestion") : t("newQuestion")} footer={<><Button variant="secondary" onClick={onClose}>{t("cancel")}</Button><Button loading={busy} onClick={save}>{t("save")}</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t("type")}><Select value={f.type} onChange={(e) => setType(e.target.value as QuestionType)}>{QUESTION_TYPES.map((x) => <option key={x} value={x}>{t(`qt.${x}`)}</option>)}</Select></Field>
          <Field label={t("courseOptional")}><Select value={f.courseId} onChange={(e) => setF({ ...f, courseId: e.target.value })}><option value="">{t("noCourse")}</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <Field label={t("difficulty")}><Select value={f.difficulty} onChange={(e) => setF({ ...f, difficulty: e.target.value as Difficulty })}>{DIFFICULTIES.map((x) => <option key={x} value={x}>{t(`d.${x}`)}</option>)}</Select></Field>
        </div>
        <Field label={t("prompt")}><Textarea value={f.prompt} onChange={(e) => setF({ ...f, prompt: e.target.value })} maxLength={2000} /></Field>
        {(type === "CODE_OUTPUT" || type === "FIND_ERROR") && <Field label={t("code")}><Textarea className="code-block min-h-36" value={f.codeSnippet} onChange={(e) => setF({ ...f, codeSnippet: e.target.value })} spellCheck={false} /></Field>}
        {(type === "IMAGE" || f.imageUrl) && (
          <Field label={t("image")}>
            <div className="flex items-center gap-3">
              {f.imageUrl && <img src={assetUrl(f.imageUrl)} alt="" className="h-20 rounded-lg bg-white/5 object-contain" />}
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-white/8 px-3 py-2 text-sm text-slate-200 hover:bg-white/14"><ImagePlus className="size-4" /> {t("uploadImage")}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} /></label>
            </div>
          </Field>
        )}
        {usesOptions && (
          <Field label={t("options")} hint={type === "ORDERING" ? t("orderingHint") : undefined}>
            <div className="space-y-2">
              {f.options.map((o, i) => (
                <div key={i} className="flex items-center gap-2">
                  {type === "ORDERING" ? <span className="w-6 text-center text-sm text-slate-500">{i + 1}.</span>
                    : <input type="radio" name="correct" checked={o.isCorrect} onChange={() => setF({ ...f, options: f.options.map((x, k) => ({ ...x, isCorrect: k === i })) })} className="size-4 accent-emerald-500" title={t("correct")} />}
                  <Input value={o.text} disabled={type === "TRUE_FALSE"} onChange={(e) => setF({ ...f, options: f.options.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)) })} />
                  {type !== "TRUE_FALSE" && f.options.length > 2 && <Button size="sm" variant="ghost" onClick={() => setF({ ...f, options: f.options.filter((_, k) => k !== i) })}><Trash2 className="size-4" /></Button>}
                </div>
              ))}
              {type !== "TRUE_FALSE" && f.options.length < 8 && <Button size="sm" variant="secondary" onClick={() => setF({ ...f, options: [...f.options, { text: "", isCorrect: false }] })}><Plus className="size-4" /> {t("addOption")}</Button>}
            </div>
          </Field>
        )}
        {type === "NUMERIC" && <div className="grid grid-cols-2 gap-3"><Field label={t("numericAnswer")}><Input type="number" step="any" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></Field><Field label={t("tolerance")}><Input type="number" step="any" min={0} value={f.tolerance} onChange={(e) => setF({ ...f, tolerance: e.target.value })} /></Field></div>}
        {(type === "SHORT_TEXT" || type === "CODE_OUTPUT") && <Field label={t("acceptedAnswers")}><Textarea value={f.accepted} onChange={(e) => setF({ ...f, accepted: e.target.value })} /></Field>}
        {type === "FIND_ERROR" && (
          <Field label={t("errorLine")}>
            <div className="code-block overflow-hidden rounded-xl border border-white/10">
              {codeLines.map((l, i) => <button type="button" key={i} onClick={() => setF({ ...f, line: String(i + 1) })} className={cx("flex w-full gap-3 px-3 py-0.5 text-left", Number(f.line) === i + 1 ? "bg-rose-500/25 text-white" : "text-slate-300 hover:bg-white/5")}><span className="w-5 text-right text-slate-500">{i + 1}</span><span className="whitespace-pre">{l || " "}</span></button>)}
            </div>
          </Field>
        )}
        <Field label={t("explanation")}><Textarea value={f.explanation} onChange={(e) => setF({ ...f, explanation: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("timeLimit")}><Input type="number" min={5} max={600} value={f.timeLimitSec} onChange={(e) => setF({ ...f, timeLimitSec: e.target.value })} /></Field>
          <Field label={t("goldReward")}><Input type="number" min={0} max={1000} value={f.goldReward} onChange={(e) => setF({ ...f, goldReward: e.target.value })} /></Field>
        </div>
      </div>
    </Modal>
  );
}
