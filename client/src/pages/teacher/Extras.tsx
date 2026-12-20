import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Download, FileText, Maximize2, Plus, Share2, Trash2, X } from "lucide-react";
import { AvatarImg, Badge, Button, Card, ConfirmDialog, Empty, Field, Input, Modal, PageLoader, Select, Textarea, cx, toast } from "../../components/ui";
import { ProjectPanel } from "../../components/LifePanels";
import { useT } from "../../i18n";
import { api, API_URL, tokenStore } from "../../lib/api";
import { GroupPicker, type ClassLite } from "./Courses";
import { LeaderboardTable } from "./Insights";
import { PageHeader, useApi } from "./shared";
import { openPrint } from "./TeacherTools";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

// ─────────────────────────── Homework ───────────────────────────
interface HwRow { id: string; title: string; description: string; dueAt: string | null; maxGold: number; createdAt: string; class: { id: string; name: string; _count: { memberships: number } }; submitted: number; graded: number }
interface HwDetail { id: string; title: string; description: string; maxGold: number; class: { id: string; name: string }; students: { studentId: string; fullName: string; avatar: string; submission: { id: string; text: string; imageUrl: string | null; submittedAt: string; grade: number | null; feedback: string | null; gradedAt: string | null } | null }[] }

export function HomeworkPage() {
  const { t, err } = useT();
  const { data, reload } = useApi<HwRow[]>("/teacher/homework");
  const classes = useApi<ClassLite[]>("/teacher/classes");
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [del, setDel] = useState<HwRow | null>(null);
  if (!data) return <PageLoader />;
  return (
    <div className="animate-in">
      <PageHeader title={t("navHomework")} subtitle={t("homeworkPageHint")} actions={<Button onClick={() => setCreating(true)} data-testid="new-homework"><Plus className="size-4" /> {t("newHomework")}</Button>} />
      {!data.length ? <Empty>{t("noHomeworkTeacher")}</Empty> : (
        <div className="grid gap-3 lg:grid-cols-2">
          {data.map((h) => (
            <Card key={h.id} className="flex flex-col gap-2 p-4">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-white">{h.title}</div>
                  <div className="text-xs text-slate-400">{h.class.name}{h.dueAt && <> · ⏰ {new Date(h.dueAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</>} · 🪙 {h.maxGold}</div>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setDel(h)} aria-label={t("delete")}><Trash2 className="size-4" /></Button>
              </div>
              {h.description && <p className="line-clamp-2 text-sm text-slate-400">{h.description}</p>}
              <div className="mt-auto flex items-center gap-2 pt-2 text-sm">
                <Badge tone="blue">{t("submittedOf", { a: h.submitted, b: h.class._count.memberships })}</Badge>
                {h.submitted - h.graded > 0 && <Badge tone="amber">{t("toGradeN", { n: h.submitted - h.graded })}</Badge>}
                <span className="flex-1" />
                <Button size="sm" onClick={() => setOpen(h.id)} data-testid="open-homework">{t("checkHomework")}</Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      {creating && <HomeworkCreate classes={classes.data ?? []} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); reload(); }} />}
      {open && <HomeworkCheck id={open} onClose={() => { setOpen(null); reload(); }} />}
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} danger title={t("delete")} message={del?.title}
        onConfirm={async () => { try { await api(`/teacher/homework/${del!.id}`, { method: "DELETE" }); reload(); } catch (e) { toast(err(e), "error"); } }} />
    </div>
  );
}

function HomeworkCreate({ classes, onClose, onSaved }: { classes: ClassLite[]; onClose: () => void; onSaved: () => void }) {
  const { t, err } = useT();
  const [f, setF] = useState({ title: "", description: "", due: "", maxGold: 50, classIds: [] as string[] });
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} wide title={t("newHomework")} footer={<><Button variant="secondary" onClick={onClose}>{t("cancel")}</Button><Button loading={busy} disabled={f.title.trim().length < 2 || !f.classIds.length} data-testid="save-homework"
      onClick={async () => { setBusy(true); try { await api("/teacher/homework", { body: { title: f.title, description: f.description, classIds: f.classIds, maxGold: f.maxGold, dueAt: f.due ? new Date(f.due).toISOString() : null } }); toast(t("saved"), "success"); onSaved(); } catch (e) { toast(err(e), "error"); } finally { setBusy(false); } }}>{t("save")}</Button></>}>
      <div className="space-y-3">
        <Field label={t("homeworkTitle")}><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={150} data-testid="homework-title" /></Field>
        <Field label={t("homeworkTask")}><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} className="min-h-28" placeholder={t("homeworkTaskPh")} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("dueAtLabel")}><Input type="datetime-local" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></Field>
          <Field label={t("homeworkGold")}><Input type="number" min={0} max={500} value={f.maxGold} onChange={(e) => setF({ ...f, maxGold: Math.max(0, Math.min(500, Number(e.target.value) || 0)) })} /></Field>
        </div>
        <Field label={t("chooseGroups")}><GroupPicker classes={classes} value={f.classIds} onChange={(classIds) => setF({ ...f, classIds })} /></Field>
      </div>
    </Modal>
  );
}

