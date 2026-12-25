/**
 * Content Moderation Control Centre — screening new community and general
 * posts, and holding the ones that contain a listed word.
 *
 * Covered by the word filter, and only these: community announcements
 * (communities and study groups), activity recaps, recap comments, trip
 * reviews and group resources. Personal chats, group chats and community chat
 * messages are never screened by the word filter. Stories and place reviews
 * keep their existing human review.
 *
 * Chat messages use the same held entries and review queue for one thing only:
 * a message the sexual-content filter catches in a community, group, activity,
 * event or trip chat is held here (surface CHAT_MESSAGE) for a moderator,
 * whatever the word filter's switch says. It is delivered only if approved.
 *
 * How it works:
 *  - Abusive-Word Moderation OFF: nothing is screened; posts are created
 *    exactly as before.
 *  - ON: the post's text is checked against the enabled words in the enabled
 *    categories. Clean posts are created at once, exactly as before. A post
 *    with a listed word is NOT created: a held entry is saved with what the
 *    author submitted and which words matched, and the author is told it is
 *    waiting for review. A held post therefore appears nowhere — no feed, no
 *    chat copy, no notification — until a moderator approves it.
 *  - Approve: the post is created through the same code as a normal post,
 *    with its usual side effects (an announcement's chat copy and member
 *    notifications happen only now). The author's right to post there is
 *    checked again first.
 *  - Reject: nothing is published. The held entry is kept, marked REJECTED.
 *
 * Nothing here deletes a post or a held entry.
 */
import type { Request, Response } from 'express';
import { HELD_POST_REJECT_REASONS, heldPostNoun, heldPostReasonLabel, heldPostStatusMessage, type HeldPostReply, type HeldPostSurface, type ModerationCategory } from '@enhakkore/shared';
import { Prisma, type ModerationHold } from '@prisma/client';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { auditRow } from './audit';
import { wordFilterIsOn } from './contentModerationSettings';
import { categoryLabel, getActiveWordFilter } from './moderationTerms';
import { notify, notifyStaff } from './notifications';

export const HELD_SURFACES = ['ANNOUNCEMENT', 'RECAP', 'RECAP_COMMENT', 'TRIP_REVIEW', 'GROUP_RESOURCE', 'CHAT_MESSAGE'] as const;
export type HeldSurface = (typeof HELD_SURFACES)[number];
export const HOLD_AUDIT_ENTITY = 'content_moderation_hold';

/** The author's message while a post waits (shared with the website and the app). */
export const HELD_MESSAGE = heldPostStatusMessage({ surface: 'post', status: 'PENDING' }).message;
export const REJECT_REASON_KEYS = HELD_POST_REJECT_REASONS.map((r) => r.key) as [string, ...string[]];

export interface HeldMatch {
  /** Which part of the post: "title", "body", "caption". */
  field: string;
  termId: string;
  term: string;
  category: ModerationCategory;
  start: number;
  end: number;
  found: string;
}

/**
 * Checks a new post's text. Returns the matches when the post must be held,
 * or null when it can be published (switch off, or no listed word).
 * The caller decides exemptions (staff announcements) before calling.
 */
export async function screenPost(fields: Record<string, string | null | undefined>): Promise<HeldMatch[] | null> {
  if (!(await wordFilterIsOn())) return null;
  const { filter } = await getActiveWordFilter();
  if (!filter.size) return null;
  const matches: HeldMatch[] = [];
  for (const [field, text] of Object.entries(fields)) {
    if (!text) continue;
    for (const m of filter.scan(text).matches) {
      matches.push({ field, termId: m.termId, term: m.term, category: m.category, start: m.start, end: m.end, found: m.found });
    }
  }
  return matches.length ? matches : null;
}

/**
 * Saves a held post. With a client key, sending the same post twice (a double
 * tap, a retry) returns the first held entry instead of creating another.
 */
export async function holdPost(input: {
  surface: HeldSurface;
  contextId: string;
  authorId: string;
  payload: Record<string, unknown>;
  matches: HeldMatch[];
  clientKey?: string | null;
}): Promise<ModerationHold> {
  const clientKey = input.clientKey ? `${input.surface}:${input.clientKey}` : null;
  if (clientKey) {
    const existing = await prisma.moderationHold.findUnique({ where: { authorId_clientKey: { authorId: input.authorId, clientKey } } });
    if (existing) return existing;
  }
  try {
    const hold = await prisma.moderationHold.create({
      data: {
        surface: input.surface,
        contextId: input.contextId,
        authorId: input.authorId,
        payload: JSON.stringify(input.payload),
        matches: JSON.stringify(input.matches),
        clientKey,
      },
    });
    await tellOnHold(hold);
    return hold;
  } catch (error) {
    if (clientKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return prisma.moderationHold.findUniqueOrThrow({ where: { authorId_clientKey: { authorId: input.authorId, clientKey } } });
    }
    throw error;
  }
}

