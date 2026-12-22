import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { ApiError, route } from '../lib/http';
import { prisma } from '../lib/prisma';
import { textContains } from '../lib/search';
import { requireAuth } from '../middleware/auth';
import { recordActivity } from '../services/activity';
import { notify } from '../services/notifications';
import {
  LOCATION_FRESH_MS,
  PUBLIC_MEMBER,
  approxBand,
  blockedEither,
  blockedSet,
  isAdult,
  locationShown,
  toGrid,
} from '../services/social';
import { ownerHiddenFrom, ownersHiddenFrom } from '../services/ownerPresence';
import { checkMove, recordMove } from '../services/locationPrivacy';
import { inAgeCategoryCooldown, ageGroup, assertCanConnect, assertNoAgeCooldown, assertUserNotInAgeCooldown, canPrivatelyInteract, discoverableWhere, discoveryGroupOf, mayPrivatelyInteract, memberUnavailable, userInAgeCooldown } from '../services/ageSafety';

/**
 * Friends (Game Friends), follows, player discovery and the member's
 * approximate location.
 *
 * Friendship needs the other person's acceptance. Following is one-way;
 * follows in both directions let either person send a message request.
 * Location: a member may share an approximate position (snapped to a grid
 * cell of about 500 m, or 1.5 km for under-16s) for nearby features. It is
 * never shown to anyone; friends only see a distance band, and only when BOTH
 * friends switched "show friends my approximate distance" on. Under-16 pairs
 * only ever see "Within 2 km".
 */
export const socialRouter = Router();
socialRouter.use(requireAuth);

const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 10_000 : 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Too many requests. Try again later.' } },
});

/** What a member card needs: the public fields plus the privacy settings that decide which are shown. */
const CARD_MEMBER = { ...PUBLIC_MEMBER, profileFields: true } as const;

const card = (user: { id: string; name: string; username: string | null; avatarUrl: string | null; city: string | null; country: string | null; headline: string | null; profileFields?: string | null; gamingProfile?: string }) => {
  // "Location: private" is respected on every card (M-9).
  const where = locationShown(user);
  let gaming: { games?: string[]; platforms?: string[] } = {};
  try {
    gaming = JSON.parse(user.gamingProfile || '{}');
  } catch {
    /* ignore */
  }
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    avatarUrl: user.avatarUrl,
    city: where ? user.city : null,
    country: where ? user.country : null,
    headline: user.headline,
    games: Array.isArray(gaming.games) ? gaming.games.slice(0, 6) : [],
    platforms: Array.isArray(gaming.platforms) ? gaming.platforms.slice(0, 4) : [],
  };
};

async function findTarget(input: { userId?: string; username?: string }) {
  const user = input.userId
    ? await prisma.user.findUnique({ where: { id: input.userId } })
    : input.username
      ? await prisma.user.findUnique({ where: { username: input.username.replace(/^@/, '').toLowerCase() } })
      : null;
  if (!user || user.status !== 'ACTIVE') throw ApiError.notFound('That member is not available.');
  return user;
}

/**
 * An invisible website owner cannot be befriended or followed by someone who only has their username or
 * account id: the same answer as for a member that does not exist. Someone they already asked, follow
 * or are friends with can still answer.
 */
async function assertFindable(req: Request, targetId: string) {
  if (!(await ownerHiddenFrom(req.auth, targetId))) return;
  const me = req.auth!.id;
  const [connection, follow] = await Promise.all([
    prisma.connection.findFirst({ where: { OR: [{ requesterId: me, addresseeId: targetId }, { requesterId: targetId, addresseeId: me }] }, select: { id: true } }),
    prisma.follow.findFirst({ where: { OR: [{ followerId: me, followingId: targetId }, { followerId: targetId, followingId: me }] }, select: { id: true } }),
  ]);
  if (!connection && !follow) throw ApiError.notFound('That member is not available.');
}

/* ---------------------------------- Friends --------------------------------- */

