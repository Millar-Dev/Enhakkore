import { type AgeGroup, ageGroup, canPrivatelyInteract } from '@enhakkore/shared';
import { prisma } from '../lib/prisma';

/**
 * Single-category spaces whose host deleted their account (Repair 4 Part B, B2).
 *
 * A member-run space belongs to its host's age category (services/ageSafety.ts). Deletion erases the
 * host's date of birth, so without this the space would lose its category: an under-16 group would open
 * to adults. Instead:
 *
 *  - At deletion the host's category is recorded (PlatformSetting `ageSafety.deletedHost:<id>`, no date).
 *    An under-16 host's spaces keep the under-16 category for good; they never become adult spaces.
 *  - Each such space gets a record (`ageSafety.space:<TYPE>:<id>`): when the host left, and which
 *    members posted there from the other category after that (only possible before this repair).
 *  - Members of the other category lose their place at once; a member who turned 16 keeps what was said
 *    before their 16th birthday, an adult who got in through the gap sees nothing (historyEndFor).
 *  - New joining pauses until the safety team reviews the space (Admin → Date-of-birth reviews →
 *    Spaces without a host). Messages from the other category stay hidden from the children until then,
 *    and afterwards unless the team chooses to show them. Nothing is deleted.
 *
 * Spaces whose host was deleted before this repair have no record of the host's category. For them the
 * space counts as under-16 when any active member is under 16 (a host who was a team or partner account,
 * role STAFF, is left as it was: those spaces were all-ages before and go to the review list instead).
 */

export type SpaceType = 'COMMUNITY' | 'ACTIVITY' | 'GATHERING' | 'GAMING_GROUP' | 'GAMING_SESSION' | 'GAME_INVITE';
export type SpaceRef = { type: SpaceType; id: string };
export const SPACE_TYPES: SpaceType[] = ['COMMUNITY', 'ACTIVITY', 'GATHERING', 'GAMING_GROUP', 'GAMING_SESSION', 'GAME_INVITE'];
export const isSpaceType = (value: string | null | undefined): value is SpaceType => !!value && (SPACE_TYPES as string[]).includes(value);

export interface SpaceRecord {
  category: 'UNDER16';
  hostId: string;
  hostGoneAt: string;
  /** Members of the other category who posted after the host left (before this repair). */
  gapAuthorIds: string[];
  reviewedAt?: string | null;
  reviewedById?: string | null;
  /** The team chose to show those messages again. */
  gapVisible?: boolean;
}

const hostKey = (hostId: string) => `ageSafety.deletedHost:${hostId}`;
const spaceKey = (space: SpaceRef) => `ageSafety.space:${space.type}:${space.id}`;
export const SPACE_KEY_PREFIX = 'ageSafety.space:';

async function readSetting(key: string) {
  return (await prisma.platformSetting.findUnique({ where: { key } }))?.value ?? null;
}
async function writeSetting(key: string, value: string) {
  await prisma.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

export async function spaceRecord(space: SpaceRef): Promise<SpaceRecord | null> {
  const raw = await readSetting(spaceKey(space));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SpaceRecord;
  } catch {
    return null;
  }
}
export async function saveSpaceRecord(space: SpaceRef, record: SpaceRecord) {
  await writeSetting(spaceKey(space), JSON.stringify(record));
}

/** Called by account deletion before the date of birth is erased: only the category is kept. */
export async function recordDeletedHost(hostId: string, dateOfBirth: Date | null) {
  await writeSetting(hostKey(hostId), ageGroup(dateOfBirth));
}

/** When a member of the other category stops reading an under-16 space: their 16th birthday, or from the start. */
export function historyEndFor(dateOfBirth: Date | null | undefined, spaceGroup: AgeGroup): Date | null {
  if (spaceGroup !== 'UNDER16') return null;
  const group = ageGroup(dateOfBirth ?? null);
  if (group === 'UNDER16') return null;
  if (group === 'SIXTEEN_PLUS' && dateOfBirth) {
    const dob = new Date(dateOfBirth);
    return new Date(Date.UTC(dob.getUTCFullYear() + 16, dob.getUTCMonth(), dob.getUTCDate()));
  }
  return new Date(0);
}

