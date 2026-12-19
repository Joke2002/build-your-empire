import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, Prisma } from "./generated/prisma/client.js";
import { config } from "./config.js";
import { Semaphore, withKeyLock } from "./lib/concurrency.js";

export const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: config.DATABASE_URL,
    max: config.DB_POOL_MAX,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  }),
});

export type Tx = Prisma.TransactionClient;
export { Prisma };

/**
 * At most this many interactive transactions are open at once; the rest of the pool stays free
 * for plain reads (state, teacher dashboards), so a burst of writes can never starve them.
 */
const txSlots = new Semaphore(Math.max(2, config.DB_POOL_MAX - 5));
export const txStats = () => txSlots.stats;

/** Runs fn in a transaction (row locks are taken explicitly by services). */
export function transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return txSlots.run(() => prisma.$transaction(fn, { timeout: 20_000, maxWait: 15_000 }));
}

/**
 * Transaction for anything that locks one student's wallet. Requests of the same student are
 * queued in memory first, so they never sit in the database waiting for each other's row lock.
 */
export function studentTransaction<T>(studentId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withKeyLock(`student:${studentId}`, () => transaction(fn));
}

export function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}
