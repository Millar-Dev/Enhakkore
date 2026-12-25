/**
 * Content Moderation Control Centre — the held-post review queue: what
 * moderators see (with the matched words marked), and what an author sees of
 * their own held posts (their own text and the status, never the word).
 *
 * Deciding (approve, reject, withdraw) lives in contentScreening.ts.
 */
import type { ModerationHold, Prisma } from '@prisma/client';
import { textContains } from '../lib/search';
import { recapHref } from './participantPrivacy';
import { HELD_POST_STATUSES, HELD_POST_SURFACES, heldPostReasonLabel, heldPostStatusMessage } from '@enhakkore/shared';
import { prisma } from '../lib/prisma';
import { parse, heldPostLink, type HeldMatch } from './contentScreening';
import { categoryLabel } from './moderationTerms';
import { ACCOUNT_DELETED_REASON, heldContentRemoved } from './heldPostRetention';

const SURFACE_LABEL = Object.fromEntries(HELD_POST_SURFACES.map((s) => [s.key, s.label])) as Record<string, string>;
const STATUS_LABEL = Object.fromEntries(HELD_POST_STATUSES.map((s) => [s.key, s.label])) as Record<string, string>;

const FIELD_LABEL: Record<string, string> = { title: 'Title', body: 'Text', caption: 'Caption' };

export interface HeldQueueQuery {
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN' | 'ALL';
  surface?: string;
  category?: string;
  q?: string;
  page: number;
  limit: number;
}

interface Context {
  label: string;
  kind: string;
  link: string | null;
}

/** What each held post belongs to (community, activity, trip…), looked up in a few queries for a whole page. */
async function contextsFor(holds: ModerationHold[]): Promise<Map<string, Context>> {
  const ids = (surface: string) => [...new Set(holds.filter((h) => h.surface === surface).map((h) => h.contextId))];
  const out = new Map<string, Context>();
  const communityIds = [...new Set([...ids('ANNOUNCEMENT'), ...ids('GROUP_RESOURCE')])];
  const [communities, activities, recaps, bookings, chats] = await Promise.all([
    communityIds.length ? prisma.community.findMany({ where: { id: { in: communityIds } }, select: { id: true, name: true, slug: true, kind: true } }) : [],
    ids('RECAP').length ? prisma.activity.findMany({ where: { id: { in: ids('RECAP') } }, select: { id: true, title: true, slug: true } }) : [],
    ids('RECAP_COMMENT').length ? prisma.activityRecap.findMany({ where: { id: { in: ids('RECAP_COMMENT') } }, select: { id: true, activity: { select: { title: true, slug: true, visibility: true } } } }) : [],
    ids('TRIP_REVIEW').length ? prisma.booking.findMany({ where: { id: { in: ids('TRIP_REVIEW') } }, select: { id: true, trip: { select: { title: true, slug: true } } } }) : [],
    ids('CHAT_MESSAGE').length ? prisma.conversation.findMany({ where: { id: { in: ids('CHAT_MESSAGE') } }, select: { id: true, title: true, tripDateId: true } }) : [],
  ]);
  const kindLabel = (kind: string) => (kind === 'STUDY_GROUP' ? 'Study group' : kind === 'GROUP' ? 'Group' : 'Community');
  for (const c of communities) out.set(`c:${c.id}`, { label: c.name, kind: kindLabel(c.kind), link: `/experiences/communities/${c.slug}` });
  for (const a of activities) out.set(`a:${a.id}`, { label: a.title, kind: 'Activity', link: `/activities/${a.slug}` });
  for (const r of recaps) out.set(`r:${r.id}`, { label: `Recap of ${r.activity.title}`, kind: 'Recap', link: recapHref(r.id, r.activity) });
  for (const b of bookings) out.set(`b:${b.id}`, { label: b.trip.title, kind: 'Trip', link: `/travel/${b.trip.slug}` });
  // A held chat message: the chat it was written in (trip groups and the other group chats live at different addresses).
  for (const c of chats) out.set(`m:${c.id}`, { label: c.title, kind: c.tripDateId ? 'Trip group' : 'Group chat', link: c.tripDateId ? `/account/groups/${c.id}` : `/account/chats/${c.id}` });
  const keyFor = (h: ModerationHold) =>
    h.surface === 'RECAP' ? `a:${h.contextId}` : h.surface === 'RECAP_COMMENT' ? `r:${h.contextId}` : h.surface === 'TRIP_REVIEW' ? `b:${h.contextId}` : h.surface === 'CHAT_MESSAGE' ? `m:${h.contextId}` : `c:${h.contextId}`;
  const result = new Map<string, Context>();
  for (const h of holds) result.set(h.id, out.get(keyFor(h)) ?? { label: 'No longer available', kind: SURFACE_LABEL[h.surface] ?? 'Post', link: null });
  return result;
}