/** The people who currently take part in a space: its membership rows, and its chat seats. */
export async function activeMemberIds(space: SpaceRef): Promise<string[]> {
  const ids = new Set<string>();
  const add = (rows: { userId: string }[]) => rows.forEach((row) => ids.add(row.userId));
  switch (space.type) {
    case 'COMMUNITY': add(await prisma.communityMember.findMany({ where: { communityId: space.id, status: 'ACTIVE' }, select: { userId: true } })); break;
    case 'ACTIVITY': add(await prisma.activityParticipant.findMany({ where: { activityId: space.id, status: 'APPROVED' }, select: { userId: true } })); break;
    case 'GATHERING': add(await prisma.gatheringRsvp.findMany({ where: { gatheringId: space.id, status: 'GOING' }, select: { userId: true } })); break;
    case 'GAMING_GROUP': add(await prisma.gamingGroupMember.findMany({ where: { groupId: space.id, status: 'ACTIVE' }, select: { userId: true } })); break;
    case 'GAMING_SESSION': add(await prisma.gamingSessionPlayer.findMany({ where: { sessionId: space.id }, select: { userId: true } })); break;
    case 'GAME_INVITE': add(await prisma.gameInviteResponse.findMany({ where: { inviteId: space.id, status: 'ACCEPTED' }, select: { userId: true } })); break;
  }
  const conversation = await prisma.conversation.findUnique({ where: { subjectType_subjectId: { subjectType: space.type, subjectId: space.id } }, select: { members: { where: { leftAt: null }, select: { userId: true } } } });
  if (conversation) add(conversation.members);
  return [...ids];
}

/** The team (owner and staff, never a partner or a deleted account), for the age rules. */
async function teamIds(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { isTeamAccount, TEAM_ROLES } = await import('./ageSafety');
  const rows = await prisma.user.findMany({ where: { id: { in: ids }, role: { in: ['ADMIN', 'STAFF'] }, status: { not: 'DELETED' } }, select: { id: true, role: true, ...TEAM_ROLES } });
  return new Set(rows.filter((row) => isTeamAccount(row)).map((row) => row.id));
}

export interface SpaceCategory {
  group: AgeGroup;
  /** The host's account is deleted (or missing). */
  hostGone: boolean;
  /** No such account at all. */
  hostMissing: boolean;
  /** The host is inside the pause after a change of category (live hosts only). */
  hostCooldown: Date | null;
  /** Joining waits for the safety team's review. */
  paused: boolean;
  record: SpaceRecord | null;
}

/**
 * The category a single-category space belongs to, with `hostId` its host. A live host's own category;
 * for a deleted host the recorded one (see above). Settles an under-16 space without a host the first
 * time it is seen (records it, ends other-category places, alerts the team).
 */
export async function spaceCategory(hostId: string, space?: SpaceRef): Promise<SpaceCategory> {
  const host = await prisma.user.findUnique({ where: { id: hostId }, select: { id: true, status: true, role: true, dateOfBirth: true, ageCategoryChangedAt: true, updatedAt: true } });
  if (!host) return { group: 'UNKNOWN', hostGone: true, hostMissing: true, hostCooldown: null, paused: false, record: null };
  if (host.status !== 'DELETED') return { group: ageGroup(host.dateOfBirth), hostGone: false, hostMissing: false, hostCooldown: host.ageCategoryChangedAt, paused: false, record: null };
  const recorded = await readSetting(hostKey(host.id));
  let group: AgeGroup = 'UNKNOWN';
  if (recorded) group = recorded === 'UNDER16' ? 'UNDER16' : recorded === 'SIXTEEN_PLUS' ? 'SIXTEEN_PLUS' : 'UNKNOWN';
  else if (space && host.role !== 'STAFF' && host.role !== 'ADMIN') {
    // Deleted before this repair: an under-16 space if a child is still in it.
    const members = await activeMemberIds(space);
    const minors = members.length ? await prisma.user.findMany({ where: { id: { in: members }, status: 'ACTIVE' }, select: { dateOfBirth: true } }) : [];
    if (minors.some((m) => ageGroup(m.dateOfBirth) === 'UNDER16')) group = 'UNDER16';
  }
  if (group !== 'UNDER16' || !space) return { group, hostGone: true, hostMissing: false, hostCooldown: null, paused: false, record: null };
  const record = (await spaceRecord(space)) ?? (await settleSpace(space, host.id, host.updatedAt));
  return { group, hostGone: true, hostMissing: false, hostCooldown: null, paused: !record.reviewedAt, record };
}

/**
 * Records an under-16 space whose host has gone, ends the places of members of the other category,
 * and alerts the safety team. Idempotent: an existing record is returned as it is.
 */
