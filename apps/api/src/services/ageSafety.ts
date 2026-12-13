import { type AgeGroup, ageGroup, ageGroupDobRange, canPrivatelyInteract } from '@enhakkore/shared';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';

/**
 * Age safety (docs/nearby/AGE_SAFETY_POLICY.md).
 *
 *  - Teens (13–15, 16–17) only have private relationships within their own band.
 *  - Under-13s have none. Unknown age (no date of birth) never with a minor.
 *  - Existing records are never deleted: an existing adult–minor friendship
 *    stays, but direct messages, location sharing and new requests between
 *    them are refused here.
 *
 * Group spaces (communities, groups, gaming and tournament chats) are not
 * affected: they stay open to all ages with their own moderation.
 */

export type { AgeGroup };
export { ageGroup, canPrivatelyInteract };

/** Prisma `where` on User.dateOfBirth that selects exactly one age group, computed from today. */
export function dobWhere(group: AgeGroup, at = new Date()) {
  if (group === 'UNKNOWN') return { dateOfBirth: null };
  const range = ageGroupDobRange(group, at);
  return {
    dateOfBirth: {
      not: null,
      ...(range.bornAfter ? { gt: range.bornAfter } : {}),
      ...(range.bornOnOrBefore ? { lte: range.bornOnOrBefore } : {}),
    },
  };
}

/**
 * Prisma `where` for "members this viewer may find in people search and
 * recommendations": teens see their own band, adults and unknown age see no
 * minors. Under-13s see no one.
 */
export function discoverableWhere(viewer: AgeGroup, at = new Date()) {
  if (viewer === 'TEEN_YOUNG' || viewer === 'TEEN_OLDER') return dobWhere(viewer, at);
  if (viewer === 'UNDER13') return { id: '__nobody__' };
  // Adults and unknown age: adults or unknown age, never a minor.
  return { OR: [dobWhere('ADULT', at), { dateOfBirth: null }] };
}

export async function groupsOf(a: string, b: string): Promise<[AgeGroup, AgeGroup]> {
  const rows = await prisma.user.findMany({ where: { id: { in: [a, b] } }, select: { id: true, dateOfBirth: true } });
  const of = (id: string) => ageGroup(rows.find((r) => r.id === id)?.dateOfBirth ?? null);
  return [of(a), of(b)];
}

export async function mayPrivatelyInteract(a: string, b: string) {
  const [ga, gb] = await groupsOf(a, b);
  return canPrivatelyInteract(ga, gb);
}

/** A neutral refusal that does not reveal the other member's age. */
export const CONNECT_REFUSED = "You can't send a request to this member.";
export const MESSAGE_REFUSED = "You can't message this member privately. You can still talk in the groups and communities you share.";

export async function assertCanConnect(a: string, b: string) {
  if (!(await mayPrivatelyInteract(a, b))) throw ApiError.forbidden(CONNECT_REFUSED);
}

export async function assertCanDirectMessage(a: string, b: string) {
  if (!(await mayPrivatelyInteract(a, b))) throw ApiError.forbidden(MESSAGE_REFUSED);
}
