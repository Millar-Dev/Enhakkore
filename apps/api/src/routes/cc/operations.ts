import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { chatOpenedFor, leaveSubjectChat } from '../../services/subjectChat';
import { removeFromConversation } from '../../realtime/socket';
import { Router } from 'express';
import { z } from 'zod';
import { ENQUIRY_STATUSES, ENQUIRY_STATUS_LABELS,
  enquiryStatusLabel, PAYMENT_RECORD_METHODS, PAYMENT_RECORD_METHOD_LABELS, formatMoney, fullPaymentRequired, paymentEvidenceProblem, refundEvidenceProblem, toMajor, toMinor } from '@enhakkore/shared';
import { notifyEnquiry, notifyTeam } from '../../services/whatsapp';
import { ApiError, pageParams, paginated, route } from '../../lib/http';
import { paymentReference } from '../../lib/ids';
import { parseRecord } from '../../lib/json';
import { prisma } from '../../lib/prisma';
import { textContains } from '../../lib/search';
import { retryOnConflict } from '../../lib/txConflict';
import { assertNotOwnMoney, assertPermission, can } from '../../middleware/auth';
import { audit, auditRow } from '../../services/audit';
import { confirmBooking, returnSeats } from '../../services/bookings';
import { releaseExpiredHolds } from '../../services/eventHolds';
import { MAX_MANUAL_PAYMENT } from '../../services/payments/policy';
import { byCurrency, ledgerIncome, ledgerRefund } from '../../services/ledger';
import {
  CLOSED_UNTRAVELLED,
  OPEN_STATUSES,
  addOwed,
  dueView,
  excessOf,
  freeMoney,
  lockBooking,
  outstandingOf,
  owedBackNotConfirmed,
  owedSentence,
  oweEverythingHeld,
  shownStatuses,
  takePayment,
  takeRefund,
  tellFinanceOwed,
  type DueCause,
  type Owed,
} from '../../services/refundsDue';
import { assertReferenceUnused, claimReference, claimRefundReference, paymentRefKey, refundRefKey, withReferenceGuard, withRefundReferenceGuard } from '../../services/paymentRefs';
import { notify, notifyStaff } from '../../services/notifications';
import { ENQUIRY_PENDING, enquiryState } from '../centre';
import { depositOf } from '../tripPayments';
import { wordChecker } from '../../services/wordHighlights';

/**
 * Day-to-day operations: enquiries, trip applications and their payments,
 * event registrations and check-in, activity join requests, reviews and
 * reports. Each route checks its own permission.
 */
export const operationsRouter = Router();

const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

/* -------------------------------- Enquiries ------------------------------- */

