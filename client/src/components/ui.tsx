import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { Loader2, X } from "lucide-react";
import type { Lang } from "@empire/shared";
import { useLang, useT } from "../i18n";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "ghost" | "danger" | "gold";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent text-white hover:bg-accent-strong shadow-[0_6px_20px_-8px_rgba(91,141,239,.8)]",
  secondary: "bg-white/8 text-slate-100 hover:bg-white/14 border border-white/10",
  ghost: "text-slate-300 hover:text-white hover:bg-white/8",
  danger: "bg-rose-600/90 text-white hover:bg-rose-600",
  gold: "bg-gradient-to-b from-amber-300 to-amber-500 text-amber-950 hover:from-amber-200 hover:to-amber-400 shadow-[0_6px_20px_-8px_rgba(245,197,66,.8)]",
};

export function Button({ variant = "primary", size = "md", loading, className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" | "lg"; loading?: boolean }) {
  return (
    <button
      {...p}
      disabled={p.disabled || loading}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-xl font-medium transition active:scale-[.98] disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-accent",
        size === "sm" ? "h-8 px-3 text-sm" : size === "lg" ? "h-12 px-6 text-base" : "h-10 px-4 text-sm",
        VARIANTS[variant],
        className,
      )}
    >
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Card({ className, children, ...p }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return <div {...p} className={cx("rounded-2xl border border-white/8 bg-panel/80 backdrop-blur-sm", className)}>{children}</div>;
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-medium uppercase tracking-wide text-slate-400">{label}</span>
      {children}
      {error ? <span className="block text-xs font-medium text-rose-300" role="alert">⚠ {error}</span> : hint && <span className="block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

const inputCls = "rounded-xl border border-white/10 bg-navy-950/60 px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/30";
/** Full width unless the caller sets its own width class. */
const width = (c?: string) => (c && /(^|\s)w-/.test(c) ? "" : "w-full");
export function Input(p: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={cx(inputCls, width(p.className), p.className)} />;
}
export function Textarea(p: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...p} className={cx(inputCls, "min-h-20 w-full", p.className)} />;
}
export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...p} className={cx(inputCls, width(className), "appearance-none pr-8", className)}>{children}</select>;
}

export function Badge({ children, tone = "slate", className }: { children: ReactNode; tone?: "slate" | "green" | "amber" | "blue" | "rose" | "violet"; className?: string }) {
  const tones = {
    slate: "bg-white/8 text-slate-300", green: "bg-emerald-500/15 text-emerald-300", amber: "bg-amber-400/15 text-amber-300",
    blue: "bg-sky-500/15 text-sky-300", rose: "bg-rose-500/15 text-rose-300", violet: "bg-violet-500/15 text-violet-300",
  };
  return <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", tones[tone], className)}>{children}</span>;
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx("size-6 animate-spin text-accent", className)} />;
}

export function PageLoader() {
  const { t } = useT();
  return <div className="flex h-full min-h-60 items-center justify-center gap-3 text-slate-400"><Spinner /> {t("loading")}</div>;
}

export function Modal({ open, onClose, title, children, wide, footer }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; wide?: boolean | "xl"; footer?: ReactNode }) {
  // The listener is attached once per opening and reads the latest onClose from a ref; re-renders
  // (e.g. from another key handler) must not detach it in the middle of an event dispatch.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useLayoutEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") closeRef.current(); };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open]);
  if (!open) return null;
  // Rendered into <body>: an animated/transformed ancestor would otherwise trap the fixed overlay inside the page.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-navy-950/70 p-0 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx("flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-white/10 bg-panel shadow-2xl sm:rounded-2xl animate-in", wide === "xl" ? "sm:max-w-5xl" : wide ? "sm:max-w-3xl" : "sm:max-w-lg")}>
        <div className="flex items-center justify-between border-b border-white/8 px-5 py-3.5">
          <h2 className="text-base font-semibold text-white">{title}</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-white/8 hover:text-white" aria-label="close"><X className="size-5" /></button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/8 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({ open, title, message, onConfirm, onClose, danger, confirmLabel, requireText }: { open: boolean; title: string; message: ReactNode; onConfirm: (typed: string) => Promise<void> | void; onClose: () => void; danger?: boolean; confirmLabel?: string; requireText?: string }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  useEffect(() => { if (open) setTyped(""); }, [open]);
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<>
      <Button variant="secondary" onClick={onClose}>{t("cancel")}</Button>
      <Button variant={danger ? "danger" : "primary"} loading={busy} disabled={!!requireText && typed.trim() !== requireText}
        onClick={async () => { setBusy(true); try { await onConfirm(typed); onClose(); } finally { setBusy(false); } }}>{confirmLabel ?? t("confirm")}</Button>
    </>}>
      <div className="space-y-3 text-sm text-slate-300">{message}{requireText && <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={requireText} autoFocus />}</div>
    </Modal>
  );
}

