import { hasPermission, shortenText } from '@enhakkore/shared';
import type { Prisma } from '@prisma/client';
import { PREDICTIONS_COMMUNITY_KEY } from '../services/predictions';
import { Router } from 'express';
import { z } from 'zod';
import { ApiError, route } from '../lib/http';
import { prisma } from '../lib/prisma';
import { alertNewReport, detailsWithEvidence, evidenceOf, fileReport, ALREADY_REPORTED } from '../services/reports';
import { messagePage, finishPage } from '../services/messageCursor';
import { authUserForAccount, requireAuth, type AuthUser } from '../middleware/auth';
import { cannotPublish, heldChatError, holdPost, registerHeldPublisher } from '../services/contentScreening';
import { audit } from '../services/audit';
import { notify, notifyMany } from '../services/notifications';
import { broadcastMessage, emitToUser, namedToViewer, removeFromConversation } from '../realtime/socket';
import { toMessage } from '../serializers';
import { looksLikeExactLocation } from './gaming';
import { OWNER_ALIAS, isHiddenOwner, warmOwnerPresence } from '../services/ownerPresence';
import { blockedSet } from '../services/social';
import { participantFilter, participantWhere } from '../services/participantPrivacy';
import { outsideLink, recordFilterCatch, sexualImages, sexualText, uploadedFile } from '../services/safety';
import { TEAM_ROLES, ageGroup, appearsTo, appearsToWhere, assertUserNotInAgeCooldown, canPrivatelyInteract, isTeamAccount, mayPrivatelyInteract, sameCategory, subjectMixedAge, viewerGroup } from '../services/ageSafety';
import { gapHiddenWhere, historyEndFor, isSpaceType, spaceCategory, spaceRecord, endOtherCategoryPlaces } from '../services/spaceAge';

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
  /** Activities and events: UPCOMING | ONGOING | COMPLETED | CANCELLED | ARCHIVED. */
  lifecycle?: Lifecycle;
  /** Cancelled, archived, or completed with the organiser's "read-only after it ends" choice: history reads, nobody posts. */
  readOnly?: boolean;
  /** When it starts, for the inbox row. */
  startsAt?: Date | null;
}

type Lifecycle = 'UPCOMING' | 'ONGOING' | 'COMPLETED' | 'CANCELLED' | 'ARCHIVED';

/** Where an activity or event is in its life, from its status and dates. */
export function lifecycleOf(status: string, startsAt: Date | null, endsAt: Date | null, now = Date.now()): Lifecycle {
  if (status === 'CANCELLED' || status === 'REJECTED') return 'CANCELLED';
  if (status === 'ARCHIVED') return 'ARCHIVED';
  if (status === 'COMPLETED') return 'COMPLETED';
  // Without an end time, a listing counts as finished a day after it starts.
  const end = endsAt?.getTime() ?? (startsAt ? startsAt.getTime() + 86_400_000 : null);
  if (end !== null && end < now) return 'COMPLETED';
  if (startsAt && startsAt.getTime() <= now) return 'ONGOING';
  return 'UPCOMING';
}

function readOnlyFor(lifecycle: Lifecycle, chatAfterEnd: string) {
  return lifecycle === 'CANCELLED' || lifecycle === 'ARCHIVED' || (lifecycle === 'COMPLETED' && chatAfterEnd === 'READ_ONLY');
}

function parseIds(json: string): string[] {
  try { const list = JSON.parse(json); return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
}

/**
 * Who a viewer sees by name in a chat (members list, message authors). The team, and the organiser
 * or managers of an approved mixed-age space, see everyone; everyone else (the organiser of a
 * single-category space included) sees only members appearsTo() allows. Returns a check on a user.
 */
async function chatVisibility(subjectType: string, subjectId: string, info: Access, viewerId: string) {
  const seesAll = info.isStaff || (info.isOrganiser && (await subjectMixedAge(subjectType, subjectId)));
  const group = seesAll ? null : await viewerGroup(viewerId);
  const shows = (user: { id: string; dateOfBirth?: Date | null }) => seesAll || user.id === viewerId || isHiddenOwner(user.id) || appearsTo(group!, user.dateOfBirth ?? null);
  return { seesAll, shows, runs: info.isOrganiser || info.isStaff };
}

/**
 * The same rule for a community's chat posts shown outside the chat (its Media): whether `viewer` sees
 * a post's author by name.
 */
export async function communityAuthorShown(communityId: string, viewer: AuthUser): Promise<(user: { id: string; dateOfBirth?: Date | null }) => boolean> {
  const info = await access('COMMUNITY', communityId, viewer);
  return info ? (await chatVisibility('COMMUNITY', communityId, info, viewer.id)).shows : (user) => user.id === viewer.id;
}

/** Chats of people taking part in, or belonging to, a listing: their member list follows the listing's own (services/participantPrivacy.ts). */
const PARTICIPANT_CHATS: readonly string[] = ['ACTIVITY', 'EVENT', 'COMMUNITY', 'GATHERING'];

/** The organiser's "Show who is going" choice. Off: names are for the organiser and the team only. */
async function showsWhoIsGoing(subjectType: 'ACTIVITY' | 'EVENT', id: string): Promise<boolean> {
  const args = { where: { id }, select: { attendeesVisible: true } };
  const row = subjectType === 'ACTIVITY' ? await prisma.activity.findUnique(args) : await prisma.event.findUnique(args);
  return row?.attendeesVisible ?? false;
}

/** A message author the viewer may not see by name: a label that links to nobody. */
export const ANONYMOUS_AUTHOR = { id: '', name: 'Member', avatarUrl: null, role: 'TRAVELER', anonymous: true } as const;

/** Who sees authors by name in live copies and notifications whatever their category: the organiser of an approved mixed-age space. */
async function seesAllIdsOf(subjectType: string, subjectId: string, organiserUserId: string | null) {
  return organiserUserId && (await subjectMixedAge(subjectType, subjectId)) ? [organiserUserId] : [];
}

/** The recipients (of `ids`) who may see `author` by name: the same rule as the live copies (realtime/socket.ts namedToViewer). */
async function namedTo(ids: string[], author: { id: string; dateOfBirth?: Date | null }, seesAllIds: string[]): Promise<Set<string>> {
  if (isHiddenOwner(author.id)) return new Set(ids);
  const viewers = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, role: true, ...TEAM_ROLES, dateOfBirth: true, ageCategoryChangedAt: true } });
  const byId = new Map(viewers.map((v) => [v.id, v]));
  return new Set(ids.filter((id) => namedToViewer(byId.get(id), id, author, seesAllIds)));
}

async function access(subjectType: Subject, subjectId: string, viewer: AuthUser): Promise<Access | null> {
  const info = await accessOf(subjectType, subjectId, viewer);
  // Age safety: a single-category space's chat is only for its organiser's category. A participant of
  // the other category (from before a change of category, for example) has no place in it.
  // A host who deleted their account keeps the category recorded at deletion (services/spaceAge.ts, B2).
  if (info && info.isMember && !info.isOrganiser && !info.isStaff && !(await subjectMixedAge(subjectType, subjectId)) && !(await sameCategory(info.organiserUserId, viewer.id, isSpaceType(subjectType) ? { type: subjectType, id: subjectId } : undefined))) info.isMember = false;
  return info;
}

