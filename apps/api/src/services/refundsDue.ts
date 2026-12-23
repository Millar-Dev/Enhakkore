import type { Prisma } from '@prisma/client';
import { REFUND_CAUSE_LABELS, REFUND_DUE_DAYS, formatMoney, moneyBackLines, moneyBackOpen, refundDueStates, refundFigures, type MoneyBack } from '@enhakkore/shared';
import { ApiError } from '../lib/http';
import { shortCode } from '../lib/ids';
import { prisma } from '../lib/prisma';
import { notifyStaff } from './notifications';

/**
 * Money owed back on trip bookings (repair 2, part A).
 *
 * `Booking.amountPaid` is the money held for a booking. When a booking closes,
 * or more is held than it costs, what must go back is written on its RefundDue
 * row, in the same transaction as the event that caused it. Refund lines in
 * the books (FinanceTransaction) stay the only evidence of money sent; each
 * one counts against the row when recorded, and finishes it only once a second
 * person has verified it.
 *
 * Everything here runs inside a transaction that has locked the booking row
 * first (lockBooking), so two people acting on one booking go one after the
 * other, on PostgreSQL as on SQLite.
 */

type Tx = Prisma.TransactionClient;

export type DueCause = 'WITHDRAWN' | 'DECLINED' | 'CANCELLED_BY_TEAM' | 'DEPARTURE_CANCELLED' | 'TRAVELLER_LEFT' | 'OVERPAYMENT' | 'LATE_PAYMENT' | 'AFTER_TRIP' | 'OTHER';

/** A booking may take payments, confirm and close. */
export const OPEN_STATUSES = ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'];
/** Closed without the trip being taken: whatever is held goes back. */
export const CLOSED_UNTRAVELLED = ['CANCELLED', 'DECLINED', 'REFUNDED'];

/** What fits a database integer, with room to spare. */
const MAX_HELD = 2_000_000_000;

/** Locks the booking until the transaction ends and reads it as it now stands. */
export async function lockBooking(tx: Tx, id: string) {
  await tx.booking.updateMany({ where: { id }, data: { amountPaid: { increment: 0 } } });
  return tx.booking.findUniqueOrThrow({ where: { id }, include: { refundDue: true } });
}
type Locked = Awaited<ReturnType<typeof lockBooking>>;
type Due = { amountDue: number; amountRecorded: number; amountVerified: number; amountRetained: number };

/** Money held that is neither promised back already nor agreed to be kept: what a closing booking owes. */
export const freeMoney = (booking: { amountPaid: number; refundDue: Due | null }) =>
  booking.amountPaid - (booking.refundDue ? booking.refundDue.amountDue - booking.refundDue.amountRecorded + booking.refundDue.amountRetained : 0);

/**
 * What a traveller still has to pay. Nothing on a closed booking; and money
 * given back after a finished trip does not make its price unpaid again.
 */
export function outstandingOf(booking: { status: string; totalAmount: number; amountPaid: number; refundDue?: Due | null }): number {
  if (CLOSED_UNTRAVELLED.includes(booking.status)) return 0;
  const returned = booking.status === 'COMPLETED' ? (booking.refundDue?.amountRecorded ?? 0) : 0;
  return Math.max(0, booking.totalAmount - booking.amountPaid - returned);
}

const deadline = () => new Date(Date.now() + REFUND_DUE_DAYS * 86_400_000);

export interface Owed { id: string; entryId: string; amount: number; cause: DueCause; currency: string }

/**
 * Adds to what is owed on a locked booking. Taken from the money held and not
 * promised yet; beyond that, from money kept earlier under the terms (giving
 * back more than agreed is always allowed), never more than is really held.
 */