export async function settleSpace(space: SpaceRef, hostId: string, hostGoneAt: Date): Promise<SpaceRecord> {
  const existing = await spaceRecord(space);
  if (existing) return existing;
  const conversation = await prisma.conversation.findUnique({ where: { subjectType_subjectId: { subjectType: space.type, subjectId: space.id } }, select: { id: true } });
  // Messages from the other category after the host left (possible only before this repair).
  const later = conversation
    ? await prisma.message.findMany({ where: { conversationId: conversation.id, createdAt: { gt: hostGoneAt }, kind: { not: 'SYSTEM' }, userId: { not: hostId } }, select: { userId: true, createdAt: true, author: { select: { dateOfBirth: true } } } })
    : [];
  const team = await teamIds([...new Set(later.map((m) => m.userId))]);
  const gapAuthorIds = [...new Set(later.filter((m) => !team.has(m.userId) && ageGroup(m.author.dateOfBirth, m.createdAt) !== 'UNDER16').map((m) => m.userId))];
  const record: SpaceRecord = { category: 'UNDER16', hostId, hostGoneAt: hostGoneAt.toISOString(), gapAuthorIds, reviewedAt: null };
  await saveSpaceRecord(space, record);
  const ended = await endOtherCategoryPlaces(space, 'UNDER16', [hostId]);
  const remaining = (await activeMemberIds(space)).filter((id) => id !== hostId).length;
  const hiddenCount = gapAuthorIds.length ? later.filter((m) => gapAuthorIds.includes(m.userId)).length : 0;
  const name = await spaceName(space);
  const { notifyStaff } = await import('./notifications');
  // One notice per space: its name and counts only, never a child's name.
  await notifyStaff('ages.view', {
    type: 'SYSTEM_ALERT',
    title: 'An under-16 space has no host',
    body: [
      `The host of the under-16 ${spaceLabel(space.type)} "${name}" deleted their account. Joining is paused until the safety team reviews it.`,
      `Under 16 still in it: ${remaining}. Aged 16 or over, or unknown, who lost their place: ${ended}.`,
      hiddenCount ? `Messages from people aged 16 or over hidden from the children until review: ${hiddenCount}.` : '',
    ].filter(Boolean).join(' '),
    link: '/admin/age-reviews?tab=spaces',
  }).catch((error) => console.error('[space age] team alert failed', error instanceof Error ? error.message : error));
  return record;
}

/** The space's own name or title, for the safety team. */
export async function spaceName(space: SpaceRef): Promise<string> {
  const pick = async () => {
    switch (space.type) {
      case 'COMMUNITY': return (await prisma.community.findUnique({ where: { id: space.id }, select: { name: true } }))?.name;
      case 'ACTIVITY': return (await prisma.activity.findUnique({ where: { id: space.id }, select: { title: true } }))?.title;
      case 'GATHERING': return (await prisma.gathering.findUnique({ where: { id: space.id }, select: { title: true } }))?.title;
      case 'GAMING_GROUP': return (await prisma.gamingGroup.findUnique({ where: { id: space.id }, select: { name: true } }))?.name;
      case 'GAMING_SESSION': return (await prisma.gamingSession.findUnique({ where: { id: space.id }, select: { title: true } }))?.title;
      case 'GAME_INVITE': return null;
    }
  };
  return (await pick().catch(() => null)) ?? 'Untitled';
}

export function spaceLabel(type: SpaceType) {
  return ({ COMMUNITY: 'group', ACTIVITY: 'activity', GATHERING: 'invitation', GAMING_GROUP: 'gaming group', GAMING_SESSION: 'gaming session', GAME_INVITE: 'gaming invitation' } as const)[type];
}

/**
 * Ends the place of every member of a single-category space who is not in its category (the team
 * excepted): their membership (community, gaming group) and their chat seat, whose history then stops
 * at historyEndFor(). Returns how many people lost their place.
 */
