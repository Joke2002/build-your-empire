import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, ArrowRightLeft, BookMarked, Camera, Coins, FlaskConical, Landmark, Trophy, Users } from "lucide-react";
import { CITY_REACTIONS, EV, TAX_MAX, TAX_MIN, taxEffect, type BuildingDefinitionDTO, type CityDTO, type Localized } from "@empire/shared";
import { AvatarImg, Badge, Button, Input, PageLoader, Textarea, cx, fmt, toast } from "./ui";
import { useT } from "../i18n";
import { api } from "../lib/api";
import { getSocket } from "../lib/socket";
import { CityScene } from "../three/CityScene";

export type SocialTab = "policy" | "friends" | "trade" | "contest" | "homework";

/** One panel for everything the student does with the class: policy, friends, trade, contest, homework. */
export function SocialPanel({ city, gold, research, me, onCity, onVisit, initialTab = "friends" }: {
  city: CityDTO; gold: number; research: number; me: string; onCity: (c: CityDTO) => void; onVisit: (studentId: string) => void; initialTab?: SocialTab;
}) {
  const { t } = useT();
  const [tab, setTab] = useState<SocialTab>(initialTab);
  const tabs: { k: SocialTab; icon: React.ReactNode; label: string }[] = [
    { k: "friends", icon: <Users className="size-4" />, label: t("tabFriends") },
    { k: "trade", icon: <ArrowRightLeft className="size-4" />, label: t("tabTrade") },
    { k: "contest", icon: <Trophy className="size-4" />, label: t("tabContest") },
    { k: "homework", icon: <BookMarked className="size-4" />, label: t("tabHomework") },
    { k: "policy", icon: <Landmark className="size-4" />, label: t("tabPolicy") },
  ];
  return (
    <div className="space-y-4">
      <div className="flex gap-1 overflow-x-auto rounded-xl border border-white/10 bg-white/5 p-0.5">
        {tabs.map((x) => (
          <button key={x.k} onClick={() => setTab(x.k)} data-testid={`social-${x.k}`} className={cx("flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium", tab === x.k ? "bg-accent text-white" : "text-slate-400 hover:text-white")}>{x.icon}{x.label}</button>
        ))}
      </div>
      {tab === "policy" && <Policy city={city} onCity={onCity} />}
      {tab === "friends" && <Friends onVisit={onVisit} />}
      {tab === "trade" && <Trade gold={gold} research={research} me={me} />}
      {tab === "contest" && <Contest />}
      {tab === "homework" && <Homework />}
    </div>
  );
}

// ───────────── Policy: taxes ─────────────
function Policy({ city, onCity }: { city: CityDTO; onCity: (c: CityDTO) => void }) {
  const { t, err } = useT();
  const [rate, setRate] = useState(city.taxRate ?? 10);
  const [busy, setBusy] = useState(false);
  const e = taxEffect(rate);
  const changed = rate !== (city.taxRate ?? 10);
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-300">{t("taxIntro")}</p>
      <div className="rounded-xl bg-white/5 p-4">
        <div className="flex items-center justify-between text-sm"><span className="text-slate-300">{t("taxRate")}</span><span className="text-2xl font-bold tabular-nums text-white">{rate}%</span></div>
        <input type="range" min={TAX_MIN} max={TAX_MAX} value={rate} onChange={(ev) => setRate(Number(ev.target.value))} className="mt-3 w-full accent-amber-400" data-testid="tax-slider" />
        <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-lg bg-white/5 p-2"><div className="text-xs text-slate-400">{t("taxIncome")}</div><div className={cx("text-lg font-semibold", e.incomeFactor >= 1 ? "text-emerald-300" : "text-rose-300")}>×{e.incomeFactor.toFixed(2)}</div></div>
          <div className="rounded-lg bg-white/5 p-2"><div className="text-xs text-slate-400">{t("taxHappiness")}</div><div className={cx("text-lg font-semibold", e.happinessDelta >= 0 ? "text-emerald-300" : "text-rose-300")}>{e.happinessDelta >= 0 ? "+" : ""}{e.happinessDelta}</div></div>
        </div>
        <p className="mt-3 text-xs text-slate-400">{t("taxHint")}</p>
      </div>
      <div className="flex items-center gap-3 text-sm text-slate-300">
        <span>{t("nowIncome")}: <b className="text-amber-300">+{fmt(city.incomePerHour)}/{t("perHourShort")}</b> · 😊 {city.happiness}%</span>
        <span className="flex-1" />
        <Button disabled={!changed} loading={busy} data-testid="tax-save" onClick={async () => {
          setBusy(true);
          try { const r = await api<{ city: CityDTO }>("/play/city/tax", { method: "PATCH", body: { rate } }); onCity(r.city); toast(t("saved"), "success"); }
          catch (x) { toast(err(x), "error"); } finally { setBusy(false); }
        }}>{t("save")}</Button>
      </div>
    </div>
  );
}

