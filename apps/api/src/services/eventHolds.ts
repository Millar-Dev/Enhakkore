import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';

/**
 * Unpaid holds on paid event tickets (audit M-13).
 *
 * A paid registration holds its tickets while the person pays by transfer and
 * the team checks the money. A hold nobody has paid anything towards expires
 * after EVENT_HOLD_MINUTES: it stops counting against the ticket and event
 * limits and against the one-unpaid-hold-per-person rule, and is released
 * (status CANCELLED, tickets returned) lazily the next time the event is
 * registered for or read. No background job is needed.
 */
export const EVENT_HOLD_MINUTES = 30;

/** Largest number of tickets one signed-out guest may hold unpaid: the per-order maximum, and never more than half a ticket's limit (rounded up). No longer applied to registrations: paid tickets now need an account (M-13); kept for callers that size guest orders. */
export const MAX_TICKETS_PER_ORDER = 20;

export function guestHoldLimit(ticketCapacity: number | null): number {
  if (ticketCapacity === null) return MAX_TICKETS_PER_ORDER;
  return Math.max(1, Math.min(MAX_TICKETS_PER_ORDER, Math.ceil(ticketCapacity / 2)));
}

/** The default country code applied to numbers written in national form (0712…). Enhakkore operates from Tanzania. */
const DEFAULT_COUNTRY_CODE = '255';

/**
 * One canonical form for a phone number, so the same number written as
 * `+255 712 000 999`, `+255-712-000-999`, `255712000999`, `00255712000999` or
 * `0712 000 999` is recognised as one person: digits only, an international
 * `00` prefix dropped, and a national leading 0 (or a bare 9-digit national
 * number) given the default country code. Returned as `+<digits>`.
 */
export function normalizePhone(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = DEFAULT_COUNTRY_CODE + digits.replace(/^0+/, '');
  else if (digits.length === 9) digits = DEFAULT_COUNTRY_CODE + digits;
  return `+${digits}`;
}

export function normalizeEmail(raw: string | null | undefined): string | null {
  const value = raw?.trim().toLowerCase();
  return value ? value : null;
}

function holdCutoff(now = Date.now()) {
  return new Date(now - EVENT_HOLD_MINUTES * 60_000);
}

/** A purchase opened again gets a new hold: its time runs from the reopening. */
const reopenedSince = () => ({ kind: 'REOPEN', createdAt: { gte: holdCutoff() } });

/** Where-clause for unpaid holds that have expired. */
function expiredHoldWhere(eventId?: string): Prisma.EventRegistrationWhereInput {
  return {
    ...(eventId ? { eventId } : {}),
    status: 'PENDING_PAYMENT',
    amountDue: { gt: 0 },
    amountPaid: 0,
    createdAt: { lt: holdCutoff() },
    adjustments: { none: reopenedSince() },
  };
}

/** Where-clause for unpaid holds that still count (paid ones partly, or not yet expired). */
export function liveHoldWhere(eventId: string): Prisma.EventRegistrationWhereInput {
  return {
    eventId,
    status: 'PENDING_PAYMENT',
    OR: [{ amountPaid: { gt: 0 } }, { amountDue: 0 }, { createdAt: { gte: holdCutoff() } }, { adjustments: { some: reopenedSince() } }],
  };
}

/**
 * Releases expired unpaid holds (for one event, or every event): each moves to
 * CANCELLED with a conditional update and gives its tickets back once, so two
 * readers releasing at the same time cannot return the same tickets twice.
 * Pass a transaction to release inside it. Returns how many were released.
 */
export async function releaseExpiredHolds(eventId?: string, db?: Prisma.TransactionClient): Promise<number> {
  const client = db ?? prisma;
  const expired = await client.eventRegistration.findMany({ where: expiredHoldWhere(eventId), select: { id: true, ticketId: true, quantity: true, validQuantity: true, notes: true }, take: 500 });
  let released = 0;
  for (const hold of expired) {
    const release = async (tx: Prisma.TransactionClient) => {
      const moved = await tx.eventRegistration.updateMany({
        where: { id: hold.id, status: 'PENDING_PAYMENT', amountPaid: 0 },
        data: { status: 'CANCELLED', notes: `${hold.notes ? `${hold.notes}\n` : ''}[Hold expired: not paid within ${EVENT_HOLD_MINUTES} minutes]`.slice(0, 1000) },
      });
      if (moved.count === 0) return false;
      const places = hold.validQuantity ?? hold.quantity;
      if (hold.ticketId) await tx.eventTicket.updateMany({ where: { id: hold.ticketId, sold: { gte: places } }, data: { sold: { decrement: places } } });
      return true;
    };
    if (await (db ? release(db) : prisma.$transaction(release))) released += 1;
  }
  return released;
}
