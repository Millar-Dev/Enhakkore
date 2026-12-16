import { prisma } from '../lib/prisma';

/**
 * Gives back a checkout's impact contribution once the booking's money has been
 * refunded, so a project's public total only ever counts money that stayed.
 *
 * Each donation moves SUCCEEDED → REFUNDED with a conditional update, and the
 * project's total is only lowered for the donation this call actually moved, so
 * two refunds racing each other (or a retried request) reverse it once.
 * Returns how many donations were reversed.
 */
export async function reverseBookingContributions(bookingId: string): Promise<number> {
  return prisma.$transaction(async (tx) => {
    let reversed = 0;
    const donations = await tx.donation.findMany({ where: { bookingId, status: 'SUCCEEDED' } });
    for (const donation of donations) {
      const moved = await tx.donation.updateMany({ where: { id: donation.id, status: 'SUCCEEDED' }, data: { status: 'REFUNDED' } });
      if (moved.count !== 1) continue;
      reversed += 1;
      if (donation.projectId) {
        await tx.impactProject.update({
          where: { id: donation.projectId },
          data: { raised: { decrement: donation.amount }, contributorCount: { decrement: 1 } },
        });
      }
    }
    return reversed;
  });
}
