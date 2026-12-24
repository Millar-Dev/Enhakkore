import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  DIVISIONS,
  DONATION_STATUSES,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  PAYMENT_RECORD_METHODS,
  RELATED_TYPES,
  SUPPORTED_CURRENCIES,
  formatMoney,
  moneyBackLines,
  moneyInputHelp,
  refundEvidenceProblem,
  toMajor,
  toMinor,
} from '@enhakkore/shared';
import { ApiError, pageParams, paginated, route } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { textContains } from '../../lib/search';
import { assertNotOwnMoney, assertPermission, can, isHeldForTwoFactor, twoFactorSetupRequired } from '../../middleware/auth';
import { audit, auditRow, changedFields } from '../../services/audit';
import { DELETED_HOLDER, deletedAmong, donationWithoutDonor, donationsWithoutDonors, donorSearchWhere, lineWithoutName, linesHiddenFromSearch, linesWithoutNames } from '../../services/deletedAccounts';
import { notify, notifyStaff, notifyStaffNotPartners } from '../../services/notifications';
import { OPEN_STATUSES, lockBooking, moneyBackFor, paymentStatusNow, paymentUndone, refundUndone, refundVerified, ticketMoneyBackFor } from '../../services/refundsDue';
import { figuresOf, lockTicket, tellHolder } from '../../services/ticketMoney';
import { retryOnConflict } from '../../lib/txConflict';
import { byCurrency } from '../../services/ledger';
import { claimRefundReference, refundRefKey, withRefundReferenceGuard } from '../../services/paymentRefs';

/**
 * The money side of the control centre.
 *
 * Two ledgers, deliberately apart: `FinanceTransaction` is Enhakkore's
 * business (income, expenses, refunds) and `Donation` is money given to impact
 * work. No report here ever adds one to the other, and no total ever adds two
 * currencies together — every sum is keyed by currency.
 */
export const financeRouter = Router();

const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const dateParam = (value: unknown) => {
  const raw = str(value);
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
  return raw;
};

async function transactionWhere(query: Record<string, unknown>) {
  const where: Record<string, unknown> = {};
  const type = str(query.type);
  if (type && type !== 'all') where.type = type;
  const status = str(query.status);
  if (status && status !== 'all') where.status = status;
  else where.status = { not: 'CANCELLED' };
  for (const key of ['division', 'category', 'currency', 'relatedType', 'relatedId', 'paymentMethod']) {
    const value = str(query[key]);
    if (value && value !== 'all') where[key] = value;
  }
  const from = dateParam(query.from);
  const to = dateParam(query.to);
  if (from || to) {
    where.date = {
      ...(from ? { gte: new Date(`${from}T00:00:00Z`) } : {}),
      ...(to ? { lte: new Date(`${to}T23:59:59Z`) } : {}),
    };
  }
  const q = str(query.q);
  if (q) where.OR = [{ reference: textContains(q) }, { counterparty: textContains(q), id: { notIn: await linesHiddenFromSearch(q) } }, { notes: textContains(q) }, { relatedLabel: textContains(q) }];
  return where;
}

/* ------------------------------ Transactions ------------------------------ */

/*
 * Maker-checker for hand-recorded money (audit L-9), the same rule for
 * everyone, the owner included:
 *  - A line or donation recorded by hand always starts PENDING, whatever
 *    status was asked for. Asking for VERIFIED / SUCCEEDED on creation would
 *    be the recorder verifying their own entry.
 *  - Only someone OTHER than the recorder can verify it (403 maker_checker).
 *    Only verified lines count in reports; only verified donations count
 *    towards a project's public total.
 *  - The figures (amount, currency, date, type, category, division; for a
 *    donation amount, currency, project) can be corrected only by the person
 *    who recorded them, and only while not yet verified — so whoever verifies
 *    is never the person who chose the figures. A verified line is locked:
 *    to correct it, cancel it and record a new line (a reversal), or move it
 *    back to pending (needs finance.publish) for its recorder to correct.
 *    Lines with no recorded maker (written before this rule) cannot have
 *    their figures changed: cancel and re-record.
 * With only one active person holding the permission, nothing hand-recorded
 * can be verified until a second person is given it. That is deliberate.
 */
/** True when a PATCH would change a transaction's figures (fields sent unchanged do not count). */
function transactionFiguresChange(
  input: { amount?: number; currency?: string; date?: string; type?: string; category?: string; division?: string },
  before: { amount: number; currency: string; date: Date; type: string; category: string; division: string },
): boolean {
  const currency = input.currency ?? before.currency;
  return (
    (input.amount !== undefined && toMinor(input.amount, currency) !== before.amount) ||
    (input.currency !== undefined && input.currency !== before.currency) ||
    (input.date !== undefined && input.date !== before.date.toISOString().slice(0, 10)) ||
    (input.type !== undefined && input.type !== before.type) ||
    (input.category !== undefined && input.category !== before.category) ||
    (input.division !== undefined && input.division !== before.division)
  );
}

/** True when a PATCH would change a donation's figures. */
function donationFiguresChange(
  input: { amount?: number; currency?: string; projectId?: string | null },
  before: { amount: number; currency: string; projectId: string | null },
): boolean {
  const currency = input.currency ?? before.currency;
  return (
    (input.amount !== undefined && toMinor(input.amount, currency) !== before.amount) ||
    (input.currency !== undefined && input.currency !== before.currency) ||
    (input.projectId !== undefined && (input.projectId || null) !== before.projectId)
  );
}

function makerChecker(message: string) {
  return new ApiError(403, message, 'maker_checker');
}

/** Who recorded a line and who checked it, with both times — what the audit trail keeps for every verification. */
function makerChecked(row: { createdById: string | null; createdAt: Date; verifiedById: string | null; verifiedAt: Date | null }) {
  return { makerId: row.createdById, makerAt: row.createdAt.toISOString(), checkerId: row.verifiedById, checkerAt: row.verifiedAt?.toISOString() ?? null };
}

/**
 * The second check on a line written by a booking or ticket payment (P-2).
 * Booking money is confirmed at once by the person who recorded it; the
 * ledger line stays PENDING until someone else with finance.publish verifies
 * it here. Refused for the maker, for money on the checker's own booking or
 * registration, and for any move other than PENDING → VERIFIED (a mistake is
 * corrected by a refund on the booking, never by editing the books). The move
 * is conditional, so two checkers at once verify it once.
 */
