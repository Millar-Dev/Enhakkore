import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { formatMoney, toMajor, toMinor } from '@enhakkore/shared';
import { ApiError, pageParams, paginated, route } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { textContains } from '../../lib/search';
import { retryOnConflict } from '../../lib/txConflict';
import { assertNotOwnMoney, assertPermission } from '../../middleware/auth';
import { auditRow } from '../../services/audit';
import { byCurrency } from '../../services/ledger';
import { notify, notifyStaff } from '../../services/notifications';
import { OPEN_STATUSES, addOwed, dueView, lockBooking, retain, shownStatuses, tellFinanceOwed, type Owed } from '../../services/refundsDue';

/**
 * "Money to return": what is owed back on trip bookings, how far each one has
 * come, and the only two ways to change what is owed by hand (add to it, or
 * keep some under the cancellation terms with a second person's agreement).
 * Sending money is recorded on the booking (POST /cc/applications/:id/refund)
 * and checked in Finance. Nothing here can delete one.
 */
export const refundsDueRouter = Router();

const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

const BOOKING = {
  select: {
    id: true, reference: true, status: true, paymentStatus: true, travellers: true, totalAmount: true, amountPaid: true, currency: true, updatedAt: true, cancelReason: true, cancelledAt: true, userId: true,
    user: { select: { id: true, name: true, email: true, phone: true } },
    trip: { select: { title: true, cancellationPolicy: true } },
    departure: { select: { id: true, startDate: true } },
  },
} as const;
const PROPOSAL = { where: { kind: 'REDUCTION', status: 'PROPOSED' } } as const;

const VIEWS = ['open', 'due', 'overdue', 'partial', 'checking', 'rejected', 'approval', 'resolved'] as const;
type View = (typeof VIEWS)[number];

/** Each view as a database condition, so that pages and counts agree with it. */
function viewWhere(view: View): Prisma.RefundDueWhereInput {
  const field = prisma.refundDue.fields;
  const toSend = { amountDue: { gt: field.amountRecorded } };
  switch (view) {
    case 'open': return { resolvedAt: null };
    case 'due': return { resolvedAt: null, ...toSend };
    case 'overdue': return { resolvedAt: null, dueBy: { lt: new Date() } };
    case 'partial': return { resolvedAt: null, amountVerified: { gt: 0 } };
    case 'checking': return { amountRecorded: { gt: field.amountVerified } };
    case 'rejected': return { resolvedAt: null, rejectedAt: { not: null }, ...toSend };
    case 'approval': return { entries: { some: PROPOSAL.where } };
    case 'resolved': return { resolvedAt: { not: null } };
  }
}

async function views<T extends Prisma.RefundDueGetPayload<{ include: { booking: typeof BOOKING; entries: true } }>>(rows: T[]) {
  const shown = await shownStatuses(rows.map((row) => row.booking));
  return rows.map(({ entries, booking, ...row }) => ({ ...dueView(row), booking: { ...booking, shownStatus: shown.get(booking.id) }, proposal: entries.find((entry) => entry.status === 'PROPOSED') ?? null }));
}

refundsDueRouter.get(
  '/refunds-due',
  route(async (req, res) => {
    assertPermission(req, 'finance.view');
    const page = pageParams(req.query as Record<string, unknown>, 25, 100);
    const view: View = VIEWS.find((item) => item === req.query.view) ?? 'open';
    const q = str(req.query.q);
    const search: Prisma.RefundDueWhereInput = q
      ? { OR: [{ reference: textContains(q) }, { booking: { reference: textContains(q) } }, { booking: { user: { name: textContains(q) } } }, { booking: { trip: { title: textContains(q) } } }] }
      : {};
    const where = { AND: [viewWhere(view), search] };
    const [rows, total, open, ...counts] = await Promise.all([
      prisma.refundDue.findMany({ where, include: { booking: BOOKING, entries: PROPOSAL }, orderBy: view === 'resolved' ? { resolvedAt: 'desc' } : { dueBy: 'asc' }, skip: page.skip, take: page.take }),
      prisma.refundDue.count({ where }),
      prisma.refundDue.findMany({ where: { resolvedAt: null }, select: { currency: true, amountDue: true, amountRecorded: true, amountVerified: true } }),
      ...VIEWS.map((item) => prisma.refundDue.count({ where: viewWhere(item) })),
    ]);
    res.json({
      ...paginated(await views(rows), total, page),
      counts: Object.fromEntries(VIEWS.map((item, i) => [item, counts[i]])),
      // Per currency, never added together.
      totals: {
        toSend: byCurrency(open.map((row) => ({ currency: row.currency, amount: row.amountDue - row.amountRecorded }))),
        checking: byCurrency(open.map((row) => ({ currency: row.currency, amount: row.amountRecorded - row.amountVerified }))),
      },
    });
  }),
);

