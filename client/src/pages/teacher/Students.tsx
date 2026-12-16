import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import type { StudentCardDTO } from "@empire/shared";
import { Empty, Input, PageLoader, Select } from "../../components/ui";
import { useT } from "../../i18n";
import { PageHeader, StudentCard, useApi, useLiveStudents } from "./shared";

/** All enrolled students as visual profile cards. Each card opens that student's real saved city. */
export function Students() {
  const { t } = useT();
  const [classId, setClassId] = useState("");
  const [q, setQ] = useState("");
  const { data, loading } = useApi<{ classes: { id: string; name: string }[]; students: StudentCardDTO[] }>(`/teacher/students${classId ? `?classId=${classId}` : ""}`);
  const ids = useMemo(() => (classId ? [classId] : data?.classes.map((c) => c.id) ?? []), [classId, data]);
  const [cards] = useLiveStudents(ids, data?.students);
  const shown = cards.filter((c) => (!classId || c.classId === classId) && c.fullName.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="animate-in">
      <PageHeader title={t("navStudents")} subtitle={`${shown.length} • ${shown.filter((s) => s.online).length} ${t("online").toLowerCase()}`}
        actions={<>
          <div className="relative"><Search className="absolute left-3 top-3 size-4 text-slate-500" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} className="w-56 pl-9" /></div>
          <Select value={classId} onChange={(e) => setClassId(e.target.value)} className="w-56">
            <option value="">{t("allClasses")}</option>
            {data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </>} />
      {loading && !data ? <PageLoader /> : shown.length ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{shown.map((s) => <StudentCard key={s.id} s={s} />)}</div>
      ) : <Empty>{t("noStudents")}</Empty>}
    </div>
  );
}