async function accessOf(subjectType: Subject, subjectId: string, viewer: AuthUser): Promise<Access | null> {
  let isStaff = hasPermission(viewer.permissions, `${MODULE[subjectType]}.edit`) && viewer.scope !== 'OWN';
  if (subjectType === 'ACTIVITY') {
    const activity = await prisma.activity.findUnique({ where: { id: subjectId }, select: { title: true, slug: true, chatEnabled: true, organiserUserId: true, categoryId: true, coverImage: true, status: true, startsAt: true, endsAt: true, chatAfterEnd: true } });
    if (!activity) return null;
    // An activity in the Gaming section also shows under Gaming Hub → Chats.
    const category = activity.categoryId ? await prisma.category.findUnique({ where: { id: activity.categoryId }, select: { section: true, kind: true, name: true } }) : null;
    const gamingActivity = category?.section === 'GAMING' || category?.kind === 'GAME';
    const [participant, session] = await Promise.all([
      prisma.activityParticipant.findFirst({ where: { activityId: subjectId, userId: viewer.id, status: 'APPROVED' }, select: { id: true } }),
      prisma.sessionRegistration.findFirst({ where: { userId: viewer.id, status: 'REGISTERED', session: { activityId: subjectId } }, select: { id: true } }),
    ]);
    const lifecycle = lifecycleOf(activity.status, activity.startsAt, activity.endsAt);
    return { title: activity.title, href: `/activities/${activity.slug}`, enabled: activity.chatEnabled, isMember: !!(participant || session), isOrganiser: activity.organiserUserId === viewer.id, isStaff, organiserUserId: activity.organiserUserId, category: 'ACTIVITY', gaming: gamingActivity, game: category?.kind === 'GAME' ? category.name : null, section: category?.section ?? null, image: activity.coverImage, lifecycle, readOnly: readOnlyFor(lifecycle, activity.chatAfterEnd), startsAt: activity.startsAt };
  }
  if (subjectType === 'EVENT') {
    const event = await prisma.event.findUnique({ where: { id: subjectId }, select: { title: true, slug: true, chatEnabled: true, managerId: true, createdById: true, coHostIds: true, poster: true, status: true, startsAt: true, endsAt: true, chatAccess: true, chatAfterEnd: true, category: { select: { section: true } } } });
    if (!event) return null;
    const registration = await prisma.eventRegistration.findFirst({ where: eventAttendeeWhere(subjectId, event.chatAccess, viewer.id), select: { id: true } });
    const hosts = [event.managerId, event.createdById, ...parseIds(event.coHostIds)].filter((id): id is string => !!id);
    const lifecycle = lifecycleOf(event.status, event.startsAt, event.endsAt);
    return { title: event.title, href: `/events/${event.slug}`, enabled: event.chatEnabled, isMember: !!registration, isOrganiser: hosts.includes(viewer.id), isStaff, organiserUserId: event.managerId ?? event.createdById, category: 'EVENT', section: event.category?.section ?? 'EVENTS', image: event.poster, lifecycle, readOnly: readOnlyFor(lifecycle, event.chatAfterEnd), startsAt: event.startsAt };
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
    // A small private chat: host and guests take part only while the age rule holds between them now
    // (inviteParticipantAllowed), so a seat left after a change of category is never re-opened by reading it.
    const participant = accepted?.status === 'ACCEPTED' || invite.requesterId === viewer.id;
    const allowed = participant && (await inviteParticipantAllowed(invite, viewer.id));
    return { title: `${invite.game} · temporary chat`, href: `/gaming/invites/${invite.id}`, enabled: open && invite.status !== 'CANCELLED', isMember: allowed && accepted?.status === 'ACCEPTED', isOrganiser: allowed && invite.requesterId === viewer.id, isStaff, organiserUserId: invite.requesterId, category: 'GAMING_TEMP', gaming: true, game: invite.game };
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

/**
 * The live-channel gate for an event, activity, community or gaming chat (socket conversation:join):
 * the same rule as the REST routes (a place in the listing, its organiser, or staff with access).
 * Returns null for a subject type these routes do not serve. A chat ban is checked by the caller.
 */
export async function maySeeSubjectChat(subjectType: string, subjectId: string, viewer: AuthUser): Promise<boolean | null> {
  if (!(SUBJECTS as readonly string[]).includes(subjectType)) return null;
  const info = await access(subjectType as Subject, subjectId, viewer);
  return !!info && (info.isMember || info.isOrganiser || info.isStaff);
}

/**
 * Who counts as an attendee for an event's chat. CONFIRMED (the default): confirmed registrations only,
 * so a paid ticket opens the chat once the payment is confirmed. REGISTERED: also registrations still
 * being processed that owe nothing (free or fully paid, waiting for the team to confirm). Unpaid tickets never do.
 */
export function eventAttendeeWhere(eventId: string, chatAccess: string, userId?: string) {
  const base = { eventId, ...(userId ? { userId } : {}) };
  if (chatAccess !== 'REGISTERED') return { ...base, status: 'CONFIRMED' };
  return { ...base, OR: [{ status: 'CONFIRMED' }, { status: 'PENDING_PAYMENT', amountDue: 0 }] };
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
 *
 * Age safety: a Match Finder chat is a private 1:1 chat, so it follows the private-interaction rule live,
 * on every access (REST and the live channel): both players must still be allowed to interact privately
 * (mayPrivatelyInteract, from their current dates of birth and today's date). After an approved correction
 * or a 16th birthday it becomes read-only history for both, from that moment. Guild matches have
 * organisers and are not private 1:1 chats; they are unchanged.
 */
async function matchAccess(matchId: string, viewer: AuthUser, isStaff: boolean): Promise<Access | null> {
  const match = await prisma.gameMatch.findUnique({ where: { id: matchId }, include: { game: { select: { name: true } }, roster: { where: { userId: viewer.id } } } });
  if (!match) return null;
  const open = ['ACCEPTED', 'COMPLETED'].includes(match.status);
  if (match.kind === 'PLAYER') {
    const users = await prisma.user.findMany({ where: { id: { in: [match.homeUserId!, match.awayUserId!] } }, select: { id: true, name: true, username: true } });
    const label = (id: string | null) => { const u = users.find((x) => x.id === id); return u?.username ? `@${u.username}` : u?.name.split(' ')[0] ?? 'Player'; };
    const isPlayer = viewer.id === match.homeUserId || viewer.id === match.awayUserId;
    const allowed = isPlayer && open && !!match.homeUserId && !!match.awayUserId && (await mayPrivatelyInteract(match.homeUserId, match.awayUserId));
    return { title: `${match.game.name}: ${label(match.homeUserId)} vs ${label(match.awayUserId)}`, href: `/experiences/gaming/matches/${match.id}`, enabled: open, isMember: allowed, isOrganiser: false, isStaff, organiserUserId: null, category: 'MATCH', gaming: true, game: match.game.name };
  }
  const guilds = await prisma.gamingGroup.findMany({ where: { id: { in: [match.homeGuildId!, match.awayGuildId!] } }, select: { id: true, name: true, verification: true } });
  const leads = await prisma.gamingGroupMember.findMany({ where: { userId: viewer.id, status: 'ACTIVE', groupId: { in: guilds.map((g) => g.id) }, role: { in: ['OWNER', 'CAPTAIN'] } } });
  const canRun = leads.some((m) => m.role === 'OWNER' || m.permissions.includes('COMPETITIONS'));
  const name = (id: string | null) => guilds.find((g) => g.id === id)?.name ?? 'Guild';
  return { title: `${name(match.homeGuildId)} vs ${name(match.awayGuildId)}`, href: `/experiences/gaming/matches/${match.id}`, enabled: open, isMember: open && (match.roster.length > 0 || canRun), isOrganiser: canRun, isStaff, organiserUserId: null, category: 'COMPETITION', gaming: true, game: match.game.name };
}

/**
 * A gaming invitation chat (GAME_INVITE) is a small private chat between its host and the guests who
 * accepted, all in the host's age category when they joined (accepting checks it). Like a Match Finder
 * chat it follows the age rule live, on every access (REST and the live channel):
 *  - nobody whose own category changed since the invitation was made takes part any more, whether by an
 *    approved correction (ageCategoryChangedAt after it) or a 16th birthday (their category then and now
 *    differ), host included: the chat stays read-only history for them;
 *  - and the viewer must still be allowed to interact privately with the host now (for a guest this is
 *    also the single-category check in access()).
 * Without this the host, counted as organiser, was re-admitted by the next read after
 * leaveCrossCategoryChats marked their seat left, and a host's 16th birthday kept them in a chat with
 * under-16 guests. A guest who crosses never shuts the host or the other guests out.
 */
async function inviteParticipantAllowed(invite: { requesterId: string; createdAt: Date }, viewerId: string) {
  const users = await prisma.user.findMany({ where: { id: { in: [viewerId, invite.requesterId] } }, select: { id: true, dateOfBirth: true, ageCategoryChangedAt: true } });
  const me = users.find((u) => u.id === viewerId);
  const host = users.find((u) => u.id === invite.requesterId);
  if (!me || !host) return false;
  const changedSince = !!me.ageCategoryChangedAt && me.ageCategoryChangedAt.getTime() > invite.createdAt.getTime();
  if (changedSince || ageGroup(me.dateOfBirth, invite.createdAt) !== ageGroup(me.dateOfBirth)) return false;
  return canPrivatelyInteract(ageGroup(me.dateOfBirth), ageGroup(host.dateOfBirth));
}

/** Subjects whose chat has the organiser roles of this file (activities and events): appointed moderators, removal and timed mutes. */
const MANAGED: Subject[] = ['ACTIVITY', 'EVENT', 'GATHERING'];

/**
 * For a single-category space that is under 16: when a member of the other category stops reading
 * (services/spaceAge.ts historyEndFor), or null when they belong or the space is all-ages.
 */
async function categoryHistoryEnd(subjectType: Subject, subjectId: string, hostId: string | null, viewerId: string): Promise<Date | null> {
  if (!hostId || hostId === viewerId || !isSpaceType(subjectType) || (await subjectMixedAge(subjectType, subjectId))) return null;
  const category = await spaceCategory(hostId, { type: subjectType, id: subjectId });
  if (category.group !== 'UNDER16') return null;
  const me = await prisma.user.findUnique({ where: { id: viewerId }, select: { dateOfBirth: true } });
  return historyEndFor(me?.dateOfBirth, 'UNDER16');
}

/** Ends the seats of other-category members of an under-16 single-category space (see sweep above). */
async function sweepOtherCategory(subjectType: string | null, subjectId: string | null, hostId: string | null, senderId: string) {
  if (!hostId || !subjectId || !isSpaceType(subjectType) || (await subjectMixedAge(subjectType, subjectId))) return;
  const category = await spaceCategory(hostId, { type: subjectType, id: subjectId });
  if (category.group !== 'UNDER16') return;
  await endOtherCategoryPlaces({ type: subjectType, id: subjectId }, 'UNDER16', [hostId, senderId]);
}

/** Messages hidden from children in an under-16 space that had no host (B2), or null. The team sees everything. */
async function gapHiddenFor(subjectType: Subject, subjectId: string, info: Access) {
  if (!isSpaceType(subjectType)) return null;
  return gapHiddenWhere(await spaceRecord({ type: subjectType, id: subjectId }), info.isStaff);
}

async function loadConversation(id: string, viewer: AuthUser) {
  const conversation = await prisma.conversation.findUnique({ where: { id } });
  if (!conversation || !conversation.subjectType || !conversation.subjectId) throw ApiError.notFound('That group chat does not exist.');
  const subjectType = conversation.subjectType as Subject;
  const [info, membership] = await Promise.all([
    access(subjectType, conversation.subjectId, viewer),
    prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: id, userId: viewer.id } } }),
  ]);
  const allowed = !!info && (info.isMember || info.isOrganiser || info.isStaff);
  // Removed by the organiser or a moderator: no access to anything newer, even while still registered.
  // The organiser and Enhakkore's team cannot be shut out of a chat they run.
  const banned = !!membership?.bannedAt && !info?.isOrganiser && !info?.isStaff;
  if (!info || !allowed || banned) {
    // Left, withdrew, or was removed: their history up to that moment stays readable (never deleted), nothing newer.
    if (info && membership) {
      let until = membership.leftAt ?? membership.bannedAt ?? new Date();
      // A member of the other category in an under-16 space reads only up to their 16th birthday, and an
      // adult who got in while it had no host reads nothing (B2).
      const end = await categoryHistoryEnd(subjectType, conversation.subjectId, info.organiserUserId, viewer.id);
      if (end && end < until) {
        until = end;
        await prisma.conversationMember.update({ where: { id: membership.id }, data: { leftAt: until } });
        if (!membership.leftAt) await removeFromConversation(id, viewer.id);
        return { conversation, subjectType, info, membership, canPost: false, canModerate: false, historyUntil: until, gapHidden: null };
      }
      if (!membership.leftAt) {
        await prisma.conversationMember.update({ where: { id: membership.id }, data: { leftAt: until } });
        await removeFromConversation(id, viewer.id);
      }
      return { conversation, subjectType, info, membership, canPost: false, canModerate: false, historyUntil: until, gapHidden: await gapHiddenFor(subjectType, conversation.subjectId, info) };
    }
    // Someone without a place in the group does not learn that it exists.
    throw ApiError.notFound('That group chat does not exist.');
  }
  const silenced = !!membership?.silencedUntil && membership.silencedUntil.getTime() > Date.now();
  if (silenced) info.muted = true;
  const isModerator = MANAGED.includes(subjectType) && membership?.role === 'MODERATOR' && info.isMember;
  // The team (staff with access) can post too, so the Super Admin is never locked out of a group they oversee.
  // A closed community chat still reads; its owner, admins and the team can post (announcements and notices).
  // Cancelled or archived listings, and finished ones the organiser made read-only, keep their history but take no posts.
  const canPost = (info.enabled || (subjectType === 'COMMUNITY' && (info.isOrganiser || info.isStaff))) && !conversation.archivedAt && !info.muted && !info.readOnly;
  // Everyone allowed in is also on the live channel, so the connection never waits on a first visit.
  // Someone who left and has a place again (re-joined, re-registered) is back in from now.
  // `allowed` is worked out live above (for a Match Finder or gaming invitation chat that includes the age
  // rule between the participants), so a cleared leftAt always means access was genuinely regained, never a stale seat re-opened.
  await prisma.conversationMember
    .upsert({ where: { conversationId_userId: { conversationId: id, userId: viewer.id } }, create: { conversationId: id, userId: viewer.id, role: info.isOrganiser || info.isStaff ? 'ORGANIZER' : 'TRAVELER' }, update: membership?.leftAt ? { leftAt: null } : {} })
    .catch(() => undefined);
  const canModerate = info.isOrganiser || info.isStaff || isModerator;
  return { conversation, subjectType, info, membership, canPost, canModerate, historyUntil: null as Date | null, gapHidden: await gapHiddenFor(subjectType, conversation.subjectId, info) };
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
      // Each event's own chat policy is checked by access() below; this only narrows the candidates.
      prisma.eventRegistration.findMany({ where: { userId, event: { chatEnabled: true }, OR: [{ status: 'CONFIRMED' }, { status: 'PENDING_PAYMENT', amountDue: 0 }] }, select: { eventId: true } }),
      prisma.communityMember.findMany({ where: { userId, status: 'ACTIVE', community: { status: { in: ['PUBLISHED', 'RESTRICTED'] } } }, select: { communityId: true } }),
      prisma.activity.findMany({ where: { organiserUserId: userId, chatEnabled: true }, select: { id: true } }),
    ]);
    const subjects: { subjectType: Subject; subjectId: string }[] = [
      ...new Set([...participants.map((r) => r.activityId), ...sessions.map((r) => r.session.activityId), ...organised.map((r) => r.id)]),
    ].map((subjectId) => ({ subjectType: 'ACTIVITY' as const, subjectId }));
    // Events they run (manager, creator or co-host) appear too.
    const hosted = await prisma.event.findMany({ where: { chatEnabled: true, OR: [{ managerId: userId }, { createdById: userId }, { coHostIds: { contains: userId } }] }, select: { id: true }, take: 60 });
    subjects.push(...[...new Set([...events.map((r) => r.eventId), ...hosted.map((r) => r.id)])].map((subjectId) => ({ subjectType: 'EVENT' as const, subjectId })));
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
    const formerRows = await prisma.conversationMember.findMany({ where: { userId, OR: [{ leftAt: { not: null } }, { bannedAt: { not: null } }] }, include: { conversation: { select: { id: true, subjectType: true, subjectId: true } } }, take: 40, orderBy: { leftAt: 'desc' } });
    // Removed from a chat by its organiser: it shows only as history up to then, never live.
    const bannedFrom = new Set(formerRows.filter((r) => r.bannedAt).map((r) => r.conversationId));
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
      // A Match Finder chat the player no longer has a place in (age rule) is not live: at most read-only history below.
      if (info && (subject.subjectType === 'GAME_MATCH' || subject.subjectType === 'GAME_INVITE') && !info.isMember && !info.isStaff && !info.isOrganiser) { seen.delete(key(subject)); return false; }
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

    // Age safety: the latest message's author is named only when the viewer may see them in this chat, and
    // the way the chat itself names them (the invisible website owner is "Enhakkore").
    const lastFields = async (subject: { subjectType: string; subjectId: string }, info: Access, last: (typeof lastRows)[number] | null) => {
      if (!last) return { lastMessage: null, lastAuthor: null };
      const vis = await chatVisibility(subject.subjectType, subject.subjectId, info, userId);
      if (vis.shows(last.author)) return { lastMessage: { ...toMessage(last, info.organiserUserId), author: { ...author(last.author), isOrganizer: last.author.id === info.organiserUserId } }, lastAuthor: author(last.author).name };
      return { lastMessage: { ...toMessage(last, info.organiserUserId), author: { ...ANONYMOUS_AUTHOR, isOrganizer: false } }, lastAuthor: ANONYMOUS_AUTHOR.name };
    };
    const current = await Promise.all(visible.map(async (subject) => {
      const info = infos.get(key(subject))!;
      const conversation = bySubject.get(key(subject)) ?? null;
      if (conversation && bannedFrom.has(conversation.id) && !info.isOrganiser && !info.isStaff) { seen.delete(key(subject)); return null; }
      const last = conversation ? lastOf.get(conversation.id) ?? null : null;
      const unreadCount = conversation ? unread.get(conversation.id) ?? 0 : 0;
      return { ...subject, category: info.category ?? subject.subjectType, gaming: !!info.gaming, game: info.game ?? null, section: info.gaming ? 'GAMING' : info.section ?? null, image: info.image ?? null, archived: false, id: conversation?.id ?? null, title: info.title, href: info.href, unreadCount, ...(await lastFields(subject, info, last)), ...rowExtras(info) };
    }));
    const former = await inBatches(formerRows, async (row) => {
      const subject = { subjectType: row.conversation.subjectType as Subject, subjectId: row.conversation.subjectId! };
      if (!subject.subjectId || seen.has(`${subject.subjectType}:${subject.subjectId}`) || !SUBJECTS.includes(subject.subjectType)) return null;
      const info = await access(subject.subjectType, subject.subjectId, req.auth!);
      if (!info || (info.isMember && info.enabled && !row.bannedAt)) return null;
      if (only && info.category !== only && !(only === 'GAMING' && info.gaming)) return null;
      const until = row.leftAt ?? row.bannedAt!;
      const last = await prisma.message.findFirst({ where: { conversationId: row.conversationId, createdAt: { lte: until } }, orderBy: { createdAt: 'desc' }, include: { author: true } });
      return { ...subject, category: info.category ?? subject.subjectType, gaming: !!info.gaming, game: info.game ?? null, section: info.gaming ? 'GAMING' : info.section ?? null, image: info.image ?? null, archived: true, id: row.conversationId, title: info.title, href: info.href, unreadCount: 0, ...(await lastFields(subject, info, last)), ...rowExtras(info) };
    }, 2);
    const items = [...current, ...former].filter((item): item is NonNullable<typeof item> => item !== null);
    items.sort((a, b) => (b.lastMessage?.createdAt ?? '').localeCompare(a.lastMessage?.createdAt ?? ''));
    res.json({ items });
  }),
);

