import { Router, type Request } from 'express';
import { z } from 'zod';
import { ACTIVITY_PUBLIC_STATUSES, hasPermission } from '@enhakkore/shared';
import type { Prisma } from '@prisma/client';
import { ApiError, route } from '../lib/http';
import { prisma } from '../lib/prisma';
import { can, fullPermissionsOf, requireAuth } from '../middleware/auth';
import { audit } from '../services/audit';
import { tellAuthorRecapHidden } from '../services/recapNotices';
import { sexualImages, sexualText, uploadedFile } from '../services/safety';
import { cannotPublish, heldByClientKey, holdPost, registerHeldPublisher, screenPost, sendHeld } from '../services/contentScreening';
import { appearsTo, appearsToWhere, viewerGroup } from '../services/ageSafety';
import { ownerHiddenFrom } from '../services/ownerPresence';
import { namedActivityWhere, recapHref } from '../services/participantPrivacy';
import { blockedSet } from '../services/social';

/**
 * Activity Recaps: photos, short videos and a caption from people who took
 * part in an activity, always linked to that activity (never a copy of it).
 * "Attended" is shown only when attendance was verified — a checked-in pass,
 * or an organiser confirming it — never just because someone signed up.
 *
 * Where a recap shows: the feed, the activity's page, the author's profile
 * (by their profile visibility) and the activity's community when the author
 * shared it there and the viewer may see that community.
 */
export const recapsRouter = Router();

export const RECAP_REACTIONS = ['❤️', '🔥', '👏', '😂', '😮'] as const;
const PAGE = 12;

const isStaffModerator = (req: Request) => can(req, 'activities.edit') || can(req, 'communities.edit');

/**
 * Profile visibility: HIDDEN shows only to the author (and moderators), MEMBERS to signed-in members, PUBLIC to all.
 * Age safety: an author also has to be someone who may appear to the viewer by age — an under-16's
 * recap only to under-16s, and an under-16 viewer only sees under-16 authors (signed-out visitors
 * count as not under 16).
 */
async function visibleAuthors(req: Request): Promise<Prisma.ActivityRecapWhereInput> {
  return recapsVisibleTo({ id: req.auth?.id ?? null, moderator: isStaffModerator(req) });
}

/** Who is looking: an account (or a signed-out visitor) and whether they moderate recaps. */
type RecapViewer = { id: string | null; moderator: boolean };

/** The visibility rule above for any viewer, so a held comment can be checked for its author (not the moderator). */
async function recapsVisibleTo(viewer: RecapViewer): Promise<Prisma.ActivityRecapWhereInput> {
  if (viewer.moderator) return {};
  const me = viewer.id;
  const allowed = me ? ['PUBLIC', 'MEMBERS'] : ['PUBLIC'];
  const age = appearsToWhere(await viewerGroup(me));
  // S-2: a member never sees the recaps of someone they blocked or who blocked them (both directions).
  const blocked = me ? [...(await blockedSet(me))] : [];
  const notBlocked: Prisma.ActivityRecapWhereInput = blocked.length ? { userId: { notIn: blocked } } : {};
  return { AND: [notBlocked, { OR: [{ author: { AND: [age], profileVisibility: { in: allowed }, status: 'ACTIVE' } }, ...(me ? [{ userId: me }] : [])] }] };
}

/**
 * A recap names its activity, so a recap of a private activity is listed and opened only for the people
 * in that activity (services/participantPrivacy.ts), its author and moderators.
 */
function namedActivity(req: Request): Prisma.ActivityRecapWhereInput {
  if (isStaffModerator(req)) return {};
  const me = req.auth?.id;
  return { OR: [{ activity: namedActivityWhere(req.auth) }, ...(me ? [{ userId: me }] : [])] };
}

/**
 * One recap, its comments and its reactions. Someone with a private activity's link may open them too:
 * they send that activity's address (`?activity=`), as for its own list, and it must be this recap's.
 * Without it the answer is the same as for a recap that does not exist.
 */
async function openable(req: Request, linkGiven?: string): Promise<Prisma.ActivityRecapWhereInput> {
  const link = linkGiven ?? (typeof req.query.activity === 'string' ? req.query.activity : '');
  return { AND: [await visibleAuthors(req), link ? { OR: [namedActivity(req), { activity: { OR: [{ slug: link }, { id: link }] } }] } : namedActivity(req)] };
}

