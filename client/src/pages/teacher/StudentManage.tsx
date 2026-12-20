import { useEffect, useState } from "react";
import { Copy, Eye, KeyRound, Pencil, Trash2, UserPlus } from "lucide-react";
import { AVATARS, LOGIN_RE, NAME_RE, STARTER_HOUSE_IDS, loginProblem, type StudentCardDTO } from "@empire/shared";
import { AvatarImg, Button, ConfirmDialog, Field, Input, Modal, Select, cx, fmt, toast } from "../../components/ui";
import { useT } from "../../i18n";
import { useOpenStudent } from "./shared";
import { api } from "../../lib/api";
import { BulkStudentsButton } from "./TeacherTools";

const USERNAME_RE = LOGIN_RE;

/** Shows freshly created / reset login details once, with copy buttons. */
export function CredentialsModal({ creds, onClose }: { creds: { fullName?: string; username: string | null; password: string } | null; onClose: () => void }) {
  const { t } = useT();
  const copy = async (v: string) => { try { await navigator.clipboard.writeText(v); toast(t("copied"), "success"); } catch { /* clipboard unavailable */ } };
  return (
    <Modal open={!!creds} onClose={onClose} title={t("passwordResetTitle")} footer={<Button onClick={onClose}>{t("close")}</Button>}>
      {creds && (
        <div className="space-y-3">
          {creds.fullName && <div className="text-base font-semibold text-white">{creds.fullName}</div>}
          {[[t("studentLoginInfo"), creds.username ?? "—"], [t("password"), creds.password]].map(([k, v]) => (
            <div key={k} className="flex items-center gap-2 rounded-xl bg-white/5 p-3">
              <div className="min-w-0 flex-1"><div className="text-xs uppercase tracking-wide text-slate-400">{k}</div><div className="truncate font-mono text-xl text-white" data-testid={`cred-${k}`}>{v}</div></div>
              <Button size="sm" variant="secondary" onClick={() => copy(v)} aria-label={t("copy")}><Copy className="size-4" /></Button>
            </div>
          ))}
          <p className="text-sm text-amber-200/90">{t("passwordResetHint")}</p>
        </div>
      )}
    </Modal>
  );
}

/** Edit a student's name, login, password, avatar and class. */
export function StudentEditModal({ student, classes, onClose, onSaved }: { student: StudentCardDTO | null; classes: { id: string; name: string }[]; onClose: () => void; onSaved: (c: StudentCardDTO) => void }) {
  const { t, loc, err } = useT();
  const [f, setF] = useState({ fullName: "", username: "", password: "", avatar: "explorer", classId: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (student) setF({ fullName: student.fullName, username: student.username ?? "", password: "", avatar: student.avatar, classId: student.classId }); }, [student]);
  if (!student) return null;
  const userOk = f.username === "" ? !student.username : USERNAME_RE.test(f.username);
  const passOk = f.password === "" || f.password.length >= 6;
  const save = async () => {
    setBusy(true);
    try {
      const body: Record<string, string> = {};
      if (f.fullName.trim() !== student.fullName) body.fullName = f.fullName.trim();
      if (f.username && f.username !== (student.username ?? "")) body.username = f.username;
      if (f.password) body.password = f.password;
      if (f.avatar !== student.avatar) body.avatar = f.avatar;
      if (f.classId !== student.classId) body.classId = f.classId;
      const card = Object.keys(body).length ? await api<StudentCardDTO>(`/teacher/students/${student.id}`, { method: "PATCH", body }) : student;
      toast(t("saved"), "success");
      onSaved(card);
      onClose();
    } catch (e) { toast(err(e), "error"); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={t("editStudent")} footer={<><Button variant="secondary" onClick={onClose}>{t("cancel")}</Button><Button loading={busy} disabled={f.fullName.trim().length < 2 || !userOk || !passOk} onClick={save} data-testid="save-student">{t("save")}</Button></>}>
      <div className="space-y-4">
        <Field label={t("fullName")}><Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} maxLength={80} /></Field>
        <Field label={t("username")} hint={t("usernameHint")}><Input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.replace(/\s/g, "") })} autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={60} data-testid="edit-username" /></Field>
        <Field label={t("newPassword")} hint={t("passwordHint")}><Input value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" data-testid="edit-password" /></Field>
        {classes.length > 1 && <Field label={t("moveToClass")}><Select value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value })}>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>}
        <Field label={t("stepAvatar")}>
          <div className="grid grid-cols-6 gap-1.5">
            {AVATARS.map((a) => (
              <button key={a.id} type="button" title={loc(a.name)} onClick={() => setF({ ...f, avatar: a.id })} className={cx("rounded-xl p-0.5 ring-2 transition", f.avatar === a.id ? "ring-accent" : "ring-transparent hover:ring-white/20")}>
                <img src={`/assets/thumbs/avatar_${a.id}.png`} alt={loc(a.name)} className="aspect-square w-full rounded-lg bg-white/5" />
              </button>
            ))}
          </div>
        </Field>
      </div>
    </Modal>
  );
}