/** Activity and event rows: type badge, where it is in its life, and when it starts. */
function rowExtras(info: Access) {
  return { lifecycle: info.lifecycle ?? null, readOnly: !!info.readOnly, startsAt: info.startsAt ? info.startsAt.toISOString() : null };
}

const subjectSchema = z.object({ subjectType: z.enum(SUBJECTS), subjectId: z.string().min(5).max(60) });

/** Opens (creating on first use) the chat for a listing, and joins the viewer to its live channel. */
groupChatsRouter.post(
  '/open',
  route(async (req, res) => {
    const subject = subjectSchema.parse(req.body);
    const info = await access(subject.subjectType, subject.subjectId, req.auth!);
    if (!info || (!info.isMember && !info.isOrganiser && !info.isStaff)) throw ApiError.forbidden('Only confirmed participants can open this group chat.');
    // The 14-day pause after a change of age category: no new seat in a single-category space's chat
    // (the member is told about their own pause). Approved mixed-age spaces and the team are not affected.
    if (!info.isStaff && !info.isOrganiser && !(await subjectMixedAge(subject.subjectType, subject.subjectId))) {
      const seated = await prisma.conversation.findUnique({ where: { subjectType_subjectId: subject }, select: { members: { where: { userId: req.auth!.id, leftAt: null }, select: { id: true } } } });
      if (!seated?.members.length) await assertUserNotInAgeCooldown(req.auth!.id);
    }
    // A closed community chat still opens read-only, so members can follow the announcements.
    if (!info.enabled && !info.isOrganiser && !info.isStaff && subject.subjectType !== 'COMMUNITY') throw ApiError.forbidden('The organiser has not switched on the group chat.');
    let conversation = await prisma.conversation.findUnique({ where: { subjectType_subjectId: subject } });
    const mine = conversation ? await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: conversation.id, userId: req.auth!.id } } }) : null;
    // Removed by the organiser: their history stays readable, but they do not come back in by opening it again.
    if (conversation && mine?.bannedAt && !info.isOrganiser && !info.isStaff) return res.json({ id: conversation.id, removed: true });
    if (!conversation) {
      conversation = await prisma.conversation
        .create({ data: { ...subject, title: info.title } })
        .catch(async () => (await prisma.conversation.findUnique({ where: { subjectType_subjectId: subject } }))!);
    }
    if (info.isMember || info.isOrganiser || info.isStaff) {
      await prisma.conversationMember.upsert({
        where: { conversationId_userId: { conversationId: conversation.id, userId: req.auth!.id } },
        create: { conversationId: conversation.id, userId: req.auth!.id, role: info.isOrganiser || info.isStaff ? 'ORGANIZER' : 'TRAVELER' },
        update: mine?.leftAt ? { leftAt: null } : {},
      });
    }
    res.json({ id: conversation.id });
  }),
);

