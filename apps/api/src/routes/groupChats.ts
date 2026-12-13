import { hasPermission } from '@enhakkore/shared';
import { PREDICTIONS_COMMUNITY_KEY } from '../services/predictions';
import { Router } from 'express';
import { z } from 'zod';
import { ApiError, route } from '../lib/http';
import { prisma } from '../lib/prisma';
import { messagePage, finishPage } from '../services/messageCursor';
import { requireAuth, type AuthUser } from '../middleware/auth';
import { audit } from '../services/audit';
import { notify, notifyMany } from '../services/notifications';
import { broadcastMessage } from '../realtime/socket';
import { toMessage } from '../serializers';
import { looksLikeExactLocation } from './gaming';
import { OWNER_ALIAS, isHiddenOwner, warmOwnerPresence } from '../services/ownerPresence';
import { outsideLink, sexualImages, sexualText, strike, uploadedFile } from '../services/safety';
import { ageGroup, canPrivatelyInteract } from '../services/ageSafety';

/**
 * Group chats for events, activities and communities.
 *
 * They use the same Conversation / Message tables and live socket channel as
 * trip groups. Who may read and post is worked out from the listing every
 * time: confirmed participants and members, the organiser, and staff who
 * manage that kind of listing (for moderation). The organiser switches the
 * chat on or off; switched off, history stays but nobody can post.
 */
export const groupChatsRouter = Router();
groupChatsRouter.use(requireAuth, warmOwnerPresence);

const SUBJECTS = ['ACTIVITY', 'EVENT', 'COMMUNITY', 'TOURNAMENT', 'GAMING_GROUP', 'GAME_INVITE', 'GAME_MATCH', 'GAMING_SESSION', 'GATHERING'] as const;
type Subject = (typeof SUBJECTS)[number];
const MODULE: Record<Subject, string> = { ACTIVITY: 'activities', EVENT: 'events', COMMUNITY: 'communities', TOURNAMENT: 'gaming', GAMING_GROUP: 'gaming', GAME_INVITE: 'gaming', GAME_MATCH: 'gaming', GAMING_SESSION: 'gaming', GATHERING: 'experiences' };
/** Subjects whose chat cannot be switched off by an organiser (it is part of the feature). */
const ALWAYS_ON: Subject[] = ['TOURNAMENT', 'GAMING_GROUP', 'GAME_INVITE', 'GAME_MATCH', 'GAMING_SESSION'];

interface Access {
  title: string;
  href: string;
  enabled: boolean;
  isMember: boolean;
  isOrganiser: boolean;
  isStaff: boolean;
  organiserUserId: string | null;
  /** Muted by a group moderator: can read, cannot post for now. */
  muted?: boolean;
  /** For the inbox filters: COMMUNITY | STUDY_GROUP | ACTIVITY | EVENT | TOURNAMENT | TEAM | GAMING_TEMP | MATCH | COMPETITION */
  category?: string;
  /** Shown under Account → Gaming → Chats. */
  gaming?: boolean;
  /** The game's name, for the gaming chat list. */
  game?: string | null;
  /** Experiences section of the listing (SPORTS, ARTS…), for the Chats filters. */
  section?: string | null;
  /** A picture for the inbox row. */
  image?: string | null;
}