/**
 * A new held post: the author gets a notification they can come back to (the
 * app also shows the message at once), and moderators are told the queue has
 * something in it — at most once an hour each, so a busy day is not a flood.
 * Neither notification contains the post's text or the matched word.
 */
async function tellOnHold(hold: ModerationHold): Promise<void> {
  const pending = heldPostStatusMessage({ surface: hold.surface, status: 'PENDING' });
  await notify({ userId: hold.authorId, type: 'SYSTEM_ALERT', title: `Your ${heldPostNoun(hold.surface)} is waiting for review`, body: pending.message, link: '/account/held-posts', entityId: hold.id, dedupeKey: `held-post:${hold.id}:pending` }).catch(() => undefined);
  const hour = new Date().toISOString().slice(0, 13);
  const staffNote =
    hold.surface === 'CHAT_MESSAGE'
      ? { title: 'Chat messages are waiting for review', body: 'The safety filter held a chat message. Open the review queue to approve or reject it.', dedupeKey: `held-chat-queue:${hour}` }
      : { title: 'Posts are waiting for review', body: 'Abusive-word moderation held a new post. Open the review queue to approve or reject it.', dedupeKey: `held-queue:${hour}` };
  await notifyStaff('reviews.edit', { type: 'SYSTEM_ALERT', ...staffNote, link: '/admin/content-moderation?tab=queue' }).catch(() => undefined);
}

/** A held chat message's reply to its sender: 422 with what happens next (never a message the chat would show). */
export function heldChatError(hold: ModerationHold): ApiError {
  return new ApiError(422, heldPostStatusMessage({ surface: 'CHAT_MESSAGE', status: hold.status, reason: hold.reason }).message, 'held_for_review', { holdId: hold.id, status: hold.status });
}

/** A held entry the author already sent with this client key, if any. */
export function heldByClientKey(surface: HeldSurface, authorId: string, clientKey: string) {
  return prisma.moderationHold.findUnique({ where: { authorId_clientKey: { authorId, clientKey: `${surface}:${clientKey}` } } });
}

/** What the author's app receives instead of the post: 202, "waiting for review". */
export function sendHeld(res: Response, hold: ModerationHold): void {
  const { title, message } = heldPostStatusMessage({ surface: hold.surface, status: hold.status, reason: hold.reason });
  const reply: HeldPostReply = { held: true, holdId: hold.id, status: hold.status as HeldPostReply['status'], surface: hold.surface as HeldPostSurface, title, message };
  res.status(202).json(reply);
}

// ---------------------------------------------------------------------------
// Publishing on approval
// ---------------------------------------------------------------------------

export interface HeldPostPublisher {
  /**
   * Checks the author may still post there, using the same rules as the
   * normal path. Throws an ApiError (with a clear message) if not.
   */
  check(hold: ModerationHold, payload: Record<string, unknown>): Promise<void>;
  /** Creates the post in the given transaction. `after` runs once it is saved (notifications). */
  create(tx: Prisma.TransactionClient, hold: ModerationHold, payload: Record<string, unknown>): Promise<{ id: string; after?: () => Promise<void> }>;
  /** Where the author is sent when told the post is live. */
  link?(hold: ModerationHold, payload: Record<string, unknown>, publishedId: string | null): Promise<string | null>;
}

const publishers = new Map<string, HeldPostPublisher>();
const publisherKey = (surface: string, variant?: unknown) => (typeof variant === 'string' && variant ? `${surface}:${variant}` : surface);

/**
 * Each covered posting route registers how to publish its held posts. A
 * surface posted from two places (announcements in communities and in study
 * groups) registers one publisher per `variant`, saved in the held payload.
 */
export function registerHeldPublisher(surface: HeldSurface, publisher: HeldPostPublisher, variant?: string): void {
  publishers.set(publisherKey(surface, variant), publisher);
}

const SURFACE_LABEL = Object.fromEntries(HELD_SURFACES.map((s) => [s, heldPostNoun(s)])) as Record<HeldSurface, string>;

/** The registered publisher's link for a held post, if it has one. */
export async function heldPostLink(hold: ModerationHold): Promise<string | null> {
  const payload = parse<Record<string, unknown>>(hold.payload, {});
  const publisher = publishers.get(publisherKey(hold.surface, payload.variant));
  if (!publisher?.link) return null;
  return publisher.link(hold, payload, hold.publishedId).catch(() => null);
}