socialRouter.get(
  '/friends',
  route(async (req, res) => {
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id }, select: { approxLat: true, approxLng: true, approxLocatedAt: true, dateOfBirth: true, friendLocation: true, ageCategoryChangedAt: true } });
    const myGroup = ageGroup(me.dateOfBirth);
    const rows = await prisma.connection.findMany({
      where: { OR: [{ requesterId: req.auth!.id }, { addresseeId: req.auth!.id }], status: { in: ['PENDING', 'ACCEPTED'] } },
      include: {
        requester: { select: { ...CARD_MEMBER, gamingProfile: true, friendLocation: true, approxLat: true, approxLng: true, approxLocatedAt: true, dateOfBirth: true, ageCategoryChangedAt: true } },
        addressee: { select: { ...CARD_MEMBER, gamingProfile: true, friendLocation: true, approxLat: true, approxLng: true, approxLocatedAt: true, dateOfBirth: true, ageCategoryChangedAt: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    const fresh = (at: Date | null) => !!at && Date.now() - at.getTime() < LOCATION_FRESH_MS;
    const view = (row: (typeof rows)[number]) => {
      const other = row.requesterId === req.auth!.id ? row.addressee : row.requester;
      // A distance band only when BOTH friends allowed it (mutual opt-in), both positions
      // are recent, and the pair may share location (never adult–minor or unknown–minor).
      // Bands come from snapped cells plus a per-pair offset; under-16 pairs get "Within 2 km" only.
      const otherGroup = ageGroup(other.dateOfBirth);
      // Age safety: a friendship from before one of them changed category (or any adult–minor pair)
      // stays as a row, but shows nothing about the other member: no name, username, id or picture.
      if (!canPrivatelyInteract(myGroup, otherGroup)) {
        return { id: row.id, status: row.status, since: row.respondedAt ?? row.createdAt, member: { id: '', name: 'Member unavailable', username: null, avatarUrl: null, city: null, country: null, headline: null, games: [], platforms: [] }, distance: null, unavailable: true };
      }
      // No distance band while either friend is inside the pause after a change of category.
      const paused = inAgeCategoryCooldown(me.ageCategoryChangedAt) || inAgeCategoryCooldown(other.ageCategoryChangedAt);
      const distance =
        row.status === 'ACCEPTED' && !paused && canPrivatelyInteract(myGroup, otherGroup) && me.friendLocation && other.friendLocation && fresh(other.approxLocatedAt) && fresh(me.approxLocatedAt) && other.approxLat !== null && other.approxLng !== null && me.approxLat !== null && me.approxLng !== null
          ? approxBand({ id: req.auth!.id, lat: me.approxLat, lng: me.approxLng, group: myGroup }, { id: other.id, lat: other.approxLat, lng: other.approxLng, group: otherGroup }, 'friends').band
          : null;
      return { id: row.id, status: row.status, since: row.respondedAt ?? row.createdAt, member: card(other), distance };
    };
    res.json({
      friends: rows.filter((row) => row.status === 'ACCEPTED').map(view),
      incoming: rows.filter((row) => row.status === 'PENDING' && row.addresseeId === req.auth!.id).map(view),
      outgoing: rows.filter((row) => row.status === 'PENDING' && row.requesterId === req.auth!.id).map(view),
    });
  }),
);

socialRouter.post(
  '/friends',
  limiter,
  route(async (req, res) => {
    const input = z.object({ userId: z.string().min(5).optional(), username: z.string().min(2).max(30).optional(), context: z.string().max(80).optional() }).parse(req.body);
    const target = await findTarget(input);
    if (target.id === req.auth!.id) throw ApiError.badRequest('That is you.');
    await assertFindable(req, target.id);
    if (await blockedEither(req.auth!.id, target.id)) throw ApiError.notFound('That member is not available.');
    const reverse = await prisma.connection.findUnique({ where: { requesterId_addresseeId: { requesterId: target.id, addresseeId: req.auth!.id } } });
    if (reverse?.status === 'ACCEPTED') return res.json({ id: reverse.id, status: 'ACCEPTED' });
    // Age safety: no new adult–minor, unknown–minor or cross-band teen requests.
    await assertCanConnect(req.auth!.id, target.id);
    if (reverse?.status === 'PENDING') {
      // They already asked: sending one back accepts it.
      const accepted = await prisma.connection.update({ where: { id: reverse.id }, data: { status: 'ACCEPTED', respondedAt: new Date() } });
      const conversationId = await afterAccepted(req.auth!.id, req.auth!.name, target.id, target.name);
      return res.json({ id: accepted.id, status: accepted.status, conversationId });
    }
    const existing = await prisma.connection.findUnique({ where: { requesterId_addresseeId: { requesterId: req.auth!.id, addresseeId: target.id } } });
    const connection = existing
      ? existing.status === 'DECLINED' && existing.respondedAt && Date.now() - existing.respondedAt.getTime() > 30 * 24 * 3600 * 1000
        ? await prisma.connection.update({ where: { id: existing.id }, data: { status: 'PENDING', respondedAt: null, createdAt: new Date() } })
        : existing
      : await prisma.connection.create({ data: { requesterId: req.auth!.id, addresseeId: target.id } });
    if (connection.status === 'PENDING') {
      const sender = await prisma.user.findUnique({ where: { id: req.auth!.id }, select: { username: true, avatarUrl: true } });
      await notify({
        userId: target.id,
        type: 'FRIEND_REQUEST',
        title: 'New friend request',
        body: `${req.auth!.name} sent you a friend request${input.context ? ` after ${input.context}` : ''}.`,
        link: '/chats?tab=requests',
        entityId: connection.id,
        dedupeKey: `friend-request:${connection.id}:${connection.createdAt.getTime()}`,
        push: { title: sender?.username ? `${req.auth!.name} (@${sender.username})` : req.auth!.name, icon: sender?.avatarUrl ?? null },
      });
    }
    // A declined request stays declined for 30 days; the sender is not told it was declined.
    res.status(201).json({ id: connection.id, status: connection.status === 'DECLINED' ? 'PENDING' : connection.status });
  }),
);

/**
 * Friends appear in each other's Messages straight away: an accepted, empty
 * one-to-one conversation is opened for them (or a pending one accepted).
 */
async function openFriendConversation(a: string, b: string) {
  const directKey = [a, b].sort().join(':');
  const existing = await prisma.conversation.findUnique({ where: { directKey } });
  if (existing) {
    if (existing.requestStatus !== 'ACCEPTED') await prisma.conversation.update({ where: { id: existing.id }, data: { requestStatus: 'ACCEPTED' } });
    return existing.id;
  }
  const made = await prisma.conversation
    .create({ data: { kind: 'DIRECT', title: 'Private conversation', directKey, requestStatus: 'ACCEPTED', requestedById: a, members: { create: [{ userId: a }, { userId: b }] } } })
    .catch((error: { code?: string }) => { if (error.code !== 'P2002') throw error; return null; });
  return made?.id ?? (await prisma.conversation.findUnique({ where: { directKey }, select: { id: true } }))?.id ?? null;
}

async function afterAccepted(meId: string, meName: string, otherId: string, otherName: string) {
  const conversationId = await openFriendConversation(meId, otherId);
  await notify({ userId: otherId, type: 'FRIEND_ACCEPTED', title: 'Friend request accepted', body: `${meName} accepted your friend request. You can now message each other.`, link: '/account/messages', dedupeKey: `friend-accepted:${[meId, otherId].sort().join(':')}` });
  await recordActivity({ userId: meId, action: 'FRIEND_ADDED', title: `Became friends with ${otherName}`, link: '/account/gaming?tab=friends', subjectType: 'USER', subjectId: otherId });
  await recordActivity({ userId: otherId, action: 'FRIEND_ADDED', title: `Became friends with ${meName}`, link: '/account/gaming?tab=friends', subjectType: 'USER', subjectId: meId });
  return conversationId;
}

socialRouter.post(
  '/friends/:id/respond',
  route(async (req, res) => {
    const { accept } = z.object({ accept: z.boolean() }).parse(req.body);
    const connection = await prisma.connection.findUnique({ where: { id: req.params.id }, include: { requester: { select: { name: true } } } });
    if (!connection || connection.addresseeId !== req.auth!.id || connection.status !== 'PENDING') throw ApiError.notFound('That request is no longer open.');
    // An old pending request that age safety no longer allows cannot be accepted; the row is left as it is.
    if (accept) await assertCanConnect(req.auth!.id, connection.requesterId, 'forbidden');
    await prisma.connection.update({ where: { id: connection.id }, data: { status: accept ? 'ACCEPTED' : 'DECLINED', respondedAt: new Date() } });
    const conversationId = accept ? await afterAccepted(req.auth!.id, req.auth!.name, connection.requesterId, connection.requester.name) : null;
    res.json({ ok: true, status: accept ? 'ACCEPTED' : 'DECLINED', conversationId });
  }),
);

/** Remove a friend or cancel a request you sent. */
socialRouter.delete(
  '/friends/:id',
  route(async (req, res) => {
    const connection = await prisma.connection.findUnique({ where: { id: req.params.id } });
    if (!connection || (connection.requesterId !== req.auth!.id && connection.addresseeId !== req.auth!.id)) throw ApiError.notFound();
    await prisma.connection.delete({ where: { id: connection.id } });
    res.json({ ok: true });
  }),
);

/* ---------------------------------- Follows --------------------------------- */

socialRouter.get(
  '/follows',
  route(async (req, res) => {
    const [following, followers] = await Promise.all([
      prisma.follow.findMany({ where: { followerId: req.auth!.id }, include: { following: { select: CARD_MEMBER } }, orderBy: { createdAt: 'desc' }, take: 500 }),
      prisma.follow.findMany({ where: { followingId: req.auth!.id }, include: { follower: { select: CARD_MEMBER } }, orderBy: { createdAt: 'desc' }, take: 500 }),
    ]);
    const followingIds = new Set(following.map((row) => row.followingId));
    const followerIds = new Set(followers.map((row) => row.followerId));
    res.json({
      following: following.map((row) => ({ ...card(row.following), mutual: followerIds.has(row.followingId) })),
      followers: followers.map((row) => ({ ...card(row.follower), mutual: followingIds.has(row.followerId) })),
    });
  }),
);

socialRouter.post(
  '/follows/:userId',
  limiter,
  route(async (req, res) => {
    const target = await findTarget({ userId: req.params.userId });
    if (target.id === req.auth!.id) throw ApiError.badRequest('That is you.');
    await assertFindable(req, target.id);
    if (await blockedEither(req.auth!.id, target.id)) throw ApiError.notFound('That member is not available.');
    // Age safety: following sends a personal notification and can lead to a message request,
    // so it stays within one age category (existing follows are kept).
    // The same answer as for a member that does not exist, so the refusal reveals nothing.
    if (!(await mayPrivatelyInteract(req.auth!.id, target.id))) throw memberUnavailable();
    // The 14-day pause after a change of age category covers new follows too (like friend requests):
    // the actor is told about their own pause; the other member's is never revealed.
    await assertUserNotInAgeCooldown(req.auth!.id);
    if (await userInAgeCooldown(target.id)) throw memberUnavailable();
    const existing = await prisma.follow.findUnique({ where: { followerId_followingId: { followerId: req.auth!.id, followingId: target.id } } });
    if (!existing) {
      await prisma.follow.create({ data: { followerId: req.auth!.id, followingId: target.id } });
      await notify({ userId: target.id, type: 'NEW_FOLLOWER', title: 'New follower', body: `${req.auth!.name} started following you.`, link: req.auth!.id ? `/members/${req.auth!.id}` : null, dedupeKey: `follow:${req.auth!.id}` });
    }
    const back = await prisma.follow.findUnique({ where: { followerId_followingId: { followerId: target.id, followingId: req.auth!.id } } });
    res.status(201).json({ following: true, mutual: !!back });
  }),
);

socialRouter.delete(
  '/follows/:userId',
  route(async (req, res) => {
    await prisma.follow.deleteMany({ where: { followerId: req.auth!.id, followingId: req.params.userId } });
    res.json({ following: false });
  }),
);

/** Relationship with one member: drives the buttons on their profile. */
socialRouter.get(
  '/relationship/:userId',
  route(async (req, res) => {
    const other = req.params.userId;
    const [iFollow, followsMe, friendship, blocked, conversation, person] = await Promise.all([
      prisma.follow.findUnique({ where: { followerId_followingId: { followerId: req.auth!.id, followingId: other } } }),
      prisma.follow.findUnique({ where: { followerId_followingId: { followerId: other, followingId: req.auth!.id } } }),
      prisma.connection.findFirst({ where: { OR: [{ requesterId: req.auth!.id, addresseeId: other }, { requesterId: other, addresseeId: req.auth!.id }], status: { in: ['PENDING', 'ACCEPTED'] } } }),
      prisma.block.findUnique({ where: { blockerId_blockedId: { blockerId: req.auth!.id, blockedId: other } } }),
      prisma.conversation.findUnique({ where: { directKey: [req.auth!.id, other].sort().join(':') }, select: { id: true, requestStatus: true } }),
      prisma.user.findUnique({ where: { id: other }, select: { username: true, dateOfBirth: true, status: true } }),
    ]);
    const [mine, theirs] = await Promise.all([
      prisma.user.findUnique({ where: { id: req.auth!.id }, select: { dateOfBirth: true } }),
      prisma.user.findUnique({ where: { id: other }, select: { dateOfBirth: true } }),
    ]);
    // A member that does not exist (or is not active) answers exactly like one across the age
    // boundary: no username, cannot connect, cannot message. So the answer is no age oracle.
    // So does an invisible website owner, to anyone who has no link with them already.
    const linked = !!iFollow || !!followsMe || !!friendship || !!conversation;
    const exists = !!person && person.status === 'ACTIVE' && (linked || !(await ownerHiddenFrom(req.auth, other)));
    const privateAllowed = exists && canPrivatelyInteract(ageGroup(mine?.dateOfBirth), ageGroup(theirs?.dateOfBirth));
    // An under-16's username is never given to a 16+ or unknown-age viewer who only has their id.
    const theirGroup = ageGroup(person?.dateOfBirth);
    const nameVisible = other === req.auth!.id || (exists && canPrivatelyInteract(ageGroup(mine?.dateOfBirth), theirGroup));
    res.json({
      username: nameVisible ? (person?.username ?? null) : null,
      following: !!iFollow,
      followsYou: !!followsMe,
      friend: friendship?.status === 'ACCEPTED',
      friendRequest: friendship?.status === 'PENDING' ? { id: friendship.id, incoming: friendship.addresseeId === req.auth!.id } : null,
      blocked: !!blocked,
      canMessage: !blocked && privateAllowed && (friendship?.status === 'ACCEPTED' || (!!iFollow && !!followsMe)),
      canConnect: !blocked && privateAllowed,
      conversation,
    });
  }),
);

/* ------------------------------ Player discovery ----------------------------- */

socialRouter.get(
  '/players',
  route(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
    const game = typeof req.query.game === 'string' ? req.query.game.trim().slice(0, 60) : '';
    const blocked = await blockedSet(req.auth!.id);
    // Age safety: a valid date of birth is needed; results are the viewer's own category only.
    const group = await discoveryGroupOf(req.auth!.id);
    const rows = await prisma.user.findMany({
      where: {
        AND: [discoverableWhere(group)],
        status: 'ACTIVE',
        id: { notIn: [req.auth!.id, ...blocked, ...(await ownersHiddenFrom(req.auth))] },
        profileVisibility: { not: 'HIDDEN' },
        role: { in: ['TRAVELER', 'ORGANIZER', 'STAFF', 'ADMIN'] },
        ...(q ? { OR: [{ username: textContains(q.replace(/^@/, '').toLowerCase()) }, { name: textContains(q) }] } : {}),
        ...(game ? { gamingProfile: textContains(game) } : q ? {} : { gamingProfile: { not: '{}' } }),
      },
      select: { ...CARD_MEMBER, gamingProfile: true },
      orderBy: { lastLoginAt: 'desc' },
      take: 40,
    });
    res.json({ items: rows.map(card) });
  }),
);

/* ---------------------------- Gaming profile & place ------------------------- */

socialRouter.get(
  '/me',
  route(async (req, res) => {
    const me = await prisma.user.findUniqueOrThrow({
      where: { id: req.auth!.id },
      select: { gamingProfile: true, nearbyGaming: true, friendLocation: true, readReceipts: true, approxLocatedAt: true, dateOfBirth: true },
    });
    let gaming = {};
    try {
      gaming = JSON.parse(me.gamingProfile || '{}');
    } catch {
      /* ignore */
    }
    res.json({
      gaming,
      nearbyGaming: me.nearbyGaming,
      friendLocation: me.friendLocation,
      readReceipts: me.readReceipts,
      locationRecent: !!me.approxLocatedAt && Date.now() - me.approxLocatedAt.getTime() < LOCATION_FRESH_MS,
      adult: isAdult(me.dateOfBirth),
      hasDateOfBirth: !!me.dateOfBirth,
    });
  }),
);

socialRouter.put(
  '/me',
  route(async (req, res) => {
    const input = z
      .object({
        gaming: z
          .object({
            games: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
            platforms: z.array(z.string().trim().min(1).max(30)).max(8).default([]),
            gamerTags: z.record(z.string().max(40), z.string().max(60)).default({}),
          })
          .optional(),
        nearbyGaming: z.boolean().optional(),
        friendLocation: z.boolean().optional(),
        readReceipts: z.boolean().optional(),
      })
      .parse(req.body);
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id }, select: { dateOfBirth: true, ageCategoryChangedAt: true, nearbyGaming: true, friendLocation: true } });
    if (input.nearbyGaming && !me.dateOfBirth) {
      throw ApiError.forbidden('Add your date of birth in your profile first — nearby invitations need it to keep members safe.');
    }
    // Paused for 14 days after an approved change of age category (friends' distance too).
    if (input.nearbyGaming || input.friendLocation) assertNoAgeCooldown(me.ageCategoryChangedAt);
    await prisma.user.update({
      where: { id: req.auth!.id },
      data: {
        ...(input.gaming ? { gamingProfile: JSON.stringify(input.gaming) } : {}),
        ...(input.nearbyGaming !== undefined ? { nearbyGaming: input.nearbyGaming, ...(input.nearbyGaming ? {} : { approxLat: null, approxLng: null, approxLocatedAt: null }) } : {}),
        ...(input.friendLocation !== undefined ? { friendLocation: input.friendLocation } : {}),
        // With neither location feature on, the approximate position is forgotten.
        ...((input.nearbyGaming ?? me.nearbyGaming) === false && (input.friendLocation ?? me.friendLocation) === false && (input.nearbyGaming !== undefined || input.friendLocation !== undefined) ? { approxLat: null, approxLng: null, approxLocatedAt: null } : {}),
        ...(input.readReceipts !== undefined ? { readReceipts: input.readReceipts } : {}),
      },
    });
    res.json({ ok: true });
  }),
);

