import { AGE_CATEGORY_CHANGE_COOLDOWN_DAYS, type AgeGroup, ageGroup, ageGroupDobRange, canPrivatelyInteract, inAgeCategoryCooldown } from '@enhakkore/shared';
import type { Prisma } from '@prisma/client';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { type SpaceRef, spaceCategory } from './spaceAge';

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
/** A viewer's category for list filtering: an age group, or PAUSED during the 14 days after a change of category. */
export type ViewerGroup = AgeGroup | 'PAUSED';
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
export function discoverableWhere(viewer: ViewerGroup, at = new Date()) {
  if (viewer === 'UNKNOWN' || viewer === 'PAUSED') return { id: { in: [] as string[] } };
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

/**
 * The viewer's category for list filtering; signed-out visitors are UNKNOWN (never shown under-16s).
 * A member inside the 14-day pause after a change of category is PAUSED: they are shown nobody but
 * themselves in discovery-style lists and profiles until the pause ends (appearsTo / appearsToWhere /
 * discoverableWhere all match no one for PAUSED; callers keep their own `id === viewer` exceptions).
 */
export async function viewerGroup(viewerId: string | null | undefined): Promise<ViewerGroup> {
  if (!viewerId) return 'UNKNOWN';
  const me = await prisma.user.findUnique({ where: { id: viewerId }, select: { dateOfBirth: true, ageCategoryChangedAt: true } });
  if (inAgeCategoryCooldown(me?.ageCategoryChangedAt)) return 'PAUSED';
  return ageGroup(me?.dateOfBirth ?? null);
}

/** Whether a member with this date of birth may appear, by name, to a viewer of this category. */
export function appearsTo(viewer: ViewerGroup, subjectDob: Date | string | null | undefined) {
  if (viewer === 'PAUSED') return false;
  return canPrivatelyInteract(viewer, ageGroup(subjectDob ?? null));
}

/**
 * Prisma `where` on User matching appearsTo(viewer, user.dateOfBirth). Uses the `OR` key for
 * viewers who are not under 16: wrap it in `AND: [...]` next to any other `OR`.
 */
export function appearsToWhere(viewer: ViewerGroup, at = new Date()): Prisma.UserWhereInput {
  if (viewer === 'PAUSED') return { id: { in: [] as string[] } };
  const minors = ageGroupDobRange('UNDER16', at);
  if (viewer === 'UNDER16') return { dateOfBirth: { not: null, gt: minors.bornAfter, lte: minors.bornOnOrBefore } };
  return { OR: [{ dateOfBirth: null }, { dateOfBirth: { lte: minors.bornAfter } }, { dateOfBirth: { gt: minors.bornOnOrBefore } }] };
}

/** The roles an account holds, as isTeamAccount() needs them. */
export const TEAM_ROLES = { adminRole: { select: { scope: true } }, extraRoles: { select: { role: { select: { scope: true } } } } } as const;
export type WithTeamRoles = { role?: string | null; adminRole: { scope: string } | null; extraRoles: { role: { scope: string } }[] };

/**
 * Enhakkore's own team, for the age rules: the owner and staff. A partner account (an outside business: every
 * role it holds is limited to its own listings) is an ordinary member here, bound by its own age category.
 */
export function isTeamAccount(user: WithTeamRoles): boolean {
  if (user.role !== 'STAFF') return user.role === 'ADMIN';
  const roles = [user.adminRole, ...user.extraRoles.map((item) => item.role)].filter((role) => role !== null);
  return roles.length === 0 || roles.some((role) => role.scope !== 'OWN');
}

/** Staff and the owner may see members of every category in moderation views; partner accounts may not (scope OWN). */
export function isStaffViewer(viewer: { role?: string | null; permissions?: string[]; scope?: string } | null | undefined) {
  return !!viewer && ((viewer.permissions?.length ?? 0) > 0 || viewer.role === 'ADMIN' || (viewer.role === 'STAFF' && viewer.scope !== 'OWN'));
}

/**
 * Whether `viewer` may open `target`'s profile (by id or username). Never across categories, never
 * a member without a valid date of birth (staff excepted), and never anyone but themselves while the
 * viewer is inside the pause after a change of category. Refusals use the not-found response.
 */
export async function mayViewProfile(viewer: { id: string; role?: string; permissions?: string[]; scope?: string } | null | undefined, target: { id: string; dateOfBirth: Date | null }) {
  if (viewer && viewer.id === target.id) return true;
  const theirs = ageGroup(target.dateOfBirth);
  if (theirs === 'UNKNOWN') return isStaffViewer(viewer);
  const mine = await viewerGroup(viewer?.id);
  return appearsTo(mine, target.dateOfBirth);
}

export async function assertCanDirectMessage(a: string, b: string) {
  if (!(await mayPrivatelyInteract(a, b))) throw ApiError.forbidden(MESSAGE_REFUSED);
}

/* ------------------------------------------------------------------------------------------
 * Single-category member spaces (docs/nearby/AGE_SAFETY_POLICY.md, "Member-created spaces").
 *
 * Spaces any member can create and run themselves — gatherings, member-hosted activities, guilds,
 * squads and teams, study groups, member-created groups and communities — belong to the host's
 * category. Nobody from the other category can join, RSVP, ask or be invited (the refusal matches
 * the one for a space that does not exist), and the host's rosters never list the other category.
 *
 * The policy's "approved mixed-age" spaces keep mixing ages:
 *  - communities, groups and study groups with `official = true`, without a creator (seeded), or
 *    created by a staff or owner account (never a partner account, isTeamAccount);
 *  - activities with `source = 'ADMIN'` (created by the team), without an owner, or owned by a
 *    staff account or by a verified organiser: an OrganiserApplication with status APPROVED and a
 *    recorded identity check (identityCheckedAt), which the team sets after checking identity.
 * There, the responsible organiser or managers may see every participant (location respecting the
 * member's privacy choice), and ordinary participants still see only their own category.
 * ---------------------------------------------------------------------------------------- */

export async function isStaffAccount(userId: string | null | undefined) {
  if (!userId) return false;
  const row = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, status: true, ...TEAM_ROLES } });
  // A deleted account is never the team (B3), also when it was deleted before deletion removed the staff type.
  return !!row && row.status !== 'DELETED' && isTeamAccount(row);
}