// ───────────── Friends' cities ─────────────
interface Mate { studentId: string; fullName: string; avatar: string; city: { name: string; level: number; buildings: number; reactions: number } }
function Friends({ onVisit }: { onVisit: (id: string) => void }) {
  const { t } = useT();
  const [list, setList] = useState<Mate[] | null>(null);
  useEffect(() => { api<Mate[]>("/play/classmates").then(setList).catch(() => setList([])); }, []);
  if (!list) return <PageLoader />;
  if (!list.length) return <p className="py-6 text-center text-sm text-slate-400">{t("noClassmates")}</p>;
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {list.map((m) => (
        <button key={m.studentId} onClick={() => onVisit(m.studentId)} className="flex items-center gap-3 rounded-xl bg-white/5 p-3 text-left ring-1 ring-white/10 hover:bg-white/10" data-testid="visit-friend">
          <AvatarImg avatar={m.avatar} className="size-10" />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium text-white">{m.fullName}</div>
            <div className="text-xs text-slate-400">{m.city.name} · {t("level")} {m.city.level} · 🏠 {m.city.buildings}{m.city.reactions ? ` · ❤️ ${m.city.reactions}` : ""}</div>
          </div>
          <span className="text-xs text-sky-300">{t("visit")} →</span>
        </button>
      ))}
    </div>
  );
}