/**
 * The organiser (or staff) changes the chat: on or off, and for activities and events who may take part
 * (events: confirmed attendees only, or every registration that owes nothing) and what happens after it ends
 * (stays open, or becomes read-only history). Every change is audited.
 */
groupChatsRouter.post(
  '/settings',
  route(async (req, res) => {
    const input = subjectSchema.extend({
      enabled: z.boolean().optional(),
      chatAccess: z.enum(['CONFIRMED', 'REGISTERED']).optional(),
      chatAfterEnd: z.enum(['OPEN', 'READ_ONLY']).optional(),
    }).parse(req.body);
    const info = await access(input.subjectType, input.subjectId, req.auth!);
    if (!info || (!info.isOrganiser && !info.isStaff)) throw ApiError.forbidden('Only the organiser can change the group chat.');
    if (input.enabled !== undefined && ALWAYS_ON.includes(input.subjectType)) throw ApiError.badRequest('This chat is part of the listing and stays on. Close it instead.');
    if (input.chatAccess && input.subjectType !== 'EVENT') throw ApiError.badRequest('Only events have a choice of who joins the chat.');
    if (input.chatAfterEnd && input.subjectType !== 'EVENT' && input.subjectType !== 'ACTIVITY') throw ApiError.badRequest('Only activities and events end.');
    const data: Record<string, unknown> = {};
    if (input.enabled !== undefined) data.chatEnabled = input.enabled;
    if (input.chatAccess) data.chatAccess = input.chatAccess;
    if (input.chatAfterEnd) data.chatAfterEnd = input.chatAfterEnd;
    if (!Object.keys(data).length) throw ApiError.badRequest('Nothing to change.');
    let before: Record<string, unknown> | null = null;
    if (input.subjectType === 'ACTIVITY') { before = await prisma.activity.findUnique({ where: { id: input.subjectId }, select: { chatEnabled: true, chatAfterEnd: true } }); await prisma.activity.update({ where: { id: input.subjectId }, data }); }
    if (input.subjectType === 'EVENT') { before = await prisma.event.findUnique({ where: { id: input.subjectId }, select: { chatEnabled: true, chatAccess: true, chatAfterEnd: true } }); await prisma.event.update({ where: { id: input.subjectId }, data }); }
    if (input.subjectType === 'COMMUNITY') { before = await prisma.community.findUnique({ where: { id: input.subjectId }, select: { chatEnabled: true } }); await prisma.community.update({ where: { id: input.subjectId }, data: { chatEnabled: data.chatEnabled as boolean | undefined } }); }
    if (input.subjectType === 'GATHERING' && data.chatEnabled !== undefined) { before = await prisma.gathering.findUnique({ where: { id: input.subjectId }, select: { chatEnabled: true } }); await prisma.gathering.update({ where: { id: input.subjectId }, data: { chatEnabled: data.chatEnabled as boolean } }); }
    const parts = [
      input.enabled !== undefined ? (input.enabled ? 'switched on' : 'switched off') : null,
      input.chatAccess ? `open to ${input.chatAccess === 'CONFIRMED' ? 'confirmed attendees only' : 'every registered attendee who owes nothing'}` : null,
      input.chatAfterEnd ? `after it ends: ${input.chatAfterEnd === 'READ_ONLY' ? 'read-only' : 'stays open'}` : null,
    ].filter(Boolean);
    await audit(req, { action: 'update', entityType: MODULE[input.subjectType], entityId: input.subjectId, summary: `Group chat ${parts.join(', ')} for ${info.title}`, before, after: data });
    res.json({ enabled: input.enabled ?? info.enabled, ...data });
  }),
);

/**
 * For an activity or event page: whether the viewer can open its chat (the same conversation as in
 * Chats, never a second one), why not if they cannot, and the organiser's settings when they run it.
 * Nothing about the conversation is created here.
 */
groupChatsRouter.get(
  '/subject',
  route(async (req, res) => {
    const subject = subjectSchema.parse({ subjectType: String(req.query.type ?? '').toUpperCase(), subjectId: req.query.id });
    const info = await access(subject.subjectType, subject.subjectId, req.auth!);
    if (!info) throw ApiError.notFound();
    const conversation = await prisma.conversation.findUnique({ where: { subjectType_subjectId: subject }, select: { id: true, archivedAt: true } });
    const mine = conversation ? await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: conversation.id, userId: req.auth!.id } } }) : null;
    const runs = info.isOrganiser || info.isStaff;
    const removed = !!mine?.bannedAt && !runs;
    const inside = info.isMember || runs;
    // Former members (left, withdrew, removed) can still open their read-only history.
    const history = !!mine && (!inside || removed);
    let reason: string | null = null;
    if (removed) reason = 'REMOVED';
    else if (!inside) reason = subject.subjectType === 'EVENT' ? 'NOT_ATTENDING' : 'NOT_JOINED';
    else if (!info.enabled && !runs && subject.subjectType !== 'COMMUNITY') reason = 'DISABLED';
    const canOpen = (inside && !removed && (info.enabled || runs || subject.subjectType === 'COMMUNITY')) || history;
    const settings = runs && (subject.subjectType === 'EVENT' || subject.subjectType === 'ACTIVITY')
      ? subject.subjectType === 'EVENT'
        ? await prisma.event.findUnique({ where: { id: subject.subjectId }, select: { chatAccess: true, chatAfterEnd: true } })
        : await prisma.activity.findUnique({ where: { id: subject.subjectId }, select: { chatAfterEnd: true } })
      : null;
    res.json({
      canOpen,
      conversationId: canOpen ? conversation?.id ?? null : null,
      reason,
      history,
      enabled: info.enabled,
      canModerate: runs || (MANAGED.includes(subject.subjectType) && mine?.role === 'MODERATOR' && info.isMember && !removed),
      isOrganiser: info.isOrganiser,
      lifecycle: info.lifecycle ?? null,
      readOnly: !!info.readOnly || !!conversation?.archivedAt,
      settings,
    });
  }),
);