operationsRouter.get(
  '/enquiries',
  route(async (req, res) => {
    assertPermission(req, 'enquiries.view');
    const page = pageParams(req.query as Record<string, unknown>, 25, 100);
    const where: Record<string, unknown> = {};
    const status = str(req.query.status);
    if (status && status !== 'all') where.status = status;
    else if (!status) where.status = { notIn: ['SPAM', 'CLOSED'] };
    const type = str(req.query.type);
    if (type && type !== 'all') where.type = type;
    const q = str(req.query.q);
    if (q) where.OR = [{ name: textContains(q) }, { phone: textContains(q) }, { email: textContains(q) }, { reference: textContains(q) }, { subjectTitle: textContains(q) }];
    const [items, total, counts] = await Promise.all([
      prisma.enquiry.findMany({ where, orderBy: { createdAt: 'desc' }, skip: page.skip, take: page.take }),
      prisma.enquiry.count({ where }),
      prisma.enquiry.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    res.json({
      ...paginated(items.map((item) => ({ ...item, details: parseRecord(item.details, {}) })), total, page),
      statusCounts: Object.fromEntries(counts.map((row) => [row.status, row._count._all])),
    });
  }),
);

operationsRouter.patch(
  '/enquiries/:id',
  route(async (req, res) => {
    assertPermission(req, 'enquiries.edit');
    const input = z
      .object({
        status: z.enum(ENQUIRY_STATUSES).optional(),
        internalNotes: z.string().max(5000).optional(),
      })
      .parse(req.body);
    const before = await prisma.enquiry.findUniqueOrThrow({ where: { id: req.params.id } });
    const deciding = input.status && input.status !== before.status && enquiryState(input.status) !== 'PENDING' && enquiryState(before.status) === 'PENDING';
    const enquiry = await prisma.enquiry.update({
      where: { id: before.id },
      data: { ...input, handledById: req.auth!.id, ...(deciding ? { decidedAt: new Date(), decidedById: req.auth!.id } : {}) },
    });
    await audit(req, {
      action: 'update',
      entityType: 'enquiries',
      entityId: enquiry.id,
      summary: `Updated enquiry ${enquiry.reference}${input.status ? ` → ${input.status}` : ''}`,
      before: { status: before.status, internalNotes: before.internalNotes },
      after: { status: enquiry.status, internalNotes: enquiry.internalNotes },
    });
    // The customer sees the new status in their account, and gets an in-app notice.
    if (input.status && input.status !== before.status && enquiry.userId && input.status !== 'SPAM') {
      await notify({
        userId: enquiry.userId,
        type: enquiry.type === 'PARTNERSHIP' ? 'PARTNERSHIP_UPDATE' : 'ENQUIRY_UPDATE',
        title: `${enquiry.reference}: ${enquiryStatusLabel(enquiry.type, input.status)}`,
        body: enquiry.subjectTitle ?? 'Your enquiry was updated.',
        link: '/account/enquiries',
      });
    }
    res.json(enquiry);
  }),
);

/**
 * Accept or decline a booking request in one step. The update only applies
 * while the request is still pending, so two people pressing Accept and
 * Decline at the same moment cannot both win: the second gets a clear 409.
 */
operationsRouter.post(
  '/enquiries/:id/decision',
  route(async (req, res) => {
    assertPermission(req, 'enquiries.edit');
    const input = z.object({ action: z.enum(['accept', 'decline']), reason: z.string().trim().max(1000).optional() }).parse(req.body);
    const before = await prisma.enquiry.findUniqueOrThrow({ where: { id: req.params.id } });
    const reservation = ['ROOM', 'TABLE', 'VENUE', 'PLACE'].includes(before.type);
    const status = input.action === 'accept' ? (reservation ? 'CONFIRMED' : 'APPROVED') : 'DECLINED';
    const now = new Date();
    const changed = await prisma.enquiry.updateMany({
      where: { id: before.id, status: { in: ENQUIRY_PENDING } },
      data: { status, decidedAt: now, decidedById: req.auth!.id, handledById: req.auth!.id, decisionReason: input.reason ?? null },
    });
    if (changed.count === 0) throw new ApiError(409, 'Someone has already decided this request. Refresh to see its current status.', 'already_decided');
    const enquiry = await prisma.enquiry.findUniqueOrThrow({ where: { id: before.id } });
    await audit(req, {
      action: 'status',
      entityType: 'enquiries',
      entityId: enquiry.id,
      summary: `${input.action === 'accept' ? 'Accepted' : 'Declined'} request ${enquiry.reference}`,
      before: { status: before.status },
      after: { status, ...(input.reason ? { reason: input.reason } : {}) },
    });
    if (enquiry.userId) {
      const accepted = input.action === 'accept';
      await notify({
        userId: enquiry.userId,
        type: 'ENQUIRY_UPDATE',
        title: `${enquiry.reference}: ${accepted ? (reservation ? 'Reservation confirmed' : 'Request accepted') : 'Request declined'}`,
        body: accepted
          ? `${enquiry.subjectTitle ?? 'Your request'} was accepted.${reservation ? ' It is now in My Reservations.' : ' The team will contact you about the next steps.'}`
          : input.reason ?? `${enquiry.subjectTitle ?? 'Your request'} could not be accepted.`,
        link: accepted && reservation ? '/account/reservations' : '/account/requests?tab=processed',
        dedupeKey: `enquiry-decision:${enquiry.id}`,
      });
    }
    res.json(enquiry);
  }),
);

/** Retries the automatic WhatsApp notice for one enquiry. */
operationsRouter.post(
  '/enquiries/:id/notify',
  route(async (req, res) => {
    assertPermission(req, 'enquiries.edit');
    const enquiry = await prisma.enquiry.findUniqueOrThrow({ where: { id: req.params.id } });
    const outcome = await notifyEnquiry({ ...enquiry, type: enquiry.type });
    const fresh = await prisma.enquiry.findUniqueOrThrow({ where: { id: enquiry.id } });
    res.json({ notifyStatus: outcome === 'NOT_REQUIRED' ? fresh.notifyStatus : outcome, notifyError: fresh.notifyError });
  }),
);

/* --------------------------- Trip applications ---------------------------- */

const APPLICATION_INCLUDE = {
  user: { select: { id: true, name: true, email: true, phone: true, country: true } },
  trip: { select: { id: true, title: true, slug: true, currency: true, depositAmount: true } },
  departure: true,
  travellerList: true,
  payments: { orderBy: { createdAt: 'desc' as const } },
  refundDue: true,
};

/** Applications as the team sees them, each with the refunds recorded on it (from the books, oldest first). */
async function applicationViews(bookings: any[]) {
  const rows = await prisma.financeTransaction.findMany({
    where: { type: 'REFUND', bookingId: { in: bookings.map((booking) => booking.id) } },
    select: { id: true, bookingId: true, amount: true, currency: true, paymentMethod: true, reference: true, status: true, date: true, rejectedAt: true, rejectReason: true },
    orderBy: { createdAt: 'asc' },
  });
  const shown = await shownStatuses(bookings);
  return bookings.map((booking) => ({
    ...booking,
    /** `status` is what is stored; this is what to call it: never "Refunded" while money is owed or unchecked. */
    shownStatus: shown.get(booking.id) ?? booking.status,
    refundDue: booking.refundDue ? dueView(booking.refundDue) : null,
    outstanding: outstandingOf(booking),
    refunds: rows.filter((row) => row.bookingId === booking.id).map(({ bookingId: _booking, paymentMethod, ...row }) => ({ ...row, method: paymentMethod })),
  }));
}
const applicationView = async (booking: any) => (await applicationViews([booking]))[0];

operationsRouter.get(
  '/applications',
  route(async (req, res) => {
    assertPermission(req, 'bookings.view');
    const page = pageParams(req.query as Record<string, unknown>, 25, 100);
    const where: Record<string, unknown> = { channel: 'APPLICATION' };
    const status = str(req.query.status);
    if (status && status !== 'all') where.status = status;
    const departureId = str(req.query.departureId);
    if (departureId) where.tripDateId = departureId;
    const tripId = str(req.query.tripId);
    if (tripId) where.tripId = tripId;
    const q = str(req.query.q);
    if (q) where.OR = [{ reference: textContains(q) }, { user: { name: textContains(q) } }, { user: { email: textContains(q) } }, { contactPhone: textContains(q) }];
    const [items, total, counts] = await Promise.all([
      prisma.booking.findMany({ where, include: APPLICATION_INCLUDE, orderBy: { createdAt: 'desc' }, skip: page.skip, take: page.take }),
      prisma.booking.count({ where }),
      prisma.booking.groupBy({ by: ['status'], where: { channel: 'APPLICATION' }, _count: { _all: true } }),
    ]);
    res.json({
      ...paginated(await applicationViews(items), total, page),
      statusCounts: Object.fromEntries(counts.map((row) => [row.status, row._count._all])),
    });
  }),
);

async function loadApplication(id: string) {
  const booking = await prisma.booking.findFirst({ where: { id, OR: [{ channel: 'APPLICATION' }, { refundDue: { isNot: null } }] }, include: APPLICATION_INCLUDE });
  if (!booking) throw ApiError.notFound('That application does not exist.');
  return booking;
}

operationsRouter.get(
  '/applications/:id',
  route(async (req, res) => {
    assertPermission(req, 'bookings.view');
    res.json(await applicationView(await loadApplication(req.params.id)));
  }),
);

/** Bookings that are over: a refund on one changes neither its status nor its seats. */
const CLOSED_STATUSES = ['DECLINED', 'CANCELLED', 'REFUNDED', 'COMPLETED'];

/** What a booking becomes when it is closed. */
const closedAs = (status: string, reason: string) => ({ status, cancelledAt: new Date(), cancelReason: reason, paymentStatus: status === 'REFUNDED' ? 'REFUNDED' : 'CANCELLED' });

/** Gives a closed booking's seats and group place back, in the transaction that closed it. Returns the group's id. */
async function vacate(tx: Prisma.TransactionClient, booking: { tripDateId: string; travellers: number; userId: string }): Promise<string | null> {
  // Atomic guarded decrement in this same transaction (never a stale read-then-write: P-4).
  await returnSeats(tx, booking.tripDateId, booking.travellers);
  const conversation = await tx.conversation.findUnique({ where: { tripDateId: booking.tripDateId }, select: { id: true } });
  if (conversation) {
    await tx.conversationMember.deleteMany({ where: { conversationId: conversation.id, userId: booking.userId } });
  }
  return conversation?.id ?? null;
}

/** Returns seats to the departure and takes the traveller out of the group. */
async function releaseSeats(
  booking: { id: string; tripDateId: string; travellers: number; userId: string },
  status: string,
  reason: string,
  actorId: string,
  cause: DueCause,
  inSameTransaction?: (tx: Prisma.TransactionClient, owed: Owed | null) => Promise<void>,
): Promise<Owed | null> {
  const { chatId, owed } = await prisma.$transaction(async (tx) => {
    // Guarded so two people cancelling or declining at once cannot release the seats twice.
    const moved = await tx.booking.updateMany({
      where: { id: booking.id, status: { notIn: CLOSED_STATUSES } },
      data: { ...closedAs(status, reason), ...(status === 'DECLINED' ? { reviewedById: actorId, reviewedAt: new Date() } : {}) },
    });
    if (moved.count === 0) throw new ApiError(409, 'This booking was already closed by someone else. Refresh to see its current status.', 'already_decided');
    // What is still held is owed from this moment, whoever closes it and whatever they may see of the money.
    const due = await oweEverythingHeld(tx, booking.id, { cause, reason, actorId });
    // The seats as they stand now: someone may have been taken off the booking meanwhile.
    const { travellers } = await tx.booking.findUniqueOrThrow({ where: { id: booking.id }, select: { travellers: true } });
    const chat = await vacate(tx, { ...booking, travellers });
    await inSameTransaction?.(tx, due);
    return { chatId: chat, owed: due };
  });
  // Off the trip group's live channel at once.
  if (chatId) await removeFromConversation(chatId, booking.userId).catch(() => undefined);
  return owed;
}

/* ------------------------- Confirming without payment ------------------------ */

/** Shortest reason accepted for confirming without payment. */
const UNPAID_REASON_MIN = 10;

/**
 * P-3: confirming a booking or registration that has no recorded payment
 * covering what is due lets someone in for free. It needs the special
 * permission bookings.confirm_unpaid (the Owner and the Super Administrator by
 * default; never through a bookings.* wildcard) and a written reason. Checked
 * in that order, so someone without the permission learns that first.
 */
function assertMayConfirmUnpaid(req: Parameters<typeof assertPermission>[0], reason: string | undefined): string {
  if (!can(req, 'bookings.confirm_unpaid')) {
    throw new ApiError(
      403,
      'Nothing has been paid towards this yet. Record the payment first, or ask someone allowed to confirm without payment (bookings.confirm_unpaid).',
      'confirm_unpaid_forbidden',
    );
  }
  const text = reason?.trim() ?? '';
  if (text.length < UNPAID_REASON_MIN) {
    throw new ApiError(400, `Say why this is confirmed without payment (at least ${UNPAID_REASON_MIN} characters). It is kept in the audit log and Finance is told.`, 'reason_required');
  }
  return text;
}

/** Tells everyone holding a finance permission that a place was confirmed without payment. */
async function tellFinanceUnpaid(input: { reference: string; what: string; who: string; actor: string; reason: string; due: string; link: string }) {
  await notifyStaff('finance.view', {
    type: 'SYSTEM_ALERT',
    title: `Confirmed without payment · ${input.reference}`,
    body: `${input.actor} confirmed ${input.who} (${input.what}) with nothing recorded towards ${input.due}. Reason: ${input.reason}`.slice(0, 500),
    link: input.link,
  }).catch(() => undefined);
}

/** What must be recorded before an application is "paid": the deposit if one applies to it, otherwise the total. */
const depositDue = (booking: Parameters<typeof depositOf>[0] & { trip: Parameters<typeof depositOf>[1] }) => depositOf(booking, booking.trip) ?? booking.totalAmount;

const decisionSchema = z.object({
  action: z.enum(['approve', 'decline', 'confirm', 'cancel', 'complete']),
  reason: z.string().trim().max(1000).optional(),
});

type Application = Awaited<ReturnType<typeof loadApplication>>;

const DECIDED = { approve: 'Approved', decline: 'Declined', confirm: 'Confirmed', cancel: 'Cancelled', complete: 'Completed' } as const;

/** The audit entry for a decision. `unpaid`: the place was confirmed before what was due had been paid. */
function decisionAudit(action: keyof typeof DECIDED, booking: Application, status: string, reason?: string, unpaid?: { reason: string; amountPaid: number; due: number }) {
  const otherCurrency = fullPaymentRequired({ depositPerPerson: booking.trip.depositAmount, depositCurrency: booking.trip.currency, currency: booking.currency });
  return {
    action: 'status',
    entityType: 'applications',
    entityId: booking.id,
    summary: `${DECIDED[action]} application ${booking.reference} (${booking.user.name}, ${booking.trip.title})${unpaid ? (unpaid.amountPaid > 0 ? ' WITHOUT FULL PAYMENT' : ' WITHOUT PAYMENT') : ''}`,
    before: { status: booking.status, ...(unpaid ? { amountPaid: unpaid.amountPaid, due: unpaid.due, currency: booking.currency, ...(otherCurrency ? { depositCurrency: booking.trip.currency } : {}) } : {}) },
    after: { status, ...(reason ? { reason: unpaid?.reason ?? reason } : {}), ...(unpaid ? { confirmedWithoutPayment: true } : {}) },
    sensitive: !!unpaid,
  };
}

/**
 * Moves an application along:
 *   approve  APPLIED → PENDING_PAYMENT (seats stay held)
 *   decline  APPLIED → DECLINED (seats released)
 *   confirm  → CONFIRMED, and the traveller joins the departure's private group
 *   cancel   → CANCELLED (seats released, group access removed)
 *   complete CONFIRMED → COMPLETED, after the trip
 */
operationsRouter.post(
  '/applications/:id/decision',
  route(async (req, res) => {
    assertPermission(req, 'bookings.edit');
    const { action, reason } = decisionSchema.parse(req.body);
    const booking = await loadApplication(req.params.id);
    const from = booking.status;
    // Maker-checker: nobody moves their own application towards a confirmed place.
    // (Declining or cancelling one's own only gives the seats back.)
    if (action === 'approve' || action === 'confirm' || action === 'complete') {
      assertNotOwnMoney(req, booking.userId, 'You cannot decide on your own booking. Ask another member of the team.');
    }

    const allowed: Record<string, string[]> = {
      approve: ['APPLIED'],
      decline: ['APPLIED', 'PENDING_PAYMENT'],
      confirm: ['APPLIED', 'PENDING_PAYMENT'],
      cancel: ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'],
      complete: ['CONFIRMED'],
    };
    if (!allowed[action]!.includes(from)) {
      throw ApiError.unprocessable(`An application that is ${from.toLowerCase().replace('_', ' ')} cannot be ${action}d.`);
    }

    const link = `/account/applications/${booking.reference}`;
    let unpaid: { reason: string; amountPaid: number; due: number } | null = null;
    let owed: Owed | null = null;
    if (action === 'approve') {
      const moved = await prisma.booking.updateMany({ where: { id: booking.id, status: 'APPLIED' }, data: { status: 'PENDING_PAYMENT', reviewedById: req.auth!.id, reviewedAt: new Date() } });
      if (moved.count === 0) throw new ApiError(409, 'Someone has already decided this application. Refresh to see its current status.', 'already_decided');
      await notify({ userId: booking.userId, type: 'TRIP_UPDATE', title: `Application approved · ${booking.trip.title}`, body: 'Your place is held. Follow the payment instructions on your booking to confirm it.', link });
    } else if (action === 'decline') {
      owed = await retryOnConflict(() => releaseSeats(booking, 'DECLINED', reason ?? 'Declined', req.auth!.id, 'DECLINED'));
      await notify({ userId: booking.userId, type: 'TRIP_UPDATE', title: `Application not accepted · ${booking.trip.title}`, body: `${reason ?? 'Contact Enhakkore on WhatsApp for details.'}${owedSentence(owed)}`, link });
    } else if (action === 'confirm') {
      const due = depositDue(booking);
      if (freeMoney(booking) < due) {
        const why = assertMayConfirmUnpaid(req, reason);
        unpaid = { reason: why, amountPaid: booking.amountPaid, due };
      }
      const stamp = unpaid
        ? { adminNotes: `${booking.adminNotes ? `${booking.adminNotes}\n` : ''}Confirmed without payment by ${req.auth!.name} on ${new Date().toISOString().slice(0, 10)}: ${unpaid.reason}`.slice(0, 5000) }
        : {};
      const changed = () => new ApiError(409, 'This booking changed while you were deciding. Refresh to see it, then decide again.', 'already_decided');
      const confirmed = await confirmBooking(booking.id, null, 0, async (tx) => {
        // Decided on what was paid a moment ago: a payment or refund recorded meanwhile stops it.
        const reviewed = await tx.booking.updateMany({
          where: { id: booking.id, totalAmount: booking.totalAmount, amountPaid: booking.amountPaid },
          data: { reviewedById: req.auth!.id, reviewedAt: new Date(), ...stamp },
        });
        if (reviewed.count === 0) throw changed();
        // An override is saved together with its audit entry, or not at all.
        if (unpaid) await tx.auditLog.create({ data: auditRow(req, decisionAudit(action, booking, 'CONFIRMED', reason, unpaid)) });
      });
      if (!confirmed) throw changed();
      await notify({ userId: booking.userId, type: 'BOOKING_CONFIRMED', title: `Booking confirmed · ${booking.trip.title}`, body: 'You are confirmed, and the private group for your departure is now open to you.', link });
    } else if (action === 'cancel') {
      owed = await retryOnConflict(() => releaseSeats(booking, 'CANCELLED', reason ?? 'Cancelled by Enhakkore', req.auth!.id, 'CANCELLED_BY_TEAM'));
      await notify({ userId: booking.userId, type: 'TRIP_UPDATE', title: `Booking cancelled · ${booking.trip.title}`, body: `${reason ?? 'Contact Enhakkore on WhatsApp for details.'}${owedSentence(owed)}`, link });
    } else {
      const moved = await prisma.booking.updateMany({ where: { id: booking.id, status: 'CONFIRMED' }, data: { status: 'COMPLETED', completedAt: new Date() } });
      if (moved.count === 0) throw new ApiError(409, 'Someone has already changed this booking. Refresh to see its current status.', 'already_decided');
    }

    const after = await loadApplication(booking.id);
    if (!unpaid) {
      const entry = decisionAudit(action, booking, after.status, reason);
      await audit(req, owed ? { ...entry, after: { ...entry.after, owedBack: owed.amount, currency: owed.currency }, sensitive: true } : entry);
    }
    await tellFinanceOwed(owed, booking.reference);
    if (unpaid) {
      await tellFinanceUnpaid({
        reference: booking.reference,
        what: booking.trip.title,
        who: booking.user.name,
        actor: req.auth!.name,
        reason: unpaid.reason,
        due: `${toMajor(unpaid.due, booking.currency)} ${booking.currency} due`,
        link: `/admin/applications?q=${encodeURIComponent(booking.reference)}`,
      });
    }
    res.json(await applicationView(after));
  }),
);

const paymentSchema = z.object({
  /** Major units (e.g. 150.50 USD, 20000 TZS). Checked against the booking's currency below. */
  amount: z.number().positive().max(1e12),
  /** Optional; when given it must be the booking's (or registration's) own currency. */
  currency: z.string().trim().length(3).optional(),
  method: z.enum(PAYMENT_RECORD_METHODS),
  reference: z.string().trim().max(120).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}/).optional(),
  note: z.string().trim().max(1000).optional(),
  /** Confirm the booking once this payment covers it in full. */
  confirmWhenPaid: z.boolean().default(true),
});

