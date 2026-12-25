import { hasPermission, shortenText } from '@enhakkore/shared';
import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { ApiError, route } from '../lib/http';
import { messagePage, finishPage } from '../services/messageCursor';
import { prisma } from '../lib/prisma';
import { alertNewReport, detailsWithEvidence, evidenceOf, fileReport, ALREADY_REPORTED } from '../services/reports';
import { authUserForAccount, requireAuth } from '../middleware/auth';
import { cannotPublish, heldChatError, holdPost, registerHeldPublisher } from '../services/contentScreening';
import { notifyMany } from '../services/notifications';
import { audit } from '../services/audit';
import { parseList, parseObjects } from '../lib/json';
import { broadcastMessage, removeFromConversation } from '../realtime/socket';
import { toConversationMember, toMessage, toTripDate } from '../serializers';
import { TEAM_ROLES, type ViewerGroup, type WithTeamRoles, appearsTo, isTeamAccount, viewerGroup } from '../services/ageSafety';
import { outsideLink, recordFilterCatch, sexualImages, sexualText, uploadedFile } from '../services/safety';
import { locationShown } from '../services/social';
import { env } from '../env';
import { ANONYMOUS_AUTHOR } from './groupChats';

export const conversationsRouter = Router();

conversationsRouter.use(requireAuth);

/**
 * Resolves the viewer's relationship to a conversation.
 *
 * This is the single access gate for trip groups. Membership comes from a
 * confirmed booking or from organizing the trip; admins get read access for
 * moderation but are not implicit posters. Every route below goes through it.
 */
async function authorize(
  conversationId: string,
  viewer: { id: string; role: string; organizerId: string | null; permissions?: string[] },
) {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: {
      departure: { include: { trip: { include: { organizer: true, destination: true, itinerary: { orderBy: { dayNumber: 'asc' } } } } } },
      members: { include: { user: PERSON } },
    },
  });

  if (!conversation) throw ApiError.notFound('That trip group does not exist.');
  // Event, activity and community groups have their own routes (experience-chats).
  if (!conversation.departure) throw ApiError.notFound('That trip group does not exist.');
  const departure = conversation.departure;

  const organizerUserId = departure.trip.organizer.userId;
  // Enhakkore's own trips are run by the team: whoever may edit trips speaks
  // for the organiser in those groups.
  const isEnhakkoreTrip = departure.trip.organizer.slug === 'enhakkore';
  const isOrganizer =
    viewer.id === organizerUserId || (isEnhakkoreTrip && hasPermission(viewer.permissions ?? [], 'trips.edit'));
  // A seat that was left or removed (safety filter, organiser) is not a membership: no reading, no posting.
  const isMember = conversation.members.some((member) => member.userId === viewer.id && !member.leftAt && !member.bannedAt);
  const isAdmin = viewer.role === 'ADMIN' || hasPermission(viewer.permissions ?? [], 'trips.view');

  if (!isMember && !isOrganizer && !isAdmin) {
    // Deliberately a 404: someone without a booking should not learn that this
    // group exists at all.
    throw ApiError.notFound('That trip group does not exist.');
  }

  const canModerate = isOrganizer || viewer.role === 'ADMIN' || hasPermission(viewer.permissions ?? [], 'trips.edit');
  // Current participants only: people who left or were removed are not listed or notified.
  const members = conversation.members.filter((member) => !member.leftAt && !member.bannedAt);
  return { conversation: { ...conversation, departure, members }, isOrganizer, isMember, isAdmin, canModerate, organizerUserId, readOnly: isReadOnly({ archivedAt: conversation.archivedAt, departure }) };
}

/** A member with the roles that say whether they are Enhakkore's team (isTeamAccount). */
const PERSON = { include: TEAM_ROLES } as const;

type ChatUser = WithTeamRoles & { id: string; name: string; avatarUrl?: string | null; dateOfBirth?: Date | null; profileVisibility?: string | null };