/**
 * Comment authors a viewer may see: the same age rule (moderators see every comment), and not someone
 * the viewer blocked or who blocked them (S-2). The recap's own author still sees every comment on it,
 * so they can remove an unwanted one.
 */
async function visibleCommenters(req: Request, recapAuthorId?: string): Promise<Prisma.RecapCommentWhereInput> {
  if (isStaffModerator(req)) return {};
  const me = req.auth?.id;
  const blocked = me && me !== recapAuthorId ? [...(await blockedSet(me))] : [];
  const notBlocked: Prisma.RecapCommentWhereInput = blocked.length ? { userId: { notIn: blocked } } : {};
  return { AND: [notBlocked, { OR: [{ author: appearsToWhere(await viewerGroup(me)) }, ...(me ? [{ userId: me }] : [])] }] };
}

const publicActivity: Prisma.ActivityWhereInput = { status: { in: ACTIVITY_PUBLIC_STATUSES }, isDemo: false };

const INCLUDE = {
  author: { select: { id: true, name: true, username: true, avatarUrl: true } },
  activity: { select: { id: true, slug: true, title: true, startsAt: true, coverImage: true, visibility: true, organiserUserId: true, community: { select: { id: true, slug: true, name: true, accessType: true } } } },
  reactions: { select: { emoji: true, userId: true } },
  _count: { select: { comments: { where: { deletedAt: null } } } },
} satisfies Prisma.ActivityRecapInclude;
type Row = Prisma.ActivityRecapGetPayload<{ include: typeof INCLUDE }>;

/** Verified attendance for these (activity, member) pairs: a checked-in pass or organiser confirmation. */
async function attendedSet(pairs: { activityId: string; userId: string }[]): Promise<Set<string>> {
  if (!pairs.length) return new Set();
  const activityIds = [...new Set(pairs.map((p) => p.activityId))];
  const userIds = [...new Set(pairs.map((p) => p.userId))];
  const [confirmed, passes] = await Promise.all([
    prisma.activityParticipant.findMany({ where: { activityId: { in: activityIds }, userId: { in: userIds }, attendedAt: { not: null } }, select: { activityId: true, userId: true } }),
    prisma.pass.findMany({ where: { listingType: 'ACTIVITY', listingId: { in: activityIds }, userId: { in: userIds }, checkedInAt: { not: null } }, select: { listingId: true, userId: true } }),
  ]);
  return new Set([...confirmed.map((r) => `${r.activityId}|${r.userId}`), ...passes.map((r) => `${r.listingId}|${r.userId}`)]);
}

function parseMedia(raw: string): { url: string; kind: 'IMAGE' | 'VIDEO' }[] {
  try { const list = JSON.parse(raw); return Array.isArray(list) ? list.filter((m) => m && typeof m.url === 'string') : []; } catch { return []; }
}

async function serialize(req: Request, rows: Row[]) {
  const attended = await attendedSet(rows.map((r) => ({ activityId: r.activityId, userId: r.userId })));
  const me = req.auth?.id;
  return rows.map((r) => {
    const counts: Record<string, number> = {};
    for (const x of r.reactions) counts[x.emoji] = (counts[x.emoji] ?? 0) + 1;
    return {
      id: r.id,
      caption: r.caption,
      media: parseMedia(r.media),
      createdAt: r.createdAt.toISOString(),
      /** Its page. For a private activity it carries the activity's address, so the link works like the activity's own. */
      href: recapHref(r.id, r.activity),
      status: r.status,
      attended: attended.has(`${r.activityId}|${r.userId}`),
      author: { name: r.author.name.split(' ')[0], username: r.author.username, avatarUrl: r.author.avatarUrl },
      activity: { id: r.activity.id, slug: r.activity.slug, title: r.activity.title, startsAt: r.activity.startsAt?.toISOString() ?? null, coverImage: r.activity.coverImage, href: `/activities/${r.activity.slug}` },
      community: r.shareToCommunity && r.activity.community ? { slug: r.activity.community.slug, name: r.activity.community.name } : null,
      reactions: counts,
      mine: me ? r.reactions.filter((x) => x.userId === me).map((x) => x.emoji) : [],
      comments: r._count.comments,
      canDelete: r.status === 'PUBLISHED' && !!me && (me === r.userId || isStaffModerator(req)),
      /** Someone else's published recap can be reported (A-10). */
      canReport: !!me && me !== r.userId && r.status === 'PUBLISHED',
      /** A moderator can put back a recap they hid. */
      canRestore: r.status === 'HIDDEN' && isStaffModerator(req),
    };
  });
}

