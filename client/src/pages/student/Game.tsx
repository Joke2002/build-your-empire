import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen, Building2, Check, ChevronDown, Coins, Construction, Cpu, FlaskConical, Landmark, LogOut, Menu as MenuIcon, Package, RotateCw,
  Settings, Smile, Sparkles, Target, Trees, Trophy, Users, Volume2, VolumeX, X,
} from "lucide-react";
import {
  BUILDING_CATEGORIES, DECORATION_IDS, EV, ROAD_IDS, cityHappiness, demolishRefund, type AnswerResult, type BuildingCategory, type BuildingDefinitionDTO,
  type CityDTO, type Localized, type PublicQuestion, type TerritoryDTO,
} from "@empire/shared";
import { BuildingPanel } from "../../components/BuildingPanel";
import { ChangePasswordButton } from "../../components/ChangePassword";
import { QuestionCard } from "../../components/QuestionCard";
import { EventBanner, ProjectPanel, ServicesList, type CityEventView } from "../../components/LifePanels";
import { SocialPanel, VisitCity } from "../../components/SocialPanel";
import { InstallAppButton } from "../../components/InstallApp";
import { TechTree, type TechNode } from "../../components/TechTree";
import { AvatarImg, Badge, Button, ConfirmDialog, LanguageSwitcher, Modal, PageLoader, Select, cx, fmt, toast } from "../../components/ui";
import { translate, useLang, useT } from "../../i18n";
const translateNow = (k: string, v?: Record<string, string | number>) => translate(useLang.getState().lang, k, v);
import { api, ApiError } from "../../lib/api";
import { QueuedOffline, flushQueue, queuedCount, sendAnswer } from "../../lib/offline";
import { getSocket } from "../../lib/socket";
import { useAuth } from "../../store/auth";
import { setSoundEnabled, soundPref } from "../../audio/sound";
import { currentSeason, useAtmosPrefs, useCatalog, useQuality } from "../../store/catalog";
import { CityScene, type CityMode } from "../../three/CityScene";
import { LeaderboardTable, LB_CATEGORIES } from "../teacher/Insights";

interface Mission { id: string; type: "DAILY" | "SPECIAL"; title: Localized; description: Localized; target: number; progress: number; completed: boolean; reward: number }
interface LessonView { lesson: { id: string; title: string; status: string; round: number; mode: string }; question: PublicQuestion | null; answered: boolean; deadline: string | null }
interface GameState {
  profile: { id: string; fullName: string; avatar: string; currentStreak: number; bestStreak: number; className?: string };
  wallet: { gold: number; researchPoints: number; totalEarned: number };
  city: CityDTO;
  unlockedTechs: string[];
  missions: Mission[];
  achievements: { id: string; icon: string; title: Localized; unlockedAt: string }[];
  lesson: LessonView | null;
  economy: { demolishRefundPercent: number };
  stats: { correctAnswers: number; buildings: number; population: number; techs: number; totalEarned: number };
  event: CityEventView | null;
  progress?: { levelUp?: { from: number; to: number }; missionsCompleted: { id: string; reward: number }[]; achievements: string[] };
}

type Tool = "build" | "decor" | "infra" | "tech" | "inventory" | null;
const TOOL_FILTER: Record<Exclude<Tool, null | "inventory">, (d: BuildingDefinitionDTO) => boolean> = {
  build: (d) => !ROAD_IDS.includes(d.id) && !DECORATION_IDS.includes(d.id),
  decor: (d) => DECORATION_IDS.includes(d.id) || d.id === "small_park" || d.id === "playground",
  infra: (d) => d.category === "PUBLIC" || (d.category === "TRANSPORT" && !ROAD_IDS.includes(d.id)),
  tech: (d) => !!d.requiredTech || d.category === "FUTURISTIC",
};

