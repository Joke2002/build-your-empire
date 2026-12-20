import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Coins, Eye, FlaskConical, KeyRound, Pencil, Star, Trash2, Users } from "lucide-react";
import { EV, type CityDTO, type Localized } from "@empire/shared";
import { BuildingPanel } from "../../components/BuildingPanel";
import { AvatarImg, Badge, Button, Card, ConfirmDialog, Field, Input, Modal, PageLoader, cx, fmt, toast } from "../../components/ui";
import { useT } from "../../i18n";
import { api } from "../../lib/api";
import { getSocket } from "../../lib/socket";
import { useCatalog, useQuality } from "../../store/catalog";
import { CityScene, type CityMode } from "../../three/CityScene";
import { Bar, useApi } from "./shared";
import { CredentialsModal, StudentEditModal } from "./StudentManage";
import { ParentReportButton } from "./Extras";

interface CityView {
  student: { id: string; fullName: string; username: string | null; avatar: string; currentStreak: number; bestStreak: number; lastSeenAt: string | null; online: boolean };
  class: { id: string; name: string; allowTeacherCityEdits: boolean; demolishRefundPercent: number };
  city: CityDTO;
  wallet: { gold: number; researchPoints: number; totalEarned: number };
  education: { totalAnswers: number; correctAnswers: number; accuracy: number | null; byCourse: { course: string | null; color: string | null; total: number; correct: number }[] };
  technologies: { id: string; name: Localized; category: string; unlockedAt: string }[];
  achievements: { id: string; icon: string; title: Localized; unlockedAt: string }[];
  recentTransactions: { id: string; amount: number; type: string; reason: string; createdAt: string }[];
}

/**
 * Teacher → student city. Loads the selected student's own persisted city from PostgreSQL and
 * renders it in 3D (rotate, pan, zoom). Read-only by default; editing only when the class allows it.
 */
