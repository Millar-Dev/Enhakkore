import { PAYMENT_RECORD_METHODS } from '@enhakkore/shared';
import type { Prisma } from '@prisma/client';
import { env } from '../env';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';

const isPostgres = /^postgres(ql)?:\/\//.test(env.databaseUrl);

/**
 * Transaction references on hand-checked payments (P-1).
 *
 * One bank transfer or M-Pesa transaction must never be counted as two
 * payments, on two bookings or twice on one. Every hand-checked payment that
 * quotes a reference gets a key, `<METHOD>:<REFERENCE>`, stored on the Payment
 * row (trips) and on its ledger line (trips and tickets), both under a unique
 * index. The index is what holds under concurrency: two approvals racing with
 * the same reference cannot both commit. The application checks before it
 * (method-agnostic, so a reference re-used under another method is refused
 * too) only turn the common case into a friendly message.
 */

export const REFERENCE_USED_MESSAGE = 'This transaction reference has already been used for a payment.';

/** Upper-cased, with whitespace and every kind of dash removed. Empty → null. */
export function normalizeTransactionRef(reference: string | null | undefined): string | null {
  if (!reference) return null;
  const norm = reference.toUpperCase().replace(/[\s\-‐-―−]+/g, '');
  return norm ? norm : null;
}

/** The unique key for a hand-checked payment, or null when no reference was given. */
export function paymentRefKey(method: string, reference: string | null | undefined): string | null {
  const norm = normalizeTransactionRef(reference);
  return norm ? `${method.toUpperCase()}:${norm}` : null;
}

/** Every key the same reference could carry, whatever method it was recorded under. */
function keysFor(norm: string): string[] {
  return PAYMENT_RECORD_METHODS.map((method) => `${method}:${norm}`).concat(`MOCK:${norm}`);
}

type Db = Prisma.TransactionClient | typeof prisma;

/** Where a reference has already been used for money, if anywhere. */
export async function referenceAlreadyPaid(db: Db, reference: string | null | undefined) {
  const norm = normalizeTransactionRef(reference);
  if (!norm) return null;
  const keys = keysFor(norm);
  const payment = await db.payment.findFirst({
    where: { refKey: { in: keys } },
    select: { id: true, bookingId: true, note: true, booking: { select: { reference: true } } },
  });
  if (payment) return { kind: 'payment' as const, id: payment.id, bookingId: payment.bookingId, bookingReference: payment.booking.reference, note: payment.note };
  const line = await db.financeTransaction.findFirst({ where: { refKey: { in: keys } }, select: { id: true, bookingId: true, registrationId: true, notes: true } });
  if (line) return { kind: 'ledger' as const, id: line.id, bookingId: line.bookingId, registrationId: line.registrationId, note: line.notes };
  // Payments recorded before the key existed have no refKey (no backfill): match
  // their stored reference as typed, upper-cased, or normalised.
  const raw = (reference ?? '').trim();
  const legacy = await db.payment.findFirst({
    where: { refKey: null, provider: 'manual', status: 'SUCCEEDED', providerRef: { in: [...new Set([raw, raw.toUpperCase(), norm])] } },
    select: { id: true, bookingId: true, note: true, booking: { select: { reference: true } } },
  });
  if (legacy) return { kind: 'payment' as const, id: legacy.id, bookingId: legacy.bookingId, bookingReference: legacy.booking.reference, note: legacy.note };
  return null;
}

/** Refuses (409 reference_used) a reference that is already on a recorded payment. */
export async function assertReferenceUnused(db: Db, reference: string | null | undefined) {
  if (await referenceAlreadyPaid(db, reference)) throw referenceUsed();
}

/**
 * Inside a money transaction: serialises every transaction quoting the same
 * (normalised) reference, then refuses it if it is already recorded.
 *
 * The unique index alone covers two writes with the same method and reference.
 * The lock makes the method-agnostic check race-free as well (one reference
 * recorded as mobile money by one person and as a bank transfer by another at
 * the same moment): on PostgreSQL a transaction-scoped advisory lock on the
 * reference, held to commit, so the second transaction's check runs only after
 * the first has committed and sees its row. SQLite already runs one writer at
 * a time.
 */
export async function claimReference(tx: Prisma.TransactionClient, reference: string | null | undefined) {
  const norm = normalizeTransactionRef(reference);
  if (!norm) return;
  if (isPostgres) await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(hashtext(${`payref:${norm}`}))`;
  await assertReferenceUnused(tx, reference);
}

export const referenceUsed = () => new ApiError(409, REFERENCE_USED_MESSAGE, 'reference_used');

/** True for the unique-index violation on a refKey column (Prisma P2002). */
export function isRefKeyViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, meta } = error as { code?: unknown; meta?: { target?: unknown } };
  if (code !== 'P2002') return false;
  const target = meta?.target;
  const text = Array.isArray(target) ? target.join(',') : String(target ?? '');
  return /refKey/i.test(text);
}

/**
 * Runs `work` (normally a whole money transaction) and turns a refKey unique
 * violation into the same clean 409. The violation aborts the transaction, so
 * nothing in it — booking total, payment, ledger line — is kept.
 */
export async function withReferenceGuard<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isRefKeyViolation(error)) throw referenceUsed();
    throw error;
  }
}