/** A major-unit amount as whole minor units, or a 422: 10.5 TZS or 1.005 USD is a typo, not money. */
function wholeMinorUnits(major: number, currency: string, message = 'Enter the amount that arrived, to the smallest unit of the currency.'): number {
  const amount = toMinor(major, currency);
  if (!Number.isSafeInteger(amount) || amount <= 0 || Math.abs(toMajor(amount, currency) - major) > 1e-9) {
    throw ApiError.unprocessable(message, 'invalid_amount');
  }
  return amount;
}

/**
 * Turns a recorded payment's amount into minor units, refusing anything that
 * is not a whole number of minor units, is zero, is larger than what is still
 * OUTSTANDING (total less what has already been paid) or MAX_MANUAL_PAYMENT,
 * or names a different currency. The outstanding check is repeated atomically
 * when the payment is written (see the conditional updates below), so two
 * payments recorded at the same moment cannot together pay more than is due.
 */
function manualPaymentAmount(input: { amount: number; currency?: string }, currency: string, due: number, paid: number): number {
  if (input.currency && input.currency.toUpperCase() !== currency.toUpperCase()) {
    throw ApiError.unprocessable(`This is recorded in ${currency}. Convert the amount to ${currency} first.`, 'currency_mismatch');
  }
  const amount = wholeMinorUnits(input.amount, currency);
  if (amount > MAX_MANUAL_PAYMENT || amount > Math.max(0, due - paid)) {
    throw ApiError.unprocessable(
      due - paid <= 0 ? 'This is already paid in full.' : 'That is more than is still due. Check the amount.',
      due - paid <= 0 ? 'already_paid' : 'invalid_amount',
    );
  }
  return amount;
}

/** A trip payment: what arrived may be more than what is due, once staff have confirmed it (see takePayment). */
const tripPaymentSchema = paymentSchema.extend({
  /** "This is what really arrived": the part that is not due becomes money owed back. */
  confirmOwedBack: z.boolean().default(false),
}).superRefine((input, ctx) => {
  const missing = paymentEvidenceProblem(input);
  if (missing) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [missing.field], message: missing.message });
});

/** Thrown when a payment lost a race: by the time it was written, it no longer fitted the balance. */
const overpaid = () => new ApiError(409, 'This booking changed at the same moment, and this payment would now pay more than is due. Nothing has been saved. Refresh and check the balance.', 'payment_conflict');

/**
 * Records a payment someone made by transfer, after a person has checked it
 * arrived. Writes the payment, the running total on the booking, and a
 * verified income line in the finance ledger — together or not at all.
 */
