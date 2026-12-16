import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Play, QrCode, RefreshCw, Settings2, Square, Trash2, Users } from "lucide-react";
import { DIFFICULTIES, type EconomyConfig, type StudentCardDTO } from "@empire/shared";
import { Badge, Button, Card, ConfirmDialog, Empty, Field, Input, Modal, PageLoader, Textarea, cx, toast } from "../../components/ui";
import { useT } from "../../i18n";
import { api } from "../../lib/api";
import { PageHeader, StudentCard, useApi, useLiveStudents } from "./shared";
import { AddStudentButton, StudentsTable, ViewToggle } from "./StudentManage";

interface ClassRow { id: string; name: string; description: string; accessCode: string; studentCount: number; online: number; joinOpen: boolean; activeSession: unknown; activeLesson: { id: string; title: string } | null }

export function Classes() {
  const { t, err } = useT();
  const nav = useNavigate();
  const { data, loading } = useApi<ClassRow[]>("/teacher/classes");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", description: "" });
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      const c = await api<{ id: string }>("/teacher/classes", { body: form });
      nav(`/teacher/classes/${c.id}`);
    } catch (e) { toast(err(e), "error"); } finally { setBusy(false); }
  };
  if (loading) return <PageLoader />;
  return (
    <div className="animate-in">
      <PageHeader title={t("navClasses")} actions={<Button onClick={() => setOpen(true)}>{t("newClass")}</Button>} />
      {!data?.length ? <Empty>{t("noStudentsYet")}</Empty> : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.map((c) => (
            <Link key={c.id} to={`/teacher/classes/${c.id}`}>
              <Card className="h-full p-5 transition hover:-translate-y-0.5 hover:border-accent/40">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1"><div className="text-lg font-semibold text-white">{c.name}</div><div className="mt-0.5 line-clamp-2 text-sm text-slate-400">{c.description}</div></div>
                  <span className="shrink-0 rounded-lg bg-white/5 px-2.5 py-1 font-mono text-sm tracking-widest text-sky-200">{c.accessCode}</span>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Badge><Users className="size-3" /> {c.studentCount}</Badge>
                  <Badge tone="green">{c.online} {t("online")}</Badge>
                  {c.activeSession ? <Badge tone="blue">{t("sessionActive")}</Badge> : null}
                  {c.activeLesson && <Badge tone="amber">{c.activeLesson.title}</Badge>}
                  {!c.joinOpen && <Badge tone="rose">{t("joinClosed")}</Badge>}
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={t("newClass")} footer={<><Button variant="secondary" onClick={() => setOpen(false)}>{t("cancel")}</Button><Button loading={busy} disabled={!form.name.trim()} onClick={create}>{t("create")}</Button></>}>
        <div className="space-y-4">
          <Field label={t("className")}><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus maxLength={80} /></Field>
          <Field label={t("description")}><Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={500} /></Field>
        </div>
      </Modal>
    </div>
  );
}

interface ClassDetailData { id: string; name: string; description: string; accessCode: string; joinOpen: boolean; allowTeacherCityEdits: boolean; economy: EconomyConfig; joinUrl: string; activeSession: { id: string; startedAt: string } | null; activeLesson: { id: string; title: string; status: string } | null; students: StudentCardDTO[] }

export function ClassDetail() {
  const { id } = useParams();
  const { t, err } = useT();
  const nav = useNavigate();
  const { data, setData, reload } = useApi<ClassDetailData>(`/teacher/classes/${id}`);
  const [qr, setQr] = useState<{ dataUrl: string; url: string } | null>(null);
  const [settings, setSettings] = useState(false);
  const [del, setDel] = useState(false);
  const ids = useMemo(() => (id ? [id] : []), [id]);
  const [students, setStudents] = useLiveStudents(ids, data?.students, (ev) => { if (ev.startsWith("lesson:")) reload(); });
  const [view, setView] = useState<"cards" | "list">(() => (localStorage.getItem("bye.studentsView") as "cards" | "list") ?? "cards");
  const allClasses = useApi<{ id: string; name: string }[]>("/teacher/classes");
  if (!data) return <PageLoader />;

  const act = async (fn: () => Promise<unknown>) => { try { await fn(); await reload(); } catch (e) { toast(err(e), "error"); } };
  return (
    <div className="animate-in">
      <PageHeader
        title={data.name}
        subtitle={data.description}
        actions={<>
          <Button variant="secondary" onClick={() => setSettings(true)}><Settings2 className="size-4" /> {t("navSettings")}</Button>
          <Button variant="danger" onClick={() => setDel(true)}><Trash2 className="size-4" /> {t("deleteClass")}</Button>
        </>}
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-5">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-400">{t("accessCode")}</div>
          <div className="mt-2 font-mono text-4xl font-semibold tracking-[.3em] text-white" data-testid="access-code">{data.accessCode}</div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={async () => setQr(await api(`/teacher/classes/${id}/qr`))}><QrCode className="size-4" /> {t("showQr")}</Button>
            <Button variant="secondary" onClick={() => act(() => api(`/teacher/classes/${id}/regenerate-code`, { method: "POST" }))}><RefreshCw className="size-4" /> {t("regenerateCode")}</Button>
          </div>
          <label className="mt-4 flex items-center gap-2 text-sm text-slate-300">
            <input type="checkbox" checked={data.joinOpen} onChange={(e) => act(() => api(`/teacher/classes/${id}`, { method: "PATCH", body: { joinOpen: e.target.checked } }))} className="size-4 accent-accent" />
            {data.joinOpen ? t("joinOpen") : t("joinClosed")}
          </label>
        </Card>
        <Card className="p-5">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-400">{t("sessionActive")}</div>
          <div className="mt-2 flex items-center gap-2">{data.activeSession ? <Badge tone="green">{t("sessionActive")}</Badge> : <Badge>{t("status.ENDED")}</Badge>}</div>
          <div className="mt-4">
            {data.activeSession
              ? <Button variant="secondary" onClick={() => act(() => api(`/teacher/classes/${id}/sessions/end`, { method: "POST" }))}><Square className="size-4" /> {t("endSession")}</Button>
              : <Button onClick={() => act(() => api(`/teacher/classes/${id}/sessions/start`, { method: "POST" }))}><Play className="size-4" /> {t("startSession")}</Button>}
          </div>
          {data.activeLesson && <Link to={`/teacher/lessons/${data.activeLesson.id}`} className="mt-3 block text-sm text-accent hover:underline">{data.activeLesson.title} ({t(`status.${data.activeLesson.status}`)}) →</Link>}
        </Card>
        <Card className="p-5">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-400">{t("students")}</div>
          <div className="mt-2 text-4xl font-semibold text-white">{students.length}</div>
          <div className="mt-1 text-sm text-emerald-300">{students.filter((s) => s.online).length} {t("online").toLowerCase()}</div>
          <Link to={`/teacher/lessons?classId=${id}`}><Button className="mt-4" variant="secondary">{t("newLesson")}</Button></Link>
        </Card>
      </div>

      <div className="mb-3 mt-8 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">{t("students")} ({students.length})</h2>
        <div className="flex flex-wrap gap-2">
          <ViewToggle value={view} onChange={(v) => { localStorage.setItem("bye.studentsView", v); setView(v); }} />
          <AddStudentButton classId={data.id} onCreated={(c) => setStudents((cs) => [...cs.filter((x) => x.id !== c.id), c])} />
        </div>
      </div>
      {!students.length ? <Empty>{t("noStudents")}</Empty> : view === "list" ? (
        <StudentsTable students={students} classes={allClasses.data ?? []} onChange={(c) => setStudents((cs) => (c.classId === data.id ? cs.map((x) => (x.id === c.id ? c : x)) : cs.filter((x) => x.id !== c.id)))} onRemove={(id) => setStudents((cs) => cs.filter((x) => x.id !== id))} />
      ) : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{students.map((s) => <StudentCard key={s.id} s={s} />)}</div>}

      <Modal open={!!qr} onClose={() => setQr(null)} title={`${t("scanToJoin")} — ${data.name}`} wide>
        {qr && (
          <div className="flex flex-col items-center gap-4 py-2 text-center">
            <img src={qr.dataUrl} alt="QR" className="w-full max-w-sm rounded-2xl bg-white p-3" />
            <div className="font-mono text-5xl font-semibold tracking-[.35em] text-white">{data.accessCode}</div>
            <div className="text-sm text-slate-400">{t("orOpen")} <span className="text-sky-300">{qr.url.replace(/\?.*/, "")}</span></div>
          </div>
        )}
      </Modal>
      <ClassSettings open={settings} onClose={() => setSettings(false)} data={data} onSaved={(d) => setData({ ...data, ...d })} />
      <ConfirmDialog open={del} onClose={() => setDel(false)} danger title={t("deleteClass")} message={t("deleteClassConfirm")} requireText={data.name}
        onConfirm={async (typed) => { try { await api(`/teacher/classes/${id}`, { method: "DELETE", body: { confirmName: typed } }); nav("/teacher/classes"); } catch (e) { toast(err(e), "error"); } }} />
    </div>
  );
}

function ClassSettings({ open, onClose, data, onSaved }: { open: boolean; onClose: () => void; data: ClassDetailData; onSaved: (d: Partial<ClassDetailData>) => void }) {
  const { t, err } = useT();
  const [form, setForm] = useState({ name: data.name, description: data.description, allowTeacherCityEdits: data.allowTeacherCityEdits, economy: data.economy });
  const [busy, setBusy] = useState(false);
  const e = form.economy;
  const setE = (patch: Partial<EconomyConfig>) => setForm({ ...form, economy: { ...e, ...patch } });
  const num = (v: string) => (v === "" ? 0 : Number(v));
  const save = async () => {
    setBusy(true);
    try {
      const r = await api<Partial<ClassDetailData>>(`/teacher/classes/${data.id}`, { method: "PATCH", body: form });
      onSaved(r);
      toast(t("saved"), "success");
      onClose();
    } catch (x) { toast(err(x), "error"); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} wide title={t("navSettings")} footer={<><Button variant="secondary" onClick={onClose}>{t("cancel")}</Button><Button loading={busy} onClick={save}>{t("save")}</Button></>}>
      <div className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("className")}><Input value={form.name} onChange={(x) => setForm({ ...form, name: x.target.value })} /></Field>
          <Field label={t("description")}><Input value={form.description} onChange={(x) => setForm({ ...form, description: x.target.value })} /></Field>
        </div>
        <label className={cx("flex items-start gap-3 rounded-xl p-3 ring-1", form.allowTeacherCityEdits ? "bg-amber-400/10 ring-amber-300/30" : "bg-white/5 ring-white/10")}>
          <input type="checkbox" className="mt-1 size-4 accent-accent" checked={form.allowTeacherCityEdits} onChange={(x) => setForm({ ...form, allowTeacherCityEdits: x.target.checked })} />
          <span><span className="block text-sm font-medium text-white">{t("allowTeacherEdits")}</span><span className="text-xs text-slate-400">{t("allowTeacherEditsHint")}</span></span>
        </label>
        <div>
          <h3 className="mb-3 text-sm font-semibold text-white">{t("economy")} — {t("rewards")}</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {DIFFICULTIES.map((d) => <Field key={d} label={t(`d.${d}`)}><Input type="number" min={0} max={1000} value={e.rewards[d]} onChange={(x) => setE({ rewards: { ...e.rewards, [d]: num(x.target.value) } })} /></Field>)}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label={t("streakBonus")}><Input type="number" min={0} value={e.streakBonus} onChange={(x) => setE({ streakBonus: num(x.target.value) })} /></Field>
          <Field label={t("missionReward")}><Input type="number" min={0} value={e.missionReward} onChange={(x) => setE({ missionReward: num(x.target.value) })} /></Field>
          <Field label={t("startingGoldLabel")}><Input type="number" min={0} value={e.startingGold} onChange={(x) => setE({ startingGold: num(x.target.value) })} /></Field>
          <Field label={t("passiveIncome")}><Input type="number" min={0} max={5} step={0.1} value={e.passiveIncomeMultiplier} onChange={(x) => setE({ passiveIncomeMultiplier: num(x.target.value) })} /></Field>
          <Field label={t("passiveCap")}><Input type="number" min={0} max={72} value={e.passiveIncomeCapHours} onChange={(x) => setE({ passiveIncomeCapHours: num(x.target.value) })} /></Field>
          <Field label={t("refundPercent")}><Input type="number" min={0} max={100} value={e.demolishRefundPercent} onChange={(x) => setE({ demolishRefundPercent: num(x.target.value) })} /></Field>
        </div>
      </div>
    </Modal>
  );
}