async function verifyPaymentLine(
  req: Parameters<typeof assertPermission>[0],
  before: { id: string; status: string; type: string; amount: number; currency: string; createdById: string | null; bookingId: string | null; registrationId: string | null },
  status: string,
  notes: { notes?: string | null; receiptUrl?: string | null },
) {
  if (status !== 'VERIFIED') {
    throw ApiError.unprocessable('This line came from a recorded booking or ticket payment. It can only be verified, or refused with a reason.', 'verified_locked');
  }
  if (before.status !== 'PENDING') {
    throw new ApiError(409, before.status === 'VERIFIED' ? 'This line has already been verified.' : 'This line is cancelled.', 'already_verified');
  }
  assertPermission(req, 'finance.publish');
  if (before.createdById === req.auth!.id) throw makerChecker('You recorded this payment, so someone else has to verify it.');
  const owner = before.bookingId
    ? (await prisma.booking.findUnique({ where: { id: before.bookingId }, select: { userId: true } }))?.userId
    : (await prisma.eventRegistration.findUnique({ where: { id: before.registrationId! }, select: { userId: true } }))?.userId;
  assertNotOwnMoney(req, owner, 'This payment is on your own booking, so someone else has to verify it.');
  const now = new Date();
  const { row, due } = await retryOnConflict(() =>
    prisma.$transaction(async (tx) => {
      // The booking is locked first, like everything that moves its money (services/refundsDue).
      if (before.bookingId) await lockBooking(tx, before.bookingId);
      else await lockTicket(tx, before.registrationId!);
      const moved = await tx.financeTransaction.updateMany({
        where: { id: before.id, status: 'PENDING' },
        data: { ...notes, status: 'VERIFIED', verifiedById: req.auth!.id, verifiedAt: now },
      });
      if (moved.count === 0) throw new ApiError(409, 'Someone has just decided this line. Refresh to see it.', 'already_verified');
      const line = await tx.financeTransaction.findUniqueOrThrow({ where: { id: before.id } });
      const settled = line.type === 'REFUND' ? await refundVerified(tx, line) : null;
      await tx.auditLog.create({
        data: auditRow(req, {
          action: 'finance',
          entityType: 'transactions',
          entityId: line.id,
          summary: `Verified ${line.type.toLowerCase()} ${toMajor(line.amount, line.currency)} ${line.currency} from a recorded ${line.bookingId ? 'booking' : 'ticket'} payment (second check)${proofRemark(line)}`,
          before: { status: before.status },
          after: { status: line.status, ...makerChecked(line), ...(settled ? { refundDueId: settled.id, stillOpen: settled.amountDue - settled.amountVerified } : {}) },
          sensitive: true,
        }),
      });
      return { row: line, due: settled };
    }),
  );
  if (row.type === 'REFUND' && row.bookingId && due) await tellReturned(row.bookingId, row.id);
  if (row.type === 'REFUND' && row.registrationId && due) await tellTicketReturned(row.registrationId, row.id);
  return row;
}

/** Tells the traveller where their money stands, once a refund has passed its second check. */
async function tellReturned(bookingId: string, lineId: string) {
  const booking = await prisma.booking.findUnique({ where: { id: bookingId }, include: { trip: { select: { title: true } }, user: { select: { locale: true } } } });
  const back = booking ? (await moneyBackFor([booking])).get(booking.id) : undefined;
  if (!booking || !back) return;
  await notify({
    userId: booking.userId,
    type: 'PAYMENT_CONFIRMED',
    title: `Money returned · ${booking.trip.title}`,
    body: moneyBackLines(back, booking.user.locale === 'sw' ? 'sw' : 'en').join(' '),
    link: `/account/applications/${booking.reference}`,
    dedupeKey: `refund-verified:${lineId}`,
  }).catch(() => undefined);
}

/** The same for a ticket holder. */
async function tellTicketReturned(registrationId: string, lineId: string) {
  const ticket = await prisma.eventRegistration.findUnique({ where: { id: registrationId }, include: { event: { select: { title: true, slug: true } } } });
  const back = (await ticketMoneyBackFor([registrationId])).get(registrationId);
  if (!ticket || !back) return;
  await tellHolder(ticket, { line: { en: moneyBackLines(back, 'en').join(' '), sw: moneyBackLines(back, 'sw').join(' ') }, key: `refund-verified:${lineId}`, type: 'PAYMENT_CONFIRMED' });
}

const whySchema = z.object({ reason: z.string({ required_error: 'Say why.' }).trim().min(3, 'Say why.').max(1000) });

/** A booking's or ticket's own ledger line that is still waiting for its second check, or a clear refusal. */
async function waitingLine(id: string, type: 'REFUND' | 'INCOME') {
  const line = await prisma.financeTransaction.findUnique({ where: { id } });
  if (!line) throw ApiError.notFound('That line does not exist.');
  if ((!line.bookingId && !line.registrationId) || line.type !== type) {
    throw ApiError.unprocessable(type === 'REFUND' ? 'Only a refund recorded on a trip booking or a ticket can be refused here.' : 'Only a payment recorded on a trip booking or a ticket can be marked as not received here.', 'wrong_line');
  }
  if (line.status !== 'PENDING') {
    throw new ApiError(409, line.status === 'VERIFIED' ? 'This line has already been verified, so it can no longer be refused.' : 'This line has already been refused or cancelled.', 'already_decided');
  }
  if (line.bookingId) {
    const booking = await prisma.booking.findUniqueOrThrow({ where: { id: line.bookingId }, include: { trip: { select: { title: true } } } });
    return { line, owner: { kind: 'booking' as const, id: booking.id, reference: booking.reference, userId: booking.userId, status: booking.status, title: booking.trip.title, ticket: null } };
  }
  const ticket = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: line.registrationId! }, include: { event: { select: { title: true, slug: true } } } });
  return { line, owner: { kind: 'ticket' as const, id: ticket.id, reference: ticket.reference, userId: ticket.userId, status: ticket.status, title: ticket.event.title, ticket } };
}

const decidedMeanwhile = () => new ApiError(409, 'Someone has just decided this line. Refresh to see it.', 'already_decided');

/**
 * Refuses a refund at its second check (the money did not arrive, or the entry
 * is wrong), or takes one's own entry back before that check. The line stays
 * in the books as cancelled, with who and why; its reference is free again;
 * the money is held and owed again. A closed booking stays closed.
 */