/** Who may post a recap: an approved participant, someone whose pass was checked in, or the organiser. */
async function eligibility(activityId: string, userId: string) {
  const [activity, participant, pass] = await Promise.all([
    prisma.activity.findUnique({ where: { id: activityId }, select: { id: true, status: true, isDemo: true, organiserUserId: true, createdById: true, startsAt: true } }),
    prisma.activityParticipant.findUnique({ where: { activityId_userId: { activityId, userId } }, select: { status: true, attendedAt: true } }),
    prisma.pass.findFirst({ where: { listingType: 'ACTIVITY', listingId: activityId, userId, status: { notIn: ['CANCELLED', 'EXPIRED'] } }, select: { checkedInAt: true } }),
  ]);
  if (!activity || activity.isDemo || !ACTIVITY_PUBLIC_STATUSES.includes(activity.status as (typeof ACTIVITY_PUBLIC_STATUSES)[number])) return { activity, canPost: false, attended: false, reason: 'This activity is not listed.' };
  const organiser = activity.organiserUserId === userId || activity.createdById === userId;
  const took = participant?.status === 'APPROVED' || !!pass;
  const attended = !!participant?.attendedAt || !!pass?.checkedInAt;
  if (!organiser && !took) return { activity, canPost: false, attended, reason: 'Recaps are shared by people who joined this activity.' };
  return { activity, canPost: true, attended, reason: null as string | null };
}

const listQuery = z.object({
  activity: z.string().max(80).optional(),
  user: z.string().max(40).optional(),
  community: z.string().max(120).optional(),
  before: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(30).default(PAGE),
});

/** The recap feed, or one activity's, one member's or one community's recaps. Newest first, paged with `before`. */
recapsRouter.get(
  '/',
  route(async (req, res) => {
    const q = listQuery.parse(req.query);
    // One activity's own list is asked for by someone already on its page (a private one opens by its
    // link), so it tells them nothing new. Every other list leaves private activities out.
    const where: Prisma.ActivityRecapWhereInput = { status: 'PUBLISHED', activity: publicActivity, AND: [await visibleAuthors(req), q.activity ? {} : namedActivity(req)] };
    if (q.activity) {
      const activity = await prisma.activity.findFirst({ where: { OR: [{ id: q.activity }, { slug: q.activity }] }, select: { id: true } });
      if (!activity) throw ApiError.notFound('That activity is not listed.');
      where.activityId = activity.id;
    }
    if (q.user) {
      const user = await prisma.user.findFirst({ where: { username: q.user.toLowerCase() }, select: { id: true, dateOfBirth: true } });
      // A member who may not appear to the viewer by age answers like one that does not exist.
      if (!user || (user.id !== req.auth?.id && !isStaffModerator(req) && !appearsTo(await viewerGroup(req.auth?.id), user.dateOfBirth))) throw ApiError.notFound('That profile is not available.');
      // Nor can an invisible website owner be looked up (their recaps keep their author where they are shown).
      if (!isStaffModerator(req) && (await ownerHiddenFrom(req.auth, user.id))) throw ApiError.notFound('That profile is not available.');
      where.userId = user.id;
    }
    if (q.community) {
      const community = await prisma.community.findFirst({ where: { OR: [{ id: q.community }, { slug: q.community }] }, select: { id: true, accessType: true } });
      if (!community) throw ApiError.notFound('That community is not available.');
      if (community.accessType !== 'FREE' && !isStaffModerator(req)) {
        const member = req.auth ? await prisma.communityMember.findFirst({ where: { communityId: community.id, userId: req.auth.id, status: 'ACTIVE' }, select: { id: true } }) : null;
        if (!member) throw ApiError.forbidden('Only members of this community can see its recaps.');
      }
      where.shareToCommunity = true;
      where.activity = { ...publicActivity, communityId: community.id };
    }
    if (q.before) where.createdAt = { lt: new Date(q.before) };
    const rows = await prisma.activityRecap.findMany({ where, include: INCLUDE, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: q.limit + 1 });
    const page = rows.slice(0, q.limit);
    res.json({ items: await serialize(req, page), hasMore: rows.length > q.limit, next: page.length ? page[page.length - 1]!.createdAt.toISOString() : null });
  }),
);