/** Teacher creates a student account (login + password) in a class. */
export function AddStudentModal({ classId, open, onClose, onCreated }: { classId: string; open: boolean; onClose: () => void; onCreated: (c: StudentCardDTO, password: string) => void }) {
  const { t, loc, err } = useT();
  const [f, setF] = useState({ fullName: "", username: "", password: "", avatar: "explorer", starterHouse: STARTER_HOUSE_IDS[0] as string });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setF({ fullName: "", username: "", password: Math.random().toString(36).slice(2, 10), avatar: "explorer", starterHouse: STARTER_HOUSE_IDS[0] }); }, [open]);
  const [touched, setTouched] = useState(false);
  const nameErr = f.fullName.trim().length < 2 ? t("errNameShort") : !NAME_RE.test(f.fullName.trim()) ? t("errNameChars") : null;
  const lp = loginProblem(f.username);
  const loginErr = lp ? t(`errLogin.${lp}`) : null;
  const passErr = f.password.length < 6 ? t("errPasswordShort") : null;
  const ok = !nameErr && !loginErr && !passErr;
  return (
    <Modal open={open} onClose={onClose} title={t("addStudent")} footer={<><Button variant="secondary" onClick={onClose}>{t("cancel")}</Button><Button loading={busy}
      onClick={async () => { setTouched(true); if (!ok) { toast(nameErr ?? loginErr ?? passErr ?? "", "error"); return; } setBusy(true); try { const c = await api<StudentCardDTO>(`/teacher/classes/${classId}/students`, { body: f }); onCreated(c, f.password); onClose(); } catch (e) { toast(err(e), "error"); } finally { setBusy(false); } }}>{t("create")}</Button></>}>
      <div className="space-y-4">
        <Field label={t("fullName")} error={touched || f.fullName ? nameErr : null}><Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} maxLength={80} autoFocus /></Field>
        <Field label={t("username")} hint={t("usernameHint")} error={touched || f.username ? loginErr : null}><Input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.replace(/\s/g, "") })} autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={60} /></Field>
        <Field label={t("password")} hint={t("passwordHint")} error={passErr}><Input value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("stepAvatar")}><Select value={f.avatar} onChange={(e) => setF({ ...f, avatar: e.target.value })}>{AVATARS.map((a) => <option key={a.id} value={a.id}>{loc(a.name)}</option>)}</Select></Field>
          <Field label={t("stepHouse")}><Select value={f.starterHouse} onChange={(e) => setF({ ...f, starterHouse: e.target.value })}>{STARTER_HOUSE_IDS.map((h) => <option key={h} value={h}>{h.replace(/_/g, " ")}</option>)}</Select></Field>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Student list with management actions. A table on wide screens, stacked rows on phones.
 * Owns the edit / reset-password / delete dialogs.
 */