export function parse<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/**
 * The "already decided" answer. Moderators see who decided; the author never
 * does (the moderator's identity stays internal, as in the author's own list).
 */
async function alreadyDecided(holdId: string, forAuthor = false): Promise<ApiError> {
  const hold = await prisma.moderationHold.findUnique({ where: { id: holdId } });
  if (!hold) return ApiError.notFound('That held post no longer exists.');
  const who = hold.decidedById && !forAuthor ? (await prisma.user.findUnique({ where: { id: hold.decidedById }, select: { name: true } }))?.name : null;
  const what = hold.status === 'APPROVED' ? 'approved' : hold.status === 'REJECTED' ? 'rejected' : 'withdrawn by its author';
  return ApiError.conflict(`This post was already ${what}${who && hold.status !== 'WITHDRAWN' ? ` by ${who}` : ''}.`, 'already_decided');
}

/**
 * Publishing a held post runs its normal side effects inside the approval
 * transaction. For a community announcement that includes adding every member
 * to the community chat, one row each, which can take longer than Prisma's
 * 5-second default in a large community. A longer limit, for approvals only,
 * so a big community's announcement can still be approved.
 */
export const APPROVE_TRANSACTION = { maxWait: 10_000, timeout: 60_000 } as const;

/**
 * Approves a held post: it is created now, with its normal side effects. Two
 * moderators approving at once cannot publish it twice: the decision only
 * succeeds while the entry is still PENDING, in the same transaction as the
 * post itself.
 */
export async function approveHold(req: Request, holdId: string, note?: string | null): Promise<{ hold: ModerationHold; publishedId: string }> {
  const hold = await prisma.moderationHold.findUnique({ where: { id: holdId } });
  if (!hold) throw ApiError.notFound('That held post no longer exists.');
  if (hold.status !== 'PENDING') throw await alreadyDecided(holdId);
  const payload = parse<Record<string, unknown>>(hold.payload, {});
  const publisher = publishers.get(publisherKey(hold.surface, payload.variant));
  if (!publisher) throw new ApiError(500, 'This kind of post cannot be published from the queue.', 'no_publisher');

  // The author's account, and their right to post there, checked again now.
  const author = await prisma.user.findUnique({ where: { id: hold.authorId }, select: { status: true } });
  if (author?.status !== 'ACTIVE') throw cannotPublish('The author’s account is no longer active.');
  await publisher.check(hold, payload);

  const { publishedId, after } = await prisma
    .$transaction(async (tx) => {
      const claimed = await tx.moderationHold.updateMany({
        where: { id: hold.id, status: 'PENDING' },
        data: { status: 'APPROVED', decidedById: req.auth?.id ?? null, decidedAt: new Date(), note: note ?? null },
      });
      if (claimed.count !== 1) throw new DecidedElsewhere();
      const created = await publisher.create(tx, hold, payload);
      await tx.moderationHold.update({ where: { id: hold.id }, data: { publishedId: created.id } });
      await tx.auditLog.create({
        data: auditRow(req, {
          action: 'approve',
          entityType: HOLD_AUDIT_ENTITY,
          entityId: hold.id,
          summary: `Held ${SURFACE_LABEL[hold.surface as HeldSurface] ?? 'post'} approved and published${note ? '. A moderator note was added' : ''}`,
          before: { status: 'PENDING' },
          after: { status: 'APPROVED', publishedId: created.id, ...(note ? { noteAdded: true } : {}) },
        }),
      });
      return { publishedId: created.id, after: created.after };
    }, APPROVE_TRANSACTION)
    .catch(async (error) => {
      if (error instanceof DecidedElsewhere) throw await alreadyDecided(hold.id);
      throw error;
    });

  if (after) {
    try {
      await after();
    } catch (error) {
      console.error('[moderation] post published but a follow-up step failed:', hold.id, error instanceof Error ? error.message : error);
    }
  }
  const link = publisher.link ? await publisher.link(hold, payload, publishedId).catch(() => null) : null;
  // No post text in the notification.
  await notify({
    userId: hold.authorId,
    type: 'SYSTEM_ALERT',
    title: `Your ${SURFACE_LABEL[hold.surface as HeldSurface] ?? 'post'} is now live`,
    body: heldPostStatusMessage({ surface: hold.surface, status: 'APPROVED' }).message,
    link: link ?? '/account/held-posts',
    entityId: hold.id,
    dedupeKey: `held-post:${hold.id}:decided`,
  }).catch(() => undefined);
  return { hold: await prisma.moderationHold.findUniqueOrThrow({ where: { id: hold.id } }), publishedId };
}

