import type { HolderTicket } from '@enhakkore/shared';
import { TICKET_CLOSED } from '@enhakkore/shared';
import { prisma } from '../lib/prisma';
import { ticketMoneyBackFor } from './refundsDue';
import { eventIsCancelled, figuresOf } from './ticketMoney';

/** By registration id. Unpaid holds that simply ran out are left out: nobody cancelled those. */
export async function holderTickets(userId: string, eventId?: string): Promise<Map<string, HolderTicket & { eventId: string; createdAt: Date }>> {
  const rows = await prisma.eventRegistration.findMany({
    where: { userId, ...(eventId ? { eventId } : {}) },
    include: { refundDue: true, event: { select: { status: true, cancelledAt: true, cancelReason: true } }, adjustments: { orderBy: { sequence: 'desc' }, take: 1 } },
    orderBy: { createdAt: 'desc' },
  });
  const backs = await ticketMoneyBackFor(rows.map((row) => row.id));
  return new Map(
    rows.flatMap((row) => {
      const closed = TICKET_CLOSED.includes(row.status);
      const back = backs.get(row.id) ?? null;
      if (closed && !row.cancelledAt && !back && row.amountPaid === 0 && row.status !== 'REFUNDED') return [];
      const figures = figuresOf(row);
      const last = row.adjustments[0];
      return [
        [
          row.id,
          {
            eventId: row.eventId,
            createdAt: row.createdAt,
            reference: row.reference,
            status: row.status,
            closed,
            eventCancelled: eventIsCancelled(row.event),
            eventMessage: row.event.cancelledAt ? row.event.cancelReason : null,
            validQuantity: figures.validQuantity,
            originalQuantity: row.quantity,
            currentValue: figures.currentValue,
            toPay: figures.toPay,
            currency: row.currency,
            reopenedWithOwedMoney: last?.kind === 'REOPEN' && last.amountUsed > 0,
            moneyBack: back,
          },
        ] as const,
      ];
    }),
  );
}