operationsRouter.post(
  '/applications/:id/payments',
  route(async (req, res) => {
    assertPermission(req, 'bookings.edit');
    const booking = await loadApplication(req.params.id);
    // Maker-checker: nobody records money on their own booking (it would confirm their place).
    assertNotOwnMoney(req, booking.userId);
    const input = tripPaymentSchema.parse(req.body);
    const closed = CLOSED_UNTRAVELLED.includes(booking.status);
    if (input.currency && input.currency.toUpperCase() !== booking.currency.toUpperCase()) {
      throw ApiError.unprocessable(`This is recorded in ${booking.currency}. Convert the amount to ${booking.currency} first.`, 'currency_mismatch');
    }
    const amount = wholeMinorUnits(input.amount, booking.currency);
    if (amount > MAX_MANUAL_PAYMENT) throw ApiError.unprocessable('That is more than can be recorded in one payment. Check the amount.', 'invalid_amount');
    // Unless staff confirm that more really arrived, the rule stays: at most what is still due.
    const excess = excessOf(booking, amount);
    if (excess > 0 && !input.confirmOwedBack) throw owedBackNotConfirmed(booking, excess);
    const date = input.date ? new Date(`${input.date.slice(0, 10)}T12:00:00Z`) : new Date();
    // P-1: a transaction reference counts once, across every booking and ticket.
    const refKey = paymentRefKey(input.method, input.reference);
    await assertReferenceUnused(prisma, input.reference);

    const paymentId = randomUUID();
    const owed = await retryOnConflict(() => withReferenceGuard(() => prisma.$transaction(async (tx) => {
      await claimReference(tx, input.reference);
      // The booking is locked and read again: a payment, a removal or a cancellation
      // that landed meanwhile is counted, and changes what this one means.
      const now = await lockBooking(tx, booking.id);
      const asSeen = now.status === booking.status && now.totalAmount === booking.totalAmount && now.amountPaid === booking.amountPaid;
      // What staff confirmed was the figure they saw, and only that one.
      if (input.confirmOwedBack ? !asSeen : excessOf(now, amount) > 0) throw overpaid();
      const back = await takePayment(tx, now, { amount, confirmed: input.confirmOwedBack, sourceKey: `payment:${paymentId}`, actorId: req.auth!.id });
      if (OPEN_STATUSES.includes(now.status)) await tx.booking.update({ where: { id: booking.id }, data: { paymentStatus: 'APPROVED' } });
      const payment = await tx.payment.create({
        data: {
          id: paymentId,
          bookingId: booking.id,
          method: input.method,
          provider: 'manual',
          providerRef: input.reference || paymentReference(),
          amount,
          currency: booking.currency,
          status: 'SUCCEEDED',
          simulated: false,
          settledAt: date,
          recordedById: req.auth!.id,
          note: input.note ?? null,
          refKey,
        },
      });
      await ledgerIncome(tx, {
        amount,
        currency: booking.currency,
        division: 'TRAVEL',
        category: 'TRIP_BOOKING',
        relatedType: 'TRIP_DEPARTURE',
        relatedId: booking.tripDateId,
        relatedLabel: `${booking.trip.title} · ${booking.departure.startDate.toISOString().slice(0, 10)}`,
        paymentMethod: input.method,
        reference: input.reference,
        counterparty: booking.user.name,
        date,
        bookingId: booking.id,
        paymentId: payment.id,
        refKey,
        actorId: req.auth!.id,
        notes: [`Booking ${booking.reference}`, input.note ? `Note: ${input.note}` : ''].filter(Boolean).join('\n'),
      });
      await tx.auditLog.create({
        data: auditRow(req, {
          action: 'finance',
          entityType: 'applications',
          entityId: booking.id,
          summary: `Recorded payment of ${input.amount} ${booking.currency} on ${booking.reference} (${input.method})${back ? `, ${formatMoney({ amount: back.amount, currency: booking.currency })} of it owed back` : ''}`,
          after: { amount, currency: booking.currency, method: input.method, reference: input.reference, note: input.note ?? null, ...(back ? { owedBack: back.amount, cause: back.cause, confirmedByStaff: true } : {}) },
          sensitive: true,
        }),
      });
      return back;
    }, { maxWait: 10_000, timeout: 20_000 })));

    let updated = await loadApplication(booking.id);
    // With a deposit, the place is confirmed once the deposit is covered; the balance is paid later.
    const threshold = depositDue(updated);
    const link = `/account/applications/${booking.reference}`;
    // The payment is saved: a booking closed at this very moment stays closed, and owes it back.
    const confirmed =
      input.confirmWhenPaid &&
      ['APPLIED', 'PENDING_PAYMENT'].includes(updated.status) &&
      freeMoney(updated) >= threshold &&
      (await confirmBooking(booking.id, null, 0).then(
        () => true,
        (error) => {
          if (error instanceof ApiError && error.code === 'booking_closed') return false;
          throw error;
        },
      ));
    if (confirmed) {
      await notify({
        userId: booking.userId,
        type: 'BOOKING_CONFIRMED',
        title: `Payment received · ${booking.trip.title}`,
        body: `Your payment has been verified and your place is confirmed. The private group for your departure is now open.${owedSentence(owed)}`,
        link,
      });
      updated = await loadApplication(booking.id);
    } else {
      await notify({
        userId: booking.userId,
        type: 'PAYMENT_CONFIRMED',
        title: `Payment recorded · ${booking.trip.title}`,
        body: closed ? `A payment reached us after this booking was closed.${owedSentence(owed)}` : `We have verified a payment towards your booking.${owedSentence(owed)}`,
        link,
      });
    }
    await tellFinanceOwed(owed, booking.reference);
    res.json(await applicationView(updated));
  }),
);

const refundSchema = z
  .object({
    /** Major units, like a recorded payment. */
    amount: z.number({ required_error: 'Enter the amount you sent back.', invalid_type_error: 'Enter the amount you sent back.' }).positive('Enter an amount above zero.').max(1e12),
    currency: z.string({ required_error: 'Say which currency the amount is in.' }).trim().length(3),
    method: z.enum(PAYMENT_RECORD_METHODS, { errorMap: () => ({ message: 'Choose how the money was sent back.' }) }),
    /** The outgoing transaction's own reference: bank, mobile money and card. */
    reference: z.string().trim().max(120).optional(),
    /** How it was handed over: cash and anything else. */
    note: z.string().trim().max(1000).optional(),
    reason: z.string({ required_error: 'Say why the money was given back.' }).trim().min(3, 'Say why the money was given back.').max(1000),
    /** Close the booking and give its seats back. Always asked, never assumed. */
    cancel: z.boolean({ required_error: 'Say whether the booking should be closed.' }),
    /** The booking's `updatedAt` on the page the form was opened from. */
    version: z.string({ required_error: 'Refresh this page and open the refund form again.' }).datetime(),
  })
  .superRefine((input, ctx) => {
    const missing = refundEvidenceProblem(input);
    if (missing) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [missing.field], message: missing.message });
  });

/**
 * Records money a member of the team has already sent back. Nothing here moves
 * money: the refund stays PENDING in the books until another person has checked
 * that it was received.
 *
 * Everything it changes is one transaction: the booking's paid total, closing
 * the booking and giving its seats back (only if asked to, and only if it is
 * still open), the ledger line and the audit entry. The first write is the
 * booking itself, conditional on the booking being exactly as the form showed
 * it, so of two people recording the same refund the database lets one through;
 * the other is told that theirs was not recorded.
 */
operationsRouter.post(
  '/applications/:id/refund',
  route(async (req, res) => {
    assertPermission(req, 'bookings.edit');
    assertPermission(req, 'finance.create');
    const booking = await loadApplication(req.params.id);
    assertNotOwnMoney(req, booking.userId, 'You cannot refund your own booking. Ask another member of the team.');
    const input = refundSchema.parse(req.body);
    if (input.currency.toUpperCase() !== booking.currency.toUpperCase()) {
      throw ApiError.unprocessable(`This booking was paid in ${booking.currency}, so its refund is recorded in ${booking.currency}. Nothing has been saved.`, 'currency_mismatch');
    }
    const amount = wholeMinorUnits(input.amount, booking.currency, 'Enter the amount given back, to the smallest unit of the currency.');
    const conflict = () => new ApiError(409, 'Nothing new was recorded: this booking changed after you opened the form, and the refund may already be on it. Check its refunds and balance, then try again only if it is still needed.', 'refund_conflict');
    if (booking.updatedAt.toISOString() !== new Date(input.version).toISOString()) throw conflict();
    if (amount > booking.amountPaid) throw ApiError.unprocessable('That is more than has been paid on this booking. Nothing has been saved.', 'invalid_amount');

    const wasOpen = !CLOSED_STATUSES.includes(booking.status);
    const closes = input.cancel && wasOpen;
    const refKey = refundRefKey(input.reference);
    const shown = `${toMajor(amount, booking.currency)} ${booking.currency}`;
    // Known before the transaction, so that a commit whose answer was lost can be told from one that failed.
    const ledgerId = randomUUID();
    let chatId: string | null = null;
    let owed: Owed | null = null;
    try {
      await retryOnConflict(() =>
        withRefundReferenceGuard(() =>
          prisma.$transaction(
            async (tx) => {
              await claimRefundReference(tx, input.reference);
              const taken = await tx.booking.updateMany({
                where: { id: booking.id, updatedAt: booking.updatedAt, status: booking.status, amountPaid: booking.amountPaid },
                // Writing the row even when nothing on it changes locks it until this is saved.
                data: { amountPaid: { increment: 0 }, ...(closes ? closedAs('REFUNDED', input.reason) : {}) },
              });
              if (taken.count === 0) throw conflict();
              // Closing owes everything held; the refund below is then the first part of it to go back.
              owed = closes ? await oweEverythingHeld(tx, booking.id, { cause: 'CANCELLED_BY_TEAM', reason: input.reason, actorId: req.auth!.id }) : null;
              const paid = await takeRefund(tx, await lockBooking(tx, booking.id), { amount, reason: input.reason, sourceKey: `refund:${ledgerId}`, actorId: req.auth!.id });
              owed ??= paid.added;
              chatId = closes ? await vacate(tx, booking) : null;
              const line = await ledgerRefund(tx, {
                id: ledgerId,
                amount,
                currency: booking.currency,
                division: 'TRAVEL',
                relatedType: 'TRIP_DEPARTURE',
                relatedId: booking.tripDateId,
                relatedLabel: `${booking.trip.title} · ${booking.departure.startDate.toISOString().slice(0, 10)}`,
                counterparty: booking.user.name,
                paymentMethod: input.method,
                reference: input.reference || null,
                refKey,
                bookingId: booking.id,
                refundDueId: paid.refundDueId,
                actorId: req.auth!.id,
                notes: [`Booking ${booking.reference}`, `Reason: ${input.reason}`, input.note ? `Note: ${input.note}` : ''].filter(Boolean).join('\n'),
              });
              await tx.auditLog.create({
                data: auditRow(req, {
                  action: 'finance',
                  entityType: 'applications',
                  entityId: booking.id,
                  summary: `Recorded a refund of ${shown} on ${booking.reference} (${PAYMENT_RECORD_METHOD_LABELS[input.method]}), waiting for a second person’s check`,
                  before: { status: booking.status, amountPaid: booking.amountPaid },
                  after: {
                    status: closes ? 'REFUNDED' : booking.status,
                    amountPaid: booking.amountPaid - amount,
                    amount,
                    currency: booking.currency,
                    method: input.method,
                    reference: input.reference || null,
                    note: input.note || null,
                    reason: input.reason,
                    bookingAction: closes ? 'closed_and_seats_released' : wasOpen ? 'left_open' : 'already_closed',
                    seatsReleased: closes ? booking.travellers : 0,
                    ledgerId: line.id,
                    ledgerStatus: line.status,
                    refundDueId: paid.refundDueId,
                  },
                  sensitive: true,
                }),
              });
            },
            { maxWait: 10_000, timeout: 20_000 },
          ),
        ),
      );
    } catch (error) {
      // A commit can go through while its answer is lost; the retry then meets this request's own
      // refund and looks refused. The line under this request's id says which one it was.
      const saved = await prisma.financeTransaction.findUnique({ where: { id: ledgerId }, select: { id: true } }).catch(() => null);
      if (!saved) throw error;
    }
    // Off the trip group's live channel at once.
    if (chatId) await removeFromConversation(chatId, booking.userId).catch(() => undefined);
    res.json(await applicationView(await loadApplication(booking.id)));
  }),
);