/** The author's submitted text, field by field, and the non-text details (rating, photos, link). */
function contentOf(hold: ModerationHold) {
  const payload = parse<Record<string, unknown>>(hold.payload, {});
  const fields = ['title', 'caption', 'body']
    .filter((key) => typeof payload[key] === 'string' && (payload[key] as string).length > 0)
    .map((key) => ({ key, label: hold.surface === 'TRIP_REVIEW' && key === 'body' ? 'Review' : hold.surface === 'RECAP_COMMENT' && key === 'body' ? 'Comment' : hold.surface === 'CHAT_MESSAGE' && key === 'body' ? 'Message' : FIELD_LABEL[key] ?? key, text: payload[key] as string }));
  const details: Record<string, unknown> = {};
  if (typeof payload.rating === 'number') details.rating = payload.rating;
  if (Array.isArray(payload.media)) details.media = payload.media;
  if (Array.isArray(payload.photos) && payload.photos.length) details.photos = payload.photos;
  if (typeof payload.kind === 'string' && hold.surface === 'GROUP_RESOURCE') details.kind = payload.kind;
  if (typeof payload.url === 'string' && payload.url) details.url = payload.url;
  // A held chat message: its photos or files, and what the safety filter caught (text or a photo).
  if (hold.surface === 'CHAT_MESSAGE') {
    if (Array.isArray(payload.attachments) && payload.attachments.length) details.photos = payload.attachments;
    if (typeof payload.kind === 'string') details.kind = payload.kind;
    if (typeof payload.caught === 'string') details.flag = payload.caught === 'SEXUAL_IMAGE' ? 'A photo looked sexual' : 'The text looked sexual';
  }
  // After the retention period for a deleted account, the content is gone; say so instead of showing nothing.
  return { fields, details, ...(heldContentRemoved(hold.payload) ? { removed: true } : {}) };
}

function categoriesOf(matches: HeldMatch[]) {
  return [...new Set(matches.map((m) => m.category))].map((key) => ({ key, label: categoryLabel(key) }));
}

/** One held post as a moderator sees it. */
async function presentForModerators(holds: ModerationHold[]) {
  if (!holds.length) return [];
  const userIds = [...new Set(holds.flatMap((h) => [h.authorId, h.decidedById].filter((v): v is string => !!v)))];
  const [users, contexts] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, username: true, avatarUrl: true, status: true } }),
    contextsFor(holds),
  ]);
  const byId = new Map(users.map((u) => [u.id, u]));
  return Promise.all(
    holds.map(async (h) => {
      const matches = parse<HeldMatch[]>(h.matches, []);
      const author = byId.get(h.authorId);
      const decider = h.decidedById ? byId.get(h.decidedById) : null;
      return {
        id: h.id,
        surface: h.surface,
        surfaceLabel: SURFACE_LABEL[h.surface] ?? 'Post',
        status: h.status,
        statusLabel: STATUS_LABEL[h.status] ?? h.status,
        createdAt: h.createdAt,
        author: author ? { id: author.id, name: author.name, username: author.username, avatarUrl: author.avatarUrl, active: author.status === 'ACTIVE' } : { id: h.authorId, name: 'Deleted account', username: null, avatarUrl: null, active: false },
        context: contexts.get(h.id)!,
        content: contentOf(h),
        matches: matches.map((m) => ({ field: m.field, term: m.term, category: m.category, categoryLabel: categoryLabel(m.category), start: m.start, end: m.end, found: m.found })),
        categories: categoriesOf(matches),
        decision:
          h.status === 'PENDING'
            ? null
            : { status: h.status, by: decider ? { id: decider.id, name: h.status === 'WITHDRAWN' ? `${decider.name} (author)` : decider.name } : null, at: h.decidedAt, reason: h.reason, reasonLabel: h.reason === ACCOUNT_DELETED_REASON ? 'The author deleted their account' : heldPostReasonLabel(h.reason), note: h.note },
        publishedId: h.publishedId,
        publishedLink: h.status === 'APPROVED' ? await heldPostLink(h) : null,
      };
    }),
  );
}