export default function Game() {
  const { t, loc, err } = useT();
  const logout = useAuth((s) => s.logout);
  const { catalog, byId, load } = useCatalog();
  const { quality, setQuality } = useQuality();
  const [state, setState] = useState<GameState | null>(null);
  const [mode, setMode] = useState<CityMode>({ kind: "view" });
  const [selected, setSelected] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>(null);
  const [category, setCategory] = useState<BuildingCategory | "ALL">("ALL");
  const [panel, setPanel] = useState<"questions" | "tech" | "missions" | "leaderboard" | "menu" | "project" | "social" | null>(null);
  const [visiting, setVisiting] = useState<string | null>(null);
  // Weak internet: show it, keep answers on the device and send them when the connection returns.
  const [offline, setOffline] = useState(typeof navigator !== "undefined" && !navigator.onLine);
  const [queued, setQueued] = useState(() => queuedCount());
  useEffect(() => {
    const onQueue = () => setQueued(queuedCount());
    const goOnline = () => { setOffline(false); flushQueue().then((n) => { if (n) { toast(t("queuedSent", { n }), "success"); refresh(); } }); };
    const goOffline = () => setOffline(true);
    window.addEventListener("bye:queue", onQueue); window.addEventListener("online", goOnline); window.addEventListener("offline", goOffline);
    if (navigator.onLine) goOnline();
    return () => { window.removeEventListener("bye:queue", onQueue); window.removeEventListener("online", goOnline); window.removeEventListener("offline", goOffline); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const atmos = useAtmosPrefs();
  // City sounds: on by default; browsers only allow audio after the first tap/click.
  const [sound, setSoundState] = useState(() => soundPref.get());
  const setSound = (on: boolean) => { setSoundState(on); soundPref.set(on); setSoundEnabled(on); };
  useEffect(() => {
    if (!sound) return;
    const start = () => setSoundEnabled(true);
    window.addEventListener("pointerdown", start, { once: true });
    window.addEventListener("keydown", start, { once: true });
    return () => { window.removeEventListener("pointerdown", start); window.removeEventListener("keydown", start); };
  }, [sound]);
  useEffect(() => () => setSoundEnabled(false), []);
  const [projectVersion, setProjectVersion] = useState(0);
  const [landmark, setLandmark] = useState<string | null>(null);
  useEffect(() => { api<{ asset: string }>("/play/project").then((p) => setLandmark(p.asset)).catch(() => {}); }, [projectVersion]);
  const [busy, setBusy] = useState(false);
  const [territory, setTerritory] = useState<TerritoryDTO | null>(null);
  const [demolish, setDemolish] = useState(false);
  const [floaters, setFloaters] = useState<{ id: number; text: string }[]>([]);
  const confirmRef = useRef<(() => void) | null>(null);
  const [candidate, setCandidate] = useState<{ valid: boolean } | null>(null);
  const touch = useMemo(() => matchMedia("(pointer: coarse)").matches, []);
  const [questionsOpen, setQuestionsOpen] = useState(() => window.innerWidth >= 640);
  const [testsVersion, setTestsVersion] = useState(0);
  // Reminder: a test that is due within a day and not finished yet (once per test per session).
  const [dueSoon, setDueSoon] = useState(false);
  useEffect(() => {
    const check = () => api<StudentTest[]>("/play/tests").then((l) => {
      const soon = l.filter((x) => !x.done && !x.expired && x.dueAt && new Date(x.dueAt).getTime() - Date.now() < 24 * 3600_000);
      setDueSoon(soon.length > 0);
      for (const x of soon) {
        const k = `bye.reminded.${x.id}`;
        try { if (sessionStorage.getItem(k)) continue; sessionStorage.setItem(k, "1"); } catch { /* private mode */ }
        toast(t("dueSoonToast", { test: x.title, d: new Date(x.dueAt!).toLocaleString([], { dateStyle: "short", timeStyle: "short" }) }), "gold");
      }
    }).catch(() => { /* offline: try again later */ });
    check();
    const h = setInterval(check, 10 * 60_000);
    return () => clearInterval(h);
  }, [testsVersion, t]);

  const apply = useCallback((s: GameState) => {
    setState((prev) => {
      if (prev && s.wallet.gold > prev.wallet.gold) {
        const id = Date.now();
        setFloaters((f) => [...f.slice(-2), { id, text: `+${fmt(s.wallet.gold - prev.wallet.gold)}` }]);
        setTimeout(() => setFloaters((f) => f.filter((x) => x.id !== id)), 1500);
      }
      return s;
    });
    if (s.progress?.levelUp) toast(`🏙️ ${t("levelUp")} → ${s.progress.levelUp.to}`, "gold");
  }, [t]);
  const refresh = useCallback(async () => { try { apply(await api<GameState>("/play/state")); } catch (e) { toast(err(e), "error"); } }, [apply, err]);

  useEffect(() => { load(); refresh(); }, [load, refresh]);

  // Real-time: wallet, lesson flow, missions, achievements and changes made on another device.
  useEffect(() => {
    const s = getSocket();
    if (!s) return;
    const onWallet = (w: GameState["wallet"]) => setState((st) => (st ? { ...st, wallet: w } : st));
    const onLesson = () => api<LessonView | null>("/play/lesson").then((l) => { setState((st) => (st ? { ...st, lesson: l } : st)); if (l?.question && !l.answered) { setPanel(null); setQuestionsOpen(true); } }).catch(() => {});
    const onMission = (m: { id: string; reward: number }) => toast(`🎯 ${t("missionDone")} +${m.reward}`, "gold");
    const onAch = (a: { id: string }) => { const def = catalog?.achievements.find((x) => x.id === a.id); toast(`${def?.icon ?? "🏆"} ${t("achievementUnlocked")}: ${def ? loc(def.title) : a.id}`, "gold"); };
    // Own changes already arrive in the HTTP response; reload only when the teacher edited the city.
    const onCity = (p?: { by?: string }) => { if (p?.by === "teacher") refresh(); };
    s.on(EV.WALLET_UPDATED, onWallet);
    for (const ev of [EV.LESSON_STARTED, EV.LESSON_PAUSED, EV.LESSON_RESUMED, EV.LESSON_ENDED, EV.QUESTION_PUBLISHED]) s.on(ev, onLesson);
    s.on(EV.MISSION_COMPLETED, onMission);
    s.on(EV.ACHIEVEMENT_UNLOCKED, onAch);
    s.on(EV.CITY_UPDATED, onCity);
    const onTests = () => setTestsVersion((v) => v + 1);
    s.on(EV.TESTS_CHANGED, onTests);
    const onReact = (r: { from: string; emoji: string }) => toast(`${r.emoji} ${t("reactedToCity", { name: r.from })}`, "gold");
    const onTrade = (r: { by: string }) => toast(`🤝 ${t("tradeAccepted", { name: r.by })}`, "gold");
    const onHw = (r?: { graded?: boolean; title?: string; grade?: number }) => { if (r?.graded) toast(`📘 ${r.title}: ${t("gradeCol")} ${r.grade}`, "gold"); else toast(`📘 ${t("newHomework")}`, "info"); };
    s.on(EV.CITY_REACTION, onReact); s.on(EV.TRADE_DONE, onTrade); s.on(EV.HOMEWORK_CHANGED, onHw);
    let projTimer: ReturnType<typeof setTimeout> | undefined;
    const onProject = () => { clearTimeout(projTimer); projTimer = setTimeout(() => setProjectVersion((v) => v + 1), 2000); };
    const onStage = (p: { title?: Localized; bonus?: number }) => { toast(t("projectStageToast", { s: loc(p.title), g: p.bonus ?? 0 }), "gold"); setProjectVersion((v) => v + 1); };
    const onEvent = () => refresh();
    s.on(EV.PROJECT_UPDATED, onProject);
    s.on(EV.PROJECT_STAGE, onStage);
    s.on(EV.CITY_EVENT, onEvent);
    s.on("connect", onLesson);
    return () => {
      s.off(EV.WALLET_UPDATED, onWallet);
      for (const ev of [EV.LESSON_STARTED, EV.LESSON_PAUSED, EV.LESSON_RESUMED, EV.LESSON_ENDED, EV.QUESTION_PUBLISHED]) s.off(ev, onLesson);
      s.off(EV.MISSION_COMPLETED, onMission); s.off(EV.ACHIEVEMENT_UNLOCKED, onAch); s.off(EV.CITY_UPDATED, onCity); s.off(EV.TESTS_CHANGED, onTests); s.off(EV.CITY_REACTION, onReact); s.off(EV.TRADE_DONE, onTrade); s.off(EV.HOMEWORK_CHANGED, onHw); s.off(EV.PROJECT_UPDATED, onProject); s.off(EV.PROJECT_STAGE, onStage); s.off(EV.CITY_EVENT, onEvent); clearTimeout(projTimer); s.off("connect", onLesson);
    };
  }, [catalog, loc, refresh, t]);

  // Keyboard: R rotates, Esc cancels.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === "INPUT" || (e.target as HTMLElement).tagName === "TEXTAREA") return;
      if (e.key === "Escape") { setMode({ kind: "view" }); setSelected(null); }
      if (e.key.toLowerCase() === "r") setMode((m) => (m.kind === "place" || m.kind === "move" ? { ...m, rotation: (m.rotation + 1) % 4 } : m));
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // City actions run one after another (fast taps are queued, not fired in parallel), so the
  // server never has to juggle many simultaneous changes of the same city.
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const pendingRef = useRef(0);
  const mutate = (fn: () => Promise<GameState>, ok?: string): Promise<boolean> => {
    if (pendingRef.current >= 6) { toast(t("err.TOO_MANY_PENDING_ACTIONS"), "error"); return Promise.resolve(false); }
    pendingRef.current++;
    setBusy(true);
    const run = queueRef.current.then(async () => {
      try { const s = await fn(); apply(s); if (ok) toast(ok, "success"); return true; }
      catch (e) { toast(err(e), "error"); if (e instanceof ApiError && e.status === 409) refresh(); return false; }
      finally { pendingRef.current--; if (pendingRef.current === 0) setBusy(false); }
    });
    queueRef.current = run;
    return run;
  };

  if (!state || !catalog) return <div className="h-dvh"><PageLoader /></div>;

  const city = state.city;
  const levelRule = (lvl: number) => catalog.cityLevels.find((l) => l.level === lvl);
  const lockReason = (d: BuildingDefinitionDTO): string | null => {
    if (city.level < d.minCityLevel) return t("requiresLevel", { level: d.minCityLevel });
    if (d.requiredTech && !state.unlockedTechs.includes(d.requiredTech)) return t("requiresTech", { tech: d.requiredTech.replace(/_\d$/, "").replace(/_/g, " ") });
    return null;
  };
  const sel = city.buildings.find((b) => b.id === selected);
  const homes = cityHappiness(city.buildings, byId).homes;
  const selDef = sel ? byId.get(sel.definitionId) : undefined;
  const liveQ = state.lesson?.lesson.status === "RUNNING" && state.lesson.question && !state.lesson.answered;
  const next = levelRule(city.level + 1);

  return (
    <div className="fixed inset-0 overflow-hidden bg-navy-950 select-none">
      <div className="absolute inset-0" data-testid="city-canvas">
        {!visiting && <CityScene
          city={city} defs={byId} quality={quality} mode={mode} selectedId={selected}
          dayNight={atmos.dayNight} season={currentSeason(atmos.season)} landmark={landmark} weather={atmos.weather} cityEvent={state.event?.kind ?? null}
          onSelect={(id) => { setSelected(id); if (id) setTool(null); }}
          labels={{ unlockFor: (c) => t("unlockFor", { cost: fmt(c) }) }}
          onTerritory={setTerritory}
          confirmRef={confirmRef}
          onCandidate={setCandidate}
          onPlace={async (x, z, rotation) => {
            if (mode.kind !== "place") return;
            const def = byId.get(mode.defId)!;
            const ok = await mutate(() => api("/play/city/buildings", { body: { definitionId: mode.defId, x, z, rotation, idempotencyKey: crypto.randomUUID() } }), `${loc(def.name)} — ${t("placed")}`);
            if (ok && state.wallet.gold - def.price < def.price) setMode({ kind: "view" }); // stay in place mode while affordable
          }}
          onRoads={(tiles) => mutate(() => api("/play/city/roads", { body: { tiles } }))}
          onMove={async (id, x, z, rotation) => { if (await mutate(() => api(`/play/city/buildings/${id}`, { method: "PATCH", body: { x, z, rotation } }))) setMode({ kind: "view" }); }}
        />}
      </div>

      {(offline || queued > 0) && (
        <div className="pointer-events-none absolute inset-x-0 top-16 z-20 flex justify-center sm:top-20" data-testid="offline-banner">
          <div className="rounded-full bg-amber-500/90 px-3 py-1 text-xs font-medium text-navy-950 shadow">{offline ? `📡 ${t("offlineNow")}` : ""}{queued > 0 ? ` ${t("queuedN", { n: queued })}` : ""}</div>
        </div>
      )}
      {/* ───── Top resource bar ───── */}
      <header className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2 sm:p-3">
        <div className="hud-panel pointer-events-auto flex items-center gap-2.5 rounded-2xl p-1 sm:p-1.5 sm:pr-3">
          <AvatarImg avatar={state.profile.avatar} className="size-9 sm:size-11" />
          <div className="hidden leading-tight sm:block">
            <div className="max-w-[9rem] truncate text-sm font-semibold text-white sm:max-w-none">{city.name}</div>
            <button className="text-xs text-sky-300 hover:underline" onClick={() => setPanel("missions")}>{t("level")} {city.level} · {loc(levelRule(city.level)?.name)}</button>
          </div>
        </div>
        <div className="hud-panel pointer-events-auto relative flex items-center gap-1 rounded-2xl p-1 text-sm font-semibold sm:p-1.5">
          <button className="rounded-xl px-2 py-1.5 text-xs text-sky-300 sm:hidden" onClick={() => setPanel("missions")} aria-label={t("nextLevel")}>Lv {city.level}</button>
          <span className="flex items-center gap-1.5 rounded-xl bg-amber-400/10 px-2.5 py-1.5 text-amber-200" data-testid="gold-balance"><Coins className="size-4" /> {fmt(state.wallet.gold)}</span>
          <span className="hidden items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-violet-200 sm:flex"><FlaskConical className="size-4" /> {fmt(state.wallet.researchPoints)}</span>
          <span className="hidden items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-sky-200 md:flex"><Users className="size-4" /> {fmt(city.population)}</span>
          <span className="hidden rounded-xl px-2.5 py-1.5 text-emerald-300 md:block">+{fmt(city.incomePerHour)}{t("perHour")}</span>
          <span className={cx("flex items-center gap-1 rounded-xl px-2 py-1.5", city.happiness >= 70 ? "text-emerald-300" : city.happiness >= 40 ? "text-amber-300" : "text-rose-300")} title={`${t("happiness")}: ${city.happiness}% — ${t("happinessHint")}`} data-testid="happiness">
            <Smile className="size-4" /> <span className="hidden sm:inline">{city.happiness}%</span>
          </span>
          {floaters.map((f) => <span key={f.id} className="animate-float-up pointer-events-none absolute -bottom-6 left-4 text-base font-bold text-amber-300">{f.text}</span>)}
        </div>
        <div className="hud-panel pointer-events-auto flex gap-0.5 rounded-2xl p-1 sm:gap-1 sm:p-1.5">
          <HudBtn icon={<BookOpen />} label={t("questions")} active={questionsOpen} onClick={() => setQuestionsOpen(!questionsOpen)} dot={!!liveQ || dueSoon} />
          <HudBtn icon={<FlaskConical />} label={t("techTree")} onClick={() => setPanel("tech")} />
          <HudBtn icon={<Target />} label={t("missions")} onClick={() => setPanel("missions")} dot={state.missions.some((m) => !m.completed && m.progress > 0)} />
          <HudBtn icon={<Landmark />} label={t("projectTitle")} onClick={() => setPanel("project")} />
          <HudBtn icon={<Users />} label={t("myClassTitle")} onClick={() => setPanel("social")} />
          <HudBtn icon={<Trophy />} label={t("leaderboard")} onClick={() => setPanel("leaderboard")} className="hidden sm:flex" />
          <HudBtn icon={sound ? <Volume2 /> : <VolumeX />} label={sound ? t("soundsMute") : t("soundsUnmute")} onClick={() => setSound(!sound)} />
          <HudBtn icon={<MenuIcon />} label={t("menu")} onClick={() => setPanel("menu")} />
        </div>
      </header>
      {state.event && (
        <div className="pointer-events-none absolute inset-x-2 top-[4.25rem] z-[5] flex justify-center sm:top-[4.75rem]">
          <EventBanner event={state.event} onGo={() => { setPanel(null); setQuestionsOpen(true); }} />
        </div>
      )}

      {/* ───── Question panel (collapsible) ───── */}
      {questionsOpen && (
        <aside className="hud-panel absolute right-2 top-[4.5rem] z-10 flex max-h-[calc(100dvh-10.5rem)] w-[calc(100%-1rem)] flex-col rounded-2xl sm:right-3 sm:w-96 animate-in" data-testid="question-panel">
          <div className="flex items-center justify-between border-b border-white/8 px-4 py-2.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">{state.lesson ? <><span className="size-2 animate-pulse rounded-full bg-rose-400" /> {t("lessonLive")}: {state.lesson.lesson.title}</> : <><Sparkles className="size-4 text-amber-300" /> {t("questions")}</>}</div>
            <button onClick={() => setQuestionsOpen(false)} className="rounded-lg p-1 text-slate-400 hover:bg-white/10" aria-label={t("close")}><ChevronDown className="size-4" /></button>
          </div>
          <div className="overflow-y-auto p-4"><QuestionsPanel state={state} onState={(f) => setState((s) => (s ? f(s) : s))} onAnswered={refresh} testsVersion={testsVersion} /></div>
        </aside>
      )}

      {/* ───── Mode hint ───── */}
      {mode.kind !== "view" && (
        <div className="hud-panel absolute bottom-[5.5rem] left-1/2 z-20 flex w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-2 rounded-2xl py-1.5 pl-4 pr-1.5 text-sm text-slate-200 animate-in sm:w-auto sm:max-w-[calc(100%-1rem)] sm:rounded-full">
          <span className="flex-1 text-xs leading-snug sm:text-sm">{mode.kind === "road" ? t("roadHint") : touch ? (mode.kind === "move" ? t("moveTapHint") : t("tapHint")) : mode.kind === "move" ? t("moveHint") : t("placeHint")}</span>
          {(mode.kind === "place" || mode.kind === "move") && <Button size="sm" variant="secondary" aria-label={t("rotate")} onClick={() => setMode({ ...mode, rotation: (mode.rotation + 1) % 4 })}><RotateCw className="size-4" /></Button>}
          {(mode.kind === "place" || mode.kind === "move") && candidate && (
            <Button size="sm" variant="gold" disabled={!candidate.valid || busy} aria-label={t("confirmPlace")} data-testid="confirm-place" onClick={() => confirmRef.current?.()}><Check className="size-4" /></Button>
          )}
          <Button size="sm" variant="danger" onClick={() => setMode({ kind: "view" })}><X className="size-4" /></Button>
        </div>
      )}

      {/* ───── Selected building ───── */}
      {sel && selDef && mode.kind === "view" && (
        <div className="absolute bottom-24 left-2 z-10 w-[calc(100%-1rem)] sm:left-3 sm:w-auto">
          <BuildingPanel b={sel} def={selDef} gold={state.wallet.gold} extra={homes[sel.id] ? <ServicesList services={homes[sel.id]} /> : null} refundPercent={state.economy.demolishRefundPercent} busy={busy} onClose={() => setSelected(null)}
            onUpgrade={() => mutate(() => api(`/play/city/buildings/${sel.id}/upgrade`, { method: "POST" }))}
            onMove={() => { setMode({ kind: "move", buildingId: sel.id, rotation: sel.rotation }); setSelected(null); }}
            onRotate={() => mutate(() => api(`/play/city/buildings/${sel.id}`, { method: "PATCH", body: { x: sel.x, z: sel.z, rotation: (sel.rotation + 1) % 4 } }))}
            onDemolish={() => setDemolish(true)} />
        </div>
      )}

      {/* ───── Catalog drawer ───── */}
      {tool && (
        <div className="hud-panel absolute inset-x-2 bottom-[5.25rem] z-10 rounded-2xl p-3 sm:inset-x-3 animate-in" data-testid="catalog">
          {tool === "inventory" ? <Inventory city={city} byId={byId} onPick={(id) => { setSelected(id); setTool(null); }} /> : (
            <>
              {tool === "build" && (
                <div className="mb-2 flex gap-1 overflow-x-auto pb-1">
                  {(["ALL", ...BUILDING_CATEGORIES.filter((c) => c !== "TRANSPORT")] as const).map((c) => (
                    <button key={c} onClick={() => setCategory(c)} className={cx("whitespace-nowrap rounded-lg px-3 py-1 text-xs font-medium", category === c ? "bg-accent text-white" : "bg-white/5 text-slate-300 hover:bg-white/10")}>{c === "ALL" ? t("all") : t(`cat.${c}`)}</button>
                  ))}
                </div>
              )}
              <div className="flex gap-2 overflow-x-auto pb-1">
                {catalog.buildings.filter(TOOL_FILTER[tool]).filter((d) => tool !== "build" || category === "ALL" || d.category === category).map((d) => {
                  const lock = lockReason(d);
                  const poor = state.wallet.gold < d.price;
                  return (
                    <button key={d.id} data-testid={`catalog-${d.id}`} disabled={!!lock} onClick={() => { setMode({ kind: "place", defId: d.id, rotation: 0 }); setSelected(null); setTool(null); }}
                      className={cx("relative w-32 shrink-0 rounded-xl p-2 text-left ring-1 transition", lock ? "cursor-not-allowed bg-white/[.02] opacity-55 ring-white/5" : "bg-white/5 ring-white/10 hover:bg-white/10 hover:ring-accent/50")}>
                      <img src={`/assets/thumbs/${d.id}.png`} alt="" className="aspect-square w-full object-contain" draggable={false} />
                      <div className="mt-1 line-clamp-2 h-8 text-xs font-medium leading-tight text-white">{loc(d.name)}</div>
                      <div className={cx("mt-1 flex items-center gap-1 text-xs font-semibold", poor ? "text-rose-300" : "text-amber-300")}><Coins className="size-3" /> {fmt(d.price)} <span className="ml-auto font-normal text-slate-500">{d.footprintW}×{d.footprintD}</span></div>
                      {lock && <div className="absolute inset-x-1 top-1 rounded-md bg-navy-950/90 px-1.5 py-1 text-[10px] leading-tight text-slate-300">🔒 {lock}</div>}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* ───── Construction toolbar ───── */}
      <nav className="hud-panel absolute bottom-2 left-1/2 z-10 flex max-w-[calc(100%-1rem)] -translate-x-1/2 gap-1 overflow-x-auto rounded-2xl p-1.5 sm:bottom-3">
        <ToolBtn icon={<Building2 />} label={t("build")} active={tool === "build"} onClick={() => setTool(tool === "build" ? null : "build")} />
        <ToolBtn icon={<Construction />} label={t("roads")} active={mode.kind === "road"} onClick={() => { setTool(null); setSelected(null); setMode(mode.kind === "road" ? { kind: "view" } : { kind: "road" }); }} />
        <ToolBtn icon={<Trees />} label={t("decorations")} active={tool === "decor"} onClick={() => setTool(tool === "decor" ? null : "decor")} />
        <ToolBtn icon={<Landmark />} label={t("infrastructure")} active={tool === "infra"} onClick={() => setTool(tool === "infra" ? null : "infra")} />
        <ToolBtn icon={<Cpu />} label={t("techBuildings")} active={tool === "tech"} onClick={() => setTool(tool === "tech" ? null : "tech")} />
        <ToolBtn icon={<Package />} label={t("inventory")} active={tool === "inventory"} onClick={() => setTool(tool === "inventory" ? null : "inventory")} />
      </nav>

      {/* ───── Modals ───── */}
      <Modal open={panel === "tech"} onClose={() => setPanel(null)} wide="xl" title={t("techTree")}><TechPanel categories={catalog.techCategories} onChange={refresh} /></Modal>
      <Modal open={panel === "missions"} onClose={() => setPanel(null)} wide title={t("missions")}>
        <div className="space-y-5">
          {next && (
            <div className="rounded-xl bg-sky-500/10 p-3 ring-1 ring-sky-300/20" data-testid="level-progress">
              <div className="text-sm font-semibold text-white">{t("levelReqTitle")}: <span className="text-sky-300">{city.level + 1} — {loc(next.name)}</span></div>
              <ul className="mt-2 space-y-1.5 text-sm">
                {([
                  [t("correctAnswers"), state.stats.correctAnswers, next.requires.correctAnswers],
                  [t("buildings"), state.stats.buildings, next.requires.buildings],
                  [t("population"), state.stats.population, next.requires.population],
                  [t("technologies"), state.stats.techs, next.requires.techs],
                  [t("goldEarned"), state.stats.totalEarned, next.requires.totalEarned],
                ] as [string, number, number][]).filter(([, , need]) => need > 0).map(([label, have, need]) => (
                  <li key={label} className="flex items-center gap-2">
                    <span className={have >= need ? "text-emerald-400" : "text-rose-400"}>{have >= need ? "✓" : "✗"}</span>
                    <span className="flex-1 text-slate-200">{label}</span>
                    <span className={cx("tabular-nums", have >= need ? "text-emerald-300" : "text-white")}>{fmt(Math.min(have, need))} / {fmt(need)}</span>
                  </li>
                ))}
                {next.requires.mustHave.map((alts) => {
                  const ok = alts.some((a) => city.buildings.some((b) => b.definitionId === a));
                  return (
                    <li key={alts.join()} className="flex items-center gap-2">
                      <span className={ok ? "text-emerald-400" : "text-rose-400"}>{ok ? "✓" : "✗"}</span>
                      <span className="flex-1 text-slate-200">{alts.map((a) => loc(byId.get(a)?.name)).join(" / ")}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {(["DAILY", "SPECIAL"] as const).map((type) => (
            <div key={type}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{type === "DAILY" ? t("daily") : t("special")}</h3>
              <div className="space-y-2">
                {state.missions.filter((m) => m.type === type).map((m) => (
                  <div key={m.id} className={cx("rounded-xl p-3 ring-1", m.completed ? "bg-emerald-500/10 ring-emerald-400/20" : "bg-white/[.03] ring-white/10")}>
                    <div className="flex items-center justify-between gap-2"><span className="font-medium text-white">{m.completed ? "✅ " : ""}{loc(m.title)}</span><Badge tone="amber"><Coins className="size-3" /> {m.reward}</Badge></div>
                    <div className="mt-0.5 text-xs text-slate-400">{loc(m.description)}</div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-emerald-400" style={{ width: `${(m.progress / m.target) * 100}%` }} /></div>
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{t("achievements")}</h3>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {catalog.achievements.map((a) => {
                const got = state.achievements.some((x) => x.id === a.id);
                return <div key={a.id} className={cx("rounded-xl p-2.5 text-center ring-1", got ? "bg-amber-400/10 ring-amber-300/30" : "bg-white/[.03] opacity-50 ring-white/5")} title={loc(a.description)}><div className="text-2xl">{a.icon}</div><div className="mt-1 text-xs font-medium text-white">{loc(a.title)}</div></div>;
              })}
            </div>
          </div>
        </div>
      </Modal>
      <Modal open={panel === "social"} onClose={() => setPanel(null)} wide title={t("myClassTitle")}>
        <SocialPanel city={city} gold={state.wallet.gold} research={state.wallet.researchPoints} me={state.profile.id}
          onCity={(c) => setState((st) => (st ? { ...st, city: c } : st))} onVisit={(id) => { setPanel(null); setVisiting(id); }} />
      </Modal>
      {visiting && <VisitCity studentId={visiting} defs={byId} quality={quality} onBack={() => setVisiting(null)} />}
      <Modal open={panel === "leaderboard"} onClose={() => setPanel(null)} title={t("leaderboard")}><StudentLeaderboard /></Modal>
      <Modal open={panel === "project"} onClose={() => setPanel(null)} wide title={t("projectTitle")}>
        <ProjectPanel url="/play/project" version={projectVersion} />
      </Modal>
      <Modal open={panel === "menu"} onClose={() => setPanel(null)} title={t("menu")}>
        <div className="space-y-5">
          <div className="flex items-center gap-3"><AvatarImg avatar={state.profile.avatar} className="size-14" /><div><div className="font-semibold text-white">{state.profile.fullName}</div><div className="text-sm text-slate-400">{state.profile.className}</div></div></div>
          <div className="space-y-1.5"><div className="text-xs uppercase tracking-wide text-slate-400">{t("language")}</div><LanguageSwitcher /></div>
          <div className="space-y-1.5"><div className="flex items-center gap-1.5 text-xs uppercase tracking-wide text-slate-400"><Settings className="size-3.5" /> {t("graphics")}</div>
            <Select value={quality} onChange={(e) => setQuality(e.target.value as "low" | "high")}><option value="high">{t("high")}</option><option value="low">{t("low")}</option></Select></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 space-y-1.5"><div className="text-xs uppercase tracking-wide text-slate-400">{t("weatherLabel")}</div>
              <Select value={atmos.weather} onChange={(e) => atmos.set({ weather: e.target.value as "auto" | "clear" })} data-testid="weather"><option value="auto">{t("weatherAuto")}</option><option value="clear">{t("weatherClear")}</option></Select></div>
            <div className="space-y-1.5"><div className="text-xs uppercase tracking-wide text-slate-400">{t("dayNight")}</div>
              <Select value={atmos.dayNight} onChange={(e) => atmos.set({ dayNight: e.target.value as "auto" | "day" })} data-testid="daynight"><option value="auto">{t("dnAuto")}</option><option value="day">{t("dnDay")}</option></Select></div>
            <div className="space-y-1.5"><div className="text-xs uppercase tracking-wide text-slate-400">{t("season")}</div>
              <Select value={atmos.season} onChange={(e) => atmos.set({ season: e.target.value as "auto" })} data-testid="season"><option value="auto">{t("seasonAuto")}</option><option value="summer">{t("seasonSummer")}</option><option value="autumn">{t("seasonAutumn")}</option><option value="winter">{t("seasonWinter")}</option></Select></div>
            <div className="col-span-2 space-y-1.5"><div className="text-xs uppercase tracking-wide text-slate-400">{t("soundsLabel")}</div>
              <Select value={sound ? "on" : "off"} onChange={(e) => setSound(e.target.value === "on")} data-testid="sounds"><option value="off">{t("soundsOff")}</option><option value="on">{t("soundsOn")}</option></Select></div>
          </div>
          <Button variant="secondary" className="w-full sm:hidden" onClick={() => setPanel("leaderboard")}><Trophy className="size-4" /> {t("leaderboard")}</Button>
          <ChangePasswordButton className="w-full" />
          <InstallAppButton className="w-full" />
          <Button variant="danger" className="w-full" onClick={logout}><LogOut className="size-4" /> {t("logout")}</Button>
        </div>
      </Modal>
      <ConfirmDialog open={!!territory} onClose={() => setTerritory(null)} title={t("unlockTerritory")} message={territory ? t("unlockFor", { cost: fmt(territory.cost) }) : ""}
        onConfirm={async () => { await mutate(() => api(`/play/city/territories/${territory!.id}/unlock`, { method: "POST" })); }} />
      <ConfirmDialog open={demolish} onClose={() => setDemolish(false)} danger title={t("demolish")}
        message={sel && selDef ? t("demolishConfirm", { refund: fmt(demolishRefund(selDef.price, sel.level, state.economy.demolishRefundPercent)), percent: state.economy.demolishRefundPercent }) : ""}
        onConfirm={async () => { if (await mutate(() => api(`/play/city/buildings/${selected}`, { method: "DELETE" }))) setSelected(null); }} />
    </div>
  );
}

function HudBtn({ icon, label, onClick, active, dot, className }: { icon: React.ReactElement; label: string; onClick: () => void; active?: boolean; dot?: boolean; className?: string }) {
  return (
    <button onClick={onClick} title={label} aria-label={label} className={cx("relative flex size-9 items-center sm:size-10 justify-center rounded-xl transition [&>svg]:size-5", active ? "bg-accent/25 text-white" : "text-slate-300 hover:bg-white/10 hover:text-white", className)}>
      {icon}{dot && <span className="absolute right-1.5 top-1.5 size-2.5 animate-pulse rounded-full bg-rose-400 ring-2 ring-navy-900" />}
    </button>
  );
}
function ToolBtn({ icon, label, onClick, active }: { icon: React.ReactElement; label: string; onClick: () => void; active?: boolean }) {
  return (
    <button onClick={onClick} title={label} aria-label={label} className={cx("flex min-w-11 flex-col items-center gap-0.5 rounded-xl px-2 py-2 text-[11px] font-medium transition sm:min-w-16 sm:px-2.5 sm:py-1.5 [&>svg]:size-5", active ? "bg-accent text-white" : "text-slate-300 hover:bg-white/10 hover:text-white")}>
      {icon}<span className="hidden whitespace-nowrap sm:inline">{label}</span>
    </button>
  );
}

function Inventory({ city, byId, onPick }: { city: CityDTO; byId: Map<string, BuildingDefinitionDTO>; onPick: (id: string) => void }) {
  const { t, loc } = useT();
  const items = city.buildings.filter((b) => !ROAD_IDS.includes(b.definitionId));
  if (!items.length) return <div className="p-3 text-sm text-slate-400">{t("noBuildingsOwned")}</div>;
  return (
    <div className="flex gap-2 overflow-x-auto pb-1">
      {items.map((b) => (
        <button key={b.id} onClick={() => onPick(b.id)} className="w-28 shrink-0 rounded-xl bg-white/5 p-2 text-left ring-1 ring-white/10 hover:bg-white/10">
          <img src={`/assets/thumbs/${b.definitionId}.png`} alt="" className="aspect-square w-full object-contain" />
          <div className="mt-1 truncate text-xs text-white">{loc(byId.get(b.definitionId)?.name)}</div>
          <div className="text-[11px] text-violet-300">{t("level")} {b.level}</div>
        </button>
      ))}
    </div>
  );
}

/** Live lesson question when the teacher runs one; otherwise the tests given to the group, or practice. */
function QuestionsPanel({ state, onState, onAnswered, testsVersion }: { state: GameState; onState: (f: (s: GameState) => GameState) => void; onAnswered: () => void; testsVersion: number }) {
  const { t, err } = useT();
  const [tab, setTab] = useState<"tests" | "practice" | "review">("tests");
  const [reviewDue, setReviewDue] = useState(0);
  useEffect(() => { api<{ due: number }>("/play/review").then((r) => setReviewDue(r.due)).catch(() => {}); }, [tab]);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [busy, setBusy] = useState(false);
  const lesson = state.lesson;
  const lessonKey = lesson ? `${lesson.lesson.id}:${lesson.lesson.round}` : "";
  useEffect(() => { setResult(null); }, [lessonKey]);

  const submit = async (q: PublicQuestion, answer: unknown, lessonId?: string) => {
    setBusy(true);
    try {
      const r = await api<AnswerResult>("/play/answer", { body: { questionId: q.id, lessonId, answer } });
      setResult(r);
      announceAnswer(r);
      onState((s) => ({ ...s, wallet: { ...s.wallet, gold: r.newBalance } }));
      onAnswered();
    } catch (e) { toast(err(e), "error"); } finally { setBusy(false); }
  };

  if (lesson) {
    if (lesson.lesson.status === "PAUSED") return <p className="py-6 text-center text-slate-300">⏸ {t("lessonPaused")}</p>;
    if (!lesson.question) return <p className="py-6 text-center text-slate-300">{t("waitForQuestion")}</p>;
    if (lesson.answered && !result) return <p className="py-6 text-center text-slate-300">✅ {t("alreadyAnsweredRound")}</p>;
    return <QuestionCard q={lesson.question} deadline={lesson.deadline} busy={busy} result={result} onSubmit={(a) => submit(lesson.question!, a, lesson.lesson.id)} />;
  }
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 rounded-xl border border-white/10 bg-white/5 p-0.5" role="tablist">
        {(["tests", "practice", "review"] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cx("relative rounded-lg px-2 py-1.5 text-sm font-medium", tab === k ? "bg-accent text-white" : "text-slate-400")} data-testid={`tab-${k}`}>
            {k === "tests" ? t("testsTab") : k === "practice" ? t("practiceTab") : t("reviewTab")}
            {k === "review" && reviewDue > 0 && <span className="ml-1 rounded-full bg-rose-500 px-1.5 text-[10px] font-bold text-white">{reviewDue}</span>}
          </button>
        ))}
      </div>
      {tab === "tests" ? <TestsTab version={testsVersion} onState={onState} onAnswered={onAnswered} onPractice={() => setTab("practice")} />
        : tab === "practice" ? <PracticeTab onState={onState} onAnswered={onAnswered} />
        : <PracticeTab review onState={onState} onAnswered={onAnswered} onDue={setReviewDue} />}
    </div>
  );
}

/** Toasts for what an answer did besides gold: a solved city event. */
function announceAnswer(r: AnswerResult) {
  if (r.cityEvent?.justResolved) toast(translateNow("eventSolved", { g: r.cityEvent.reward }), "gold");
}

interface StudentTest { id: string; title: string; description: string; courseName: string | null; courseColor: string | null; total: number; answered: number; correct: number; done: boolean; dueAt: string | null; timeLimitMin: number | null; expired: boolean }
interface TestView { id: string; title: string; courseName: string | null; active: boolean; total: number; answered: number; correct: number; gold: number; index: number; question: PublicQuestion | null; endsAt: string | null; timeUp: boolean }

function TestsTab({ version, onState, onAnswered, onPractice }: { version: number; onState: (f: (s: GameState) => GameState) => void; onAnswered: () => void; onPractice: () => void }) {
  const { t } = useT();
  const [list, setList] = useState<StudentTest[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const load = useCallback(() => api<StudentTest[]>("/play/tests").then((l) => {
    if (seen.current && l.some((x) => !seen.current!.has(x.id))) toast(t("newTestToast"), "gold");
    seen.current = new Set(l.map((x) => x.id));
    setList(l);
  }).catch(() => setList([])), [t]);
  useEffect(() => { load(); }, [load, version]);
  if (open) return <TestRunner id={open} onState={onState} onAnswered={onAnswered} onBack={() => { setOpen(null); load(); }} />;
  if (!list) return <PageLoader />;
  if (!list.length) return <div className="space-y-3 py-4 text-center"><p className="text-sm text-slate-300">{t("noTestsForYou")}</p><Button variant="secondary" onClick={onPractice}>{t("practiceTab")} →</Button></div>;
  return (
    <div className="space-y-2" data-testid="student-tests">
      {list.map((x) => (
        <button key={x.id} onClick={() => !x.done && setOpen(x.id)} className={cx("w-full rounded-xl p-3 text-left ring-1 transition", x.done ? "bg-emerald-500/8 ring-emerald-400/25" : x.expired ? "bg-white/5 opacity-70 ring-white/10" : "bg-white/5 ring-white/10 hover:bg-white/10")} data-testid="student-test">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <div className="font-medium text-white">{x.title}</div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                {x.courseName && <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full" style={{ background: x.courseColor ?? "#64748b" }} />{x.courseName}</span>}
                <span>{x.answered}/{x.total}</span>
                {x.dueAt && <span>• {t("dueBy", { d: new Date(x.dueAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" }) })}</span>}
                {x.timeLimitMin && <span>• ⏱ {t("minutesN", { n: x.timeLimitMin })}</span>}
              </div>
            </div>
            {x.done ? <Badge tone="green">✓ {x.correct}/{x.total}</Badge> : x.expired ? <Badge tone="rose">{t("expiredTest")}</Badge> : <Badge tone="blue">{x.answered ? t("continueTest") : t("startTest")}</Badge>}
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/8"><div className={cx("h-full rounded-full", x.done ? "bg-emerald-400" : "bg-accent")} style={{ width: `${x.total ? (x.answered / x.total) * 100 : 0}%` }} /></div>
        </button>
      ))}
    </div>
  );
}

function TestRunner({ id, onState, onAnswered, onBack }: { id: string; onState: (f: (s: GameState) => GameState) => void; onAnswered: () => void; onBack: () => void }) {
  const { t, err } = useT();
  const [view, setView] = useState<TestView | null>(null);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [busy, setBusy] = useState(false);
  // Parent re-renders (wallet refresh after each answer) must not reload the test and hide the result.
  const backRef = useRef(onBack); backRef.current = onBack;
  const errRef = useRef(err); errRef.current = err;
  const load = useCallback(async () => { setResult(null); try { setView(await api<TestView>(`/play/tests/${id}`)); } catch (e) { toast(errRef.current(e), "error"); backRef.current(); } }, [id]);
  useEffect(() => { load(); }, [load]);
  if (!view) return <PageLoader />;
  const submit = async (answer: unknown) => {
    if (!view.question) return;
    setBusy(true);
    try {
      const r = await sendAnswer<AnswerResult>({ questionId: view.question.id, assignmentId: id, answer });
      setResult(r);
      announceAnswer(r);
      onState((s) => ({ ...s, wallet: { ...s.wallet, gold: r.newBalance } }));
      onAnswered();
    } catch (e) { if (e instanceof QueuedOffline) { toast(t("answerQueued"), "info"); return; } toast(err(e), "error"); if ((e as ApiError).code === "TEST_CLOSED") onBack(); } finally { setBusy(false); }
  };
  const shown = result ? view.answered + 1 : view.answered;
  return (
    <div className="space-y-3" data-testid="test-runner">
      <div className="flex items-center gap-2">
        <button onClick={onBack} className="rounded-lg px-2 py-1 text-sm text-slate-300 hover:bg-white/8">← {t("backToTests")}</button>
        {view.endsAt && view.question && <Countdown until={view.endsAt} onEnd={load} />}
        <span className="ml-auto text-xs tabular-nums text-slate-400">{view.question ? t("questionOf", { i: view.index, n: view.total }) : `${view.answered}/${view.total}`}</span>
      </div>
      <div className="text-sm font-semibold text-white">{view.title}</div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/8"><div className="h-full rounded-full bg-accent transition-all" style={{ width: `${view.total ? (shown / view.total) * 100 : 0}%` }} /></div>
      {view.question
        ? <QuestionCard key={view.question.id} q={view.question} busy={busy} result={result} onSubmit={submit} onNext={load} nextLabel={view.answered + 1 >= view.total ? t("testFinished") : undefined} />
        : (
          <div className="space-y-3 py-6 text-center">
            <div className="text-4xl">{view.timeUp ? "⏰" : "🎉"}</div>
            <div className="text-lg font-semibold text-white">{view.timeUp ? t("timeUp") : t("testFinished")}</div>
            <div className="text-slate-300">{t("yourScore", { c: view.correct, n: view.total })}</div>
            <div className="text-amber-300">+{fmt(view.gold)} 🪙</div>
            <Button variant="secondary" onClick={onBack}>{t("backToTests")}</Button>
          </div>
        )}
    </div>
  );
}

/** Practice questions — or, with `review`, questions the student got wrong earlier (spaced repetition). */
/** mm:ss countdown for timed tests; calls onEnd when it reaches zero. */
function Countdown({ until, onEnd }: { until: string; onEnd: () => void }) {
  const { t } = useT();
  const [now, setNow] = useState(Date.now());
  const endRef = useRef(onEnd); endRef.current = onEnd;
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  const left = Math.max(0, Math.floor((new Date(until).getTime() - now) / 1000));
  useEffect(() => { if (left === 0) endRef.current(); }, [left]);
  return <span className={cx("rounded-full px-2 py-0.5 text-xs tabular-nums", left < 60 ? "bg-rose-500/20 text-rose-200" : "bg-white/8 text-slate-200")}>⏱ {t("timeLeftTest", { t: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` })}</span>;
}

function PracticeTab({ onState, onAnswered, review, onDue }: { onState: (f: (s: GameState) => GameState) => void; onAnswered: () => void; review?: boolean; onDue?: (n: number) => void }) {
  const { t, err } = useT();
  const [practice, setPractice] = useState<PublicQuestion | null | undefined>(undefined);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [busy, setBusy] = useState(false);
  const dueRef = useRef(onDue); dueRef.current = onDue;
  const loadPractice = useCallback(async () => {
    setResult(null);
    try {
      const r = await api<{ question: PublicQuestion | null; due?: number }>(review ? "/play/review" : "/play/practice");
      setPractice(r.question);
      if (review) dueRef.current?.(r.due ?? 0);
    } catch { setPractice(null); }
  }, [review]);
  useEffect(() => { loadPractice(); }, [loadPractice]);
  const submit = async (q: PublicQuestion, answer: unknown) => {
    setBusy(true);
    try {
      const r = await sendAnswer<AnswerResult>({ questionId: q.id, answer, ...(review ? { review: true } : {}) });
      setResult(r);
      announceAnswer(r);
      onState((s) => ({ ...s, wallet: { ...s.wallet, gold: r.newBalance } }));
      onAnswered();
    } catch (e) { if (e instanceof QueuedOffline) { toast(t("answerQueued"), "info"); return; } toast(err(e), "error"); } finally { setBusy(false); }
  };
  if (practice === undefined) return <PageLoader />;
  if (practice === null) return <p className="py-6 text-center text-sm text-slate-300">{review ? t("reviewEmpty") : t("noMoreQuestions")}</p>;
  return (
    <div className="space-y-2">
      {review && <p className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{t("reviewHint")}</p>}
      <QuestionCard key={practice.id} q={practice} busy={busy} result={result} onSubmit={(a) => submit(practice, a)} onNext={loadPractice} />
    </div>
  );
}

function TechPanel({ categories, onChange }: { categories: Record<string, Localized>; onChange: () => void }) {
  const { err, loc } = useT();
  const [data, setData] = useState<{ researchPoints: number; techs: TechNode[] } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  useEffect(() => { api<{ researchPoints: number; techs: TechNode[] }>("/play/tech").then(setData); }, []);
  if (!data) return <PageLoader />;
  return <TechTree techs={data.techs} researchPoints={data.researchPoints} categories={categories} busyId={busyId} onResearch={async (id) => {
    setBusyId(id);
    try { const r = await api<{ researchPoints: number; techs: TechNode[] }>(`/play/tech/${id}/research`, { method: "POST" }); setData(r); toast(`🔬 ${loc(r.techs.find((x) => x.id === id)?.name)}`, "gold"); onChange(); }
    catch (e) { toast(err(e), "error"); } finally { setBusyId(null); }
  }} />;
}

function StudentLeaderboard() {
  const { t } = useT();
  const [category, setCategory] = useState("EDUCATION");
  const [period, setPeriod] = useState("all");
  const [data, setData] = useState<Parameters<typeof LeaderboardTable>[0]["data"]>(null);
  useEffect(() => { setData(null); api<typeof data>(`/play/leaderboard?category=${category}&period=${period}`).then(setData); }, [category, period]);
  const cats = useMemo(() => LB_CATEGORIES, []);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Select value={category} onChange={(e) => setCategory(e.target.value)}>{cats.map((c) => <option key={c} value={c}>{t(`lb.${c}`)}</option>)}</Select>
        <Select value={period} onChange={(e) => setPeriod(e.target.value)}>{["all", "week"].map((p) => <option key={p} value={p}>{t(`p.${p}`)}</option>)}</Select>
      </div>
      <LeaderboardTable data={data} />
    </div>
  );
}