/**
 * Participants of an activity, or attendees of an event: usernames and pictures only, never contact
 * details. Members and the organiser see the list; an activity or event whose organiser turned "Show who
 * is going" off shows it to the organiser and the team only. Everyone else sees the count.
 */
groupChatsRouter.get(
  '/subject/people',
  route(async (req, res) => {
    const subject = subjectSchema.parse({ subjectType: String(req.query.type ?? '').toUpperCase(), subjectId: req.query.id });
    if (subject.subjectType !== 'ACTIVITY' && subject.subjectType !== 'EVENT') throw ApiError.badRequest('Only activities and events have participant lists.');
    const info = await access(subject.subjectType, subject.subjectId, req.auth!);
    if (!info) throw ApiError.notFound();
    const runs = info.isOrganiser || info.isStaff;
    let userIds: string[] = [];
    let visible = runs || info.isMember;
    if (subject.subjectType === 'ACTIVITY') {
      if (!runs && !(await showsWhoIsGoing('ACTIVITY', subject.subjectId))) visible = false;
      const [participants, sessions] = await Promise.all([
        prisma.activityParticipant.findMany({ where: { activityId: subject.subjectId, status: 'APPROVED' }, select: { userId: true }, orderBy: { createdAt: 'asc' } }),
        prisma.sessionRegistration.findMany({ where: { status: 'REGISTERED', session: { activityId: subject.subjectId } }, select: { userId: true } }),
      ]);
      userIds = [...new Set([...participants.map((p) => p.userId), ...sessions.map((r) => r.userId)])];
    } else {
      const event = await prisma.event.findUniqueOrThrow({ where: { id: subject.subjectId }, select: { chatAccess: true, attendeesVisible: true } });
      if (!event.attendeesVisible && !runs) visible = false;
      const rows = await prisma.eventRegistration.findMany({ where: eventAttendeeWhere(subject.subjectId, event.chatAccess), select: { userId: true }, orderBy: { createdAt: 'asc' } });
      userIds = [...new Set(rows.map((r) => r.userId).filter((id): id is string => !!id))];
    }
    const conversation = await prisma.conversation.findUnique({ where: { subjectType_subjectId: subject }, select: { id: true } });
    if (!visible) return res.json({ count: userIds.length, visible: false, items: [] });
    // Someone who blocked the viewer, or whom the viewer blocked, is left out of the list (still counted), for
    // everyone. A suspended account is left out the same way, except to Enhakkore's team.
    const hidden = await blockedSet(req.auth!.id);
    const named = info.isStaff ? {} : await participantWhere(req.auth!.id);
    const viewerAge = await viewerGroup(req.auth!.id);
    // Age safety: the team, and the organiser of an approved mixed-age activity or event, see everyone;
    // the organiser of a single-category activity sees their own category; other participants see only
    // those who may appear to them by age, and never hidden profiles.
    const { seesAll } = await chatVisibility(subject.subjectType, subject.subjectId, info, req.auth!.id);
    const ageWhere = seesAll ? {} : runs ? { OR: [{ id: req.auth!.id }, { AND: [appearsToWhere(viewerAge)] }] } : { OR: [{ id: req.auth!.id }, { AND: [appearsToWhere(viewerAge)], profileVisibility: { not: 'HIDDEN' } }] };
    const [users, chatRows] = await Promise.all([
      prisma.user.findMany({ where: { id: { in: userIds.filter((id) => !hidden.has(id)).slice(0, 300) }, AND: [ageWhere, named] }, select: { id: true, name: true, username: true, avatarUrl: true, role: true } }),
      conversation ? prisma.conversationMember.findMany({ where: { conversationId: conversation.id, userId: { in: userIds } }, select: { userId: true, role: true, bannedAt: true, silencedUntil: true } }) : Promise.resolve([]),
    ]);
    const chatOf = new Map(chatRows.map((r) => [r.userId, r]));
    const order = new Map(userIds.map((id, i) => [id, i]));
    users.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    res.json({
      count: userIds.length,
      visible: true,
      conversationId: conversation?.id ?? null,
      items: users.filter((u) => !isHiddenOwner(u.id) || u.id === req.auth!.id).map((u) => {
        const chat = chatOf.get(u.id);
        return {
          ...author(u),
          isOrganizer: u.id === info.organiserUserId,
          moderator: chat?.role === 'MODERATOR',
          // Moderation state only for those who run the chat.
          ...(runs ? { removed: !!chat?.bannedAt, silencedUntil: chat?.silencedUntil && chat.silencedUntil.getTime() > Date.now() ? chat.silencedUntil.toISOString() : null } : {}),
        };
      }),
    });
  }),
);

/** Event updates: the organiser's announcements in the chat, for the event page's Updates tab. */
groupChatsRouter.get(
  '/subject/updates',
  route(async (req, res) => {
    const subject = subjectSchema.parse({ subjectType: String(req.query.type ?? '').toUpperCase(), subjectId: req.query.id });
    const conversation = await prisma.conversation.findUnique({ where: { subjectType_subjectId: subject }, select: { id: true } });
    if (!conversation) {
      const info = await access(subject.subjectType, subject.subjectId, req.auth!);
      if (!info || (!info.isMember && !info.isOrganiser && !info.isStaff)) throw ApiError.forbidden('Updates are for people taking part.');
      return res.json({ items: [] });
    }
    const { info, historyUntil, gapHidden } = await loadConversation(conversation.id, req.auth!);
    const rows = await prisma.message.findMany({ where: { conversationId: conversation.id, kind: 'ANNOUNCEMENT', ...(historyUntil ? { createdAt: { lte: historyUntil } } : {}), ...(gapHidden ? { AND: [gapHidden] } : {}) }, include: { author: true }, orderBy: { createdAt: 'desc' }, take: 50 });
    // Age safety: the same rule as the chat's message list. An organiser the viewer may not see by name
    // (another age category, or the viewer inside the pause after a change) is the anonymous label, with no
    // id, picture or organiser flag. The team, the organiser of a mixed-age event and same-category
    // attendees see the name.
    const vis = await chatVisibility(subject.subjectType, subject.subjectId, info, req.auth!.id);
    res.json({
      items: rows.map((m) => ({
        ...toMessage(m, info.organiserUserId),
        author: vis.shows(m.author) ? { ...author(m.author), isOrganizer: m.author.id === info.organiserUserId } : { ...ANONYMOUS_AUTHOR, isOrganizer: false },
      })),
    });
  }),
);

/**
 * Organiser and moderator controls over one member of an activity or event chat.
 * The organiser and the team can do everything; an appointed moderator can mute and remove ordinary
 * members only. Nobody can act on the organiser or the team. Each change is audited and the member told.
 */
async function moderationTarget(req: { params: Record<string, string>; auth?: AuthUser }) {
  const loaded = await loadConversation(req.params.id, req.auth!);
  if (!MANAGED.includes(loaded.subjectType)) throw ApiError.badRequest('Community chats are managed from the community’s member list.');
  if (!loaded.canModerate) throw ApiError.forbidden('Only the organiser and moderators can do that.');
  const targetId = req.params.userId;
  if (targetId === req.auth!.id) throw ApiError.badRequest('You cannot do that to yourself.');
  const user = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true, name: true, username: true, role: true } });
  if (!user) throw ApiError.notFound('That member does not exist.');
  const target = await access(loaded.subjectType, loaded.conversation.subjectId!, { ...(req.auth as AuthUser), id: user.id, permissions: [], scope: 'OWN' } as AuthUser);
  if (!target) throw ApiError.notFound();
  if (target.isOrganiser || user.id === loaded.info.organiserUserId) throw ApiError.forbidden('The organiser cannot be removed or muted.');
  const row = await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: loaded.conversation.id, userId: user.id } } });
  const actorRuns = loaded.info.isOrganiser || loaded.info.isStaff;
  if (!actorRuns && row?.role === 'MODERATOR') throw ApiError.forbidden('Only the organiser can act on another moderator.');
  if (!target.isMember && !row) throw ApiError.notFound('That person is not in this chat.');
  const label = user.username ? `@${user.username}` : user.name.split(' ')[0];
  return { ...loaded, user, row, label, actorRuns, targetIsMember: target.isMember };
}

/** Whether a removal was placed by someone no higher than an appointed moderator, so a moderator may lift it. */
async function moderatorMayLift(conversationId: string, bannedById: string | null, actorId: string, organiserUserId: string | null): Promise<boolean> {
  if (!bannedById) return false;
  if (bannedById === actorId) return true;
  if (bannedById === organiserUserId) return false;
  const [banner, bannerRow] = await Promise.all([
    prisma.user.findUnique({ where: { id: bannedById }, select: { role: true, ...TEAM_ROLES } }),
    prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId: bannedById } }, select: { role: true } }),
  ]);
  if (!banner || isTeamAccount(banner)) return false;
  return bannerRow?.role === 'MODERATOR';
}

