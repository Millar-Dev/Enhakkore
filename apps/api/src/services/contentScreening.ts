/**
 * Content Moderation Control Centre — screening new community and general
 * posts, and holding the ones that contain a listed word.
 *
 * Covered, and only these: community announcements (communities and study
 * groups), activity recaps, recap comments, trip reviews and group resources.
 * Personal chats, group chats and community chat messages are never screened
 * here. Stories and place reviews keep their existing human review.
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
import type { ModerationCategory } from '@enhakkore/shared';
import { Prisma, type ModerationHold } from '@prisma/client';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { auditRow } from './audit';
import { wordFilterIsOn } from './contentModerationSettings';
import { categoryLabel, getActiveWordFilter } from './moderationTerms';
import { notify } from './notifications';

export const HELD_SURFACES = ['ANNOUNCEMENT', 'RECAP', 'RECAP_COMMENT', 'TRIP_REVIEW', 'GROUP_RESOURCE'] as const;
export type HeldSurface = (typeof HELD_SURFACES)[number];
export const HOLD_AUDIT_ENTITY = 'content_moderation_hold';

export const HELD_MESSAGE = 'Your post is waiting for a moderator to review it. It will appear once it is approved.';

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
    return await prisma.moderationHold.create({
      data: {
        surface: input.surface,
        contextId: input.contextId,
        authorId: input.authorId,
        payload: JSON.stringify(input.payload),
        matches: JSON.stringify(input.matches),
        clientKey,
      },
    });
  } catch (error) {
    if (clientKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return prisma.moderationHold.findUniqueOrThrow({ where: { authorId_clientKey: { authorId: input.authorId, clientKey } } });
    }
    throw error;
  }
}

/** A held entry the author already sent with this client key, if any. */
export function heldByClientKey(surface: HeldSurface, authorId: string, clientKey: string) {
  return prisma.moderationHold.findUnique({ where: { authorId_clientKey: { authorId, clientKey: `${surface}:${clientKey}` } } });
}

/** What the author's app receives instead of the post: 202, "waiting for review". */
export function sendHeld(res: Response, hold: ModerationHold): void {
  res.status(202).json({ held: true, holdId: hold.id, status: hold.status, surface: hold.surface, message: HELD_MESSAGE });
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
  link?(hold: ModerationHold, payload: Record<string, unknown>): Promise<string | null>;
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

const SURFACE_LABEL: Record<HeldSurface, string> = {
  ANNOUNCEMENT: 'announcement',
  RECAP: 'recap',
  RECAP_COMMENT: 'comment',
  TRIP_REVIEW: 'trip review',
  GROUP_RESOURCE: 'group resource',
};

function parse<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

async function alreadyDecided(holdId: string): Promise<ApiError> {
  const hold = await prisma.moderationHold.findUnique({ where: { id: holdId } });
  if (!hold) return ApiError.notFound('That held post no longer exists.');
  const who = hold.decidedById ? (await prisma.user.findUnique({ where: { id: hold.decidedById }, select: { name: true } }))?.name : null;
  const what = hold.status === 'APPROVED' ? 'approved' : hold.status === 'REJECTED' ? 'rejected' : 'withdrawn by its author';
  return ApiError.conflict(`This post was already ${what}${who ? ` by ${who}` : ''}.`, 'already_decided');
}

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

  // The author's right to post there, checked again now.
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
          summary: `Held ${SURFACE_LABEL[hold.surface as HeldSurface] ?? 'post'} approved and published${note ? `. Note: ${note}` : ''}`,
          before: { status: 'PENDING' },
          after: { status: 'APPROVED', publishedId: created.id, ...(note ? { note } : {}) },
        }),
      });
      return { publishedId: created.id, after: created.after };
    })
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
  const link = publisher.link ? await publisher.link(hold, payload).catch(() => null) : null;
  // No post text in the notification.
  await notify({
    userId: hold.authorId,
    type: 'SYSTEM_ALERT',
    title: `Your ${SURFACE_LABEL[hold.surface as HeldSurface] ?? 'post'} is now live`,
    body: 'A moderator reviewed it and it has been published.',
    ...(link ? { link } : {}),
  }).catch(() => undefined);
  return { hold: await prisma.moderationHold.findUniqueOrThrow({ where: { id: hold.id } }), publishedId };
}

/** Rejects a held post. Nothing is published; the held entry is kept. */
export async function rejectHold(req: Request, holdId: string, reason: string, note?: string | null): Promise<ModerationHold> {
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
          summary: `Held ${SURFACE_LABEL[hold.surface as HeldSurface] ?? 'post'} rejected. Reason: ${reason}${note ? `. Note: ${note}` : ''}`,
          before: { status: 'PENDING' },
          after: { status: 'REJECTED', reason, ...(note ? { note } : {}) },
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
    body: `It breaks the community guidelines${categories.length ? ` (${categories.join(', ')})` : ''}.`,
  }).catch(() => undefined);
  return prisma.moderationHold.findUniqueOrThrow({ where: { id: hold.id } });
}

class DecidedElsewhere extends Error {}

/** Thrown by a publisher's check when the author can no longer post there. */
export function cannotPublish(message: string): ApiError {
  return new ApiError(409, `${message} Reject it instead, or ask the author to post again.`, 'cannot_publish');
}
