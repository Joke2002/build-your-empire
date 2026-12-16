import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Building2, GraduationCap, LogIn, Sparkles, Users } from "lucide-react";
import { Button, Card, Field, Input, LanguageSwitcher, toast } from "../components/ui";
import { useT } from "../i18n";
import { api } from "../lib/api";
import { useAuth, type SessionUser } from "../store/auth";

export function Shell({ children }: { children: ReactNode }) {
  const { t } = useT();
  return (
    <div className="min-h-full">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <Link to="/" className="flex items-center gap-2.5 font-semibold text-white">
          <img src="/favicon.svg" alt="" className="size-9" />
          <span className="text-lg tracking-tight">{t("appName")}</span>
        </Link>
        <LanguageSwitcher />
      </header>
      <main className="mx-auto max-w-6xl px-5 pb-16">{children}</main>
    </div>
  );
}

export function Landing() {
  const { t } = useT();
  const { user } = useAuth();
  return (
    <Shell>
      <section className="grid items-center gap-10 py-8 lg:grid-cols-[1.1fr_1fr] lg:py-16">
        <div className="animate-in">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-medium text-sky-200"><Sparkles className="size-3.5" /> {t("tagline")}</span>
          <h1 className="mt-5 text-4xl font-semibold leading-tight tracking-tight text-white sm:text-5xl">{t("appName")}</h1>
          <p className="mt-4 max-w-xl text-lg text-slate-300">{t("landingStudent")}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            {user ? (
              <Link to={user.role === "TEACHER" ? "/teacher" : "/play"}><Button size="lg">{user.fullName} →</Button></Link>
            ) : (
              <>
                <Link to="/login"><Button size="lg"><LogIn className="size-5" /> {t("signIn")}</Button></Link>
                <Link to="/join"><Button size="lg" variant="gold"><Users className="size-5" /> {t("registerStudent")}</Button></Link>
              </>
            )}
          </div>
        </div>
        <div className="relative animate-in">
          <div className="absolute -inset-6 rounded-[2rem] bg-gradient-to-tr from-accent/25 via-violet-500/15 to-transparent blur-2xl" />
          <div className="relative grid grid-cols-3 gap-3">
            {["skyscraper_residence", "university", "ai_research_center", "modern_house", "sports_stadium", "renewable_energy_center"].map((id, i) => (
              <Card key={id} className={i % 2 ? "translate-y-6 p-2" : "p-2"}>
                <img src={`/assets/thumbs/${id}.png`} alt="" className="aspect-square w-full object-contain" draggable={false} />
              </Card>
            ))}
          </div>
        </div>
      </section>
      <section className="mt-10 grid gap-4 md:grid-cols-2">
        <Card className="p-6">
          <GraduationCap className="size-7 text-sky-300" />
          <h2 className="mt-3 text-lg font-semibold text-white">{t("iAmTeacher")}</h2>
          <p className="mt-1 text-sm text-slate-400">{t("landingTeacher")}</p>
          <div className="mt-5 flex gap-2">
            <Link to="/login"><Button>{t("signIn")}</Button></Link>
            <Link to="/teacher/register"><Button variant="secondary">{t("registerTeacher")}</Button></Link>
          </div>
        </Card>
        <Card className="p-6">
          <Building2 className="size-7 text-amber-300" />
          <h2 className="mt-3 text-lg font-semibold text-white">{t("iAmStudent")}</h2>
          <p className="mt-1 text-sm text-slate-400">{t("landingStudent")}</p>
          <div className="mt-5 flex gap-2">
            <Link to="/login"><Button>{t("signIn")}</Button></Link>
            <Link to="/join"><Button variant="gold">{t("registerStudent")}</Button></Link>
          </div>
        </Card>
      </section>
    </Shell>
  );
}

export function TeacherAuth({ mode }: { mode: "login" | "register" }) {
  const { t, err, lang } = useT();
  const nav = useNavigate();
  const login = useAuth((s) => s.login);
  const [form, setForm] = useState({ email: "", password: "", fullName: "" });
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ token: string; user: SessionUser }>(`/auth/teacher/${mode}`, { body: mode === "login" ? { email: form.email, password: form.password } : { ...form, language: lang } });
      login(r.token, r.user);
      nav("/teacher");
    } catch (e) {
      toast(err(e), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Shell>
      <Card className="mx-auto mt-8 max-w-md p-7 animate-in">
        <h1 className="text-xl font-semibold text-white">{mode === "login" ? t("teacherLogin") : t("teacherRegister")}</h1>
        <form onSubmit={submit} className="mt-6 space-y-4">
          {mode === "register" && <Field label={t("fullName")}><Input required minLength={2} value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} autoComplete="name" /></Field>}
          <Field label={t("email")}><Input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="email" /></Field>
          <Field label={t("password")}><Input type="password" required minLength={mode === "register" ? 8 : 1} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete={mode === "login" ? "current-password" : "new-password"} /></Field>
          <Button type="submit" className="w-full" size="lg" loading={busy}>{mode === "login" ? t("signIn") : t("signUp")}</Button>
        </form>
        <p className="mt-5 text-center text-sm text-slate-400">
          {t("haveAccount")} <Link className="text-accent hover:underline" to="/login">{t("signIn")}</Link>
        </p>
      </Card>
    </Shell>
  );
}

/** One sign-in page for everyone: students use their login, teachers their email. */
export function Login() {
  const { t, err } = useT();
  const nav = useNavigate();
  const login = useAuth((s) => s.login);
  const [form, setForm] = useState({ login: "", password: "" });
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ token: string; user: SessionUser }>("/auth/login", { body: { login: form.login.trim(), password: form.password } });
      login(r.token, r.user);
      nav(r.user.role === "TEACHER" ? "/teacher" : "/play");
    } catch (e) {
      toast(err(e), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Shell>
      <Card className="mx-auto mt-4 max-w-md p-6 animate-in sm:mt-8 sm:p-7">
        <h1 className="text-xl font-semibold text-white">{t("loginTitle")}</h1>
        <form onSubmit={submit} className="mt-6 space-y-4">
          <Field label={t("loginField")} hint={t("loginFieldHint")}>
            <Input required value={form.login} onChange={(e) => setForm({ ...form, login: e.target.value })} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} data-testid="login-field" />
          </Field>
          <Field label={t("password")}>
            <Input type="password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="current-password" data-testid="password-field" />
          </Field>
          <Button type="submit" className="w-full" size="lg" loading={busy}>{t("signIn")}</Button>
        </form>
        <div className="mt-6 grid gap-2 border-t border-white/8 pt-5 text-sm">
          <div className="flex items-center justify-between gap-2"><span className="text-slate-400">{t("noAccountStudent")}</span><Link to="/join"><Button size="sm" variant="gold">{t("registerStudent")}</Button></Link></div>
          <div className="flex items-center justify-between gap-2"><span className="text-slate-400">{t("noAccountTeacher")}</span><Link to="/teacher/register"><Button size="sm" variant="secondary">{t("registerTeacher")}</Button></Link></div>
        </div>
      </Card>
    </Shell>
  );
}
