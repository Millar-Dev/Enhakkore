import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';
import type { AuthUser } from '../middleware/auth';

/**
 * Partners and event registrations: the one rule every route uses.
 *
 * A partner account (every role it holds is limited to its own listings) sees
 * registrations of the events it manages now, and can check those people in.
 * Someone else's registration reads exactly like one that does not exist, and
 * nothing that moves money or closes tickets is open to a partner at all. It is
 * read from the event each time, so a reassigned event is lost at once.
 */
export const isPartner = (auth: Pick<AuthUser, 'scope'> | undefined): boolean => auth?.scope === 'OWN';

/** The events whose registrations this person may see. */
export const eventsSeenBy = (req: Request): Prisma.EventWhereInput => (isPartner(req.auth) ? { managerId: req.auth!.id } : {});

/** The same as a condition on registrations. */
export const registrationsSeenBy = (req: Request): Prisma.EventRegistrationWhereInput => (isPartner(req.auth) ? { event: eventsSeenBy(req) } : {});

export function assertNotPartner(req: Request): void {
  if (isPartner(req.auth)) throw ApiError.forbidden('Only the Enhakkore team can do this. Contact the team about this ticket.');
}

/** One registration, or the same "not found" for a wrong one and for another partner's. */
export async function registrationSeenBy(req: Request, id: string) {
  const row = await prisma.eventRegistration.findFirst({ where: { AND: [{ id }, registrationsSeenBy(req)] }, include: { event: true, refundDue: true } });
  if (!row) throw ApiError.notFound('That registration does not exist.');
  return row;
}