// ───────── Toasts ─────────
interface Toast { id: number; text: ReactNode; tone: "info" | "success" | "error" | "gold" }
export const useToasts = create<{ toasts: Toast[]; push: (text: ReactNode, tone?: Toast["tone"]) => void; remove: (id: number) => void }>((set, get) => ({
  toasts: [],
  push: (text, tone = "info") => {
    const id = Date.now() + Math.random();
    set({ toasts: [...get().toasts.slice(-3), { id, text, tone }] });
    setTimeout(() => get().remove(id), 3800);
  },
  remove: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));
export const toast = (text: ReactNode, tone?: Toast["tone"]) => useToasts.getState().push(text, tone);

export function Toaster() {
  const toasts = useToasts((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex flex-col items-center gap-2 px-3">
      {toasts.map((t) => (
        <div key={t.id} className={cx("pointer-events-auto rounded-xl border px-4 py-2.5 text-sm font-medium shadow-xl backdrop-blur animate-in",
          t.tone === "error" ? "border-rose-400/30 bg-rose-950/90 text-rose-100" : t.tone === "success" ? "border-emerald-400/30 bg-emerald-950/90 text-emerald-100" : t.tone === "gold" ? "border-amber-300/40 bg-amber-950/90 text-amber-100" : "border-white/10 bg-navy-900/95 text-slate-100")}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function LanguageSwitcher({ className }: { className?: string }) {
  const { lang, setLang } = useLang();
  return (
    <div className={cx("inline-flex rounded-xl border border-white/10 bg-white/5 p-0.5", className)}>
      {(["ky", "ru", "en"] as Lang[]).map((l) => (
        <button key={l} onClick={() => setLang(l)} className={cx("rounded-lg px-2.5 py-1 text-xs font-semibold uppercase transition", lang === l ? "bg-accent text-white" : "text-slate-400 hover:text-white")}>{l === "ky" ? "КЫР" : l === "ru" ? "РУС" : "ENG"}</button>
      ))}
    </div>
  );
}

/** Avatar portrait rendered from the avatar's GLB model (pre-rendered thumbnail). */
export function AvatarImg({ avatar, className, online }: { avatar: string; className?: string; online?: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={cx("relative shrink-0 overflow-hidden rounded-2xl bg-gradient-to-b from-sky-400/25 to-indigo-500/20 ring-1 ring-white/10", className ?? "size-14")}>
      {!failed ? <img src={`/assets/thumbs/avatar_${avatar}.png`} alt={avatar} className="size-full object-cover" onError={() => setFailed(true)} draggable={false} />
        : <div className="flex size-full items-center justify-center text-lg font-bold text-white/80">{avatar.slice(0, 2).toUpperCase()}</div>}
      {online !== undefined && <span className={cx("absolute bottom-1 right-1 size-3 rounded-full ring-2 ring-panel", online ? "bg-emerald-400" : "bg-slate-500")} />}
    </div>
  );
}

export function Stat({ label, value, icon, tone = "text-white" }: { label: string; value: ReactNode; icon?: ReactNode; tone?: string }) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wide text-slate-400">{label}{icon}</div>
      <div className={cx("mt-2 text-2xl font-semibold tabular-nums", tone)}>{value}</div>
    </Card>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-sm text-slate-400">{children}</div>;
}

export const fmt = (n: number) => new Intl.NumberFormat("ru-RU").format(Math.round(n));
