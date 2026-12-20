// Small helpers shared by the teacher tools (grades, logins for new students).

/** 5-point school grade from a percentage (common Kyrgyz scale: 86–100 → 5, 71–85 → 4, 51–70 → 3). */
export const GRADE_SCALE = [{ min: 86, grade: 5 }, { min: 71, grade: 4 }, { min: 51, grade: 3 }, { min: 0, grade: 2 }] as const;
export function gradeFor(percent: number): 2 | 3 | 4 | 5 {
  for (const s of GRADE_SCALE) if (percent >= s.min) return s.grade;
  return 2;
}

const TR: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", ң: "ng",
  о: "o", ө: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ү: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y",
  ь: "", э: "e", ю: "yu", я: "ya",
};
/** "Асанов Бакыт" → "bakyt.asanov" style base login (latin, lowercase). */
export function loginBase(fullName: string): string {
  const latin = (s: string) => [...s.toLocaleLowerCase()].map((c) => TR[c] ?? c).join("").replace(/[^a-z0-9]/g, "");
  const parts = fullName.trim().split(/\s+/).map(latin).filter(Boolean);
  if (!parts.length) return "student";
  // Lists usually are "Surname Name": login = name.surname
  const base = parts.length >= 2 ? `${parts[1]}.${parts[0]}` : parts[0];
  return base.slice(0, 24).replace(/\.$/, "") || "student";
}

/** Easy to read password without confusing characters (no 0/O, 1/l). */
export function friendlyPassword(rnd: () => number = Math.random): string {
  const words = ["alma", "ai", "too", "kol", "suu", "kun", "jyldyz", "bulut", "tash", "gul", "kush", "at", "jol", "nur"];
  const w = words[Math.floor(rnd() * words.length)];
  const n = String(Math.floor(rnd() * 900) + 100);
  return `${w}${n}`;
}

/** Student login: 3–60 letters, digits or _ . - @ + (an e-mail address works too). */
export const LOGIN_RE = /^[\p{L}\p{N}_.@+-]{3,60}$/u;
/** Why a login is not accepted (null = fine). Used to explain a disabled "Create" button. */
export function loginProblem(login: string): "TOO_SHORT" | "TOO_LONG" | "BAD_CHARS" | null {
  const s = login.trim();
  if (s.length < 3) return "TOO_SHORT";
  if (s.length > 60) return "TOO_LONG";
  return LOGIN_RE.test(s) ? null : "BAD_CHARS";
}
export const NAME_RE = /^[\p{L}\p{M}\s'.-]+$/u;