async function access(subjectType: Subject, subjectId: string, viewer: AuthUser): Promise<Access | null> {
  let isStaff = hasPermission(viewer.permissions, `${MODULE[subjectType]}.edit`) && viewer.scope !== 'OWN';
  if (subjectType === 'ACTIVITY') {
    const activity = await prisma.activity.findUnique({ where: { id: subjectId }, select: { title: true, slug: true, chatEnabled: true, organiserUserId: true, categoryId: true, coverImage: true } });
    if (!activity) return null;
    // An activity in the Gaming section also shows under Gaming Hub → Chats.
    const category = activity.categoryId ? await prisma.category.findUnique({ where: { id: activity.categoryId }, select: { section: true, kind: true, name: true } }) : null;
    const gamingActivity = category?.section === 'GAMING' || category?.kind === 'GAME';
    const [participant, session] = await Promise.all([
      prisma.activityParticipant.findFirst({ where: { activityId: subjectId, userId: viewer.id, status: 'APPROVED' }, select: { id: true } }),
      prisma.sessionRegistration.findFirst({ where: { userId: viewer.id, status: 'REGISTERED', session: { activityId: subjectId } }, select: { id: true } }),
    ]);
    return { title: activity.title, href: `/activities/${activity.slug}`, enabled: activity.chatEnabled, isMember: !!(participant || session), isOrganiser: activity.organiserUserId === viewer.id, isStaff, organiserUserId: activity.organiserUserId, category: 'ACTIVITY', gaming: gamingActivity, game: category?.kind === 'GAME' ? category.name : null, section: category?.section ?? null, image: activity.coverImage };
  }
  if (subjectType === 'EVENT') {
    const event = await prisma.event.findUnique({ where: { id: subjectId }, select: { title: true, slug: true, chatEnabled: true, managerId: true, poster: true, category: { select: { section: true } } } });
    if (!event) return null;
    const registration = await prisma.eventRegistration.findFirst({ where: { eventId: subjectId, userId: viewer.id, status: 'CONFIRMED' }, select: { id: true } });
    return { title: event.title, href: `/events/${event.slug}`, enabled: event.chatEnabled, isMember: !!registration, isOrganiser: !!event.managerId && event.managerId === viewer.id, isStaff, organiserUserId: event.managerId, category: 'EVENT', section: event.category?.section ?? 'EVENTS', image: event.poster };
  }
  if (subjectType === 'TOURNAMENT') {
    const tournament = await prisma.tournament.findUnique({ where: { id: subjectId }, select: { title: true, slug: true, createdById: true, status: true } });
    if (!tournament || ['HIDDEN', 'SUSPENDED'].includes(tournament.status) && !isStaff) return null;
    const entry = await prisma.tournamentEntry.findFirst({ where: { tournamentId: subjectId, status: { in: ['REGISTERED', 'CONFIRMED'] }, OR: [{ captainId: viewer.id }, { members: { some: { userId: viewer.id } } }] }, select: { id: true } });
    return { title: tournament.title, href: `/experiences/gaming/${tournament.slug}`, enabled: !['CANCELLED', 'ARCHIVED'].includes(tournament.status), isMember: !!entry, isOrganiser: tournament.createdById === viewer.id, isStaff, organiserUserId: tournament.createdById, category: 'TOURNAMENT', gaming: true };
  }
  if (subjectType === 'GAMING_SESSION') {
    const session = await prisma.gamingSession.findUnique({ where: { id: subjectId }, select: { title: true, slug: true, game: true, organiserId: true, status: true, startsAt: true } });
    if (!session || (session.status === 'HIDDEN' && !isStaff)) return null;
    const player = await prisma.gamingSessionPlayer.findUnique({ where: { sessionId_userId: { sessionId: subjectId, userId: viewer.id } }, select: { id: true } });
    return { title: session.title, href: `/experiences/gaming/sessions/${session.slug}`, enabled: session.status !== 'CANCELLED', isMember: !!player, isOrganiser: session.organiserId === viewer.id, isStaff, organiserUserId: session.organiserId, category: 'SESSION', gaming: true, game: session.game };
  }
  if (subjectType === 'GAMING_GROUP') {
    const group = await prisma.gamingGroup.findUnique({ where: { id: subjectId }, select: { name: true, slug: true, kind: true, ownerId: true, status: true, gameRef: { select: { name: true } }, game: true } });
    if (!group) return null;
    const me = await prisma.gamingGroupMember.findUnique({ where: { groupId_userId: { groupId: subjectId, userId: viewer.id } } });
    const active = me?.status === 'ACTIVE';
    return { title: group.name, href: `/experiences/gaming/groups/${group.slug}`, enabled: group.status === 'ACTIVE', isMember: active, isOrganiser: active && (me!.role === 'OWNER' || me!.role === 'CAPTAIN'), isStaff, organiserUserId: group.ownerId, category: group.kind === 'GUILD' ? 'GUILD' : 'TEAM', gaming: true, game: group.gameRef?.name ?? group.game };
  }
  if (subjectType === 'GAME_INVITE') {
    const invite = await prisma.gameInvite.findUnique({ where: { id: subjectId } });
    if (!invite) return null;
    const accepted = await prisma.gameInviteResponse.findUnique({ where: { inviteId_userId: { inviteId: subjectId, userId: viewer.id } } });
    const conversation = invite.conversationId ? await prisma.conversation.findUnique({ where: { id: invite.conversationId }, select: { expiresAt: true } }) : null;
    const open = !conversation?.expiresAt || conversation.expiresAt.getTime() > Date.now();
    return { title: `${invite.game} · temporary chat`, href: `/gaming/invites/${invite.id}`, enabled: open && invite.status !== 'CANCELLED', isMember: accepted?.status === 'ACCEPTED', isOrganiser: invite.requesterId === viewer.id, isStaff, organiserUserId: invite.requesterId, category: 'GAMING_TEMP', gaming: true, game: invite.game };
  }
  if (subjectType === 'GAME_MATCH') {
    return matchAccess(subjectId, viewer, isStaff);
  }
  if (subjectType === 'GATHERING') {
    // Social & Nightlife: the host and confirmed (Going) guests, when the host has switched chat on.
    const g = await prisma.gathering.findUnique({ where: { id: subjectId }, select: { title: true, slug: true, chatEnabled: true, status: true, hostId: true, photos: true, coverIndex: true } });
    if (!g) return null;
    const rsvp = await prisma.gatheringRsvp.findUnique({ where: { gatheringId_userId: { gatheringId: subjectId, userId: viewer.id } }, select: { status: true } });
    let cover: string | null = null;
    try { const list = JSON.parse(g.photos) as string[]; cover = list[g.coverIndex] ?? list[0] ?? null; } catch { /* no photo */ }
    return { title: g.title, href: `/experiences/nightlife/${g.slug}`, enabled: g.chatEnabled && g.status === 'PUBLISHED', isMember: rsvp?.status === 'GOING', isOrganiser: g.hostId === viewer.id, isStaff, organiserUserId: g.hostId, category: 'INVITE', section: 'NIGHTLIFE', image: cover };
  }
  const community = await prisma.community.findUnique({ where: { id: subjectId }, select: COMMUNITY_SELECT });
  if (!community) return null;
  const member = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: subjectId, userId: viewer.id } } });
  return communityAccess(community, member, viewer, isStaff);
}

const COMMUNITY_SELECT = { id: true, name: true, slug: true, chatEnabled: true, createdById: true, kind: true, status: true, coverImage: true, parentId: true, defaultKey: true, category: { select: { kind: true, name: true, section: true } } } as const;
type CommunityRow = NonNullable<Awaited<ReturnType<typeof prisma.community.findUnique<{ where: { id: string }; select: typeof COMMUNITY_SELECT }>>>>;
type CommunityMemberRow = { status: string; role: string; mutedUntil: Date | null } | null;

/** What a member may do in a community chat, from rows already loaded (shared by one chat and the chat list). */
async function communityAccess(community: CommunityRow, member: CommunityMemberRow, viewer: AuthUser, isStaff: boolean): Promise<Access> {
  // The predictions team (Predictions Manager role) runs the Predictions Community chat and its groups.
  if (!isStaff && hasPermission(viewer.permissions, 'predictions.edit') && viewer.scope !== 'OWN') {
    const parentKey = community.parentId ? (await prisma.community.findUnique({ where: { id: community.parentId }, select: { defaultKey: true } }))?.defaultKey : null;
    if (community.defaultKey === PREDICTIONS_COMMUNITY_KEY || parentKey === PREDICTIONS_COMMUNITY_KEY) isStaff = true;
  }
  const active = member?.status === 'ACTIVE';
  const muted = !!member?.mutedUntil && member.mutedUntil.getTime() > Date.now();
  return { title: community.name, href: `/experiences/communities/${community.slug}`, enabled: community.chatEnabled && community.status !== 'SUSPENDED', isMember: active, isOrganiser: active && (member?.role === 'MODERATOR' || member?.role === 'ADMIN' || member?.role === 'OWNER'), isStaff, organiserUserId: community.createdById, muted, category: community.kind === 'STUDY_GROUP' ? 'STUDY_GROUP' : 'COMMUNITY', gaming: community.category?.kind === 'GAME', game: community.category?.kind === 'GAME' ? community.category.name : null, section: community.kind === 'STUDY_GROUP' ? 'LEARNING' : community.category?.section ?? null, image: community.coverImage };
}

/**
 * A Match Finder match: the two players, once accepted. A guild match: the
 * players each guild put forward, plus each guild's Leader and the Elders
 * allowed to run competitions.
 */