export function StudentCity() {
  const { id } = useParams();
  const nav = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const { t, loc, err } = useT();
  const { byId, load, catalog } = useCatalog();
  const quality = useQuality((s) => s.quality);
  const { data, reload, error } = useApi<CityView>(`/teacher/students/${id}/city`);
  const [selected, setSelected] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  const [mode, setMode] = useState<CityMode>({ kind: "view" });
  const [creds, setCreds] = useState<{ fullName: string; username: string | null; password: string } | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const classes = useApi<{ id: string; name: string }[]>("/teacher/classes");
  const [goldOpen, setGoldOpen] = useState(false);
  const [remove, setRemove] = useState(false);
  const [demolish, setDemolish] = useState(false);
  useEffect(() => { load(); }, [load]);

  // Live: refresh when the student builds/earns while the teacher is watching.
  useEffect(() => {
    const s = getSocket();
    if (!s || !id) return;
    const watch = () => s.emit(EV.WATCH_CITY, id);
    watch();
    s.on("connect", watch);
    // Many quick changes by the student → one reload.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = (p: { studentId?: string; id?: string }) => {
      if ((p.studentId ?? p.id) !== id) return;
      clearTimeout(timer);
      timer = setTimeout(() => reload(), 1200);
    };
    s.on(EV.CITY_UPDATED, refresh);
    s.on(EV.STUDENT_UPDATED, refresh);
    return () => { clearTimeout(timer); s.emit(EV.UNWATCH_CITY, id); s.off("connect", watch); s.off(EV.CITY_UPDATED, refresh); s.off(EV.STUDENT_UPDATED, refresh); };
  }, [id, reload]);

  if (error) return <div className="space-y-4"><Button variant="secondary" onClick={() => nav(from ?? "/teacher/students")}><ArrowLeft className="size-4" /> {t("back")}</Button><Card className="p-6 text-rose-200">{err(error)}</Card></div>;
  if (!data || !catalog) return <PageLoader />;

  const b = data.city.buildings.find((x) => x.id === selected);
  const def = b ? byId.get(b.definitionId) : undefined;
  const canEdit = edit;
  // Back goes where the teacher came from (the group page, the students list…), else to the student's group.
  const backTo = from ?? `/teacher/classes/${data.class.id}`;
  const backLabel = backTo.startsWith("/teacher/students") ? t("backToStudents") : backTo.startsWith("/teacher/classes/") ? t("backToClass") : t("back");
  const levelName = catalog.cityLevels.find((l) => l.level === data.city.level)?.name;
  const maxCourse = Math.max(1, ...data.education.byCourse.map((c) => c.total));

  const mutate = async (fn: () => Promise<unknown>) => { try { await fn(); await reload(); } catch (e) { toast(err(e), "error"); } };

  return (
    <div className="animate-in space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="secondary" data-testid="back-to-students" onClick={() => nav(backTo)}><ArrowLeft className="size-4" /> {backLabel}</Button>
        <div className="flex flex-wrap gap-2">
          {id && <ParentReportButton studentId={id} />}
          <div className="inline-flex rounded-xl border border-white/10 bg-white/5 p-0.5" role="group" data-testid="city-mode">
            <button onClick={() => { setEdit(false); setMode({ kind: "view" }); }} className={cx("inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium", !edit ? "bg-accent text-white" : "text-slate-300")}><Eye className="size-4" /> {t("viewMode")}</button>
            <button onClick={() => { setEdit(true); setMode({ kind: "view" }); }} className={cx("inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium", edit ? "bg-amber-400 text-amber-950" : "text-slate-300")} data-testid="city-edit-mode"><Pencil className="size-4" /> {t("editMode")}</button>
          </div>
          <Button variant="secondary" onClick={() => setGoldOpen(true)} aria-label={t("giveGold")}><Coins className="size-4" /> <span className="hidden sm:inline">{t("giveGold")}</span></Button>
          <Button variant="secondary" onClick={() => setEditOpen(true)} data-testid="city-edit-student"><Pencil className="size-4" /> <span className="hidden sm:inline">{t("edit")}</span></Button>
          <Button variant="secondary" onClick={async () => { try { const r = await api<{ password: string; username: string | null }>(`/teacher/students/${id}/reset-password`, { method: "POST" }); setCreds({ fullName: data.student.fullName, ...r }); } catch (e) { toast(err(e), "error"); } }} aria-label={t("resetPassword")}><KeyRound className="size-4" /> <span className="hidden sm:inline">{t("resetPassword")}</span></Button>
          <Button variant="ghost" className="text-rose-300" onClick={() => setRemove(true)} aria-label={t("removeStudent")}><Trash2 className="size-4" /></Button>
        </div>
      </div>

      <Card className="flex flex-wrap items-center gap-4 p-4">
        <AvatarImg avatar={data.student.avatar} online={data.student.online} className="size-16" />
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold text-white" data-testid="city-owner">{data.student.fullName}</h1>
          <div className="text-sm text-slate-400">{data.student.username ? <span className="font-mono text-slate-300">@{data.student.username} · </span> : null}{data.class.name} • {data.city.name} • <span className="text-sky-300">{t("level")} {data.city.level} — {loc(levelName)}</span></div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone="amber"><Coins className="size-3" /> {fmt(data.wallet.gold)}</Badge>
          <Badge tone="violet"><FlaskConical className="size-3" /> {fmt(data.wallet.researchPoints)}</Badge>
          <Badge tone="blue"><Users className="size-3" /> {fmt(data.city.population)}</Badge>
          <Badge tone="green">+{fmt(data.city.incomePerHour)}{t("perHour")}</Badge>
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <div className="relative h-[62dvh] min-h-[420px] overflow-hidden rounded-2xl border border-white/10" data-testid="student-city-canvas">
          <CityScene
            city={data.city}
            defs={byId}
            quality={quality}
            readOnly={!canEdit}
            mode={mode}
            selectedId={selected}
            onSelect={setSelected}
            labels={{ unlockFor: (c) => t("unlockFor", { cost: fmt(c) }) }}
            onMove={(bid, x, z, rotation) => mutate(async () => { await api(`/teacher/students/${id}/buildings/${bid}`, { method: "PATCH", body: { x, z, rotation } }); setMode({ kind: "view" }); })}
          />
          <div className={cx("pointer-events-none absolute left-3 right-3 top-3 w-fit max-w-[calc(100%-1.5rem)] rounded-full px-3 py-1 text-xs font-medium backdrop-blur", canEdit ? "bg-amber-500/85 text-amber-950" : "bg-navy-900/80 text-slate-200")}>{canEdit ? t("editModeHint") : t("inspectMode")}</div>
          {b && def && (
            <div className="absolute bottom-3 left-3 right-3 sm:right-auto">
              <BuildingPanel b={b} def={def} refundPercent={data.class.demolishRefundPercent} readOnly={!canEdit} onClose={() => setSelected(null)}
                onMove={canEdit ? () => setMode({ kind: "move", buildingId: b.id, rotation: b.rotation }) : undefined}
                onRotate={canEdit ? () => mutate(() => api(`/teacher/students/${id}/buildings/${b.id}`, { method: "PATCH", body: { x: b.x, z: b.z, rotation: (b.rotation + 1) % 4 } })) : undefined}
                onDemolish={canEdit ? () => setDemolish(true) : undefined} />
            </div>
          )}
        </div>

        <div className="space-y-4">
          <Card className="p-4">
            <h3 className="text-sm font-semibold text-white">{t("education")}</h3>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-white/5 p-2"><div className="text-lg font-semibold text-white">{data.education.totalAnswers}</div><div className="text-[11px] text-slate-400">{t("questionsAnswered")}</div></div>
              <div className="rounded-xl bg-white/5 p-2"><div className="text-lg font-semibold text-emerald-300">{data.education.correctAnswers}</div><div className="text-[11px] text-slate-400">{t("correctAnswers")}</div></div>
              <div className="rounded-xl bg-white/5 p-2"><div className="text-lg font-semibold text-amber-300">{data.education.accuracy ?? "—"}{data.education.accuracy !== null && "%"}</div><div className="text-[11px] text-slate-400">{t("accuracy")}</div></div>
            </div>
            <div className="mt-4 space-y-2">
              <div className="text-xs uppercase tracking-wide text-slate-500">{t("byCourse")}</div>
              {!data.education.byCourse.length && <div className="text-xs text-slate-500">{t("none")}</div>}
              {data.education.byCourse.map((c) => (
                <div key={c.course ?? "-"} className="grid grid-cols-[110px_1fr_44px] items-center gap-2 text-xs" title={`${c.correct}/${c.total}`}>
                  <span className="truncate text-slate-300">{c.course ?? t("noCourse")}</span><Bar value={c.total} max={maxCourse} /><span className="text-right tabular-nums text-slate-400">{c.correct}/{c.total}</span>
                </div>
              ))}
            </div>
            <div className="mt-3 text-xs text-slate-400">{t("streak")}: {data.student.currentStreak} (max {data.student.bestStreak}) • {t("lastSeen")}: {data.student.lastSeenAt ? new Date(data.student.lastSeenAt).toLocaleString() : t("never")}</div>
          </Card>
          <Card className="p-4">
            <h3 className="text-sm font-semibold text-white">{t("technologies")} ({data.technologies.length})</h3>
            <div className="mt-2 flex flex-wrap gap-1.5">{data.technologies.length ? data.technologies.map((x) => <Badge key={x.id} tone="violet">{loc(x.name)}</Badge>) : <span className="text-sm text-slate-500">{t("none")}</span>}</div>
          </Card>
          <Card className="p-4">
            <h3 className="text-sm font-semibold text-white">{t("achievements")} ({data.achievements.length})</h3>
            <div className="mt-2 flex flex-wrap gap-1.5">{data.achievements.length ? data.achievements.map((a) => <Badge key={a.id} tone="amber">{a.icon} {loc(a.title)}</Badge>) : <span className="text-sm text-slate-500">{t("none")}</span>}</div>
          </Card>
          <Card className="p-4">
            <h3 className="text-sm font-semibold text-white">{t("recentActivity")}</h3>
            <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto text-xs">
              {data.recentTransactions.map((tx) => (
                <li key={tx.id} className="flex justify-between gap-2 border-b border-white/5 py-1">
                  <span className="truncate text-slate-400">{tx.reason}</span>
                  <span className={cx("shrink-0 font-semibold tabular-nums", tx.amount >= 0 ? "text-emerald-300" : "text-rose-300")}>{tx.amount > 0 ? "+" : ""}{fmt(tx.amount)}</span>
                </li>
              ))}
            </ul>
          </Card>
          <div className="flex items-center gap-2 text-xs text-slate-500"><Star className="size-3" /> {data.city.buildings.length} {t("buildings").toLowerCase()} (incl. roads)</div>
        </div>
      </div>

      <CredentialsModal creds={creds} onClose={() => setCreds(null)} />
      {editOpen && <StudentEditModal student={{ id: data.student.id, fullName: data.student.fullName, username: data.student.username, avatar: data.student.avatar, classId: data.class.id, level: data.city.level, gold: data.wallet.gold, buildingCount: 0, techCount: 0, correctCount: 0, online: data.student.online, lastSeenAt: data.student.lastSeenAt }} classes={classes.data ?? []} onClose={() => setEditOpen(false)} onSaved={() => reload()} />}
      <GoldModal open={goldOpen} onClose={() => setGoldOpen(false)} studentId={id!} onDone={reload} />
      <ConfirmDialog open={remove} onClose={() => setRemove(false)} danger title={t("removeStudent")} message={t("removeStudentConfirm")} requireText={data.student.fullName}
        onConfirm={async () => { await api(`/teacher/students/${id}`, { method: "DELETE" }); nav(backTo, { replace: true }); }} />
      <ConfirmDialog open={demolish} onClose={() => setDemolish(false)} danger title={t("demolish")} message={def ? loc(def.name) : ""}
        onConfirm={() => mutate(async () => { await api(`/teacher/students/${id}/buildings/${selected}`, { method: "DELETE" }); setSelected(null); })} />
    </div>
  );
}

function GoldModal({ open, onClose, studentId, onDone }: { open: boolean; onClose: () => void; studentId: string; onDone: () => void }) {
  const { t, err } = useT();
  const [amount, setAmount] = useState("50");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={open} onClose={onClose} title={t("giveGold")} footer={<><Button variant="secondary" onClick={onClose}>{t("cancel")}</Button><Button loading={busy} disabled={!Number(amount) || reason.trim().length < 3}
      onClick={async () => { setBusy(true); try { await api(`/teacher/students/${studentId}/gold`, { body: { amount: Number(amount), reason } }); onDone(); onClose(); } catch (e) { toast(err(e), "error"); } finally { setBusy(false); } }}>{t("confirm")}</Button></>}>
      <div className="space-y-4">
        <Field label={t("amount")} hint="−10000 … 10000"><Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label={t("reason")}><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></Field>
      </div>
    </Modal>
  );
}
