import { useCallback, useEffect, useState } from "react";
import { Check, RotateCcw, X } from "lucide-react";
import { PROJECT_STAGE_BONUS, SERVICES, SERVICE_NAMES, type Localized, type Service } from "@empire/shared";
import { useT } from "../i18n";
import { api } from "../lib/api";
import { ModelViewer } from "../three/ModelViewer";
import { AvatarImg, Button, ConfirmDialog, PageLoader, cx, fmt, toast } from "./ui";

export interface ProjectView {
  id: string; title: Localized; stages: Localized[]; points: number; stage: number; targets: number[]; members: number;
  completedAt: string | null; asset: string; myPoints: number;
  top: { studentId: string; fullName: string; avatar: string; points: number }[];
}

/** Group project (Ala-Too square): 3D model of the current stage, progress, stages and top contributors. */
export function ProjectPanel({ url, version = 0, onReset }: { url: string; version?: number; onReset?: () => Promise<unknown> }) {
  const { t, loc, err } = useT();
  const [data, setData] = useState<ProjectView | null>(null);
  const [reset, setReset] = useState(false);
  const load = useCallback(() => api<ProjectView>(url).then(setData).catch((e) => toast(err(e), "error")), [url, err]);
  useEffect(() => { load(); }, [load, version]);
  if (!data) return <PageLoader />;
  const prev = data.stage > 0 ? data.targets[data.stage - 1] : 0;
  const next = data.targets[data.stage];
  const pct = next ? Math.max(0, Math.min(100, ((data.points - prev) / (next - prev)) * 100)) : 100;
  return (
    <div className="space-y-4" data-testid="project-panel">
      <p className="text-sm text-slate-400">{t("projectHint")}</p>
      <div className="grid gap-4 sm:grid-cols-[1fr_1fr]">
        <ModelViewer url={data.asset} camera={[13, 11, 16]} target={1} className="h-56 rounded-2xl bg-gradient-to-b from-sky-900/40 to-navy-950 ring-1 ring-white/10" />
        <div className="space-y-3">
          <div className="text-lg font-semibold text-white">{loc(data.title)}</div>
          {next ? (
            <>
              <div className="flex justify-between text-sm"><span className="text-sky-200">{t("projectStageN", { n: data.stage + 1 })}: {loc(data.stages[data.stage])}</span><span className="tabular-nums text-slate-400">{fmt(data.points)}/{fmt(next)}</span></div>
              <div className="h-3 overflow-hidden rounded-full bg-white/8"><div className="h-full rounded-full bg-gradient-to-r from-amber-400 to-emerald-400 transition-all" style={{ width: `${pct}%` }} /></div>
              <div className="text-xs text-slate-400">{t("projectNext", { n: fmt(next - data.points) })} · {t("projectBonusN", { n: PROJECT_STAGE_BONUS * (data.stage + 1) })}</div>
            </>
          ) : <div className="rounded-xl bg-emerald-500/15 p-3 text-center font-semibold text-emerald-200">{t("projectDone")}</div>}
          <ol className="space-y-1 text-sm">
            {data.stages.map((s, i) => (
              <li key={i} className={cx("flex items-center gap-2", i < data.stage ? "text-emerald-300" : i === data.stage ? "text-white" : "text-slate-500")}>
                <span className={cx("grid size-5 place-items-center rounded-full text-[11px]", i < data.stage ? "bg-emerald-500/25" : "bg-white/8")}>{i < data.stage ? <Check className="size-3" /> : i + 1}</span>{loc(s)}
              </li>
            ))}
          </ol>
          {!onReset && <div className="text-sm text-amber-200">{t("projectMine", { n: data.myPoints })}</div>}
        </div>
      </div>
      {data.top.length > 0 && (
        <div>
          <div className="mb-2 text-xs uppercase tracking-wide text-slate-400">{t("projectTop")}</div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {data.top.map((c, i) => (
              <div key={c.studentId} className="flex items-center gap-2 rounded-xl bg-white/5 px-2.5 py-1.5 text-sm">
                <span className="w-5 text-center text-slate-500">{i + 1}</span><AvatarImg avatar={c.avatar} className="size-7" />
                <span className="min-w-0 flex-1 truncate text-slate-100">{c.fullName}</span><span className="tabular-nums text-amber-200">{c.points}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {onReset && <Button variant="secondary" size="sm" onClick={() => setReset(true)}><RotateCcw className="size-4" /> {t("projectReset")}</Button>}
      <ConfirmDialog open={reset} onClose={() => setReset(false)} danger title={t("projectReset")} message={t("projectResetConfirm")}
        onConfirm={async () => { await onReset?.(); load(); }} />
    </div>
  );
}

export interface CityEventView { id: string; kind: string; icon: string; title: Localized; text: Localized; required: number; progress: number; reward: number; penalty: boolean; expiresAt: string }

/** Banner for the active city event: what happened, progress and time left. */
export function EventBanner({ event, onGo }: { event: CityEventView; onGo: () => void }) {
  const { t, loc } = useT();
  const hours = Math.max(0, Math.ceil((new Date(event.expiresAt).getTime() - Date.now()) / 3600_000));
  return (
    <button onClick={onGo} data-testid="city-event"
      className={cx("hud-panel pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-2xl px-3 py-2 text-left ring-1 animate-in", event.penalty ? "ring-rose-400/50" : "ring-amber-300/50")}>
      <span className="text-2xl">{event.icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-white">{loc(event.title)}</span>
        <span className="block truncate text-xs text-slate-300">{loc(event.text)}</span>
        <span className="mt-1 flex items-center gap-2">
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10"><span className="block h-full rounded-full bg-amber-400" style={{ width: `${(event.progress / event.required) * 100}%` }} /></span>
          <span className="text-[11px] tabular-nums text-slate-300">{t("eventProgress", { p: event.progress, r: event.required })} · +{fmt(event.reward)} · {t("eventLeft", { h: hours })}</span>
        </span>
      </span>
    </button>
  );
}

/** ✓/✗ list of the services a home has nearby. */
export function ServicesList({ services }: { services: Record<Service, boolean> }) {
  const { t, loc } = useT();
  return (
    <div className="mt-2 rounded-xl bg-white/5 p-2">
      <div className="mb-1 text-[11px] uppercase tracking-wide text-slate-400">{t("servicesNear")}</div>
      <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-xs">
        {SERVICES.map((s) => <span key={s} className={cx("flex items-center gap-1", services[s] ? "text-emerald-300" : "text-rose-300")}>{services[s] ? <Check className="size-3" /> : <X className="size-3" />}{loc(SERVICE_NAMES[s])}</span>)}
      </div>
    </div>
  );
}