async function matchAccess(matchId: string, viewer: AuthUser, isStaff: boolean): Promise<Access | null> {
  const match = await prisma.gameMatch.findUnique({ where: { id: matchId }, include: { game: { select: { name: true } }, roster: { where: { userId: viewer.id } } } });
  if (!match) return null;
  const open = ['ACCEPTED', 'COMPLETED'].includes(match.status);
  if (match.kind === 'PLAYER') {
    const users = await prisma.user.findMany({ where: { id: { in: [match.homeUserId!, match.awayUserId!] } }, select: { id: true, name: true, username: true } });
    const label = (id: string | null) => { const u = users.find((x) => x.id === id); return u?.username ? `@${u.username}` : u?.name.split(' ')[0] ?? 'Player'; };
    const isMember = viewer.id === match.homeUserId || viewer.id === match.awayUserId;
    return { title: `${match.game.name}: ${label(match.homeUserId)} vs ${label(match.awayUserId)}`, href: `/experiences/gaming/matches/${match.id}`, enabled: open, isMember: isMember && open, isOrganiser: false, isStaff, organiserUserId: null, category: 'MATCH', gaming: true, game: match.game.name };
  }
  const guilds = await prisma.gamingGroup.findMany({ where: { id: { in: [match.homeGuildId!, match.awayGuildId!] } }, select: { id: true, name: true, verification: true } });
  const leads = await prisma.gamingGroupMember.findMany({ where: { userId: viewer.id, status: 'ACTIVE', groupId: { in: guilds.map((g) => g.id) }, role: { in: ['OWNER', 'CAPTAIN'] } } });
  const canRun = leads.some((m) => m.role === 'OWNER' || m.permissions.includes('COMPETITIONS'));
  const name = (id: string | null) => guilds.find((g) => g.id === id)?.name ?? 'Guild';
  return { title: `${name(match.homeGuildId)} vs ${name(match.awayGuildId)}`, href: `/experiences/gaming/matches/${match.id}`, enabled: open, isMember: open && (match.roster.length > 0 || canRun), isOrganiser: canRun, isStaff, organiserUserId: null, category: 'COMPETITION', gaming: true, game: match.game.name };
}

async function loadConversation(id: string, viewer: AuthUser) {
  const conversation = await prisma.conversation.findUnique({ where: { id } });
  if (!conversation || !conversation.subjectType || !conversation.subjectId) throw ApiError.notFound('That group chat does not exist.');
  const subjectType = conversation.subjectType as Subject;
  const info = await access(subjectType, conversation.subjectId, viewer);
  // Someone without a place in the group does not learn that it exists.
  if (!info || (!info.isMember && !info.isOrganiser && !info.isStaff)) {
    // Left or removed from a guild or team: their own history up to that moment stays readable, nothing newer.
    const past = await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: id, userId: viewer.id } } });
    if (info && past?.leftAt) return { conversation, subjectType, info, canPost: false, canModerate: false, historyUntil: past.leftAt };
    // Lost their place (cancelled, removed): drop the live-channel membership too.
    await prisma.conversationMember.deleteMany({ where: { conversationId: id, userId: viewer.id } });
    throw ApiError.notFound('That group chat does not exist.');
  }
  // The team (staff with access) can post too, so the Super Admin is never locked out of a group they oversee.
  // A closed community chat still reads; its owner, admins and the team can post (announcements and notices).
  const canPost = (info.isMember || info.isOrganiser || info.isStaff) && (info.enabled || (subjectType === 'COMMUNITY' && (info.isOrganiser || info.isStaff))) && !conversation.archivedAt && !info.muted;
  // Everyone allowed in is also on the live channel, so the connection never waits on a first visit.
  await prisma.conversationMember
    .upsert({ where: { conversationId_userId: { conversationId: id, userId: viewer.id } }, create: { conversationId: id, userId: viewer.id, role: info.isOrganiser || info.isStaff ? 'ORGANIZER' : 'TRAVELER' }, update: {} })
    .catch(() => undefined);
  const canModerate = info.isOrganiser || info.isStaff;
  return { conversation, subjectType, info, canPost, canModerate, historyUntil: null as Date | null };
}

