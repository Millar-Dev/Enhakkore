import type { Prisma } from '@prisma/client';
import { EVENT_PUBLIC_STATUSES, TICKET_CLOSED } from '@enhakkore/shared';
import { prisma } from '../lib/prisma';
import { DELETED_HOLDER } from './deletedAccounts';
import { CLOSED_UNTRAVELLED, OPEN_STATUSES } from './refundsDue';
import { eventIsCancelled, eventIsOver, figuresOf } from './ticketMoney';

/**
 * Older trip bookings and ticket purchases that a person has to look at,
 * because they may still owe money back and nothing says so. It only reads:
 * being listed changes nothing, and nothing here is ever put right by itself.
 */
type Db = Prisma.TransactionClient | typeof prisma;

/** In the order they are worked through. */
export const REVIEW_GROUPS = ['HELD_CLOSED', 'EVENT_GONE', 'PARTLY_REFUNDED', 'ACCOUNT_DELETED', 'NO_PROOF'] as const;
export type ReviewGroup = (typeof REVIEW_GROUPS)[number];

export interface ReviewItem {
  kind: 'trip' | 'ticket';
  id: string;
  reference: string;
  group: ReviewGroup;
  title: string;
  /** Never the person's own details: "Account deleted" for a deleted account. */
  who: string;
  accountDeleted: boolean;
  userId: string | null;
  status: string;
  currency: string;
  /** Money held for it now. */
  held: number;
  /** Older refund lines somebody typed in the books: a hint only, never linked or changed. */
  recordedAsReturned: number;
  date: Date;
  version: Date;
  link: string;
  /** Everything the check was based on: if any of it changes, the check no longer counts. */
  figures: string;
}

const BOOKING = { user: { select: { name: true, status: true, isDemo: true } }, trip: { select: { title: true, isDemo: true } }, departure: { select: { endDate: true } }, refundDue: true, payments: { where: { status: 'SUCCEEDED', simulated: false }, select: { amount: true } } } as const;
const TICKET = { event: true, refundDue: true } as const;
type Booking = Prisma.BookingGetPayload<{ include: typeof BOOKING }>;
type Ticket = Prisma.EventRegistrationGetPayload<{ include: typeof TICKET }>;
type Line = { bookingId: string | null; registrationId: string | null; amount: number; status: string; reference: string | null; notes: string | null };

const debt = (due: { amountDue: number; amountRecorded: number; amountVerified: number; amountRetained: number } | null) => (due ? [due.amountDue, due.amountRecorded, due.amountVerified, due.amountRetained] : null);
/** Every refund recorded since proof became required has a reference, or a note after "Note:". */
const hasProof = (line: Line) => !!line.reference || !!line.notes?.includes('Note: ');

/** Closed records without a debt: what makes someone look at them. */
function closedGroup(row: { status: string; held: number }, lines: Line[]): ReviewGroup | null {
  if (row.held > 0) return lines.length > 0 ? 'PARTLY_REFUNDED' : 'HELD_CLOSED';
  const saysReturned = row.status === 'REFUNDED' || lines.length > 0;
  return saysReturned && !lines.some(hasProof) ? 'NO_PROOF' : null;
}

function ofBooking(booking: Booking, lines: Line[]): ReviewItem | null {
  if (booking.trip.isDemo || booking.user.isDemo) return null;
  const deleted = booking.user.status === 'DELETED';
  // Checkout keeps no running total: count what its real payments still hold.
  const held = booking.channel === 'CHECKOUT' && booking.amountPaid === 0 && booking.status !== 'REFUNDED' ? booking.payments.reduce((sum, payment) => sum + payment.amount, 0) : booking.amountPaid;
  let group: ReviewGroup | null = null;
  if (CLOSED_UNTRAVELLED.includes(booking.status)) group = booking.refundDue ? null : closedGroup({ status: booking.status, held }, lines);
  else if (deleted && held > 0 && OPEN_STATUSES.includes(booking.status) && booking.departure.endDate.getTime() > Date.now()) group = 'ACCOUNT_DELETED';
  if (!group) return null;
  const refunded = lines.reduce((sum, line) => sum + line.amount, 0);
  return {
    kind: 'trip', id: booking.id, reference: booking.reference, group, title: booking.trip.title, who: deleted ? DELETED_HOLDER : booking.user.name, accountDeleted: deleted, userId: booking.userId,
    status: booking.status, currency: booking.currency, held, recordedAsReturned: refunded, date: booking.createdAt, version: booking.updatedAt,
    link: `/admin/applications?q=${encodeURIComponent(booking.reference)}`,
    figures: JSON.stringify([group, booking.status, booking.totalAmount, held, refunded, debt(booking.refundDue)]),
  };
}

