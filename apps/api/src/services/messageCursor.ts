import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ApiError } from '../lib/http';

/**
 * Gap-free paging through a chat's history (change A5).
 *
 * Messages are ordered by (createdAt, id). Two messages can share a
 * millisecond, so a timestamp alone can drop or repeat a message at a page
 * edge; the id breaks the tie, and the same order is used in every direction.
 *
 *   ?beforeId=<message id>  older messages, for scrolling back
 *   ?afterId=<message id>   newer messages, for catching up after being offline
 *   ?before=<ISO date>      the original parameter, still honoured as before
 *
 * Without a cursor the newest page is returned. Pages come back oldest first.
 * `hasMore` is exact: one extra row is read to know whether another page exists.
 */
export interface MessagePage {
  where: Prisma.MessageWhereInput;
  orderBy: Prisma.MessageOrderByWithRelationInput[];
  take: number;
  limit: number;
  direction: 'older' | 'newer';
  usedCursor: boolean;
}

const ID = /^[A-Za-z0-9_-]{5,64}$/;

export async function messagePage(conversationId: string, query: Record<string, unknown>, defaultLimit = 50): Promise<MessagePage> {
  const limit = Math.max(1, Math.min(100, Number(query.limit ?? defaultLimit) || defaultLimit));
  const beforeId = typeof query.beforeId === 'string' ? query.beforeId : undefined;
  const afterId = typeof query.afterId === 'string' ? query.afterId : undefined;
  if (beforeId && afterId) throw ApiError.unprocessable('Use either beforeId or afterId, not both.', 'bad_cursor');
  const cursorId = beforeId ?? afterId;

  if (cursorId) {
    if (!ID.test(cursorId)) throw ApiError.unprocessable('That message reference is not valid.', 'bad_cursor');
    const anchor = await prisma.message.findFirst({ where: { id: cursorId, conversationId }, select: { id: true, createdAt: true } });
    if (!anchor) throw ApiError.notFound('That message is not in this chat.');
    if (afterId) {
      return {
        where: { OR: [{ createdAt: { gt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { gt: anchor.id } }] },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: limit + 1,
        limit,
        direction: 'newer',
        usedCursor: true,
      };
    }
    return {
      where: { OR: [{ createdAt: { lt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { lt: anchor.id } }] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      limit,
      direction: 'older',
      usedCursor: true,
    };
  }

  // The original date parameter keeps its meaning for the website.
  const before = typeof query.before === 'string' ? new Date(query.before) : undefined;
  const validBefore = before && !Number.isNaN(before.getTime()) ? before : undefined;
  return {
    where: validBefore ? { createdAt: { lt: validBefore } } : {},
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    limit,
    direction: 'older',
    usedCursor: !!validBefore,
  };
}

/** Trims the extra row, puts the page oldest first, and says whether more exist. */
export function finishPage<T>(rows: T[], page: MessagePage): { rows: T[]; hasMore: boolean } {
  const hasMore = rows.length > page.limit;
  const kept = hasMore ? rows.slice(0, page.limit) : rows;
  return { rows: page.direction === 'older' ? kept.reverse() : kept, hasMore };
}
