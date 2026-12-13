import { type AgeGroup, ageGroup, ageGroupDobRange, canPrivatelyInteract } from '@enhakkore/shared';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';

/**
 * Age safety (docs/nearby/AGE_SAFETY_POLICY.md).
 *
 *  - Two categories, from the stored date of birth: under 16, and 16 and above.
 *  - Private relationships only within the same category. Unknown age (no date
 *    of birth) never with an under-16.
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

/** Shown when a member without a valid date of birth opens a discovery feature. */
export const DOB_REQUIRED = 'Add your date of birth in your profile to find people. Enhakkore uses it to match you only with members in your age group.';

/** The viewer's category for discovery features; refuses (403 dob_required) without a valid date of birth. */
export function knownGroup(dateOfBirth: Date | string | null | undefined): Exclude<AgeGroup, 'UNKNOWN'> {
  const group = ageGroup(dateOfBirth ?? null);
  if (group === 'UNKNOWN') throw new ApiError(403, DOB_REQUIRED, 'dob_required');
  return group;
}

export async function discoveryGroupOf(userId: string) {
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { dateOfBirth: true } });
  return knownGroup(me?.dateOfBirth);
}

/**
 * Prisma `where` for "members this viewer may find in people search, player
 * directories and recommendations": exactly the viewer's own category, and
 * only members with a valid date of birth. A viewer without one finds nobody
 * (routes refuse them first with knownGroup()).
 */
export function discoverableWhere(viewer: AgeGroup, at = new Date()) {
  if (viewer === 'UNKNOWN') return { id: { in: [] as string[] } };
  return dobWhere(viewer, at);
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
export const INVITE_REFUSED = "You can't join this invitation.";

export async function assertCanConnect(a: string, b: string) {
  if (!(await mayPrivatelyInteract(a, b))) throw ApiError.forbidden(CONNECT_REFUSED);
}

export async function assertCanDirectMessage(a: string, b: string) {
  if (!(await mayPrivatelyInteract(a, b))) throw ApiError.forbidden(MESSAGE_REFUSED);
}