/**
 * A notice in the chat. It never names a member (who and why stay in the audit log and moderation records),
 * and its live copies carry the acting member only to viewers allowed to see them by name.
 */
async function systemNotice(conversationId: string, actorId: string, body: string, organiserUserId: string | null, seesAllIds: string[]) {
  const notice = await prisma.message.create({ data: { conversationId, userId: actorId, kind: 'SYSTEM', body }, include: { author: true } });
  broadcastMessage(conversationId, { ...toMessage(notice, organiserUserId), author: { ...author(notice.author), isOrganizer: false } } as Parameters<typeof broadcastMessage>[1], { author: notice.author, seesAllIds, anonymous: { ...ANONYMOUS_AUTHOR, isOrganizer: false } });
}

/** Remove a member from the chat at once (history up to now stays readable for them), or let them back. */
groupChatsRouter.post(
  '/:id/members/:userId/remove',
  route(async (req, res) => {
    const restore = req.body?.restore === true;
    const t = await moderationTarget(req);
    const now = new Date();
    if (restore) {
      if (!t.row?.bannedAt) return res.json({ removed: false });
      // A moderator may only lift a removal made by a moderator (or themselves): a removal by the
      // organiser, the team or with no recorded author (safety action) stays until they lift it.
      if (!t.actorRuns && !(await moderatorMayLift(t.conversation.id, t.row.bannedById, req.auth!.id, t.info.organiserUserId))) {
        throw ApiError.forbidden('The organiser removed this member. Only the organiser can let them back.');
      }
      await prisma.conversationMember.update({ where: { id: t.row.id }, data: { bannedAt: null, bannedById: null, leftAt: t.targetIsMember ? null : t.row.leftAt } });
      await audit(req, { action: 'update', entityType: 'conversations', entityId: t.conversation.id, summary: `Let ${t.label} back into the group chat for ${t.info.title}` });
      await notify({ userId: t.user.id, type: 'TRIP_UPDATE', title: t.info.title, body: 'You can take part in the group chat again.', link: `/account/chats/${t.conversation.id}` });
      return res.json({ removed: false });
    }
    await prisma.conversationMember.upsert({
      where: { conversationId_userId: { conversationId: t.conversation.id, userId: t.user.id } },
      create: { conversationId: t.conversation.id, userId: t.user.id, bannedAt: now, bannedById: req.auth!.id, leftAt: now, role: 'TRAVELER' },
      update: { bannedAt: now, bannedById: req.auth!.id, leftAt: t.row?.leftAt ?? now, role: 'TRAVELER' },
    });
    // Off the live channel straight away: no new messages, no typing, nothing to post with.
    await removeFromConversation(t.conversation.id, t.user.id);
    emitToUser(t.user.id, 'inbox:changed', { conversationId: t.conversation.id, mine: false });
    await systemNotice(t.conversation.id, req.auth!.id, 'A member was removed from the group chat.', t.info.organiserUserId, await seesAllIdsOf(t.subjectType, t.conversation.subjectId!, t.info.organiserUserId));
    await audit(req, { action: 'update', entityType: 'conversations', entityId: t.conversation.id, summary: `Removed ${t.label} from the group chat for ${t.info.title}`, after: { userId: t.user.id } });
    await notify({ userId: t.user.id, type: 'TRIP_UPDATE', title: t.info.title, body: 'The organiser removed you from the group chat. Your registration is not affected.', link: t.info.href });
    res.json({ removed: true });
  }),
);

/** Mute a member for a while (they read but cannot post), or lift it. */
groupChatsRouter.post(
  '/:id/members/:userId/silence',
  route(async (req, res) => {
    const { minutes } = z.object({ minutes: z.number().int().min(0).max(60 * 24 * 30) }).parse(req.body);
    const t = await moderationTarget(req);
    const until = minutes > 0 ? new Date(Date.now() + minutes * 60_000) : null;
    await prisma.conversationMember.upsert({
      where: { conversationId_userId: { conversationId: t.conversation.id, userId: t.user.id } },
      create: { conversationId: t.conversation.id, userId: t.user.id, silencedUntil: until },
      update: { silencedUntil: until },
    });
    await audit(req, { action: 'update', entityType: 'conversations', entityId: t.conversation.id, summary: until ? `Muted ${t.label} for ${minutes} minutes in ${t.info.title}` : `Unmuted ${t.label} in ${t.info.title}` });
    await notify({ userId: t.user.id, type: 'TRIP_UPDATE', title: t.info.title, body: until ? 'A moderator muted you in the group chat for now. You can still read it.' : 'You can post in the group chat again.', link: `/account/chats/${t.conversation.id}` });
    res.json({ silencedUntil: until?.toISOString() ?? null });
  }),
);

/** The organiser appoints or stands down a moderator. */
groupChatsRouter.post(
  '/:id/members/:userId/role',
  route(async (req, res) => {
    const { role } = z.object({ role: z.enum(['MODERATOR', 'MEMBER']) }).parse(req.body);
    const t = await moderationTarget(req);
    if (!t.actorRuns) throw ApiError.forbidden('Only the organiser can choose moderators.');
    if (role === 'MODERATOR' && (!t.targetIsMember || t.row?.bannedAt)) throw ApiError.badRequest('Only current participants can be moderators.');
    await prisma.conversationMember.upsert({
      where: { conversationId_userId: { conversationId: t.conversation.id, userId: t.user.id } },
      create: { conversationId: t.conversation.id, userId: t.user.id, role: role === 'MODERATOR' ? 'MODERATOR' : 'TRAVELER' },
      update: { role: role === 'MODERATOR' ? 'MODERATOR' : 'TRAVELER' },
    });
    await audit(req, { action: 'update', entityType: 'conversations', entityId: t.conversation.id, summary: `${role === 'MODERATOR' ? 'Made' : 'Stood down'} ${t.label} ${role === 'MODERATOR' ? 'a moderator' : 'as moderator'} in ${t.info.title}` });
    if (role === 'MODERATOR') await notify({ userId: t.user.id, type: 'TRIP_UPDATE', title: t.info.title, body: 'The organiser made you a moderator of the group chat.', link: `/account/chats/${t.conversation.id}` });
    res.json({ role });
  }),
);

/** Public view of a member in the chat: username and first name only. */
function author(user: { id: string; name: string; username: string | null; avatarUrl: string | null; role: string }) {
  // The website owner, while invisible, speaks as Enhakkore.
  if (isHiddenOwner(user.id)) return { id: user.id, name: OWNER_ALIAS.name, avatarUrl: OWNER_ALIAS.avatarUrl, role: 'STAFF', official: true };
  return { id: user.id, name: authorName(user), avatarUrl: user.avatarUrl, role: user.role };
}

/** That name alone, for a reply preview. */
function authorName(user: { id: string; name: string; username: string | null }): string {
  return isHiddenOwner(user.id) ? OWNER_ALIAS.name : user.username ? `@${user.username}` : user.name.split(' ')[0]!;
}

