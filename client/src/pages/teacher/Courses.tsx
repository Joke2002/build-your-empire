import { useState } from "react";
import { Link } from "react-router-dom";
import { BookMarked, ClipboardList, Pencil, Plus, Trash2, Users } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, Empty, Field, Input, Modal, PageLoader, Textarea, cx, toast } from "../../components/ui";
import { useT } from "../../i18n";
import { api } from "../../lib/api";
import { PageHeader, useApi } from "./shared";

export interface CourseRow { id: string; name: string; description: string; color: string; classes: { id: string; name: string }[]; questionCount: number; quizCount: number }
export interface ClassLite { id: string; name: string }

export const COURSE_COLORS = ["#4f8cff", "#22c55e", "#f59e0b", "#ef4444", "#a855f7", "#06b6d4", "#ec4899", "#84cc16"];

export function CourseDot({ color, className }: { color?: string | null; className?: string }) {
  return <span className={cx("inline-block size-2.5 shrink-0 rounded-full", className)} style={{ background: color ?? "#64748b" }} />;
}

/** Checkbox list of the teacher's groups; groups of the chosen course are listed first. */
export function GroupPicker({ classes, value, onChange, preferred }: { classes: ClassLite[]; value: string[]; onChange: (ids: string[]) => void; preferred?: string[] }) {
  const { t } = useT();
  if (!classes.length) return <div className="rounded-xl bg-white/5 p-3 text-sm text-slate-400">{t("noGroupsYet")} <Link to="/teacher/classes" className="text-accent hover:underline">{t("navClasses")} →</Link></div>;
  const pref = preferred ? classes.filter((c) => preferred.includes(c.id)) : [];
  const rest = preferred ? classes.filter((c) => !preferred.includes(c.id)) : classes;
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const item = (c: ClassLite) => (
    <label key={c.id} className={cx("flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm ring-1 transition", value.includes(c.id) ? "bg-accent/15 text-white ring-accent/40" : "bg-white/5 text-slate-200 ring-white/10 hover:bg-white/8")}>
      <input type="checkbox" checked={value.includes(c.id)} onChange={() => toggle(c.id)} className="size-4 accent-accent" />
      <Users className="size-4 text-slate-400" /> <span className="min-w-0 flex-1 truncate">{c.name}</span>
    </label>
  );
  return (
    <div className="space-y-2">
      {pref.length > 0 && <><div className="text-xs font-medium uppercase tracking-wide text-slate-500">{t("groupsOfCourse")}</div><div className="grid gap-2 sm:grid-cols-2">{pref.map(item)}</div></>}
      {rest.length > 0 && <>{pref.length > 0 && <div className="pt-1 text-xs font-medium uppercase tracking-wide text-slate-500">{t("otherGroups")}</div>}<div className="grid gap-2 sm:grid-cols-2">{rest.map(item)}</div></>}
    </div>
  );
}

/** "Нагрузка": the subjects the teacher teaches and the groups they are taught in. */
export function Courses() {
  const { t, err } = useT();
  const { data, loading, reload } = useApi<CourseRow[]>("/teacher/courses");
  const classes = useApi<ClassLite[]>("/teacher/classes");
  const [edit, setEdit] = useState<Partial<CourseRow> | null>(null);
  const [del, setDel] = useState<CourseRow | null>(null);
  if (loading && !data) return <PageLoader />;
  return (
    <div className="animate-in">
      <PageHeader title={t("coursesTitle")} subtitle={t("coursesHint")} actions={<Button onClick={() => setEdit({ color: COURSE_COLORS[(data?.length ?? 0) % COURSE_COLORS.length], classes: [] })} data-testid="new-course"><Plus className="size-4" /> {t("newCourse")}</Button>} />
      {!data?.length ? <Empty>{t("noCourses")}</Empty> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.map((c) => (
            <Card key={c.id} className="flex flex-col p-4" data-testid="course-card">
              <div className="flex items-start gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl" style={{ background: `${c.color}26`, color: c.color }}><BookMarked className="size-5" /></div>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-white">{c.name}</div>
                  {c.description && <div className="mt-0.5 line-clamp-2 text-sm text-slate-400">{c.description}</div>}
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setEdit(c)} aria-label={t("edit")}><Pencil className="size-4" /></Button>
                  <Button size="sm" variant="ghost" onClick={() => setDel(c)} aria-label={t("delete")}><Trash2 className="size-4" /></Button>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {c.classes.length ? c.classes.map((g) => <Badge key={g.id} tone="blue"><Users className="size-3" /> {g.name}</Badge>) : <span className="text-xs text-slate-500">{t("notGiven")}</span>}
              </div>
              <div className="mt-auto flex items-center gap-3 pt-4 text-xs text-slate-400">
                <span>{t("questionsN", { n: c.questionCount })}</span><span>•</span>
                <Link to={`/teacher/tests?courseId=${c.id}`} className="inline-flex items-center gap-1 text-accent hover:underline"><ClipboardList className="size-3.5" /> {t("testsN", { n: c.quizCount })}</Link>
              </div>
            </Card>
          ))}
        </div>
      )}
      {edit && <CourseModal course={edit} classes={classes.data ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} danger title={t("deleteCourse")} message={<><b>{del?.name}</b><br />{t("deleteCourseConfirm")}</>}
        onConfirm={async () => { try { await api(`/teacher/courses/${del!.id}`, { method: "DELETE" }); reload(); } catch (e) { toast(err(e), "error"); } }} />
    </div>
  );
}

export function CourseModal({ course, classes, onClose, onSaved }: { course: Partial<CourseRow>; classes: ClassLite[]; onClose: () => void; onSaved: (c: { id: string }) => void }) {
  const { t, err } = useT();
  const [f, setF] = useState({ name: course.name ?? "", description: course.description ?? "", color: course.color ?? COURSE_COLORS[0], classIds: (course.classes ?? []).map((c) => c.id) });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api<{ id: string }>(course.id ? `/teacher/courses/${course.id}` : "/teacher/courses", { method: course.id ? "PUT" : "POST", body: f });
      toast(t("saved"), "success");
      onSaved(r);
    } catch (e) { toast(err(e), "error"); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} wide title={course.id ? t("editCourse") : t("newCourse")} footer={<><Button variant="secondary" onClick={onClose}>{t("cancel")}</Button><Button loading={busy} disabled={f.name.trim().length < 2} onClick={save} data-testid="save-course">{t("save")}</Button></>}>
      <div className="space-y-4">
        <Field label={t("courseName")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={t("courseNamePlaceholder")} maxLength={100} autoFocus data-testid="course-name" /></Field>
        <Field label={t("description")}><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={500} className="min-h-16" /></Field>
        <Field label={t("color")}>
          <div className="flex flex-wrap gap-2">{COURSE_COLORS.map((c) => <button key={c} type="button" onClick={() => setF({ ...f, color: c })} aria-label={c} className={cx("size-8 rounded-full ring-2 transition", f.color === c ? "ring-white" : "ring-transparent hover:ring-white/40")} style={{ background: c }} />)}</div>
        </Field>
        <Field label={t("courseGroups")}><GroupPicker classes={classes} value={f.classIds} onChange={(classIds) => setF({ ...f, classIds })} /></Field>
      </div>
    </Modal>
  );
}