/** Rejects a held post. Nothing is published; the held entry is kept. `reason` is one of HELD_POST_REJECT_REASONS. */
export async function rejectHold(req: Request, holdId: string, reason: string, note?: string | null): Promise<ModerationHold> {
  if (!REJECT_REASON_KEYS.includes(reason)) throw new ApiError(422, 'Choose a reason.', 'validation_error', { reason: 'Choose a reason.' });
  const hold = await prisma.moderationHold.findUnique({ where: { id: holdId } });
  if (!hold) throw ApiError.notFound('That held post no longer exists.');
  if (hold.status !== 'PENDING') throw await alreadyDecided(holdId);
  await prisma
    .$transaction(async (tx) => {
      const claimed = await tx.moderationHold.updateMany({
        where: { id: hold.id, status: 'PENDING' },
        data: { status: 'REJECTED', decidedById: req.auth?.id ?? null, decidedAt: new Date(), reason, note: note ?? null },
      });
      if (claimed.count !== 1) throw new DecidedElsewhere();
      await tx.auditLog.create({
        data: auditRow(req, {
          action: 'reject',
          entityType: HOLD_AUDIT_ENTITY,
          entityId: hold.id,
          summary: `Held ${SURFACE_LABEL[hold.surface as HeldSurface] ?? 'post'} rejected. Reason: ${heldPostReasonLabel(reason)}${note ? '. A moderator note was added' : ''}`,
          before: { status: 'PENDING' },
          after: { status: 'REJECTED', reason, ...(note ? { noteAdded: true } : {}) },
        }),
      });
    })
    .catch(async (error) => {
      if (error instanceof DecidedElsewhere) throw await alreadyDecided(hold.id);
      throw error;
    });
  // The author learns the category, never the exact word (harder to dodge the filter).
  const categories = [...new Set(parse<HeldMatch[]>(hold.matches, []).map((m) => m.category))].map(categoryLabel);
  await notify({
    userId: hold.authorId,
    type: 'SYSTEM_ALERT',
    title: `Your ${SURFACE_LABEL[hold.surface as HeldSurface] ?? 'post'} was not published`,
    body: `${heldPostStatusMessage({ surface: hold.surface, status: 'REJECTED', reason }).message}${categories.length ? ` (${categories.join(', ')})` : ''}`,
    link: '/account/held-posts',
    entityId: hold.id,
    dedupeKey: `held-post:${hold.id}:decided`,
  }).catch(() => undefined);
  return prisma.moderationHold.findUniqueOrThrow({ where: { id: hold.id } });
}

/**
 * The author withdraws their own post while it is still waiting. Nothing is
 * published; the entry is kept, marked WITHDRAWN, and audited.
 */
export async function withdrawHold(req: Request, holdId: string): Promise<ModerationHold> {
  const me = req.auth!.id;
  const hold = await prisma.moderationHold.findUnique({ where: { id: holdId } });
  if (!hold || hold.authorId !== me) throw ApiError.notFound('We could not find that post.');
  if (hold.status !== 'PENDING') throw await alreadyDecided(holdId, true);
  await prisma
    .$transaction(async (tx) => {
      const claimed = await tx.moderationHold.updateMany({ where: { id: hold.id, authorId: me, status: 'PENDING' }, data: { status: 'WITHDRAWN', decidedById: me, decidedAt: new Date() } });
      if (claimed.count !== 1) throw new DecidedElsewhere();
      await tx.auditLog.create({
        data: auditRow(req, {
          action: 'withdraw',
          entityType: HOLD_AUDIT_ENTITY,
          entityId: hold.id,
          summary: `Held ${SURFACE_LABEL[hold.surface as HeldSurface] ?? 'post'} withdrawn by its author`,
          before: { status: 'PENDING' },
          after: { status: 'WITHDRAWN' },
        }),
      });
    })
    .catch(async (error) => {
      if (error instanceof DecidedElsewhere) throw await alreadyDecided(hold.id, true);
      throw error;
    });
  return prisma.moderationHold.findUniqueOrThrow({ where: { id: hold.id } });
}

class DecidedElsewhere extends Error {}

/** Thrown by a publisher's check when the author can no longer post there. */
export function cannotPublish(message: string): ApiError {
  return new ApiError(409, `${message} Reject it instead, or ask the author to post again.`, 'cannot_publish');
}