export function StudentsTable({ students, classes, onChange, onRemove }: { students: StudentCardDTO[]; classes: { id: string; name: string }[]; onChange: (c: StudentCardDTO) => void; onRemove: (id: string) => void }) {
  const { t, err } = useT();
  const open = useOpenStudent();
  const [edit, setEdit] = useState<StudentCardDTO | null>(null);
  const [del, setDel] = useState<StudentCardDTO | null>(null);
  const [creds, setCreds] = useState<{ fullName: string; username: string | null; password: string } | null>(null);
  const reset = async (s: StudentCardDTO) => {
    try { const r = await api<{ password: string; username: string | null }>(`/teacher/students/${s.id}/reset-password`, { method: "POST" }); setCreds({ fullName: s.fullName, ...r }); }
    catch (e) { toast(err(e), "error"); }
  };
  return (
    <>
      <div className="overflow-hidden rounded-2xl border border-white/8 bg-panel/80" data-testid="students-table">
        <div className="hidden grid-cols-[1fr_150px_90px_70px_200px] gap-3 border-b border-white/8 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-400 md:grid">
          <span>{t("fullName")}</span><span>{t("username")}</span><span className="text-right">{t("gold")}</span><span className="text-right">{t("level")}</span><span className="text-right">{t("actions")}</span>
        </div>
        {students.map((s) => (
          <div key={s.id} className="flex flex-wrap items-center gap-3 border-b border-white/5 px-3 py-3 last:border-0 md:grid md:grid-cols-[1fr_150px_90px_70px_200px] md:px-4" data-testid="student-row">
            <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => open(s.id)}>
              <AvatarImg avatar={s.avatar} online={s.online} className="size-10" />
              <span className="min-w-0">
                <span className="block truncate font-medium text-white">{s.fullName}</span>
                <span className="block truncate text-xs text-slate-400 md:hidden">{s.username ? `@${s.username}` : t("noLogin")} · {fmt(s.gold)} {t("gold2")} · {t("level")} {s.level}</span>
              </span>
            </button>
            <span className="hidden truncate font-mono text-sm text-slate-300 md:block">{s.username ?? <span className="text-amber-300/80">{t("noLogin")}</span>}</span>
            <span className="hidden text-right tabular-nums text-amber-200 md:block">{fmt(s.gold)}</span>
            <span className="hidden text-right tabular-nums text-sky-300 md:block">{s.level}</span>
            <span className="flex w-full justify-end gap-1 md:w-auto">
              <Button size="sm" variant="ghost" onClick={() => open(s.id)} aria-label={t("viewCity")} title={t("viewCity")}><Eye className="size-4" /></Button>
              <Button size="sm" variant="secondary" onClick={() => setEdit(s)} aria-label={t("edit")} title={t("edit")} data-testid="row-edit"><Pencil className="size-4" /><span className="md:hidden">{t("edit")}</span></Button>
              <Button size="sm" variant="secondary" onClick={() => reset(s)} aria-label={t("resetPassword")} title={t("resetPassword")} data-testid="row-reset"><KeyRound className="size-4" /></Button>
              <Button size="sm" variant="ghost" className="text-rose-300 hover:text-rose-200" onClick={() => setDel(s)} aria-label={t("delete")} title={t("delete")} data-testid="row-delete"><Trash2 className="size-4" /></Button>
            </span>
          </div>
        ))}
      </div>
      <StudentEditModal student={edit} classes={classes} onClose={() => setEdit(null)} onSaved={onChange} />
      <CredentialsModal creds={creds} onClose={() => setCreds(null)} />
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} danger title={t("removeStudent")} message={t("removeStudentConfirm")} requireText={del?.fullName}
        onConfirm={async () => { try { await api(`/teacher/students/${del!.id}`, { method: "DELETE" }); onRemove(del!.id); toast(t("saved"), "success"); } catch (e) { toast(err(e), "error"); } }} />
    </>
  );
}

export function AddStudentButton({ classId, onCreated }: { classId: string; onCreated: (c: StudentCardDTO) => void }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [creds, setCreds] = useState<{ fullName: string; username: string | null; password: string } | null>(null);
  return (
    <>
      <Button onClick={() => setOpen(true)} data-testid="add-student"><UserPlus className="size-4" /> {t("addStudent")}</Button>
      <BulkStudentsButton classId={classId} />
      <AddStudentModal classId={classId} open={open} onClose={() => setOpen(false)} onCreated={(c, password) => { onCreated(c); setCreds({ fullName: c.fullName, username: c.username, password }); }} />
      <CredentialsModal creds={creds} onClose={() => setCreds(null)} />
    </>
  );
}

export function ViewToggle({ value, onChange }: { value: "cards" | "list"; onChange: (v: "cards" | "list") => void }) {
  const { t } = useT();
  return (
    <div className="inline-flex rounded-xl border border-white/10 bg-white/5 p-0.5">
      {(["list", "cards"] as const).map((v) => (
        <button key={v} onClick={() => onChange(v)} className={cx("rounded-lg px-3 py-1.5 text-sm font-medium", value === v ? "bg-accent text-white" : "text-slate-400 hover:text-white")}>{v === "cards" ? t("viewCards") : t("viewList")}</button>
      ))}
    </div>
  );
}
