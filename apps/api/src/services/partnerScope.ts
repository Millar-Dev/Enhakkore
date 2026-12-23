import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { rightTo, type AuthUser } from '../middleware/auth';

/**
 * Partners and event registrations: the one rule every route uses.
 *
 * A partner (someone whose right to events comes only from a role limited to
 * their own listings, whatever unrelated roles they also hold) sees
 * registrations of the events it manages now, and can check those people in.
 * Someone else's registration reads exactly like one that does not exist, and
 * nothing that moves money or closes tickets is open to a partner at all. It is
 * read from the event each time, so a reassigned event is lost at once.
 */
export const isPartner = (auth: AuthUser | undefined, permission = 'events.view'): boolean => rightTo(auth, permission) === 'OWN';

/** The events whose registrations this person may see. */
export const eventsSeenBy = (req: Request, permission?: string): Prisma.EventWhereInput => (isPartner(req.auth, permission) ? { managerId: req.auth!.id } : {});

/** The same as a condition on registrations. */
export const registrationsSeenBy = (req: Request, permission?: string): Prisma.EventRegistrationWhereInput => (isPartner(req.auth, permission) ? { event: eventsSeenBy(req, permission) } : {});

/** The places whose enquiries and tools this partner may use: the ones assigned to them now. */
export const ownPlaceIds = async (userId: string): Promise<string[]> => (await prisma.place.findMany({ where: { managerId: userId }, select: { id: true } })).map((row) => row.id);

/** For the tools that work on one place: a partner's place, or the same "not found" as a wrong id. */
export async function assertPlaceFor(req: Request, right: 'ALL' | 'OWN', placeId: string): Promise<void> {
  if (right === 'ALL') return;
  if (!(await prisma.place.count({ where: { id: placeId, managerId: req.auth!.id } }))) throw ApiError.notFound('That item does not exist, or is not yours to manage.');
}

export function assertNotPartner(req: Request): void {
  if (isPartner(req.auth)) throw ApiError.forbidden('Only the Enhakkore team can do this. Contact the team about this ticket.');
}

/** One registration, or the same "not found" for a wrong one and for another partner's. */
export async function registrationSeenBy(req: Request, id: string) {
  const row = await prisma.eventRegistration.findFirst({ where: { AND: [{ id }, registrationsSeenBy(req)] }, include: { event: true, refundDue: true } });
  if (!row) throw ApiError.notFound('That registration does not exist.');
  return row;
}