export async function listHeldPosts(query: HeldQueueQuery) {
  const where: Prisma.ModerationHoldWhereInput = {};
  if (query.status !== 'ALL') where.status = query.status;
  if (query.surface) where.surface = query.surface;
  if (query.category) where.matches = { contains: `"category":"${query.category}"` };
  if (query.q) {
    const term = query.q.trim();
    const authors = await prisma.user.findMany({
      where: { OR: [{ name: textContains(term) }, { username: textContains(term.replace(/^@/, '')) }] },
      select: { id: true },
      take: 200,
    });
    where.authorId = { in: authors.map((a) => a.id) };
  }
  // The queue is first come, first served; decided posts show the most recent first.
  const orderBy: Prisma.ModerationHoldOrderByWithRelationInput[] = query.status === 'PENDING' ? [{ createdAt: 'asc' }, { id: 'asc' }] : [{ updatedAt: 'desc' }, { id: 'desc' }];
  const [rows, total, statusCounts, pendingBySurface] = await Promise.all([
    prisma.moderationHold.findMany({ where, orderBy, skip: (query.page - 1) * query.limit, take: query.limit }),
    prisma.moderationHold.count({ where }),
    prisma.moderationHold.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.moderationHold.groupBy({ by: ['surface'], where: { status: 'PENDING' }, _count: { _all: true } }),
  ]);
  const byStatus = Object.fromEntries(HELD_POST_STATUSES.map((s) => [s.key, statusCounts.find((c) => c.status === s.key)?._count._all ?? 0]));
  return {
    items: await presentForModerators(rows),
    page: query.page,
    limit: query.limit,
    total,
    hasMore: query.page * query.limit < total,
    counts: {
      byStatus,
      pendingBySurface: HELD_POST_SURFACES.map((s) => ({ key: s.key, label: s.label, count: pendingBySurface.find((c) => c.surface === s.key)?._count._all ?? 0 })),
    },
  };
}

export async function heldPostForModerators(id: string) {
  const hold = await prisma.moderationHold.findUnique({ where: { id } });
  if (!hold) return null;
  return (await presentForModerators([hold]))[0]!;
}

/* ------------------------------------------------------------------ */
/* The author's own view                                               */
/* ------------------------------------------------------------------ */

/** An author's held post: their own text and the status message. Never the matched words or the moderator's note. */
export async function presentForAuthor(holds: ModerationHold[]) {
  if (!holds.length) return [];
  const contexts = await contextsFor(holds);
  return Promise.all(
    holds.map(async (h) => {
      const status = heldPostStatusMessage({ surface: h.surface, status: h.status, reason: h.reason });
      const matches = parse<HeldMatch[]>(h.matches, []);
      const context = contexts.get(h.id)!;
      return {
        id: h.id,
        surface: h.surface,
        surfaceLabel: SURFACE_LABEL[h.surface] ?? 'Post',
        status: h.status,
        statusTitle: status.title,
        message: status.message,
        tone: status.tone,
        createdAt: h.createdAt,
        decidedAt: h.decidedAt,
        context: { label: context.label, kind: context.kind, link: context.link },
        content: contentOf(h),
        // The category, not the word, and only once a moderator has decided.
        categories: h.status === 'REJECTED' ? categoriesOf(matches).map((c) => c.label) : [],
        reasonLabel: h.status === 'REJECTED' ? heldPostReasonLabel(h.reason) : null,
        publishedLink: h.status === 'APPROVED' ? await heldPostLink(h) : null,
        canWithdraw: h.status === 'PENDING',
      };
    }),
  );
}

export async function myHeldPosts(authorId: string, status?: string) {
  const rows = await prisma.moderationHold.findMany({
    where: { authorId, ...(status ? { status } : {}) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 100,
  });
  const pending = await prisma.moderationHold.count({ where: { authorId, status: 'PENDING' } });
  return { items: await presentForAuthor(rows), pending };
}