/** One of them in full: every change to what is owed and every refund, oldest first, with who and why. */
async function detail(id: string) {
  const row = await prisma.refundDue.findUnique({ where: { id }, include: { booking: BOOKING, entries: { orderBy: { createdAt: 'asc' } } } });
  if (!row) throw ApiError.notFound('That record does not exist.');
  const lines = await prisma.financeTransaction.findMany({ where: { type: 'REFUND', bookingId: row.bookingId }, orderBy: { createdAt: 'asc' } });
  const ids = [...row.entries.flatMap((entry) => [entry.createdById, entry.decidedById]), ...lines.flatMap((line) => [line.createdById, line.verifiedById, line.rejectedById])].filter((value): value is string => !!value);
  const people = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } })).map((user) => [user.id, user.name]));
  const who = (person: string | null) => (person ? (people.get(person) ?? 'Former account') : null);
  const [view] = await views([row]);
  return {
    ...view!,
    entries: row.entries.map((entry) => ({ id: entry.id, kind: entry.kind, cause: entry.cause, amount: entry.amount, reason: entry.reason, terms: entry.terms, status: entry.status, createdAt: entry.createdAt, createdById: entry.createdById, by: who(entry.createdById), decidedAt: entry.decidedAt, decidedBy: who(entry.decidedById), decisionNote: entry.decisionNote })),
    refunds: lines.map((line) => ({ id: line.id, amount: line.amount, currency: line.currency, method: line.paymentMethod, reference: line.reference, notes: line.notes, status: line.status, createdAt: line.createdAt, createdById: line.createdById, by: who(line.createdById), verifiedAt: line.verifiedAt, verifiedBy: who(line.verifiedById), rejectedAt: line.rejectedAt, rejectedBy: who(line.rejectedById), rejectReason: line.rejectReason })),
  };
}

refundsDueRouter.get(
  '/refunds-due/:id',
  route(async (req, res) => {
    assertPermission(req, 'finance.view');
    res.json(await detail(req.params.id));
  }),
);

/** A typed amount as whole minor units of the booking's own currency. */
function minorOf(input: { amount: number; currency: string }, currency: string): number {
  if (input.currency.toUpperCase() !== currency.toUpperCase()) throw ApiError.unprocessable(`This booking is in ${currency}. Enter the amount in ${currency}.`, 'currency_mismatch');
  const minor = toMinor(input.amount, currency);
  if (!Number.isSafeInteger(minor) || minor <= 0 || Math.abs(toMajor(minor, currency) - input.amount) > 1e-9) throw ApiError.unprocessable('Enter the amount to the smallest unit of the currency.', 'invalid_amount');
  return minor;
}

const amount = z.number({ required_error: 'Enter an amount.', invalid_type_error: 'Enter an amount.' }).positive('Enter an amount above zero.').max(1e12);
const currency = z.string({ required_error: 'Say which currency the amount is in.' }).trim().length(3);
const owesSchema = z.object({ amount, currency, reason: z.string({ required_error: 'Say why this is owed.' }).trim().min(10, 'Say why this is owed (at least 10 characters).').max(1000), version: z.string({ required_error: 'Refresh this page and open the form again.' }).datetime() });

/**
 * Staff say that money is owed back on a booking that is over: an older one
 * from before this list, or something that went wrong on the trip. It can only
 * add; the booking's status does not change.
 */