export async function addOwed(tx: Tx, booking: Locked, input: { amount: number; cause: DueCause; sourceKey: string; reason?: string | null; actorId: string | null }): Promise<Owed | null> {
  if (input.amount <= 0) return null;
  const fromKept = Math.max(0, input.amount - Math.max(0, freeMoney(booking)));
  if (fromKept > (booking.refundDue?.amountRetained ?? 0)) throw ApiError.unprocessable('That is more than is held on this booking. Nothing has been saved.', 'invalid_amount');
  // Fourteen days run from the moment there was nothing left to send and more became owed.
  const settled = !booking.refundDue || booking.refundDue.amountDue <= booking.refundDue.amountRecorded;
  const due = booking.refundDue
    ? await tx.refundDue.update({
        where: { id: booking.refundDue.id },
        data: { amountDue: { increment: input.amount }, amountRetained: { decrement: fromKept }, ...(settled ? { resolvedAt: null, dueBy: deadline() } : {}) },
      })
    : await tx.refundDue.create({ data: { reference: `RD-${shortCode(6)}`, bookingId: booking.id, currency: booking.currency, amountDue: input.amount, dueBy: deadline() } });
  const row = { refundDueId: due.id, cause: input.cause, reason: input.reason || null, createdById: input.actorId };
  // Money that was kept and now goes back after all is written as such, so the history always adds up to the figures.
  const released = fromKept > 0 ? await tx.refundDueEntry.create({ data: { ...row, kind: 'RELEASED', amount: fromKept, sourceKey: `${input.sourceKey}:kept` } }) : null;
  const added = input.amount > fromKept ? await tx.refundDueEntry.create({ data: { ...row, kind: 'ADDED', amount: input.amount - fromKept, sourceKey: input.sourceKey } }) : null;
  const entry = (added ?? released)!;
  booking.refundDue = due;
  return { id: due.id, entryId: entry.id, amount: input.amount, cause: input.cause, currency: due.currency };
}

/**
 * Called by whatever has just closed a booking, in that same transaction:
 * everything still held becomes owed. Lowering that afterwards needs a reason,
 * the terms and a second person. Returns null when nothing is held.
 */
export async function oweEverythingHeld(tx: Tx, bookingId: string, input: { cause: DueCause; reason?: string | null; actorId: string | null; gatewayPayments?: boolean }): Promise<Owed | null> {
  const booking = await lockBooking(tx, bookingId);
  if (booking.channel === 'CHECKOUT' && booking.amountPaid === 0 && input.gatewayPayments !== false) {
    // Checkout keeps no running total: count what its (real) payments still hold.
    const real = await tx.payment.aggregate({ where: { bookingId, status: 'SUCCEEDED', simulated: false }, _sum: { amount: true } });
    await holdMore(tx, booking, real._sum.amount ?? 0);
  }
  return addOwed(tx, booking, { ...input, amount: freeMoney(booking), sourceKey: `close:${bookingId}` });
}

/** Checkout money that no gateway could return: from now on it is held, and owed. */
export async function oweByHand(tx: Tx, bookingId: string, input: { amount: number; cause: DueCause; reason?: string | null; actorId: string | null }) {
  const booking = await lockBooking(tx, bookingId);
  await holdMore(tx, booking, input.amount);
  return addOwed(tx, booking, { ...input, sourceKey: `gateway:${bookingId}` });
}

async function holdMore(tx: Tx, booking: Locked, amount: number) {
  if (amount <= 0) return;
  if (booking.amountPaid + amount > MAX_HELD) throw ApiError.unprocessable('That is more than can be recorded on one booking.', 'invalid_amount');
  await tx.booking.update({ where: { id: booking.id }, data: { amountPaid: { increment: amount } } });
  booking.amountPaid += amount;
}

/* ------------------------------ Money coming in ----------------------------- */

/** How much of a payment would be owed straight back, on a booking as it stands. */
export function excessOf(booking: { status: string; totalAmount: number; amountPaid: number; refundDue: Due | null }, amount: number): number {
  if (CLOSED_UNTRAVELLED.includes(booking.status)) return amount;
  const returned = booking.status === 'COMPLETED' ? (booking.refundDue?.amountRecorded ?? 0) : 0;
  return Math.min(amount, Math.max(0, freeMoney(booking) + returned + amount - booking.totalAmount));
}

/** Refuses money that would be owed back until staff have said, seeing how much, that this is what arrived. */
export function owedBackNotConfirmed(booking: { status: string; currency: string; totalAmount: number; amountPaid: number }, excess: number) {
  const closed = CLOSED_UNTRAVELLED.includes(booking.status);
  const money = formatMoney({ amount: excess, currency: booking.currency });
  return new ApiError(
    422,
    closed
      ? `This booking is closed, so all of it (${money}) would be owed back to the traveller. Confirm that this money really arrived.`
      : `That is ${money} more than is still due, and it would be owed back to the traveller. Check the amount, or confirm that this is what really arrived.`,
    closed ? 'owed_back_confirm' : booking.totalAmount <= booking.amountPaid ? 'already_paid' : 'invalid_amount',
  );
}