/** A classmate's city, read-only, with emoji reactions. Replaces the game view while open. */
export function VisitCity({ studentId, defs, quality, onBack }: { studentId: string; defs: Map<string, BuildingDefinitionDTO>; quality: "low" | "high"; onBack: () => void }) {
  const { t, err } = useT();
  const [data, setData] = useState<{ owner: { fullName: string; avatar: string }; city: CityDTO; reactions: Record<string, number>; mine: string | null } | null>(null);
  const load = useCallback(() => api<NonNullable<typeof data>>(`/play/classmates/${studentId}/city`).then(setData).catch((e) => { toast(err(e), "error"); onBack(); }), [studentId, err, onBack]);
  useEffect(() => { load(); }, [load]);
  if (!data) return <div className="fixed inset-0 z-30 bg-navy-950"><PageLoader /></div>;
  const react = async (emoji: string) => {
    try { await api(`/play/classmates/${studentId}/react`, { body: { emoji: data.mine === emoji ? null : emoji } }); load(); } catch (e) { toast(err(e), "error"); }
  };
  return (
    <div className="fixed inset-0 z-30 bg-navy-950" data-testid="visit-city">
      <CityScene city={data.city} defs={defs} quality={quality} readOnly />
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start gap-2 p-3">
        <Button className="pointer-events-auto" variant="secondary" onClick={onBack} data-testid="visit-back"><ArrowLeft className="size-4" /> {t("backToMyCity")}</Button>
        <div className="pointer-events-auto flex items-center gap-2 rounded-xl bg-navy-900/85 px-3 py-2 ring-1 ring-white/10 backdrop-blur">
          <AvatarImg avatar={data.owner.avatar} className="size-8" />
          <div><div className="text-sm font-semibold text-white">{data.owner.fullName}</div><div className="text-xs text-slate-400">{data.city.name} · {t("level")} {data.city.level} · 👥 {fmt(data.city.population)} · 😊 {data.city.happiness}%</div></div>
        </div>
      </div>
      <div className="absolute inset-x-0 bottom-4 flex justify-center">
        <div className="flex gap-1 rounded-2xl bg-navy-900/90 p-1.5 ring-1 ring-white/10 backdrop-blur">
          {CITY_REACTIONS.map((e) => (
            <button key={e} onClick={() => react(e)} className={cx("flex items-center gap-1 rounded-xl px-3 py-2 text-xl transition", data.mine === e ? "bg-accent/40 ring-1 ring-accent" : "hover:bg-white/10")} data-testid={`react-${e}`}>
              {e}<span className="text-xs tabular-nums text-slate-300">{data.reactions[e] ?? 0}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ───────────── Trade ─────────────
interface Offer { id: string; from: { id: string; fullName: string; avatar: string }; to: { id: string; fullName: string } | null; giveGold: number; giveResearch: number; wantGold: number; wantResearch: number; status: string; createdAt: string; doneAt: string | null }
const Amount = ({ g, r }: { g: number; r: number }) => <span className="inline-flex items-center gap-1 font-semibold">{g > 0 && <><Coins className="size-3.5 text-amber-300" />{fmt(g)}</>}{r > 0 && <><FlaskConical className="size-3.5 text-sky-300" />{fmt(r)}</>}</span>;

function Trade({ gold, research, me }: { gold: number; research: number; me: string }) {
  const { t, err } = useT();
  const [data, setData] = useState<{ open: Offer[]; history: Offer[] } | null>(null);
  const [give, setGive] = useState<"gold" | "research">("gold");
  const [giveN, setGiveN] = useState(50);
  const [wantN, setWantN] = useState(10);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<{ open: Offer[]; history: Offer[] }>("/play/trades").then(setData).catch(() => setData({ open: [], history: [] })), []);
  useEffect(() => {
    load();
    const s = getSocket();
    s?.on(EV.TRADES_CHANGED, load);
    return () => { s?.off(EV.TRADES_CHANGED, load); };
  }, [load]);
  const act = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); if (ok) toast(ok, "success"); load(); } catch (e) { toast(err(e), "error"); } };
  const body = give === "gold" ? { giveGold: giveN, wantResearch: wantN } : { giveResearch: giveN, wantGold: wantN };
  const enough = give === "gold" ? gold >= giveN : research >= giveN;
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-300">{t("tradeIntro")}</p>
      <div className="rounded-xl bg-white/5 p-3">
        <div className="mb-2 text-sm font-medium text-white">{t("newOffer")}</div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-400">{t("iGive")}</span>
          <Input type="number" min={1} value={giveN} onChange={(e) => setGiveN(Math.max(1, Number(e.target.value) || 1))} className="h-9 w-24" data-testid="trade-give" />
          <select value={give} onChange={(e) => setGive(e.target.value as "gold" | "research")} className="h-9 rounded-lg border border-white/10 bg-navy-900 px-2 text-white"><option value="gold">🪙 {t("gold")}</option><option value="research">🧪 {t("researchPts")}</option></select>
          <span className="text-slate-400">{t("iWant")}</span>
          <Input type="number" min={1} value={wantN} onChange={(e) => setWantN(Math.max(1, Number(e.target.value) || 1))} className="h-9 w-24" data-testid="trade-want" />
          <span className="text-white">{give === "gold" ? `🧪 ${t("researchPts")}` : `🪙 ${t("gold")}`}</span>
          <Button size="sm" loading={busy} disabled={!enough} data-testid="trade-create" onClick={async () => { setBusy(true); await act(() => api("/play/trades", { body }), t("offerPosted")); setBusy(false); }}>{t("post")}</Button>
        </div>
        {!enough && <p className="mt-1 text-xs text-rose-300">{t("notEnough")}</p>}
      </div>
      {!data ? <PageLoader /> : (
        <div className="space-y-2">
          {!data.open.length && <p className="text-center text-sm text-slate-500">{t("noOffers")}</p>}
          {data.open.map((o) => {
            const mine = o.from.id === me;
            return (
              <div key={o.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-white/5 p-3 text-sm ring-1 ring-white/10">
                <AvatarImg avatar={o.from.avatar} className="size-7" />
                <span className="text-slate-200">{mine ? t("you") : o.from.fullName}</span>
                <span className="text-slate-400">{t("gives")}</span><Amount g={o.giveGold} r={o.giveResearch} />
                <span className="text-slate-400">{t("for")}</span><Amount g={o.wantGold} r={o.wantResearch} />
                <span className="flex-1" />
                {mine ? <Button size="sm" variant="ghost" onClick={() => act(() => api(`/play/trades/${o.id}/cancel`, { body: {} }))}>{t("cancel")}</Button>
                  : <Button size="sm" data-testid="trade-accept" onClick={() => act(() => api(`/play/trades/${o.id}/accept`, { body: {} }), t("tradeDone"))}>{t("accept")}</Button>}
              </div>
            );
          })}
          {data.history.length > 0 && <div className="pt-2 text-xs uppercase tracking-wide text-slate-500">{t("tradeHistory")}</div>}
          {data.history.map((o) => (
            <div key={o.id} className="flex flex-wrap items-center gap-2 px-1 text-xs text-slate-400">
              ✓ {o.from.fullName} → {o.to?.fullName}: <Amount g={o.giveGold} r={o.giveResearch} /> ⇄ <Amount g={o.wantGold} r={o.wantResearch} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────── Contest: group vs group + seasonal challenge ─────────────
interface Season { id: string; icon: string; title: Localized; text: Localized; goal: number; reward: number; endsAt: string; progress: number; claimed: boolean }
interface Comp { myClassId?: string; weekStart: string; standings: { id: string; name: string; students: number; correct: number; perStudent: number }[]; lastWinner: { id: string; name: string } | null }

export function Contest() {
  const { t, loc, err } = useT();
  const [comp, setComp] = useState<Comp | null>(null);
  const [season, setSeason] = useState<Season | null | undefined>(undefined);
  useEffect(() => {
    api<Comp>("/play/competition").then(setComp).catch(() => setComp({ weekStart: "", standings: [], lastWinner: null }));
    api<Season | null>("/play/season").then(setSeason).catch(() => setSeason(null));
  }, []);
  return (
    <div className="space-y-4">
      {season && (
        <div className="rounded-xl bg-gradient-to-br from-amber-400/15 to-rose-400/10 p-4 ring-1 ring-amber-300/30" data-testid="season">
          <div className="flex items-center gap-2"><span className="text-2xl">{season.icon}</span><div className="flex-1"><div className="font-semibold text-white">{loc(season.title)}</div><div className="text-xs text-slate-300">{loc(season.text)}</div></div><Badge tone="amber">+{fmt(season.reward)} 🪙</Badge></div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full bg-amber-400" style={{ width: `${(season.progress / season.goal) * 100}%` }} /></div>
          <div className="mt-1.5 flex items-center justify-between text-xs text-slate-300">
            <span>{season.progress}/{season.goal} · {t("until")} {new Date(season.endsAt).toLocaleDateString()}</span>
            {season.claimed ? <span className="text-emerald-300">✓ {t("claimed")}</span>
              : <Button size="sm" variant="gold" disabled={season.progress < season.goal} onClick={async () => { try { setSeason(await api<Season>("/play/season/claim", { body: {} })); toast(`+${season.reward} 🪙`, "gold"); } catch (e) { toast(err(e), "error"); } }}>{t("claim")}</Button>}
          </div>
        </div>
      )}
      <div>
        <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold text-white">🏁 {t("groupContest")}</h3>{comp?.lastWinner && <span className="text-xs text-amber-200">🏆 {t("lastWeekWinner")}: {comp.lastWinner.name}</span>}</div>
        <p className="mb-2 text-xs text-slate-400">{t("groupContestHint")}</p>
        {!comp ? <PageLoader /> : comp.standings.length < 2 ? <p className="text-sm text-slate-400">{t("contestOneGroup")}</p> : null}
        <div className="space-y-1.5">
          {comp?.standings.map((g, i) => (
            <div key={g.id} className={cx("flex items-center gap-3 rounded-xl px-3 py-2 text-sm", g.id === comp.myClassId ? "bg-accent/15 ring-1 ring-accent/40" : "bg-white/5")}>
              <span className="w-6 text-center text-lg">{["🥇", "🥈", "🥉"][i] ?? i + 1}</span>
              <span className="flex-1 truncate text-white">{g.name}</span>
              <span className="text-xs tabular-nums text-slate-400">{g.correct} ✓ · {g.students} 👤</span>
              <span className="w-16 text-right font-semibold tabular-nums text-amber-300">{g.perStudent}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ───────────── Homework ─────────────
interface Hw { id: string; title: string; description: string; dueAt: string | null; maxGold: number; mine: { text: string; imageUrl: string | null; submittedAt: string; grade: number | null; feedback: string | null; gradedAt: string | null } | null }

/** Shrinks a photo in the browser before sending (phone photos are 3–8 MB). */
async function shrink(file: File): Promise<Blob> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1400 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("image"))), "image/jpeg", 0.72));
}

function Homework() {
  const { t, err } = useT();
  const [list, setList] = useState<Hw[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => api<Hw[]>("/play/homework").then(setList).catch(() => setList([])), []);
  useEffect(() => {
    load();
    const s = getSocket();
    s?.on(EV.HOMEWORK_CHANGED, load);
    return () => { s?.off(EV.HOMEWORK_CHANGED, load); };
  }, [load]);
  if (!list) return <PageLoader />;
  if (!list.length) return <p className="py-6 text-center text-sm text-slate-400">{t("noHomework")}</p>;
  return (
    <div className="space-y-2">
      {list.map((h) => <HomeworkItem key={h.id} h={h} open={open === h.id} onToggle={() => setOpen(open === h.id ? null : h.id)} onSent={load} err={err} />)}
    </div>
  );
}

function HomeworkItem({ h, open, onToggle, onSent, err }: { h: Hw; open: boolean; onToggle: () => void; onSent: () => void; err: (e: unknown) => string }) {
  const { t } = useT();
  const [text, setText] = useState(h.mine?.text ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const late = h.dueAt && new Date(h.dueAt) < new Date();
  return (
    <div className="rounded-xl bg-white/5 ring-1 ring-white/10" data-testid="homework-item">
      <button onClick={onToggle} className="flex w-full items-start gap-2 p-3 text-left">
        <div className="min-w-0 flex-1">
          <div className="font-medium text-white">{h.title}</div>
          <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-slate-400">
            {h.dueAt && <span className={late ? "text-rose-300" : ""}>⏰ {new Date(h.dueAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</span>}
            <span>🪙 {t("upTo")} {h.maxGold}</span>
          </div>
        </div>
        {h.mine?.gradedAt ? <Badge tone="green">{t("gradeCol")}: {h.mine.grade}</Badge> : h.mine ? <Badge tone="blue">{t("sent")}</Badge> : <Badge tone="amber">{t("todo")}</Badge>}
      </button>
      {open && (
        <div className="space-y-3 border-t border-white/10 p-3">
          {h.description && <p className="whitespace-pre-wrap text-sm text-slate-300">{h.description}</p>}
          {h.mine?.gradedAt ? (
            <div className="rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-100">{t("gradeCol")}: <b>{h.mine.grade}</b>{h.mine.feedback && <> — {h.mine.feedback}</>}</div>
          ) : (
            <>
              <Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={t("homeworkAnswer")} className="min-h-28 font-mono text-sm" data-testid="homework-text" />
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-sm text-white hover:bg-white/15">
                  <Camera className="size-4" /> {file ? file.name.slice(0, 24) : t("attachPhoto")}
                  <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                </label>
                {h.mine?.imageUrl && !file && <span className="text-xs text-slate-400">📎 {t("photoSent")}</span>}
                <span className="flex-1" />
                <Button loading={busy} disabled={!text.trim() && !file && !h.mine?.imageUrl} data-testid="homework-send" onClick={async () => {
                  setBusy(true);
                  try {
                    const form = new FormData();
                    form.append("text", text);
                    if (file) form.append("photo", await shrink(file), "photo.jpg");
                    await api(`/play/homework/${h.id}/submit`, { form });
                    toast(t("homeworkSent"), "success"); setFile(null); onSent();
                  } catch (e) { toast(err(e), "error"); } finally { setBusy(false); }
                }}>{h.mine ? t("resend") : t("send")}</Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