financeRouter.post(
  '/transactions/:id/reject',
  route(async (req, res) => {
    assertPermission(req, 'finance.view');
    const { reason } = whySchema.parse(req.body);
    const { line, owner } = await waitingLine(req.params.id, 'REFUND');
    const own = line.createdById === req.auth!.id;
    if (own) assertPermission(req, 'finance.create');
    else assertPermission(req, 'finance.publish');
    assertNotOwnMoney(req, owner.userId, `This refund is on your own ${owner.kind}, so someone else has to decide it.`);
    const row = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        const locked = owner.kind === 'ticket' ? await lockTicket(tx, owner.id) : await lockBooking(tx, owner.id);
        const moved = await tx.financeTransaction.updateMany({
          where: { id: line.id, status: 'PENDING' },
          data: { status: 'CANCELLED', refKey: null, rejectedById: req.auth!.id, rejectedAt: new Date(), rejectReason: reason },
        });
        if (moved.count === 0) throw decidedMeanwhile();
        const due = await refundUndone(tx, locked, line, req.auth!.id);
        await tx.auditLog.create({
          data: auditRow(req, {
            action: 'finance',
            entityType: 'transactions',
            entityId: line.id,
            summary: `${own ? 'Took back their own entry of a' : 'Refused a'} refund of ${toMajor(line.amount, line.currency)} ${line.currency} on ${owner.reference}: ${reason}`,
            before: { status: 'PENDING', reference: line.reference, makerId: line.createdById },
            after: { status: 'CANCELLED', reason, ...(due ? { refundDueId: due.id, stillToSend: due.amountDue - due.amountRecorded } : {}) },
            sensitive: true,
          }),
        });
        return tx.financeTransaction.findUniqueOrThrow({ where: { id: line.id } });
      }),
    );
    if (!own && line.createdById) {
      await notify({
        userId: line.createdById,
        type: 'TRIP_UPDATE',
        title: `Refund refused · ${owner.reference}`,
        body: `The refund of ${formatMoney({ amount: line.amount, currency: line.currency })} you recorded was refused at its check: ${reason}. The money is owed again.`,
        link: `/admin/finance?tab=return&q=${encodeURIComponent(owner.reference)}`,
        dedupeKey: `refund-refused:${line.id}`,
      }).catch(() => undefined);
    }
    res.json(await lineWithoutName(row));
  }),
);

/**
 * A payment someone recorded turns out never to have arrived. The line and the
 * payment stay on record as cancelled and failed, and the booking's paid total
 * (and anything owed back because of it) goes down with it.
 */
financeRouter.post(
  '/transactions/:id/not-received',
  route(async (req, res) => {
    assertPermission(req, 'finance.publish');
    const { reason } = whySchema.parse(req.body);
    const { line, owner } = await waitingLine(req.params.id, 'INCOME');
    if (line.createdById === req.auth!.id) throw makerChecker('You recorded this payment, so someone else has to decide it.');
    assertNotOwnMoney(req, owner.userId, `This payment is on your own ${owner.kind}, so someone else has to decide it.`);
    const row = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        const locked = owner.kind === 'ticket' ? await lockTicket(tx, owner.id) : await lockBooking(tx, owner.id);
        const before = locked.amountPaid;
        const moved = await tx.financeTransaction.updateMany({
          where: { id: line.id, status: 'PENDING' },
          data: { status: 'CANCELLED', refKey: null, rejectedById: req.auth!.id, rejectedAt: new Date(), rejectReason: reason },
        });
        if (moved.count === 0) throw decidedMeanwhile();
        const due = await paymentUndone(tx, locked, { amount: line.amount, lineId: line.id, reason, actorId: req.auth!.id });
        if (line.paymentId) {
          const payment = await tx.payment.update({ where: { id: line.paymentId }, data: { status: 'FAILED', failureCode: 'NOT_RECEIVED', refKey: null } });
          // The receipt it was approved from is no longer proof of anything.
          const receipt = payment.note?.match(/^Receipt (RCP-[0-9A-Z]+)/)?.[1];
          if (receipt) {
            await tx.paymentReceipt.updateMany({
              where: { reference: receipt, bookingId: owner.id, status: 'APPROVED' },
              data: { status: 'REJECTED', reviewNote: 'The team could not find this payment.', reviewedById: req.auth!.id, reviewedAt: new Date() },
            });
          }
        }
        const paymentStatus = !('paymentStatus' in locked) ? null : OPEN_STATUSES.includes(locked.status) ? await paymentStatusNow(tx, locked) : locked.paymentStatus;
        if (paymentStatus && 'paymentStatus' in locked && paymentStatus !== locked.paymentStatus) await tx.booking.update({ where: { id: locked.id }, data: { paymentStatus } });
        await tx.auditLog.create({
          data: auditRow(req, {
            action: 'finance',
            entityType: 'transactions',
            entityId: line.id,
            summary: `Marked a payment of ${toMajor(line.amount, line.currency)} ${line.currency} on ${owner.reference} as not received: ${reason}`,
            before: { status: 'PENDING', amountPaid: before, reference: line.reference, makerId: line.createdById },
            after: { status: 'CANCELLED', amountPaid: locked.amountPaid, reason, bookingStatus: locked.status, ...(due ? { refundDueId: due.id, owedBack: due.amountDue } : {}) },
            sensitive: true,
          }),
        });
        return tx.financeTransaction.findUniqueOrThrow({ where: { id: line.id } });
      }),
    );
    const money = formatMoney({ amount: line.amount, currency: line.currency });
    const { ticket } = owner;
    if (ticket) {
      const place = ticket.status === 'CONFIRMED' ? 'CONFIRMED ' : '';
      await Promise.all([
        tellHolder(ticket, { line: { en: `We could not find the ${money} recorded on your ticket, so it no longer counts as paid. If you sent it, contact Enhakkore with your proof.` }, key: `not-received:${line.id}` }),
        // The place is not taken away by itself: people decide that.
        notifyStaffNotPartners('events.edit', {
          type: 'TRIP_UPDATE',
          title: `Payment not received · ${ticket.reference}`,
          body: `${money} no longer counts as paid on this ${place}ticket. Check what to do about the place.`,
          link: `/admin/registrations?q=${encodeURIComponent(ticket.reference)}`,
          dedupeKey: `not-received:${line.id}`,
        }).catch(() => undefined),
      ]);
      res.json(await lineWithoutName(row));
      return;
    }
    await Promise.all([
      notify({
        userId: owner.userId!,
        type: 'PAYMENT_FAILED',
        title: `Payment not found · ${owner.title}`,
        body: `We could not find the ${money} recorded on your booking, so it no longer counts as paid. If you sent it, contact Enhakkore with your proof.`,
        link: `/account/applications/${owner.reference}`,
        dedupeKey: `not-received:${line.id}`,
      }).catch(() => undefined),
      // The place is not taken away by itself: people decide that.
      notifyStaff('bookings.edit', {
        type: 'TRIP_UPDATE',
        title: `Payment not received · ${owner.reference}`,
        body: `${money} no longer counts as paid on this ${owner.status === 'CONFIRMED' ? 'CONFIRMED ' : ''}booking. Check what to do about the place.`,
        link: `/admin/applications?q=${encodeURIComponent(owner.reference)}`,
        dedupeKey: `not-received:${line.id}`,
      }).catch(() => undefined),
    ]);
    res.json(await lineWithoutName(row));
  }),
);