/**
 * Counts a payment on a locked booking. Whatever is more than the price, or
 * arrives on a closed booking, is owed back in the same transaction. A closed
 * booking stays closed.
 */
export async function takePayment(tx: Tx, booking: Locked, input: { amount: number; confirmed: boolean; sourceKey: string; actorId: string }): Promise<Owed | null> {
  const excess = excessOf(booking, input.amount);
  if (excess > 0 && !input.confirmed) throw owedBackNotConfirmed(booking, excess);
  await holdMore(tx, booking, input.amount);
  return addOwed(tx, booking, { amount: excess, cause: CLOSED_UNTRAVELLED.includes(booking.status) ? 'LATE_PAYMENT' : 'OVERPAYMENT', sourceKey: input.sourceKey, actorId: input.actorId });
}

/* ------------------------------ Money going out ----------------------------- */

/**
 * Counts a refund that has just been sent: less is held, and the row it pays
 * says so. Money given back that was not owed yet (goodwill, or a booking from
 * before these rows existed) is added first, so that every refund on a booking
 * belongs to one. On an older closed booking the rest of what is held is then
 * owed too, instead of being forgotten.
 */
export async function takeRefund(tx: Tx, booking: Locked, input: { amount: number; reason: string; sourceKey: string; actorId: string }): Promise<{ refundDueId: string; added: Owed | null }> {
  if (input.amount > booking.amountPaid) throw ApiError.unprocessable('That is more than is held on this booking. Nothing has been saved.', 'invalid_amount');
  const waiting = booking.refundDue ? booking.refundDue.amountDue - booking.refundDue.amountRecorded : 0;
  const missing = input.amount - waiting;
  const wholeBooking = !booking.refundDue && CLOSED_UNTRAVELLED.includes(booking.status);
  const added = await addOwed(tx, booking, {
    amount: wholeBooking ? Math.max(missing, freeMoney(booking)) : missing,
    cause: booking.status === 'COMPLETED' ? 'AFTER_TRIP' : 'OTHER',
    reason: input.reason,
    sourceKey: input.sourceKey,
    actorId: input.actorId,
  });
  await tx.booking.update({ where: { id: booking.id }, data: { amountPaid: { decrement: input.amount } } });
  const due = await tx.refundDue.update({ where: { id: booking.refundDue!.id }, data: { amountRecorded: { increment: input.amount }, rejectedAt: null } });
  return { refundDueId: due.id, added };
}

/** Nothing left to send or to check: finished. Anything left: open again. */
async function settle(tx: Tx, refundDueId: string) {
  const due = await tx.refundDue.findUniqueOrThrow({ where: { id: refundDueId } });
  const done = due.amountVerified >= due.amountDue;
  if (done === (due.resolvedAt !== null)) return due;
  return tx.refundDue.update({ where: { id: due.id }, data: { resolvedAt: done ? new Date() : null } });
}

/** A second person has verified a refund line: only now has the money gone back. */
export async function refundVerified(tx: Tx, line: { refundDueId: string | null; amount: number }) {
  if (!line.refundDueId) return null;
  await tx.refundDue.update({ where: { id: line.refundDueId }, data: { amountVerified: { increment: line.amount } } });
  return settle(tx, line.refundDueId);
}

/**
 * A refund line was refused or taken back: the money is held again, and owed
 * again. The booking stays as it is, open or closed.
 */
export async function refundUndone(tx: Tx, booking: Locked, line: { id: string; refundDueId: string | null; amount: number }, actorId: string) {
  await holdMore(tx, booking, line.amount);
  if (line.refundDueId) {
    booking.refundDue = await tx.refundDue.update({ where: { id: line.refundDueId }, data: { amountRecorded: { decrement: line.amount }, rejectedAt: new Date() } });
    return booking.refundDue;
  }
  // A refund from before these rows existed: on a closed booking what is held is now owed.
  if (CLOSED_UNTRAVELLED.includes(booking.status)) {
    await addOwed(tx, booking, { amount: freeMoney(booking), cause: 'OTHER', reason: 'An earlier refund was refused at its check', sourceKey: `undone:${line.id}`, actorId });
    booking.refundDue = await tx.refundDue.update({ where: { bookingId: booking.id }, data: { rejectedAt: new Date() } });
  }
  return booking.refundDue;
}

