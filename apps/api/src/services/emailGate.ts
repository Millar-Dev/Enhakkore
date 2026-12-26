import type { NextFunction, Request, Response } from 'express';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';

/**
 * Owner decision (Decision 2, option B): money, hosting and voting actions need a
 * confirmed email address. Browsing, ordinary chat and account deletion do not.
 *
 * The check runs before the action writes anything, so the website and the app
 * can show the code sheet over the same screen and simply send the same request
 * again once the address is confirmed. Existing accounts are asked the first time
 * they reach one of these actions; none is ever marked confirmed in bulk.
 */
export const EMAIL_UNCONFIRMED = 'email_unconfirmed';

export async function assertEmailConfirmed(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { emailVerifiedAt: true } });
  if (!user) throw ApiError.unauthorized('Please sign in again.');
  if (!user.emailVerifiedAt) {
    throw new ApiError(403, 'Confirm your email address to continue. Type the 6-digit code we email you.', EMAIL_UNCONFIRMED);
  }
}

/** Route guard; use after requireAuth. */
export function requireConfirmedEmail(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) {
    next(ApiError.unauthorized('Please sign in.'));
    return;
  }
  assertEmailConfirmed(req.auth.id).then(() => next(), next);
}