groupChatsRouter.get(
  '/:id',
  route(async (req, res) => {
    const { conversation, subjectType, info, membership, canPost, canModerate, historyUntil } = await loadConversation(req.params.id, req.auth!);
    const [members, pinned] = await Promise.all([
      // Current members only: people who left or were removed are not listed.
      prisma.conversationMember.findMany({ where: { conversationId: conversation.id, leftAt: null, bannedAt: null }, include: { user: { select: { id: true, name: true, username: true, avatarUrl: true, role: true, dateOfBirth: true, profileVisibility: true, status: true } } }, orderBy: { joinedAt: 'asc' } }),
      prisma.message.findMany({ where: { conversationId: conversation.id, pinned: true }, include: { author: true }, orderBy: { createdAt: 'desc' } }),
    ]);
    // Age safety: the members list follows the same rule as the rosters (services/ageSafety.ts). Only the
    // team and the organiser or managers of an approved mixed-age space see every member; everyone else
    // sees their own category only, and ordinary members see hidden profiles without a name or link.
    const vis = await chatVisibility(subjectType, conversation.subjectId!, info, req.auth!.id);
    const shownMembers = members.filter((member) => vis.shows(member.user));
    const shownIds = new Set(shownMembers.map((m) => m.userId));
    const anonymiseHidden = !vis.runs;
    // The same people as the listing's own page, so the chat is not a way around it. Participant and member
    // chats leave out suspended accounts (except to Enhakkore's team) and, for members who do not run or
    // moderate the chat, anyone blocked either way. With "Show who is going" off, those members see the others
    // without a name or link; the organiser and moderators stay named. Messages keep their authors.
    const people = PARTICIPANT_CHATS.includes(subjectType);
    const ordinary = !vis.runs && !canModerate;
    const named = people && !info.isStaff ? await participantFilter(req.auth!.id) : () => true;
    const listed = shownMembers.filter((m) => (ordinary ? named(m.user) : info.isStaff || !people || m.user.status === 'ACTIVE' || m.userId === req.auth!.id));
    const listedIds = new Set(listed.map((m) => m.userId));
    const namesOff = ordinary && (subjectType === 'ACTIVITY' || subjectType === 'EVENT') && !(await showsWhoIsGoing(subjectType, conversation.subjectId!));
    const unnamed = (m: (typeof members)[number]) => m.userId !== req.auth!.id && ((anonymiseHidden && m.user.profileVisibility === 'HIDDEN') || (namesOff && m.role !== 'MODERATOR' && m.userId !== info.organiserUserId));
    const nameOf = (u: { id: string; name: string; username: string | null; avatarUrl: string | null; role: string }) => (shownIds.has(u.id) || u.id === req.auth!.id || isHiddenOwner(u.id) ? author(u) : ANONYMOUS_AUTHOR);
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
      adminIds: adminIds.filter((id) => vis.seesAll || listedIds.has(id) || isHiddenOwner(id) || id === info.organiserUserId),
      // Owner, admins and moderators of the community or group (what a member sheet offers depends on them).
      roles: Object.fromEntries(leaders.filter((m) => vis.seesAll || listedIds.has(m.userId) || isHiddenOwner(m.userId)).map((m) => [m.userId, m.role])),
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
      members: listed.filter((member) => !isHiddenOwner(member.user.id) || member.user.id === req.auth!.id).map((member, index) => ({
        ...(unnamed(member) ? { ...ANONYMOUS_AUTHOR, id: `hidden-${index}` } : author(member.user)),
        groupRole: member.role,
        // Mute state only for those who moderate.
        ...(canModerate ? { silencedUntil: member.silencedUntil && member.silencedUntil.getTime() > Date.now() ? member.silencedUntil.toISOString() : null } : {}),
      })),
      // Activities and events: where it is in its life, and whether the chat is read-only because of it.
      lifecycle: info.lifecycle ?? null,
      readOnly: !!info.readOnly,
      startsAt: info.startsAt ? info.startsAt.toISOString() : null,
      viewerIsModerator: membership?.role === 'MODERATOR' && canModerate && !info.isOrganiser,
      moderatorIds: MANAGED.includes(subjectType) ? listed.filter((m) => m.role === 'MODERATOR').map((m) => m.userId) : [],
      silencedUntil: membership?.silencedUntil && membership.silencedUntil.getTime() > Date.now() ? membership.silencedUntil.toISOString() : null,
      // For a community or group: everyone who belongs to it, not only those who opened the chat.
      memberCount: subjectType === 'COMMUNITY' ? await prisma.communityMember.count({ where: { communityId: conversation.subjectId!, status: 'ACTIVE' } }) : shownMembers.length,
      pinned: pinned.map((message) => ({ ...toMessage(message, info.organiserUserId), author: vis.shows(message.author) ? { ...author(message.author), isOrganizer: message.author.id === info.organiserUserId } : { ...nameOf(message.author), isOrganizer: false } })),
    });
  }),
);