recapsRouter.get(
  '/eligibility/:activityId',
  requireAuth,
  route(async (req, res) => {
    const { canPost, attended, reason } = await eligibility(String(req.params.activityId), req.auth!.id);
    res.json({ canPost, attended, reason });
  }),
);

recapsRouter.get(
  '/:id',
  route(async (req, res) => {
    // Moderators can also open a recap they hid, so they can check it and put it back.
    const status = isStaffModerator(req) ? { in: ['PUBLISHED', 'HIDDEN'] } : 'PUBLISHED';
    const row = await prisma.activityRecap.findFirst({ where: { id: String(req.params.id), status, activity: publicActivity, AND: [await openable(req)] }, include: INCLUDE });
    if (!row) throw ApiError.notFound('That recap is not available.');
    res.json((await serialize(req, [row]))[0]);
  }),
);

const createSchema = z.object({
  activityId: z.string().min(5).max(60),
  caption: z.string().trim().max(1000).default(''),
  media: z.array(z.object({ url: z.string().url().max(1000), kind: z.enum(['IMAGE', 'VIDEO']) })).min(1, 'Add at least one photo or video.').max(10, 'Up to 10 photos and videos.'),
  shareToCommunity: z.boolean().default(true),
  clientKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
});

recapsRouter.post(
  '/',
  requireAuth,
  route(async (req, res) => {
    const input = createSchema.parse(req.body);
    const me = req.auth!.id;
    if (input.clientKey) {
      const existing = await prisma.activityRecap.findUnique({ where: { userId_clientKey: { userId: me, clientKey: input.clientKey } }, include: INCLUDE });
      if (existing) return res.status(200).json({ ...(await serialize(req, [existing]))[0], replayed: true });
      const held = await heldByClientKey('RECAP', me, input.clientKey);
      if (held) return sendHeld(res, held);
    }
    const { canPost, reason } = await eligibility(input.activityId, me);
    if (!canPost) throw ApiError.forbidden(reason ?? 'You cannot add a recap to this activity.');
    if (input.media.filter((m) => m.kind === 'VIDEO').length > 3) throw new ApiError(422, 'Up to 3 videos per recap.', 'validation_error', { media: 'Up to 3 videos per recap.' });
    if (input.media.some((m) => !uploadedFile(m.url, req.get('host')))) throw ApiError.badRequest('Upload photos and videos from your device.');
    if (sexualText(input.caption)) throw new ApiError(422, 'This caption is not allowed.', 'validation_error', { caption: 'This caption is not allowed.' });
    const images = input.media.filter((m) => m.kind === 'IMAGE').map((m) => m.url);
    if (images.length && (await sexualImages(images, req.get('host'))) === true) throw new ApiError(422, 'One of these photos is not allowed.', 'validation_error', { media: 'One of these photos is not allowed.' });
    // Abusive-word moderation: a caption with a listed word waits for a moderator.
    const matches = await screenPost({ caption: input.caption });
    if (matches) {
      const payload = { caption: input.caption, media: input.media, shareToCommunity: input.shareToCommunity, clientKey: input.clientKey ?? null };
      return sendHeld(res, await holdPost({ surface: 'RECAP', contextId: input.activityId, authorId: me, payload, matches, clientKey: input.clientKey }));
    }

    const row = await prisma.activityRecap
      .create({ data: { activityId: input.activityId, userId: me, caption: input.caption, media: JSON.stringify(input.media), shareToCommunity: input.shareToCommunity, clientKey: input.clientKey ?? null }, include: INCLUDE })
      .catch(async (error: { code?: string }) => {
        // The same publish arriving twice at once: return the one that won.
        if (error?.code === 'P2002' && input.clientKey) return prisma.activityRecap.findUniqueOrThrow({ where: { userId_clientKey: { userId: me, clientKey: input.clientKey } }, include: INCLUDE });
        throw error;
      });
    res.status(201).json((await serialize(req, [row]))[0]);
  }),
);

/**
 * The author removes their recap; a moderator hides it. Nothing is erased, so a mistaken hide can be undone.
 * Each change applies once: two at the same moment cannot both succeed (the second gets 409).
 */
