import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, FlaskConical, Lock } from "lucide-react";
import type { Localized } from "@empire/shared";
import { useT } from "../i18n";
import { Button, cx, fmt } from "./ui";

export interface TechNode {
  id: string; category: string; tier: number; name: Localized; description: Localized; researchCost: number; prerequisites: string[];
  col: number; row: number; knowledge: { count: number; have: number; minDifficulty?: string | null }[];
  unlocked: boolean; available: boolean; prereqOk: boolean; knowledgeOk: boolean; researchOk: boolean;
}

const COL_W = 214, ROW_H = 226, NODE_W = 196, NODE_H = 204;
const CAT_COLOR: Record<string, string> = { ARCHITECTURE: "#5b8def", ENGINEERING: "#f08c00", MATHEMATICS: "#22c55e", PROGRAMMING: "#06b6d4", AI: "#a78bfa", ROBOTICS: "#fb7185", ENERGY: "#facc15", ENVIRONMENT: "#34d399", TRANSPORT: "#60a5fa", SCIENCE: "#e879f9" };

/** Interactive research tree: nodes laid out by category (columns) and tier (rows), with prerequisite links. */
export function TechTree({ techs, researchPoints, categories, onResearch, busyId }: { techs: TechNode[]; researchPoints: number; categories: Record<string, Localized>; onResearch: (id: string) => void; busyId?: string | null }) {
  const { t, loc } = useT();
  const byId = useMemo(() => new Map(techs.map((x) => [x.id, x])), [techs]);
  const [narrow, setNarrow] = useState(() => matchMedia("(max-width: 700px)").matches);
  useEffect(() => { const m = matchMedia("(max-width: 700px)"); const h = () => setNarrow(m.matches); m.addEventListener("change", h); return () => m.removeEventListener("change", h); }, []);
  if (narrow) return <TechList techs={techs} researchPoints={researchPoints} categories={categories} onResearch={onResearch} busyId={busyId} byId={byId} />;
  const cols = Math.max(...techs.map((x) => x.col)) + 1, rows = Math.max(...techs.map((x) => x.row)) + 1;
  const W = cols * COL_W, H = rows * ROW_H + 30;
  const pos = (n: TechNode) => ({ x: n.col * COL_W + (COL_W - NODE_W) / 2, y: 30 + n.row * ROW_H });
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-sm text-violet-200"><FlaskConical className="size-4" /> {t("research")}: <b className="text-white">{fmt(researchPoints)}</b></div>
      <div className="overflow-auto rounded-xl bg-navy-950/60 ring-1 ring-white/10" style={{ maxHeight: "65dvh" }}>
        <div className="relative" style={{ width: W, height: H }}>
          <svg className="absolute inset-0" width={W} height={H}>
            {techs.flatMap((n) => n.prerequisites.map((p) => {
              const a = byId.get(p); if (!a) return null;
              const pa = pos(a), pb = pos(n);
              const x1 = pa.x + NODE_W / 2, y1 = pa.y + NODE_H, x2 = pb.x + NODE_W / 2, y2 = pb.y;
              return <path key={`${p}-${n.id}`} d={`M${x1},${y1} C${x1},${(y1 + y2) / 2} ${x2},${(y1 + y2) / 2} ${x2},${y2}`} fill="none" stroke={a.unlocked ? "#a78bfa" : "#334155"} strokeWidth={a.unlocked ? 2.5 : 1.5} strokeDasharray={a.unlocked ? "" : "5 5"} />;
            }))}
          </svg>
          {[...new Set(techs.map((x) => x.col))].map((c) => {
            const n = techs.find((x) => x.col === c)!;
            return <div key={c} className="absolute top-1.5 truncate px-2 text-center text-[11px] font-semibold uppercase tracking-wide" style={{ left: c * COL_W, width: COL_W, color: CAT_COLOR[n.category] }}>{loc(categories[n.category])}</div>;
          })}
          {techs.map((n) => {
            const p = pos(n);
            return (
              <div key={n.id} data-testid={`tech-${n.id}`} className={cx("absolute flex flex-col rounded-xl p-3 text-left ring-1 transition", n.unlocked ? "bg-violet-500/20 ring-violet-300/50" : n.available ? "bg-emerald-500/10 ring-emerald-300/50 shadow-[0_0_24px_-6px_rgba(52,211,153,.6)]" : "bg-white/[.04] ring-white/10")} style={{ left: p.x, top: p.y, width: NODE_W, height: NODE_H }}>
                <div className="flex items-start gap-1.5">
                  <span className="mt-1 size-2 shrink-0 rounded-full" style={{ background: CAT_COLOR[n.category] }} />
                  <div className="line-clamp-2 text-sm font-semibold leading-tight text-white">{loc(n.name)}</div>
                  {n.unlocked ? <CheckCircle2 className="ml-auto size-4 shrink-0 text-violet-300" /> : !n.available && <Lock className="ml-auto size-3.5 shrink-0 text-slate-500" />}
                </div>
                <div className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-400">{loc(n.description)}</div>
                {!n.unlocked && (
                  <div className="mt-auto space-y-0.5 text-[11px]">
                    {n.knowledge.map((k, i) => <div key={i} className={k.have >= k.count ? "text-emerald-300" : "text-slate-400"}>{knowledgeLabel(t, k)}: {k.have}/{k.count}</div>)}
                    <div className={n.researchOk ? "text-emerald-300" : "text-slate-400"}>{t("researchCost")}: {fmt(n.researchCost)}</div>
                  </div>
                )}
                {!n.unlocked && <Button size="sm" className="mt-1.5 h-7" disabled={!n.available} loading={busyId === n.id} onClick={() => onResearch(n.id)}>{t("researchBtn")}</Button>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}


/** Phone layout: categories stacked vertically, technologies listed by tier with their requirements. */
function TechList({ techs, researchPoints, categories, onResearch, busyId, byId }: { techs: TechNode[]; researchPoints: number; categories: Record<string, Localized>; onResearch: (id: string) => void; busyId?: string | null; byId: Map<string, TechNode> }) {
  const { t, loc } = useT();
  const cats = [...new Set(techs.map((x) => x.category))];
  return (
    <div className="space-y-4" data-testid="tech-list">
      <div className="sticky -top-5 z-10 -mx-5 -mt-5 flex items-center gap-2 border-b border-white/8 bg-panel px-5 py-3 text-sm text-violet-200"><FlaskConical className="size-4" /> {t("research")}: <b className="text-white">{fmt(researchPoints)}</b></div>
      {cats.map((c) => (
        <section key={c}>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide" style={{ color: CAT_COLOR[c] }}>{loc(categories[c])}</h3>
          <div className="space-y-2">
            {techs.filter((x) => x.category === c).sort((a, b) => a.tier - b.tier).map((n) => (
              <div key={n.id} data-testid={`tech-${n.id}`} className={cx("rounded-xl p-3 ring-1", n.unlocked ? "bg-violet-500/15 ring-violet-300/40" : n.available ? "bg-emerald-500/10 ring-emerald-300/50" : "bg-white/[.04] ring-white/10")}>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 font-semibold text-white">{n.unlocked ? <CheckCircle2 className="size-4 shrink-0 text-violet-300" /> : !n.available && <Lock className="size-3.5 shrink-0 text-slate-500" />}{loc(n.name)}</div>
                    <div className="mt-0.5 text-xs text-slate-400">{loc(n.description)}</div>
                  </div>
                  {!n.unlocked && <Button size="sm" disabled={!n.available} loading={busyId === n.id} onClick={() => onResearch(n.id)}>{t("researchBtn")}</Button>}
                </div>
                {!n.unlocked && (
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                    {n.knowledge.map((k, i) => <span key={i} className={cx("rounded-full px-2 py-0.5", k.have >= k.count ? "bg-emerald-500/15 text-emerald-300" : "bg-white/8 text-slate-300")}>{knowledgeLabel(t, k)}: {k.have}/{k.count}</span>)}
                    <span className={cx("rounded-full px-2 py-0.5", n.researchOk ? "bg-emerald-500/15 text-emerald-300" : "bg-white/8 text-slate-300")}>🔬 {fmt(n.researchCost)}</span>
                    {n.prerequisites.map((p) => <span key={p} className={cx("rounded-full px-2 py-0.5", byId.get(p)?.unlocked ? "bg-emerald-500/15 text-emerald-300" : "bg-white/8 text-slate-300")}>{t("prerequisites")}: {loc(byId.get(p)?.name)}</span>)}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** "Correct answers" or "Correct answers (Intermediate+)" — any of the teacher's courses counts. */
function knowledgeLabel(t: (k: string, p?: Record<string, string | number>) => string, k: { minDifficulty?: string | null }) {
  return k.minDifficulty && k.minDifficulty !== "BEGINNER" ? `${t("correctAnswers")} (${t(`d.${k.minDifficulty}`)}+)` : t("correctAnswers");
}
