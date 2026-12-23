import { Router, type Request } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { TICKET_CLOSED, TICKET_LINES, formatMoney } from '@enhakkore/shared';
import { ApiError, route } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { retryOnConflict } from '../../lib/txConflict';
import { assertPermission } from '../../middleware/auth';
import { auditRow } from '../../services/audit';
import { deletedAmong, withoutContacts } from '../../services/deletedAccounts';
import { releaseExpiredHolds } from '../../services/eventHolds';
import { byCurrency } from '../../services/ledger';
import { notifyStaffNotPartners } from '../../services/notifications';
import { assertNotPartner } from '../../services/partnerScope';
import { freeMoney, ticketValue } from '../../services/refundsDue';
import { closeTicket, eventIsCancelled, eventIsOver, figuresOf, lockTicket, refuseOpenProposals, releaseKept, tellHolder } from '../../services/ticketMoney';
import { leaveEventChat } from './registrations';

/**
 * Cancelling a whole event (repair 2, part B). The event is closed first, then
 * each ticket in a transaction of its own, with everything held for it owed
 * back: nothing may be kept. The same action finishes one that was interrupted.
 * What is shown is worked out from the tickets each time, so it stays true.
 */
export const eventCancellationRouter = Router();

type Db = Prisma.TransactionClient | typeof prisma;
const WAIT = { maxWait: 10_000, timeout: 20_000 };

async function eventAndTickets(id: string, db: Db = prisma) {
  const event = await db.event.findUnique({ where: { id } });
  if (!event) throw ApiError.notFound('That event does not exist.');
  const tickets = await db.eventRegistration.findMany({ where: { eventId: id }, include: { refundDue: { include: { entries: { where: { OR: [{ cause: 'EVENT_CANCELLED' }, { kind: 'REDUCTION', status: 'PROPOSED' }] }, select: { cause: true } } } } }, orderBy: { createdAt: 'asc' } });
  return { event, tickets };
}
type Ticket = Awaited<ReturnType<typeof eventAndTickets>>['tickets'][number];

const isOpen = (ticket: Ticket) => !TICKET_CLOSED.includes(ticket.status);
/** Money held on it that is not owed back yet: what cancelling the event makes owed, kept money included. */
const stillHeld = (ticket: Ticket) => Math.max(0, freeMoney(ticket)) + (ticket.refundDue?.amountRetained ?? 0);
/** Someone asked to keep part of it, and nobody has decided: with the event cancelled it can only be refused. */
const asksToKeep = (ticket: Ticket) => !!ticket.refundDue?.entries.some((entry) => entry.cause !== 'EVENT_CANCELLED');
const unfinished = (ticket: Ticket) => isOpen(ticket) || stillHeld(ticket) > 0 || asksToKeep(ticket);
const ticketsOf = (rows: Ticket[]) => rows.filter(isOpen).reduce((sum, ticket) => sum + figuresOf(ticket).validQuantity, 0);
const per = (rows: Ticket[], amount: (ticket: Ticket) => number) => byCurrency(rows.map((ticket) => ({ currency: ticket.currency, amount: amount(ticket) })).filter((row) => row.amount > 0));

/** The full effect before, and the permanent report after. */
async function report(id: string) {
  const { event, tickets } = await eventAndTickets(id);
  const deleted = await deletedAmong(tickets.map((ticket) => ticket.userId));
  const cancelled = eventIsCancelled(event);
  const left = tickets.filter(unfinished);
  const rows = tickets.map((ticket) => {
    const { id: ticketId, reference, name, phone, accountDeleted, userId } = withoutContacts(ticket, deleted);
    const figures = figuresOf(ticket);
    return {
      id: ticketId, reference, name, accountDeleted, currency: ticket.currency, status: ticket.status, figures,
      /** The team has to reach these people itself: they get no notice. */
      guest: userId === null, phone: userId === null ? phone : null,
      checkedIn: ticket.checkedInCount,
      /** Let in without any payment on record: it may have been paid in a way nobody wrote down. */
      confirmedUnpaid: ticket.amountDue > 0 && figures.received === 0 && (ticket.status === 'CONFIRMED' || ticket.unpaidConfirmedAt !== null),
      closed: !isOpen(ticket),
      done: !unfinished(ticket),
    };
  });
  const outstanding = tickets.some((ticket) => ticket.refundDue && ticket.refundDue.amountDue > ticket.refundDue.amountVerified);
  return {
    event: { id: event.id, title: event.title, startsAt: event.startsAt, timezone: event.timezone, status: event.status, cancelledAt: event.cancelledAt, reason: event.cancelReason },
    over: eventIsOver(event),
    cancelled,
    /** What the next press of the button does. */
    remaining: { purchases: left.filter(isOpen).length, tickets: ticketsOf(left), records: left.length, willBeOwed: per(left, stillHeld), ofItKept: per(left, (ticket) => ticket.refundDue?.amountRetained ?? 0) },
    state: !cancelled ? 'NOT_CANCELLED' : left.length > 0 ? 'NOT_FINISHED' : outstanding ? 'MONEY_OUTSTANDING' : 'FINISHED',
    totals: {
      received: per(tickets, (ticket) => figuresOf(ticket).received),
      returned: per(tickets, (ticket) => figuresOf(ticket).returned),
      checking: per(tickets, (ticket) => figuresOf(ticket).checking),
      owed: per(tickets, (ticket) => figuresOf(ticket).owed),
    },
    rows,
  };
}

eventCancellationRouter.get(
  '/events/:id/cancellation',
  route(async (req, res) => {
    assertPermission(req, 'events.view');
    assertNotPartner(req);
    await releaseExpiredHolds(req.params.id);
    res.json(await report(req.params.id));
  }),
);