/** A member the team approved as an organiser after checking their identity. */
export async function isVerifiedOrganiser(userId: string | null | undefined) {
  if (!userId) return false;
  // A deleted account is no longer an approved host (B3).
  if ((await prisma.user.count({ where: { id: userId, status: 'DELETED' } })) > 0) return false;
  return (await prisma.organiserApplication.count({ where: { userId, status: 'APPROVED', identityCheckedAt: { not: null } } })) > 0;
}

/** Approved mixed-age community, group or study group: official, seeded, or created by staff. */
export async function communityIsMixedAge(c: { official?: boolean | null; createdById?: string | null }) {
  if (c.official || !c.createdById) return true;
  return isStaffAccount(c.createdById);
}

/** Approved mixed-age activity: made by the team, or run by staff or a verified organiser. */
export async function activityIsMixedAge(a: { source?: string | null; organiserUserId?: string | null; createdById?: string | null }) {
  if (a.source === 'ADMIN') return true;
  const owner = a.organiserUserId ?? a.createdById;
  if (!owner) return true;
  return (await isStaffAccount(owner)) || (await isVerifiedOrganiser(owner));
}

/** Shown when joining a space whose host has gone waits for the safety team. Says nothing about ages. */
export const SPACE_PAUSED = 'This group is not taking new members right now.';

/**
 * Whether `joinerId` may enter a single-category space hosted by `hostId`: same category (by the
 * private-interaction rule), and neither of them inside the pause after a change of category.
 * The joiner is told about their own pause (403 age_cooldown); everything else is `refuse()`.
 *
 * When the host deleted their account the space keeps the category recorded at deletion
 * (services/spaceAge.ts, B2), and joining an under-16 space without a host waits for the safety
 * team's review (403 space_paused). `space` names the space, for that record.
 */
export async function assertSpaceAdmits(hostId: string | null | undefined, joinerId: string, refuse: () => Error = memberUnavailable, space?: SpaceRef) {
  if (!hostId || hostId === joinerId) return;
  const joiner = await prisma.user.findUnique({ where: { id: joinerId }, select: { dateOfBirth: true, ageCategoryChangedAt: true } });
  assertNoAgeCooldown(joiner?.ageCategoryChangedAt);
  const category = await spaceCategory(hostId, space);
  if (category.hostMissing || inAgeCategoryCooldown(category.hostCooldown)) throw refuse();
  if (!canPrivatelyInteract(category.group, ageGroup(joiner?.dateOfBirth ?? null))) throw refuse();
  if (category.paused) throw new ApiError(403, SPACE_PAUSED, 'space_paused');
}

/** Non-throwing assertSpaceAdmits (for filtering invitations and lists). */
export async function spaceAdmits(hostId: string | null | undefined, joinerId: string, space?: SpaceRef) {
  try {
    await assertSpaceAdmits(hostId, joinerId, memberUnavailable, space);
    return true;
  } catch {
    return false;
  }
}

