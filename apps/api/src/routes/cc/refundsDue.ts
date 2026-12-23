import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { formatMoney, toMajor, toMinor } from '@enhakkore/shared';
import { ApiError, pageParams, paginated, route } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { textContains } from '../../lib/search';
import { retryOnConflict } from '../../lib/txConflict';
import { deletedAmong, withoutContacts } from '../../services/deletedAccounts';
import { assertNotPartner, isPartner } from '../../services/partnerScope';
import { eventIsCancelled, figuresOf, lockTicket, tellHolder } from '../../services/ticketMoney';
import { assertNotOwnMoney, assertPermission, can } from '../../middleware/auth';
import { auditRow } from '../../services/audit';
import { byCurrency } from '../../services/ledger';
import { notify, notifyStaff, notifyStaffNotPartners } from '../../services/notifications';
import { OPEN_STATUSES, addOwed, dueView, lockBooking, retain, shownStatuses, tellFinanceOwed, type Owed } from '../../services/refundsDue';

/**
 * "Money to return": what is owed back on trip bookings and ticket purchases, how far each one has
 * come, and the only two ways to change what is owed by hand (add to it, or
 * keep some under the cancellation terms with a second person's agreement).
 * Sending money is recorded on the booking (POST /cc/applications/:id/refund)
 * or ticket (POST /cc/registrations/:id/refund) and checked in Finance. Nothing here can delete one.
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
const TICKET = {
  select: {
    id: true, reference: true, status: true, quantity: true, validQuantity: true, amountDue: true, currentValue: true, amountPaid: true, currency: true, updatedAt: true, cancelReason: true, cancelledAt: true, userId: true, name: true, phone: true, email: true,
    event: { select: { id: true, title: true, startsAt: true, status: true, cancelledAt: true } },
  },
} as const;
const OWNERS = { booking: BOOKING, registration: TICKET } as const;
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

type Row = Prisma.RefundDueGetPayload<{ include: typeof OWNERS & { entries: true } }>;

/** Rows as Finance sees them. A deleted account shows as that: no name, phone or email in passing. */
async function views(rows: Row[]) {
  const [shown, deleted] = await Promise.all([
    shownStatuses(rows.flatMap((row) => (row.booking ? [row.booking] : []))),
    deletedAmong(rows.map((row) => row.booking?.userId ?? row.registration?.userId ?? null)),
  ]);
  return rows.map(({ entries, booking, registration, ...row }) => ({
    ...dueView(row),
    kind: booking ? ('trip' as const) : ('ticket' as const),
    accountDeleted: deleted.has(booking?.userId ?? registration?.userId ?? ''),
    booking: booking && { ...booking, shownStatus: shown.get(booking.id) },
    registration: registration && { ...withoutContacts(registration, deleted), figures: figuresOf({ ...registration, refundDue: row }) },
    proposal: entries.find((entry) => entry.status === 'PROPOSED') ?? null,
  }));
}

const KINDS: Record<string, Prisma.RefundDueWhereInput> = { trip: { bookingId: { not: null } }, ticket: { registrationId: { not: null } } };

/** By reference, person or title; a deleted account is found by its references only. */
async function searchWhere(q: string): Promise<Prisma.RefundDueWhereInput> {
  const byName = { name: textContains(q) };
  const matched = await prisma.eventRegistration.findMany({ where: { ...byName, userId: { not: null }, refundDue: { isNot: null } }, distinct: ['userId'], select: { userId: true } });
  const gone = [...(await deletedAmong(matched.map((row) => row.userId)))];
  return {
    OR: [
      { reference: textContains(q) },
      { booking: { reference: textContains(q) } },
      { booking: { user: { name: textContains(q) } } },
      { booking: { trip: { title: textContains(q) } } },
      { registration: { reference: textContains(q) } },
      { registration: { event: { title: textContains(q) } } },
      { registration: { AND: [byName, { OR: [{ userId: null }, { userId: { notIn: gone } }] }] } },
    ],
  };
}

