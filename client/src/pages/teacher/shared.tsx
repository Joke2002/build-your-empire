import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Building2, CheckCircle2, Coins, FlaskConical, Star } from "lucide-react";
import { EV, type StudentCardDTO } from "@empire/shared";
import { AvatarImg, Card, cx, fmt } from "../../components/ui";
import { useT } from "../../i18n";
import { api } from "../../lib/api";
import { getSocket } from "../../lib/socket";

/** Generic data loader with reload. */
export function useApi<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api<T>(path));
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => { setLoading(true); reload(); /* eslint-disable-next-line */ }, [reload, ...deps]);
  return { data, setData, error, loading, reload };
}

/**
 * Subscribes the teacher socket to classes and applies live updates to student cards:
 * joins, online/offline, gold, buildings, technologies and answers.
 */
export function useLiveStudents(classIds: string[], initial: StudentCardDTO[] | null | undefined, onEvent?: (ev: string, p: unknown) => void) {
  const [cards, setCards] = useState<StudentCardDTO[]>(initial ?? []);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  useEffect(() => { if (initial) setCards(initial); }, [initial]);
  const key = classIds.join(",");
  useEffect(() => {
    const s = getSocket();
    if (!s || !classIds.length) return;
    const watch = () => classIds.forEach((id) => s.emit(EV.WATCH_CLASS, id, (r: { ok: boolean; online?: string[] }) => {
      if (r?.ok && r.online) setCards((cs) => cs.map((c) => (c.classId === id ? { ...c, online: r.online!.includes(c.id) } : c)));
    }));
    watch();
    s.on("connect", watch);
    const upsert = (card: StudentCardDTO) => setCards((cs) => (cs.some((c) => c.id === card.id) ? cs.map((c) => (c.id === card.id ? card : c)) : classIds.includes(card.classId) ? [...cs, card].sort((a, b) => a.fullName.localeCompare(b.fullName)) : cs));
    const handlers: Record<string, (p: any) => void> = {
      [EV.STUDENT_UPDATED]: upsert,
      [EV.STUDENT_JOINED]: upsert,
      [EV.STUDENT_ONLINE]: (p) => setCards((cs) => cs.map((c) => (c.id === p.studentId ? { ...c, online: true, lastSeenAt: new Date().toISOString() } : c))),
      [EV.STUDENT_OFFLINE]: (p) => setCards((cs) => cs.map((c) => (c.id === p.studentId ? { ...c, online: false, lastSeenAt: new Date().toISOString() } : c))),
    };
    const passthrough = [EV.ANSWER_SUBMITTED, EV.GOLD_AWARDED, EV.BUILDING_PURCHASED, EV.TECH_UNLOCKED, EV.LESSON_STARTED, EV.LESSON_ENDED, EV.LESSON_PAUSED, EV.LESSON_RESUMED, EV.QUESTION_PUBLISHED];
    const listeners: [string, (p: any) => void][] = [];
    for (const ev of new Set([...Object.keys(handlers), ...passthrough])) {
      const fn = (p: any) => { handlers[ev]?.(p); onEventRef.current?.(ev, p); };
      s.on(ev, fn);
      listeners.push([ev, fn]);
    }
    return () => {
      s.off("connect", watch);
      for (const [ev, fn] of listeners) s.off(ev, fn);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return [cards, setCards] as const;
}

/** Opens a student's city and remembers the page it was opened from (for the back button). */
export function useOpenStudent() {
  const nav = useNavigate();
  const loc = useLocation();
  return useCallback((id: string) => nav(`/teacher/students/${id}`, { state: { from: loc.pathname + loc.search } }), [nav, loc.pathname, loc.search]);
}

/** Visual profile card. Clicking opens the student's own saved 3D city. */
export function StudentCard({ s, highlight }: { s: StudentCardDTO; highlight?: boolean }) {
  const { t } = useT();
  const open = useOpenStudent();
  return (
    <Card
      role="button"
      tabIndex={0}
      onClick={() => open(s.id)}
      onKeyDown={(e) => e.key === "Enter" && open(s.id)}
      className={cx("group cursor-pointer p-4 transition hover:-translate-y-0.5 hover:border-accent/40 hover:bg-navy-800/90 focus-visible:outline-2 focus-visible:outline-accent", highlight && "ring-2 ring-amber-300/60")}
      data-testid="student-card"
    >
      <div className="flex items-center gap-3">
        <AvatarImg avatar={s.avatar} online={s.online} className="size-16" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold text-white">{s.fullName}</div>
          {s.username && <div className="truncate font-mono text-xs text-slate-400">@{s.username}</div>}
          <div className="mt-0.5 flex items-center gap-2 text-xs">
            <span className={s.online ? "text-emerald-300" : "text-slate-500"}>{s.online ? t("online") : t("offline")}</span>
            <span className="text-slate-600">•</span>
            <span className="inline-flex items-center gap-1 text-sky-300"><Star className="size-3" /> {t("level")} {s.level}</span>
          </div>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 text-sm">
        <Metric icon={<Coins className="size-4 text-amber-300" />} value={fmt(s.gold)} label={t("gold")} />
        <Metric icon={<Building2 className="size-4 text-sky-300" />} value={s.buildingCount} label={t("buildings")} />
        <Metric icon={<FlaskConical className="size-4 text-violet-300" />} value={s.techCount} label={t("technologies")} />
        <Metric icon={<CheckCircle2 className="size-4 text-emerald-300" />} value={s.correctCount} label={t("correctAnswers")} />
      </div>
      <div className="mt-3 text-center text-xs font-medium text-accent opacity-70 transition group-hover:opacity-100">{t("viewCity")} →</div>
    </Card>
  );
}

function Metric({ icon, value, label }: { icon: React.ReactNode; value: React.ReactNode; label: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-white/5 px-2.5 py-2" title={label}>
      {icon}
      <div className="min-w-0">
        <div className="font-semibold tabular-nums text-white">{value}</div>
        <div className="truncate text-[11px] text-slate-400">{label}</div>
      </div>
    </div>
  );
}

export function PageHeader({ title, actions, subtitle }: { title: React.ReactNode; actions?: React.ReactNode; subtitle?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Bar({ value, max = 100, color = "bg-accent" }: { value: number; max?: number; color?: string }) {
  return <div className="h-2 w-full overflow-hidden rounded-full bg-white/8"><div className={cx("h-full rounded-full transition-all", color)} style={{ width: `${Math.min(100, (value / Math.max(1, max)) * 100)}%` }} /></div>;
}
