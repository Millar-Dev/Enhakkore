import crypto from 'node:crypto';
import { hashPassword } from '../lib/passwords';
import { env } from '../env';
import { prisma } from '../lib/prisma';
import { sendEmail } from './email';
import { passwordChangedEmail, passwordResetEmail } from './email/templates';
import { consumeTotp, decryptSecret } from '../lib/totp';
import { ApiError } from '../lib/http';
import { DELETION_IS_FINAL, isDeletedAccount } from './deletedAccounts';

/**
 * Password reset.
 *
 * The rules, and why:
 * - The link carries 32 random bytes. Only their SHA-256 hash is stored, so the
 *   database alone cannot be used to reset anyone's password.
 * - Links expire after 30 minutes and work once. Issuing a new link retires any
 *   earlier unused ones, so only the most recent email ever works.
 * - At most one email per account per minute, so the form cannot be used to
 *   flood someone's inbox.
 * - At most RESET_REQUESTS_PER_HOUR emails per account per hour, whatever
 *   address or network the requests come from (audit M-14).
 * - The 6-digit code allows MAX_CODE_ATTEMPTS guesses. Each guess is counted
 *   with one atomic conditional update BEFORE the comparison, so parallel
 *   guesses cannot slip past the limit (audit M-14).
 * - Accounts with two-factor sign-in on must also give a current authenticator
 *   code: an email inbox alone never resets the password or opens a session
 *   (audit H-3). Wrong authenticator codes count against the same attempt limit.
 *   Someone who lost their authenticator goes through team-assisted recovery
 *   (see docs in routes/cc/people.ts, POST /people/:id/two-factor/reset).
 * - Completing a reset stamps `passwordChangedAt`, which invalidates every
 *   session issued before it (see isTokenStale), revokes every existing
 *   Session row outright, and emails the owner.
 */

export const RESET_TTL_MINUTES = 30;
const RESEND_COOLDOWN_MS = 60 * 1000;
/** Reset emails per account per rolling hour (per-account limit, independent of IP). */
export const RESET_REQUESTS_PER_HOUR = 5;

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Starts a reset for an email address, if an eligible account exists.
 *
 * Deliberately returns nothing: the route responds identically whether or not
 * the account exists, and the caller does not await this, so response timing
 * does not reveal it either.
 */
export async function issuePasswordReset(email: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || user.status !== 'ACTIVE' || isDeletedAccount(user)) return;

  const recent = await prisma.passwordResetToken.findFirst({
    where: { userId: user.id, createdAt: { gt: new Date(Date.now() - RESEND_COOLDOWN_MS) } },
  });
  if (recent) return;
  // Per-account ceiling: emailed resets (those with a code) in the last hour.
  const lastHour = await prisma.passwordResetToken.count({
    where: { userId: user.id, codeHash: { not: null }, createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) } },
  });
  if (lastHour >= RESET_REQUESTS_PER_HOUR) return;

  const token = crypto.randomBytes(32).toString('base64url');
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

  await prisma.$transaction([
    // Retire every earlier unused link for this account.
    prisma.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    }),
    prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(token),
        codeHash: codeHashFor(user.id, code),
        expiresAt: new Date(Date.now() + RESET_TTL_MINUTES * 60 * 1000),
      },
    }),
  ]);

  await sendEmail(
    passwordResetEmail({
      to: user.email,
      name: user.name,
      code,
      link: `${env.appUrl}/reset-password?token=${encodeURIComponent(token)}`,
      expiresInMinutes: RESET_TTL_MINUTES,
    }),
  );
}

/** The code is bound to the account, so the same six digits mean nothing for anyone else. */
function codeHashFor(userId: string, code: string): string {
  return crypto.createHash('sha256').update(`${userId}:${code}`).digest('hex');
}

export const MAX_CODE_ATTEMPTS = 5;

export type SecondFactorFailure = 'two_factor_required' | 'two_factor_invalid';

/**
 * Atomically takes one attempt from a reset record, or reports that none are
 * left. The check and the increment are one conditional UPDATE, so twenty
 * parallel requests cannot all read "4 attempts used" and all go ahead.
 */
