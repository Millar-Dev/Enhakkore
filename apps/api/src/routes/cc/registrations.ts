import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  AGREED_HOW,
  AGREED_HOW_LABELS,
  PAYMENT_RECORD_METHODS,
  PAYMENT_RECORD_METHOD_LABELS,
  TICKET_CLOSED,
  TICKET_LINES,
  stillToPayLine,
  formatMoney,
  paymentEvidenceProblem,
  refundEvidenceProblem,
  toMajor,
  valueOfTickets,
} from '@enhakkore/shared';
import { ApiError, pageParams, paginated, route } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { textContains } from '../../lib/search';
import { retryOnConflict } from '../../lib/txConflict';
import { assertNotOwnMoney, assertPermission, assertRightTo } from '../../middleware/auth';
import { audit, auditRow } from '../../services/audit';
import { deletedAmong, linesWithoutNames, withoutContacts } from '../../services/deletedAccounts';
import { releaseExpiredHolds } from '../../services/eventHolds';
import { byCurrency, ledgerIncome, ledgerRefund } from '../../services/ledger';
import { notifyStaffNotPartners } from '../../services/notifications';
import { assertNotPartner, eventsSeenBy, isPartner, registrationSeenBy, registrationsSeenBy } from '../../services/partnerScope';
import { assertReferenceUnused, claimReference, claimRefundReference, paymentRefKey, refundRefKey, withReferenceGuard, withRefundReferenceGuard } from '../../services/paymentRefs';
import { MAX_MANUAL_PAYMENT } from '../../services/payments/policy';
import { addOwed, dueView, excessOf, freeMoney, owedBackNotConfirmed, takePayment, takeRefund, ticketValue, type LockedTicket, type Owed } from '../../services/refundsDue';
import { chatOpenedFor, leaveSubjectChat } from '../../services/subjectChat';
import {
  PASS_OF_TICKET,
  booksOf,
  cancelSome,
  cancelSomeProblem,
  closeTicket,
  eventIsCancelled,
  figuresOf,
  lockTicket,
  owedLine,
  passScanned,
  reducePrice,
  reductionLimit,
  reopen,
  reopenPlan,
  tellFinanceTicketOwed,
  tellHolder,
} from '../../services/ticketMoney';
import { assertMayConfirmUnpaid, paymentSchema, tellFinanceUnpaid, wholeMinorUnits } from './operations';

/**
 * Event registrations: the list, the door, and what the team does to a ticket
 * purchase and its money (repair 2, part B). Partners see and check in the
 * registrations of their own events; everything else here is the team's.
 */
export const registrationsRouter = Router();

const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const WAIT = { maxWait: 10_000, timeout: 20_000 };

/* --------------------------------- Reading -------------------------------- */

const LIST = { ticket: { select: { name: true } }, event: { select: { title: true, slug: true, startsAt: true, timezone: true, status: true, cancelledAt: true } }, refundDue: true } as const;
type Row = Prisma.EventRegistrationGetPayload<{ include: typeof LIST }>;

/** Registrations as the team sees them: the stored row, the seven figures, and what stands out. */
async function views(req: Request, rows: Row[]) {
  const [deleted, books, scanned, confirmers] = await Promise.all([
    deletedAmong(rows.map((row) => row.userId)),
    booksOf(rows),
    prisma.pass.findMany({ where: { subjectType: PASS_OF_TICKET, subjectId: { in: rows.map((row) => row.id) }, OR: [{ checkedInAt: { not: null } }, { status: 'CHECKED_IN' }] }, select: { subjectId: true } }),
    // Who confirmed a registration without payment, by name, for the read-only note on the page.
    prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.unpaidConfirmedById).filter((id): id is string => !!id))] } }, select: { id: true, name: true } }),
  ]);
  const byPass = new Set(scanned.map((pass) => pass.subjectId));
  return rows.map((full) => {
    const { refundDue, cancelReason, cancelledById, ...row } = withoutContacts(full, deleted);
    const figures = figuresOf(full);
    const shown = {
      ...row,
      figures,
      unpaidConfirmedBy: row.unpaidConfirmedById ? (confirmers.find((user) => user.id === row.unpaidConfirmedById) ?? { id: row.unpaidConfirmedById, name: 'Former staff member' }) : null,
    };
    // Partners see who is coming and what was paid, not the team's notes or the debt's own record.
    if (isPartner(req.auth)) return shown;
    const booked = books.get(row.id) ?? 0;
    return {
      ...shown,
      cancelReason,
      cancelledById,
      refundDue: refundDue ? dueView(refundDue) : null,
      /** Older hand corrections: the books and the ticket do not say the same was received. */
      booksDiffer: booked !== figures.received ? { booked, received: figures.received } : null,
      passScanned: byPass.has(row.id),
      cancelSomeProblem: cancelSomeProblem(row, byPass.has(row.id)),
    };
  });
}

