import { TICKET_CLOSED, formatMoney } from '@enhakkore/shared';
import { prisma } from '../lib/prisma';
import { byCurrency } from './ledger';
import { notifyStaffNotPartners } from './notifications';
import { OPEN_STATUSES } from './refundsDue';

/** Debts to one person that are not finished: deleting an account never cancels or lowers one. */
const openDebts = (userId: string) =>
  prisma.refundDue.findMany({ where: { resolvedAt: null, OR: [{ booking: { userId } }, { registration: { userId } }] }, orderBy: { createdAt: 'asc' } });

/** Money that has not been returned for certain: a refund still being checked counts as not returned. */
const left = (due: { amountDue: number; amountVerified: number }) => due.amountDue - due.amountVerified;

/** What someone should know before they delete their account. */
export async function beforeDeletion(userId: string) {
  const [debts, tickets, trips] = await Promise.all([
    openDebts(userId),
    prisma.eventRegistration.count({ where: { userId, status: { notIn: TICKET_CLOSED }, amountPaid: { gt: 0 }, event: { OR: [{ startsAt: { gt: new Date() } }, { endsAt: { gt: new Date() } }] } } }),
    prisma.booking.count({ where: { userId, status: { in: OPEN_STATUSES }, amountPaid: { gt: 0 }, departure: { endDate: { gt: new Date() } } } }),
  ]);
  return {
    /** Per currency, never added together. */
    owed: Object.entries(byCurrency(debts.map((due) => ({ currency: due.currency, amount: left(due) })))).map(([currency, amount]) => ({ currency, amount })),
    /** The team can use the phone number written on a ticket. A trip has no such line yet. */
    owedOnTicket: debts.some((due) => due.registrationId !== null),
    paidTickets: tickets,
    paidTrips: trips,
  };
}

/** Finance learns the reference and the amount, and nothing about the person. Read before the account is erased, sent after. */
export async function debtsToAnnounce(userId: string): Promise<{ id: string; reference: string; amount: string }[]> {
  return (await openDebts(userId)).map((due) => ({ id: due.id, reference: due.reference, amount: formatMoney({ amount: left(due), currency: due.currency }) }));
}

export async function announceDebtsOfDeleted(debts: { id: string; reference: string; amount: string }[]) {
  for (const debt of debts) {
    await notifyStaffNotPartners('finance.view', {
      type: 'TRIP_UPDATE',
      title: 'Money owed to a deleted account',
      body: `${debt.reference}: ${debt.amount} is owed to a person who has deleted their account.`,
      link: `/admin/finance?tab=return&q=${encodeURIComponent(debt.reference)}`,
      dedupeKey: `account-deleted:${debt.id}`,
    });
  }
}
