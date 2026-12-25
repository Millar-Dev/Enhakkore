import crypto from 'node:crypto';
import { prisma } from '../lib/prisma';
import { sendEmail } from './email';
import { emailVerificationEmail } from './email/templates';
import { isDeletedAccount } from './deletedAccounts';

/**
 * Email verification: proves the member can read the inbox they signed up with.
 *
 * The rules mirror the password-reset code (services/passwordReset.ts), and why:
 * - A 6-digit code, emailed. Only a SHA-256 hash bound to the account is stored,
 *   so the database alone cannot confirm anyone's address, and the same six
 *   digits mean nothing for another account.
 * - Codes expire after VERIFY_TTL_MINUTES. Sending a new code retires every
 *   earlier one, so only the latest email works.
 * - At most one email per account per minute, and VERIFY_REQUESTS_PER_HOUR per
 *   hour, so the resend button cannot flood an inbox.
 * - Each code allows MAX_VERIFY_ATTEMPTS guesses. The guess is counted with one
 *   atomic conditional update BEFORE the comparison, so parallel guesses cannot
 *   slip past the limit. A locked code is recovered by asking for a new email.
 * - Confirming does not sign anyone in or change anything else on the account.
 */

export const VERIFY_TTL_MINUTES = 30;
export const VERIFY_REQUESTS_PER_HOUR = 5;
export const MAX_VERIFY_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60 * 1000;

function codeHashFor(userId: string, code: string): string {
  return crypto.createHash('sha256').update(`verify:${userId}:${code}`).digest('hex');
}

export type IssueResult =
  | { sent: true }
  | { sent: false; reason: 'already_verified' | 'cooldown' | 'hourly_limit' | 'unavailable'; retryAfterSeconds?: number };

/** Emails a fresh code to the account's address, within the limits above. */
export async function issueEmailVerification(userId: string): Promise<IssueResult> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, name: true, status: true, emailVerifiedAt: true } });
  if (!user || user.status !== 'ACTIVE' || isDeletedAccount(user)) return { sent: false, reason: 'unavailable' };
  if (user.emailVerifiedAt) return { sent: false, reason: 'already_verified' };

  const now = Date.now();
  const latest = await prisma.emailVerificationCode.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } });
  if (latest && latest.createdAt.getTime() > now - RESEND_COOLDOWN_MS) {
    return { sent: false, reason: 'cooldown', retryAfterSeconds: Math.ceil((latest.createdAt.getTime() + RESEND_COOLDOWN_MS - now) / 1000) };
  }
  const lastHour = await prisma.emailVerificationCode.count({ where: { userId, createdAt: { gt: new Date(now - 60 * 60 * 1000) } } });
  if (lastHour >= VERIFY_REQUESTS_PER_HOUR) return { sent: false, reason: 'hourly_limit' };

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await prisma.$transaction([
    prisma.emailVerificationCode.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.emailVerificationCode.create({
      data: { userId, codeHash: codeHashFor(userId, code), expiresAt: new Date(now + VERIFY_TTL_MINUTES * 60 * 1000) },
    }),
  ]);
  await sendEmail(emailVerificationEmail({ to: user.email, name: user.name, code, expiresInMinutes: VERIFY_TTL_MINUTES }));
  return { sent: true };
}

export type ConfirmResult = { ok: true; verifiedAt: Date } | { ok: false; reason: 'invalid' | 'expired' | 'locked' };

/** Checks a typed code against the latest unused one; on a match the address is marked verified. */
export async function confirmEmailVerification(userId: string, code: string): Promise<ConfirmResult> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { emailVerifiedAt: true } });
  if (user?.emailVerifiedAt) return { ok: true, verifiedAt: user.emailVerifiedAt };

  const record = await prisma.emailVerificationCode.findFirst({ where: { userId, usedAt: null }, orderBy: { createdAt: 'desc' } });
  if (!record) {
    // Keep saying "too many tries" for a locked code until a new one is asked for.
    const latest = await prisma.emailVerificationCode.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } });
    return { ok: false, reason: latest && latest.attempts >= MAX_VERIFY_ATTEMPTS && latest.expiresAt.getTime() > Date.now() ? 'locked' : 'invalid' };
  }
  if (record.expiresAt.getTime() < Date.now()) return { ok: false, reason: 'expired' };

  const taken = await prisma.emailVerificationCode.updateMany({
    where: { id: record.id, usedAt: null, attempts: { lt: MAX_VERIFY_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (taken.count !== 1) return { ok: false, reason: 'locked' };

  const given = Buffer.from(codeHashFor(userId, code.replace(/\s/g, '')));
  const stored = Buffer.from(record.codeHash);
  if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) {
    const retired = await prisma.emailVerificationCode.updateMany({
      where: { id: record.id, usedAt: null, attempts: { gte: MAX_VERIFY_ATTEMPTS } },
      data: { usedAt: new Date() },
    });
    return { ok: false, reason: retired.count > 0 ? 'locked' : 'invalid' };
  }

  const consumed = await prisma.emailVerificationCode.updateMany({ where: { id: record.id, usedAt: null }, data: { usedAt: new Date() } });
  if (consumed.count === 0) return { ok: false, reason: 'invalid' };
  const verifiedAt = new Date();
  await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: verifiedAt } });
  return { ok: true, verifiedAt };
}