registrationsRouter.get(
  '/registrations',
  route(async (req, res) => {
    assertRightTo(req, 'events.view');
    const page = pageParams(req.query as Record<string, unknown>, 50, 200);
    const eventId = str(req.query.eventId);
    // Expired unpaid holds are released before the team sees the list.
    await releaseExpiredHolds(eventId);
    const status = str(req.query.status);
    const q = str(req.query.q);
    const filters: Prisma.EventRegistrationWhereInput[] = [registrationsSeenBy(req)];
    if (eventId) filters.push({ eventId });
    if (status && status !== 'all') filters.push({ status });
    if (q) {
      const byContact = { OR: [{ name: textContains(q) }, { phone: textContains(q) }] };
      // The name and phone of a deleted account must not be found by searching for them.
      const matched = await prisma.eventRegistration.findMany({ where: { AND: [...filters, byContact, { userId: { not: null } }] }, distinct: ['userId'], select: { userId: true } });
      const gone = [...(await deletedAmong(matched.map((row) => row.userId)))];
      filters.push({ OR: [{ reference: textContains(q) }, gone.length ? { AND: [byContact, { OR: [{ userId: null }, { userId: { notIn: gone } }] }] } : byContact] });
    }
    const where = { AND: filters };
    const [items, total] = await Promise.all([
      prisma.eventRegistration.findMany({ where, include: LIST, orderBy: { createdAt: 'desc' }, skip: page.skip, take: page.take }),
      prisma.eventRegistration.count({ where }),
    ]);
    res.json(paginated(await views(req, items), total, page));
  }),
);

async function viewOf(req: Request, id: string) {
  const [view] = await views(req, [await prisma.eventRegistration.findUniqueOrThrow({ where: { id }, include: LIST })]);
  return view!;
}

/** What each action would do to this ticket now, so that staff confirm real figures. Refusals say why. */
async function options(ticket: LockedTicket, scanned: boolean) {
  const refused = (error: unknown) => {
    if (error instanceof ApiError) return { problem: error.message.replace(' Nothing has been saved.', '') };
    throw error;
  };
  const valid = ticket.validQuantity ?? ticket.quantity;
  const problem = eventIsCancelled(ticket.event) ? 'The whole event was cancelled.' : cancelSomeProblem(ticket, scanned);
  let price: { max: number } | { problem: string };
  try {
    price = eventIsCancelled(ticket.event) ? { problem: 'The whole event was cancelled.' } : { max: reductionLimit(ticket) };
  } catch (error) {
    price = refused(error);
  }
  return {
    cancelSome: problem
      ? { problem }
      : {
          choices: Array.from({ length: valid - 1 }, (_, i) => i + 1)
            .filter((quantity) => !cancelSomeProblem(ticket, scanned, quantity))
            .map((quantity) => {
              const value = valueOfTickets(ticket.totalAmount, valid, valid - quantity);
              return { quantity, left: valid - quantity, value, owed: Math.max(0, freeMoney(ticket) - value), toPay: Math.max(0, value - freeMoney(ticket)) };
            }),
        },
    priceReduction: price,
    reopen: TICKET_CLOSED.includes(ticket.status) ? await reopenPlan(prisma, ticket).catch(refused) : null,
  };
}

/** One registration in full for the team: figures, every numbered change, every payment and refund, and what can be done next. */
registrationsRouter.get(
  '/registrations/:id',
  route(async (req, res) => {
    assertRightTo(req, 'events.view');
    const row = await registrationSeenBy(req, req.params.id);
    const view = await viewOf(req, row.id);
    if (isPartner(req.auth)) {
      res.json(view);
      return;
    }
    const [adjustments, entries, lines, ticket, scanned] = await Promise.all([
      prisma.registrationAdjustment.findMany({ where: { registrationId: row.id }, orderBy: { sequence: 'asc' } }),
      prisma.refundDueEntry.findMany({ where: { refundDue: { registrationId: row.id } }, orderBy: { createdAt: 'asc' } }),
      prisma.financeTransaction.findMany({ where: { registrationId: row.id }, orderBy: { createdAt: 'asc' } }),
      prisma.eventRegistration.findUniqueOrThrow({ where: { id: row.id }, include: { refundDue: true, event: true, ticket: true } }),
      passScanned(prisma, row.id),
    ]);
    const ids = [...adjustments.map((item) => item.createdById), ...entries.flatMap((item) => [item.createdById, item.decidedById]), ...lines.flatMap((item) => [item.createdById, item.verifiedById, item.rejectedById])];
    const people = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(ids.filter((id): id is string => !!id))] } }, select: { id: true, name: true } })).map((user) => [user.id, user.name]));
    const who = (id: string | null) => (id ? (people.get(id) ?? 'Former account') : null);
    res.json({
      ...view,
      changes: adjustments.map((item) => ({ ...item, by: who(item.createdById) })),
      debtHistory: entries.map((item) => ({ id: item.id, kind: item.kind, cause: item.cause, amount: item.amount, reason: item.reason, status: item.status, createdAt: item.createdAt, by: who(item.createdById), decidedAt: item.decidedAt, decidedBy: who(item.decidedById) })),
      money: lines.map((line) => ({ id: line.id, type: line.type, amount: line.amount, currency: line.currency, method: line.paymentMethod, reference: line.reference, status: line.status, notes: line.notes, createdAt: line.createdAt, by: who(line.createdById), verifiedAt: line.verifiedAt, verifiedBy: who(line.verifiedById), rejectedAt: line.rejectedAt, rejectedBy: who(line.rejectedById), rejectReason: line.rejectReason })),
      options: await options({ ...ticket, totalAmount: ticketValue(ticket) }, scanned),
    });
  }),
);