/* ---------------------------- Remove a traveller --------------------------- */

const removeSchema = z.object({
  reason: z.string({ required_error: 'Say why this person is removed.' }).trim().min(5, 'Say why this person is removed.').max(1000),
  /** The booking's `updatedAt` on the page the form was opened from. */
  version: z.string({ required_error: 'Refresh this page and try again.' }).datetime(),
});

/**
 * Takes one person off a booking the others keep. The price and the seats go
 * down by one, at the price per person this booking was made at; whatever is
 * then held above the new price is owed back. The name stays on record.
 */
operationsRouter.post(
  '/applications/:id/travellers/:travellerId/remove',
  route(async (req, res) => {
    assertPermission(req, 'bookings.edit');
    const booking = await loadApplication(req.params.id);
    assertNotOwnMoney(req, booking.userId, 'You cannot change your own booking. Ask another member of the team.');
    const { reason, version } = removeSchema.parse(req.body);
    const traveller = booking.travellerList.find((person) => person.id === req.params.travellerId);
    if (!traveller) throw ApiError.notFound('That person is not on this booking.');
    if (!OPEN_STATUSES.includes(booking.status)) throw ApiError.unprocessable('This booking is closed, so nobody can be removed from it.', 'booking_closed');
    if (traveller.leftAt) throw new ApiError(409, 'This person has already been removed.', 'already_removed');
    if (booking.travellers < 2 || booking.travellerList.filter((person) => !person.leftAt).length < 2) {
      throw ApiError.unprocessable('This is the last person on the booking. Cancel the booking instead.', 'last_traveller');
    }
    const conflict = () => new ApiError(409, 'This booking changed after you opened it. Nothing has been saved. Check it, then try again.', 'booking_conflict');
    const share = Math.round(booking.tripAmount / booking.travellers);
    const total = booking.totalAmount - share;
    const owed = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        const moved = await tx.booking.updateMany({
          where: { id: booking.id, updatedAt: new Date(version), status: booking.status, travellers: booking.travellers, totalAmount: booking.totalAmount },
          data: { travellers: { decrement: 1 }, tripAmount: { decrement: share }, totalAmount: { decrement: share } },
        });
        if (moved.count === 0) throw conflict();
        const left = await tx.bookingTraveller.updateMany({ where: { id: traveller.id, bookingId: booking.id, leftAt: null }, data: { leftAt: new Date() } });
        if (left.count === 0) throw conflict();
        const locked = await lockBooking(tx, booking.id);
        const back = await addOwed(tx, locked, { amount: Math.max(0, freeMoney(locked) - locked.totalAmount), cause: 'TRAVELLER_LEFT', reason, sourceKey: `left:${traveller.id}`, actorId: req.auth!.id });
        await returnSeats(tx, booking.tripDateId, 1);
        await tx.auditLog.create({
          data: auditRow(req, {
            action: 'status',
            entityType: 'applications',
            entityId: booking.id,
            summary: `Removed a traveller (${traveller.fullName}) from ${booking.reference}: ${reason}`,
            before: { travellers: booking.travellers, totalAmount: booking.totalAmount },
            after: { travellers: booking.travellers - 1, totalAmount: total, currency: booking.currency, travellerId: traveller.id, reason, seatsReleased: 1, owedBack: back?.amount ?? 0 },
            sensitive: true,
          }),
        });
        return back;
      }),
    );
    await tellFinanceOwed(owed, booking.reference);
    await notify({
      userId: booking.userId,
      type: 'TRIP_UPDATE',
      title: `Booking changed · ${booking.trip.title}`,
      body: `${traveller.fullName} is no longer on this booking. The new total is ${formatMoney({ amount: total, currency: booking.currency })}.${owedSentence(owed)}`,
      link: `/account/applications/${booking.reference}`,
    });
    res.json(await applicationView(await loadApplication(booking.id)));
  }),
);

/* --------------------------- Cancel this departure -------------------------- */

/** Both are needed: it closes the date (trips) and every booking on it (bookings). */
function assertMayCancelDeparture(req: Parameters<typeof assertPermission>[0]) {
  assertPermission(req, 'bookings.edit');
  assertPermission(req, 'trips.edit');
}

/** What cancelling a departure would do now: who is on it and what is held, per currency. */
async function departureToCancel(id: string) {
  const departure = await prisma.tripDate.findUnique({ where: { id }, include: { trip: { select: { id: true, title: true } }, bookings: { where: { status: { in: OPEN_STATUSES } }, include: { refundDue: true }, orderBy: { createdAt: 'asc' } } } });
  if (!departure) throw ApiError.notFound('That departure does not exist.');
  const over = departure.status === 'DEPARTED' || departure.endDate.getTime() < Date.now();
  const { bookings, ...rest } = departure;
  const held = bookings.map((booking) => ({ currency: booking.currency, amount: Math.max(0, freeMoney(booking)) })).filter((row) => row.amount > 0);
  return { departure: rest, bookings, over, summary: { bookings: bookings.length, people: bookings.reduce((sum, booking) => sum + booking.travellers, 0), confirmed: bookings.filter((booking) => booking.status === 'CONFIRMED').length, withMoney: held.length, owedBack: byCurrency(held) } };
}

operationsRouter.get(
  '/departures/:id/cancellation',
  route(async (req, res) => {
    assertMayCancelDeparture(req);
    const { departure, over, summary } = await departureToCancel(req.params.id);
    res.json({ departure: { id: departure.id, startDate: departure.startDate, status: departure.status, trip: departure.trip.title }, over, summary });
  }),
);

const cancelDepartureSchema = z.object({
  /** The travellers read it. */
  reason: z.string({ required_error: 'Say why it is cancelled. The travellers will read it.' }).trim().min(10, 'Say why it is cancelled (at least 10 characters). The travellers will read it.').max(500),
  confirm: z.literal(true, { errorMap: () => ({ message: 'Confirm that this departure is cancelled for everyone.' }) }),
  /** The number of bookings the confirmation showed. */
  bookings: z.number({ required_error: 'Refresh this page and try again.' }).int().min(0),
});

/**
 * Cancels a whole departure: closes it to new bookings, then closes each open
 * booking in a transaction of its own, with what it owes back. Safe to repeat:
 * a booking already closed is skipped, so if anything stops halfway the same
 * action finishes the rest.
 */
operationsRouter.post(
  '/departures/:id/cancel',
  route(async (req, res) => {
    assertMayCancelDeparture(req);
    const input = cancelDepartureSchema.parse(req.body);
    const before = await departureToCancel(req.params.id);
    if (before.over) throw ApiError.unprocessable('This departure has already taken place, so it cannot be cancelled. Money can still be given back on each booking.', 'departure_past');
    if (before.summary.bookings !== input.bookings) {
      throw new ApiError(409, `This departure now has ${before.summary.bookings} open booking${before.summary.bookings === 1 ? '' : 's'}, not ${input.bookings}. Nothing has been changed. Check it again, then confirm.`, 'departure_changed');
    }
    const { departure } = before;
    const label = `${departure.trip.title} · ${departure.startDate.toISOString().slice(0, 10)}`;
    // Closed first: from here nobody can join it (new applications check this as they take seats).
    await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        await tx.tripDate.update({ where: { id: departure.id }, data: { status: 'CLOSED' } });
        await tx.auditLog.create({
          data: auditRow(req, { action: 'status', entityType: 'departures', entityId: departure.id, summary: `Cancelled the departure ${label}: ${input.reason}`, before: { status: departure.status, ...before.summary }, after: { status: 'CLOSED', reason: input.reason }, sensitive: true }),
        });
      }),
    );
    const done: { reference: string; owed: Owed | null }[] = [];
    const failed: string[] = [];
    // Read again after closing, so an application that slipped in just before is included.
    const { bookings } = await departureToCancel(departure.id);
    for (const booking of bookings) {
      try {
        const owed = await retryOnConflict(() =>
          releaseSeats(booking, 'CANCELLED', `Departure cancelled: ${input.reason}`, req.auth!.id, 'DEPARTURE_CANCELLED', async (tx, due) => {
            await tx.platformCommission.updateMany({ where: { bookingId: booking.id }, data: { status: 'REVERSED' } });
            await tx.auditLog.create({
              data: auditRow(req, { action: 'status', entityType: 'applications', entityId: booking.id, summary: `Cancelled ${booking.reference} because its departure was cancelled`, before: { status: booking.status }, after: { status: 'CANCELLED', departureId: departure.id, reason: input.reason, ...(due ? { owedBack: due.amount, currency: due.currency } : {}) }, sensitive: due !== null }),
            });
          }),
        );
        done.push({ reference: booking.reference, owed });
        await notify({
          userId: booking.userId,
          type: 'TRIP_UPDATE',
          title: `Departure cancelled · ${departure.trip.title}`,
          body: `${input.reason}${owedSentence(owed)}`,
          link: booking.channel === 'APPLICATION' ? `/account/applications/${booking.reference}` : `/account/bookings/${booking.reference}`,
          dedupeKey: `departure-cancelled:${booking.id}`,
        }).catch(() => undefined);
      } catch (error) {
        // Closed by someone else meanwhile: nothing left to do for it.
        if (error instanceof ApiError && error.code === 'already_decided') continue;
        console.error(`[departures] ${booking.reference} was not cancelled with its departure:`, error instanceof Error ? error.name : 'error');
        failed.push(booking.reference);
      }
    }
    const owedBack = byCurrency(done.flatMap(({ owed }) => (owed ? [{ currency: owed.currency, amount: owed.amount }] : [])));
    if (Object.keys(owedBack).length > 0) {
      const amounts = Object.entries(owedBack).map(([code, amount]) => formatMoney({ amount, currency: code })).join(' and ');
      await notifyStaff('finance.view', { type: 'TRIP_UPDATE', title: `Departure cancelled · ${label}`, body: `${amounts} is owed back on ${done.filter(({ owed }) => owed).length} booking(s).`, link: '/admin/finance?tab=return' }).catch(() => undefined);
    }
    res.json({ cancelled: done.length, owedBack, failed });
  }),
);