/**
 * Who sees everyone in a trip group by name: the trip's organiser (for Enhakkore's own trips, whoever may
 * edit trips), and the team allowed to oversee trip groups (ADMIN accounts, trips.view or trips.edit).
 * The same people authorize() lets read for moderation. Used by the REST routes and the live channel.
 */
export function tripSeesAll(viewer: { id: string; role: string; permissions?: string[] }, trip: { organizerUserId: string; isEnhakkoreTrip: boolean }) {
  const perms = viewer.permissions ?? [];
  return viewer.id === trip.organizerUserId || viewer.role === 'ADMIN' || hasPermission(perms, 'trips.view') || hasPermission(perms, 'trips.edit');
}

/**
 * Whether a viewer sees `user` by name in a trip group. Everyone else is "Member", with no id, picture,
 * username or country.
 *  - Age safety (docs/nearby/AGE_SAFETY_POLICY.md), as in other mixed-age chats (routes/groupChats.ts
 *    chatVisibility): a traveller sees members appearsTo() allows (their own category), the organiser and
 *    Enhakkore's team accounts (a partner account follows the member's rule).
 *  - Hidden profiles: a member who hid their profile is never named to other travellers, whatever their
 *    category or role (the owner's rule). Only the organiser, the team (seesAll) and the member themself see
 *    the name. The trip's organiser runs the group and is always named.
 */
export function tripShows(viewer: { id: string; group: ViewerGroup | null; seesAll: boolean }, user: ChatUser, organizerUserId: string) {
  if (viewer.seesAll || user.id === viewer.id || user.id === organizerUserId) return true;
  if (user.profileVisibility === 'HIDDEN') return false;
  return isTeamAccount(user) || appearsTo(viewer.group ?? 'UNKNOWN', user.dateOfBirth ?? null);
}

async function tripVisibility(viewerId: string, ctx: { isOrganizer: boolean; isAdmin: boolean; canModerate: boolean; organizerUserId: string }) {
  const seesAll = ctx.isOrganizer || ctx.isAdmin || ctx.canModerate;
  const group = seesAll ? null : await viewerGroup(viewerId);
  const shows = (user: ChatUser) => tripShows({ id: viewerId, group, seesAll }, user, ctx.organizerUserId);
  return { seesAll, shows, viewerId };
}

/**
 * The live-channel side of tripShows: of `viewers` (the people on a trip group's live channel), those who
 * may see `subjectId` by name. Used for typing signals. Never throws (an error names nobody).
 */
export async function tripNamedViewers(conversationId: string, subjectId: string, viewers: { id: string; role: string; permissions?: string[] }[]): Promise<Set<string>> {
  try {
    const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { departure: { select: { trip: { select: { organizer: { select: { userId: true, slug: true } } } } } } } });
    const organizer = conversation?.departure?.trip.organizer;
    if (!organizer) return new Set();
    const trip = { organizerUserId: organizer.userId, isEnhakkoreTrip: organizer.slug === 'enhakkore' };
    const subject = await prisma.user.findUnique({ where: { id: subjectId }, select: { id: true, name: true, role: true, ...TEAM_ROLES, dateOfBirth: true, profileVisibility: true } });
    if (!subject) return new Set();
    const named = new Set<string>();
    for (const viewer of viewers) {
      const seesAll = tripSeesAll(viewer, trip);
      if (tripShows({ id: viewer.id, group: seesAll ? null : await viewerGroup(viewer.id), seesAll }, subject, trip.organizerUserId)) named.add(viewer.id);
    }
    return named;
  } catch {
    return new Set();
  }
}

/**
 * A message as this viewer may see it: the author by name, or the label that links to nobody. A system
 * notice written in someone's name (the safety filter's "a message was removed") never names them to
 * other travellers: who it was stays in the moderation records. The organiser's own notices are named.
 */
function messageFor(message: { author: ChatUser; kind?: unknown } & Record<string, unknown>, organizerUserId: string, vis: { seesAll: boolean; viewerId: string; shows: (user: ChatUser) => boolean }) {
  const dto = toMessage(message, organizerUserId);
  const notice = message.kind === 'SYSTEM' && message.author.id !== organizerUserId;
  const named = notice ? vis.seesAll || message.author.id === vis.viewerId : vis.shows(message.author);
  return named ? dto : { ...dto, author: { ...ANONYMOUS_AUTHOR, isOrganizer: false } };
}