/** Ticket sales, revenue and costs for one event. */
registrationsRouter.get(
  '/events/:id/summary',
  route(async (req, res) => {
    assertRightTo(req, 'events.view');
    const event = await prisma.event.findFirst({ where: { AND: [{ id: req.params.id }, eventsSeenBy(req)] }, include: { tickets: { orderBy: { sortOrder: 'asc' } } } });
    if (!event) throw ApiError.notFound();
    if (await releaseExpiredHolds(event.id)) event.tickets = await prisma.eventTicket.findMany({ where: { eventId: event.id }, orderBy: { sortOrder: 'asc' } });
    const registrations = await prisma.eventRegistration.findMany({ where: { eventId: event.id }, include: { refundDue: true } });
    const live = registrations.filter((row) => !TICKET_CLOSED.includes(row.status)).map((row) => ({ ...row, figures: figuresOf(row) }));
    let finance: unknown = null;
    if (!isPartner(req.auth) && (req.auth!.permissions.includes('*') || req.auth!.permissions.some((p) => p.startsWith('finance.')))) {
      const lines = await linesWithoutNames(await prisma.financeTransaction.findMany({ where: { relatedType: 'EVENT', relatedId: event.id, status: 'VERIFIED' } }));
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
    const owed = registrations.map((row) => ({ currency: row.currency, amount: figuresOf(row).owed })).filter((row) => row.amount > 0);
    res.json({
      event: { id: event.id, title: event.title, startsAt: event.startsAt, timezone: event.timezone, capacity: event.capacity, status: event.status, cancelledAt: event.cancelledAt },
      tickets: event.tickets,
      sold: live.reduce((sum, row) => sum + row.figures.validQuantity, 0),
      confirmed: live.filter((row) => row.status === 'CONFIRMED').reduce((sum, row) => sum + row.figures.validQuantity, 0),
      checkedIn: registrations.reduce((sum, row) => sum + row.checkedInCount, 0),
      // Money that pays for valid tickets: what is owed back is not revenue.
      ticketRevenue: byCurrency(live.map((row) => ({ currency: row.currency, amount: row.figures.paying }))),
      outstanding: byCurrency(live.map((row) => ({ currency: row.currency, amount: row.figures.toPay }))),
      ...(isPartner(req.auth) ? {} : { owedBack: byCurrency(owed) }),
      finance,
    });
  }),
);

/* ---------------------------------- Shared --------------------------------- */

const reasonOf = (missing: string) => z.string({ required_error: missing }).trim().min(5, `${missing} (at least 5 characters).`).max(1000);
/** The registration's `updatedAt` on the page the form was opened from. */
const version = z.string({ required_error: 'Refresh this page and open the form again.' }).datetime();
const amount = z.number({ required_error: 'Enter an amount.', invalid_type_error: 'Enter an amount.' }).positive('Enter an amount above zero.').max(1e12);
const currency = z.string({ required_error: 'Say which currency the amount is in.' }).trim().length(3);

function minorOf(input: { amount: number; currency?: string }, own: string, message?: string): number {
  if (input.currency && input.currency.toUpperCase() !== own.toUpperCase()) throw ApiError.unprocessable(`This ticket is in ${own}. Enter the amount in ${own}. Nothing has been saved.`, 'currency_mismatch');
  return wholeMinorUnits(input.amount, own, message);
}

/** A ticket someone may act on: seen by them, never a partner, never their own. */
async function mayChange(req: Request, permissions: string[], own: string) {
  for (const permission of permissions) assertPermission(req, permission);
  assertNotPartner(req);
  const row = await registrationSeenBy(req, req.params.id);
  assertNotOwnMoney(req, row.userId, own);
  return row;
}
const TEAM_ONLY = 'This is your own ticket. Ask another member of the team.';

/** The holder keeps the event chat while another of their purchases is open. */
export async function leaveEventChat(row: { eventId: string; userId: string | null }) {
  if (!row.userId || (await prisma.eventRegistration.count({ where: { eventId: row.eventId, userId: row.userId, status: { notIn: TICKET_CLOSED } } })) > 0) return;
  await leaveSubjectChat('EVENT', row.eventId, row.userId);
}
const openEventChat = (row: { eventId: string; userId: string | null }) => chatOpenedFor('EVENT', row.eventId, row.userId).catch(() => null);
const shown = (row: { currency: string }, minor: number) => formatMoney({ amount: minor, currency: row.currency });
const figuresForAudit = (ticket: LockedTicket) => ({ status: ticket.status, validQuantity: ticket.validQuantity ?? ticket.quantity, currentValue: ticket.totalAmount, owed: ticket.refundDue ? ticket.refundDue.amountDue - ticket.refundDue.amountRecorded : 0, currency: ticket.currency });

/* ------------------------------ Money coming in ----------------------------- */

const ticketPaymentSchema = paymentSchema
  .extend({ /** "This is what really arrived": the part that is not due becomes money owed back. */ confirmOwedBack: z.boolean().default(false), version: version.optional() })
  .superRefine((input, ctx) => {
    const missing = paymentEvidenceProblem(input);
    if (missing) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [missing.field], message: missing.message });
  });