/**
 * One departure at a glance: who is coming, who has paid, what it cost and
 * what it made. Amounts are grouped by currency and never added across them.
 */
operationsRouter.get(
  '/departures/:id',
  route(async (req, res) => {
    assertPermission(req, 'bookings.view');
    const departure = await prisma.tripDate.findUnique({
      where: { id: req.params.id },
      include: {
        trip: { select: { id: true, title: true, slug: true, basePrice: true, currency: true, minParticipants: true } },
        conversation: { select: { id: true } },
        bookings: { where: { channel: 'APPLICATION' }, include: { user: { select: { name: true, email: true, phone: true } }, travellerList: true, refundDue: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!departure) throw ApiError.notFound();
    const live = departure.bookings.filter((booking) => ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED', 'COMPLETED'].includes(booking.status));
    const confirmed = live.filter((booking) => ['CONFIRMED', 'COMPLETED'].includes(booking.status));

    let finance: unknown = null;
    if (req.auth!.permissions.includes('*') || req.auth!.permissions.some((p) => p.startsWith('finance.'))) {
      const lines = await prisma.financeTransaction.findMany({
        where: { relatedType: 'TRIP_DEPARTURE', relatedId: departure.id, status: { not: 'CANCELLED' } },
        orderBy: { date: 'asc' },
      });
      const verified = lines.filter((line) => line.status === 'VERIFIED');
      const income = byCurrency(verified.filter((line) => line.type === 'INCOME'));
      const refunds = byCurrency(verified.filter((line) => line.type === 'REFUND'));
      const expenses = byCurrency(verified.filter((line) => line.type === 'EXPENSE'));
      const pendingExpenses = byCurrency(lines.filter((line) => line.type === 'EXPENSE' && line.status === 'PENDING'));
      // Payments recorded on bookings wait for a second person's check (P-2): shown apart, not in "received".
      const incomeAwaitingCheck = byCurrency(lines.filter((line) => line.type === 'INCOME' && line.status === 'PENDING'));
      const refundsAwaitingCheck = byCurrency(lines.filter((line) => line.type === 'REFUND' && line.status === 'PENDING'));
      const expensesByCategory: Record<string, Record<string, number>> = {};
      for (const line of lines.filter((item) => item.type === 'EXPENSE')) {
        expensesByCategory[line.category] ??= {};
        expensesByCategory[line.category]![line.currency] = (expensesByCategory[line.category]![line.currency] ?? 0) + line.amount;
      }
      const expectedRevenue = byCurrency(live.map((booking) => ({ currency: booking.currency, amount: booking.totalAmount })));
      const currencies = new Set([...Object.keys(income), ...Object.keys(expenses), ...Object.keys(expectedRevenue), ...Object.keys(pendingExpenses)]);
      const actualProfit: Record<string, number> = {};
      const estimatedProfit: Record<string, number> = {};
      for (const currency of currencies) {
        actualProfit[currency] = (income[currency] ?? 0) - (refunds[currency] ?? 0) - (expenses[currency] ?? 0);
        estimatedProfit[currency] = (expectedRevenue[currency] ?? 0) - (expenses[currency] ?? 0) - (pendingExpenses[currency] ?? 0);
      }
      finance = { lines, income, refunds, expenses, pendingExpenses, incomeAwaitingCheck, refundsAwaitingCheck, expensesByCategory, expectedRevenue, actualProfit, estimatedProfit };
    }

    const shown = await shownStatuses(departure.bookings);
    res.json({
      departure: { ...departure, bookings: departure.bookings.map((booking) => ({ ...booking, shownStatus: shown.get(booking.id), outstanding: outstandingOf(booking), refundDue: booking.refundDue ? dueView(booking.refundDue) : null })) },
      summary: {
        expectedParticipants: departure.expectedParticipants,
        applied: live.reduce((sum, booking) => sum + booking.travellers, 0),
        confirmedParticipants: confirmed.reduce((sum, booking) => sum + booking.travellers, 0),
        seatsLeft: Math.max(0, departure.capacity - departure.seatsBooked),
        paid: byCurrency(live.map((booking) => ({ currency: booking.currency, amount: booking.amountPaid }))),
        outstanding: byCurrency(live.map((booking) => ({ currency: booking.currency, amount: outstandingOf(booking) }))),
        owedBack: byCurrency(departure.bookings.filter((booking) => booking.refundDue).map((booking) => ({ currency: booking.currency, amount: booking.refundDue!.amountDue - booking.refundDue!.amountVerified }))),
      },
      finance,
    });
  }),
);

/* -------------------------- Event registrations --------------------------- */

operationsRouter.get(
  '/registrations',
  route(async (req, res) => {
    assertPermission(req, 'events.view');
    const page = pageParams(req.query as Record<string, unknown>, 50, 200);
    const where: Record<string, unknown> = {};
    const eventId = str(req.query.eventId);
    // Expired unpaid holds are released before the team sees the list.
    await releaseExpiredHolds(eventId);
    if (eventId) where.eventId = eventId;
    const status = str(req.query.status);
    if (status && status !== 'all') where.status = status;
    const q = str(req.query.q);
    if (q) where.OR = [{ reference: textContains(q) }, { name: textContains(q) }, { phone: textContains(q) }];
    const [items, total] = await Promise.all([
      prisma.eventRegistration.findMany({
        where,
        include: { ticket: { select: { name: true } }, event: { select: { title: true, slug: true, startsAt: true, timezone: true } } },
        orderBy: { createdAt: 'desc' },
        skip: page.skip,
        take: page.take,
      }),
      prisma.eventRegistration.count({ where }),
    ]);
    // Who confirmed a registration without payment, by name, for the read-only note on the page.
    const confirmerIds = [...new Set(items.map((row) => row.unpaidConfirmedById).filter((id): id is string => !!id))];
    const confirmers = confirmerIds.length
      ? new Map((await prisma.user.findMany({ where: { id: { in: confirmerIds } }, select: { id: true, name: true } })).map((user) => [user.id, user]))
      : new Map<string, { id: string; name: string }>();
    res.json(
      paginated(
        items.map((row) => ({ ...row, unpaidConfirmedBy: row.unpaidConfirmedById ? (confirmers.get(row.unpaidConfirmedById) ?? { id: row.unpaidConfirmedById, name: 'Former staff member' }) : null })),
        total,
        page,
      ),
    );
  }),
);

/** Ticket sales, revenue and costs for one event. */
operationsRouter.get(
  '/events/:id/summary',
  route(async (req, res) => {
    assertPermission(req, 'events.view');
    await releaseExpiredHolds(req.params.id);
    const event = await prisma.event.findUnique({ where: { id: req.params.id }, include: { tickets: { orderBy: { sortOrder: 'asc' } } } });
    if (!event) throw ApiError.notFound();
    const registrations = await prisma.eventRegistration.findMany({ where: { eventId: event.id } });
    const live = registrations.filter((row) => ['PENDING_PAYMENT', 'CONFIRMED'].includes(row.status));
    let finance: unknown = null;
    if (req.auth!.permissions.includes('*') || req.auth!.permissions.some((p) => p.startsWith('finance.'))) {
      const lines = await prisma.financeTransaction.findMany({ where: { relatedType: 'EVENT', relatedId: event.id, status: 'VERIFIED' } });
      const waiting = await prisma.financeTransaction.findMany({ where: { relatedType: 'EVENT', relatedId: event.id, status: 'PENDING', type: { in: ['INCOME', 'REFUND'] } } });
      const incomeAwaitingCheck = byCurrency(waiting.filter((line) => line.type === 'INCOME'));
      const income = byCurrency(lines.filter((line) => line.type === 'INCOME'));
      const refunds = byCurrency(lines.filter((line) => line.type === 'REFUND'));
      const expenses = byCurrency(lines.filter((line) => line.type === 'EXPENSE'));
      const net: Record<string, number> = {};
      for (const currency of new Set([...Object.keys(income), ...Object.keys(expenses), ...Object.keys(refunds)])) {
        net[currency] = (income[currency] ?? 0) - (refunds[currency] ?? 0) - (expenses[currency] ?? 0);
      }
      finance = { income, refunds, expenses, net, lines, incomeAwaitingCheck };
    }
    res.json({
      event: { id: event.id, title: event.title, startsAt: event.startsAt, timezone: event.timezone, capacity: event.capacity },
      tickets: event.tickets,
      sold: live.reduce((sum, row) => sum + row.quantity, 0),
      confirmed: live.filter((row) => row.status === 'CONFIRMED').reduce((sum, row) => sum + row.quantity, 0),
      checkedIn: registrations.reduce((sum, row) => sum + row.checkedInCount, 0),
      ticketRevenue: byCurrency(live.map((row) => ({ currency: row.currency, amount: row.amountPaid }))),
      outstanding: byCurrency(live.map((row) => ({ currency: row.currency, amount: Math.max(0, row.amountDue - row.amountPaid) }))),
      finance,
    });
  }),
);

/**
 * Confirms a registration by hand. Only valid moves:
 *  - PENDING_PAYMENT → CONFIRMED: its tickets are still held, so nothing is
 *    re-taken; the move is conditional, so a hold released at the same moment
 *    (expired) is not confirmed without its tickets.
 *  - CANCELLED → CONFIRMED (e.g. an expired hold the person did pay for): the
 *    tickets were given back, so they are taken again under the same rules as
 *    a new registration — event row locked, expired holds released, ticket
 *    and event limits checked — or the confirmation is refused with 409.
 *  - REFUNDED: refused (the money was given back; register again).
 *  - CONFIRMED: nothing to do.
 */
/** Who confirmed a registration without payment, why and when — written with the confirmation itself. */
type UnpaidStamp = { unpaidConfirmReason: string; unpaidConfirmedById: string; unpaidConfirmedAt: Date };

async function confirmRegistration(registration: { id: string; status: string }, unpaidStamp?: UnpaidStamp) {
  if (registration.status === 'CONFIRMED') return;
  if (registration.status === 'REFUNDED') throw ApiError.unprocessable('This registration was refunded. Ask the person to register again.', 'invalid_transition');
  // The unpaid stamp goes into the same conditional write that confirms, so the
  // reason is on the record exactly when the confirmation is, never one without the other.
  const confirmed = { status: 'CONFIRMED', ...(unpaidStamp ?? {}) };
  await prisma.$transaction(
    async (tx) => {
      const held = await tx.eventRegistration.updateMany({ where: { id: registration.id, status: 'PENDING_PAYMENT' }, data: confirmed });
      if (held.count === 1) return;
      const current = await tx.eventRegistration.findUniqueOrThrow({ where: { id: registration.id }, include: { event: { select: { id: true, capacity: true } } } });
      if (current.status === 'CONFIRMED') return;
      if (current.status !== 'CANCELLED') throw ApiError.unprocessable(`A ${current.status.toLowerCase()} registration cannot be confirmed.`, 'invalid_transition');
      if (!current.ticketId) throw new ApiError(409, 'The ticket on this registration no longer exists. Ask the person to register again.', 'sold_out');
      // Same order as a new registration: lock the event, then free expired holds.
      await tx.event.update({ where: { id: current.eventId }, data: { updatedAt: new Date() } });
      await releaseExpiredHolds(current.eventId, tx);
      const ticket = await tx.eventTicket.findUniqueOrThrow({ where: { id: current.ticketId } });
      const claimed = await tx.eventTicket.updateMany({
        where: { id: ticket.id, ...(ticket.capacity !== null ? { sold: { lte: ticket.capacity - current.quantity } } : {}) },
        data: { sold: { increment: current.quantity } },
      });
      if (claimed.count === 0) throw new ApiError(409, 'Its tickets have been sold to someone else since this registration was cancelled. It cannot be confirmed.', 'sold_out');
      if (current.event.capacity !== null) {
        const sold = await tx.eventTicket.aggregate({ where: { eventId: current.eventId }, _sum: { sold: true } });
        if ((sold._sum.sold ?? 0) > current.event.capacity) throw new ApiError(409, 'The event is full, so this cancelled registration cannot be confirmed.', 'sold_out');
      }
      const moved = await tx.eventRegistration.updateMany({ where: { id: current.id, status: 'CANCELLED' }, data: confirmed });
      if (moved.count === 0) throw new ApiError(409, 'This registration changed meanwhile. Refresh and try again.', 'already_decided');
    },
    { maxWait: 10_000, timeout: 20_000 },
  );
}

async function releaseRegistration(id: string, status: 'CANCELLED' | 'REFUNDED') {
  await prisma.$transaction(async (tx) => {
    const registration = await tx.eventRegistration.findUniqueOrThrow({ where: { id } });
    if (['CANCELLED', 'REFUNDED'].includes(registration.status)) return;
    // Conditional, so two cancellations at once give the tickets back only once.
    const moved = await tx.eventRegistration.updateMany({ where: { id, status: { notIn: ['CANCELLED', 'REFUNDED'] } }, data: { status } });
    if (moved.count === 0) return;
    if (registration.ticketId) {
      await tx.eventTicket.updateMany({ where: { id: registration.ticketId, sold: { gte: registration.quantity } }, data: { sold: { decrement: registration.quantity } } });
    }
  });
}

operationsRouter.post(
  '/registrations/:id/payments',
  route(async (req, res) => {
    assertPermission(req, 'events.edit');
    const input = paymentSchema.parse(req.body);
    const registration = await prisma.eventRegistration.findUnique({ where: { id: req.params.id }, include: { event: true } });
    if (!registration) throw ApiError.notFound();
    // Maker-checker: nobody records money on their own registration.
    assertNotOwnMoney(req, registration.userId, 'You cannot record a payment on your own registration. Ask another member of the team.');
    if (!['PENDING_PAYMENT', 'CONFIRMED'].includes(registration.status)) throw ApiError.unprocessable('This registration is cancelled.');
    const amount = manualPaymentAmount(input, registration.currency, registration.amountDue, registration.amountPaid);
    const date = input.date ? new Date(`${input.date.slice(0, 10)}T12:00:00Z`) : new Date();
    // P-1: ticket payments have no Payment row, so the key lives on the ledger line (also unique).
    const refKey = paymentRefKey(input.method, input.reference);
    await assertReferenceUnused(prisma, input.reference);
    await withReferenceGuard(() => prisma.$transaction(async (tx) => {
      await claimReference(tx, input.reference);
      // Status and balance are checked at the moment of writing (an expired
      // hold released meanwhile, or a second payment, loses with a 409).
      const counted = await tx.eventRegistration.updateMany({
        where: { id: registration.id, status: { in: ['PENDING_PAYMENT', 'CONFIRMED'] }, amountDue: registration.amountDue, amountPaid: { lte: registration.amountDue - amount } },
        data: { amountPaid: { increment: amount }, paymentReference: input.reference ?? registration.paymentReference },
      });
      if (counted.count === 0) {
        const now = await tx.eventRegistration.findUniqueOrThrow({ where: { id: registration.id }, select: { status: true } });
        if (!['PENDING_PAYMENT', 'CONFIRMED'].includes(now.status)) throw new ApiError(409, 'This registration was cancelled meanwhile (for example, its unpaid hold expired). Refresh to see it.', 'registration_closed');
        throw overpaid();
      }
      const updated = await tx.eventRegistration.findUniqueOrThrow({ where: { id: registration.id } });
      if (input.confirmWhenPaid && updated.amountPaid >= updated.amountDue) {
        await tx.eventRegistration.update({ where: { id: registration.id }, data: { status: 'CONFIRMED' } });
      }
      await ledgerIncome(tx, {
        amount,
        currency: registration.currency,
        division: 'EVENTS',
        category: 'TICKET_SALES',
        relatedType: 'EVENT',
        relatedId: registration.eventId,
        relatedLabel: registration.event.title,
        paymentMethod: input.method,
        reference: input.reference,
        counterparty: registration.name,
        date,
        registrationId: registration.id,
        refKey,
        actorId: req.auth!.id,
        notes: `Registration ${registration.reference}`,
      });
    }));
    const after = await prisma.eventRegistration.findUnique({ where: { id: registration.id }, select: { status: true } });
    // Payment confirmed: the attendee's event chat opens.
    if (after?.status === 'CONFIRMED' && registration.status !== 'CONFIRMED') await chatOpenedFor('EVENT', registration.eventId, registration.userId).catch(() => null);
    await audit(req, { action: 'finance', entityType: 'registrations', entityId: registration.id, summary: `Recorded payment of ${input.amount} ${registration.currency} on ${registration.reference}`, sensitive: true });
    res.json(await prisma.eventRegistration.findUnique({ where: { id: registration.id } }));
  }),
);

operationsRouter.post(
  '/registrations/:id/status',
  route(async (req, res) => {
    assertPermission(req, 'events.edit');
    const { status, reason } = z.object({ status: z.enum(['CONFIRMED', 'CANCELLED']), reason: z.string().max(500).optional() }).parse(req.body);
    const registration = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: req.params.id }, include: { event: { select: { title: true } } } });
    // Confirming a registration lets the person in without paying: never one's own.
    if (status === 'CONFIRMED') assertNotOwnMoney(req, registration.userId, 'You cannot confirm your own registration. Ask another member of the team.');
    // P-3: with nothing recorded covering what is due, it needs bookings.confirm_unpaid and a reason.
    const unpaid =
      status === 'CONFIRMED' && registration.status !== 'CONFIRMED' && registration.amountPaid < registration.amountDue
        ? { reason: assertMayConfirmUnpaid(req, reason), amountPaid: registration.amountPaid, due: registration.amountDue }
        : null;
    if (status === 'CANCELLED') {
      await releaseRegistration(registration.id, 'CANCELLED');
      await leaveSubjectChat('EVENT', registration.eventId, registration.userId);
    }
    else {
      await confirmRegistration(
        registration,
        unpaid ? { unpaidConfirmReason: unpaid.reason, unpaidConfirmedById: req.auth!.id, unpaidConfirmedAt: new Date() } : undefined,
      );
      if (registration.status !== 'CONFIRMED') await chatOpenedFor('EVENT', registration.eventId, registration.userId).catch(() => null);
    }
    await audit(req, {
      action: 'status',
      entityType: 'registrations',
      entityId: registration.id,
      summary: `Registration ${registration.reference} → ${status}${unpaid ? ' WITHOUT PAYMENT' : ''}${reason ? ` (${reason})` : ''}`,
      ...(unpaid
        ? { before: { status: registration.status, amountPaid: unpaid.amountPaid, due: unpaid.due }, after: { status, reason: unpaid.reason, confirmedWithoutPayment: true }, sensitive: true }
        : {}),
    });
    if (unpaid) {
      await tellFinanceUnpaid({
        reference: registration.reference,
        what: registration.event.title,
        who: registration.name,
        actor: req.auth!.name,
        reason: unpaid.reason,
        due: `${toMajor(unpaid.due, registration.currency)} ${registration.currency} due`,
        link: `/admin/registrations?eventId=${registration.eventId}`,
      });
    }
    res.json(await prisma.eventRegistration.findUnique({ where: { id: registration.id } }));
  }),
);

/** Door check-in, by reference. Lets in up to the number of tickets on the registration. */
operationsRouter.post(
  '/registrations/check-in',
  route(async (req, res) => {
    assertPermission(req, 'events.edit');
    const { reference, count, eventId } = z
      .object({ reference: z.string().trim().min(4).max(40), count: z.number().int().min(1).max(50).default(1), eventId: z.string().optional() })
      .parse(req.body);
    const registration = await prisma.eventRegistration.findUnique({ where: { reference: reference.toUpperCase() }, include: { event: { select: { title: true } }, ticket: { select: { name: true } } } });
    if (!registration || (eventId && registration.eventId !== eventId)) throw ApiError.notFound('No registration with that reference for this event.');
    if (registration.status !== 'CONFIRMED') {
      throw ApiError.unprocessable(registration.status === 'PENDING_PAYMENT' ? 'Payment has not been verified for this registration yet.' : 'This registration was cancelled.');
    }
    if (registration.checkedInCount + count > registration.quantity) {
      throw ApiError.unprocessable(`Already checked in ${registration.checkedInCount} of ${registration.quantity}.`);
    }
    const updated = await prisma.eventRegistration.update({
      where: { id: registration.id },
      data: { checkedInCount: { increment: count }, checkedInAt: registration.checkedInAt ?? new Date() },
      include: { event: { select: { title: true } }, ticket: { select: { name: true } } },
    });
    await audit(req, { action: 'update', entityType: 'registrations', entityId: registration.id, summary: `Checked in ${count} on ${registration.reference}` });
    res.json(updated);
  }),
);

/* ------------------------- Activity join requests ------------------------- */

operationsRouter.get(
  '/activities/:id/participants',
  route(async (req, res) => {
    assertPermission(req, 'activities.view');
    const rows = await prisma.activityParticipant.findMany({
      where: { activityId: req.params.id },
      include: { user: { select: { id: true, name: true, email: true, phone: true, city: true, country: true, avatarUrl: true } } },
      orderBy: { createdAt: 'asc' },
    });
    res.json(rows);
  }),
);

export async function decideParticipant(participantId: string, status: 'APPROVED' | 'DECLINED' | 'WAITLIST' | 'CANCELLED') {
  return prisma.$transaction(async (tx) => {
    const participant = await tx.activityParticipant.findUniqueOrThrow({ where: { id: participantId }, include: { activity: true } });
    const wasApproved = participant.status === 'APPROVED';
    const willBeApproved = status === 'APPROVED';
    if (!wasApproved && willBeApproved) {
      const activity = participant.activity;
      if (activity.capacity !== null) {
        // The same guard as trip seats: a conditional increment, so two
        // approvals for the last space cannot both succeed.
        const claimed = await tx.activity.updateMany({
          where: { id: activity.id, spotsTaken: { lte: activity.capacity - 1 } },
          data: { spotsTaken: { increment: 1 } },
        });
        if (claimed.count === 0) throw ApiError.conflict('This activity is full. Increase the spaces or put the request on the waitlist.', 'activity_full');
      } else {
        await tx.activity.update({ where: { id: activity.id }, data: { spotsTaken: { increment: 1 } } });
      }
    } else if (wasApproved && !willBeApproved) {
      await tx.activity.update({ where: { id: participant.activityId }, data: { spotsTaken: { decrement: 1 } } });
    }
    const updated = await tx.activityParticipant.update({ where: { id: participantId }, data: { status, decidedAt: new Date() } });
    const activity = await tx.activity.findUniqueOrThrow({ where: { id: participant.activityId } });
    if (activity.capacity !== null) {
      if (activity.spotsTaken >= activity.capacity && activity.status === 'PUBLISHED') await tx.activity.update({ where: { id: activity.id }, data: { status: 'FULL' } });
      if (activity.spotsTaken < activity.capacity && activity.status === 'FULL') await tx.activity.update({ where: { id: activity.id }, data: { status: 'PUBLISHED' } });
    }
    return { participant: updated, activity };
  });
}

operationsRouter.post(
  '/participants/:id',
  route(async (req, res) => {
    assertPermission(req, 'activities.edit');
    const { status } = z.object({ status: z.enum(['APPROVED', 'DECLINED', 'WAITLIST', 'CANCELLED']) }).parse(req.body);
    const { participant, activity } = await decideParticipant(req.params.id, status);
    if (status === 'APPROVED') await chatOpenedFor('ACTIVITY', activity.id, participant.userId).catch(() => null);
    else await leaveSubjectChat('ACTIVITY', activity.id, participant.userId);
    await notify({
      userId: participant.userId,
      type: 'TRIP_UPDATE',
      title: `${activity.title}`,
      body:
        status === 'APPROVED'
          ? 'Your request to join was approved. See the activity page for the details.'
          : status === 'WAITLIST'
            ? 'The activity is full for now — you are on the waitlist.'
            : 'Your request to join was not accepted this time.',
      link: `/activities/${activity.slug}`,
    });
    await audit(req, { action: 'status', entityType: 'participants', entityId: participant.id, summary: `Join request for “${activity.title}” → ${status}` });
    res.json(participant);
  }),
);

/* --------------------------- Reviews and reports --------------------------- */

operationsRouter.get(
  '/reviews',
  route(async (req, res) => {
    assertPermission(req, 'reviews.view');
    const status = str(req.query.status) ?? 'PENDING';
    const rows = await prisma.placeReview.findMany({
      where: status === 'all' ? {} : { status },
      include: { place: { select: { name: true, slug: true } }, user: { select: { name: true, email: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    // Matched-word highlights (read only: nothing is held, hidden or rejected by the filter).
    const check = await wordChecker();
    res.json(rows.map((row) => ({ ...row, wordCheck: check({ body: row.body }) })));
  }),
);

operationsRouter.post(
  '/reviews/:id',
  route(async (req, res) => {
    assertPermission(req, 'reviews.edit');
    const { status } = z.object({ status: z.enum(['PUBLISHED', 'HIDDEN', 'PENDING']) }).parse(req.body);
    const review = await prisma.placeReview.update({ where: { id: req.params.id }, data: { status } });
    await audit(req, { action: 'status', entityType: 'reviews', entityId: review.id, summary: `Review → ${status}` });
    res.json(review);
  }),
);

operationsRouter.get(
  '/reports',
  route(async (req, res) => {
    assertPermission(req, 'reviews.view');
    const status = str(req.query.status) ?? 'OPEN';
    const rows = await prisma.report.findMany({ where: status === 'all' ? {} : { status }, orderBy: { createdAt: 'desc' }, take: 200 });
    // Name the reporter and the target, so the team can act without hunting.
    const userIds = new Set<string>();
    for (const row of rows) {
      if (row.reporterId) userIds.add(row.reporterId);
      if (row.targetType === 'USER') userIds.add(row.targetId);
    }
    const users = await prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, name: true, email: true, status: true } });
    const byId = new Map(users.map((user) => [user.id, user]));
    res.json(rows.map((row) => ({ ...row, reporter: row.reporterId ? byId.get(row.reporterId) ?? null : null, targetUser: row.targetType === 'USER' ? byId.get(row.targetId) ?? null : null })));
  }),
);

operationsRouter.post(
  '/reports/:id',
  route(async (req, res) => {
    assertPermission(req, 'reviews.edit');
    const input = z.object({ status: z.enum(['OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED']), resolution: z.string().max(2000).optional() }).parse(req.body);
    const report = await prisma.report.update({ where: { id: req.params.id }, data: { ...input, handledById: req.auth!.id } });
    await audit(req, { action: 'status', entityType: 'reports', entityId: report.id, summary: `Report on ${report.targetType.toLowerCase()} → ${input.status}` });
    res.json(report);
  }),
);

/** Sends a test WhatsApp notice to the team numbers, to check the integration end to end. */
operationsRouter.post(
  '/whatsapp/test',
  route(async (req, res) => {
    assertPermission(req, 'settings.edit');
    const outcome = await notifyTeam('Test notice', `Enhakkore: this is a test notice sent from the control centre by ${req.auth!.name}. If you can read it, automatic WhatsApp notices are working.`, { type: 'TEST', id: req.auth!.id });
    await audit(req, { action: 'update', entityType: 'settings', summary: `Sent a WhatsApp test notice (${outcome})` });
    res.json({ outcome });
  }),
);