/** Runs `work` over `list`, at most `limit` at a time, and returns the results in the list's order. */
async function inBatches<T, R>(list: T[], work: (item: T) => Promise<R>, limit: number): Promise<R[]> {
  const results = new Array<R>(list.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) {
      const index = next++;
      results[index] = await work(list[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

/** Group chats the viewer can open: every listing they take part in that has chat switched on. */
groupChatsRouter.get(
  '/',
  route(async (req, res) => {
    const userId = req.auth!.id;
    const [participants, sessions, events, communities, organised] = await Promise.all([
      prisma.activityParticipant.findMany({ where: { userId, status: 'APPROVED', activity: { chatEnabled: true } }, select: { activityId: true } }),
      prisma.sessionRegistration.findMany({ where: { userId, status: 'REGISTERED', session: { activity: { chatEnabled: true } } }, select: { session: { select: { activityId: true } } } }),
      prisma.eventRegistration.findMany({ where: { userId, status: 'CONFIRMED', event: { chatEnabled: true } }, select: { eventId: true } }),
      prisma.communityMember.findMany({ where: { userId, status: 'ACTIVE', community: { status: { in: ['PUBLISHED', 'RESTRICTED'] } } }, select: { communityId: true } }),
      prisma.activity.findMany({ where: { organiserUserId: userId, chatEnabled: true }, select: { id: true } }),
    ]);
    const subjects: { subjectType: Subject; subjectId: string }[] = [
      ...new Set([...participants.map((r) => r.activityId), ...sessions.map((r) => r.session.activityId), ...organised.map((r) => r.id)]),
    ].map((subjectId) => ({ subjectType: 'ACTIVITY' as const, subjectId }));
    subjects.push(...[...new Set(events.map((r) => r.eventId))].map((subjectId) => ({ subjectType: 'EVENT' as const, subjectId })));
    subjects.push(...communities.map((r) => ({ subjectType: 'COMMUNITY' as const, subjectId: r.communityId })));
    // Social & Nightlife chats: hosting, or Going, with chat on.
    const gatherings = await prisma.gathering.findMany({ where: { chatEnabled: true, status: 'PUBLISHED', OR: [{ hostId: userId }, { rsvps: { some: { userId, status: 'GOING' } } }] }, select: { id: true }, take: 60 });
    subjects.push(...gatherings.map((r) => ({ subjectType: 'GATHERING' as const, subjectId: r.id })));
    const [entries, createdTournaments, gamingGroups, invites, gamingSessions] = await Promise.all([
      prisma.tournamentEntry.findMany({ where: { status: { in: ['REGISTERED', 'CONFIRMED'] }, OR: [{ captainId: userId }, { members: { some: { userId } } }], tournament: { status: { in: ['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'IN_PROGRESS', 'COMPLETED'] } } }, select: { tournamentId: true } }),
      prisma.tournament.findMany({ where: { createdById: userId, status: { in: ['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'IN_PROGRESS', 'COMPLETED'] } }, select: { id: true } }),
      prisma.gamingGroupMember.findMany({ where: { userId, status: 'ACTIVE', group: { status: 'ACTIVE' } }, select: { groupId: true } }),
      prisma.gameInvite.findMany({ where: { OR: [{ requesterId: userId }, { responses: { some: { userId, status: 'ACCEPTED' } } }], createdAt: { gt: new Date(Date.now() - 2 * 86_400_000) } }, select: { id: true } }),
      prisma.gamingSession.findMany({ where: { status: { in: ['OPEN', 'FULL', 'COMPLETED'] }, startsAt: { gt: new Date(Date.now() - 3 * 86_400_000) }, OR: [{ organiserId: userId }, { players: { some: { userId } } }] }, select: { id: true }, take: 40 }),
    ]);
    subjects.push(...gamingSessions.map((r) => ({ subjectType: 'GAMING_SESSION' as const, subjectId: r.id })));
    subjects.push(...[...new Set([...entries.map((r) => r.tournamentId), ...createdTournaments.map((r) => r.id)])].map((subjectId) => ({ subjectType: 'TOURNAMENT' as const, subjectId })));
    subjects.push(...gamingGroups.map((r) => ({ subjectType: 'GAMING_GROUP' as const, subjectId: r.groupId })));
    subjects.push(...invites.map((r) => ({ subjectType: 'GAME_INVITE' as const, subjectId: r.id })));
    // Match Finder matches and guild matches this member plays in or runs.
    const runGuilds = (await prisma.gamingGroupMember.findMany({ where: { userId, status: 'ACTIVE', role: { in: ['OWNER', 'CAPTAIN'] } }, select: { groupId: true } })).map((r) => r.groupId);
    const matches = await prisma.gameMatch.findMany({
      where: { status: { in: ['ACCEPTED', 'COMPLETED'] }, OR: [{ homeUserId: userId }, { awayUserId: userId }, { roster: { some: { userId } } }, ...(runGuilds.length ? [{ homeGuildId: { in: runGuilds } }, { awayGuildId: { in: runGuilds } }] : [])] },
      select: { id: true },
      orderBy: { updatedAt: 'desc' },
      take: 60,
    });
    subjects.push(...matches.map((r) => ({ subjectType: 'GAME_MATCH' as const, subjectId: r.id })));
    // Chats they have left or were removed from: kept as read-only history.
    const formerRows = await prisma.conversationMember.findMany({ where: { userId, leftAt: { not: null } }, include: { conversation: { select: { id: true, subjectType: true, subjectId: true } } }, take: 40, orderBy: { leftAt: 'desc' } });
    const only = typeof req.query.type === 'string' ? req.query.type.toUpperCase() : '';
    const seen = new Set(subjects.map((x) => `${x.subjectType}:${x.subjectId}`));

    // Each chat needs a few lookups; doing them a handful at a time instead of one after another
    // keeps the list quick for members of many groups. Results keep the same order.
    // Load everything for the list in a few combined lookups rather than several per chat:
    // with many communities, one-by-one lookups kept the database busy for seconds.
    const viewer = req.auth!;
    const infos = new Map<string, Access | null>();
    const key = (s: { subjectType: string; subjectId: string }) => `${s.subjectType}:${s.subjectId}`;
    const communityIds = subjects.filter((x) => x.subjectType === 'COMMUNITY').map((x) => x.subjectId);
    if (communityIds.length) {
      const [rows, members] = await Promise.all([
        prisma.community.findMany({ where: { id: { in: communityIds } }, select: COMMUNITY_SELECT }),
        prisma.communityMember.findMany({ where: { userId, communityId: { in: communityIds } }, select: { communityId: true, status: true, role: true, mutedUntil: true } }),
      ]);
      const memberOf = new Map(members.map((m) => [m.communityId, m]));
      const communityStaff = hasPermission(viewer.permissions, `${MODULE.COMMUNITY}.edit`) && viewer.scope !== 'OWN';
      for (const row of rows) infos.set(`COMMUNITY:${row.id}`, await communityAccess(row, memberOf.get(row.id) ?? null, viewer, communityStaff));
      for (const id of communityIds) if (!infos.has(`COMMUNITY:${id}`)) infos.set(`COMMUNITY:${id}`, null);
    }
    // Activities, events, gaming and invitations are usually few; looked up two at a time.
    await inBatches(subjects.filter((x) => !infos.has(key(x))), async (subject) => {
      infos.set(key(subject), await access(subject.subjectType, subject.subjectId, viewer));
    }, 2);

    const visible = subjects.filter((subject) => {
      const info = infos.get(key(subject));
      return !!info && !(only && info.category !== only && !(only === 'GAMING' && info.gaming));
    });
    const bySubject = new Map<string, { id: string }>();
    const types = [...new Set(visible.map((x) => x.subjectType))];
    if (types.length) {
      const conversations = await prisma.conversation.findMany({
        where: { OR: types.map((t) => ({ subjectType: t, subjectId: { in: visible.filter((x) => x.subjectType === t).map((x) => x.subjectId) } })) },
        select: { id: true, subjectType: true, subjectId: true },
      });
      for (const c of conversations) bySubject.set(`${c.subjectType}:${c.subjectId}`, c);
    }
    // Tournament and team chats exist for everyone in them from the start.
    for (const subject of visible) {
      if (bySubject.has(key(subject)) || !(subject.subjectType === 'TOURNAMENT' || subject.subjectType === 'GAMING_GROUP' || subject.subjectType === 'GAMING_SESSION')) continue;
      const created = await prisma.conversation
        .create({ data: { ...subject, title: infos.get(key(subject))!.title }, select: { id: true } })
        .catch(async () => prisma.conversation.findUnique({ where: { subjectType_subjectId: subject }, select: { id: true } }));
      if (created) bySubject.set(key(subject), created);
    }
    const ids = [...bySubject.values()].map((c) => c.id);
    const [memberships, latest] = ids.length
      ? await Promise.all([
          prisma.conversationMember.findMany({ where: { userId, conversationId: { in: ids } }, select: { conversationId: true, lastReadAt: true } }),
          prisma.message.groupBy({ by: ['conversationId'], where: { conversationId: { in: ids } }, _max: { createdAt: true } }),
        ])
      : [[], []];
    const lastReadOf = new Map(memberships.map((m) => [m.conversationId, m.lastReadAt]));
    const withMessages = latest.filter((l) => l._max.createdAt);
    const lastRows = withMessages.length
      ? await prisma.message.findMany({ where: { OR: withMessages.map((l) => ({ conversationId: l.conversationId, createdAt: l._max.createdAt! })) }, include: { author: true }, orderBy: { id: 'desc' } })
      : [];
    const lastOf = new Map<string, (typeof lastRows)[number]>();
    for (const m of lastRows) if (!lastOf.has(m.conversationId)) lastOf.set(m.conversationId, m);
    // Unread: nothing newer than the last read means none; never opened means every message from others.
    const unread = new Map<string, number>();
    const neverRead = withMessages.filter((l) => !lastReadOf.get(l.conversationId)).map((l) => l.conversationId);
    if (neverRead.length) {
      const counts = await prisma.message.groupBy({ by: ['conversationId'], where: { conversationId: { in: neverRead }, userId: { not: userId } }, _count: { _all: true } });
      for (const c of counts) unread.set(c.conversationId, c._count._all);
    }
    const sinceRead = withMessages.filter((l) => { const read = lastReadOf.get(l.conversationId); return !!read && l._max.createdAt! > read; });
    await inBatches(sinceRead, async (l) => {
      unread.set(l.conversationId, await prisma.message.count({ where: { conversationId: l.conversationId, userId: { not: userId }, createdAt: { gt: lastReadOf.get(l.conversationId)! } } }));
    }, 2);

    const current = visible.map((subject) => {
      const info = infos.get(key(subject))!;
      const conversation = bySubject.get(key(subject)) ?? null;
      const last = conversation ? lastOf.get(conversation.id) ?? null : null;
      const unreadCount = conversation ? unread.get(conversation.id) ?? 0 : 0;
      return { ...subject, category: info.category ?? subject.subjectType, gaming: !!info.gaming, game: info.game ?? null, section: info.gaming ? 'GAMING' : info.section ?? null, image: info.image ?? null, archived: false, id: conversation?.id ?? null, title: info.title, href: info.href, unreadCount, lastMessage: last ? toMessage(last, info.organiserUserId) : null };
    });
    const former = await inBatches(formerRows, async (row) => {
      const subject = { subjectType: row.conversation.subjectType as Subject, subjectId: row.conversation.subjectId! };
      if (!subject.subjectId || seen.has(`${subject.subjectType}:${subject.subjectId}`) || !SUBJECTS.includes(subject.subjectType)) return null;
      const info = await access(subject.subjectType, subject.subjectId, req.auth!);
      if (!info || (info.isMember && info.enabled)) return null;
      if (only && info.category !== only && !(only === 'GAMING' && info.gaming)) return null;
      const last = await prisma.message.findFirst({ where: { conversationId: row.conversationId, createdAt: { lte: row.leftAt! } }, orderBy: { createdAt: 'desc' }, include: { author: true } });
      return { ...subject, category: info.category ?? subject.subjectType, gaming: !!info.gaming, game: info.game ?? null, section: info.gaming ? 'GAMING' : info.section ?? null, image: info.image ?? null, archived: true, id: row.conversationId, title: info.title, href: info.href, unreadCount: 0, lastMessage: last ? toMessage(last, info.organiserUserId) : null };
    }, 2);
    const items = [...current, ...former].filter((item): item is NonNullable<typeof item> => item !== null);
    items.sort((a, b) => (b.lastMessage?.createdAt ?? '').localeCompare(a.lastMessage?.createdAt ?? ''));
    res.json({ items });
  }),
);

const subjectSchema = z.object({ subjectType: z.enum(SUBJECTS), subjectId: z.string().min(5).max(60) });

/** Opens (creating on first use) the chat for a listing, and joins the viewer to its live channel. */
groupChatsRouter.post(
  '/open',
  route(async (req, res) => {
    const subject = subjectSchema.parse(req.body);
    const info = await access(subject.subjectType, subject.subjectId, req.auth!);
    if (!info || (!info.isMember && !info.isOrganiser && !info.isStaff)) throw ApiError.forbidden('Only confirmed participants can open this group chat.');
    // A closed community chat still opens read-only, so members can follow the announcements.
    if (!info.enabled && !info.isOrganiser && !info.isStaff && subject.subjectType !== 'COMMUNITY') throw ApiError.forbidden('The organiser has not switched on the group chat.');
    let conversation = await prisma.conversation.findUnique({ where: { subjectType_subjectId: subject } });
    if (!conversation) {
      conversation = await prisma.conversation
        .create({ data: { ...subject, title: info.title } })
        .catch(async () => (await prisma.conversation.findUnique({ where: { subjectType_subjectId: subject } }))!);
    }
    if (info.isMember || info.isOrganiser || info.isStaff) {
      await prisma.conversationMember.upsert({
        where: { conversationId_userId: { conversationId: conversation.id, userId: req.auth!.id } },
        create: { conversationId: conversation.id, userId: req.auth!.id, role: info.isOrganiser || info.isStaff ? 'ORGANIZER' : 'TRAVELER' },
        update: {},
      });
    }
    res.json({ id: conversation.id });
  }),
);

/** The organiser (or staff) switches the chat on or off. */
groupChatsRouter.post(
  '/settings',
  route(async (req, res) => {
    const input = subjectSchema.extend({ enabled: z.boolean() }).parse(req.body);
    const info = await access(input.subjectType, input.subjectId, req.auth!);
    if (!info || (!info.isOrganiser && !info.isStaff)) throw ApiError.forbidden('Only the organiser can change the group chat.');
    if (ALWAYS_ON.includes(input.subjectType)) throw ApiError.badRequest('This chat is part of the listing and stays on. Close it instead.');
    const data = { chatEnabled: input.enabled };
    if (input.subjectType === 'ACTIVITY') await prisma.activity.update({ where: { id: input.subjectId }, data });
    if (input.subjectType === 'EVENT') await prisma.event.update({ where: { id: input.subjectId }, data });
    if (input.subjectType === 'COMMUNITY') await prisma.community.update({ where: { id: input.subjectId }, data });
    await audit(req, { action: 'update', entityType: MODULE[input.subjectType], entityId: input.subjectId, summary: `Group chat ${input.enabled ? 'switched on' : 'switched off'} for ${info.title}` });
    res.json({ enabled: input.enabled });
  }),
);

/** Public view of a member in the chat: username and first name only. */
function author(user: { id: string; name: string; username: string | null; avatarUrl: string | null; role: string }) {
  // The website owner, while invisible, speaks as Enhakkore.
  if (isHiddenOwner(user.id)) return { id: user.id, name: OWNER_ALIAS.name, avatarUrl: OWNER_ALIAS.avatarUrl, role: 'STAFF', official: true };
  return { id: user.id, name: user.username ? `@${user.username}` : user.name.split(' ')[0], avatarUrl: user.avatarUrl, role: user.role };
}

groupChatsRouter.get(
  '/:id',
  route(async (req, res) => {
    const { conversation, subjectType, info, canPost, canModerate, historyUntil } = await loadConversation(req.params.id, req.auth!);
    const [members, pinned] = await Promise.all([
      prisma.conversationMember.findMany({ where: { conversationId: conversation.id }, include: { user: { select: { id: true, name: true, username: true, avatarUrl: true, role: true } } }, orderBy: { joinedAt: 'asc' } }),
      prisma.message.findMany({ where: { conversationId: conversation.id, pinned: true }, include: { author: true }, orderBy: { createdAt: 'desc' } }),
    ]);
    // Communities and groups: their picture, which kind they are and who runs them, for the chat header and "(Admin)" labels.
    const place = subjectType === 'COMMUNITY' ? await prisma.community.findUnique({ where: { id: conversation.subjectId! }, select: { kind: true, logoUrl: true, coverImage: true, slug: true } }) : null;
    const leaders = place ? (await prisma.communityMember.findMany({ where: { communityId: conversation.subjectId!, status: 'ACTIVE', role: { in: ['OWNER', 'ADMIN', 'MODERATOR'] } }, select: { userId: true, role: true } })).filter((m) => !isHiddenOwner(m.userId) || m.userId === req.auth!.id) : [];
    const adminIds = place ? leaders.filter((m) => m.role !== 'MODERATOR').map((m) => m.userId) : info.organiserUserId ? [info.organiserUserId] : [];
    const viewerRole = place ? (await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: conversation.subjectId!, userId: req.auth!.id } }, select: { role: true, status: true } })) : null;
    res.json({
      id: conversation.id,
      subjectType,
      image: place?.logoUrl ?? place?.coverImage ?? info.image ?? null,
      kindLabel: place ? ({ COMMUNITY: 'Community', GROUP: 'Group', STUDY_GROUP: 'Study group' } as Record<string, string>)[place.kind] ?? 'Group' : ({ ACTIVITY: 'Activity', EVENT: 'Event', INVITE: 'Invitation' } as Record<string, string>)[String(info.category)] ?? 'Group',
      communitySlug: place?.slug ?? null,
      adminIds,
      // Owner, admins and moderators of the community or group (what a member sheet offers depends on them).
      roles: Object.fromEntries(leaders.map((m) => [m.userId, m.role])),
      viewerRole: viewerRole?.status === 'ACTIVE' ? viewerRole.role : null,
      isStaff: info.isStaff,
      subjectId: conversation.subjectId,
      title: info.title,
      href: info.href,
      enabled: info.enabled,
      archivedAt: conversation.archivedAt,
      // Set when the viewer left or was removed: what they see is read-only history up to then.
      historyUntil,
      canPost,
      canModerate,
      muted: !!info.muted,
      viewerIsOrganiser: info.isOrganiser,
      members: members.filter((member) => !isHiddenOwner(member.user.id) || member.user.id === req.auth!.id).map((member) => ({ ...author(member.user), groupRole: member.role })),
      // For a community or group: everyone who belongs to it, not only those who opened the chat.
      memberCount: subjectType === 'COMMUNITY' ? await prisma.communityMember.count({ where: { communityId: conversation.subjectId!, status: 'ACTIVE' } }) : members.length,
      pinned: pinned.map((message) => ({ ...toMessage(message, info.organiserUserId), author: { ...author(message.author), isOrganizer: message.author.id === info.organiserUserId } })),
    });
  }),
);

groupChatsRouter.get(
  '/:id/messages',
  route(async (req, res) => {
    const { conversation, info, historyUntil } = await loadConversation(req.params.id, req.auth!);
    const page = await messagePage(conversation.id, req.query);
    const blocked = (await prisma.block.findMany({ where: { blockerId: req.auth!.id }, select: { blockedId: true } })).map((row) => row.blockedId);
    const found = await prisma.message.findMany({
      where: {
        AND: [
          { conversationId: conversation.id },
          page.where,
          // Former members read only what was said while they were in.
          ...(historyUntil ? [{ createdAt: { lte: historyUntil } }] : []),
          ...(blocked.length ? [{ userId: { notIn: blocked } }] : []),
        ],
      },
      include: { author: true, reactions: { select: { emoji: true, userId: true } } },
      orderBy: page.orderBy,
      take: page.take,
    });
    const { rows: messages, hasMore } = finishPage(found, page);
    // Team members reading a group they are not part of: restricted, and written to the audit log.
    if (info.isStaff && !info.isMember && !info.isOrganiser && !page.usedCursor) {
      await audit(req, { action: 'view', entityType: 'conversations', entityId: conversation.id, summary: `Opened the group chat “${info.title}” as a team member (moderation)`, sensitive: true });
    }
    await prisma.conversationMember.updateMany({ where: { conversationId: conversation.id, userId: req.auth!.id }, data: { lastReadAt: new Date() } });
    const replyIds = messages.map((m) => m.replyToId).filter((id): id is string => !!id);
    const replies = new Map((await prisma.message.findMany({ where: { id: { in: replyIds } }, include: { author: { select: { name: true, username: true } } } })).map((m) => [m.id, m]));
    res.json({
      items: messages.map((message) => {
        const reply = message.replyToId ? replies.get(message.replyToId) : null;
        const reactions = new Map<string, { emoji: string; count: number; mine: boolean }>();
        for (const r of message.reactions) {
          const entry = reactions.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false };
          entry.count++;
          if (r.userId === req.auth!.id) entry.mine = true;
          reactions.set(r.emoji, entry);
        }
        return {
          ...toMessage(message, info.organiserUserId),
          author: { ...author(message.author), isOrganizer: message.author.id === info.organiserUserId },
          replyTo: reply ? { id: reply.id, body: reply.body.slice(0, 140), author: reply.author.username ? `@${reply.author.username}` : reply.author.name.split(' ')[0] } : null,
          reactions: [...reactions.values()],
        };
      }),
      hasMore,
    });
  }),
);

const postSchema = z.object({
  body: z.string().trim().min(1, 'Write a message.').max(2000),
  kind: z.enum(['TEXT', 'ANNOUNCEMENT', 'IMAGE', 'VIDEO', 'VOICE', 'DOCUMENT']).default('TEXT'),
  attachments: z.array(z.string().url()).max(6).default([]),
  replyToId: z.string().min(5).optional(),
  /** Chosen by the sender's device; a retry with the same id returns the message already stored. */
  clientId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
});

/** Slows down anyone posting faster than people can read. */
const recentPosts = new Map<string, number[]>();
function tooFast(userId: string) {
  const now = Date.now();
  const list = (recentPosts.get(userId) ?? []).filter((at) => now - at < 60_000);
  list.push(now);
  recentPosts.set(userId, list);
  return list.length > 20;
}

groupChatsRouter.post(
  '/:id/messages',
  route(async (req, res) => {
    const input = postSchema.parse(req.body);
    const { conversation, info, canPost } = await loadConversation(req.params.id, req.auth!);
    if (input.clientId) {
      const already = await prisma.message.findUnique({ where: { conversationId_clientId: { conversationId: conversation.id, clientId: input.clientId } }, include: { author: true } });
      if (already && already.userId === req.auth!.id) {
        return res.status(200).json({ ...toMessage(already, info.organiserUserId), clientId: already.clientId, author: { ...author(already.author), isOrganizer: already.author.id === info.organiserUserId }, replayed: true });
      }
    }
    if (info.muted) throw ApiError.forbidden('A moderator has muted you in this group for now. You can still read it.');
    if (!canPost) throw ApiError.forbidden(info.enabled ? 'You cannot post in this group.' : 'The organiser has switched off this group chat. You can still read it.');
    if (tooFast(req.auth!.id)) throw new ApiError(429, 'You are sending messages very quickly. Wait a moment.', 'rate_limited');
    if (input.kind === 'ANNOUNCEMENT' && !info.isOrganiser) throw ApiError.forbidden('Only the organiser can post announcements.');
    if (['IMAGE', 'VIDEO', 'VOICE', 'DOCUMENT'].includes(input.kind) && input.attachments.length === 0) throw ApiError.badRequest('Attach the file first.');
    if (conversation.subjectType === 'GAME_INVITE' && looksLikeExactLocation(input.body)) {
      throw ApiError.badRequest('For everyone’s safety, exact locations and map pins are not allowed in temporary gaming chats. Agree on a public place by name.');
    }
    if (input.attachments.some((url) => !uploadedFile(url, req.get('host')))) throw ApiError.badRequest('Send photos and files from your device. Pictures from other websites are not allowed in chats.');
    // Communities and groups: no outside links (scams, malware, adult sites). Enhakkore's team can still share them.
    if (conversation.subjectType === 'COMMUNITY' && !info.isStaff && ['TEXT', 'ANNOUNCEMENT'].includes(input.kind) && outsideLink(input.body)) {
      throw new ApiError(422, 'Links to other websites are not allowed in communities and groups, to keep everyone safe from scams and harmful sites. Share the name instead.', 'link_blocked');
    }
    const replyRow = input.replyToId ? await prisma.message.findFirst({ where: { id: input.replyToId, conversationId: conversation.id }, include: { author: { select: { id: true, name: true, username: true } } } }) : null;
    if (input.replyToId && !replyRow) throw ApiError.badRequest('That message is not in this chat.');
    // Sexual content is never delivered: the chat gets a ⚠️ notice instead and the sender a warning.
    const caught = sexualText(input.body) ?? ((input.attachments.length && ['IMAGE', 'TEXT'].includes(input.kind)) || input.kind === 'IMAGE' ? ((await sexualImages(input.attachments)) === true ? 'SEXUAL_IMAGE' : null) : null);
    if (caught) {
      const sender = await prisma.user.findUnique({ where: { id: req.auth!.id }, select: { name: true, username: true } });
      const notice = await prisma.message.create({
        data: { conversationId: conversation.id, userId: req.auth!.id, kind: 'SYSTEM', body: `⚠️ A message from ${sender?.username ? `@${sender.username}` : sender?.name.split(' ')[0] ?? 'a member'} was removed automatically: sexual content is not allowed in Enhakkore communities and groups.`, moderatedAt: new Date(), moderationReason: caught },
        include: { author: true },
      });
      broadcastMessage(conversation.id, { ...toMessage(notice, info.organiserUserId), author: { ...author(notice.author), isOrganizer: false } } as Parameters<typeof broadcastMessage>[1]);
      const count = await strike({ userId: req.auth!.id, conversationId: conversation.id, reason: caught, title: info.title, link: `/account/chats/${conversation.id}` });
      throw new ApiError(422, `⚠️ Removed: sexual content is not allowed here. Warning ${Math.min(count, 3)} of 3${count >= 3 ? ' — you have been removed from this chat.' : '.'}`, 'sexual_content');
    }
    const message = await prisma.message.create({
      data: { conversationId: conversation.id, userId: req.auth!.id, body: input.body, kind: input.kind, attachments: JSON.stringify(input.attachments), replyToId: input.replyToId ?? null, clientId: input.clientId ?? null },
      include: { author: true },
    }).catch(async (error) => {
      if ((error as { code?: string }).code === 'P2002' && input.clientId) {
        return prisma.message.findUniqueOrThrow({ where: { conversationId_clientId: { conversationId: conversation.id, clientId: input.clientId } }, include: { author: true } });
      }
      throw error;
    });
    const dto = {
      ...toMessage(message, info.organiserUserId), clientId: message.clientId,
      author: { ...author(message.author), isOrganizer: message.author.id === info.organiserUserId },
      replyTo: replyRow ? { id: replyRow.id, body: replyRow.body.slice(0, 140), author: replyRow.author.username ? `@${replyRow.author.username}` : replyRow.author.name.split(' ')[0] } : null,
      reactions: [],
    };
    broadcastMessage(conversation.id, dto as Parameters<typeof broadcastMessage>[1]);
    res.status(201).json(dto);
    // After the reply: telling every member (a community can have thousands) never holds up the sender.
    void (async () => {
    const members = await prisma.conversationMember.findMany({ where: { conversationId: conversation.id, userId: { not: req.auth!.id }, muted: false, leftAt: null }, select: { userId: true, user: { select: { username: true } } } });
    // Someone who blocked the sender hears nothing from them.
    const blockers = new Set((await prisma.block.findMany({ where: { blockedId: req.auth!.id, blockerId: { in: members.map((m) => m.userId) } }, select: { blockerId: true } })).map((b) => b.blockerId));
    const link = `/account/chats/${conversation.id}`;
    const recipients = members.map((m) => m.userId).filter((id) => !blockers.has(id));
    // Replies and @mentions reach that person even while the chat already has unread messages for them.
    if (input.kind !== 'ANNOUNCEMENT') {
      const named = new Set([...input.body.matchAll(/@([a-z0-9._]{3,20})/gi)].map((m) => m[1]!.toLowerCase()));
      const direct = new Map<string, string>();
      if (replyRow && replyRow.author.id !== req.auth!.id) direct.set(replyRow.author.id, `${dto.author.name} replied to you · ${info.title}`);
      for (const m of members) if (m.user.username && named.has(m.user.username.toLowerCase()) && !direct.has(m.userId)) direct.set(m.userId, `${dto.author.name} mentioned you · ${info.title}`);
      // Age safety: a personal "mentioned you / replied to you" alert never crosses age categories;
      // those members get the ordinary group notice instead.
      if (direct.size) {
        const ages = await prisma.user.findMany({ where: { id: { in: [req.auth!.id, ...direct.keys()] } }, select: { id: true, dateOfBirth: true } });
        const senderGroup = ageGroup(ages.find((a) => a.id === req.auth!.id)?.dateOfBirth ?? null);
        for (const a of ages) if (a.id !== req.auth!.id && !canPrivatelyInteract(senderGroup, ageGroup(a.dateOfBirth))) direct.delete(a.id);
      }
      for (const [userId, title] of direct) {
        if (!recipients.includes(userId)) continue;
        await notify({ userId, type: 'CHAT_MESSAGE', title, body: input.body.slice(0, 120), link, entityId: conversation.id, dedupeKey: `chat-direct:${message.id}:${userId}`, push: { title, icon: dto.author.avatarUrl ?? null } });
      }
      for (const userId of direct.keys()) { const i = recipients.indexOf(userId); if (i >= 0) recipients.splice(i, 1); }
    }
    if (input.kind === 'ANNOUNCEMENT') {
      await notifyMany(recipients, { type: 'ANNOUNCEMENT', title: `Announcement · ${info.title}`, body: input.body.slice(0, 160), link });
    } else {
      const already = new Set((await prisma.notification.findMany({ where: { userId: { in: recipients }, link, read: false, type: 'CHAT_MESSAGE' }, select: { userId: true } })).map((r) => r.userId));
      await notifyMany(recipients.filter((id) => !already.has(id)), { type: 'CHAT_MESSAGE', title: `New messages · ${info.title}`, body: `${dto.author.name}: ${input.body.slice(0, 120)}`, link, entityId: conversation.id, push: { title: info.title, icon: dto.author.avatarUrl ?? null } });
    }
    })().catch((error) => console.error('[group chat] notify failed', error));
  }),
);

groupChatsRouter.post(
  '/:id/messages/:messageId/pin',
  route(async (req, res) => {
    const { conversation, canModerate } = await loadConversation(req.params.id, req.auth!);
    if (!canModerate) throw ApiError.forbidden('Only the organiser can pin messages.');
    const existing = await prisma.message.findFirst({ where: { id: req.params.messageId, conversationId: conversation.id } });
    if (!existing) throw ApiError.notFound('That message does not exist.');
    await prisma.message.update({ where: { id: existing.id }, data: { pinned: !existing.pinned } });
    res.json({ pinned: !existing.pinned });
  }),
);

groupChatsRouter.post(
  '/:id/messages/:messageId/report',
  route(async (req, res) => {
    const { conversation, info } = await loadConversation(req.params.id, req.auth!);
    const input = z.object({ reason: z.string().trim().min(3, 'Say briefly what is wrong.').max(200), details: z.string().max(2000).optional() }).parse(req.body);
    const message = await prisma.message.findFirst({ where: { id: req.params.messageId, conversationId: conversation.id } });
    if (!message) throw ApiError.notFound('That message does not exist.');
    await prisma.report.create({ data: { reporterId: req.auth!.id, targetType: 'MESSAGE', targetId: message.id, reason: input.reason, details: `${info.title}: “${message.body.slice(0, 300)}”${input.details ? `\n${input.details}` : ''}` } });
    res.status(201).json({ reported: true });
  }),
);

groupChatsRouter.delete(
  '/:id/messages/:messageId',
  route(async (req, res) => {
    const { conversation, info, canModerate } = await loadConversation(req.params.id, req.auth!);
    const message = await prisma.message.findFirst({ where: { id: req.params.messageId, conversationId: conversation.id } });
    if (!message) throw ApiError.notFound('That message does not exist.');
    if (!canModerate && message.userId !== req.auth!.id) throw ApiError.forbidden('Only moderators can remove other people’s messages.');
    await prisma.message.delete({ where: { id: message.id } });
    await audit(req, { action: 'delete', entityType: 'messages', entityId: message.id, summary: `Removed a message in ${info.title}`, before: { body: message.body, userId: message.userId } });
    res.json({ removed: true });
  }),
);

groupChatsRouter.post(
  '/:id/mute',
  route(async (req, res) => {
    const { conversation } = await loadConversation(req.params.id, req.auth!);
    const muted = req.body?.muted !== false;
    await prisma.conversationMember.updateMany({ where: { conversationId: conversation.id, userId: req.auth!.id }, data: { muted } });
    res.json({ muted });
  }),
);

/** Close (read-only) or reopen the group. */
groupChatsRouter.post(
  '/:id/archive',
  route(async (req, res) => {
    const { conversation, info, canModerate } = await loadConversation(req.params.id, req.auth!);
    if (!canModerate) throw ApiError.forbidden('Only the organiser can close the group.');
    const archive = req.body?.archive !== false;
    await prisma.conversation.update({ where: { id: conversation.id }, data: { archivedAt: archive ? new Date() : null } });
    await audit(req, { action: 'update', entityType: 'conversations', entityId: conversation.id, summary: `${archive ? 'Closed' : 'Reopened'} the group chat for ${info.title}` });
    res.json({ archived: archive });
  }),
);

/** Shared study resources: every file, photo, video and voice note posted in the group. */
groupChatsRouter.get(
  '/:id/resources',
  route(async (req, res) => {
    const { conversation, info, historyUntil } = await loadConversation(req.params.id, req.auth!);
    if (historyUntil) throw ApiError.forbidden('You are no longer in this group.');
    const rows = await prisma.message.findMany({ where: { conversationId: conversation.id, kind: { in: ['DOCUMENT', 'IMAGE', 'VIDEO', 'VOICE'] } }, include: { author: true }, orderBy: { createdAt: 'desc' }, take: 200 });
    res.json({ items: rows.map((message) => ({ ...toMessage(message, info.organiserUserId), author: { ...author(message.author), isOrganizer: message.author.id === info.organiserUserId } })) });
  }),
);

/** React to a message (toggle). */
groupChatsRouter.post(
  '/:id/messages/:messageId/react',
  route(async (req, res) => {
    const { emoji } = z.object({ emoji: z.string().min(1).max(8) }).parse(req.body);
    const { conversation, historyUntil } = await loadConversation(req.params.id, req.auth!);
    if (historyUntil) throw ApiError.forbidden('You are no longer in this group.');
    const message = await prisma.message.findFirst({ where: { id: req.params.messageId, conversationId: conversation.id } });
    if (!message) throw ApiError.notFound('That message does not exist.');
    const existing = await prisma.messageReaction.findUnique({ where: { messageId_userId_emoji: { messageId: message.id, userId: req.auth!.id, emoji } } });
    if (existing) await prisma.messageReaction.delete({ where: { id: existing.id } });
    else await prisma.messageReaction.create({ data: { messageId: message.id, userId: req.auth!.id, emoji } });
    res.json({ reacted: !existing });
  }),
);