recapsRouter.delete(
  '/:id',
  requireAuth,
  route(async (req, res) => {
    const row = await prisma.activityRecap.findUnique({ where: { id: String(req.params.id) } });
    if (!row || row.status === 'REMOVED') throw ApiError.notFound('That recap is not available.');
    const mine = row.userId === req.auth!.id;
    if (!mine && !isStaffModerator(req)) throw ApiError.forbidden('Only the author or a moderator can remove a recap.');
    const from = mine ? ['PUBLISHED', 'HIDDEN'] : ['PUBLISHED'];
    const to = mine ? 'REMOVED' : 'HIDDEN';
    const changed = await prisma.activityRecap.updateMany({ where: { id: row.id, status: { in: from } }, data: { status: to } });
    if (!changed.count) throw new ApiError(409, mine ? 'This recap was already removed.' : 'This recap is already hidden.', 'wrong_state');
    if (!mine) {
      await audit(req, { action: 'moderation', entityType: 'activity-recaps', entityId: row.id, summary: 'Hid an activity recap', before: { status: row.status }, after: { status: to } });
      await tellAuthorRecapHidden(row.id);
    }
    res.json({ ok: true, status: to });
  }),
);

/** A moderator puts back a recap they hid. A recap its author removed stays removed. */
recapsRouter.post(
  '/:id/restore',
  requireAuth,
  route(async (req, res) => {
    if (!isStaffModerator(req)) throw ApiError.forbidden('Only a moderator can put back a recap.');
    const row = await prisma.activityRecap.findUnique({ where: { id: String(req.params.id) }, select: { id: true, status: true } });
    if (!row) throw ApiError.notFound('That recap is not available.');
    if (row.status === 'REMOVED') throw new ApiError(409, 'Its author removed this recap, so it cannot be put back.', 'wrong_state');
    const changed = await prisma.activityRecap.updateMany({ where: { id: row.id, status: 'HIDDEN' }, data: { status: 'PUBLISHED' } });
    if (!changed.count) throw new ApiError(409, 'This recap is not hidden.', 'wrong_state');
    await audit(req, { action: 'moderation', entityType: 'activity-recaps', entityId: row.id, summary: 'Put back an activity recap', before: { status: 'HIDDEN' }, after: { status: 'PUBLISHED' } });
    res.json({ ok: true, status: 'PUBLISHED' });
  }),
);

recapsRouter.post(
  '/:id/reactions',
  requireAuth,
  route(async (req, res) => {
    const { emoji } = z.object({ emoji: z.enum(RECAP_REACTIONS) }).parse(req.body);
    const row = await prisma.activityRecap.findFirst({ where: { id: String(req.params.id), status: 'PUBLISHED', activity: publicActivity, AND: [await openable(req)] }, select: { id: true } });
    if (!row) throw ApiError.notFound('That recap is not available.');
    const key = { recapId_userId_emoji: { recapId: row.id, userId: req.auth!.id, emoji } };
    const existing = await prisma.recapReaction.findUnique({ where: key });
    if (existing) await prisma.recapReaction.delete({ where: { id: existing.id } });
    else await prisma.recapReaction.create({ data: { recapId: row.id, userId: req.auth!.id, emoji } }).catch((e: { code?: string }) => { if (e?.code !== 'P2002') throw e; });
    const reactions = await prisma.recapReaction.groupBy({ by: ['emoji'], where: { recapId: row.id }, _count: { _all: true } });
    const mine = await prisma.recapReaction.findMany({ where: { recapId: row.id, userId: req.auth!.id }, select: { emoji: true } });
    res.json({ reactions: Object.fromEntries(reactions.map((r) => [r.emoji, r._count._all])), mine: mine.map((m) => m.emoji) });
  }),
);

recapsRouter.get(
  '/:id/comments',
  route(async (req, res) => {
    const row = await prisma.activityRecap.findFirst({ where: { id: String(req.params.id), status: 'PUBLISHED', activity: publicActivity, AND: [await openable(req)] }, select: { id: true, userId: true } });
    if (!row) throw ApiError.notFound('That recap is not available.');
    const comments = await prisma.recapComment.findMany({
      where: { recapId: row.id, deletedAt: null, AND: [await visibleCommenters(req, row.userId)] },
      include: { author: { select: { id: true, name: true, username: true, avatarUrl: true } } },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    const me = req.auth?.id;
    res.json(comments.map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt.toISOString(), author: { name: c.author.name.split(' ')[0], username: c.author.username, avatarUrl: c.author.avatarUrl }, canDelete: !!me && (me === c.userId || me === row.userId || isStaffModerator(req)), canReport: !!me && me !== c.userId })));
  }),
);

