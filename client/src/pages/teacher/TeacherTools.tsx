import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { BellRing, BookOpenCheck, Copy, FileSpreadsheet, ListPlus, Printer } from "lucide-react";
import { GRADE_SCALE } from "@empire/shared";
import { Badge, Button, Card, Empty, Field, Modal, PageLoader, Select, Textarea, cx, toast } from "../../components/ui";
import { useT } from "../../i18n";
import { api } from "../../lib/api";
import { useApi } from "./shared";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Opens a print window with the given body (the teacher prints or saves it as PDF). */
export function openPrint(title: string, body: string, t: (k: string) => string) {
  const w = window.open("", "_blank");
  if (!w) { toast(t("popupBlocked"), "error"); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:24px;font-size:13pt;line-height:1.35}
    h1{font-size:17pt;margin:0 0 4px} .meta{color:#444;font-size:11pt;margin-bottom:14px}
    .q{break-inside:avoid;margin:0 0 12px} .q b{margin-right:4px} .opt{margin:2px 0 0 22px}
    pre{background:#f3f3f3;padding:6px 8px;border-radius:4px;font-size:11pt;white-space:pre-wrap}
    .line{display:inline-block;border-bottom:1px solid #333;min-width:220px;height:16px}
    .page{break-after:page} .page:last-child{break-after:auto}
    table{border-collapse:collapse;width:100%} td,th{border:1px solid #999;padding:4px 6px;font-size:11pt;text-align:left}
    .cards{display:grid;grid-template-columns:1fr 1fr;gap:10px} .card{border:1px dashed #555;padding:10px 12px;break-inside:avoid;border-radius:6px}
    .card .n{font-weight:bold;font-size:13pt} .card .l{font-family:monospace;font-size:14pt}
    .hint{margin-top:10px;font-size:10pt;color:#555}
    @media print{.noprint{display:none}}
  </style></head><body><div class="noprint" style="margin-bottom:12px"><button id="print-btn" style="font-size:14px;padding:6px 14px">🖨 ${esc(t("printNow"))}</button></div>${body}</body></html>`);
  w.document.close();
  // listener attached from here: the page's security policy forbids inline onclick handlers
  w.document.getElementById("print-btn")?.addEventListener("click", () => w.print());
  setTimeout(() => { try { w.focus(); w.print(); } catch { /* user prints manually */ } }, 400);
}

// ─────────────────────────── Printable test (variants A/B + answer key) ───────────────────────────

interface FullQuiz { id: string; title: string; description: string; course: string | null; timeLimitMin: number | null; questions: { id: string; type: string; prompt: string; codeSnippet: string | null; options: { text: string; isCorrect: boolean }[]; answerKey: { value?: number; accepted?: string[] } }[] }
const seeded = (seed: number) => { let s = seed % 2147483647 || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
function shuffled<T>(a: T[], r: () => number): T[] { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }
const LETTERS = "ABCDEFGH";

export function PrintTestButton({ quizId, size = "sm" }: { quizId: string; size?: "sm" | "md" }) {
  const { t, err } = useT();
  const [open, setOpen] = useState(false);
  const [variants, setVariants] = useState(2);
  const [busy, setBusy] = useState(false);
  const print = async () => {
    setBusy(true);
    try {
      const q = await api<FullQuiz>(`/teacher/quizzes/${quizId}/full`);
      const keys: string[] = [];
      const pages = Array.from({ length: variants }, (_, v) => {
        const r = seeded(97 + v * 7919);
        const qs = v === 0 ? q.questions : shuffled(q.questions, r);
        const key: string[] = [];
        const items = qs.map((x, i) => {
          const opts = x.options.length && v > 0 && x.type !== "TRUE_FALSE" ? shuffled(x.options, r) : x.options;
          const right = opts.findIndex((o) => o.isCorrect);
          key.push(`${i + 1}–${right >= 0 ? LETTERS[right] : (x.answerKey.value ?? x.answerKey.accepted?.[0] ?? "")}`);
          return `<div class="q"><div><b>${i + 1}.</b>${esc(x.prompt).replace(/\n/g, "<br>")}</div>${x.codeSnippet ? `<pre>${esc(x.codeSnippet)}</pre>` : ""}${opts.length
            ? opts.map((o, k) => `<div class="opt">☐ ${LETTERS[k]}) ${esc(o.text)}</div>`).join("")
            : `<div class="opt">${esc(t("answerLine"))}: <span class="line"></span></div>`}</div>`;
        }).join("");
        keys.push(`<tr><td><b>${variants > 1 ? `${t("variant")} ${LETTERS[v]}` : q.title}</b></td><td>${key.join(", ")}</td></tr>`);
        return `<div class="page"><h1>${esc(q.title)}${variants > 1 ? ` — ${t("variant")} ${LETTERS[v]}` : ""}</h1><div class="meta">${q.course ? `${esc(q.course)} · ` : ""}${t("questionsN").replace("{n}", String(q.questions.length))}${q.timeLimitMin ? ` · ⏱ ${q.timeLimitMin} ${t("minShort")}` : ""}<br>${esc(t("studentNameLine"))}: <span class="line"></span> &nbsp; ${esc(t("groupLine"))}: <span class="line" style="min-width:90px"></span></div>${items}</div>`;
      });
      pages.push(`<div class="page"><h1>${esc(t("answerKeyTitle"))} — ${esc(q.title)}</h1><table>${keys.join("")}</table><div class="hint">${esc(t("gradeScaleHint"))}: ${GRADE_SCALE.slice(0, 3).map((g) => `${g.grade} — ${g.min}%+`).join(", ")}</div></div>`);
      openPrint(q.title, pages.join(""), t);
      setOpen(false);
    } catch (e) { toast(err(e), "error"); } finally { setBusy(false); }
  };
  return (
    <>
      <Button size={size} variant="secondary" onClick={() => setOpen(true)} data-testid="print-test"><Printer className="size-4" /> {t("printTest")}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("printTest")} footer={<><Button variant="secondary" onClick={() => setOpen(false)}>{t("cancel")}</Button><Button loading={busy} onClick={print}><Printer className="size-4" /> {t("printNow")}</Button></>}>
        <div className="space-y-3 text-sm text-slate-300">
          <p>{t("printTestHint")}</p>
          <Field label={t("variantsCount")}>
            <Select value={variants} onChange={(e) => setVariants(Number(e.target.value))} className="max-w-48">{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}</Select>
          </Field>
        </div>
      </Modal>
    </>
  );
}

// ─────────────────────────── Grade journal of a group ───────────────────────────

interface Journal { class: { id: string; name: string }; tests: { id: string; title: string; assignedAt: string; total: number }[]; students: { studentId: string; fullName: string; cells: ({ percent: number; grade: number; finished: boolean } | null)[]; average: number | null; grade: number | null }[] }
const gradeColor = (g: number | null) => g === 5 ? "text-emerald-300" : g === 4 ? "text-sky-300" : g === 3 ? "text-amber-300" : g === 2 ? "text-rose-300" : "text-slate-500";

export function JournalButton() {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)} data-testid="journal"><BookOpenCheck className="size-4" /> {t("journal")}</Button>
      {open && <JournalModal onClose={() => setOpen(false)} />}
    </>
  );
}

function JournalModal({ onClose }: { onClose: () => void }) {
  const { t, err } = useT();
  const classes = useApi<{ id: string; name: string }[]>("/teacher/classes");
  const [classId, setClassId] = useState("");
  const cid = classId || classes.data?.[0]?.id || "";
  const j = useApi<Journal>(cid ? `/teacher/classes/${cid}/journal` : null);
  const exportXlsx = async () => {
    if (!j.data) return;
    const { default: writeXlsxFile } = await import("write-excel-file/browser");
    const d = j.data;
    const rows = [
      [{ value: t("student"), fontWeight: "bold" }, ...d.tests.map((x) => ({ value: x.title, fontWeight: "bold" })), { value: `${t("average")} %`, fontWeight: "bold" }, { value: t("gradeCol"), fontWeight: "bold" }],
      [{ value: "" }, ...d.tests.map((x) => ({ value: new Date(x.assignedAt).toLocaleDateString() })), { value: "" }, { value: "" }],
      ...d.students.map((s) => [{ value: s.fullName }, ...s.cells.map((c) => ({ value: c ? `${c.grade} (${c.percent}%)` : "" })), { value: s.average ?? "" }, { value: s.grade ?? "" }]),
    ];
    const write = writeXlsxFile as unknown as (rows: unknown[], o: unknown) => { toBlob: () => Promise<Blob> };
    const blob = await write(rows, { sheet: "Journal", columns: [{ width: 28 }, ...d.tests.map(() => ({ width: 14 })), { width: 10 }, { width: 8 }] }).toBlob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${t("journal")} - ${d.class.name}.xlsx`.replace(/[^\p{L}\p{N} _.-]/gu, "");
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  return (
    <Modal open onClose={onClose} wide="xl" title={t("journal")} footer={<><Button variant="secondary" onClick={onClose}>{t("close")}</Button><Button disabled={!j.data?.tests.length} onClick={() => exportXlsx().catch((e) => toast(err(e), "error"))} data-testid="journal-excel"><FileSpreadsheet className="size-4" /> {t("exportExcel")}</Button></>}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <Select value={cid} onChange={(e) => setClassId(e.target.value)} className="w-auto min-w-48">{classes.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
          <span className="text-xs text-slate-400">{t("gradeScaleHint")}: {GRADE_SCALE.slice(0, 3).map((g) => `${g.grade} — ${g.min}%+`).join(", ")}</span>
        </div>
        {!j.data ? <PageLoader /> : !j.data.tests.length ? <Empty>{t("journalEmpty")}</Empty> : (
          <div className="max-h-[60vh] overflow-auto rounded-xl border border-white/10">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-navy-900 text-left text-xs text-slate-400">
                <tr><th className="p-2">{t("student")}</th>{j.data.tests.map((x) => <th key={x.id} className="max-w-28 truncate p-2" title={x.title}>{x.title}</th>)}<th className="p-2">{t("average")}</th><th className="p-2">{t("gradeCol")}</th></tr>
              </thead>
              <tbody>
                {j.data.students.map((s) => (
                  <tr key={s.studentId} className="border-t border-white/5">
                    <td className="whitespace-nowrap p-2 text-slate-100">{s.fullName}</td>
                    {s.cells.map((c, i) => <td key={i} className="p-2 tabular-nums">{c ? <span className={gradeColor(c.grade)} title={`${c.percent}%`}><b>{c.grade}</b> <span className="text-xs text-slate-500">{c.percent}%</span></span> : <span className="text-slate-600">—</span>}</td>)}
                    <td className="p-2 tabular-nums text-slate-300">{s.average === null ? "—" : `${s.average}%`}</td>
                    <td className={cx("p-2 text-lg font-bold", gradeColor(s.grade))}>{s.grade ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ─────────────────────────── Many students at once ───────────────────────────

interface BulkResult { class: { id: string; name: string }; created: { fullName: string; username: string; password: string }[]; skipped: { fullName: string; reason: string }[] }

export function printLogins(r: BulkResult, t: (k: string) => string) {
  const appUrl = window.location.origin;
  openPrint(`${t("loginCards")} — ${r.class.name}`, `<h1>${esc(r.class.name)}</h1><div class="meta">${esc(appUrl)}</div><div class="cards">${r.created.map((c) => `<div class="card"><div class="n">${esc(c.fullName)}</div><div>${esc(t("username"))}: <span class="l">${esc(c.username)}</span></div><div>${esc(t("password"))}: <span class="l">${esc(c.password)}</span></div><div class="hint">${esc(appUrl)}</div></div>`).join("")}</div>`, t);
}

export function BulkStudentsButton({ classId, onDone }: { classId: string; onDone?: () => void }) {
  const { t, err } = useT();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BulkResult | null>(null);
  // one name per line; "1. Асанов Бакыт", "Асанов Бакыт\t…" (pasted from Excel) are cleaned up
  const names = useMemo(() => text.split(/\r?\n/).map((line) => {
    const cols = line.split("\t").map((x) => x.trim()).filter(Boolean).filter((x) => !/^\d+[.)]?$/.test(x)); // drop "№" columns
    const isName = (x: string) => /^[\p{L}\p{M}\s'.-]+$/u.test(x);
    // first column is the name; "Surname<TAB>Name" tables join the next column too
    let name = cols[0] ?? "";
    if (cols[1] && isName(cols[1]) && name.split(/\s+/).length === 1) name = `${name} ${cols[1]}`;
    return name.replace(/^\s*\d+[.)]?\s*/, "").split(/\s+/).filter((w) => !/\d/.test(w)).join(" ")
      .replace(/[^\p{L}\p{M}\s'.-]/gu, " ").replace(/(^|\s)[-.']+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
  }).filter((l) => l.length >= 2), [text]);
  const run = async () => {
    setBusy(true);
    try {
      const r = await api<BulkResult>(`/teacher/classes/${classId}/students/bulk`, { body: { names: names.slice(0, 60) } });
      setResult(r); setText("");
    } catch (e) { toast(err(e), "error"); } finally { setBusy(false); }
  };
  const close = () => { setOpen(false); if (result) { setResult(null); if (onDone) onDone(); else window.location.reload(); } };
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)} data-testid="bulk-students"><ListPlus className="size-4" /> {t("bulkAdd")}</Button>
      <Modal open={open} onClose={close} wide title={t("bulkAdd")} footer={result
        ? <><Button variant="secondary" onClick={close}>{t("close")}</Button><Button onClick={() => printLogins(result, t)} disabled={!result.created.length}><Printer className="size-4" /> {t("printLogins")}</Button></>
        : <><Button variant="secondary" onClick={close}>{t("cancel")}</Button><Button loading={busy} disabled={!names.length || names.length > 60} onClick={run} data-testid="bulk-create">{t("createN", { n: names.length })}</Button></>}>
        {!result ? (
          <div className="space-y-3">
            <p className="text-sm text-slate-400">{t("bulkHint")}</p>
            <Textarea value={text} onChange={(e) => setText(e.target.value)} className="min-h-56" placeholder={"Асанов Бакыт\nСатыбалдиева Айпери\n…"} data-testid="bulk-names" />
            {names.length > 60 && <p className="text-sm text-rose-300">{t("bulkMax")}</p>}
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-emerald-300">{t("bulkCreated", { n: result.created.length })}</p>
            <div className="max-h-80 overflow-auto rounded-xl border border-white/10">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-slate-400"><tr><th className="p-2">{t("fullName")}</th><th className="p-2">{t("username")}</th><th className="p-2">{t("password")}</th></tr></thead>
                <tbody>{result.created.map((c) => <tr key={c.username} className="border-t border-white/5"><td className="p-2 text-slate-100">{c.fullName}</td><td className="p-2 font-mono">{c.username}</td><td className="p-2 font-mono">{c.password}</td></tr>)}</tbody>
              </table>
            </div>
            {result.skipped.length > 0 && <p className="text-sm text-amber-200">{t("bulkSkipped")}: {result.skipped.map((s) => s.fullName).join(", ")}</p>}
            <p className="text-xs text-amber-200/80">{t("passwordResetHint")}</p>
          </div>
        )}
      </Modal>
    </>
  );
}

// ─────────────────────────── Reminders on the dashboard ───────────────────────────

interface Reminder { id: string; title: string; class: { id: string; name: string }; dueAt: string; students: number; finished: number; pending: string[] }

export function RemindersCard() {
  const { t } = useT();
  const { data } = useApi<Reminder[]>("/teacher/reminders");
  if (!data?.length) return null;
  const copy = async (r: Reminder) => {
    const msg = t("reminderMessage", { test: r.title, when: new Date(r.dueAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" }), names: r.pending.join(", ") });
    try { await navigator.clipboard.writeText(msg); toast(t("copied"), "success"); } catch { toast(msg, "info"); }
  };
  return (
    <Card className="mt-6 border-amber-300/25 p-4" data-testid="reminders">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-amber-200"><BellRing className="size-4" /> {t("remindersTitle")}</h2>
      <div className="space-y-2">
        {data.map((r) => {
          const overdue = new Date(r.dueAt) < new Date();
          return (
            <div key={r.id} className="rounded-xl bg-white/5 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-white">{r.title}</span><span className="text-slate-400">· {r.class.name}</span>
                <Badge tone={overdue ? "rose" : "amber"}>⏰ {new Date(r.dueAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</Badge>
                <span className="text-xs tabular-nums text-slate-400">{t("finishedOf", { a: r.finished, b: r.students })}</span>
                <span className="flex-1" />
                {r.pending.length > 0 && <Button size="sm" variant="secondary" onClick={() => copy(r)}><Copy className="size-4" /> {t("copyReminder")}</Button>}
                <Link to="/teacher/tests"><Button size="sm" variant="ghost">{t("results")}</Button></Link>
              </div>
              {r.pending.length > 0 ? <div className="mt-1.5 text-xs text-slate-400">{t("notFinishedYet")}: <span className="text-slate-200">{r.pending.join(", ")}</span></div> : <div className="mt-1.5 text-xs text-emerald-300">{t("allFinished")}</div>}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

// ─────────────────────────── Questions from a file / from the AI ───────────────────────────

export function FileImportButton({ onText }: { onText: (text: string) => void }) {
  const { t, err } = useT();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <input ref={input} type="file" accept=".docx,.pdf,.txt,.md" className="hidden" data-testid="file-input" onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (!f) return;
        if (f.size > 10 * 1024 * 1024) { toast(t("fileTooBig"), "error"); return; }
        setBusy(true);
        try {
          const form = new FormData(); form.append("file", f);
          const r = await api<{ text: string }>("/teacher/import-file", { form });
          onText(r.text);
          toast(t("fileRead"), "success");
        } catch (er) { toast(err(er), "error"); } finally { setBusy(false); }
      }} />
      <Button size="sm" variant="secondary" loading={busy} onClick={() => input.current?.click()} data-testid="import-file">📄 {t("importFile")}</Button>
    </>
  );
}

export function AiGenerate({ topic, count, lang, onText }: { topic: string; count: number; lang: "ky" | "ru" | "en"; onText: (text: string) => void }) {
  const { t, err } = useT();
  const status = useApi<{ enabled: boolean }>("/teacher/ai/status");
  const [busy, setBusy] = useState(false);
  if (!status.data) return null;
  if (!status.data.enabled) return <p className="text-xs text-slate-500">{t("aiNotConfigured")}</p>;
  return (
    <Button size="sm" loading={busy} disabled={topic.trim().length < 2} data-testid="ai-generate" onClick={async () => {
      setBusy(true);
      try { const r = await api<{ text: string }>("/teacher/ai/generate", { body: { topic, count, lang } }); onText(r.text); toast(t("aiDone"), "success"); }
      catch (e) { toast(err(e), "error"); } finally { setBusy(false); }
    }}>✨ {t("aiGenerateNow")}</Button>
  );
}
