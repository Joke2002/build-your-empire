// Answers given while the internet is down are kept on the device and sent when it comes back,
// so a student on a weak connection does not lose work. (Live-lesson answers are not queued:
// those rounds are timed.)
import { api, ApiError } from "./api";

const KEY = "bye.offlineAnswers";
interface Queued { body: Record<string, unknown>; at: number }

export class QueuedOffline extends Error { constructor() { super("QUEUED_OFFLINE"); } }

function read(): Queued[] { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]") as Queued[]; } catch { return []; } }
function write(q: Queued[]) { try { localStorage.setItem(KEY, JSON.stringify(q.slice(-100))); } catch { /* storage full or private mode */ } }
export const queuedCount = () => read().length;

/** Sends an answer; when the network is down it is queued and QueuedOffline is thrown. */
export async function sendAnswer<T>(body: Record<string, unknown>): Promise<T> {
  try {
    return await api<T>("/play/answer", { body });
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) { write([...read(), { body, at: Date.now() }]); window.dispatchEvent(new Event("bye:queue")); throw new QueuedOffline(); }
    throw e;
  }
}

let flushing = false;
/** Sends queued answers (oldest first). Answers the server refuses (already answered, test closed) are dropped. */
export async function flushQueue(): Promise<number> {
  if (flushing || !navigator.onLine) return 0;
  flushing = true;
  let sent = 0;
  try {
    for (const item of read()) {
      try { await api("/play/answer", { body: item.body }); sent++; }
      catch (e) { if (e instanceof ApiError && e.status === 0) break; /* still offline: keep the rest */ }
      write(read().filter((x) => x.at !== item.at));
    }
  } finally { flushing = false; window.dispatchEvent(new Event("bye:queue")); }
  return sent;
}