function ofTicket(ticket: Ticket, lines: Line[], deletedIds: Set<string>): ReviewItem | null {
  if (ticket.event.isDemo) return null;
  const deleted = !!ticket.userId && deletedIds.has(ticket.userId);
  const { event } = ticket;
  const figures = figuresOf(ticket);
  let group: ReviewGroup | null = null;
  if (TICKET_CLOSED.includes(ticket.status)) group = ticket.refundDue ? null : closedGroup({ status: ticket.status, held: ticket.amountPaid }, lines);
  // Archiving an event after it took place is normal; a cancelled one, or one hidden before its day, is not.
  else if (figures.paying > 0 && (eventIsCancelled(event) || (!EVENT_PUBLIC_STATUSES.includes(event.status) && !eventIsOver(event)))) group = 'EVENT_GONE';
  else if (deleted && figures.paying > 0 && !eventIsOver(event)) group = 'ACCOUNT_DELETED';
  if (!group) return null;
  const refunded = lines.reduce((sum, line) => sum + line.amount, 0);
  return {
    kind: 'ticket', id: ticket.id, reference: ticket.reference, group, title: event.title, who: deleted ? DELETED_HOLDER : ticket.name, accountDeleted: deleted, userId: ticket.userId,
    status: ticket.status, currency: ticket.currency, held: ticket.amountPaid, recordedAsReturned: refunded, date: ticket.createdAt, version: ticket.updatedAt,
    link: `/admin/registrations?q=${encodeURIComponent(ticket.reference)}`,
    figures: JSON.stringify([group, ticket.status, figures.validQuantity, figures.currentValue, ticket.amountPaid, refunded, debt(ticket.refundDue)]),
  };
}

const LINE = { bookingId: true, registrationId: true, amount: true, status: true, reference: true, notes: true } as const;

/** Everything that needs a look, or one record (null when it no longer does). */
export async function reviewItems(only?: { kind: 'trip' | 'ticket'; id: string }, db: Db = prisma): Promise<ReviewItem[]> {
  const lines = await db.financeTransaction.findMany({
    where: { type: 'REFUND', status: { not: 'CANCELLED' }, ...(only ? (only.kind === 'trip' ? { bookingId: only.id } : { registrationId: only.id }) : { OR: [{ bookingId: { not: null } }, { registrationId: { not: null } }] }), refundDueId: null },
    select: LINE,
  });
  const of = new Map<string, Line[]>();
  for (const line of lines) {
    const key = (line.bookingId ?? line.registrationId)!;
    of.set(key, [...(of.get(key) ?? []), line]);
  }
  const bookings =
    only?.kind === 'ticket'
      ? []
      : await db.booking.findMany({
          where: only
            ? { id: only.id }
            : {
                trip: { isDemo: false },
                user: { isDemo: false },
                OR: [
                  { status: { in: CLOSED_UNTRAVELLED }, refundDue: { is: null }, OR: [{ amountPaid: { gt: 0 } }, { status: 'REFUNDED' }, { payments: { some: { status: 'SUCCEEDED', simulated: false } } }, { id: { in: lines.flatMap((line) => line.bookingId ?? []) } }] },
                  { status: { in: OPEN_STATUSES }, user: { status: 'DELETED' }, departure: { endDate: { gt: new Date() } }, OR: [{ amountPaid: { gt: 0 } }, { payments: { some: { status: 'SUCCEEDED', simulated: false } } }] },
                ],
              },
          include: BOOKING,
        });
  const tickets =
    only?.kind === 'trip'
      ? []
      : await db.eventRegistration.findMany({
          where: only
            ? { id: only.id }
            : {
                event: { isDemo: false },
                OR: [
                  { status: { in: TICKET_CLOSED }, refundDue: { is: null }, OR: [{ amountPaid: { gt: 0 } }, { status: 'REFUNDED' }, { id: { in: lines.flatMap((line) => line.registrationId ?? []) } }] },
                  { status: { notIn: TICKET_CLOSED }, amountPaid: { gt: 0 }, event: { OR: [{ cancelledAt: { not: null } }, { status: { notIn: EVENT_PUBLIC_STATUSES } }, { status: 'CANCELLED' }] } },
                  // The holder's account is looked up below; only events that have not taken place matter.
                  { status: { notIn: TICKET_CLOSED }, amountPaid: { gt: 0 }, userId: { not: null }, event: { OR: [{ startsAt: { gt: new Date() } }, { endsAt: { gt: new Date() } }] } },
                ],
              },
          include: TICKET,
        });
  const users = [...new Set(tickets.flatMap((ticket) => ticket.userId ?? []))];
  const deleted = new Set(users.length ? (await db.user.findMany({ where: { id: { in: users }, status: 'DELETED' }, select: { id: true } })).map((user) => user.id) : []);
  const items = [...bookings.map((row) => ofBooking(row, of.get(row.id) ?? [])), ...tickets.map((row) => ofTicket(row, of.get(row.id) ?? [], deleted))].filter((item) => item !== null);
  return items.sort((a, b) => REVIEW_GROUPS.indexOf(a.group) - REVIEW_GROUPS.indexOf(b.group) || a.date.getTime() - b.date.getTime());
}