/** Records a ticket payment after a person has checked that it arrived. Same rules as a trip payment. */
registrationsRouter.post(
  '/registrations/:id/payments',
  route(async (req, res) => {
    const row = await mayChange(req, ['events.edit'], 'You cannot record a payment on your own registration. Ask another member of the team.');
    const input = ticketPaymentSchema.parse(req.body);
    const minor = minorOf(input, row.currency);
    if (minor > MAX_MANUAL_PAYMENT) throw ApiError.unprocessable('That is more than can be recorded in one payment. Check the amount.', 'invalid_amount');
    const seen = { ...row, totalAmount: ticketValue(row) };
    const excess = excessOf(seen, minor);
    if (excess > 0 && !input.confirmOwedBack) throw owedBackNotConfirmed(seen, excess, { thing: 'ticket', person: 'ticket holder' });
    const date = input.date ? new Date(`${input.date.slice(0, 10)}T12:00:00Z`) : new Date();
    // P-1: ticket payments have no Payment row, so the key lives on the ledger line (also unique).
    const refKey = paymentRefKey(input.method, input.reference);
    await assertReferenceUnused(prisma, input.reference);
    const paymentId = randomUUID();
    const { owed, confirmed } = await retryOnConflict(() =>
      withReferenceGuard(() =>
        prisma.$transaction(async (tx) => {
          await claimReference(tx, input.reference);
          const ticket = await lockTicket(tx, row.id, input.version ? { version: input.version } : undefined);
          const asSeen = ticket.status === row.status && ticket.totalAmount === seen.totalAmount && ticket.amountPaid === row.amountPaid;
          // An unpaid hold that ran out, a cancellation or another payment meanwhile changes what this payment means.
          if (input.confirmOwedBack ? !asSeen : excessOf(ticket, minor) > 0) {
            if (TICKET_CLOSED.includes(ticket.status) && !TICKET_CLOSED.includes(row.status)) throw new ApiError(409, 'This registration was cancelled meanwhile (for example, its unpaid hold expired). Refresh to see it.', 'registration_closed');
            throw new ApiError(409, 'This ticket changed at the same moment, and this payment would now pay more than is due. Nothing has been saved. Refresh and check the balance.', 'payment_conflict');
          }
          const back = await takePayment(tx, ticket, { amount: minor, confirmed: input.confirmOwedBack, sourceKey: `payment:${paymentId}`, actorId: req.auth!.id });
          const covers = input.confirmWhenPaid && ticket.status === 'PENDING_PAYMENT' && freeMoney(ticket) >= ticket.totalAmount;
          await tx.eventRegistration.update({ where: { id: row.id }, data: { paymentReference: input.reference || row.paymentReference, ...(covers ? { status: 'CONFIRMED' } : {}) } });
          await ledgerIncome(tx, {
            amount: minor,
            currency: row.currency,
            division: 'EVENTS',
            category: 'TICKET_SALES',
            relatedType: 'EVENT',
            relatedId: row.eventId,
            relatedLabel: row.event.title,
            paymentMethod: input.method,
            reference: input.reference,
            counterparty: row.name,
            date,
            registrationId: row.id,
            refKey,
            actorId: req.auth!.id,
            notes: [`Registration ${row.reference}`, input.note ? `Note: ${input.note}` : ''].filter(Boolean).join('\n'),
          });
          await tx.auditLog.create({
            data: auditRow(req, {
              action: 'finance',
              entityType: 'registrations',
              entityId: row.id,
              summary: `Recorded payment of ${input.amount} ${row.currency} on ${row.reference}${back ? `, ${shown(row, back.amount)} of it owed back` : ''}`,
              after: { amount: minor, currency: row.currency, method: input.method, reference: input.reference || null, note: input.note ?? null, ...(back ? { owedBack: back.amount, cause: back.cause, confirmedByStaff: true } : {}) },
              sensitive: true,
            }),
          });
          return { owed: back, confirmed: covers };
        }, WAIT),
      ),
    );
    // Payment confirmed: the attendee's event chat opens.
    if (confirmed) await openEventChat(row);
    await tellHolder(row, {
      line: { en: confirmed ? 'Your payment has been checked and your place is confirmed.' : TICKET_CLOSED.includes(row.status) ? 'A payment reached us after this ticket was closed.' : 'We have recorded a payment towards your ticket.' },
      owed,
      key: `ticket-payment:${paymentId}`,
      type: confirmed ? 'BOOKING_CONFIRMED' : 'PAYMENT_CONFIRMED',
    });
    await tellFinanceTicketOwed(owed, row.reference);
    res.json(await viewOf(req, row.id));
  }),
);

