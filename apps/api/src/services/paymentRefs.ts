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
 *
 * Refunds follow the same rule for the money going out: one outgoing
 * transaction is one refund, on a booking or typed into Finance (REFUND:<REF>
 * on the ledger line, see the end of this file).
 */

export const REFERENCE_USED_MESSAGE = 'This transaction reference has already been used for a payment.';

/**
 * Letters and digits only, upper-cased: "ABC-123", "abc.123" and "ABC 123" are
 * one transaction (P-21). Empty → null. Keys stored before this rule kept
 * other punctuation; they are not rewritten, but still matched (storedAs).
 */
export function normalizeTransactionRef(reference: string | null | undefined): string | null {
  if (!reference) return null;
  const norm = reference.toUpperCase().replace(/[^\p{L}\p{N}]+/gu, '');
  return norm ? norm : null;
}

/** Punctuation that older stored references and keys may still contain. */
const PUNCTUATION = [...' .,:;/\\|_#*+=()[]{}<>&%$@!?~^`"-\u2010\u2011\u2012\u2013\u2014\u2015\u2212', "'", '\t'];

/** A column as normalizeTransactionRef would have it, written in SQL that PostgreSQL and SQLite both know. */
const bare = (column: string) => PUNCTUATION.reduce((sql, mark) => `REPLACE(${sql}, '${mark.replace(/'/g, "''")}', '')`, `UPPER("${column}")`);

/**
 * Rows whose stored reference or key is one of `norms` once its punctuation is
 * ignored. Only fixed column names and the bound values reach the query.
 */
async function storedAs(db: Db, table: 'Payment' | 'FinanceTransaction', column: 'refKey' | 'providerRef', norms: string[], and = ''): Promise<string[]> {
  const marks = norms.map((_, i) => (isPostgres ? `$${i + 1}` : '?')).join(', ');
  const rows = await db.$queryRawUnsafe<{ id: string }[]>(`SELECT "id" FROM "${table}" WHERE "${column}" IS NOT NULL ${and} AND ${bare(column)} IN (${marks}) LIMIT 5`, ...norms);
  return rows.map((row) => row.id);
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
  // Keys stored before punctuation was ignored: "MOBILE_MONEY:ABC.123" is ABC123 too.
  const older = keys.map((key) => normalizeTransactionRef(key)!);
  const paymentSelect = { id: true, bookingId: true, note: true, booking: { select: { reference: true } } } as const;
  const payment =
    (await db.payment.findFirst({ where: { refKey: { in: keys } }, select: paymentSelect })) ??
    (await db.payment.findFirst({ where: { id: { in: await storedAs(db, 'Payment', 'refKey', older) } }, select: paymentSelect }));
  if (payment) return { kind: 'payment' as const, id: payment.id, bookingId: payment.bookingId, bookingReference: payment.booking.reference, note: payment.note };
  const lineSelect = { id: true, bookingId: true, registrationId: true, notes: true } as const;
  const line =
    (await db.financeTransaction.findFirst({ where: { refKey: { in: keys } }, select: lineSelect })) ??
    (await db.financeTransaction.findFirst({ where: { id: { in: await storedAs(db, 'FinanceTransaction', 'refKey', older) } }, select: lineSelect }));
  if (line) return { kind: 'ledger' as const, id: line.id, bookingId: line.bookingId, registrationId: line.registrationId, note: line.notes };
  // Payments recorded before the key existed have no refKey (no backfill): match their stored reference.
  const unkeyed = await storedAs(db, 'Payment', 'providerRef', [norm], `AND "refKey" IS NULL AND "provider" = 'manual' AND "status" = 'SUCCEEDED'`);
  const legacy = unkeyed.length > 0 ? await db.payment.findFirst({ where: { id: { in: unkeyed } }, select: paymentSelect }) : null;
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
  await lockReference(tx, norm);
  await assertReferenceUnused(tx, reference);
}

/**
 * Inside a receipt's approval: the same uploaded file may be the evidence of
 * one payment only. Serialised per file, like a reference.
 */
export async function claimFile(tx: Prisma.TransactionClient, fileAssetId: string | null, receiptId: string) {
  if (!fileAssetId) return;
  await lockReference(tx, `file:${fileAssetId}`);
  const used = await tx.paymentReceipt.findFirst({ where: { fileAssetId, status: 'APPROVED', id: { not: receiptId } }, select: { reference: true, booking: { select: { reference: true } } } });
  if (used) throw new ApiError(409, `This receipt file has already been approved as ${used.reference} on booking ${used.booking.reference}. Nothing has been saved.`, 'receipt_file_used');
}

async function lockReference(tx: Prisma.TransactionClient, norm: string) {
  if (isPostgres) await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(hashtext(${`payref:${norm}`}))`;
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

/* --------------------------- Money sent back --------------------------- */

/**
 * The unique key for a refund's outgoing transaction. Without the method: the
 * same transfer typed as mobile money by one person and as a bank transfer by
 * another is still one refund. Never equal to a payment's key.
 */
export function refundRefKey(reference: string | null | undefined): string | null {
  const norm = normalizeTransactionRef(reference);
  return norm ? `REFUND:${norm}` : null;
}

export const refundAlreadyRecorded = (where?: string | null) =>
  new ApiError(409, `A refund with this reference is already recorded${where ? ` on ${where}` : ''}. Nothing new has been saved.`, 'refund_already_recorded');

/**
 * Inside a refund's transaction: refuses an outgoing reference that is already
 * on another refund, anywhere in the books, or that belongs to money that came
 * in. Serialised per reference like claimReference; the unique key written on
 * the line is what holds in the end. `exceptId`: the line being edited.
 */
export async function claimRefundReference(tx: Prisma.TransactionClient, reference: string | null | undefined, options: { field?: string; exceptId?: string } = {}) {
  const norm = normalizeTransactionRef(reference);
  if (!norm) return;
  await lockReference(tx, norm);
  const select = { id: true, reference: true, bookingId: true } as const;
  const keyed = await tx.financeTransaction.findUnique({ where: { refKey: `REFUND:${norm}` }, select });
  // Refunds recorded before the key existed have none (no backfill): compare their reference as typed.
  const unkeyed = await tx.financeTransaction.findMany({ where: { type: 'REFUND', refKey: null, reference: { not: null }, status: { not: 'CANCELLED' } }, select });
  // Keys stored before punctuation was ignored.
  const older = await tx.financeTransaction.findMany({ where: { id: { in: await storedAs(tx, 'FinanceTransaction', 'refKey', [`REFUND${norm}`]) } }, select });
  const taken = [keyed, ...older, ...unkeyed.filter((row) => normalizeTransactionRef(row.reference) === norm)].find((row) => row && row.id !== options.exceptId);
  if (taken) {
    const booking = taken.bookingId ? await tx.booking.findUnique({ where: { id: taken.bookingId }, select: { reference: true } }) : null;
    throw refundAlreadyRecorded(booking ? `booking ${booking.reference}` : taken.bookingId ? null : 'a line in Finance');
  }
  if (await referenceAlreadyPaid(tx, reference)) {
    throw new ApiError(422, 'That is the reference of a payment that came in. Nothing has been saved.', 'validation_error', {
      [options.field ?? 'reference']: 'That is the reference of a payment that came in. Enter the one for the money you sent back.',
    });
  }
}

/** withReferenceGuard, for refunds. */
export async function withRefundReferenceGuard<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isRefKeyViolation(error)) throw refundAlreadyRecorded();
    throw error;
  }
}
