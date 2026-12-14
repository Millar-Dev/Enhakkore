import { ApiError } from './http';

/**
 * Database errors that mean "another transaction got in the way", not "this
 * request is wrong": PostgreSQL serialization failures and deadlocks (Prisma
 * P2034), and SQLite's single-writer lock (SQLITE_BUSY, surfaced by Prisma as a
 * socket timeout or a transaction that could not start or was closed under it).
 *
 * Callers retry these, or turn them into a clear 409, instead of answering 500.
 */
const CONFLICT_CODES = new Set(['P2034', 'P1008', 'P2024', 'P2028']);
const CONFLICT_TEXT = /SQLITE_BUSY|database is locked|socket timeout|could not serialize|deadlock detected|write conflict|transaction already closed|unable to start a transaction|transaction api error/i;

export function isTransactionConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object' || error instanceof ApiError) return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && CONFLICT_CODES.has(code)) return true;
  const message = (error as { message?: unknown }).message;
  if (typeof message === 'string' && CONFLICT_TEXT.test(message)) return true;
  const meta = (error as { meta?: { code?: unknown; message?: unknown } }).meta;
  if (meta && (meta.code === '40001' || meta.code === '40P01')) return true;
  return typeof meta?.message === 'string' && CONFLICT_TEXT.test(meta.message);
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs `work` (normally one interactive transaction), retrying it a few times
 * when it loses a race at the database level. `work` must be safe to repeat:
 * every write in it is conditional, so a retry after the winner committed finds
 * nothing left to do and throws its own clean error (e.g. 409 already_decided).
 */
export async function retryOnConflict<T>(work: () => Promise<T>, attempts = 4): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (attempt >= attempts || !isTransactionConflict(error)) throw error;
      await pause(25 * attempt + Math.floor(Math.random() * 40));
    }
  }
}