async function takeAttempt(recordId: string): Promise<boolean> {
  const taken = await prisma.passwordResetToken.updateMany({
    where: { id: recordId, usedAt: null, attempts: { lt: MAX_CODE_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  return taken.count === 1;
}

/** After a wrong guess: retire the record once the limit is reached. True if it is now locked. */
async function retireIfExhausted(recordId: string): Promise<boolean> {
  const retired = await prisma.passwordResetToken.updateMany({
    where: { id: recordId, usedAt: null, attempts: { gte: MAX_CODE_ATTEMPTS } },
    data: { usedAt: new Date() },
  });
  return retired.count > 0;
}

/**
 * The second factor for a reset. Accounts without two-factor sign-in pass.
 * With it on, a missing code is refused without using an attempt (the page
 * then asks for it); a given code takes an attempt first and is checked with
 * replay protection.
 */
async function checkSecondFactor(
  user: { id: string; totpEnabled: boolean; totpSecret: string | null },
  recordId: string,
  totpCode: string | undefined,
  attemptAlreadyTaken: boolean,
): Promise<'ok' | SecondFactorFailure | 'locked'> {
  if (!user.totpEnabled) return 'ok';
  if (!totpCode) return 'two_factor_required';
  if (!attemptAlreadyTaken && !(await takeAttempt(recordId))) return 'locked';
  const secret = user.totpSecret ? decryptSecret(user.totpSecret) : null;
  if (secret && (await consumeTotp(user.id, secret, totpCode))) return 'ok';
  return (await retireIfExhausted(recordId)) ? 'locked' : 'two_factor_invalid';
}

/**
 * Resets the password with the 6-digit code from the email instead of the link.
 * Only the most recent, unused, unexpired reset counts; five wrong codes retire
 * it (the member asks for a new email). The answer never says whether the
 * address has an account.
 */
export async function completePasswordResetWithCode(
  email: string,
  code: string,
  newPassword: string,
  totpCode?: string,
): Promise<{ ok: true; userId: string } | { ok: false; reason: 'invalid' | 'expired' | 'locked' | SecondFactorFailure }> {
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, email: true, status: true, totpEnabled: true, totpSecret: true } });
  if (!user || user.status !== 'ACTIVE' || isDeletedAccount(user)) return { ok: false, reason: 'invalid' };
  const record = await prisma.passwordResetToken.findFirst({ where: { userId: user.id, usedAt: null, codeHash: { not: null } }, orderBy: { createdAt: 'desc' } });
  if (!record) {
    // Keep saying "too many tries" for a code that was locked, until a new one is requested.
    const latest = await prisma.passwordResetToken.findFirst({ where: { userId: user.id, codeHash: { not: null } }, orderBy: { createdAt: 'desc' } });
    return { ok: false, reason: latest && latest.attempts >= MAX_CODE_ATTEMPTS && latest.expiresAt.getTime() > Date.now() ? 'locked' : 'invalid' };
  }
  if (record.expiresAt.getTime() < Date.now()) return { ok: false, reason: 'expired' };
  // Count the guess before comparing it (M-14).
  if (!(await takeAttempt(record.id))) return { ok: false, reason: 'locked' };
  const given = Buffer.from(codeHashFor(user.id, code.replace(/\s/g, '')));
  const stored = Buffer.from(record.codeHash!);
  if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) {
    return { ok: false, reason: (await retireIfExhausted(record.id)) ? 'locked' : 'invalid' };
  }
  const second = await checkSecondFactor(user, record.id, totpCode, true);
  if (second !== 'ok') return { ok: false, reason: second };
  const consumed = await prisma.passwordResetToken.updateMany({ where: { id: record.id, usedAt: null }, data: { usedAt: new Date() } });
  if (consumed.count === 0) return { ok: false, reason: 'invalid' };
  await recordPasswordChange(user.id, newPassword);
  return { ok: true, userId: user.id };
}

type Lookup =
  | { ok: true; tokenId: string; userId: string; user: { id: string; totpEnabled: boolean; totpSecret: string | null } }
  | { ok: false; reason: 'invalid' | 'used' | 'expired' };

