import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, CheckCircle2, Clock, Coins, XCircle } from "lucide-react";
import type { AnswerResult, PublicQuestion } from "@empire/shared";
import { useT } from "../i18n";
import { assetUrl } from "../lib/api";
import { Badge, Button, Input, cx } from "./ui";

/** Renders and collects an answer for every question type. Grading happens on the server. */
export function QuestionCard({ q, deadline, onSubmit, result, busy, onNext, nextLabel }: {
  q: PublicQuestion; deadline?: string | null; busy?: boolean; result?: AnswerResult | null;
  onSubmit: (answer: unknown) => void; onNext?: () => void; nextLabel?: string;
}) {
  const { t } = useT();
  const [choice, setChoice] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [line, setLine] = useState<number | null>(null);
  const [order, setOrder] = useState(q.options.map((o) => o.id));
  const [now, setNow] = useState(Date.now());
  useEffect(() => { setChoice(null); setText(""); setLine(null); setOrder(q.options.map((o) => o.id)); }, [q.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!deadline) return; const i = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(i); }, [deadline]);
  const left = deadline ? Math.max(0, Math.ceil((new Date(deadline).getTime() - now) / 1000)) : null;
  const done = !!result;

  const answer = (): unknown => {
    switch (q.type) {
      case "MULTIPLE_CHOICE": case "TRUE_FALSE": case "IMAGE": return choice;
      case "NUMERIC": return Number(text.replace(",", "."));
      case "SHORT_TEXT": case "CODE_OUTPUT": return text;
      case "FIND_ERROR": return line;
      case "ORDERING": return order;
    }
  };
  const ready = q.type === "ORDERING" || (["MULTIPLE_CHOICE", "TRUE_FALSE", "IMAGE"].includes(q.type) ? !!choice : q.type === "FIND_ERROR" ? line !== null : text.trim().length > 0);
  const move = (i: number, d: -1 | 1) => { const o = [...order]; [o[i], o[i + d]] = [o[i + d], o[i]]; setOrder(o); };
  const optText = (id: string) => q.options.find((o) => o.id === id)?.text ?? "";

  return (
    <div className="space-y-4" data-testid="question-card">
      <div className="flex flex-wrap items-center gap-1.5">
        {q.courseName && <Badge tone="blue">{q.courseName}</Badge>}
        <Badge tone="violet">{t(`d.${q.difficulty}`)}</Badge>
        <Badge tone="amber"><Coins className="size-3" /> +{q.reward}</Badge>
        {left !== null && !done && <Badge tone={left <= 10 ? "rose" : "slate"}><Clock className="size-3" /> {t("timeLeft", { s: left })}</Badge>}
      </div>
      <div className="text-base font-medium leading-relaxed text-white">{q.prompt}</div>
      {q.imageUrl && <img src={assetUrl(q.imageUrl)} alt="" className="max-h-52 w-full rounded-xl bg-white object-contain" />}

      {q.codeSnippet && q.type !== "FIND_ERROR" && <pre className="code-block overflow-x-auto rounded-xl bg-navy-950/80 p-3 text-slate-200 ring-1 ring-white/10">{q.codeSnippet}</pre>}
      {q.type === "FIND_ERROR" && q.codeSnippet && (
        <div>
          <div className="mb-1.5 text-xs text-slate-400">{t("selectLine")}</div>
          <div className="code-block overflow-hidden rounded-xl bg-navy-950/80 ring-1 ring-white/10">
            {q.codeSnippet.split("\n").map((l, i) => (
              <button key={i} disabled={done} onClick={() => setLine(i + 1)} className={cx("flex w-full gap-3 px-3 py-1 text-left", line === i + 1 ? "bg-amber-400/25 text-white" : "text-slate-300 hover:bg-white/5")}>
                <span className="w-5 shrink-0 text-right text-slate-500">{i + 1}</span><span className="whitespace-pre">{l || " "}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {["MULTIPLE_CHOICE", "TRUE_FALSE", "IMAGE"].includes(q.type) && (
        <div className={cx("grid gap-2", q.type === "TRUE_FALSE" ? "grid-cols-2" : "sm:grid-cols-2")}>
          {q.options.map((o) => (
            <button key={o.id} disabled={done} onClick={() => setChoice(o.id)} className={cx("rounded-xl px-4 py-3 text-left text-sm font-medium ring-1 transition", choice === o.id ? "bg-accent/25 text-white ring-accent" : "bg-white/5 text-slate-200 ring-white/10 hover:bg-white/10")}>{o.text}</button>
          ))}
        </div>
      )}
      {["NUMERIC", "SHORT_TEXT", "CODE_OUTPUT"].includes(q.type) && (
        <Input value={text} disabled={done} inputMode={q.type === "NUMERIC" ? "decimal" : "text"} placeholder={t("yourAnswer")} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ready && !busy && !done && onSubmit(answer())} className={q.type === "CODE_OUTPUT" ? "code-block" : ""} autoFocus />
      )}
      {q.type === "ORDERING" && (
        <div>
          <div className="mb-1.5 text-xs text-slate-400">{t("dragToOrder")}</div>
          <ol className="space-y-1.5">
            {order.map((id, i) => (
              <li key={id} className="flex items-center gap-2 rounded-xl bg-white/5 px-3 py-2 text-sm text-slate-100 ring-1 ring-white/10">
                <span className="w-5 text-slate-500">{i + 1}.</span><span className="flex-1">{optText(id)}</span>
                <button disabled={done || i === 0} onClick={() => move(i, -1)} className="rounded p-1 text-slate-400 hover:bg-white/10 disabled:opacity-30" aria-label="up"><ArrowUp className="size-4" /></button>
                <button disabled={done || i === order.length - 1} onClick={() => move(i, 1)} className="rounded p-1 text-slate-400 hover:bg-white/10 disabled:opacity-30" aria-label="down"><ArrowDown className="size-4" /></button>
              </li>
            ))}
          </ol>
        </div>
      )}

      {result ? (
        <div className={cx("rounded-xl p-4 ring-1 animate-pop", result.correct ? "bg-emerald-500/12 ring-emerald-400/30" : "bg-rose-500/12 ring-rose-400/30")} data-testid="answer-result">
          <div className="flex items-center gap-2 font-semibold">
            {result.correct ? <CheckCircle2 className="size-5 text-emerald-400" /> : <XCircle className="size-5 text-rose-400" />}
            <span className={result.correct ? "text-emerald-200" : "text-rose-200"}>{result.correct ? t("correctAnswer") : t("wrongAnswer")}</span>
            {result.goldAwarded > 0 && <span className="ml-auto inline-flex items-center gap-1 text-amber-300"><Coins className="size-4" /> +{result.goldAwarded}</span>}
          </div>
          {result.streakBonus > 0 && <div className="mt-1 text-sm text-amber-200">{t("streakBonusMsg", { n: result.streakBonus })}</div>}
          {!result.correct && <div className="mt-2 text-sm text-slate-300">{t("theAnswerWas")}: <b className="text-white">{result.correctAnswerText}</b></div>}
          {result.explanation && <div className="mt-2 text-sm text-slate-400">{result.explanation}</div>}
          {onNext && <Button className="mt-3 w-full" onClick={onNext}>{nextLabel ?? t("nextQ")}</Button>}
        </div>
      ) : (
        <Button className="w-full" size="lg" disabled={!ready || left === 0} loading={busy} onClick={() => onSubmit(answer())}>{t("submit")}</Button>
      )}
    </div>
  );
}