recapsRouter.post(
  '/:id/comments',
  requireAuth,
  route(async (req, res) => {
    const { body } = z.object({ body: z.string().trim().min(1, 'Write something first.').max(1000) }).parse(req.body);
    const row = await prisma.activityRecap.findFirst({ where: { id: String(req.params.id), status: 'PUBLISHED', activity: publicActivity, AND: [await openable(req)] }, select: { id: true } });
    if (!row) throw ApiError.notFound('That recap is not available.');
    if (sexualText(body)) throw new ApiError(422, 'This comment is not allowed.', 'validation_error', { body: 'This comment is not allowed.' });
    // Abusive-word moderation: a comment with a listed word waits for a moderator.
    const matches = await screenPost({ body });
    if (matches) return sendHeld(res, await holdPost({ surface: 'RECAP_COMMENT', contextId: row.id, authorId: req.auth!.id, payload: { body }, matches }));
    const c = await prisma.recapComment.create({ data: { recapId: row.id, userId: req.auth!.id, body }, include: { author: { select: { name: true, username: true, avatarUrl: true } } } });
    res.status(201).json({ id: c.id, body: c.body, createdAt: c.createdAt.toISOString(), author: { name: c.author.name.split(' ')[0], username: c.author.username, avatarUrl: c.author.avatarUrl }, canDelete: true, canReport: false });
  }),
);

recapsRouter.delete(
  '/:id/comments/:commentId',
  requireAuth,
  route(async (req, res) => {
    const c = await prisma.recapComment.findFirst({ where: { id: String(req.params.commentId), recapId: String(req.params.id), deletedAt: null }, include: { recap: { select: { userId: true } } } });
    if (!c) throw ApiError.notFound('That comment is not available.');
    const me = req.auth!.id;
    // The comment's author, the recap's author (their own recap, S-2) or a moderator.
    const asRecapAuthor = c.recap.userId === me && c.userId !== me;
    if (c.userId !== me && !asRecapAuthor && !isStaffModerator(req)) throw ApiError.forbidden('Only the author, the recap’s author or a moderator can remove a comment.');
    const changed = await prisma.recapComment.updateMany({ where: { id: c.id, deletedAt: null }, data: { deletedAt: new Date() } });
    if (!changed.count) throw ApiError.notFound('That comment is not available.');
    if (c.userId !== me) {
      const removedBy = asRecapAuthor ? 'recap author' : 'moderator';
      await audit(req, { action: 'moderation', entityType: 'recap-comments', entityId: c.id, summary: `Removed a recap comment as ${asRecapAuthor ? 'the recap’s author' : 'a moderator'}`, after: { removedBy } });
    }
    res.json({ ok: true });
  }),
);

/**
 * The organiser (or the team) confirms who really attended. This is what
 * shows "Attended" on a recap; signing up alone never does.
 */
recapsRouter.post(
  '/attendance/:activityId',
  requireAuth,
  route(async (req, res) => {
    const { userId, attended } = z.object({ userId: z.string().min(5).max(60), attended: z.boolean() }).parse(req.body);
    const activity = await prisma.activity.findUnique({ where: { id: String(req.params.activityId) }, select: { id: true, title: true, organiserUserId: true, createdById: true } });
    if (!activity) throw ApiError.notFound('That activity is not listed.');
    if (activity.organiserUserId !== req.auth!.id && activity.createdById !== req.auth!.id && !can(req, 'activities.edit')) throw ApiError.forbidden('Only the organiser can confirm attendance.');
    const participant = await prisma.activityParticipant.findUnique({ where: { activityId_userId: { activityId: activity.id, userId } } });
    if (!participant || participant.status !== 'APPROVED') throw new ApiError(422, 'Only approved participants can be marked as attended.', 'validation_error');
    await prisma.activityParticipant.update({ where: { id: participant.id }, data: attended ? { attendedAt: new Date(), attendanceById: req.auth!.id } : { attendedAt: null, attendanceById: null } });
    await audit(req, { action: 'update', entityType: 'activity-attendance', entityId: participant.id, summary: `${attended ? 'Confirmed' : 'Removed'} attendance for “${activity.title}”` });
    res.json({ ok: true, attended });
  }),
);