/* ----------------------------- Confirm or close ----------------------------- */

const statusSchema = z.object({ status: z.enum(['CONFIRMED', 'CANCELLED']), reason: z.string().trim().max(500).optional(), version: version.optional() });

/**
 * Confirms an open registration by hand, or closes the whole purchase. A closed
 * one is opened again only by its own action (/reopen), with the holder's
 * agreement: never by setting its status.
 */
registrationsRouter.post(
  '/registrations/:id/status',
  route(async (req, res) => {
    assertPermission(req, 'events.edit');
    assertNotPartner(req);
    const row = await registrationSeenBy(req, req.params.id);
    const input = statusSchema.parse(req.body);
    const asShown = input.version ? { version: input.version } : undefined;
    // Confirming lets the person in without paying, and closing creates a debt: never one's own.
    assertNotOwnMoney(req, row.userId, input.status === 'CONFIRMED' ? 'You cannot confirm your own registration. Ask another member of the team.' : 'You cannot cancel your own ticket here. Ask another member of the team.');

    if (input.status === 'CANCELLED') {
      if (TICKET_CLOSED.includes(row.status)) {
        res.json(await viewOf(req, row.id));
        return;
      }
      const wholeEvent = eventIsCancelled(row.event);
      const owed = await retryOnConflict(() =>
        prisma.$transaction(async (tx) => {
          const ticket = await lockTicket(tx, row.id, asShown);
          if (TICKET_CLOSED.includes(ticket.status)) return null;
          if (ticket.amountPaid > 0 && (input.reason?.length ?? 0) < 5) throw new ApiError(422, 'Say why it is cancelled (at least 5 characters).', 'validation_error', { reason: 'Say why it is cancelled (at least 5 characters).' });
          const before = figuresForAudit(ticket);
          const back = await closeTicket(tx, ticket, { cause: wholeEvent ? 'EVENT_CANCELLED' : 'TICKET_CANCELLED', reason: input.reason || null, actorId: req.auth!.id });
          await tx.auditLog.create({
            data: auditRow(req, { action: 'status', entityType: 'registrations', entityId: row.id, summary: `Registration ${row.reference} → CANCELLED${input.reason ? ` (${input.reason})` : ''}`, before, after: { ...figuresForAudit(ticket), reason: input.reason ?? null, ...(back ? { owedBack: back.amount } : {}) }, sensitive: back !== null }),
          });
          return { back };
        }, WAIT),
      );
      if (owed) {
        await leaveEventChat(row);
        await tellHolder(row, { line: wholeEvent ? TICKET_LINES.eventCancelled : TICKET_LINES.cancelled, owed: owed.back, key: wholeEvent ? `event-cancelled:${row.id}` : `ticket-closed:${owed.back?.entryId ?? randomUUID()}` });
        await tellFinanceTicketOwed(owed.back, row.reference);
      }
      res.json(await viewOf(req, row.id));
      return;
    }

    if (row.status === 'REFUNDED') throw ApiError.unprocessable('This registration was refunded. Ask the person to register again.', 'invalid_transition');
    if (row.status === 'CANCELLED') throw ApiError.unprocessable('This ticket is closed. Use “Open again”, which records that the ticket holder agreed and what happens to their money.', 'reopen_required');
    if (eventIsCancelled(row.event)) throw ApiError.unprocessable('The whole event was cancelled, so its tickets cannot be confirmed.', 'event_cancelled');
    const unpaid = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        const ticket = await lockTicket(tx, row.id, asShown);
        if (ticket.status === 'CONFIRMED') return null;
        if (ticket.status !== 'PENDING_PAYMENT') throw new ApiError(409, 'This registration was cancelled meanwhile (for example, its unpaid hold expired). Refresh to see it.', 'registration_closed');
        // P-3: with nothing recorded covering what is due, it needs bookings.confirm_unpaid and a reason,
        // kept in the same write as the confirmation.
        const toPay = ticket.totalAmount - freeMoney(ticket);
        const reason = toPay > 0 ? assertMayConfirmUnpaid(req, input.reason) : null;
        await tx.eventRegistration.update({ where: { id: row.id }, data: { status: 'CONFIRMED', ...(reason ? { unpaidConfirmReason: reason, unpaidConfirmedById: req.auth!.id, unpaidConfirmedAt: new Date() } : {}) } });
        return { reason, due: ticket.totalAmount, amountPaid: ticket.amountPaid };
      }, WAIT),
    );
    if (unpaid) await openEventChat(row);
    await audit(req, {
      action: 'status',
      entityType: 'registrations',
      entityId: row.id,
      summary: `Registration ${row.reference} → CONFIRMED${unpaid?.reason ? ' WITHOUT PAYMENT' : ''}${input.reason ? ` (${input.reason})` : ''}`,
      ...(unpaid?.reason ? { before: { status: row.status, amountPaid: unpaid.amountPaid, due: unpaid.due }, after: { status: 'CONFIRMED', reason: unpaid.reason, confirmedWithoutPayment: true }, sensitive: true } : {}),
    });
    if (unpaid?.reason) {
      await tellFinanceUnpaid({
        reference: row.reference,
        what: row.event.title,
        actor: req.auth!.name,
        reason: unpaid.reason,
        due: `${toMajor(unpaid.due, row.currency)} ${row.currency} due`,
        link: `/admin/registrations?eventId=${row.eventId}`,
      });
    }
    res.json(await viewOf(req, row.id));
  }),
);