/**
 * The members list as this viewer may see it. Named members show their country only when their location
 * setting allows members to see it (the organiser and team included); hidden profiles are anonymised for
 * ordinary travellers, as in other group chats. Anonymous entries carry a placeholder id, never theirs.
 */
function membersFor(
  members: { userId: string; role: string; joinedAt: Date; user: ChatUser & { country?: string | null; profileFields?: string | null; profileVisibility?: string | null } }[],
  viewerId: string,
  vis: { seesAll: boolean; shows: (user: ChatUser) => boolean },
  organizerUserId: string,
) {
  return members.map((member, index) => {
    const user = member.user;
    const self = user.id === viewerId;
    const anonymous = !vis.shows(user) || (!vis.seesAll && !self && user.id !== organizerUserId && user.profileVisibility === 'HIDDEN');
    if (anonymous) return { id: `hidden-${index}`, name: ANONYMOUS_AUTHOR.name, avatarUrl: null, country: null, role: 'TRAVELER' as const, joinedAt: member.joinedAt.toISOString(), anonymous: true };
    const dto = toConversationMember(member);
    return { ...dto, country: self || locationShown(user) ? dto.country : null };
  });
}

/** Attachments only from Enhakkore's own storage, over https (plain http only for the API's own host outside production). */
function ownAttachment(url: string, host: string | undefined) {
  if (!uploadedFile(url, host)) return false;
  const parsed = new URL(url);
  return parsed.protocol === 'https:' || (!env.isProduction && parsed.host === host);
}

/** Booking states that keep a traveller in a trip group (the chat row is only added once a booking is confirmed). */
const SEAT_HELD = ['CONFIRMED', 'COMPLETED'];

/**
 * The live-channel gate for a trip group (socket conversation:join): the same check as authorize(),
 * and a traveller's booking must still hold a seat. The organiser's side and the team pass as they do
 * on the REST routes. Never throws.
 */
export async function mayUseTripChatLive(
  conversationId: string,
  viewer: { id: string; role: string; organizerId: string | null; permissions?: string[] },
): Promise<boolean> {
  try {
    const { conversation, isOrganizer, isMember, isAdmin } = await authorize(conversationId, viewer);
    if (isOrganizer || isAdmin) return true;
    const mine = conversation.members.find((member) => member.userId === viewer.id);
    if (!isMember || !mine) return false;
    if (mine.role !== 'TRAVELER') return true;
    const booking = await prisma.booking.findFirst({ where: { tripDateId: conversation.departure.id, userId: viewer.id, status: { in: SEAT_HELD } }, select: { id: true } });
    return !!booking;
  } catch {
    return false;
  }
}

/** A group becomes read-only when archived, or 30 days after its departure ends. History is kept. */
const ARCHIVE_AFTER_DAYS = 30;
function isReadOnly(conversation: { archivedAt: Date | null; departure: { endDate: Date } }): boolean {
  if (conversation.archivedAt) return true;
  return conversation.departure.endDate.getTime() + ARCHIVE_AFTER_DAYS * 86400000 < Date.now();
}

