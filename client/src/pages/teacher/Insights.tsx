import { useEffect, useState } from "react";
import { Medal } from "lucide-react";
import { AvatarImg, Card, Empty, Field, LanguageSwitcher, PageLoader, Select, cx, fmt } from "../../components/ui";
import { BackupCard } from "./Extras";
import { useT } from "../../i18n";
import { useAuth } from "../../store/auth";
import { ChangePasswordButton } from "../../components/ChangePassword";
import { useQuality } from "../../store/catalog";
import { Bar, PageHeader, useApi } from "./shared";

export const LB_CATEGORIES = ["EDUCATION", "CORRECT", "GOLD_EARNED", "TECH", "CITY", "MISSIONS"] as const;
interface LB { rows: { studentId: string; fullName: string; avatar: string; score: number; detail: string | null; rank: number }[] }

export function LeaderboardTable({ data }: { data: LB | null }) {
  const { t } = useT();
  if (!data) return <PageLoader />;
  if (!data.rows.length) return <Empty>{t("noData")}</Empty>;
  return (
    <div className="space-y-1.5">
      {data.rows.map((r) => (
        <div key={r.studentId} className={cx("flex items-center gap-3 rounded-xl px-3 py-2", r.rank <= 3 && r.score > 0 ? "bg-amber-400/8 ring-1 ring-amber-300/15" : "bg-white/[.03]")}>
          <span className={cx("w-8 shrink-0 text-center text-lg font-bold", r.score > 0 && r.rank === 1 ? "text-amber-300" : r.score > 0 && r.rank === 2 ? "text-slate-300" : r.score > 0 && r.rank === 3 ? "text-orange-400" : "text-slate-500")}>{r.rank <= 3 && r.score > 0 ? <Medal className="mx-auto size-5" /> : r.rank}</span>
          <AvatarImg avatar={r.avatar} className="size-9" />
          <span className="min-w-0 flex-1 truncate text-sm text-white">{r.fullName}</span>
          {r.detail && <span className="hidden text-xs text-slate-400 sm:inline">{r.detail}</span>}
          <span className="w-20 text-right font-semibold tabular-nums text-white">{fmt(r.score)}</span>
        </div>
      ))}
    </div>
  );
}