/* ------------------------------ Cancelling some ----------------------------- */

const cancelSomeSchema = z.object({
  quantity: z.number({ required_error: 'Choose how many tickets to cancel.' }).int().min(1, 'Choose how many tickets to cancel.').max(1000),
  /** What the remaining tickets will cost, in minor units, as the confirmation showed it. */
  value: z.number({ required_error: 'Refresh this page and open the form again.' }).int().min(0),
  reason: reasonOf('Say why these tickets are cancelled'),
  version,
});

registrationsRouter.post(
  '/registrations/:id/cancel-tickets',
  route(async (req, res) => {
    const row = await mayChange(req, ['events.edit'], TEAM_ONLY);
    const input = cancelSomeSchema.parse(req.body);
    const done = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        const ticket = await lockTicket(tx, row.id, input);
        const before = figuresForAudit(ticket);
        const change = await cancelSome(tx, ticket, { ...input, actorId: req.auth!.id });
        await tx.auditLog.create({
          data: auditRow(req, { action: 'finance', entityType: 'registrations', entityId: row.id, summary: `Cancelled ${input.quantity} of ${before.validQuantity} valid tickets on ${row.reference}: ${input.reason}`, before, after: { ...figuresForAudit(ticket), reason: input.reason, ...(change.owed ? { owedBack: change.owed.amount } : {}) }, sensitive: true }),
        });
        return { ...change, left: before.validQuantity - input.quantity };
      }, WAIT),
    );
    if (done.confirmed) await openEventChat(row);
    await tellHolder(row, {
      line: { en: `${input.quantity} of your tickets ${input.quantity === 1 ? 'was' : 'were'} cancelled. ${done.left} ${done.left === 1 ? 'is' : 'are'} still valid.` },
      owed: done.owed,
      key: `tickets-cancelled:${row.id}:${input.version}`,
    });
    await tellFinanceTicketOwed(done.owed, row.reference);
    res.json(await viewOf(req, row.id));
  }),
);

/* ------------------------------ Price reduction ----------------------------- */

const reductionSchema = z.object({ amount, currency, reason: reasonOf('Say why the price is reduced'), version });

registrationsRouter.post(
  '/registrations/:id/price-reduction',
  route(async (req, res) => {
    const row = await mayChange(req, ['events.view', 'finance.create'], TEAM_ONLY);
    const input = reductionSchema.parse(req.body);
    const minor = minorOf(input, row.currency, 'Enter the amount to the smallest unit of the currency.');
    const { owed, value } = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        const ticket = await lockTicket(tx, row.id, input);
        const before = figuresForAudit(ticket);
        const back = await reducePrice(tx, ticket, { amount: minor, reason: input.reason, actorId: req.auth!.id });
        await tx.auditLog.create({
          data: auditRow(req, { action: 'finance', entityType: 'registrations', entityId: row.id, summary: `Reduced the price of ${row.reference} by ${shown(row, minor)}: ${input.reason}`, before, after: { ...figuresForAudit(ticket), reason: input.reason, owedBack: minor }, sensitive: true }),
        });
        return { owed: back, value: ticket.totalAmount };
      }, WAIT),
    );
    await tellHolder(row, { line: { en: `The price of your tickets was reduced to ${shown(row, value)}. They are all still valid.`, sw: TICKET_LINES.priceReduced.sw }, owed, key: `price-reduced:${owed.entryId}` });
    await tellFinanceTicketOwed(owed, row.reference);
    res.json(await viewOf(req, row.id));
  }),
);

/* --------------------------------- Reopening -------------------------------- */

const reopenSchema = z.object({
  reason: reasonOf('Say why the ticket is opened again'),
  agreedHow: z.enum(AGREED_HOW, { errorMap: () => ({ message: 'Choose how the ticket holder agreed.' }) }),
  agreedOn: z.string({ required_error: 'Choose the day the ticket holder agreed.' }).regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the day the ticket holder agreed.'),
  agreementNote: reasonOf('Write what the ticket holder agreed to'),
  /** The money that pays for the tickets again, in minor units, as shown to staff and agreed by the holder. */
  uses: z.number({ required_error: 'Refresh this page and open the form again.' }).int().min(0),
  version,
});