/** Per account: at most one stored approximate position every this many seconds. */
const LOCATION_MIN_INTERVAL_MS = 20_000;
const locationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 10_000 : 120,
  keyGenerator: (req) => (req as unknown as { auth?: { id: string } }).auth?.id ?? 'anon',
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Too many location updates. Try again later.' } },
});

/**
 * Updates the member's approximate position (from the browser, with their
 * permission), for gaming Nearby and friends' distance bands. Only accepted
 * while one of those is switched on. Stored as the centre of a grid cell
 * (about 500 m for 16+, 1.5 km otherwise); exact coordinates are discarded.
 * The same speed, hourly-distance, update-count and lockout rules as Nearby apply.
 */
socialRouter.post(
  '/location',
  locationLimiter,
  route(async (req, res) => {
    const input = z.object({ lat: z.number().finite().min(-90).max(90), lng: z.number().finite().min(-180).max(180) }).parse(req.body);
    if (Math.abs(input.lat) < 1e-6 && Math.abs(input.lng) < 1e-6) throw ApiError.badRequest('That location is not valid.');
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id }, select: { dateOfBirth: true, nearbyGaming: true, friendLocation: true, approxLat: true, approxLng: true, approxLocatedAt: true } });
    if (!me.nearbyGaming && !me.friendLocation) throw new ApiError(409, 'Switch on nearby gaming or friends’ distance first.', 'opt_in');
    const now = new Date();
    if (me.approxLocatedAt && now.getTime() - me.approxLocatedAt.getTime() < LOCATION_MIN_INTERVAL_MS) return res.json({ ok: true, stored: false, throttled: true });
    const grid = toGrid(input.lat, input.lng, ageGroup(me.dateOfBirth));
    const previous = me.approxLat !== null && me.approxLng !== null && me.approxLocatedAt ? { lat: me.approxLat, lng: me.approxLng, at: me.approxLocatedAt } : null;
    const move = await checkMove(req.auth!.id, 'social', grid, previous, { now });
    if (!move.ok) return res.json({ ok: false, stored: false, throttled: move.code === 'too_many', reason: move.reason });
    await prisma.user.update({ where: { id: req.auth!.id }, data: { approxLat: grid.lat, approxLng: grid.lng, approxLocatedAt: now } });
    recordMove(req.auth!.id, 'social', grid, now);
    res.json({ ok: true, stored: true, throttled: false });
  }),
);

socialRouter.delete(
  '/location',
  route(async (req, res) => {
    await prisma.user.update({ where: { id: req.auth!.id }, data: { approxLat: null, approxLng: null, approxLocatedAt: null } });
    res.json({ ok: true });
  }),
);
