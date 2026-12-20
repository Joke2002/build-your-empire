import { useMemo } from "react";
import { Link } from "react-router-dom";
import { Activity, BookCheck, GraduationCap, Presentation, Target, Users } from "lucide-react";
import type { StudentCardDTO } from "@empire/shared";
import { Button, Card, Empty, PageLoader, Stat, fmt } from "../../components/ui";
import { useT } from "../../i18n";
import { useAuth } from "../../store/auth";
import { PageHeader, StudentCard, useApi, useLiveStudents } from "./shared";
import { RemindersCard } from "./TeacherTools";
import { ProjectorButton } from "./Extras";

interface DashboardData { totalClasses: number; totalStudents: number; online: number; activeLessons: number; totalAnswers: number; accuracy: number | null; recentStudents: StudentCardDTO[] }
interface ClassRow { id: string; name: string; accessCode: string; studentCount: number; online: number; activeLesson: unknown }

export function Dashboard() {
  const { t } = useT();
  const user = useAuth((s) => s.user);
  const { data, reload } = useApi<DashboardData>("/teacher/dashboard");
  const { data: classes } = useApi<ClassRow[]>("/teacher/classes");
  const classIds = useMemo(() => classes?.map((c) => c.id) ?? [], [classes]);
  const [recent] = useLiveStudents(classIds, data?.recentStudents, (ev) => { if (ev === "student:online" || ev === "student:offline" || ev === "answer:submitted" || ev.startsWith("lesson:")) reload(); });
  if (!data) return <PageLoader />;
  return (
    <div className="animate-in">
      <PageHeader title={`${t("welcome")}, ${user?.fullName ?? ""}`} actions={<><ProjectorButton /><Link to="/teacher/classes"><Button>{t("newClass")}</Button></Link></>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label={t("totalClasses")} value={data.totalClasses} icon={<GraduationCap className="size-4" />} />
        <Stat label={t("totalStudents")} value={data.totalStudents} icon={<Users className="size-4" />} />
        <Stat label={t("studentsOnline")} value={data.online} icon={<Activity className="size-4" />} tone="text-emerald-300" />
        <Stat label={t("activeLessons")} value={data.activeLessons} icon={<Presentation className="size-4" />} tone="text-sky-300" />
        <Stat label={t("questionsAnswered")} value={fmt(data.totalAnswers)} icon={<BookCheck className="size-4" />} />
        <Stat label={t("classPerformance")} value={data.accuracy === null ? "—" : `${data.accuracy}%`} icon={<Target className="size-4" />} tone="text-amber-300" />
      </div>
      <RemindersCard />

      <div className="mt-8 grid gap-6 xl:grid-cols-[1fr_320px]">
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">{t("recentlyActive")}</h2>
          {recent.length ? (
            <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">{recent.map((s) => <StudentCard key={s.id} s={s} />)}</div>
          ) : <Empty>{t("noStudentsYet")}</Empty>}
        </section>
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">{t("navClasses")}</h2>
          <div className="space-y-2">
            {classes?.map((c) => (
              <Link key={c.id} to={`/teacher/classes/${c.id}`}>
                <Card className="mb-2 flex items-center justify-between p-4 transition hover:border-accent/40">
                  <div>
                    <div className="font-medium text-white">{c.name}</div>
                    <div className="text-xs text-slate-400">{c.studentCount} {t("students").toLowerCase()} • <span className="text-emerald-300">{c.online} {t("online").toLowerCase()}</span></div>
                  </div>
                  <span className="rounded-lg bg-white/5 px-2 py-1 font-mono text-sm tracking-widest text-sky-200">{c.accessCode}</span>
                </Card>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
