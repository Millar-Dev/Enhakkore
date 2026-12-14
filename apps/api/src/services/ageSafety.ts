import { AGE_CATEGORY_CHANGE_COOLDOWN_DAYS, type AgeGroup, ageGroup, ageGroupDobRange, canPrivatelyInteract, inAgeCategoryCooldown } from '@enhakkore/shared';
import type { Prisma } from '@prisma/client';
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
 *  - For 14 days after an approved date-of-birth correction moves a member
 *    between categories (User.ageCategoryChangedAt), they are left out of
 *    discovery and Nearby (dobWhere / discoverableWhere, discoveryGroupOf) and
 *    cannot send or accept friend requests (assertCanConnect). Every discovery
 *    path that uses these helpers inherits the pause.
 *
 * Group spaces (communities, groups, gaming and tournament chats) are not
 * affected: they stay open to all ages with their own moderation.
 */

export type { AgeGroup };
export { ageGroup, canPrivatelyInteract, inAgeCategoryCooldown };

/** Members whose category changed after this moment are still in the discovery pause. */
export function cooldownCutoff(at = new Date()) {
  return new Date(at.getTime() - AGE_CATEGORY_CHANGE_COOLDOWN_DAYS * 86_400_000);
}

/**
 * Prisma `where` on User that selects exactly one age group, computed from
 * today, for finding other members (search, directories, Nearby, gaming
 * Nearby). Members inside the 14-day pause after a change of category are
 * never selected. Uses the `OR` key: spread it only where the caller has no
 * `OR` of its own, or wrap it in `AND: [...]`.
 */
export function dobWhere(group: AgeGroup, at = new Date()) {
  if (group === 'UNKNOWN') return { dateOfBirth: null };
  const range = ageGroupDobRange(group, at);
  return {
    dateOfBirth: {
      not: null,
      ...(range.bornAfter ? { gt: range.bornAfter } : {}),
      ...(range.bornOnOrBefore ? { lte: range.bornOnOrBefore } : {}),
    },
    OR: [{ ageCategoryChangedAt: null }, { ageCategoryChangedAt: { lte: cooldownCutoff(at) } }],
  };
}

/** Shown during the pause after a change of age category. */
export const AGE_COOLDOWN = `Your age category changed recently. Finding people, Nearby and new friend requests are paused for ${AGE_CATEGORY_CHANGE_COOLDOWN_DAYS} days after a change.`;

/** Refuses (403 age_cooldown) while the member is inside the pause after a change of category. */
export function assertNoAgeCooldown(changedAt: Date | string | null | undefined) {
  if (inAgeCategoryCooldown(changedAt)) throw new ApiError(403, AGE_COOLDOWN, 'age_cooldown');
}

export async function assertUserNotInAgeCooldown(userId: string) {
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { ageCategoryChangedAt: true } });
  assertNoAgeCooldown(me?.ageCategoryChangedAt);
}

/** Shown when a member without a valid date of birth opens a discovery feature. */
export const DOB_REQUIRED = 'Add your date of birth in your profile to find people. Enhakkore uses it to match you only with members in your age group.';

/** The viewer's category for discovery features; refuses (403 dob_required) without a valid date of birth. */
export function knownGroup(dateOfBirth: Date | string | null | undefined): Exclude<AgeGroup, 'UNKNOWN'> {
  const group = ageGroup(dateOfBirth ?? null);
  if (group === 'UNKNOWN') throw new ApiError(403, DOB_REQUIRED, 'dob_required');
  return group;
}

/** The viewer's category for discovery; refuses without a valid date of birth, or during the pause after a change of category. */
export async function discoveryGroupOf(userId: string) {
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { dateOfBirth: true, ageCategoryChangedAt: true } });
  const group = knownGroup(me?.dateOfBirth);
  assertNoAgeCooldown(me?.ageCategoryChangedAt);
  return group;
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

/**
 * The refusal for a member the actor may not reach (other category, or inside
 * their pause). Identical, status and body, to the one for a username or id
 * that does not exist, so a refusal never reveals someone's age category.
 */
export const MEMBER_UNAVAILABLE = 'That member is not available.';
export const memberUnavailable = () => ApiError.notFound(MEMBER_UNAVAILABLE);

/**
 * Refuses a new private connection across categories, or while either member
 * is in the pause. `refusal`: 'not_found' (default) when the actor reached the
 * member by id or username, so the answer matches a member that does not exist;
 * 'forbidden' for answering a request the actor can already see.
 */
export async function assertCanConnect(a: string, b: string, refusal: 'not_found' | 'forbidden' = 'not_found') {
  const rows = await prisma.user.findMany({ where: { id: { in: [a, b] } }, select: { id: true, dateOfBirth: true, ageCategoryChangedAt: true } });
  const row = (id: string) => rows.find((r) => r.id === id);
  // The acting member is told about their own pause; the other member's is never revealed.
  assertNoAgeCooldown(row(a)?.ageCategoryChangedAt);
  const refuse = () => (refusal === 'forbidden' ? ApiError.forbidden(CONNECT_REFUSED) : memberUnavailable());
  if (inAgeCategoryCooldown(row(b)?.ageCategoryChangedAt)) throw refuse();
  if (!canPrivatelyInteract(ageGroup(row(a)?.dateOfBirth ?? null), ageGroup(row(b)?.dateOfBirth ?? null))) throw refuse();
}

/** Whether a member is inside the pause after a change of category (for checks on the other member). */
export async function userInAgeCooldown(userId: string) {
  const row = await prisma.user.findUnique({ where: { id: userId }, select: { ageCategoryChangedAt: true } });
  return inAgeCategoryCooldown(row?.ageCategoryChangedAt);
}

/* ------------------------------------------------------------------------------------------
 * Who appears to whom in live lists (participants, guests, members, organisers, recaps).
 *
 * The rule is the private-interaction rule: an under-16 appears only to other under-16s, and an
 * under-16 viewer sees only other under-16s. Signed-out visitors and members without a valid date
 * of birth are never shown an under-16 (they count as "not under 16").
 * ---------------------------------------------------------------------------------------- */

/** The viewer's category for list filtering; signed-out visitors are UNKNOWN (never shown under-16s). */
export async function viewerGroup(viewerId: string | null | undefined): Promise<AgeGroup> {
  if (!viewerId) return 'UNKNOWN';
  const me = await prisma.user.findUnique({ where: { id: viewerId }, select: { dateOfBirth: true } });
  return ageGroup(me?.dateOfBirth ?? null);
}

/** Whether a member with this date of birth may appear, by name, to a viewer of this category. */
export function appearsTo(viewer: AgeGroup, subjectDob: Date | string | null | undefined) {
  return canPrivatelyInteract(viewer, ageGroup(subjectDob ?? null));
}

/**
 * Prisma `where` on User matching appearsTo(viewer, user.dateOfBirth). Uses the `OR` key for
 * viewers who are not under 16: wrap it in `AND: [...]` next to any other `OR`.
 */
export function appearsToWhere(viewer: AgeGroup, at = new Date()): Prisma.UserWhereInput {
  const minors = ageGroupDobRange('UNDER16', at);
  if (viewer === 'UNDER16') return { dateOfBirth: { not: null, gt: minors.bornAfter, lte: minors.bornOnOrBefore } };
  return { OR: [{ dateOfBirth: null }, { dateOfBirth: { lte: minors.bornAfter } }, { dateOfBirth: { gt: minors.bornOnOrBefore } }] };
}

export async function assertCanDirectMessage(a: string, b: string) {
  if (!(await mayPrivatelyInteract(a, b))) throw ApiError.forbidden(MESSAGE_REFUSED);
}