/**
 * A recorded payment never arrived: it is no longer held, so it cannot be owed
 * either. Refused when the money has already been sent back.
 */
export async function paymentUndone(tx: Tx, booking: Locked, input: { amount: number; lineId: string; reason: string; actorId: string }) {
  if (booking.amountPaid < input.amount) {
    throw new ApiError(409, 'Refunds have already been recorded against this payment. Deal with those first. Nothing has been saved.', 'already_refunded');
  }
  await tx.booking.update({ where: { id: booking.id }, data: { amountPaid: { decrement: input.amount } } });
  booking.amountPaid -= input.amount;
  const short = Math.max(0, -freeMoney(booking));
  if (short === 0 || !booking.refundDue) return booking.refundDue;
  const fromDue = Math.min(short, booking.refundDue.amountDue - booking.refundDue.amountRecorded);
  await tx.refundDue.update({ where: { id: booking.refundDue.id }, data: { amountDue: { decrement: fromDue }, amountRetained: { decrement: short - fromDue } } });
  await tx.refundDueEntry.create({
    data: { refundDueId: booking.refundDue.id, kind: 'CORRECTION', cause: 'NOT_RECEIVED', amount: short, reason: input.reason, sourceKey: `not-received:${input.lineId}`, createdById: input.actorId },
  });
  booking.refundDue = await settle(tx, booking.refundDue.id);
  return booking.refundDue;
}

/** Two people agreed to keep some under the terms: less is owed. */
export async function retain(tx: Tx, booking: Locked, amount: number) {
  const due = booking.refundDue!;
  if (amount > due.amountDue - due.amountRecorded) {
    throw new ApiError(409, 'Less than that is still to be sent, because a refund was recorded meanwhile. Nothing has been saved.', 'reduction_too_large');
  }
  await tx.refundDue.update({ where: { id: due.id }, data: { amountDue: { decrement: amount }, amountRetained: { increment: amount } } });
  return settle(tx, due.id);
}

/**
 * The payment status of an open booking, from its receipts and what has been
 * verified, instead of from whichever button was pressed last (P-20).
 */
export async function paymentStatusNow(tx: Tx, booking: { id: string; amountPaid: number }): Promise<string> {
  const receipts = await tx.paymentReceipt.groupBy({ by: ['status'], where: { bookingId: booking.id }, _count: { _all: true } });
  const has = (status: string) => receipts.some((row) => row.status === status);
  if (has('UNDER_VERIFICATION')) return 'UNDER_VERIFICATION';
  if (has('SUBMITTED')) return 'RECEIPT_SUBMITTED';
  if (booking.amountPaid > 0) return 'APPROVED';
  return has('REJECTED') ? 'REJECTED' : 'AWAITING_PAYMENT';
}

/* --------------------------------- Notices --------------------------------- */

/** Tells finance there is money to return. After the commit; once per cause. */
export async function tellFinanceOwed(owed: Owed | null, bookingReference: string) {
  if (!owed) return;
  await notifyStaff('finance.view', {
    type: 'TRIP_UPDATE',
    title: `Money to return · ${bookingReference}`,
    body: `${formatMoney({ amount: owed.amount, currency: owed.currency })} is owed back. ${REFUND_CAUSE_LABELS[owed.cause] ?? ''}.`,
    link: `/admin/finance?tab=return&q=${encodeURIComponent(bookingReference)}`,
    dedupeKey: `refund-due:${owed.entryId}`,
  }).catch((error) => console.error(`[refunds] finance was not told about ${bookingReference}:`, error instanceof Error ? error.name : 'error'));
}

/** " TZS 200,000 is owed back to you." to end a notice with, or nothing. */
export const owedSentence = (owed: Pick<Owed, 'amount' | 'currency'> | null) =>
  owed ? ` ${moneyBackLines({ currency: owed.currency, owed: owed.amount, checking: 0, returned: 0, kept: 0, returnedAt: null })[0]}` : '';

/* ------------------------------- What is shown ------------------------------ */

type Shown = { id: string; status: string; paymentStatus: string; amountPaid: number; currency: string };

