import { useState } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import { BarChart3, BookMarked, BookOpen, ClipboardList, GraduationCap, LayoutDashboard, LogOut, Menu, NotebookPen, Presentation, Settings, Trophy, Users, X } from "lucide-react";
import { LanguageSwitcher, cx } from "../../components/ui";
import { useT } from "../../i18n";
import { useAuth } from "../../store/auth";
import { ClassDetail, Classes } from "./Classes";
import { Courses } from "./Courses";
import { Dashboard } from "./Dashboard";
import { Analytics, Leaderboard, SettingsPage } from "./Insights";
import { LessonLive, Lessons } from "./Lessons";
import { QuestionBank } from "./Questions";
import { StudentCity } from "./StudentCity";
import { Students } from "./Students";
import { Tests } from "./Tests";
import { HomeworkPage, Projector } from "./Extras";

const NAV = [
  { to: "/teacher", key: "navDashboard", icon: LayoutDashboard, end: true },
  { to: "/teacher/classes", key: "navClasses", icon: GraduationCap },
  { to: "/teacher/students", key: "navStudents", icon: Users },
  { to: "/teacher/courses", key: "navCourses", icon: BookMarked },
  { to: "/teacher/tests", key: "navTests", icon: ClipboardList },
  { to: "/teacher/homework", key: "navHomework", icon: NotebookPen },
  { to: "/teacher/questions", key: "navQuestions", icon: BookOpen },
  { to: "/teacher/lessons", key: "navLessons", icon: Presentation },
  { to: "/teacher/leaderboard", key: "navLeaderboard", icon: Trophy },
  { to: "/teacher/analytics", key: "navAnalytics", icon: BarChart3 },
  { to: "/teacher/settings", key: "navSettings", icon: Settings },
] as const;

export default function TeacherApp() {
  const { t } = useT();
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const nav = (
    <nav className="flex flex-1 flex-col gap-1">
      {NAV.map((n) => (
        <NavLink key={n.to} to={n.to} end={"end" in n} onClick={() => setOpen(false)}
          className={({ isActive }) => cx("flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition", isActive ? "bg-accent/15 text-white ring-1 ring-accent/30" : "text-slate-400 hover:bg-white/5 hover:text-white")}>
          <n.icon className="size-[18px]" /> {t(n.key)}
        </NavLink>
      ))}
    </nav>
  );
  const sidebar = (
    <div className="flex h-full flex-col gap-6 p-4">
      <div className="flex items-center gap-2.5 px-2 pt-1">
        <img src="/favicon.svg" alt="" className="size-9" />
        <div className="leading-tight"><div className="font-semibold text-white">{t("appName")}</div><div className="text-xs text-slate-500">{user?.fullName}</div></div>
      </div>
      {nav}
      <div className="space-y-3 border-t border-white/8 pt-4">
        <LanguageSwitcher />
        <button onClick={logout} className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-slate-400 hover:bg-white/5 hover:text-white"><LogOut className="size-4" /> {t("logout")}</button>
      </div>
    </div>
  );
  return (
    <div className="flex min-h-full">
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 border-r border-white/8 bg-navy-950/40 lg:block">{sidebar}</aside>
      {open && <div className="fixed inset-0 z-40 bg-navy-950/70 lg:hidden" onClick={() => setOpen(false)}><aside className="h-full w-72 border-r border-white/8 bg-navy-900" onClick={(e) => e.stopPropagation()}>{sidebar}</aside></div>}
      <div className="min-w-0 flex-1">
        <div className="sticky top-0 z-30 flex items-center justify-between border-b border-white/8 bg-navy-900/80 px-4 py-3 backdrop-blur lg:hidden">
          <button onClick={() => setOpen(!open)} className="rounded-lg p-1.5 text-slate-300 hover:bg-white/8" aria-label={t("menu")}>{open ? <X /> : <Menu />}</button>
          <span className="font-semibold text-white">{t("appName")}</span>
          <span className="w-8" />
        </div>
        <main className="mx-auto max-w-7xl p-4 sm:p-6 lg:p-8">
          <Routes>
            <Route index element={<Dashboard />} />
            <Route path="classes" element={<Classes />} />
            <Route path="classes/:id" element={<ClassDetail />} />
            <Route path="students" element={<Students />} />
            <Route path="students/:id" element={<StudentCity />} />
            <Route path="courses" element={<Courses />} />
            <Route path="tests" element={<Tests />} />
            <Route path="questions" element={<QuestionBank />} />
            <Route path="lessons" element={<Lessons />} />
            <Route path="lessons/:id" element={<LessonLive />} />
            <Route path="leaderboard" element={<Leaderboard />} />
            <Route path="analytics" element={<Analytics />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="homework" element={<HomeworkPage />} />
            <Route path="projector" element={<Projector />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