/** Every trip group the viewer belongs to. */
conversationsRouter.get(
  '/',
  route(async (req, res) => {
    const viewer = req.auth!;

    const memberships = await prisma.conversationMember.findMany({
      // Seats that were left or removed are not memberships (the group is no longer theirs to open).
      where: { userId: viewer.id, leftAt: null, bannedAt: null, conversation: { tripDateId: { not: null } } },
      include: {
        conversation: {
          include: {
            departure: { include: { trip: { include: { destination: true, organizer: true } } } },
            _count: { select: { members: true } },
            messages: {
              orderBy: { createdAt: 'desc' },
              take: 1,
              include: { author: PERSON },
            },
          },
        },
      },
      orderBy: { joinedAt: 'desc' },
    });

    const items = await Promise.all(
      memberships.map(async (membership) => {
        const { conversation } = membership;
        const departure = conversation.departure!;
        const trip = departure.trip;
        const organizerUserId = trip.organizer.userId;
        const vis = await tripVisibility(viewer.id, {
          isOrganizer: viewer.id === organizerUserId || (trip.organizer.slug === 'enhakkore' && hasPermission(viewer.permissions ?? [], 'trips.edit')),
          isAdmin: viewer.role === 'ADMIN' || hasPermission(viewer.permissions ?? [], 'trips.view'),
          canModerate: hasPermission(viewer.permissions ?? [], 'trips.edit'),
          organizerUserId,
        });
        const unreadCount = await prisma.message.count({
          where: {
            conversationId: conversation.id,
            createdAt: membership.lastReadAt ? { gt: membership.lastReadAt } : undefined,
            userId: { not: viewer.id },
          },
        });

        return {
          id: conversation.id,
          title: conversation.title,
          tripId: trip.id,
          tripSlug: trip.slug,
          departure: toTripDate(departure, trip.currency, trip.basePrice),
          heroImage: trip.heroImage,
          memberCount: conversation._count.members,
          unreadCount,
          lastMessage: conversation.messages[0] ? messageFor(conversation.messages[0], organizerUserId, vis) : null,
        };
      }),
    );

    // Most recent conversation first, by last message.
    items.sort((a, b) => {
      const at = a.lastMessage?.createdAt ?? '';
      const bt = b.lastMessage?.createdAt ?? '';
      return bt.localeCompare(at);
    });

    res.json({ items });
  }),
);