financeRouter.get(
  '/transactions',
  route(async (req, res) => {
    assertPermission(req, 'finance.view');
    const page = pageParams(req.query as Record<string, unknown>, 50, 200);
    const where = await transactionWhere(req.query as Record<string, unknown>);
    const [items, total, sums] = await Promise.all([
      prisma.financeTransaction.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], skip: page.skip, take: page.take }),
      prisma.financeTransaction.count({ where }),
      prisma.financeTransaction.groupBy({ by: ['type', 'currency', 'status'], where, _sum: { amount: true } }),
    ]);
    // Totals are split by status: verified money and money awaiting its second
    // check are never added together (P-2).
    res.json({
      ...paginated((await linesWithoutNames(items)).map((row) => ({ ...row, awaitingSecondCheck: row.status === 'PENDING' })), total, page),
      totals: sums.map((row) => ({ type: row.type, currency: row.currency, status: row.status, amount: row._sum.amount ?? 0 })),
    });
  }),
);

const transactionSchema = z.object({
  type: z.enum(['INCOME', 'EXPENSE', 'REFUND']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.'),
  amount: z.number({ invalid_type_error: 'Enter an amount.' }).positive('Enter an amount above zero.').max(1e12),
  currency: z.enum(SUPPORTED_CURRENCIES),
  division: z.enum(DIVISIONS),
  category: z.enum([...INCOME_CATEGORIES, ...EXPENSE_CATEGORIES, 'REFUND'] as [string, ...string[]]),
  relatedType: z.enum(RELATED_TYPES).default('NONE'),
  relatedId: z.string().max(60).optional().nullable(),
  relatedLabel: z.string().max(200).optional().nullable(),
  paymentMethod: z.enum(PAYMENT_RECORD_METHODS).optional().nullable(),
  reference: z.string().trim().max(120).optional().nullable(),
  counterparty: z.string().trim().max(200).optional().nullable(),
  notes: z.string().trim().max(3000).optional().nullable(),
  status: z.enum(['PENDING', 'VERIFIED', 'CANCELLED']).default('PENDING'),
  receiptUrl: z.string().trim().max(2000).optional().nullable(),
});

async function relatedLabelFor(type: string, id: string | null | undefined): Promise<string | null> {
  if (!id || type === 'NONE') return null;
  if (type === 'TRIP_DEPARTURE') {
    const departure = await prisma.tripDate.findUnique({ where: { id }, include: { trip: { select: { title: true } } } });
    if (!departure) throw ApiError.badRequest('That departure no longer exists.');
    return `${departure.trip.title} · ${departure.startDate.toISOString().slice(0, 10)}`;
  }
  const model = { EVENT: 'event', EXPERIENCE: 'experience', ACTIVITY: 'activity', PLACE: 'place', CATERING: 'cateringPackage' }[type];
  if (!model) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const row = await (prisma as any)[model].findUnique({ where: { id } });
  if (!row) throw ApiError.badRequest('The linked item no longer exists.');
  return row.title ?? row.name ?? null;
}

function checkCategory(type: string, category: string) {
  const ok =
    (type === 'INCOME' && (INCOME_CATEGORIES as readonly string[]).includes(category)) ||
    (type === 'EXPENSE' && (EXPENSE_CATEGORIES as readonly string[]).includes(category)) ||
    (type === 'REFUND' && category === 'REFUND');
  if (!ok) throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', { category: 'Choose a category that fits the type.' });
}

/** A typed amount in minor units. One with more decimals than its currency has is a typing mistake, never rounded. */
function typedMinor(amount: number, currency: string): number {
  const minor = toMinor(amount, currency);
  if (minor <= 0 || Math.abs(toMajor(minor, currency) - amount) > 1e-6) {
    throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', { amount: moneyInputHelp('decimals', currency) });
  }
  return minor;
}

/**
 * Added to the audit entry when a refund without proof gets its second check.
 * Every way of recording one now asks for proof, so this is one from before.
 */
const proofRemark = (row: { type: string; paymentMethod: string | null; reference: string | null; notes: string | null }) =>
  row.type === 'REFUND' && refundEvidenceProblem({ method: row.paymentMethod, reference: row.reference, note: row.notes }) ? ' — older refund, no proof on file' : '';

/** A refund typed into Finance carries the same proof as one recorded on a booking. */
function assertRefundEvidence(line: { paymentMethod?: string | null; reference?: string | null; notes?: string | null }) {
  const missing = refundEvidenceProblem({ method: line.paymentMethod, reference: line.reference, note: line.notes });
  if (!missing) return;
  const field = { method: 'paymentMethod', reference: 'reference', note: 'notes' }[missing.field];
  throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', { [field]: missing.message });
}

financeRouter.post(
  '/transactions',
  route(async (req, res) => {
    assertPermission(req, 'finance.create');
    const input = transactionSchema.parse(req.body);
    checkCategory(input.type, input.category);
    // Maker-checker: a hand-recorded line starts PENDING; someone else verifies it.
    const status = input.status === 'VERIFIED' ? 'PENDING' : input.status;
    const data = {
      ...input,
      status,
      amount: typedMinor(input.amount, input.currency),
      date: new Date(`${input.date}T12:00:00Z`),
      relatedId: input.relatedType === 'NONE' ? null : (input.relatedId ?? null),
      relatedLabel: (await relatedLabelFor(input.relatedType, input.relatedId)) ?? input.relatedLabel ?? null,
      createdById: req.auth!.id,
    };
    // A cancelled line holds no reference: it can be recorded again correctly.
    const refund = input.type === 'REFUND' && status !== 'CANCELLED';
    if (refund) assertRefundEvidence(input);
    const row = await withRefundReferenceGuard(() =>
      prisma.$transaction(async (tx) => {
        if (refund) await claimRefundReference(tx, input.reference);
        return tx.financeTransaction.create({ data: { ...data, refKey: refund ? refundRefKey(input.reference) : null } });
      }),
    );
    await audit(req, {
      action: 'finance',
      entityType: 'transactions',
      entityId: row.id,
      summary: `Recorded ${input.type.toLowerCase()} of ${input.amount} ${input.currency} (${input.category})${input.status === 'VERIFIED' ? ' — saved as pending: another person verifies it' : ''}`,
      after: row,
      sensitive: true,
    });
    res.status(201).json({ ...row, needsVerificationByAnother: row.status === 'PENDING' });
  }),
);

financeRouter.patch(
  '/transactions/:id',
  route(async (req, res) => {
    assertPermission(req, 'finance.edit');
    const before = await prisma.financeTransaction.findUniqueOrThrow({ where: { id: req.params.id } });
    if (before.bookingId || before.registrationId) {
      // Lines written by a recorded booking payment are changed by refunding
      // on the booking, so the booking's paid total never disagrees with the books.
      // Their figures are locked; the only status move is the second person's check.
      const allowed = z
        .object({ notes: z.string().max(3000).optional().nullable(), receiptUrl: z.string().max(2000).optional().nullable(), status: z.enum(['PENDING', 'VERIFIED', 'CANCELLED']).optional() })
        .parse(req.body);
      if (transactionFiguresChange(transactionSchema.partial().parse(req.body), before)) {
        throw ApiError.unprocessable('This line came from a recorded booking or ticket payment, so its amount and details are locked. To correct it, refund on the booking.', 'verified_locked');
      }
      const { status, ...notes } = allowed;
      // On a refund the note is part of its proof (how cash was handed over): added to, never erased.
      if (before.type === 'REFUND' && notes.notes !== undefined && !(notes.notes ?? '').includes(before.notes ?? '')) {
        throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', { notes: 'The refund’s own note stays. Add to it below what is already there.' });
      }
      if (status === undefined || (status === before.status && status !== 'VERIFIED')) {
        const row = await prisma.financeTransaction.update({ where: { id: before.id }, data: notes });
        return res.json(await lineWithoutName(row));
      }
      return res.json(await lineWithoutName(await verifyPaymentLine(req, before, status, notes)));
    }
    const input = transactionSchema.partial().parse(req.body);
    const type = input.type ?? before.type;
    const currency = input.currency ?? before.currency;
    if (input.category || input.type) checkCategory(type, input.category ?? before.category);
    if (input.status && input.status !== before.status && (input.status === 'VERIFIED' || before.status === 'VERIFIED')) {
      assertPermission(req, 'finance.publish');
    }
    // Re-valuing (L-9): figures change only on a pending line, only by its recorder.
    const changesFigures = transactionFiguresChange(input, before);
    if (changesFigures) {
      if (before.status !== 'PENDING' || (input.status && input.status !== 'PENDING')) {
        throw ApiError.unprocessable(
          'A verified or cancelled line is locked. To correct it, cancel it and record a new line, or move it back to pending first (needs finance.publish).',
          'verified_locked',
        );
      }
      if (!before.createdById || before.createdById !== req.auth!.id) {
        throw makerChecker('Only the person who recorded this line can change its figures. Cancel it and record a corrected line instead.');
      }
    }
    if (input.status === 'VERIFIED' && before.status !== 'VERIFIED' && before.createdById === req.auth!.id) {
      throw makerChecker('You recorded this line, so someone else has to verify it.');
    }
    const data: Record<string, unknown> = { ...input };
    if (input.amount !== undefined) data.amount = typedMinor(input.amount, currency);
    if (input.date) data.date = new Date(`${input.date}T12:00:00Z`);
    if (input.relatedType || input.relatedId !== undefined) {
      data.relatedLabel = (await relatedLabelFor(input.relatedType ?? before.relatedType, input.relatedId ?? before.relatedId)) ?? input.relatedLabel ?? null;
    }
    if (input.status === 'VERIFIED' && before.status !== 'VERIFIED') {
      data.verifiedById = req.auth!.id;
      data.verifiedAt = new Date();
    }
    // A line that is (or becomes) a refund keeps its proof and its reference's key; cancelling frees the reference.
    if (type === 'REFUND' || before.type === 'REFUND') {
      const next = { ...before, ...input };
      // Checking or cancelling an older refund without proof leaves it as it is. Anything else (its
      // amount, day, who it went to…) makes it a refund recorded now, and that needs the proof.
      const changed =
        changesFigures ||
        before.status === 'CANCELLED' ||
        (['paymentMethod', 'reference', 'notes', 'counterparty', 'relatedType', 'relatedId', 'relatedLabel'] as const).some((key) => input[key] !== undefined && (input[key] ?? '') !== (before[key] ?? ''));
      if (type !== 'REFUND' || next.status === 'CANCELLED') data.refKey = null;
      else if (changed) {
        assertRefundEvidence(next);
        data.refKey = refundRefKey(next.reference);
      }
    }
    const row = await withRefundReferenceGuard(() =>
      prisma.$transaction(async (tx) => {
        if (data.refKey && data.refKey !== before.refKey) await claimRefundReference(tx, input.reference ?? before.reference, { exceptId: before.id });
        // The proof was judged on the line as read above, so a refund edited meanwhile is not written over.
        const asRead = type === 'REFUND' || before.type === 'REFUND' ? { updatedAt: before.updatedAt } : {};
        const moved = await tx.financeTransaction.updateMany({ where: { id: before.id, ...asRead }, data });
        if (moved.count === 0) throw new ApiError(409, 'Someone has just changed this refund. Refresh to see it, then try again.', 'refund_conflict');
        return tx.financeTransaction.findUniqueOrThrow({ where: { id: before.id } });
      }),
    );
    const diff = changedFields(before, row);
    const verified = input.status === 'VERIFIED' && before.status !== 'VERIFIED';
    await audit(req, {
      action: 'finance',
      entityType: 'transactions',
      entityId: row.id,
      summary: verified
        ? `Verified ${row.type.toLowerCase()} ${toMajor(row.amount, row.currency)} ${row.currency} (second check)${proofRemark(row)}`
        : `Edited ${row.type.toLowerCase()} ${toMajor(row.amount, row.currency)} ${row.currency}`,
      before: diff.before,
      after: verified ? { ...diff.after, ...makerChecked(row) } : diff.after,
      sensitive: true,
    });
    res.json(row);
  }),
);

/** Transactions are never deleted, only cancelled, so the books keep their history. */
financeRouter.post(
  '/transactions/:id/cancel',
  route(async (req, res) => {
    assertPermission(req, 'finance.delete');
    const before = await prisma.financeTransaction.findUniqueOrThrow({ where: { id: req.params.id } });
    if (before.bookingId || before.registrationId) {
      throw ApiError.unprocessable('This line came from a recorded booking payment. Use Refund on the booking instead.');
    }
    const { reason } = z.object({ reason: z.string().trim().min(3, 'Say why.').max(500) }).parse(req.body);
    const row = await prisma.financeTransaction.update({
      where: { id: before.id },
      // A cancelled refund no longer holds its reference, so it can be recorded again correctly.
      data: { status: 'CANCELLED', notes: `${before.notes ? `${before.notes}\n` : ''}Cancelled: ${reason}`, ...(before.type === 'REFUND' ? { refKey: null } : {}) },
    });
    await audit(req, { action: 'finance', entityType: 'transactions', entityId: row.id, summary: `Cancelled ${row.type.toLowerCase()} ${toMajor(row.amount, row.currency)} ${row.currency}: ${reason}`, sensitive: true });
    res.json(row);
  }),
);

/* -------------------------------- Reports --------------------------------- */

type Sums = Record<string, number>;
const add = (target: Sums, currency: string, amount: number) => {
  target[currency] = (target[currency] ?? 0) + amount;
};

/**
 * Totals, profit, monthly and yearly breakdowns, income by division,
 * profitability per trip departure and per event, outstanding payments and
 * refunds. Everything per currency. Verified lines only.
 */
financeRouter.get(
  '/reports',
  route(async (req, res) => {
    assertPermission(req, 'finance.view');
    const year = Number(req.query.year) || new Date().getUTCFullYear();
    const from = dateParam(req.query.from) ?? `${year}-01-01`;
    const to = dateParam(req.query.to) ?? `${year}-12-31`;
    const lines = await prisma.financeTransaction.findMany({
      where: { status: 'VERIFIED', date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T23:59:59Z`) } },
      orderBy: { date: 'asc' },
    });

    const income: Sums = {};
    const expenses: Sums = {};
    const refunds: Sums = {};
    const monthly: Record<string, { income: Sums; expenses: Sums; refunds: Sums }> = {};
    const byDivision: Record<string, Sums> = {};
    const expenseByCategory: Record<string, Sums> = {};
    const departures: Record<string, { label: string; income: Sums; expenses: Sums; refunds: Sums }> = {};
    const events: Record<string, { label: string; income: Sums; expenses: Sums; refunds: Sums }> = {};

    for (const line of lines) {
      const month = line.date.toISOString().slice(0, 7);
      monthly[month] ??= { income: {}, expenses: {}, refunds: {} };
      const bucket = line.type === 'INCOME' ? 'income' : line.type === 'EXPENSE' ? 'expenses' : 'refunds';
      add({ income, expenses, refunds }[bucket], line.currency, line.amount);
      add(monthly[month]![bucket], line.currency, line.amount);
      if (line.type === 'INCOME') {
        byDivision[line.division] ??= {};
        add(byDivision[line.division]!, line.currency, line.amount);
      }
      if (line.type === 'EXPENSE') {
        expenseByCategory[line.category] ??= {};
        add(expenseByCategory[line.category]!, line.currency, line.amount);
      }
      const target = line.relatedType === 'TRIP_DEPARTURE' ? departures : line.relatedType === 'EVENT' ? events : null;
      if (target && line.relatedId) {
        target[line.relatedId] ??= { label: line.relatedLabel ?? line.relatedId, income: {}, expenses: {}, refunds: {} };
        add(target[line.relatedId]![bucket], line.currency, line.amount);
      }
    }

    const net = (entry: { income: Sums; expenses: Sums; refunds: Sums }): Sums => {
      const out: Sums = {};
      for (const currency of new Set([...Object.keys(entry.income), ...Object.keys(entry.expenses), ...Object.keys(entry.refunds)])) {
        out[currency] = (entry.income[currency] ?? 0) - (entry.refunds[currency] ?? 0) - (entry.expenses[currency] ?? 0);
      }
      return out;
    };

    // Money still owed on live bookings and registrations.
    const [openBookings, openRegistrations, pendingLines] = await Promise.all([
      prisma.booking.findMany({
        where: { channel: 'APPLICATION', status: { in: ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'] } },
        select: { reference: true, totalAmount: true, amountPaid: true, currency: true, user: { select: { name: true } }, trip: { select: { title: true } } },
      }),
      prisma.eventRegistration.findMany({
        where: { status: { in: ['PENDING_PAYMENT', 'CONFIRMED'] } },
        select: { reference: true, status: true, quantity: true, amountDue: true, validQuantity: true, currentValue: true, amountPaid: true, currency: true, name: true, userId: true, refundDue: true, event: { select: { title: true } } },
      }),
      prisma.financeTransaction.groupBy({ by: ['type', 'currency'], where: { status: 'PENDING' }, _sum: { amount: true } }),
    ]);
    // Recorded in this period but still waiting for a second person's check:
    // shown beside the verified totals, never inside them.
    const waiting = await prisma.financeTransaction.findMany({
      where: { status: 'PENDING', date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T23:59:59Z`) } },
      select: { type: true, currency: true, amount: true },
    });
    const awaitingCheck = {
      income: byCurrency(waiting.filter((line) => line.type === 'INCOME')),
      refunds: byCurrency(waiting.filter((line) => line.type === 'REFUND')),
      expenses: byCurrency(waiting.filter((line) => line.type === 'EXPENSE')),
      count: waiting.length,
    };
    const deleted = await deletedAmong(openRegistrations.map((row) => row.userId));
    const outstandingItems = [
      ...openBookings
        .filter((row) => row.totalAmount > row.amountPaid)
        .map((row) => ({ kind: 'Trip', reference: row.reference, who: row.user.name, what: row.trip.title, currency: row.currency, amount: row.totalAmount - row.amountPaid })),
      ...openRegistrations
        // What the valid tickets still cost: cancelled tickets and lowered prices are not owed to us.
        .map((row) => ({ kind: 'Event', reference: row.reference, who: row.userId && deleted.has(row.userId) ? DELETED_HOLDER : row.name, what: row.event.title, currency: row.currency, amount: figuresOf(row).toPay }))
        .filter((row) => row.amount > 0),
    ];

    res.json({
      period: { from, to },
      totals: { income, expenses, refunds, net: net({ income, expenses, refunds }) },
      monthly: Object.entries(monthly).map(([month, entry]) => ({ month, ...entry, net: net(entry) })),
      byDivision,
      expenseByCategory,
      departures: Object.entries(departures).map(([id, entry]) => ({ id, ...entry, net: net(entry) })),
      events: Object.entries(events).map(([id, entry]) => ({ id, ...entry, net: net(entry) })),
      outstanding: { total: byCurrency(outstandingItems), items: outstandingItems },
      pending: pendingLines.map((row) => ({ type: row.type, currency: row.currency, amount: row._sum.amount ?? 0 })),
      awaitingCheck,
      cashFlow: Object.entries(monthly).map(([month, entry]) => ({ month, in: entry.income, out: Object.fromEntries(Object.keys({ ...entry.expenses, ...entry.refunds }).map((c) => [c, (entry.expenses[c] ?? 0) + (entry.refunds[c] ?? 0)])) })),
    });
  }),
);