const cancelSchema = z.object({
  /** Ticket holders read it. Not asked again when an interrupted cancellation is finished. */
  reason: z.string().trim().max(500).optional(),
  /** The number of valid tickets, typed by the person who confirms. */
  tickets: z.number({ required_error: 'Type the number of tickets that will be cancelled.', invalid_type_error: 'Type the number of tickets that will be cancelled.' }).int().min(0),
});

eventCancellationRouter.post(
  '/events/:id/cancel',
  route(async (req, res) => {
    assertPermission(req, 'events.edit');
    assertPermission(req, 'events.publish');
    assertNotPartner(req);
    const input = cancelSchema.parse(req.body);
    await releaseExpiredHolds(req.params.id);

    // Closed first: from here nobody can register (a registration checks this under the same lock).
    const reason = await retryOnConflict(() =>
      prisma.$transaction(async (tx) => {
        await tx.event.updateMany({ where: { id: req.params.id }, data: { updatedAt: new Date() } });
        const { event, tickets } = await eventAndTickets(req.params.id, tx);
        const again = event.cancelledAt !== null;
        const why = again ? event.cancelReason! : (input.reason ?? '');
        if (why.length < 10) throw new ApiError(422, 'Say why it is cancelled (at least 10 characters). Ticket holders will read it.', 'validation_error', { reason: 'Say why it is cancelled (at least 10 characters). Ticket holders will read it.' });
        if (eventIsOver(event) && !eventIsCancelled(event)) throw ApiError.unprocessable('This event has already taken place, so it cannot be cancelled. Money can still be given back on each ticket.', 'event_over');
        const valid = ticketsOf(tickets);
        if (valid !== input.tickets) throw new ApiError(409, `This event now has ${valid} valid ticket${valid === 1 ? '' : 's'}, not ${input.tickets}. Nothing has been changed. Check it again, then confirm.`, 'event_changed');
        if (again) return why;
        await tx.event.update({ where: { id: event.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: req.auth!.id, cancelReason: why } });
        await tx.auditLog.create({
          data: auditRow(req, { action: 'status', entityType: 'events', entityId: event.id, summary: `Cancelled the event “${event.title}”: ${why}`, before: { status: event.status, tickets: valid, willBeOwed: per(tickets.filter(unfinished), stillHeld) }, after: { status: 'CANCELLED', reason: why }, sensitive: true }),
        });
        return why;
      }, WAIT),
    );

    const owed: { currency: string; amount: number }[] = [];
    const failed: string[] = [];
    const { event, tickets } = await eventAndTickets(req.params.id);
    for (const row of tickets.filter(unfinished)) {
      try {
        const back = await retryOnConflict(() => closeOne(req, row.id, reason));
        if (back) owed.push({ currency: back.currency, amount: back.amount });
        await leaveEventChat(row);
      } catch (error) {
        console.error(`[events] ${row.reference} was not cancelled with its event:`, error instanceof Error ? error.name : 'error');
        failed.push(row.reference);
      }
    }

    // Everyone this cancellation touched is told once, also when an earlier press closed the ticket but stopped before telling them.
    const fresh = await eventAndTickets(req.params.id);
    for (const ticket of fresh.tickets) {
      const closedByThis = !isOpen(ticket) && ticket.cancelledAt !== null && ticket.cancelledAt >= fresh.event.cancelledAt!;
      if (!closedByThis && !ticket.refundDue?.entries.some((entry) => entry.cause === 'EVENT_CANCELLED')) continue;
      await tellHolder({ userId: ticket.userId, event }, { line: TICKET_LINES.eventCancelled, extra: [{ en: reason }], owed: { amount: figuresOf(ticket).owed, currency: ticket.currency }, key: `event-cancelled:${ticket.id}` });
    }
    const amounts = Object.entries(byCurrency(owed)).map(([currency, amount]) => formatMoney({ amount, currency }));
    if (amounts.length > 0) {
      await notifyStaffNotPartners('finance.view', { type: 'TRIP_UPDATE', title: `Event cancelled · ${event.title}`, body: `${amounts.join(' and ')} is owed back on ${owed.length} ticket purchase${owed.length === 1 ? '' : 's'}. Nothing may be kept.`, link: '/admin/finance?tab=return&kind=ticket' }).catch(() => undefined);
    }
    res.json({ ...(await report(req.params.id)), failed });
  }),
);

async function closeOne(req: Request, id: string, reason: string) {
  return prisma.$transaction(async (tx) => {
    const ticket = await lockTicket(tx, id);
    const before = { status: ticket.status, kept: ticket.refundDue?.amountRetained ?? 0 };
    const refused = await refuseOpenProposals(tx, ticket, req.auth!.id);
    const input = { reason, actorId: req.auth!.id };
    const open = !TICKET_CLOSED.includes(ticket.status);
    const back = open ? await closeTicket(tx, ticket, { ...input, cause: 'EVENT_CANCELLED' }) : await releaseKept(tx, ticket, input);
    if (open || back || refused) {
      await tx.auditLog.create({
        data: auditRow(req, { action: 'status', entityType: 'registrations', entityId: id, summary: `${open ? 'Cancelled' : 'Released the money of'} ${ticket.reference} because its event was cancelled`, before, after: { status: ticket.status, currentValue: ticketValue(ticket), reason, ...(refused ? { refusedRequestsToKeepMoney: refused } : {}), ...(back ? { owedBack: back.amount, currency: back.currency } : {}) }, sensitive: back !== null }),
      });
    }
    return back;
  }, WAIT);
}