async function lookup(token: string): Promise<Lookup> {
  if (!token || token.length > 200) return { ok: false, reason: 'invalid' };

  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { select: { id: true, email: true, status: true, totpEnabled: true, totpSecret: true } } },
  });

  // A deleted account never takes a new password, whatever its status says (B1).
  if (!record || record.user.status !== 'ACTIVE' || isDeletedAccount(record.user)) return { ok: false, reason: 'invalid' };
  if (record.usedAt) return { ok: false, reason: 'used' };
  if (record.expiresAt.getTime() < Date.now()) return { ok: false, reason: 'expired' };
  if (record.attempts >= MAX_CODE_ATTEMPTS) return { ok: false, reason: 'used' };
  return { ok: true, tokenId: record.id, userId: record.userId, user: record.user };
}

/** Lets the reset page say "this link has expired" before anyone types a password. */
export async function checkPasswordReset(token: string) {
  const result = await lookup(token);
  // Only someone holding a working link learns whether an authenticator code will be needed.
  return result.ok ? { valid: true as const, twoFactor: result.user.totpEnabled } : { valid: false as const, reason: result.reason };
}

/**
 * Sets the new password and consumes the link. Returns the user id on success.
 *
 * The consume step is a conditional update (`usedAt: null`), so two requests
 * racing with the same link cannot both succeed.
 */
export async function completePasswordReset(
  token: string,
  newPassword: string,
  totpCode?: string,
): Promise<{ ok: true; userId: string } | { ok: false; reason: 'invalid' | 'used' | 'expired' | SecondFactorFailure }> {
  const found = await lookup(token);
  if (!found.ok) return found;
  // Two-factor accounts: the link alone is not enough (H-3). Checked before anything is consumed.
  const second = await checkSecondFactor(found.user, found.tokenId, totpCode, false);
  if (second === 'locked') return { ok: false, reason: 'used' };
  if (second !== 'ok') return { ok: false, reason: second };

  const passwordHash = await hashPassword(newPassword);
  const now = new Date();

  const consumed = await prisma.passwordResetToken.updateMany({
    where: { id: found.tokenId, usedAt: null },
    data: { usedAt: now },
  });
  if (consumed.count === 0) return { ok: false, reason: 'used' };

  const [user] = await prisma.$transaction([
    prisma.user.update({ where: { id: found.userId }, data: { passwordHash, passwordChangedAt: now } }),
    revokeAllSessions(found.userId, now),
  ]);

  // Any other outstanding links for this account are now pointless.
  await prisma.passwordResetToken.updateMany({
    where: { userId: user.id, usedAt: null },
    data: { usedAt: now },
  });

  void sendEmail(
    passwordChangedEmail({ to: user.email, name: user.name, resetUrl: `${env.appUrl}/forgot-password` }),
  );

  return { ok: true, userId: user.id };
}

/**
 * Ends every existing session of the account. Done on each password change and
 * reset, so no earlier token survives it — including one issued in the same
 * whole second as the change, which a seconds-only staleness check alone
 * cannot tell apart (see isTokenStale). The caller issues the new session
 * afterwards.
 */
function revokeAllSessions(userId: string, at: Date) {
  return prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: at, revokedBy: userId } });
}

/** Used by the signed-in "change password" route and the code reset, which have the same effects. */
export async function recordPasswordChange(userId: string, newPassword: string) {
  const passwordHash = await hashPassword(newPassword);
  const now = new Date();
  const [user] = await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { passwordHash, passwordChangedAt: now } }),
    revokeAllSessions(userId, now),
  ]);
  await prisma.passwordResetToken.updateMany({
    where: { userId, usedAt: null },
    data: { usedAt: new Date() },
  });
  void sendEmail(
    passwordChangedEmail({ to: user.email, name: user.name, resetUrl: `${env.appUrl}/forgot-password` }),
  );
  return user;
}

/**
 * A one-time "set your password" link, created by the team instead of being
 * emailed (new staff invitations, or a member who cannot receive email while
 * no email provider is connected). Earlier unused links stop working.
 */
export async function createPasswordLink(userId: string, hours: number): Promise<{ link: string; expiresAt: Date }> {
  const holder = await prisma.user.findUnique({ where: { id: userId }, select: { status: true, email: true } });
  if (!holder || isDeletedAccount(holder)) throw ApiError.unprocessable(DELETION_IS_FINAL);
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);
  await prisma.$transaction([
    prisma.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.passwordResetToken.create({ data: { userId, tokenHash: hashToken(token), expiresAt } }),
  ]);
  return { link: `${env.appUrl}/reset-password?token=${encodeURIComponent(token)}`, expiresAt };
}
