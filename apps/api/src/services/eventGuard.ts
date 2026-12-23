import { TICKET_CLOSED } from '@enhakkore/shared';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';

/** Rules on an event's status that protect the people who hold its tickets. */

export const EVENT_STAYS_CANCELLED = 'This event was cancelled, and its ticket holders were told. It cannot be opened again: make a copy of it instead.';
const OPEN = ['PUBLISHED', 'SOLD_OUT', 'COMPLETED'];

/** Tickets that still let people in: free ones, and paid or held ones. */
export const liveTickets = { status: { notIn: TICKET_CLOSED } };

export async function refuseEventStatus(event: { id: string; status: string; startsAt: Date; endsAt: Date | null; cancelledAt: Date | null }, to: string): Promise<void> {
  if ((event.cancelledAt || event.status === 'CANCELLED') && !['CANCELLED', 'ARCHIVED'].includes(to)) throw ApiError.unprocessable(EVENT_STAYS_CANCELLED, 'event_cancelled');
  if (to === 'CANCELLED') {
    // Any registration, open or not, may have money to go back: only the full cancellation deals with it.
    if (!event.cancelledAt && (await prisma.eventRegistration.count({ where: { eventId: event.id } })) > 0) {
      throw ApiError.unprocessable('People have registered for this event. Use “Cancel this event” on its page: it closes every ticket, tells the holders and returns their money.', 'use_event_cancellation');
    }
    return;
  }
  const over = (event.endsAt ?? event.startsAt).getTime() < Date.now();
  if (over || event.cancelledAt || OPEN.includes(to)) return;
  const live = await prisma.eventRegistration.count({ where: { eventId: event.id, ...liveTickets } });
  if (live > 0) {
    throw ApiError.unprocessable(`${live} registration${live === 1 ? '' : 's'} for this event ${live === 1 ? 'is' : 'are'} still open, so it cannot be hidden. If it will not take place, use “Cancel this event” on its page.`, 'event_has_tickets');
  }
}