refundsDueRouter.post(
  '/applications/:id/owe',
  route(async (req, res) => {
    assertPermission(req, 'bookings.edit');
    assertPermission(req, 'finance.create');
    const booking = await prisma.booking.findUnique({ where: { id: req.params.id } });
    if (!booking) throw ApiError.notFound('That booking does not exist.');
    assertNotOwnMoney(req, booking.userId, 'This is your own booking. Ask another member of the team.');
    const input = owesSchema.parse(req.body);
    const minor = minorOf(input, booking.currency);
    if (OPEN_STATUSES.includes(booking.status)) throw ApiError.unprocessable('This booking is still open. Cancel it, remove a traveller or record a refund on it: what is owed then follows by itself.', 'booking_open');
    const conflict = () => new ApiError(409, 'This booking changed after you opened the form. Nothing has been saved. Check it, then try again only if it is still needed.', 'refund_conflict');
    const owed: Owed = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        // Conditional on what the form showed: a double press adds it once.
        const mine = await tx.booking.updateMany({ where: { id: booking.id, updatedAt: new Date(input.version) }, data: { amountPaid: { increment: 0 } } });
        if (mine.count === 0) throw conflict();
        const locked = await lockBooking(tx, booking.id);
        const added = (await addOwed(tx, locked, { amount: minor, cause: locked.status === 'COMPLETED' ? 'AFTER_TRIP' : 'OTHER', reason: input.reason, sourceKey: `by-hand:${booking.id}:${input.version}`, actorId: req.auth!.id }))!;
        await tx.auditLog.create({
          data: auditRow(req, { action: 'finance', entityType: 'applications', entityId: booking.id, summary: `Added ${formatMoney({ amount: minor, currency: booking.currency })} owed back on ${booking.reference}: ${input.reason}`, after: { refundDueId: added.id, amount: minor, currency: booking.currency, reason: input.reason }, sensitive: true }),
        });
        return added;
      }),
    );
    await tellFinanceOwed(owed, booking.reference);
    res.status(201).json(await detail(owed.id));
  }),
);

const keepSchema = z.object({
  /** How much Enhakkore keeps, in major units. */
  amount,
  currency,
  reason: z.string({ required_error: 'Say why this is kept.' }).trim().min(10, 'Say why this is kept (at least 10 characters).').max(1000),
  terms: z.string({ required_error: 'Write the cancellation terms that allow it.' }).trim().min(10, 'Write the cancellation terms that allow it (at least 10 characters).').max(2000),
});

/** Proposes keeping some of what is owed under the trip's cancellation terms. Nothing changes until a second person agrees. */
refundsDueRouter.post(
  '/refunds-due/:id/reductions',
  route(async (req, res) => {
    assertPermission(req, 'bookings.edit');
    assertPermission(req, 'finance.create');
    const due = await prisma.refundDue.findUnique({ where: { id: req.params.id }, include: { booking: { select: { id: true, reference: true, userId: true } } } });
    if (!due) throw ApiError.notFound('That record does not exist.');
    assertNotOwnMoney(req, due.booking.userId, 'This is your own booking. Ask another member of the team.');
    const input = keepSchema.parse(req.body);
    const minor = minorOf(input, due.currency);
    const already = () => new ApiError(409, 'A proposal is already waiting for a second person. It has to be decided first.', 'proposal_waiting');
    const entryId = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        const { refundDue: now } = await lockBooking(tx, due.bookingId);
        const left = now!.amountDue - now!.amountRecorded;
        if (minor > left) throw ApiError.unprocessable(`Only ${formatMoney({ amount: left, currency: due.currency })} is still to be sent, so no more than that can be kept. Nothing has been saved.`, 'reduction_too_large');
        const entry = await tx.refundDueEntry.create({
          // The unique key is what allows one open proposal at a time; it is freed when decided.
          data: { refundDueId: due.id, kind: 'REDUCTION', cause: 'RETAINED', amount: minor, reason: input.reason, terms: input.terms, status: 'PROPOSED', sourceKey: `reduce:${due.id}`, createdById: req.auth!.id },
        });
        await tx.auditLog.create({
          data: auditRow(req, { action: 'finance', entityType: 'applications', entityId: due.bookingId, summary: `Proposed keeping ${formatMoney({ amount: minor, currency: due.currency })} on ${due.booking.reference} under the cancellation terms, waiting for a second person`, after: { refundDueId: due.id, proposalId: entry.id, amount: minor, currency: due.currency, reason: input.reason, terms: input.terms }, sensitive: true }),
        });
        return entry.id;
      }),
    ).catch((error) => {
      throw (error as { code?: string }).code === 'P2002' ? already() : error;
    });
    await notifyStaff('finance.publish', {
      type: 'TRIP_UPDATE',
      title: `Decision needed · ${due.booking.reference}`,
      body: `${req.auth!.name} proposes keeping ${formatMoney({ amount: minor, currency: due.currency })} under the cancellation terms. Someone else has to agree or refuse.`,
      link: `/admin/finance?tab=return&q=${encodeURIComponent(due.booking.reference)}`,
      dedupeKey: `reduction:${entryId}`,
    }).catch(() => undefined);
    res.status(201).json(await detail(due.id));
  }),
);