/** Prisma `where` on User for a roster this viewer may see: themselves, plus members appearsTo() allows. */
export async function rosterWhere(viewerId: string | null | undefined): Promise<Prisma.UserWhereInput> {
  const group = await viewerGroup(viewerId);
  return viewerId ? { OR: [{ id: viewerId }, { AND: [appearsToWhere(group)] }] } : appearsToWhere(group);
}

/** The host whose category a member-hosted activity belongs to, or null for an approved mixed-age activity. */
export async function activitySpaceHost(a: { source?: string | null; organiserUserId?: string | null; createdById?: string | null }) {
  return (await activityIsMixedAge(a)) ? null : a.organiserUserId ?? a.createdById ?? null;
}

/** The creator whose category a member-created community, group or study group belongs to, or null when it is approved mixed-age. */
export async function communitySpaceHost(c: { official?: boolean | null; createdById?: string | null }) {
  return (await communityIsMixedAge(c)) ? null : c.createdById ?? null;
}

/**
 * Who an organiser or manager may see on their own rosters (participants, requests, invitations,
 * history). In an approved mixed-age space (`mixedAge`) everyone they are responsible for; in a
 * single-category member space only members appearsTo() allows (themselves always).
 */
export async function rosterFilter(viewerId: string, mixedAge: boolean): Promise<(user: { id: string; dateOfBirth?: Date | null }) => boolean> {
  if (mixedAge) return () => true;
  const group = await viewerGroup(viewerId);
  return (user) => user.id === viewerId || appearsTo(group, user.dateOfBirth ?? null);
}

/**
 * Same category by the private-interaction rule (no pause check): for keeping a single-category space's
 * existing members apart. With `space`, a host who deleted their account keeps the recorded category (B2).
 */
export async function sameCategory(hostId: string | null | undefined, userId: string, space?: SpaceRef) {
  if (!hostId || hostId === userId) return true;
  const [category, user] = await Promise.all([spaceCategory(hostId, space), prisma.user.findUnique({ where: { id: userId }, select: { dateOfBirth: true } })]);
  return canPrivatelyInteract(category.group, ageGroup(user?.dateOfBirth ?? null));
}

/**
 * Whether a chat's listing is an approved mixed-age space (services/ageSafety.ts): official or
 * staff-created communities, team-made or verified-organiser activities, and the team's events and
 * tournaments. Everything else (gatherings, guilds and teams, member-hosted activities, member-created
 * groups, gaming sessions and invitations) is single-category: its organiser's category.
 */
export async function subjectMixedAge(subjectType: string, subjectId: string): Promise<boolean> {
  if (subjectType === 'EVENT' || subjectType === 'TOURNAMENT') return true;
  if (subjectType === 'ACTIVITY') {
    const a = await prisma.activity.findUnique({ where: { id: subjectId }, select: { source: true, organiserUserId: true, createdById: true } });
    return !!a && (await activityIsMixedAge(a));
  }
  if (subjectType === 'COMMUNITY') {
    const c = await prisma.community.findUnique({ where: { id: subjectId }, select: { official: true, createdById: true } });
    return !!c && (await communityIsMixedAge(c));
  }
  return false;
}

/** The member whose category a chat's single-category space belongs to (its host, owner or organiser), or null. */
export async function subjectHostId(subjectType: string, subjectId: string): Promise<string | null> {
  switch (subjectType) {
    case 'GATHERING': return (await prisma.gathering.findUnique({ where: { id: subjectId }, select: { hostId: true } }))?.hostId ?? null;
    case 'GAMING_GROUP': return (await prisma.gamingGroup.findUnique({ where: { id: subjectId }, select: { ownerId: true } }))?.ownerId ?? null;
    case 'GAMING_SESSION': return (await prisma.gamingSession.findUnique({ where: { id: subjectId }, select: { organiserId: true } }))?.organiserId ?? null;
    case 'GAME_INVITE': return (await prisma.gameInvite.findUnique({ where: { id: subjectId }, select: { requesterId: true } }))?.requesterId ?? null;
    case 'ACTIVITY': { const a = await prisma.activity.findUnique({ where: { id: subjectId }, select: { organiserUserId: true, createdById: true } }); return a?.organiserUserId ?? a?.createdById ?? null; }
    case 'COMMUNITY': return (await prisma.community.findUnique({ where: { id: subjectId }, select: { createdById: true } }))?.createdById ?? null;
    default: return null;
  }
}