export function Leaderboard() {
  const { t } = useT();
  const classes = useApi<{ id: string; name: string }[]>("/teacher/classes");
  const [classId, setClassId] = useState("");
  const [category, setCategory] = useState("EDUCATION");
  const [period, setPeriod] = useState("all");
  const [lessonId, setLessonId] = useState("");
  useEffect(() => { if (!classId && classes.data?.[0]) setClassId(classes.data[0].id); }, [classes.data, classId]);
  const lessons = useApi<{ id: string; title: string }[]>(classId ? `/teacher/lessons?classId=${classId}` : null);
  const qs = `category=${category}&period=${period}${period === "lesson" && lessonId ? `&lessonId=${lessonId}` : ""}`;
  const { data } = useApi<LB>(classId && (period !== "lesson" || lessonId) ? `/teacher/classes/${classId}/leaderboard?${qs}` : null);
  return (
    <div className="animate-in">
      <PageHeader title={t("navLeaderboard")} />
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-4">
        <Field label={t("className")}><Select value={classId} onChange={(e) => setClassId(e.target.value)}>{classes.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label={t("category")}><Select value={category} onChange={(e) => setCategory(e.target.value)}>{LB_CATEGORIES.map((c) => <option key={c} value={c}>{t(`lb.${c}`)}</option>)}</Select></Field>
        <Field label={t("period")}><Select value={period} onChange={(e) => setPeriod(e.target.value)}>{["all", "week", "lesson"].map((p) => <option key={p} value={p}>{t(`p.${p}`)}</option>)}</Select></Field>
        {period === "lesson" && <Field label={t("navLessons")}><Select value={lessonId} onChange={(e) => setLessonId(e.target.value)}><option value="">—</option>{lessons.data?.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</Select></Field>}
      </Card>
      <Card className="p-4">{classId ? <LeaderboardTable data={data} /> : <Empty>{t("noData")}</Empty>}</Card>
    </div>
  );
}

interface AnalyticsData {
  students: number;
  byCourse: { course: string | null; color: string | null; total: number; correct: number; accuracy: number }[];
  byDifficulty: { difficulty: string; total: number; accuracy: number }[];
  perDay: { day: string; total: number; correct: number }[];
  hardestQuestions: { id: string; prompt: string; course: string | null; total: number; accuracy: number }[];
}

export function Analytics() {
  const { t } = useT();
  const classes = useApi<{ id: string; name: string }[]>("/teacher/classes");
  const [classId, setClassId] = useState("");
  const { data } = useApi<AnalyticsData>(classId ? `/teacher/classes/${classId}/stats` : "/teacher/analytics");
  const maxDay = Math.max(1, ...(data?.perDay.map((d) => d.total) ?? [1]));
  return (
    <div className="animate-in">
      <PageHeader title={t("navAnalytics")} actions={<Select value={classId} onChange={(e) => setClassId(e.target.value)} className="w-56"><option value="">{t("allClasses")}</option>{classes.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>} />
      {!data ? <PageLoader /> : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-5 lg:col-span-2">
            <h3 className="mb-4 text-sm font-semibold text-white">{t("answersPerDay")}</h3>
            {data.perDay.length ? (
              <div className="flex h-44 items-stretch gap-1.5">
                {data.perDay.map((d) => (
                  <div key={d.day} className="flex min-w-0 max-w-16 flex-1 flex-col items-center gap-1" title={`${d.day}: ${d.correct}/${d.total}`}>
                    <span className="text-[10px] tabular-nums text-slate-400">{d.total}</span>
                    <div className="relative w-full flex-1">
                      <div className="absolute inset-x-0 bottom-0 flex flex-col overflow-hidden rounded-t-md" style={{ height: `${(d.total / maxDay) * 100}%` }}>
                        <div className="w-full bg-rose-400/50" style={{ flexGrow: d.total - d.correct }} />
                        <div className="w-full bg-emerald-400/80" style={{ flexGrow: d.correct }} />
                      </div>
                    </div>
                    <span className="text-[10px] text-slate-500">{d.day.slice(5)}</span>
                  </div>
                ))}
              </div>
            ) : <Empty>{t("noData")}</Empty>}
          </Card>
          <Card className="p-5">
            <h3 className="mb-4 text-sm font-semibold text-white">{t("byCourse")}</h3>
            <div className="space-y-3">{data.byCourse.length ? data.byCourse.map((s) => (
              <div key={s.course ?? "-"} className="grid grid-cols-[130px_1fr_90px] items-center gap-3 text-sm"><span className="flex min-w-0 items-center gap-1.5 truncate text-slate-300"><span className="size-2 shrink-0 rounded-full" style={{ background: s.color ?? "#64748b" }} />{s.course ?? t("noCourse")}</span><Bar value={s.accuracy} color={s.accuracy >= 70 ? "bg-emerald-400" : s.accuracy >= 45 ? "bg-amber-400" : "bg-rose-400"} /><span className="text-right tabular-nums text-slate-400">{s.accuracy}% · {s.total}</span></div>
            )) : <Empty>{t("noData")}</Empty>}</div>
          </Card>
          <Card className="p-5">
            <h3 className="mb-4 text-sm font-semibold text-white">{t("byDifficulty")}</h3>
            <div className="space-y-3">{data.byDifficulty.length ? data.byDifficulty.map((s) => (
              <div key={s.difficulty} className="grid grid-cols-[130px_1fr_90px] items-center gap-3 text-sm"><span className="text-slate-300">{t(`d.${s.difficulty}`)}</span><Bar value={s.accuracy} /><span className="text-right tabular-nums text-slate-400">{s.accuracy}% · {s.total}</span></div>
            )) : <Empty>{t("noData")}</Empty>}</div>
          </Card>
          <Card className="p-5 lg:col-span-2">
            <h3 className="mb-3 text-sm font-semibold text-white">{t("hardestQuestions")}</h3>
            {data.hardestQuestions.length ? <ul className="space-y-2">{data.hardestQuestions.map((q) => <li key={q.id} className="flex items-center justify-between gap-3 rounded-xl bg-white/[.03] px-3 py-2 text-sm"><span className="min-w-0 text-slate-200">{q.prompt}{q.course && <span className="ml-2 text-xs text-slate-500">· {q.course}</span>}</span><span className="shrink-0 tabular-nums text-rose-300">{q.accuracy}% ({q.total})</span></li>)}</ul> : <Empty>{t("noData")}</Empty>}
          </Card>
        </div>
      )}
    </div>
  );
}

export function SettingsPage() {
  const { t } = useT();
  const user = useAuth((s) => s.user);
  const { quality, setQuality } = useQuality();
  return (
    <div className="animate-in max-w-xl">
      <PageHeader title={t("navSettings")} />
      <Card className="space-y-5 p-5">
        <div><div className="text-xs uppercase tracking-wide text-slate-400">{t("profile")}</div><div className="mt-1 text-white">{user?.fullName}</div>{user?.role === "TEACHER" && <div className="text-sm text-slate-400">{user.email}</div>}</div>
        <ChangePasswordButton />
        <Field label={t("interfaceLanguage")}><div><LanguageSwitcher /></div></Field>
        <Field label={`${t("graphics")} — ${t("quality")}`}>
          <Select value={quality} onChange={(e) => setQuality(e.target.value as "low" | "high")}><option value="high">{t("high")}</option><option value="low">{t("low")}</option></Select>
        </Field>
      </Card>
      {user?.role === "TEACHER" && <div className="mt-4"><BackupCard /></div>}
    </div>
  );
}