registrationsRouter.post(
  '/registrations/:id/reopen',
  route(async (req, res) => {
    const row = await mayChange(req, ['events.edit'], TEAM_ONLY);
    const input = reopenSchema.parse(req.body);
    const agreedOn = new Date(`${input.agreedOn}T12:00:00Z`);
    if (Number.isNaN(agreedOn.getTime()) || agreedOn.getTime() > Date.now() + 86_400_000) throw new ApiError(422, 'That day has not come yet.', 'validation_error', { agreedOn: 'That day has not come yet.' });
    const done = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        // Same order as a new registration: the event first, so its limits cannot be raced.
        await tx.event.updateMany({ where: { id: row.eventId }, data: { updatedAt: new Date() } });
        const ticket = await lockTicket(tx, row.id, input);
        const before = figuresForAudit(ticket);
        const change = await reopen(tx, ticket, { ...input, agreedOn, actorId: req.auth!.id });
        await tx.auditLog.create({
          data: auditRow(req, {
            action: 'finance',
            entityType: 'registrations',
            entityId: row.id,
            summary: `Opened ${row.reference} again, using ${shown(row, input.uses)} the holder agreed to: ${input.reason}`,
            before,
            after: { ...figuresForAudit(ticket), reason: input.reason, agreedHow: AGREED_HOW_LABELS[input.agreedHow], agreedOn: input.agreedOn, agreementNote: input.agreementNote, used: input.uses, ofItKeptEarlier: change.plan.keptBack, stillToPay: change.plan.toPay },
            sensitive: true,
          }),
        });
        return change;
      }, WAIT),
    );
    if (done.confirmed) await openEventChat(row);
    const { plan } = done;
    await tellHolder(row, {
      line: plan.uses > 0 ? TICKET_LINES.reopenedUsed : { en: 'Your ticket is open again.' },
      extra: [
        ...(plan.toPay > 0 ? [{ en: stillToPayLine(shown(row, plan.toPay)), sw: stillToPayLine(shown(row, plan.toPay), 'sw') }] : []),
        ...(plan.staysOwed > 0 ? [{ en: `${shown(row, plan.staysOwed)} is still owed back to you.`, sw: owedLine({ amount: plan.staysOwed, currency: row.currency }, 'sw').trim() }] : []),
      ],
      key: `ticket-reopened:${row.id}:${input.version}`,
    });
    if (input.uses > 0) {
      await tellFinanceUsed(row, input, plan.staysOwed);
    }
    res.json(await viewOf(req, row.id));
  }),
);

async function tellFinanceUsed(row: { id: string; reference: string; currency: string }, input: { uses: number; version: string }, left: number) {
  await notifyStaffNotPartners('finance.view', {
    type: 'TRIP_UPDATE',
    title: `Ticket opened again · ${row.reference}`,
    body: `${shown(row, input.uses)} that was to be returned now pays for this ticket, as its holder agreed.${left > 0 ? ` ${shown(row, left)} is still to be returned.` : ' Do not send it.'}`,
    link: `/admin/finance?tab=return&view=resolved&q=${encodeURIComponent(row.reference)}`,
    dedupeKey: `ticket-reopened:${row.id}:${input.version}`,
  }).catch(() => undefined);
}

/* ------------------------------ Money going out ----------------------------- */

const refundSchema = z
  .object({
    amount: z.number({ required_error: 'Enter the amount you sent back.', invalid_type_error: 'Enter the amount you sent back.' }).positive('Enter an amount above zero.').max(1e12),
    currency,
    method: z.enum(PAYMENT_RECORD_METHODS, { errorMap: () => ({ message: 'Choose how the money was sent back.' }) }),
    /** The outgoing transaction's own reference: bank, mobile money and card. */
    reference: z.string().trim().max(120).optional(),
    /** How it was handed over: cash and anything else. */
    note: z.string().trim().max(1000).optional(),
    reason: z.string({ required_error: 'Say why the money was given back.' }).trim().min(3, 'Say why the money was given back.').max(1000),
    version,
  })
  .superRefine((input, ctx) => {
    const missing = refundEvidenceProblem(input);
    if (missing) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [missing.field], message: missing.message });
  });

/**
 * Records money already sent back on a ticket. It only ever pays what is owed:
 * the tickets and their price do not change here. PENDING until someone else
 * has checked it.
 */