function HomeworkCheck({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, err } = useT();
  const { data, reload } = useApi<HwDetail>(`/teacher/homework/${id}`);
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [zoom, setZoom] = useState<string | null>(null);
  const grade = async (subId: string, g: number) => {
    try { const r = await api<{ gold: number }>(`/teacher/homework/submissions/${subId}/grade`, { body: { grade: g, feedback: feedback[subId] ?? "" } }); toast(r.gold ? `${t("saved")} · +${r.gold} 🪙` : t("saved"), "success"); reload(); }
    catch (e) { toast(err(e), "error"); }
  };
  return (
    <Modal open onClose={onClose} wide="xl" title={data ? `${data.title} — ${data.class.name}` : t("checkHomework")} footer={<Button variant="secondary" onClick={onClose}>{t("close")}</Button>}>
      {!data ? <PageLoader /> : (
        <div className="space-y-3">
          {data.description && <p className="whitespace-pre-wrap rounded-xl bg-white/5 p-3 text-sm text-slate-300">{data.description}</p>}
          {data.students.map((s) => (
            <div key={s.studentId} className="rounded-xl bg-white/5 p-3 ring-1 ring-white/10">
              <div className="flex items-center gap-2">
                <AvatarImg avatar={s.avatar} className="size-8" />
                <span className="flex-1 font-medium text-white">{s.fullName}</span>
                {!s.submission ? <Badge>{t("notSubmitted")}</Badge> : s.submission.gradedAt ? <Badge tone="green">{t("gradeCol")}: {s.submission.grade}</Badge> : <Badge tone="amber">{t("toGrade")}</Badge>}
              </div>
              {s.submission && (
                <div className="mt-2 space-y-2">
                  {s.submission.text && <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-lg bg-navy-950/70 p-2 text-sm text-slate-200">{s.submission.text}</pre>}
                  {s.submission.imageUrl && <button onClick={() => setZoom(s.submission!.imageUrl)}><img src={s.submission.imageUrl} alt="" className="max-h-48 rounded-lg ring-1 ring-white/10" /></button>}
                  <div className="text-xs text-slate-500">{new Date(s.submission.submittedAt).toLocaleString()}</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input value={feedback[s.submission.id] ?? s.submission.feedback ?? ""} onChange={(e) => setFeedback({ ...feedback, [s.submission!.id]: e.target.value })} placeholder={t("feedbackPh")} className="h-9 min-w-48 flex-1" />
                    {[5, 4, 3, 2].map((g) => (
                      <Button key={g} size="sm" variant={s.submission!.grade === g ? "primary" : "secondary"} onClick={() => grade(s.submission!.id, g)} data-testid={`grade-${g}`}>{g}</Button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
          <p className="text-xs text-slate-500">{t("homeworkGoldRule", { g: data.maxGold })}</p>
        </div>
      )}
      {zoom && <div className="fixed inset-0 z-[60] grid place-items-center bg-black/85 p-4" onClick={() => setZoom(null)}><img src={zoom} alt="" className="max-h-full max-w-full rounded-lg" /><button className="absolute right-4 top-4 text-white"><X /></button></div>}
    </Modal>
  );
}

// ─────────────────────────── Projector mode ───────────────────────────
interface Comp { standings: { id: string; name: string; students: number; correct: number; perStudent: number }[]; lastWinner: { id: string; name: string } | null }

export function Projector() {
  const { t } = useT();
  const [params, setParams] = useSearchParams();
  const classes = useApi<ClassLite[]>("/teacher/classes");
  const classId = params.get("classId") ?? classes.data?.[0]?.id ?? "";
  const [tick, setTick] = useState(0);
  useEffect(() => { const h = setInterval(() => setTick((x) => x + 1), 15_000); return () => clearInterval(h); }, []);
  const lb = useApi<{ rows: { studentId: string; fullName: string; avatar: string; score: number; detail: string | null; rank: number }[] }>(classId ? `/teacher/classes/${classId}/leaderboard?category=EDUCATION&period=week&t=${tick}` : null);
  const comp = useApi<Comp>(`/teacher/competition?t=${tick}`);
  useEffect(() => { document.documentElement.requestFullscreen?.().catch(() => undefined); return () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined); }; }, []);
  return (
    <div className="fixed inset-0 z-50 overflow-auto bg-navy-950 p-6 text-lg" data-testid="projector">
      <div className="mb-6 flex items-center gap-4">
        <h1 className="flex-1 text-3xl font-bold text-white">🏙️ {t("appName")}</h1>
        <Select value={classId} onChange={(e) => setParams({ classId: e.target.value })} className="w-auto min-w-56">{classes.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        <Link to="/teacher"><Button variant="secondary"><X className="size-4" /> {t("close")}</Button></Link>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-3 text-xl font-semibold text-amber-200">🏆 {t("weekTop")}</h2>
          <div className="[&_*]:text-base"><LeaderboardTable data={lb.data ? { rows: lb.data.rows.slice(0, 10) } : null} /></div>
        </Card>
        <Card className="p-5">
          <h2 className="mb-3 text-xl font-semibold text-sky-200">🏁 {t("groupContest")}</h2>
          {comp.data?.lastWinner && <p className="mb-3 text-amber-200">🏆 {t("lastWeekWinner")}: {comp.data.lastWinner.name}</p>}
          <div className="space-y-2">
            {comp.data?.standings.map((g, i) => (
              <div key={g.id} className={cx("flex items-center gap-3 rounded-xl px-4 py-3", g.id === classId ? "bg-accent/20 ring-1 ring-accent/50" : "bg-white/5")}>
                <span className="w-8 text-2xl">{["🥇", "🥈", "🥉"][i] ?? i + 1}</span>
                <span className="flex-1 text-white">{g.name}</span>
                <span className="text-2xl font-bold tabular-nums text-amber-300">{g.perStudent}</span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-sm text-slate-400">{t("groupContestHint")}</p>
        </Card>
        <Card className="p-5 lg:col-span-2">
          {classId && <ProjectPanel url={`/teacher/classes/${classId}/project`} version={tick} />}
        </Card>
      </div>
    </div>
  );
}

export function ProjectorButton() {
  const { t } = useT();
  return <Link to="/teacher/projector"><Button variant="secondary" data-testid="projector-btn"><Maximize2 className="size-4" /> {t("projectorMode")}</Button></Link>;
}

// ─────────────────────────── Report for parents ───────────────────────────
interface Report { student: { fullName: string; className: string; cityLevel: number; streak: number }; period: { days: number; from: string; to: string }; answered: number; correct: number; activeDays: number; tests: { title: string; date: string; answered: number; total: number; percent: number | null; grade: number | null }[]; homework: { title: string; dueAt: string | null; submitted: boolean; grade: number | null }[] }

export function ParentReportButton({ studentId }: { studentId: string }) {
  const { t, err } = useT();
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const load = () => api<Report>(`/teacher/students/${studentId}/report?days=${days}`);
  const text = (r: Report) => {
    const acc = r.answered ? Math.round((r.correct / r.answered) * 100) : 0;
    const tests = r.tests.filter((x) => x.grade !== null).map((x) => `${x.title}: ${x.grade} (${x.percent}%)`).join("; ");
    const missing = [...r.tests.filter((x) => x.grade === null).map((x) => x.title), ...r.homework.filter((h) => !h.submitted).map((h) => h.title)];
    return t("reportText", { name: r.student.fullName, days: r.period.days, answered: r.answered, acc, active: r.activeDays, tests: tests || "—", missing: missing.join(", ") || "—" });
  };
  const print = (r: Report) => {
    const acc = r.answered ? Math.round((r.correct / r.answered) * 100) : 0;
    openPrint(`${t("parentReport")} — ${r.student.fullName}`, `<h1>${esc(t("parentReport"))}: ${esc(r.student.fullName)}</h1>
      <div class="meta">${esc(r.student.className)} · ${new Date(r.period.from).toLocaleDateString()} – ${new Date(r.period.to).toLocaleDateString()}</div>
      <table><tr><td>${esc(t("answeredCol"))}</td><td><b>${r.answered}</b></td></tr><tr><td>${esc(t("accuracy"))}</td><td><b>${acc}%</b> (${r.correct}/${r.answered})</td></tr>
      <tr><td>${esc(t("activeDays"))}</td><td><b>${r.activeDays}</b> / ${r.period.days}</td></tr><tr><td>${esc(t("cityLevelCol"))}</td><td>${r.student.cityLevel}</td></tr></table>
      <h1 style="font-size:14pt;margin-top:16px">${esc(t("navTests"))}</h1>
      <table><tr><th>${esc(t("testTitle"))}</th><th>${esc(t("date"))}</th><th>%</th><th>${esc(t("gradeCol"))}</th></tr>${r.tests.map((x) => `<tr><td>${esc(x.title)}</td><td>${new Date(x.date).toLocaleDateString()}</td><td>${x.percent ?? "—"}</td><td><b>${x.grade ?? esc(t("notTaken"))}</b></td></tr>`).join("") || `<tr><td colspan="4">—</td></tr>`}</table>
      <h1 style="font-size:14pt;margin-top:16px">${esc(t("navHomework"))}</h1>
      <table><tr><th>${esc(t("homeworkTitle"))}</th><th>${esc(t("dueAtLabel"))}</th><th>${esc(t("gradeCol"))}</th></tr>${r.homework.map((h) => `<tr><td>${esc(h.title)}</td><td>${h.dueAt ? new Date(h.dueAt).toLocaleDateString() : "—"}</td><td><b>${h.grade ?? (h.submitted ? esc(t("toGrade")) : esc(t("notSubmitted")))}</b></td></tr>`).join("") || `<tr><td colspan="3">—</td></tr>`}</table>
      <div class="hint">${esc(t("gradeScaleHint"))}: 5 — 86%+, 4 — 71%+, 3 — 51%+</div>`, t);
  };
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)} data-testid="parent-report"><FileText className="size-4" /> {t("parentReport")}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("parentReport")} footer={<>
        <Button variant="secondary" loading={busy} onClick={async () => { setBusy(true); try { const msg = text(await load()); try { await navigator.clipboard.writeText(msg); toast(t("copied"), "success"); } catch { toast(msg, "info"); } } catch (e) { toast(err(e), "error"); } finally { setBusy(false); } }}>{t("copyForMessenger")}</Button>
        <Button loading={busy} onClick={async () => { setBusy(true); try { print(await load()); } catch (e) { toast(err(e), "error"); } finally { setBusy(false); } }}>{t("printNow")}</Button>
      </>}>
        <div className="space-y-3 text-sm text-slate-300">
          <p>{t("parentReportHint")}</p>
          <Field label={t("period")}><Select value={days} onChange={(e) => setDays(Number(e.target.value))} className="max-w-48"><option value={7}>{t("lastNDays", { n: 7 })}</option><option value={30}>{t("lastNDays", { n: 30 })}</option><option value={90}>{t("lastNDays", { n: 90 })}</option></Select></Field>
        </div>
      </Modal>
    </>
  );
}

// ─────────────────────────── Sharing tests ───────────────────────────
export function ShareTestButton({ quizId }: { quizId: string }) {
  const { t, err } = useT();
  const [code, setCode] = useState<string | null>(null);
  return (
    <>
      <Button size="sm" variant="ghost" title={t("shareTest")} aria-label={t("shareTest")} data-testid="share-test" onClick={async () => { try { setCode((await api<{ code: string }>(`/teacher/quizzes/${quizId}/share`, { body: {} })).code); } catch (e) { toast(err(e), "error"); } }}><Share2 className="size-4" /></Button>
      <Modal open={!!code} onClose={() => setCode(null)} title={t("shareTest")} footer={<>
        <Button variant="ghost" className="mr-auto text-rose-300" onClick={async () => { await api(`/teacher/quizzes/${quizId}/share`, { method: "DELETE" }); setCode(null); toast(t("shareStopped"), "success"); }}>{t("stopSharing")}</Button>
        <Button onClick={async () => { try { await navigator.clipboard.writeText(code!); toast(t("copied"), "success"); } catch { /* shown on screen */ } }}>{t("copy")}</Button>
      </>}>
        <div className="space-y-3 text-center">
          <p className="text-sm text-slate-300">{t("shareHint")}</p>
          <div className="rounded-xl bg-white/5 p-4 font-mono text-3xl tracking-widest text-white" data-testid="share-code">{code}</div>
        </div>
      </Modal>
    </>
  );
}

export function ImportByCodeButton({ onDone }: { onDone: () => void }) {
  const { t, err } = useT();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)} data-testid="import-code"><Download className="size-4" /> {t("importByCode")}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("importByCode")} footer={<><Button variant="secondary" onClick={() => setOpen(false)}>{t("cancel")}</Button><Button loading={busy} disabled={code.trim().length < 4}
        onClick={async () => { setBusy(true); try { const r = await api<{ title: string; questions: number }>("/teacher/quizzes/import", { body: { code } }); toast(t("importedTest", { title: r.title, n: r.questions }), "success"); setOpen(false); setCode(""); onDone(); } catch (e) { toast(err(e), "error"); } finally { setBusy(false); } }}>{t("importNow")}</Button></>}>
        <div className="space-y-3">
          <p className="text-sm text-slate-300">{t("importByCodeHint")}</p>
          <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="T-ABC123" className="font-mono text-lg tracking-widest" data-testid="import-code-input" />
        </div>
      </Modal>
    </>
  );
}

// ─────────────────────────── Backup ───────────────────────────
export function BackupCard() {
  const { t, err } = useT();
  const [busy, setBusy] = useState(false);
  return (
    <Card className="p-4">
      <h3 className="mb-1 font-semibold text-white">💾 {t("backupTitle")}</h3>
      <p className="mb-3 text-sm text-slate-400">{t("backupHint")}</p>
      <Button variant="secondary" loading={busy} data-testid="backup" onClick={async () => {
        setBusy(true);
        try {
          const res = await fetch(`${API_URL}/api/teacher/export`, { headers: { Authorization: `Bearer ${tokenStore.get()}` } });
          if (!res.ok) throw new Error(String(res.status));
          const blob = await res.blob();
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob); a.download = `build-your-empire-backup-${new Date().toISOString().slice(0, 10)}.json`;
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        } catch (e) { toast(err(e), "error"); } finally { setBusy(false); }
      }}><Download className="size-4" /> {t("downloadBackup")}</Button>
    </Card>
  );
}