refundsDueRouter.get(
  '/refunds-due',
  route(async (req, res) => {
    assertPermission(req, 'finance.view');
    const page = pageParams(req.query as Record<string, unknown>, 25, 100);
    const view: View = VIEWS.find((item) => item === req.query.view) ?? 'open';
    const q = str(req.query.q);
    // A partner account never sees ticket money, whatever permissions its role was given.
    const kind = (isPartner(req.auth) ? KINDS.trip : KINDS[str(req.query.kind) ?? '']) ?? {};
    const where = { AND: [viewWhere(view), kind, q ? await searchWhere(q) : {}] };
    const [rows, total, open, ...counts] = await Promise.all([
      prisma.refundDue.findMany({ where, include: { ...OWNERS, entries: PROPOSAL }, orderBy: view === 'resolved' ? { resolvedAt: 'desc' } : { dueBy: 'asc' }, skip: page.skip, take: page.take }),
      prisma.refundDue.count({ where }),
      prisma.refundDue.findMany({ where: { resolvedAt: null, ...kind }, select: { currency: true, amountDue: true, amountRecorded: true, amountVerified: true } }),
      ...VIEWS.map((item) => prisma.refundDue.count({ where: { AND: [viewWhere(item), kind] } })),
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
  const row = await prisma.refundDue.findUnique({ where: { id }, include: { ...OWNERS, entries: { orderBy: { createdAt: 'asc' } } } });
  if (!row) throw ApiError.notFound('That record does not exist.');
  const lines = await prisma.financeTransaction.findMany({ where: { type: 'REFUND', ...(row.bookingId ? { bookingId: row.bookingId } : { registrationId: row.registrationId }) }, orderBy: { createdAt: 'asc' } });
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
    // The same answer as for a record that does not exist, whatever the partner's role was given.
    if (!can(req, 'finance.view') && isPartner(req.auth)) throw ApiError.notFound('That record does not exist.');
    assertPermission(req, 'finance.view');
    const row = await detail(req.params.id);
    if (row.registration && isPartner(req.auth)) throw ApiError.notFound('That record does not exist.');
    res.json(row);
  }),
);

/**
 * Shows the contact details left on the booking or ticket of a deleted account,
 * so that its money can be returned. Only while money is owed, only with a
 * reason, and written in the audit trail (who, when and why, not the details).
 */
refundsDueRouter.post(
  '/refunds-due/:id/contact',
  route(async (req, res) => {
    assertPermission(req, 'finance.view');
    assertPermission(req, 'finance.create');
    assertNotPartner(req);
    const { reason } = z.object({ reason: z.string({ required_error: 'Say why you need it.' }).trim().min(5, 'Say why you need it (at least 5 characters).').max(500) }).parse(req.body);
    const due = await prisma.refundDue.findUnique({ where: { id: req.params.id }, include: { booking: { select: { id: true, reference: true, userId: true, contactPhone: true, travellerList: { orderBy: { id: 'asc' }, take: 1, select: { fullName: true, email: true } } } }, registration: { select: { id: true, reference: true, userId: true, name: true, phone: true, email: true } } } });
    const owner = due?.booking ?? due?.registration;
    if (!due || !owner) throw ApiError.notFound('That record does not exist.');
    if (!(await deletedAmong([owner.userId])).has(owner.userId ?? '')) throw ApiError.unprocessable('This account has not been deleted: its contact details are on the booking or ticket itself.', 'account_active');
    if (due.resolvedAt) throw ApiError.unprocessable('Nothing is owed on this record any more, so the contact details stay closed.', 'nothing_owed');
    // Written before anything is shown: no record, no details.
    await prisma.auditLog.create({
      data: auditRow(req, { action: 'view', entityType: due.booking ? 'applications' : 'registrations', entityId: owner.id, summary: `Opened the contact details of a deleted account on ${owner.reference}: ${reason}`, after: { refundDueId: due.id, reason }, sensitive: true }),
    });
    res.set('Cache-Control', 'no-store');
    res.json(due.registration ? { name: due.registration.name, phone: due.registration.phone || null, email: due.registration.email } : { name: due.booking!.travellerList[0]?.fullName ?? null, phone: due.booking!.contactPhone, email: due.booking!.travellerList[0]?.email ?? null });
  }),
);

/** A typed amount as whole minor units of the booking's or ticket's own currency. */
function minorOf(input: { amount: number; currency: string }, currency: string, thing = 'booking'): number {
  if (input.currency.toUpperCase() !== currency.toUpperCase()) throw ApiError.unprocessable(`This ${thing} is in ${currency}. Enter the amount in ${currency}.`, 'currency_mismatch');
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

/** Whom a debt is about: what the two actions below need to know, for a trip booking as for a ticket. */
const WHOSE = { booking: { select: { id: true, reference: true, userId: true, trip: { select: { title: true } } } }, registration: { select: { id: true, reference: true, userId: true, event: { select: { title: true, slug: true, status: true, cancelledAt: true } } } } } as const;
type Whose = Prisma.RefundDueGetPayload<{ include: typeof WHOSE }>;
const whose = ({ booking, registration }: Whose) =>
  booking
    ? { thing: 'booking', entityType: 'applications', id: booking.id, reference: booking.reference, userId: booking.userId, lock: (tx: Prisma.TransactionClient) => lockBooking(tx, booking.id) }
    : { thing: 'ticket', entityType: 'registrations', id: registration!.id, reference: registration!.reference, userId: registration!.userId, lock: (tx: Prisma.TransactionClient) => lockTicket(tx, registration!.id) };

const nothingKept = () => ApiError.unprocessable('The whole event was cancelled, so none of this money may be kept.', 'event_cancelled');

/** Proposes keeping some of what is owed under the cancellation terms. Nothing changes until a second person agrees. */
refundsDueRouter.post(
  '/refunds-due/:id/reductions',
  route(async (req, res) => {
    const due = await prisma.refundDue.findUnique({ where: { id: req.params.id }, include: WHOSE });
    if (!due) {
      assertPermission(req, 'finance.create');
      throw ApiError.notFound('That record does not exist.');
    }
    const owner = whose(due);
    assertPermission(req, due.booking ? 'bookings.edit' : 'events.view');
    assertPermission(req, 'finance.create');
    if (due.registration) assertNotPartner(req);
    assertNotOwnMoney(req, owner.userId, `This is your own ${owner.thing}. Ask another member of the team.`);
    if (due.registration && eventIsCancelled(due.registration.event)) throw nothingKept();
    const input = keepSchema.parse(req.body);
    const minor = minorOf(input, due.currency, owner.thing);
    const already = () => new ApiError(409, 'A proposal is already waiting for a second person. It has to be decided first.', 'proposal_waiting');
    const entryId = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        const locked = await owner.lock(tx);
        if ('event' in locked && eventIsCancelled(locked.event)) throw nothingKept();
        const now = locked.refundDue!;
        const left = now.amountDue - now.amountRecorded;
        if (minor > left) throw ApiError.unprocessable(`Only ${formatMoney({ amount: left, currency: due.currency })} is still to be sent, so no more than that can be kept. Nothing has been saved.`, 'reduction_too_large');
        const entry = await tx.refundDueEntry.create({
          // The unique key is what allows one open proposal at a time; it is freed when decided.
          data: { refundDueId: due.id, kind: 'REDUCTION', cause: 'RETAINED', amount: minor, reason: input.reason, terms: input.terms, status: 'PROPOSED', sourceKey: `reduce:${due.id}`, createdById: req.auth!.id },
        });
        await tx.auditLog.create({
          data: auditRow(req, { action: 'finance', entityType: owner.entityType, entityId: owner.id, summary: `Proposed keeping ${formatMoney({ amount: minor, currency: due.currency })} on ${owner.reference} under the cancellation terms, waiting for a second person`, after: { refundDueId: due.id, proposalId: entry.id, amount: minor, currency: due.currency, reason: input.reason, terms: input.terms }, sensitive: true }),
        });
        return entry.id;
      }),
    ).catch((error) => {
      throw (error as { code?: string }).code === 'P2002' ? already() : error;
    });
    await (due.booking ? notifyStaff : notifyStaffNotPartners)('finance.publish', {
      type: 'TRIP_UPDATE',
      title: `Decision needed · ${owner.reference}`,
      body: `${req.auth!.name} proposes keeping ${formatMoney({ amount: minor, currency: due.currency })} under the cancellation terms. Someone else has to agree or refuse.`,
      link: `/admin/finance?tab=return&q=${encodeURIComponent(owner.reference)}`,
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
    const entry = await prisma.refundDueEntry.findUnique({ where: { id: req.params.entryId }, include: { refundDue: { include: WHOSE } } });
    if (!entry || entry.kind !== 'REDUCTION') throw ApiError.notFound('That proposal does not exist.');
    const { refundDue: due } = entry;
    const owner = whose(due);
    if (due.registration) assertNotPartner(req);
    const own = entry.createdById === req.auth!.id;
    if (input.action === 'withdraw') {
      if (!own) throw new ApiError(403, 'Only the person who proposed this can take it back. You can refuse it instead.', 'maker_checker');
    } else {
      assertPermission(req, 'finance.publish');
      if (own) throw new ApiError(403, 'You proposed this, so someone else has to decide it.', 'maker_checker');
      assertNotOwnMoney(req, owner.userId, `This is your own ${owner.thing}, so someone else has to decide it.`);
      if (input.action === 'reject' && (input.note?.length ?? 0) < 3) throw new ApiError(422, 'Say why you refuse it.', 'validation_error', { note: 'Say why you refuse it.' });
    }
    const status = { approve: 'APPROVED', reject: 'REJECTED', withdraw: 'WITHDRAWN' }[input.action];
    const money = formatMoney({ amount: entry.amount, currency: due.currency });
    await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        const locked = await owner.lock(tx);
        if (input.action === 'approve' && 'event' in locked && eventIsCancelled(locked.event)) throw nothingKept();
        const moved = await tx.refundDueEntry.updateMany({ where: { id: entry.id, status: 'PROPOSED' }, data: { status, decidedById: req.auth!.id, decidedAt: new Date(), decisionNote: input.note || null, sourceKey: null } });
        if (moved.count === 0) throw new ApiError(409, 'This proposal has already been decided. Refresh to see it.', 'already_decided');
        const after = input.action === 'approve' ? await retain(tx, locked, entry.amount) : locked.refundDue!;
        await tx.auditLog.create({
          data: auditRow(req, {
            action: 'finance',
            entityType: owner.entityType,
            entityId: owner.id,
            summary: `${{ approve: 'Agreed to keep', reject: 'Refused to keep', withdraw: 'Took back a proposal to keep' }[input.action]} ${money} on ${owner.reference} under the cancellation terms`,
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
      const rest = `${left > 0 ? ` ${formatMoney({ amount: left, currency: due.currency })} is still coming back to you.` : ''} Contact Enhakkore if you have a question.`;
      if (due.booking) {
        await notify({
          userId: due.booking.userId,
          type: 'TRIP_UPDATE',
          title: `About your refund · ${due.booking.trip.title}`,
          body: `${money} is kept under this trip’s cancellation terms.${rest}`,
          link: `/account/applications/${due.booking.reference}`,
          dedupeKey: `reduction-approved:${entry.id}`,
        }).catch(() => undefined);
      } else {
        await tellHolder(due.registration!, { line: { en: `${money} is kept under the cancellation terms of your ticket.${rest}` }, key: `reduction-approved:${entry.id}` });
      }
    } else if (input.action === 'reject' && entry.createdById) {
      await notify({ userId: entry.createdById, type: 'TRIP_UPDATE', title: `Proposal refused · ${owner.reference}`, body: `Keeping ${money} was refused: ${input.note}. It is still owed.`, link: `/admin/finance?tab=return&q=${encodeURIComponent(owner.reference)}`, dedupeKey: `reduction-refused:${entry.id}` }).catch(() => undefined);
    }
    res.json(await detail(due.id));
  }),
);
