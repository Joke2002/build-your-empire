import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { PageLoader, Toaster } from "./components/ui";
import { useLang } from "./i18n";
import { useAuth } from "./store/auth";
import { Landing, StudentLogin, TeacherAuth } from "./pages/Public";
import { Join } from "./pages/Join";

const TeacherApp = lazy(() => import("./pages/teacher/TeacherApp"));
const Game = lazy(() => import("./pages/student/Game"));
const DevThumbs = lazy(() => import("./dev/DevThumbs"));

function RequireRole({ role, children }: { role: "TEACHER" | "STUDENT"; children: ReactNode }) {
  const { user, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <PageLoader />;
  if (!user) return <Navigate to={role === "TEACHER" ? "/teacher/login" : "/login"} state={{ from: loc.pathname }} replace />;
  if (user.role !== role) return <Navigate to={user.role === "TEACHER" ? "/teacher" : "/play"} replace />;
  return <>{children}</>;
}

export function App() {
  const bootstrap = useAuth((s) => s.bootstrap);
  const lang = useLang((s) => s.lang);
  useEffect(() => { bootstrap(); }, [bootstrap]);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  return (
    <>
      <Toaster />
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/teacher/login" element={<TeacherAuth mode="login" />} />
          <Route path="/teacher/register" element={<TeacherAuth mode="register" />} />
          <Route path="/join" element={<Join />} />
          <Route path="/login" element={<StudentLogin />} />
          <Route path="/teacher/*" element={<RequireRole role="TEACHER"><TeacherApp /></RequireRole>} />
          <Route path="/play" element={<RequireRole role="STUDENT"><Game /></RequireRole>} />
          {import.meta.env.DEV && <Route path="/dev/thumbs" element={<DevThumbs />} />}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  );
}