conversationsRouter.get(
  '/:id',
  route(async (req, res) => {
    const viewer = req.auth!;
    const { conversation, isOrganizer, isMember, isAdmin, canModerate, organizerUserId, readOnly } = await authorize(
      req.params.id,
      viewer,
    );

    const trip = conversation.departure.trip;
    const vis = await tripVisibility(viewer.id, { isOrganizer, isAdmin, canModerate, organizerUserId });
    const [pinned, documents] = await Promise.all([
      prisma.message.findMany({
        where: { conversationId: conversation.id, pinned: true },
        include: { author: PERSON },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.message.findMany({
        where: { conversationId: conversation.id, kind: { in: ['DOCUMENT', 'IMAGE'] } },
        include: { author: PERSON },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    ]);

    res.json({
      id: conversation.id,
      title: conversation.title,
      tripId: trip.id,
      tripSlug: trip.slug,
      departure: toTripDate(conversation.departure, trip.currency, trip.basePrice),
      heroImage: trip.heroImage,
      memberCount: conversation.members.length,
      unreadCount: 0,
      lastMessage: null,
      members: membersFor(conversation.members, viewer.id, vis, organizerUserId),
      pinned: pinned.map((message) => messageFor(message, organizerUserId, vis)),
      documents: documents.map((message) => messageFor(message, organizerUserId, vis)),
      trip: {
        title: trip.title,
        summary: trip.summary,
        destination: trip.destinationLabel,
        meetingPoint: trip.meetingPoint,
        departureCity: trip.departureCity,
        accommodation: trip.accommodation,
        transport: trip.transport,
        includes: parseList(trip.includes),
        excludes: parseList(trip.excludes),
        toConfirm: parseList(trip.toConfirm),
        stage: trip.stage,
        itinerary: trip.itinerary.map((day) => ({ dayNumber: day.dayNumber, title: day.title, label: day.label, summary: day.summary, accommodation: day.accommodation, stops: parseObjects(day.stops) })),
      },
      readOnly,
      archivedAt: conversation.archivedAt,
      // Admins can read for moderation but do not post into traveller groups.
      canPost: (isMember || isOrganizer) && !readOnly,
      canModerate,
      viewerIsOrganizer: isOrganizer,
      viewerIsAdmin: isAdmin,
    });
  }),
);

conversationsRouter.get(
  '/:id/messages',
  route(async (req, res) => {
    const viewer = req.auth!;
    const { conversation, organizerUserId, isOrganizer, isAdmin, canModerate } = await authorize(req.params.id, viewer);
    const vis = await tripVisibility(viewer.id, { isOrganizer, isAdmin, canModerate, organizerUserId });

    const page = await messagePage(conversation.id, req.query);

    // Messages from people the viewer has blocked are not shown to them.
    const blocked = (await prisma.block.findMany({ where: { blockerId: viewer.id }, select: { blockedId: true } })).map((row) => row.blockedId);
    const found = await prisma.message.findMany({
      where: {
        AND: [{ conversationId: conversation.id }, page.where, ...(blocked.length ? [{ userId: { notIn: blocked } }] : [])],
      },
      include: { author: PERSON },
      orderBy: page.orderBy,
      take: page.take,
    });
    const { rows: messages, hasMore } = finishPage(found, page);

    // Mark read on fetch — the unread badge should clear when the group opens.
    await prisma.conversationMember.updateMany({
      where: { conversationId: conversation.id, userId: viewer.id },
      data: { lastReadAt: new Date() },
    });

    res.json({
      items: messages.map((message) => messageFor(message, organizerUserId, vis)),
      hasMore,
    });
  }),
);

const postSchema = z.object({
  body: z.string().trim().min(1, 'Write a message.').max(2000),
  kind: z.enum(['TEXT', 'ANNOUNCEMENT', 'IMAGE', 'DOCUMENT']).default('TEXT'),
  attachments: z.array(z.string().url()).max(6).default([]),
  /** Chosen by the sender's device; a retry with the same id returns the message already stored. */
  clientId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
});

conversationsRouter.post(
  '/:id/messages',
  route(async (req, res) => {
    const viewer = req.auth!;
    const input = postSchema.parse(req.body);
    const { conversation, isOrganizer, isMember, canModerate, organizerUserId, readOnly } = await authorize(req.params.id, viewer);
    const trip = { organizerUserId, isEnhakkoreTrip: conversation.departure.trip.organizer.slug === 'enhakkore' };

    if (!isMember && !isOrganizer) {
      throw ApiError.forbidden('Only travellers on this departure can post here.');
    }
    if (readOnly) throw ApiError.forbidden('This trip group has been archived. You can still read its history.');
    if ((input.kind === 'IMAGE' || input.kind === 'DOCUMENT') && input.attachments.length === 0) {
      throw ApiError.badRequest('Attach the file first.');
    }
    // Announcements carry organizer authority, so only the organizer may send one.
    if (input.kind === 'ANNOUNCEMENT' && !isOrganizer) {
      throw ApiError.forbidden('Only the organizer can post announcements.');
    }
    if (input.clientId) {
      const already = await prisma.message.findUnique({ where: { conversationId_clientId: { conversationId: conversation.id, clientId: input.clientId } }, include: { author: PERSON } });
      if (already && already.userId === viewer.id) return res.status(200).json({ ...toMessage(already, organizerUserId), clientId: already.clientId, replayed: true });
    }
    // The same safety checks as community and event chats (routes/groupChats.ts).
    if (input.attachments.some((url) => !ownAttachment(url, req.get('host')))) {
      throw ApiError.badRequest('Send photos and files from your device. Pictures and files from other websites are not allowed in chats.');
    }
    // No outside links from travellers (scams, malware, adult sites). The organiser and the team can still share them.
    if (!isOrganizer && !canModerate && outsideLink(input.body)) {
      throw new ApiError(422, 'Links to other websites are not allowed in trip groups, to keep everyone safe from scams and harmful sites. Share the name instead.', 'link_blocked');
    }
    // Sexual content is never delivered straight away: it waits for a moderator in the review queue
    // (services/contentScreening.ts, surface CHAT_MESSAGE) and reaches the group only if approved. Nobody
    // is removed from the group automatically, and the group sees no notice. The catch is kept in the
    // moderation history (services/safety.ts recordFilterCatch).
    const caught = sexualText(input.body) ?? ((input.attachments.length && ['IMAGE', 'TEXT'].includes(input.kind)) || input.kind === 'IMAGE' ? ((await sexualImages(input.attachments)) === true ? 'SEXUAL_IMAGE' : null) : null);
    if (caught) {
      const hold = await holdPost({
        surface: 'CHAT_MESSAGE',
        contextId: conversation.id,
        authorId: viewer.id,
        payload: { variant: 'trip', body: input.body, kind: input.kind, attachments: input.attachments, clientId: input.clientId ?? null, caught },
        matches: [],
        clientKey: input.clientId ?? null,
      });
      await recordFilterCatch({ userId: viewer.id, conversationId: conversation.id, reason: caught });
      throw heldChatError(hold);
    }

    const message = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        userId: viewer.id,
        body: input.body,
        kind: input.kind,
        attachments: JSON.stringify(input.attachments),
        clientId: input.clientId ?? null,
      },
      include: { author: PERSON },
    }).catch(async (error) => {
      if ((error as { code?: string }).code === 'P2002' && input.clientId) {
        return prisma.message.findUniqueOrThrow({ where: { conversationId_clientId: { conversationId: conversation.id, clientId: input.clientId } }, include: { author: PERSON } });
      }
      throw error;
    });
    res.status(201).json(deliverTripMessage({ conversation, organizerUserId, trip }, message, input, viewer.id));
  }),
);

type TripGroup = Awaited<ReturnType<typeof authorize>>['conversation'];
type TripMessage = Prisma.MessageGetPayload<{ include: { author: typeof PERSON } }>;

/**
 * A stored trip-group message reaches the group: live copies (named only to those who may see the author)
 * and, after the reply, notifications. Shared by a normal send and by a moderator approving a held message.
 */
function deliverTripMessage(
  ctx: { conversation: TripGroup; organizerUserId: string; trip: { organizerUserId: string; isEnhakkoreTrip: boolean } },
  message: TripMessage,
  input: { body: string; kind: string },
  senderId: string,
) {
  const { conversation, organizerUserId, trip } = ctx;
  const viewer = { id: senderId };
  const dto = { ...toMessage(message, organizerUserId), clientId: message.clientId };
  // Live copies: a viewer who may not see the author by name gets the label that links to nobody. The
  // organiser and Enhakkore's team accounts are named to everyone, as on the REST routes. A hidden profile
  // is named only to the team, the organiser and the author (tripShows).
  const hidden = message.userId !== organizerUserId && message.author.profileVisibility === 'HIDDEN';
  const namedToAll = message.userId === organizerUserId || (!hidden && isTeamAccount(message.author));
  if (namedToAll) broadcastMessage(conversation.id, dto);
  else broadcastMessage(conversation.id, dto, { author: message.author, seesAllIds: [organizerUserId], anonymous: { ...ANONYMOUS_AUTHOR, isOrganizer: false }, ...(hidden ? { restrictedTo: (v: { id: string; role: string; permissions?: string[] }) => tripSeesAll(v, trip) } : {}) });

  // After the reply: notifications never hold up the sender.
  void (async () => {

  if (input.kind === 'ANNOUNCEMENT') {
    const recipients = conversation.members
      .map((member) => member.userId)
      .filter((userId) => userId !== viewer.id);
    await notifyMany(recipients, {
      type: 'ANNOUNCEMENT',
      title: `Announcement · ${conversation.title}`,
      body: shortenText(input.body, 160),
      link: `/account/groups/${conversation.id}`,
    });
  } else {
    // A chat notice for members who have not opened the group since it was last quiet,
    // and only one unread notice per group — never one per message. Age safety: it names nobody
    // (no author name or picture), for every recipient.
    const candidates = conversation.members.filter((member) => member.userId !== viewer.id && !member.muted).map((member) => member.userId);
    // Someone who blocked the sender hears nothing from them (as in community and group chats).
    const blockers = new Set((await prisma.block.findMany({ where: { blockedId: viewer.id, blockerId: { in: candidates } }, select: { blockerId: true } })).map((row) => row.blockerId));
    const recipients = candidates.filter((userId) => !blockers.has(userId));
    const link = `/account/groups/${conversation.id}`;
    const alreadyNotified = new Set(
      (await prisma.notification.findMany({ where: { userId: { in: recipients }, link, read: false, type: 'CHAT_MESSAGE' }, select: { userId: true } })).map((row) => row.userId),
    );
    await notifyMany(
      recipients.filter((userId) => !alreadyNotified.has(userId)),
      { type: 'CHAT_MESSAGE', title: `New messages · ${conversation.title}`, body: shortenText(input.body, 120), link, entityId: conversation.id, push: { title: conversation.title ?? undefined, icon: null } },
    );
  }
  })().catch((error) => console.error('[trip group] notify failed', error));
  return dto;
}


/*
 * Approving a held trip-group message: the author must still be on the trip group (or its organiser) and
 * the group open, checked again now. It is then stored and delivered as if just sent.
 */
async function heldTripContext(hold: { authorId: string; contextId: string }) {
  const author = await authUserForAccount(hold.authorId);
  if (!author) throw cannotPublish('The author’s account is no longer active.');
  const ctx = await authorize(hold.contextId, author).catch(() => {
    throw cannotPublish('That trip group no longer exists.');
  });
  if (!ctx.isMember && !ctx.isOrganizer) throw cannotPublish('The author is no longer in this trip group.');
  if (ctx.readOnly) throw cannotPublish('This trip group has been archived.');
  return ctx;
}

registerHeldPublisher(
  'CHAT_MESSAGE',
  {
    async check(hold, payload) {
      const ctx = await heldTripContext(hold);
      if (payload.kind === 'ANNOUNCEMENT' && !ctx.isOrganizer) throw cannotPublish('Only the organizer can post announcements.');
    },
    async create(tx, hold, payload) {
      const input = { body: String(payload.body ?? ''), kind: String(payload.kind ?? 'TEXT') };
      const clientId = typeof payload.clientId === 'string' ? payload.clientId : null;
      const taken = clientId ? await tx.message.findUnique({ where: { conversationId_clientId: { conversationId: hold.contextId, clientId } }, select: { id: true } }) : null;
      const message = await tx.message.create({
        data: { conversationId: hold.contextId, userId: hold.authorId, body: input.body, kind: input.kind, attachments: JSON.stringify(Array.isArray(payload.attachments) ? payload.attachments : []), clientId: taken ? null : clientId },
        include: { author: PERSON },
      });
      return {
        id: message.id,
        after: async () => {
          const ctx = await heldTripContext(hold);
          const trip = { organizerUserId: ctx.organizerUserId, isEnhakkoreTrip: ctx.conversation.departure.trip.organizer.slug === 'enhakkore' };
          deliverTripMessage({ conversation: ctx.conversation, organizerUserId: ctx.organizerUserId, trip }, message, input, hold.authorId);
        },
      };
    },
    async link(hold) {
      return `/account/groups/${hold.contextId}`;
    },
  },
  'trip',
);

conversationsRouter.post(
  '/:id/messages/:messageId/pin',
  route(async (req, res) => {
    const viewer = req.auth!;
    const { conversation, isOrganizer, organizerUserId } = await authorize(req.params.id, viewer);

    if (!isOrganizer && viewer.role !== 'ADMIN' && !hasPermission(viewer.permissions ?? [], 'trips.edit')) {
      throw ApiError.forbidden('Only the organizer can pin messages.');
    }

    const existing = await prisma.message.findFirst({
      where: { id: req.params.messageId, conversationId: conversation.id },
    });
    if (!existing) throw ApiError.notFound('That message does not exist.');

    const message = await prisma.message.update({
      where: { id: existing.id },
      data: { pinned: !existing.pinned },
      include: { author: PERSON },
    });

    res.json(toMessage(message, organizerUserId));
  }),
);

conversationsRouter.post(
  '/:id/read',
  route(async (req, res) => {
    const viewer = req.auth!;
    await authorize(req.params.id, viewer);
    await prisma.conversationMember.updateMany({
      where: { conversationId: req.params.id, userId: viewer.id },
      data: { lastReadAt: new Date() },
    });
    res.json({ ok: true });
  }),
);

/** Any participant can report a message. It goes to Reviews & reports. */
conversationsRouter.post(
  '/:id/messages/:messageId/report',
  route(async (req, res) => {
    const viewer = req.auth!;
    const { conversation } = await authorize(req.params.id, viewer);
    const input = z.object({ reason: z.string().trim().min(3, 'Say briefly what is wrong.').max(200), details: z.string().max(2000).optional() }).parse(req.body);
    const message = await prisma.message.findFirst({ where: { id: req.params.messageId, conversationId: conversation.id } });
    if (!message) throw ApiError.notFound('That message does not exist.');
    const { report, duplicate } = await fileReport({ reporterId: viewer.id, targetType: 'MESSAGE', targetId: message.id, reason: input.reason, details: detailsWithEvidence(`${conversation.title}${input.details ? `\n${input.details}` : ''}`, evidenceOf(message)) });
    if (duplicate) return void res.json({ reported: true, alreadyReported: true, message: ALREADY_REPORTED });
    void alertNewReport(report, { subjectUserId: message.userId });
    res.status(201).json({ reported: true });
  }),
);

/** Moderators remove a message. The removal is recorded in the audit log. */
conversationsRouter.delete(
  '/:id/messages/:messageId',
  route(async (req, res) => {
    const viewer = req.auth!;
    const { conversation, canModerate } = await authorize(req.params.id, viewer);
    const message = await prisma.message.findFirst({ where: { id: req.params.messageId, conversationId: conversation.id } });
    if (!message) throw ApiError.notFound('That message does not exist.');
    if (!canModerate && message.userId !== viewer.id) throw ApiError.forbidden('Only moderators can remove other people’s messages.');
    await prisma.message.delete({ where: { id: message.id } });
    await audit(req, { action: 'delete', entityType: 'messages', entityId: message.id, summary: `Removed a message in ${conversation.title}`, before: { userId: message.userId, text: 'not kept' } });
    res.json({ removed: true });
  }),
);

/** Moderators remove a participant from the group, with a reason for the record. */
conversationsRouter.post(
  '/:id/members/:userId/remove',
  route(async (req, res) => {
    const viewer = req.auth!;
    const { conversation, canModerate } = await authorize(req.params.id, viewer);
    if (!canModerate) throw ApiError.forbidden('Only the travel team can remove participants.');
    const input = z.object({ reason: z.string().trim().min(5, 'Give a reason — it is kept in the audit log.').max(500) }).parse(req.body);
    const removed = await prisma.conversationMember.deleteMany({ where: { conversationId: conversation.id, userId: req.params.userId } });
    if (removed.count === 0) throw ApiError.notFound('That person is not in this group.');
    // Off the live channel at once: no new messages reach their open connections.
    await removeFromConversation(conversation.id, req.params.userId).catch(() => undefined);
    await audit(req, { action: 'update', entityType: 'conversations', entityId: conversation.id, summary: `Removed a participant from ${conversation.title}: ${input.reason}`, before: { userId: req.params.userId } });
    res.json({ removed: true });
  }),
);

/** Archive (read-only) or reopen a group. */
conversationsRouter.post(
  '/:id/archive',
  route(async (req, res) => {
    const viewer = req.auth!;
    const { conversation, canModerate } = await authorize(req.params.id, viewer);
    if (!canModerate) throw ApiError.forbidden('Only the travel team can archive a group.');
    const archive = req.body?.archive !== false;
    await prisma.conversation.update({ where: { id: conversation.id }, data: { archivedAt: archive ? new Date() : null } });
    await audit(req, { action: 'update', entityType: 'conversations', entityId: conversation.id, summary: `${archive ? 'Archived' : 'Reopened'} the group ${conversation.title}` });
    res.json({ archived: archive });
  }),
);