const decideSchema = z.object({ action: z.enum(['approve', 'reject', 'withdraw']), note: z.string().trim().max(1000).optional() });

/** The second person agrees (less is owed) or refuses (nothing changes); the proposer can only take it back. */
refundsDueRouter.post(
  '/refunds-due/reductions/:entryId/decision',
  route(async (req, res) => {
    assertPermission(req, 'finance.view');
    const input = decideSchema.parse(req.body);
    const entry = await prisma.refundDueEntry.findUnique({ where: { id: req.params.entryId }, include: { refundDue: { include: { booking: { include: { trip: { select: { title: true } } } } } } } });
    if (!entry || entry.kind !== 'REDUCTION') throw ApiError.notFound('That proposal does not exist.');
    const { refundDue: due } = entry;
    const { booking } = due;
    const own = entry.createdById === req.auth!.id;
    if (input.action === 'withdraw') {
      if (!own) throw new ApiError(403, 'Only the person who proposed this can take it back. You can refuse it instead.', 'maker_checker');
    } else {
      assertPermission(req, 'finance.publish');
      if (own) throw new ApiError(403, 'You proposed this, so someone else has to decide it.', 'maker_checker');
      assertNotOwnMoney(req, booking.userId, 'This is your own booking, so someone else has to decide it.');
      if (input.action === 'reject' && (input.note?.length ?? 0) < 3) throw new ApiError(422, 'Say why you refuse it.', 'validation_error', { note: 'Say why you refuse it.' });
    }
    const status = { approve: 'APPROVED', reject: 'REJECTED', withdraw: 'WITHDRAWN' }[input.action];
    const money = formatMoney({ amount: entry.amount, currency: due.currency });
    await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        const locked = await lockBooking(tx, booking.id);
        const moved = await tx.refundDueEntry.updateMany({ where: { id: entry.id, status: 'PROPOSED' }, data: { status, decidedById: req.auth!.id, decidedAt: new Date(), decisionNote: input.note || null, sourceKey: null } });
        if (moved.count === 0) throw new ApiError(409, 'This proposal has already been decided. Refresh to see it.', 'already_decided');
        const after = input.action === 'approve' ? await retain(tx, locked, entry.amount) : locked.refundDue!;
        await tx.auditLog.create({
          data: auditRow(req, {
            action: 'finance',
            entityType: 'applications',
            entityId: booking.id,
            summary: `${{ approve: 'Agreed to keep', reject: 'Refused to keep', withdraw: 'Took back a proposal to keep' }[input.action]} ${money} on ${booking.reference} under the cancellation terms`,
            before: { owed: locked.refundDue!.amountDue },
            after: { owed: after.amountDue, kept: after.amountRetained, currency: due.currency, proposalId: entry.id, proposedById: entry.createdById, reason: entry.reason, terms: entry.terms, note: input.note ?? null },
            sensitive: true,
          }),
        });
      }),
    );
    if (input.action === 'approve') {
      const fresh = await prisma.refundDue.findUniqueOrThrow({ where: { id: due.id } });
      const left = fresh.amountDue - fresh.amountVerified;
      await notify({
        userId: booking.userId,
        type: 'TRIP_UPDATE',
        title: `About your refund · ${booking.trip.title}`,
        body: `${money} is kept under this trip’s cancellation terms.${left > 0 ? ` ${formatMoney({ amount: left, currency: due.currency })} is still coming back to you.` : ''} Contact Enhakkore if you have a question.`,
        link: `/account/applications/${booking.reference}`,
        dedupeKey: `reduction-approved:${entry.id}`,
      }).catch(() => undefined);
    } else if (input.action === 'reject' && entry.createdById) {
      await notify({ userId: entry.createdById, type: 'TRIP_UPDATE', title: `Proposal refused · ${booking.reference}`, body: `Keeping ${money} was refused: ${input.note}. It is still owed.`, link: `/admin/finance?tab=return&q=${encodeURIComponent(booking.reference)}`, dedupeKey: `reduction-refused:${entry.id}` }).catch(() => undefined);
    }
    res.json(await detail(due.id));
  }),
);
