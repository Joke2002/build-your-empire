import { useCallback } from "react";
import type { Lang, Localized } from "@empire/shared";
import { create } from "zustand";
import { en, type Dict } from "./en";
import { ky } from "./ky";
import { ru } from "./ru";

const DICTS: Record<Lang, Dict> = { ky, ru, en };
export type TKey = keyof Dict;

const stored = (typeof localStorage !== "undefined" && (localStorage.getItem("bye.lang") as Lang | null)) || null;

export const useLang = create<{ lang: Lang; setLang: (l: Lang) => void }>((set) => ({
  lang: stored && stored in DICTS ? stored : "ky", // default interface language: Kyrgyz
  setLang: (lang) => {
    localStorage.setItem("bye.lang", lang);
    document.documentElement.lang = lang;
    set({ lang });
  },
}));

export function translate(lang: Lang, key: TKey | string, vars?: Record<string, string | number>): string {
  let s: string = (DICTS[lang] as Record<string, string>)[key] ?? (en as Record<string, string>)[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

/** Centralized translation hook: t("key"), t("key", { n: 3 }), loc(localizedObject). */
export function useT() {
  const lang = useLang((s) => s.lang);
  const t = useCallback((key: TKey | string, vars?: Record<string, string | number>) => translate(lang, key, vars), [lang]);
  const loc = useCallback((v: Localized | unknown) => (v && typeof v === "object" ? ((v as Localized)[lang] ?? (v as Localized).en) : String(v ?? "")), [lang]);
  const err = useCallback((e: unknown) => {
    const code = (e as { code?: string })?.code;
    const key = `err.${code}`;
    return key in en ? translate(lang, key) : ((e as Error)?.message || translate(lang, "error"));
  }, [lang]);
  return { t, loc, err, lang };
}