/* ------------------------------------------------------------------ */
/* Held recaps and comments, published when a moderator approves them   */
/* ------------------------------------------------------------------ */

registerHeldPublisher('RECAP', {
  async check(hold) {
    const { canPost, reason } = await eligibility(hold.contextId, hold.authorId);
    if (!canPost) throw cannotPublish(reason ?? 'The author can no longer add a recap to this activity.');
  },
  async create(tx, hold, payload) {
    const clientKey = typeof payload.clientKey === 'string' ? payload.clientKey : null;
    const row = await tx.activityRecap.create({
      data: { activityId: hold.contextId, userId: hold.authorId, caption: String(payload.caption ?? ''), media: JSON.stringify(payload.media ?? []), shareToCommunity: payload.shareToCommunity !== false, clientKey },
    });
    return { id: row.id };
  },
  async link(_hold, _payload, publishedId) {
    return publishedId ? `/recaps/${publishedId}` : null;
  },
});

registerHeldPublisher('RECAP_COMMENT', {
  async check(hold) {
    const recap = await prisma.activityRecap.findFirst({ where: { id: hold.contextId, status: 'PUBLISHED', activity: publicActivity }, select: { id: true } });
    if (!recap) throw cannotPublish('The recap this comment was for is no longer available.');
    const author = await prisma.user.findUnique({
      where: { id: hold.authorId },
      select: { id: true, status: true, role: true, adminRole: { select: { permissions: true, scope: true } }, extraRoles: { select: { role: { select: { permissions: true, scope: true } } } } },
    });
    if (author?.status !== 'ACTIVE') throw cannotPublish('The author’s account is no longer active.');
    // The same rule as commenting live, for the commenter as they are now (their current
    // permissions, profile rules and age group), never for the moderator approving it.
    const perms = fullPermissionsOf(author);
    const viewer = { id: author.id, moderator: hasPermission(perms, 'activities.edit') || hasPermission(perms, 'communities.edit') };
    const visible = await prisma.activityRecap.findFirst({ where: { id: recap.id, AND: [await recapsVisibleTo(viewer)] }, select: { id: true } });
    if (!visible) throw cannotPublish('The author can no longer see this recap.');
  },
  async create(tx, hold, payload) {
    const c = await tx.recapComment.create({ data: { recapId: hold.contextId, userId: hold.authorId, body: String(payload.body) } });
    return { id: c.id };
  },
  async link(hold) {
    const recap = await prisma.activityRecap.findUnique({ where: { id: hold.contextId }, select: { activity: { select: { slug: true, visibility: true } } } });
    return recapHref(hold.contextId, recap?.activity);
  },
});

/**
 * A-10: what a member may report. A recap: published, its activity listed, and openable by this member
 * (the same rules as viewing it, blocks included). A comment: not removed, on such a recap, and visible to
 * this member. Anything else answers like an item that does not exist, so a report cannot be used to learn
 * about recaps the member cannot see. Nobody reports their own post.
 */
export async function recapReportTarget(req: Request, targetType: 'RECAP' | 'RECAP_COMMENT', targetId: string, activity?: string): Promise<{ subjectUserId: string }> {
  const gone = () => ApiError.notFound('That item does not exist (any more).');
  const me = req.auth!.id;
  if (targetType === 'RECAP') {
    const recap = await prisma.activityRecap.findFirst({ where: { id: targetId, status: 'PUBLISHED', activity: publicActivity, AND: [await openable(req, activity ?? '')] }, select: { userId: true } });
    if (!recap) throw gone();
    if (recap.userId === me) throw ApiError.badRequest('You cannot report your own recap.');
    return { subjectUserId: recap.userId };
  }
  const comment = await prisma.recapComment.findFirst({ where: { id: targetId, deletedAt: null }, select: { userId: true, recapId: true, recap: { select: { userId: true } } } });
  if (!comment) throw gone();
  const recap = await prisma.activityRecap.findFirst({ where: { id: comment.recapId, status: 'PUBLISHED', activity: publicActivity, AND: [await openable(req, activity ?? '')] }, select: { id: true } });
  if (!recap) throw gone();
  const visible = await prisma.recapComment.findFirst({ where: { id: targetId, AND: [await visibleCommenters(req, comment.recap.userId)] }, select: { id: true } });
  if (!visible) throw gone();
  if (comment.userId === me) throw ApiError.badRequest('You cannot report your own comment.');
  return { subjectUserId: comment.userId };
}
