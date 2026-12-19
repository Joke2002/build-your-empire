/**
 * In-process concurrency helpers.
 *
 * Why: every gold/city change locks the student's wallet row (SELECT … FOR UPDATE). When a
 * student taps quickly, many requests for the SAME student used to open a transaction each and
 * then wait on that row lock — every waiting request held a pooled database connection. A few
 * fast builders were enough to exhaust the pool and every other request then failed with
 * "Unable to start a transaction in the given time".
 *
 * Now requests for one student queue here in Node (holding no connection) and the number of
 * simultaneously open transactions is capped below the pool size, so reads always find a
 * free connection.
 */

/** FIFO async mutex keyed by an id (one queue per student). */
const chains = new Map<string, Promise<unknown>>();
const depth = new Map<string, number>();

export class TooBusyError extends Error {
  constructor() { super("TOO_MANY_PENDING_ACTIONS"); }
}

/** Runs fn after all earlier calls with the same key have finished. Rejects if too many are queued. */
export function withKeyLock<T>(key: string, fn: () => Promise<T>, maxQueued = 12): Promise<T> {
  const n = depth.get(key) ?? 0;
  if (n >= maxQueued) return Promise.reject(new TooBusyError());
  depth.set(key, n + 1);
  const prev = chains.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.then(() => undefined, () => undefined).finally(() => {
    const left = (depth.get(key) ?? 1) - 1;
    if (left <= 0) depth.delete(key); else depth.set(key, left);
    if (chains.get(key) === tail) chains.delete(key);
  });
  chains.set(key, tail);
  return run;
}

/** Counting semaphore. */
export class Semaphore {
  private active = 0;
  private waiters: (() => void)[] = [];
  constructor(private readonly limit: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((r) => this.waiters.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.waiters.shift()?.();
    }
  }
  get stats() { return { active: this.active, waiting: this.waiters.length, limit: this.limit }; }
}

/** Coalesces repeated calls for the same key into one call after `ms` (trailing debounce). */
export function keyedDebounce(ms: number) {
  const timers = new Map<string, NodeJS.Timeout>();
  return (key: string, fn: () => void | Promise<void>) => {
    const t = timers.get(key);
    if (t) clearTimeout(t);
    timers.set(key, setTimeout(() => {
      timers.delete(key);
      Promise.resolve().then(fn).catch((e) => console.error("debounced task failed:", e));
    }, ms));
  };
}