export async function endOtherCategoryPlaces(space: SpaceRef, group: AgeGroup, keep: string[] = [], only?: string[]): Promise<number> {
  const ids = (only ?? (await activeMemberIds(space))).filter((id) => !keep.includes(id));
  if (!ids.length) return 0;
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, dateOfBirth: true } });
  const team = await teamIds(ids);
  const out = users.filter((user) => !team.has(user.id) && !canPrivatelyInteract(group, ageGroup(user.dateOfBirth)));
  if (!out.length) return 0;
  const outIds = out.map((user) => user.id);
  const now = new Date();
  if (space.type === 'COMMUNITY') await prisma.communityMember.updateMany({ where: { communityId: space.id, userId: { in: outIds }, status: 'ACTIVE', role: { not: 'OWNER' } }, data: { status: 'LEFT', role: 'MEMBER' } });
  if (space.type === 'GAMING_GROUP') await prisma.gamingGroupMember.updateMany({ where: { groupId: space.id, userId: { in: outIds }, status: 'ACTIVE', role: { not: 'OWNER' } }, data: { status: 'LEFT', leftAt: now, activeGameKey: null } });
  const conversation = await prisma.conversation.findUnique({ where: { subjectType_subjectId: { subjectType: space.type, subjectId: space.id } }, select: { id: true } });
  if (conversation) {
    const seats = await prisma.conversationMember.findMany({ where: { conversationId: conversation.id, userId: { in: outIds } }, select: { id: true, userId: true, leftAt: true } });
    const { removeFromConversation } = await import('../realtime/socket');
    for (const seat of seats) {
      const end = historyEndFor(out.find((user) => user.id === seat.userId)?.dateOfBirth, group) ?? now;
      const leftAt = seat.leftAt && seat.leftAt < end ? seat.leftAt : end < now ? end : now;
      await prisma.conversationMember.update({ where: { id: seat.id }, data: { leftAt } });
      await removeFromConversation(conversation.id, seat.userId).catch(() => undefined);
    }
  }
  return out.length;
}

/**
 * Prisma `where` (to AND into a message query) hiding, from someone outside the team, messages that
 * members of the other category posted after an under-16 space lost its host, until the team shows them.
 */
export function gapHiddenWhere(record: SpaceRecord | null, viewerIsTeam: boolean) {
  if (!record || viewerIsTeam || record.gapVisible || !record.gapAuthorIds.length) return null;
  return { NOT: { AND: [{ userId: { in: record.gapAuthorIds } }, { createdAt: { gt: new Date(record.hostGoneAt) } }] } };
}

/** Every space a deleted under-16 host ran that is single-category: settled at deletion. */
export async function settleSpacesOfDeletedHost(hostId: string, hostGoneAt = new Date()) {
  if ((await readSetting(hostKey(hostId))) !== 'UNDER16') return 0;
  const spaces = await spacesHostedBy([hostId]);
  for (const space of spaces) await settleSpace(space, hostId, hostGoneAt);
  return spaces.length;
}

/** Single-category spaces whose host is one of `hostIds` (official and team-made ones are all-ages and left out). */
export async function spacesHostedBy(hostIds: string[]): Promise<(SpaceRef & { hostId: string })[]> {
  if (!hostIds.length) return [];
  const [communities, activities, gatherings, groups, sessions] = await Promise.all([
    prisma.community.findMany({ where: { createdById: { in: hostIds }, official: false }, select: { id: true, createdById: true } }),
    prisma.activity.findMany({ where: { source: { not: 'ADMIN' }, OR: [{ organiserUserId: { in: hostIds } }, { organiserUserId: null, createdById: { in: hostIds } }] }, select: { id: true, organiserUserId: true, createdById: true } }),
    prisma.gathering.findMany({ where: { hostId: { in: hostIds } }, select: { id: true, hostId: true } }),
    prisma.gamingGroup.findMany({ where: { ownerId: { in: hostIds } }, select: { id: true, ownerId: true } }),
    prisma.gamingSession.findMany({ where: { organiserId: { in: hostIds } }, select: { id: true, organiserId: true } }),
  ]);
  return [
    ...communities.map((c) => ({ type: 'COMMUNITY' as const, id: c.id, hostId: c.createdById! })),
    ...activities.map((a) => ({ type: 'ACTIVITY' as const, id: a.id, hostId: (a.organiserUserId ?? a.createdById)! })),
    ...gatherings.map((g) => ({ type: 'GATHERING' as const, id: g.id, hostId: g.hostId })),
    ...groups.map((g) => ({ type: 'GAMING_GROUP' as const, id: g.id, hostId: g.ownerId })),
    ...sessions.map((s) => ({ type: 'GAMING_SESSION' as const, id: s.id, hostId: s.organiserId })),
  ];
}

/**
 * For a member-run community, group or study group: when `userId` is of the other category from an
 * under-16 one (they turned 16, or got in while it had no host), their place ends now, before the
 * page decides what they may see. `hostId` is communitySpaceHost() (null when it is all-ages).
 */
export async function settleCommunityViewer(communityId: string, hostId: string | null, userId: string | null | undefined) {
  if (!hostId || !userId || hostId === userId) return;
  const space: SpaceRef = { type: 'COMMUNITY', id: communityId };
  const category = await spaceCategory(hostId, space);
  if (category.group !== 'UNDER16') return;
  await endOtherCategoryPlaces(space, 'UNDER16', [hostId], [userId]);
}
