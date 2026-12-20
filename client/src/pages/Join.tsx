import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Check, Coins } from "lucide-react";
import { AVATARS, NAME_RE, STARTER_HOUSE_IDS, loginProblem } from "@empire/shared";
import { Button, Card, Field, Input, cx, toast } from "../components/ui";
import { useT } from "../i18n";
import { api } from "../lib/api";
import { useAuth, type SessionUser } from "../store/auth";
import { useCatalog } from "../store/catalog";
import { ModelViewer } from "../three/ModelViewer";
import { Shell } from "./Public";

const STEPS = ["stepJoin", "stepInfo", "stepAvatar", "stepHouse", "stepCity"] as const;

/** Student onboarding: code/QR → name + PIN → avatar → starter house → personal city. */
export function Join() {
  const { t, loc, err } = useT();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const login = useAuth((s) => s.login);
  const { catalog, byId, load } = useCatalog();
  const [step, setStep] = useState(0);
  const [code, setCode] = useState((params.get("code") ?? "").toUpperCase());
  const [cls, setCls] = useState<{ className: string; teacherName: string } | null>(null);
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [avatar, setAvatar] = useState<string>("explorer");
  const [house, setHouse] = useState<string>(STARTER_HOUSE_IDS[0]);
  const [cityName, setCityName] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { load().catch(() => {}); }, [load]);
  const lookup = async (c = code) => {
    if (c.length !== 6) return;
    setBusy(true);
    try {
      const r = await api<{ className: string; teacherName: string; joinOpen: boolean }>(`/auth/join/${c}`);
      if (!r.joinOpen) throw { code: "JOIN_CLOSED" };
      setCls(r);
      setStep(1);
    } catch (e) {
      toast(err(e), "error");
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { if (params.get("code")?.length === 6) lookup(params.get("code")!.toUpperCase()); /* eslint-disable-next-line */ }, []);

  const create = async () => {
    setBusy(true);
    try {
      const r = await api<{ token: string; user: SessionUser }>("/auth/student/join", { body: { code, fullName: fullName.trim(), username: username.trim(), password, avatar, starterHouse: house, cityName: cityName.trim() || undefined } });
      login(r.token, r.user);
      nav("/play");
    } catch (e) {
      toast(err(e), "error");
      if (["NAME_TAKEN", "USERNAME_TAKEN", "VALIDATION_ERROR"].includes((e as { code?: string }).code ?? "")) setStep(1);
    } finally {
      setBusy(false);
    }
  };

  const nameErr = fullName.trim().length < 2 ? t("errNameShort") : !NAME_RE.test(fullName.trim()) ? t("errNameChars") : null;
  const lp = loginProblem(username);
  const loginErr = lp ? t(`errLogin.${lp}`) : null;
  const passErr = password.length < 6 ? t("errPasswordShort") : password !== password2 ? t("passwordsDontMatch") : null;
  const [tried, setTried] = useState(false);

  return (
    <Shell>
      <div className="mx-auto max-w-3xl">
        <div className="mb-4 flex items-center justify-between text-sm sm:hidden">
          <span className="font-semibold text-white">{t(STEPS[step])}</span><span className="text-slate-400">{step + 1} / {STEPS.length}</span>
        </div>
        <div className="mb-6 h-1.5 overflow-hidden rounded-full bg-white/10 sm:hidden"><div className="h-full rounded-full bg-accent transition-all" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} /></div>
        <ol className="mb-6 hidden items-center gap-2 overflow-x-auto pb-1 sm:flex">
          {STEPS.map((s, i) => (
            <li key={s} className="flex items-center gap-2">
              <span className={cx("flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold", i < step ? "bg-emerald-500 text-white" : i === step ? "bg-accent text-white" : "bg-white/8 text-slate-400")}>{i < step ? <Check className="size-4" /> : i + 1}</span>
              <span className={cx("whitespace-nowrap text-sm", i === step ? "text-white" : "text-slate-500")}>{t(s)}</span>
              {i < STEPS.length - 1 && <span className="mx-1 h-px w-6 bg-white/10" />}
            </li>
          ))}
        </ol>

        <Card className="p-6 animate-in" key={step}>
          {step === 0 && (
            <div className="space-y-5">
              <p className="text-slate-300">{t("enterCode")}</p>
              <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6))} placeholder="ABC123" className="h-16 text-center font-mono text-3xl uppercase tracking-[.5em]" autoFocus onKeyDown={(e) => e.key === "Enter" && lookup()} />
              <Button size="lg" className="w-full" disabled={code.length !== 6} loading={busy} onClick={() => lookup()}>{t("next")}</Button>
              <p className="text-center text-sm text-slate-400">{t("haveAccountLogin")} <Link to="/login" className="text-accent hover:underline">{t("signIn")}</Link></p>
            </div>
          )}

          {step === 1 && cls && (
            <div className="space-y-5">
              <div className="rounded-xl bg-emerald-500/10 p-4 ring-1 ring-emerald-400/20">
                <div className="text-xs uppercase tracking-wide text-emerald-300">{t("classFound")}</div>
                <div className="mt-1 text-lg font-semibold text-white">{cls.className}</div>
                <div className="text-sm text-slate-400">{t("teacher")}: {cls.teacherName}</div>
              </div>
              <Field label={t("fullName")} error={tried || fullName ? nameErr : null}><Input value={fullName} onChange={(e) => setFullName(e.target.value)} autoFocus autoComplete="name" maxLength={80} /></Field>
              <Field label={t("username")} hint={t("usernameHint")} error={tried || username ? loginErr : null}><Input value={username} onChange={(e) => setUsername(e.target.value.replace(/\s/g, ""))} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={60} data-testid="join-username" /></Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("password")} hint={t("passwordHint")} error={tried || password ? (password.length < 6 ? t("errPasswordShort") : null) : null}><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" data-testid="join-password" /></Field>
                <Field label={t("passwordRepeat")} hint={password2 && password !== password2 ? t("passwordsDontMatch") : undefined}><Input type="password" value={password2} onChange={(e) => setPassword2(e.target.value)} autoComplete="new-password" data-testid="join-password2" /></Field>
              </div>
              <div className="flex justify-between"><Button variant="ghost" onClick={() => setStep(0)}>{t("back")}</Button><Button onClick={() => { setTried(true); const e = nameErr ?? loginErr ?? passErr; if (e) { toast(e, "error"); return; } setStep(2); }} data-testid="join-next">{t("next")}</Button></div>
              <p className="text-center text-sm text-slate-400">{t("haveAccountLogin")} <Link to="/login" className="text-accent hover:underline">{t("signIn")}</Link></p>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <h2 className="text-lg font-semibold text-white">{t("chooseAvatar")}</h2>
              <div className="grid gap-5 md:grid-cols-[260px_1fr]">
                <ModelViewer url={`/assets/avatars/${avatar}.glb`} className="h-72 rounded-2xl bg-gradient-to-b from-sky-400/15 to-indigo-500/10 ring-1 ring-white/10" camera={[0, 1.1, 3.4]} target={0.85} />
                <div className="grid grid-cols-3 gap-3 self-start">
                  {AVATARS.map((a) => (
                    <button key={a.id} onClick={() => setAvatar(a.id)} className={cx("rounded-2xl p-2 text-center ring-2 transition", avatar === a.id ? "bg-accent/15 ring-accent" : "bg-white/5 ring-transparent hover:bg-white/10")}>
                      <img src={`/assets/thumbs/avatar_${a.id}.png`} alt="" className="mx-auto aspect-square w-full rounded-xl object-cover" />
                      <div className="mt-1.5 truncate text-xs font-medium text-slate-200">{loc(a.name)}</div>
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex justify-between"><Button variant="ghost" onClick={() => setStep(1)}>{t("back")}</Button><Button onClick={() => setStep(3)}>{t("next")}</Button></div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <h2 className="text-lg font-semibold text-white">{t("chooseHouse")}</h2>
              <div className="grid gap-5 md:grid-cols-[1fr_1fr]">
                <ModelViewer url={`/assets/buildings/${house}.glb`} className="h-72 rounded-2xl bg-gradient-to-b from-emerald-400/10 to-sky-500/10 ring-1 ring-white/10" camera={[5, 5, 7]} target={0.8} />
                <div className="grid grid-cols-2 gap-3 self-start">
                  {STARTER_HOUSE_IDS.map((id) => (
                    <button key={id} onClick={() => setHouse(id)} className={cx("rounded-2xl p-2 text-left ring-2 transition", house === id ? "bg-accent/15 ring-accent" : "bg-white/5 ring-transparent hover:bg-white/10")}>
                      <img src={`/assets/thumbs/${id}.png`} alt="" className="aspect-square w-full object-contain" />
                      <div className="mt-1 truncate text-sm font-medium text-slate-100">{catalog ? loc(byId.get(id)?.name) : id}</div>
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex justify-between"><Button variant="ghost" onClick={() => setStep(2)}>{t("back")}</Button><Button onClick={() => setStep(4)}>{t("next")}</Button></div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-5">
              <div className="flex items-center gap-4">
                <img src={`/assets/thumbs/avatar_${avatar}.png`} className="size-20 rounded-2xl bg-white/5" alt="" />
                <div>
                  <div className="text-lg font-semibold text-white">{fullName}</div>
                  <div className="text-sm text-slate-400">{cls?.className} · {t("username")}: <b className="text-slate-200">{username}</b></div>
                  <div className="mt-1 inline-flex items-center gap-1.5 text-sm font-medium text-amber-300"><Coins className="size-4" /> {t("startingGold")}</div>
                </div>
              </div>
              <Field label={t("cityName")}><Input value={cityName} placeholder={fullName.split(" ")[0]} onChange={(e) => setCityName(e.target.value)} maxLength={40} /></Field>
              <div className="flex justify-between"><Button variant="ghost" onClick={() => setStep(3)}>{t("back")}</Button><Button variant="gold" size="lg" loading={busy} onClick={create}>{busy ? t("creatingCity") : t("createCity")}</Button></div>
            </div>
          )}
        </Card>
      </div>
    </Shell>
  );
}