groupChatsRouter.get(
  '/:id/messages',
  route(async (req, res) => {
    const { conversation, info, historyUntil, gapHidden } = await loadConversation(req.params.id, req.auth!);
    const page = await messagePage(conversation.id, req.query);
    const blocked = (await prisma.block.findMany({ where: { blockerId: req.auth!.id }, select: { blockedId: true } })).map((row) => row.blockedId);
    const found = await prisma.message.findMany({
      where: {
        AND: [
          { conversationId: conversation.id },
          page.where,
          // Former members read only what was said while they were in.
          ...(historyUntil ? [{ createdAt: { lte: historyUntil } }] : []),
          ...(gapHidden ? [gapHidden] : []),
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
    const replies = new Map((await prisma.message.findMany({ where: { id: { in: replyIds } }, include: { author: { select: { id: true, name: true, username: true, dateOfBirth: true } } } })).map((m) => [m.id, m]));
    // Age safety: an author the viewer may not see by name (another category, in a mixed-age space)
    // is shown with a label that links to nobody (no id, no username).
    const vis = await chatVisibility(conversation.subjectType!, conversation.subjectId!, info, req.auth!.id);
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
          author: vis.shows(message.author) ? { ...author(message.author), isOrganizer: message.author.id === info.organiserUserId } : { ...ANONYMOUS_AUTHOR, isOrganizer: false },
          replyTo: reply ? { id: reply.id, body: shortenText(reply.body, 140), author: !vis.shows(reply.author) ? ANONYMOUS_AUTHOR.name : authorName(reply.author) } : null,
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
    const { conversation, info, canPost, historyUntil } = await loadConversation(req.params.id, req.auth!);
    if (input.clientId) {
      const already = await prisma.message.findUnique({ where: { conversationId_clientId: { conversationId: conversation.id, clientId: input.clientId } }, include: { author: true } });
      if (already && already.userId === req.auth!.id) {
        return res.status(200).json({ ...toMessage(already, info.organiserUserId), clientId: already.clientId, author: { ...author(already.author), isOrganizer: already.author.id === info.organiserUserId }, replayed: true });
      }
    }
    if (historyUntil) throw ApiError.forbidden('You are no longer in this group. You can still read what was said while you were in it.');
    if (info.muted) throw ApiError.forbidden('A moderator has muted you in this group for now. You can still read it.');
    if (info.readOnly) throw ApiError.forbidden(info.lifecycle === 'CANCELLED' ? 'This was cancelled, so its chat is read-only.' : info.lifecycle === 'ARCHIVED' ? 'This has been archived, so its chat is read-only.' : 'This has ended and the organiser made its chat read-only.');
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
    const replyRow = input.replyToId ? await prisma.message.findFirst({ where: { id: input.replyToId, conversationId: conversation.id }, include: { author: { select: { id: true, name: true, username: true, dateOfBirth: true } } } }) : null;
    if (input.replyToId && !replyRow) throw ApiError.badRequest('That message is not in this chat.');
    // Sexual content is never delivered straight away: it waits for a moderator in the review queue
    // (services/contentScreening.ts, surface CHAT_MESSAGE) and reaches the chat only if approved. Nobody
    // is removed from a chat or community automatically, and the chat sees no notice. The catch is kept
    // in the moderation history (services/safety.ts recordFilterCatch).
    const caught = sexualText(input.body) ?? ((input.attachments.length && ['IMAGE', 'TEXT'].includes(input.kind)) || input.kind === 'IMAGE' ? ((await sexualImages(input.attachments, req.get('host'))) === true ? 'SEXUAL_IMAGE' : null) : null);
    if (caught) {
      const hold = await holdPost({
        surface: 'CHAT_MESSAGE',
        contextId: conversation.id,
        authorId: req.auth!.id,
        payload: { variant: 'group', body: input.body, kind: input.kind, attachments: input.attachments, replyToId: input.replyToId ?? null, clientId: input.clientId ?? null, caught },
        matches: [],
        clientKey: input.clientId ?? null,
      });
      await recordFilterCatch({ userId: req.auth!.id, conversationId: conversation.id, reason: caught });
      throw heldChatError(hold);
    }
    // Before anyone is told about this message: in an under-16 space, members of the other category
    // (someone who has turned 16, or an adult let in while the space had no host) lose their seat, so
    // they neither receive it live nor are notified (B2, the birthday gap).
    await sweepOtherCategory(conversation.subjectType, conversation.subjectId, info.organiserUserId, req.auth!.id);
    const message = await prisma.message.create({
      data: { conversationId: conversation.id, userId: req.auth!.id, body: input.body, kind: input.kind, attachments: JSON.stringify(input.attachments), replyToId: input.replyToId ?? null, clientId: input.clientId ?? null },
      include: { author: true },
    }).catch(async (error) => {
      if ((error as { code?: string }).code === 'P2002' && input.clientId) {
        return prisma.message.findUniqueOrThrow({ where: { conversationId_clientId: { conversationId: conversation.id, clientId: input.clientId } }, include: { author: true } });
      }
      throw error;
    });
    const dto = await deliverGroupMessage(conversation, info, message, replyRow, req.auth!.id, input);
    // The sender's own copy: the reply preview follows the same rule as their message list.
    const senderSeesReply = !replyRow || (await chatVisibility(conversation.subjectType!, conversation.subjectId!, info, req.auth!.id)).shows(replyRow.author);
    res.status(201).json(senderSeesReply ? dto : { ...dto, replyTo: { ...dto.replyTo!, author: ANONYMOUS_AUTHOR.name } });
  }),
);

type LoadedChat = Awaited<ReturnType<typeof loadConversation>>;
type StoredMessage = Prisma.MessageGetPayload<{ include: { author: true } }>;
type ReplyRow = { id: string; body: string; author: { id: string; name: string; username: string | null; dateOfBirth: Date | null } } | null;

/**
 * A stored message reaches the chat: live copies (named only to those who may see the author) and, after
 * the reply, notifications. Shared by a normal send and by a moderator approving a held message.
 */
async function deliverGroupMessage(conversation: LoadedChat['conversation'], info: LoadedChat['info'], message: StoredMessage, replyRow: ReplyRow, senderId: string, input: { body: string; kind: string }) {
  const dto = {
    ...toMessage(message, info.organiserUserId), clientId: message.clientId,
    author: { ...author(message.author), isOrganizer: message.author.id === info.organiserUserId },
    replyTo: replyRow ? { id: replyRow.id, body: shortenText(replyRow.body, 140), author: authorName(replyRow.author) } : null,
    reactions: [],
  };
  // Live copies: a viewer who may not see the author by name gets the label that links to nobody, and a
  // viewer who may not see whom it replies to gets "Member" in the reply preview.
  const seesAllIds = await seesAllIdsOf(conversation.subjectType!, conversation.subjectId!, info.organiserUserId);
  broadcastMessage(conversation.id, dto as Parameters<typeof broadcastMessage>[1], { author: message.author, seesAllIds, anonymous: { ...ANONYMOUS_AUTHOR, isOrganizer: false }, replyAuthor: replyRow?.author ?? null });
  // After the reply: telling every member (a community can have thousands) never holds up the sender.
  void (async () => {
  const members = await prisma.conversationMember.findMany({ where: { conversationId: conversation.id, userId: { not: senderId }, muted: false, leftAt: null, bannedAt: null }, select: { userId: true, user: { select: { username: true } } } });
  // Someone who blocked the sender hears nothing from them.
  const blockers = new Set((await prisma.block.findMany({ where: { blockedId: senderId, blockerId: { in: members.map((m) => m.userId) } }, select: { blockerId: true } })).map((b) => b.blockerId));
  const link = `/account/chats/${conversation.id}`;
  const recipients = members.map((m) => m.userId).filter((id) => !blockers.has(id));
  // Age safety: the author's name and picture go only to recipients allowed to see them by name.
  const nameShownTo = await namedTo(recipients, message.author, seesAllIds);
  // Replies and @mentions reach that person even while the chat already has unread messages for them.
  if (input.kind !== 'ANNOUNCEMENT') {
    const named = new Set([...input.body.matchAll(/@([a-z0-9._]{3,20})/gi)].map((m) => m[1]!.toLowerCase()));
    const direct = new Map<string, string>();
    if (replyRow && replyRow.author.id !== senderId) direct.set(replyRow.author.id, `${dto.author.name} replied to you · ${info.title}`);
    for (const m of members) if (m.user.username && named.has(m.user.username.toLowerCase()) && !direct.has(m.userId)) direct.set(m.userId, `${dto.author.name} mentioned you · ${info.title}`);
    // Age safety: a personal "mentioned you / replied to you" alert never crosses age categories;
    // those members get the ordinary group notice instead.
    if (direct.size) {
      const ages = await prisma.user.findMany({ where: { id: { in: [senderId, ...direct.keys()] } }, select: { id: true, dateOfBirth: true } });
      const senderGroup = ageGroup(ages.find((a) => a.id === senderId)?.dateOfBirth ?? null);
      for (const a of ages) if (a.id !== senderId && !canPrivatelyInteract(senderGroup, ageGroup(a.dateOfBirth))) direct.delete(a.id);
      // Nor does it name the sender to someone who may not see them (inside their pause, for example).
      for (const userId of [...direct.keys()]) if (!nameShownTo.has(userId)) direct.delete(userId);
    }
    for (const [userId, title] of direct) {
      if (!recipients.includes(userId)) continue;
      await notify({ userId, type: 'CHAT_MESSAGE', title, body: shortenText(input.body, 120), link, entityId: conversation.id, dedupeKey: `chat-direct:${message.id}:${userId}`, push: { title, icon: dto.author.avatarUrl ?? null } });
    }
    for (const userId of direct.keys()) { const i = recipients.indexOf(userId); if (i >= 0) recipients.splice(i, 1); }
  }
  if (input.kind === 'ANNOUNCEMENT') {
    await notifyMany(recipients, { type: 'ANNOUNCEMENT', title: `Announcement · ${info.title}`, body: shortenText(input.body, 160), link });
  } else {
    const already = new Set((await prisma.notification.findMany({ where: { userId: { in: recipients }, link, read: false, type: 'CHAT_MESSAGE' }, select: { userId: true } })).map((r) => r.userId));
    const due = recipients.filter((id) => !already.has(id));
    await notifyMany(due.filter((id) => nameShownTo.has(id)), { type: 'CHAT_MESSAGE', title: `New messages · ${info.title}`, body: `${dto.author.name}: ${shortenText(input.body, 120)}`, link, entityId: conversation.id, push: { title: info.title, icon: dto.author.avatarUrl ?? null } });
    await notifyMany(due.filter((id) => !nameShownTo.has(id)), { type: 'CHAT_MESSAGE', title: `New messages · ${info.title}`, body: `${ANONYMOUS_AUTHOR.name}: ${shortenText(input.body, 120)}`, link, entityId: conversation.id, push: { title: info.title, icon: null } });
  }
  })().catch((error) => console.error('[group chat] notify failed', error));
  return dto;
}


/*
 * Approving a held message: the author's right to post in this chat is checked again now, with the same
 * rules as a normal send (left or removed, muted, read-only, chat switched off). It is then stored and
 * delivered as if just sent. A reply to a message that has since gone is sent without the reply.
 */
async function heldGroupContext(hold: { authorId: string; contextId: string }, kind: unknown) {
  const author = await authUserForAccount(hold.authorId);
  if (!author) throw cannotPublish('The author’s account is no longer active.');
  const loaded = await loadConversation(hold.contextId, author).catch(() => {
    throw cannotPublish('That chat no longer exists.');
  });
  if (loaded.historyUntil) throw cannotPublish('The author is no longer in this chat.');
  if (loaded.info.muted) throw cannotPublish('The author is muted in this chat.');
  if (loaded.info.readOnly) throw cannotPublish('This chat is read-only now.');
  if (!loaded.canPost) throw cannotPublish('The author can no longer post in this chat.');
  if (kind === 'ANNOUNCEMENT' && !loaded.info.isOrganiser) throw cannotPublish('Only the organiser can post announcements.');
  return loaded;
}

registerHeldPublisher(
  'CHAT_MESSAGE',
  {
    async check(hold, payload) {
      await heldGroupContext(hold, payload.kind);
    },
    async create(tx, hold, payload) {
      const input = { body: String(payload.body ?? ''), kind: String(payload.kind ?? 'TEXT') };
      const replyToId = typeof payload.replyToId === 'string' ? payload.replyToId : null;
      const replyRow = replyToId ? await tx.message.findFirst({ where: { id: replyToId, conversationId: hold.contextId }, include: { author: { select: { id: true, name: true, username: true, dateOfBirth: true } } } }) : null;
      const clientId = typeof payload.clientId === 'string' ? payload.clientId : null;
      const taken = clientId ? await tx.message.findUnique({ where: { conversationId_clientId: { conversationId: hold.contextId, clientId } }, select: { id: true } }) : null;
      const message = await tx.message.create({
        data: { conversationId: hold.contextId, userId: hold.authorId, body: input.body, kind: input.kind, attachments: JSON.stringify(Array.isArray(payload.attachments) ? payload.attachments : []), replyToId: replyRow?.id ?? null, clientId: taken ? null : clientId },
        include: { author: true },
      });
      return {
        id: message.id,
        after: async () => {
          const { conversation, info } = await heldGroupContext(hold, input.kind);
          await sweepOtherCategory(conversation.subjectType, conversation.subjectId, info.organiserUserId, hold.authorId);
          await deliverGroupMessage(conversation, info, message, replyRow, hold.authorId, input);
        },
      };
    },
    async link(hold) {
      return `/account/chats/${hold.contextId}`;
    },
  },
  'group',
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
    const { report, duplicate } = await fileReport({ reporterId: req.auth!.id, targetType: 'MESSAGE', targetId: message.id, reason: input.reason, details: detailsWithEvidence(`${info.title}${input.details ? `\n${input.details}` : ''}`, evidenceOf(message)) });
    if (duplicate) return void res.json({ reported: true, alreadyReported: true, message: ALREADY_REPORTED });
    void alertNewReport(report, { subjectUserId: message.userId });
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
    await audit(req, { action: 'delete', entityType: 'messages', entityId: message.id, summary: `Removed a message in ${info.title}`, before: { userId: message.userId, text: 'not kept' } });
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
    const { conversation, subjectType, info, canModerate } = await loadConversation(req.params.id, req.auth!);
    if (!canModerate || (MANAGED.includes(subjectType) && !info.isOrganiser && !info.isStaff)) throw ApiError.forbidden('Only the organiser can close the group.');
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
    // Age safety: the same rule as the message list (an author the viewer may not see is "Member", linking to nobody).
    const vis = await chatVisibility(conversation.subjectType!, conversation.subjectId!, info, req.auth!.id);
    res.json({ items: rows.map((message) => ({ ...toMessage(message, info.organiserUserId), author: vis.shows(message.author) ? { ...author(message.author), isOrganizer: message.author.id === info.organiserUserId } : { ...ANONYMOUS_AUTHOR, isOrganizer: false } })) });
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
