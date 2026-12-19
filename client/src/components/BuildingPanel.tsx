import { ArrowUpCircle, Move, RotateCw, Trash2, X } from "lucide-react";
import { demolishRefund, levelMultiplier, upgradeCost, type BuildingDefinitionDTO, type PlacedBuilding } from "@empire/shared";
import { useT } from "../i18n";
import { Badge, Button, cx, fmt } from "./ui";

/** Information panel for a selected building (name, price, level, function, upgrade, move, rotate, demolish). */
export function BuildingPanel({ b, def, gold, refundPercent, readOnly, onClose, onUpgrade, onMove, onRotate, onDemolish, busy, className, extra }: {
  b: PlacedBuilding; def: BuildingDefinitionDTO; gold?: number; refundPercent: number; readOnly?: boolean; busy?: boolean; className?: string; extra?: React.ReactNode;
  onClose: () => void; onUpgrade?: () => void; onMove?: () => void; onRotate?: () => void; onDemolish?: () => void;
}) {
  const { t, loc } = useT();
  const m = levelMultiplier(b.level);
  const isSquare1 = def.footprintW === 1 && def.footprintD === 1; // roads, trees, lamps: rotation changes nothing
  const atMax = b.level >= def.maxLevel;
  const cost = upgradeCost(def.price, b.level);
  const lines = [
    def.incomePerHour > 0 && { label: t("income"), value: `+${fmt(def.incomePerHour * m)} ${t("gold").toLowerCase()}${t("perHour")}`, tone: "text-amber-300" },
    def.population > 0 && { label: t("population"), value: `+${fmt(def.population * m)}`, tone: "text-sky-300" },
    def.researchPerHour > 0 && { label: t("research"), value: `+${fmt(def.researchPerHour * m)}${t("perHour")}`, tone: "text-violet-300" },
  ].filter(Boolean) as { label: string; value: string; tone: string }[];
  return (
    <div className={cx("hud-panel w-full max-w-sm rounded-2xl p-4 shadow-2xl animate-in", className)} data-testid="building-panel">
      <div className="flex items-start gap-3">
        <img src={`/assets/thumbs/${def.id}.png`} alt="" className="size-16 shrink-0 rounded-xl bg-white/5 object-contain" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-white">{loc(def.name)}</div>
          <div className="mt-1 flex flex-wrap gap-1.5"><Badge tone="blue">{t(`cat.${def.category}`)}</Badge><Badge tone="violet">{t("level")} {b.level}/{def.maxLevel}</Badge></div>
        </div>
        <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white" aria-label={t("close")}><X className="size-4" /></button>
      </div>
      <p className="mt-3 hidden text-sm text-slate-400 sm:block">{loc(def.description)}</p>
      <dl className="mt-3 hidden grid-cols-2 gap-2 text-sm sm:grid">
        <div className="rounded-lg bg-white/5 p-2"><dt className="text-[11px] uppercase text-slate-500">{t("price")}</dt><dd className="font-semibold text-amber-200">{fmt(def.price)}</dd></div>
        <div className="rounded-lg bg-white/5 p-2"><dt className="text-[11px] uppercase text-slate-500">{t("upgradeCost")}</dt><dd className="font-semibold text-white">{atMax ? t("maxLevel") : fmt(cost)}</dd></div>
        <div className="col-span-2 rounded-lg bg-white/5 p-2">
          <dt className="text-[11px] uppercase text-slate-500">{t("economicFunction")}</dt>
          <dd className="mt-0.5 space-y-0.5">{lines.length ? lines.map((l) => <div key={l.label} className={cx("font-medium", l.tone)}>{l.label}: {l.value}</div>) : <span className="text-slate-400">{t("noIncome")}</span>}</dd>
        </div>
      </dl>
      {extra}
      {!readOnly && (
        <div className="mt-3 grid grid-cols-4 gap-1.5 sm:mt-4 sm:gap-2">
          {onUpgrade && def.maxLevel > 1 && <Button size="sm" variant="gold" className="col-span-4" disabled={atMax || (gold !== undefined && gold < cost)} loading={busy} onClick={onUpgrade}><ArrowUpCircle className="size-4" /> {t("upgrade")} {!atMax && `(${fmt(cost)})`}</Button>}
          {onMove && <Button size="sm" variant="secondary" className={isSquare1 ? "col-span-2" : "col-span-2"} onClick={onMove} data-testid="btn-move"><Move className="size-4" /> {t("move")}</Button>}
          {onRotate && !isSquare1 && <Button size="sm" variant="secondary" className="col-span-2" onClick={onRotate}><RotateCw className="size-4" /> {t("rotate")}</Button>}
          {onDemolish && <Button size="sm" variant="danger" className={isSquare1 ? "col-span-2" : "col-span-4"} onClick={onDemolish} data-testid="btn-demolish"><Trash2 className="size-4" /> {t("demolish")} (+{fmt(demolishRefund(def.price, b.level, refundPercent))})</Button>}
        </div>
      )}
    </div>
  );
}
