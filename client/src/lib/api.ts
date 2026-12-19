/** Base URL of the API server. Empty in development (Vite proxy), set VITE_API_URL in production. */
export const API_URL: string = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";

const TOKEN_KEY = "bye.token";
export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export class ApiError extends Error {
  constructor(public status: number, public code: string, message?: string, public details?: unknown) {
    super(message ?? code);
  }
}

let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * JSON API call. A 502/503 (server waking up on Render, or the database briefly busy — the
 * server rolls the transaction back before answering 503) is retried a couple of times, so a
 * quick tap during a busy moment still goes through instead of showing an error.
 */
export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; form?: FormData; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const token = tokenStore.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const method = opts.method ?? (opts.body !== undefined || opts.form ? "POST" : "GET");
  const delays = [700, 1800, 3500];
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${API_URL}/api${path}`, {
        method,
        headers,
        body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
        signal: opts.signal,
      });
    } catch (e) {
      if ((e as Error)?.name === "AbortError") throw e;
      if (method === "GET" && attempt < delays.length) { await sleep(delays[attempt]); continue; }
      throw new ApiError(0, "NETWORK_ERROR", "Cannot reach the server");
    }
    if ((res.status === 503 || res.status === 502) && attempt < delays.length && !opts.form) { await sleep(delays[attempt]); continue; }
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 && token) onUnauthorized?.();
      throw new ApiError(res.status, data?.error ?? "ERROR", data?.message, data?.details);
    }
    return data as T;
  }
}

export const assetUrl = (p: string) => (p.startsWith("/uploads") ? `${API_URL}${p}` : p);