registrationsRouter.post(
  '/registrations/:id/refund',
  route(async (req, res) => {
    const row = await mayChange(req, ['events.view', 'finance.create'], 'You cannot refund your own ticket. Ask another member of the team.');
    const input = refundSchema.parse(req.body);
    const minor = minorOf(input, row.currency, 'Enter the amount given back, to the smallest unit of the currency.');
    // Known before the transaction, so that a commit whose answer was lost can be told from one that failed.
    const ledgerId = randomUUID();
    try {
      await retryOnConflict(() =>
        withRefundReferenceGuard(() =>
          prisma.$transaction(async (tx) => {
            await claimRefundReference(tx, input.reference);
            const ticket = await lockTicket(tx, row.id, input);
            const held = ticket.amountPaid;
            const paid = await takeRefund(tx, ticket, { amount: minor, reason: input.reason, sourceKey: `refund:${ledgerId}`, actorId: req.auth!.id });
            await ledgerRefund(tx, {
              id: ledgerId,
              amount: minor,
              currency: row.currency,
              division: 'EVENTS',
              relatedType: 'EVENT',
              relatedId: row.eventId,
              relatedLabel: row.event.title,
              counterparty: row.name,
              paymentMethod: input.method,
              reference: input.reference || null,
              refKey: refundRefKey(input.reference),
              registrationId: row.id,
              refundDueId: paid.refundDueId,
              actorId: req.auth!.id,
              notes: [`Registration ${row.reference}`, `Reason: ${input.reason}`, input.note ? `Note: ${input.note}` : ''].filter(Boolean).join('\n'),
            });
            await tx.auditLog.create({
              data: auditRow(req, {
                action: 'finance',
                entityType: 'registrations',
                entityId: row.id,
                summary: `Recorded a refund of ${shown(row, minor)} on ${row.reference} (${PAYMENT_RECORD_METHOD_LABELS[input.method]}), waiting for a second person’s check`,
                before: { held },
                after: { held: held - minor, amount: minor, currency: row.currency, method: input.method, reference: input.reference || null, note: input.note || null, reason: input.reason, ledgerId, ledgerStatus: 'PENDING', refundDueId: paid.refundDueId },
                sensitive: true,
              }),
            });
          }, WAIT),
        ),
      );
    } catch (error) {
      const saved = await prisma.financeTransaction.findUnique({ where: { id: ledgerId }, select: { id: true } }).catch(() => null);
      if (!saved) throw error;
    }
    res.json(await viewOf(req, row.id));
  }),
);

const oweSchema = z.object({ amount, currency, reason: z.string({ required_error: 'Say why this is owed.' }).trim().min(10, 'Say why this is owed (at least 10 characters).').max(1000), version });

/** Money still held on a closed ticket from before debts were recorded, or kept earlier: from now on it is owed. */
registrationsRouter.post(
  '/registrations/:id/owe',
  route(async (req, res) => {
    const row = await mayChange(req, ['events.view', 'finance.create'], TEAM_ONLY);
    const input = oweSchema.parse(req.body);
    const minor = minorOf(input, row.currency, 'Enter the amount to the smallest unit of the currency.');
    const owed: Owed = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        const ticket = await lockTicket(tx, row.id, input);
        if (!TICKET_CLOSED.includes(ticket.status)) throw ApiError.unprocessable('This ticket is still open. Cancel tickets or record a price reduction: what is owed then follows by itself.', 'registration_open');
        const added = (await addOwed(tx, ticket, { amount: minor, cause: 'OTHER', reason: input.reason, sourceKey: `by-hand:${row.id}:${input.version}`, actorId: req.auth!.id }))!;
        await tx.auditLog.create({
          data: auditRow(req, { action: 'finance', entityType: 'registrations', entityId: row.id, summary: `Added ${shown(row, minor)} owed back on ${row.reference}: ${input.reason}`, after: { refundDueId: added.id, amount: minor, currency: row.currency, reason: input.reason }, sensitive: true }),
        });
        return added;
      }, WAIT),
    );
    await tellFinanceTicketOwed(owed, row.reference);
    res.status(201).json(await viewOf(req, row.id));
  }),
);

/* ---------------------------------- The door -------------------------------- */

/** Door check-in, by reference. Lets in up to the number of tickets that are valid now. */
registrationsRouter.post(
  '/registrations/check-in',
  route(async (req, res) => {
    // A partner may let people in at the events assigned to them now, and nowhere else.
    assertRightTo(req, 'events.edit');
    const { reference, count, eventId } = z
      .object({ reference: z.string().trim().min(4).max(40), count: z.number().int().min(1).max(50).default(1), eventId: z.string().optional() })
      .parse(req.body);
    const row = await prisma.eventRegistration.findFirst({ where: { AND: [{ reference: reference.toUpperCase() }, registrationsSeenBy(req, 'events.edit'), eventId ? { eventId } : {}] }, select: { id: true, reference: true } });
    if (!row) throw ApiError.notFound('No registration with that reference for this event.');
    await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        // Locked, so a cancellation at the same moment is either seen here or sees this person inside.
        const ticket = await lockTicket(tx, row.id);
        if (ticket.status !== 'CONFIRMED') {
          throw ApiError.unprocessable(ticket.status === 'PENDING_PAYMENT' ? 'Payment has not been verified for this registration yet.' : 'This registration was cancelled.');
        }
        const valid = ticket.validQuantity ?? ticket.quantity;
        if (ticket.checkedInCount + count > valid) throw ApiError.unprocessable(`Already checked in ${ticket.checkedInCount} of ${valid}.`);
        await tx.eventRegistration.update({ where: { id: row.id }, data: { checkedInCount: { increment: count }, checkedInAt: ticket.checkedInAt ?? new Date() } });
      }, WAIT),
    );
    await audit(req, { action: 'update', entityType: 'registrations', entityId: row.id, summary: `Checked in ${count} on ${row.reference}` });
    res.json(await viewOf(req, row.id));
  }),
);