/* --------------------------------- Export --------------------------------- */

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
  // Neutralise spreadsheet formulas (=, +, -, @) so an exported note cannot run as one.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function sendCsv(res: Response, filename: string, header: string[], rows: unknown[][]) {
  const body = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  // BOM so Excel opens accented names correctly.
  res.send(`﻿${body}`);
}

financeRouter.get(
  '/export/transactions.csv',
  route(async (req, res) => {
    assertPermission(req, 'finance.export');
    const rows = await linesWithoutNames(await prisma.financeTransaction.findMany({ where: await transactionWhere(req.query as Record<string, unknown>), orderBy: { date: 'asc' } }));
    await audit(req, { action: 'export', entityType: 'transactions', summary: `Exported ${rows.length} finance transactions to CSV`, sensitive: true });
    sendCsv(
      res,
      `enhakkore-transactions-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Date', 'Type', 'Amount', 'Currency', 'Division', 'Category', 'Related to', 'Payment method', 'Reference', 'Customer / supplier', 'Status', 'Notes'],
      rows.map((row) => [row.date, row.type, toMajor(row.amount, row.currency), row.currency, row.division, row.category, row.relatedLabel, row.paymentMethod, row.reference, row.counterparty, row.status, row.notes]),
    );
  }),
);

/* -------------------------------- Donations ------------------------------- */
/* Kept apart from everything above. Never income, never profit.              */

financeRouter.get(
  '/donations',
  route(async (req, res) => {
    assertPermission(req, 'donations.view');
    const page = pageParams(req.query as Record<string, unknown>, 50, 200);
    // Demonstration projects from the development seed are never counted.
    const where: Record<string, unknown> = { NOT: { project: { isDemo: true } } };
    const status = str(req.query.status);
    if (status && status !== 'all') where.status = status;
    const projectId = str(req.query.projectId);
    if (projectId) where.projectId = projectId === 'none' ? null : projectId;
    const q = str(req.query.q);
    // B10: anonymous donors and donors who deleted their account are not found by their name, phone or email.
    if (q) Object.assign(where, await donorSearchWhere(q));
    const [items, total, totals] = await Promise.all([
      prisma.donation.findMany({ where, include: { project: { select: { title: true, slug: true } } }, orderBy: { createdAt: 'desc' }, skip: page.skip, take: page.take }),
      prisma.donation.count({ where }),
      prisma.donation.groupBy({ by: ['status', 'currency'], where: { NOT: { project: { isDemo: true } } }, _sum: { amount: true } }),
    ]);
    res.json({ ...paginated(await donationsWithoutDonors(items), total, page), totals: totals.map((row) => ({ status: row.status, currency: row.currency, amount: row._sum.amount ?? 0 })) });
  }),
);

const donationSchema = z.object({
  projectId: z.string().max(60).optional().nullable(),
  amount: z.number().positive().max(1e12),
  currency: z.enum(SUPPORTED_CURRENCIES),
  donorName: z.string().trim().max(160).optional().nullable(),
  donorPhone: z.string().trim().max(40).optional().nullable(),
  donorEmail: z.string().trim().max(200).optional().nullable(),
  anonymous: z.boolean().default(false),
  method: z.enum(['BANK_TRANSFER', 'MOBILE_MONEY', 'CASH', 'OTHER']).default('BANK_TRANSFER'),
  reference: z.string().trim().max(120).optional().nullable(),
  receivedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  status: z.enum(DONATION_STATUSES).default('PENDING'),
  notes: z.string().trim().max(3000).optional().nullable(),
  message: z.string().trim().max(1000).optional().nullable(),
  receiptUrl: z.string().trim().max(2000).optional().nullable(),
});

/** Keeps the project's public total equal to its verified donations, always recomputed rather than incremented. */
async function refreshProjectTotals(projectId: string | null | undefined) {
  if (!projectId) return;
  const verified = await prisma.donation.findMany({ where: { projectId, status: 'SUCCEEDED' }, select: { amount: true, currency: true, userId: true, donorName: true } });
  const project = await prisma.impactProject.findUnique({ where: { id: projectId } });
  if (!project) return;
  const raised = verified.filter((row) => row.currency === project.currency).reduce((sum, row) => sum + row.amount, 0);
  await prisma.impactProject.update({ where: { id: projectId }, data: { raised, contributorCount: verified.length } });
}

financeRouter.post(
  '/donations',
  route(async (req, res) => {
    assertPermission(req, 'donations.create');
    const input = donationSchema.parse(req.body);
    if (input.projectId && !(await prisma.impactProject.findUnique({ where: { id: input.projectId } }))) throw ApiError.badRequest('Choose a project from the list.');
    // Maker-checker: a donation recorded by hand starts PENDING (it does not
    // count towards any total) until someone other than the recorder verifies it.
    const status = input.status === 'SUCCEEDED' ? 'PENDING' : input.status;
    const donation = await prisma.donation.create({
      data: {
        ...input,
        status,
        projectId: input.projectId || null,
        amount: toMinor(input.amount, input.currency),
        receivedAt: input.receivedAt ? new Date(`${input.receivedAt}T12:00:00Z`) : null,
        recordedById: req.auth!.id,
      },
    });
    await refreshProjectTotals(donation.projectId);
    await audit(req, { action: 'donation', entityType: 'donations', entityId: donation.id, summary: `Recorded donation of ${input.amount} ${input.currency} (${status}${input.status === 'SUCCEEDED' ? ' — another person verifies it' : ''})`, after: donation, sensitive: true });
    res.status(201).json({ ...(await donationWithoutDonor(donation)), needsVerificationByAnother: donation.status === 'PENDING' });
  }),
);

financeRouter.patch(
  '/donations/:id',
  route(async (req, res) => {
    assertPermission(req, 'donations.edit');
    const before = await prisma.donation.findUniqueOrThrow({ where: { id: req.params.id } });
    // Maker-checker: nobody verifies or edits a donation they made themselves.
    assertNotOwnMoney(req, before.userId, 'You cannot change a donation you made yourself. Ask another member of the team.');
    if (before.method === 'CHECKOUT' && before.bookingId) throw ApiError.unprocessable('This contribution came through a trip checkout and is changed from the booking.');
    const input = donationSchema.partial().parse(req.body);
    // B10: the donor details of an anonymous donation, or of a donor who deleted their account, are not shown in the
    // form, so what it sends back for them is ignored: a save neither overwrites nor reveals them. Anonymity is not
    // lifted by an edit (that would show the donor to everyone with donations.view); "Show donor details" is the way.
    const { donorHidden } = await donationWithoutDonor(before);
    if (donorHidden) {
      delete input.donorName;
      delete input.donorPhone;
      delete input.donorEmail;
      if (donorHidden === 'DELETED') delete input.message;
    }
    if (before.anonymous && input.anonymous === false) throw ApiError.unprocessable('An anonymous donation stays anonymous. Use “Show donor details” when you need to check who gave it.', 'anonymous_locked');
    if (input.status && input.status !== before.status && (input.status === 'SUCCEEDED' || before.status === 'SUCCEEDED')) {
      assertPermission(req, 'donations.publish');
    }
    // Figures change only before verification, only by the person who recorded them.
    const changesFigures = donationFiguresChange(input, before);
    if (changesFigures) {
      if (before.status === 'SUCCEEDED' || input.status === 'SUCCEEDED') {
        throw ApiError.unprocessable('A verified donation is locked. Mark it pending first (needs donations.publish), or record a correction.', 'verified_locked');
      }
      if (!before.recordedById || before.recordedById !== req.auth!.id) {
        throw makerChecker('Only the person who recorded this donation can change its amount, currency or project.');
      }
    }
    if (input.status === 'SUCCEEDED' && before.status !== 'SUCCEEDED' && before.recordedById === req.auth!.id) {
      throw makerChecker('You recorded this donation, so someone else has to verify it.');
    }
    const currency = input.currency ?? before.currency;
    const data: Record<string, unknown> = { ...input };
    if (input.amount !== undefined) data.amount = toMinor(input.amount, currency);
    if (input.receivedAt !== undefined) data.receivedAt = input.receivedAt ? new Date(`${input.receivedAt}T12:00:00Z`) : null;
    if (input.projectId !== undefined) data.projectId = input.projectId || null;
    if (input.status === 'SUCCEEDED' && before.status !== 'SUCCEEDED') {
      data.verifiedById = req.auth!.id;
      data.verifiedAt = new Date();
    }
    const donation = await prisma.donation.update({ where: { id: before.id }, data });
    await refreshProjectTotals(before.projectId);
    if (donation.projectId !== before.projectId) await refreshProjectTotals(donation.projectId);
    const diff = changedFields(before, donation);
    await audit(req, { action: 'donation', entityType: 'donations', entityId: donation.id, summary: `Updated donation ${toMajor(donation.amount, donation.currency)} ${donation.currency} → ${donation.status}`, before: diff.before, after: diff.after, sensitive: true });
    res.json(await donationWithoutDonor(donation));
  }),
);

/**
 * B10: shows the donor details of one anonymous donation, or of a donor who deleted their account, when someone who
 * verifies donations needs them to check it. A written reason is required, and the opening is written in the audit
 * trail (who, when, which donation and why; not the details). On screen only: never in an export.
 */
financeRouter.post(
  '/donations/:id/reveal',
  route(async (req, res) => {
    assertPermission(req, 'donations.view');
    assertPermission(req, 'donations.publish');
    const { reason } = z.object({ reason: z.string({ required_error: 'Say why you need it.' }).trim().min(10, 'Say why you need it (at least 10 characters).').max(500) }).parse(req.body);
    const donation = await prisma.donation.findUnique({ where: { id: req.params.id } });
    if (!donation) throw ApiError.notFound('That donation does not exist.');
    const { donorHidden } = await donationWithoutDonor(donation);
    if (!donorHidden) throw ApiError.unprocessable('This donor is not hidden: their details are already on the donation.', 'not_hidden');
    // Written before anything is shown: no record, no details.
    await prisma.auditLog.create({
      data: auditRow(req, { action: 'view', entityType: 'donations', entityId: donation.id, summary: `Opened the donor details of ${donorHidden === 'ANONYMOUS' ? 'an anonymous donation' : 'a donation by a deleted account'} (${donation.reference ?? donation.id}): ${reason}`, after: { reason }, sensitive: true }),
    });
    res.set('Cache-Control', 'no-store');
    res.json({ donorName: donation.donorName, donorPhone: donation.donorPhone, donorEmail: donation.donorEmail, message: donation.message });
  }),
);

financeRouter.get(
  '/export/donations.csv',
  route(async (req, res) => {
    assertPermission(req, 'donations.export');
    // B10: anonymous donors and donors who deleted their account are not in the export, whoever runs it.
    const rows = await donationsWithoutDonors(await prisma.donation.findMany({ where: { NOT: { project: { isDemo: true } } }, include: { project: { select: { title: true } } }, orderBy: { createdAt: 'asc' } }));
    await audit(req, { action: 'export', entityType: 'donations', summary: `Exported ${rows.length} donations to CSV`, sensitive: true });
    sendCsv(
      res,
      `enhakkore-donations-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Recorded', 'Received', 'Amount', 'Currency', 'Project', 'Donor', 'Phone', 'Method', 'Reference', 'Status', 'Notes'],
      rows.map((row) => [row.createdAt, row.receivedAt, toMajor(row.amount, row.currency), row.currency, row.project?.title ?? 'General', row.donorName, row.donorPhone, row.method, row.reference, row.status, row.notes]),
    );
  }),
);

export { sendCsv };

/**
 * Opens a private receipt. Stored references look like
 * `private:enhakkore/receipts/<user>/<id>.pdf`; the reply is a link that stops
 * working after ten minutes.
 */
financeRouter.get(
  '/receipt',
  route(async (req, res) => {
    const wanted = ['finance.view', 'donations.view', 'bookings.view'];
    if (!wanted.some((permission) => can(req, permission))) {
      if (wanted.some((permission) => isHeldForTwoFactor(req.auth, permission))) throw twoFactorSetupRequired();
      throw ApiError.forbidden();
    }
    const ref = typeof req.query.ref === 'string' ? req.query.ref : '';
    const match = /^private:(enhakkore\/receipts\/[A-Za-z0-9_\/-]+)\.([a-z0-9]{2,5})$/.exec(ref);
    if (!match) throw ApiError.badRequest('That is not a receipt reference.');
    const { fileStorage, baseUrlOf } = await import('../../services/storage');
    const url = await fileStorage().privateUrl(match[1]!, match[2]!, baseUrlOf(req));
    await audit(req, { action: 'view', entityType: 'receipts', summary: `Opened receipt ${match[1]}`, sensitive: true });
    res.json({ url });
  }),
);