/** What each booking's traveller is told about money coming back, for the bookings that have any. */
export async function moneyBackFor(bookings: Shown[]): Promise<Map<string, MoneyBack>> {
  const out = new Map<string, MoneyBack>();
  if (bookings.length === 0) return out;
  const rows = await prisma.refundDue.findMany({ where: { bookingId: { in: bookings.map((booking) => booking.id) } } });
  for (const row of rows) {
    const { toSend, checking, returned } = refundFigures(row);
    out.set(row.bookingId, { currency: row.currency, owed: toSend, checking, returned, kept: row.amountRetained, returnedAt: row.resolvedAt?.toISOString() ?? null });
  }
  // Closed with a refund before these rows existed: only the books say what was sent.
  const older = bookings.filter((booking) => booking.status === 'REFUNDED' && !out.has(booking.id));
  if (older.length > 0) {
    const lines = await prisma.financeTransaction.findMany({
      where: { type: 'REFUND', status: { in: ['PENDING', 'VERIFIED'] }, bookingId: { in: older.map((booking) => booking.id) } },
      select: { bookingId: true, status: true, amount: true },
    });
    for (const booking of older) {
      const sum = (status: string) => lines.filter((line) => line.bookingId === booking.id && line.status === status).reduce((total, line) => total + line.amount, 0);
      const [checking, returned] = [sum('PENDING'), sum('VERIFIED')];
      if (checking + returned > 0) out.set(booking.id, { currency: booking.currency, owed: 0, checking, returned, kept: 0, returnedAt: null });
    }
  }
  return out;
}

export const REFUND_BEING_CHECKED = 'Refund recorded, being checked';
const REFUND_BEING_CHECKED_SW = 'Marejesho ya fedha yamehifadhiwa na yanasubiri uhakiki.';

/**
 * The statuses a traveller's app is given. "Refunded" is said only when every
 * shilling owed has been sent and checked. Until then a closed booking is
 * simply closed (CANCELLED), with a payment status installed older versions
 * have no word for, which makes them show `paymentStatusLabel` as it comes.
 * The stored booking is not changed.
 */
export function forTraveller(booking: Shown, back: MoneyBack | undefined, locale?: string | null) {
  const closed = CLOSED_UNTRAVELLED.includes(booking.status);
  const sw = locale === 'sw';
  const same = { status: booking.status, paymentStatus: booking.paymentStatus, refundPending: false, moneyBack: back ?? null, moneyBackLabel: null as string | null };
  if (!closed) return same;
  const status = booking.status === 'REFUNDED' ? 'CANCELLED' : booking.status;
  const sentence = back ? moneyBackLines(back, sw ? 'sw' : 'en').join(' ') : '';
  if (back && moneyBackOpen(back)) {
    const onlyChecking = back.owed === 0 && back.returned === 0;
    return { ...same, status, paymentStatus: back.checking > 0 ? 'REFUND_RECORDED' : 'REFUND_DUE', refundPending: back.checking > 0, moneyBackLabel: onlyChecking ? (sw ? REFUND_BEING_CHECKED_SW : REFUND_BEING_CHECKED) : sentence };
  }
  // Refunded in part before the amount owed was tracked: some is still held, so it is not called refunded.
  if (booking.status === 'REFUNDED' && !(back && back.returnedAt) && booking.amountPaid > 0) return { ...same, status, paymentStatus: 'REFUND_PART', moneyBackLabel: sentence || 'Closed' };
  if (back && back.returned > 0) return { ...same, paymentStatus: 'REFUNDED', moneyBackLabel: back.kept > 0 || booking.status !== 'REFUNDED' ? sentence : null };
  // All of it was kept under the terms: nothing was refunded, so it is not called that.
  if (back && back.kept > 0) return { ...same, status, paymentStatus: booking.paymentStatus === 'REFUNDED' ? 'CANCELLED' : booking.paymentStatus, moneyBackLabel: sentence };
  return same;
}

/** The status to show anyone for each booking: never REFUNDED while money is still owed, unchecked or held. */
export async function shownStatuses(bookings: Shown[]): Promise<Map<string, string>> {
  const backs = await moneyBackFor(bookings);
  return new Map(bookings.map((booking) => [booking.id, forTraveller(booking, backs.get(booking.id)).status]));
}

/** A row as the team sees it: figures, labels and what can still be done. */
export function dueView<T extends Due & { dueBy: Date; rejectedAt: Date | null }>(due: T) {
  return { ...due, ...refundFigures(due), states: refundDueStates(due) };
}
