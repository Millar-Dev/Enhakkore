import { usernameProblem } from '../services/usernames';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { PASSWORD_COST, hashPassword, needsRehash } from '../lib/passwords';
import { z } from 'zod';
import { dobProblem } from '../services/dobCorrection';
import { ADULT_AGE, DEFAULT_COMMISSION_RATE, LEGAL_VERSION, MINIMUM_AGE, ageFrom } from '@enhakkore/shared';
import { credentialAddressCeiling, credentialLimiter as perAccountCredentialLimiter } from '../middleware/rateLimits';
import { ApiError, route } from '../lib/http';
import { uniqueSlug } from '../lib/ids';
import { prisma } from '../lib/prisma';
import { isDeletedAccount } from '../services/deletedAccounts';
import jwt from 'jsonwebtoken';
import { REMEMBERED_SESSION_MS, issueSession, requireAuth, requireRecentAuth, sessionLifetimeMs, signReauthToken } from '../middleware/auth';
import { sendSecurityNotice } from '../services/securityNotices';
import { recordLogin, sessionPayload } from '../services/sessions';
import { checkLogin, clearLoginFailures, loginThrottleKey, recordLoginFailure } from '../services/loginThrottle';
import { disconnectSession, disconnectUser, revalidateUserSockets } from '../realtime/socket';
import { audit } from '../services/audit';
import { consumeTotp, decryptSecret, encryptSecret, generateSecret, otpauthUrl } from '../lib/totp';
import { timingSafeEqual, createHash, randomBytes } from 'node:crypto';
import { toOrganizerSummary, toPublicUser } from '../serializers';
import { env } from '../env';
import { MAX_VERIFY_ATTEMPTS, VERIFY_TTL_MINUTES, confirmEmailVerification, issueEmailVerification } from '../services/emailVerification';
import {
  RESET_TTL_MINUTES,
  checkPasswordReset,
  completePasswordReset,
  issuePasswordReset,
  recordPasswordChange,
  completePasswordResetWithCode,
} from '../services/passwordReset';

export const authRouter = Router();

// Credential endpoints are the obvious brute-force target, so they get a
// tighter budget than the rest of the API: per address and account (see
// middleware/rateLimits), with an overall ceiling per address.
const credentialLimiter = [credentialAddressCeiling(), perAccountCredentialLimiter()];

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Tell us your name.').max(80),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  password: z.string().min(8, 'Use at least 8 characters.').max(200),
  accountType: z.enum(['TRAVELER', 'ORGANIZER']).default('TRAVELER'),
  country: z.string().trim().max(80).optional(),
  city: z.string().trim().max(80).optional(),
  /** Public handle shown instead of a phone number or email. */
  username: z.string().trim().toLowerCase().max(20).optional(),
  phone: z.string().trim().max(40).optional(),
  /** Required when accountType is ORGANIZER. */
  companyName: z.string().trim().min(2).max(120).optional(),
  acceptedTerms: z.literal(true, { errorMap: () => ({ message: 'Please accept the terms to create an account.' }) }),
  /** YYYY-MM-DD. Used only for age-appropriate protections; never shown to other members. */
  dateOfBirth: z
    .string({ required_error: 'Enter your date of birth.' })
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter your date of birth.')
    // Same rules as every other date-of-birth entry point (services/dobCorrection.ts dobProblem):
    // a real calendar date, 13 or over, and under 100.
    .superRefine((value, ctx) => {
      const problem = dobProblem(value);
      if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem.startsWith('Enhakkore is for') ? `You need to be at least ${MINIMUM_AGE} to create an Enhakkore account.` : problem });
    }),
});

authRouter.post(
  '/register',
  credentialLimiter,
  route(async (req, res) => {
    const input = registerSchema.parse(req.body);

    // The third-party operator marketplace is a later phase. Until it is
    // switched on, every new account is a member account.
    if (input.accountType === 'ORGANIZER' && process.env.ENABLE_MARKETPLACE !== 'true') {
      throw ApiError.forbidden('Operator accounts are not open yet. Contact Enhakkore on WhatsApp to work with us.');
    }
    if (input.accountType === 'ORGANIZER' && !input.companyName) {
      throw ApiError.badRequest('Enter your company or operating name.');
    }

    const existing = await prisma.user.findUnique({ where: { email: input.email } });
    if (existing) {
      throw ApiError.conflict('An account with that email already exists.', 'email_taken');
    }
    if (input.username) {
      const problem = await usernameProblem(input.username);
      if (problem) throw ApiError.conflict(problem, 'username_unavailable');
    }

    const passwordHash = await hashPassword(input.password);

    const user = await prisma.user.create({
      data: {
        termsVersion: LEGAL_VERSION,
        termsAcceptedAt: new Date(),
        dateOfBirth: new Date(`${input.dateOfBirth}T00:00:00Z`),
        // Under-18s start with a profile that does not appear in member discovery.
        // New accounts under 18 start private (under-16s and 16–17s alike). The age category split stays at 16.
        ...((ageFrom(input.dateOfBirth) ?? 0) < ADULT_AGE ? { profileVisibility: 'HIDDEN' } : {}),
        name: input.name,
        email: input.email,
        passwordHash,
        role: input.accountType,
        country: input.country ?? null,
        city: input.city ?? null,
        username: input.username || null,
        phone: input.phone ?? null,
        ...(input.accountType === 'ORGANIZER'
          ? {
              organizer: {
                create: {
                  companyName: input.companyName!,
                  slug: uniqueSlug(input.companyName!),
                  country: input.country ?? null,
                  // New operators start unverified. No badge, no publishing
                  // until an admin reviews their submission.
                  verificationStatus: 'UNSUBMITTED',
                  commissionRate: DEFAULT_COMMISSION_RATE,
                },
              },
            }
          : {}),
      },
      include: { organizer: true },
    });

    // Email verification: the code goes out in the background, so a slow or missing email
    // service never holds up the sign-up. The member can ask for another from their account.
    void issueEmailVerification(user.id).catch((error) =>
      console.error('[auth] verification email failed:', error instanceof Error ? error.message : 'error'),
    );

    res.status(201).json({
      token: await issueSession(user, req, { remember: true, fullAuth: true }),
      user: toPublicUser(user),
      organizer: user.organizer ? toOrganizerSummary(user.organizer) : null,
    });
  }),
);

/**
 * A real bcrypt hash of a random secret, made once at start-up with the same
 * cost as stored passwords. Comparing an unknown email's password against it
 * takes as long as a real account's check, so response time does not reveal
 * which emails are registered (audit L-1). Nothing can match it.
 */
export const DUMMY_PASSWORD_HASH = bcrypt.hashSync(randomBytes(32).toString('hex'), PASSWORD_COST);

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  password: z.string().min(1, 'Enter your password.'),
  /** The 6-digit code from an authenticator app, for accounts with two-factor sign-in on. */
  code: z.string().trim().max(10).optional(),
  /** "Keep me signed in" (on by default): a long session for members on their own device. */
  remember: z.boolean().default(true),
});

authRouter.post(
  '/login',
  credentialLimiter,
  route(async (req, res) => {
    const input = loginSchema.parse(req.body);

    const user = await prisma.user.findUnique({
      where: { email: input.email },
      include: { organizer: true },
    });

    // Two-layer per-account throttle (services/loginThrottle.ts): per account and
    // source (IP, IPv6 /64), and per account across sources for addresses that
    // have not signed in to it before. Varying the IP cannot reset the account's
    // budget, and one attacker's address cannot lock the holder out of the
    // networks they normally use. Checked before the expensive password hash, and
    // the same way for registered and unknown emails so it reveals nothing.
    const throttleKey = loginThrottleKey(input.email);
    const gate = await checkLogin(throttleKey, req.ip, user?.id ?? null);
    if (!gate.allowed) {
      await recordLogin(req, input.email, null, false, 'rate_limited');
      if (gate.notify && user) void sendSecurityNotice(user.id, 'sign_in_attack');
      res.setHeader('Retry-After', String(gate.retryAfterSeconds));
      const wait = gate.retryAfterSeconds >= 90 ? `${Math.ceil(gate.retryAfterSeconds / 60)} minutes` : `${gate.retryAfterSeconds} seconds`;
      throw new ApiError(
        429,
        gate.layer === 1
          ? `Too many sign-in attempts for this account from this network. Try again in ${wait}, or reset your password.`
          : `Too many sign-in attempts for this account. Try again in ${wait} from here, sign in from a device or network you have used before, or reset your password.`,
        'rate_limited',
      );
    }
    try {
      /** Counts a failed guess; tells the holder (at most hourly) when it starts a distributed-attack hold. */
      const failed = () => {
        if (recordLoginFailure(throttleKey, req.ip).notify && user) void sendSecurityNotice(user.id, 'sign_in_attack');
      };

      // Same message and roughly the same work whether the email exists or not,
      // so the response cannot be used to enumerate accounts.
      const hash = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
      const valid = await bcrypt.compare(input.password, hash);

      if (!user || !valid) {
        failed();
        await recordLogin(req, input.email, user?.id ?? null, false, user ? 'bad_password' : 'unknown_account');
        throw ApiError.unauthorized('That email and password do not match.');
      }
      // The development seed's accounts share a published password. On the live
      // site they must never open a session, whatever is in the database.
      if (user.isDemo && env.isProduction && process.env.ALLOW_DEMO_LOGIN !== 'true') {
        await recordLogin(req, input.email, user.id, false, 'demo_account');
        throw ApiError.forbidden('Demonstration accounts are switched off on the live site.');
      }
      // A deleted account never signs in again, even if an older bug set its status back (B1).
      // Same answer as a wrong password: nothing is revealed about the account.
      if (isDeletedAccount(user)) {
        failed();
        await recordLogin(req, input.email, user.id, false, 'deleted_account');
        throw ApiError.unauthorized('That email and password do not match.');
      }
      if (user.status === 'SUSPENDED') {
        await recordLogin(req, input.email, user.id, false, 'suspended');
        throw ApiError.forbidden('This account is suspended. Contact Enhakkore on WhatsApp if you think this is a mistake.');
      }

      if (user.totpEnabled && user.totpSecret) {
        if (!input.code) {
          throw new ApiError(401, 'Enter the 6-digit code from your authenticator app.', 'two_factor_required');
        }
        const secret = decryptSecret(user.totpSecret);
        // consumeTotp also refuses a code that was already used (L-2).
        if (!secret || !(await consumeTotp(user.id, secret, input.code))) {
          // A wrong authenticator code is a guess too: count it against the account and source.
          failed();
          await recordLogin(req, input.email, user.id, false, 'bad_2fa_code');
          throw new ApiError(401, 'That code is not right. Check your authenticator app and try again.', 'two_factor_invalid');
        }
      }

      // A full, correct sign-in clears this source's failed-attempt budget (and the
      // account's, unless a distributed attack is being held back right now).
      clearLoginFailures(throttleKey, req.ip);
      // The session and the account details are independent: fetch them together.
      const [token, payload] = await Promise.all([issueSession(user, req, { remember: input.remember, fullAuth: true }), sessionPayload(user.id)]);
      res.json({ token, ...payload });
      // After answering: the sign-in record, and re-saving an older, slower password hash.
      void recordLogin(req, input.email, user.id, true, 'ok').catch(() => undefined);
      if (needsRehash(user.passwordHash)) {
        void hashPassword(input.password).then((passwordHash) => prisma.user.update({ where: { id: user.id }, data: { passwordHash } })).catch(() => undefined);
      }
    } finally {
      // The attempt is decided (failure recorded, or signed in): it no longer holds a place.
      gate.settle();
    }
  }),
);

authRouter.get(
  '/session',
  requireAuth,
  route(async (req, res) => {
    res.json(await sessionPayload(req.auth!.id));
  }),
);

const passwordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, 'Use at least 8 characters.').max(200),
  /** The authenticator code, required when two-factor sign-in is on. */
  code: z.string().trim().max(10).optional(),
});

/**
 * Change password while signed in. Every other session is signed out, so the
 * caller gets a fresh token back to stay signed in on this device.
 *
 * On a two-factor account the current authenticator code is required too
 * (consumed once, like sign-in), so the password alone never replaces every
 * session. The new session does not count as a recent full sign-in
 * (assertRecentAuth): sensitive changes still need POST /auth/reauth.
 * A missing or wrong code is a 403 (not 401): the session itself is fine,
 * and clients treat 401 as "signed out".
 */
authRouter.post(
  '/password',
  requireAuth,
  credentialLimiter,
  route(async (req, res) => {
    const input = passwordSchema.parse(req.body);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id } });

    if (!(await bcrypt.compare(input.currentPassword, user.passwordHash))) {
      throw ApiError.badRequest('Your current password is not correct.');
    }
    if (user.totpEnabled) {
      if (!input.code) throw new ApiError(403, 'Enter the 6-digit code from your authenticator app to change your password.', 'two_factor_required');
      const secret = user.totpSecret ? decryptSecret(user.totpSecret) : null;
      if (!secret || !(await consumeTotp(user.id, secret, input.code))) {
        await recordLogin(req, user.email, user.id, false, 'password_change_bad_2fa_code');
        throw new ApiError(403, 'That code is not right. Check your authenticator app and try again.', 'two_factor_invalid');
      }
    }

    const updated = await recordPasswordChange(user.id, input.newPassword);
    await revalidateUserSockets(user.id);
    res.json({ ok: true, token: await issueSession(updated, req) });
  }),
);

/* -------------------------------------------------------------------------- */
/* Forgot password                                                              */
/* -------------------------------------------------------------------------- */

// Separate budgets per route: requesting a link can send an email, so it is the
// tightest; checking and using a link get more room so a mistyped password does
// not lock someone out. Limits are relaxed only in local development.
function resetBudget(productionLimit: number) {
  // Per address and email (A6), so members sharing a mobile network do not lock each other out.
  return perAccountCredentialLimiter(env.isProduction ? productionLimit : productionLimit * 20);
}

const forgotLimiter = resetBudget(5);
const resetLimiter = resetBudget(15);

const forgotSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
});

/**
 * Always answers the same way, whether or not the address has an account, and
 * does the work without awaiting it — so neither the message nor the response
 * time tells a stranger who is registered.
 */
authRouter.post(
  '/forgot-password',
  forgotLimiter,
  route(async (req, res) => {
    const { email } = forgotSchema.parse(req.body);

    void issuePasswordReset(email).catch((error) =>
      console.error('[auth] password reset issue failed:', error instanceof Error ? error.message : error),
    );

    res.json({
      ok: true,
      message: `If an account exists for ${email}, we've sent a 6-digit code and a link to reset the password. It expires in ${RESET_TTL_MINUTES} minutes.`,
      // Site-wide, not about this address: when no email service is connected, nothing can arrive.
      emailConnected: env.email.provider === 'resend',
    });
  }),
);

const tokenSchema = z.object({ token: z.string().min(10).max(200) });

authRouter.post(
  '/reset-password/check',
  resetLimiter,
  route(async (req, res) => {
    const { token } = tokenSchema.parse(req.body);
    res.json(await checkPasswordReset(token));
  }),
);

/** The authenticator code, required to finish a reset on an account with two-factor sign-in on. */
const totpCodeField = z.string().trim().max(10).optional();

const resetSchema = z.object({
  token: z.string().min(10).max(200),
  password: z.string().min(8, 'Use at least 8 characters.').max(200),
  totpCode: totpCodeField,
});

/**
 * H-3: an email inbox alone must never get past two-factor sign-in. On a 2FA
 * account the reset is refused (nothing consumed, no session) until a current
 * authenticator code is given; the same codes and messages as sign-in.
 * Lost authenticator: team-assisted recovery (POST /cc/people/people/:id/two-factor/reset,
 * owner only), or OWNER_RECOVERY_TOKEN for the owner account.
 */
function secondFactorError(reason: string): ApiError | null {
  if (reason === 'two_factor_required') {
    return new ApiError(401, 'Enter the 6-digit code from your authenticator app to finish resetting your password.', 'two_factor_required');
  }
  if (reason === 'two_factor_invalid') {
    return new ApiError(401, 'That code is not right. Check your authenticator app and try again.', 'two_factor_invalid');
  }
  return null;
}

const RESET_FAILURE: Record<'invalid' | 'used' | 'expired', string> = {
  invalid: 'This reset link is not valid. Request a new one.',
  used: 'This reset link has already been used. Request a new one if you still need it.',
  expired: 'This reset link has expired. Request a new one — they last 30 minutes.',
};

/** Sets the new password and signs the user straight in on this device. */
authRouter.post(
  '/reset-password',
  resetLimiter,
  route(async (req, res) => {
    const input = resetSchema.parse(req.body);
    const result = await completePasswordReset(input.token, input.password, input.totpCode);

    if (!result.ok) {
      const twoFactor = secondFactorError(result.reason);
      if (twoFactor) throw twoFactor;
      const reason = result.reason as keyof typeof RESET_FAILURE;
      throw ApiError.unprocessable(RESET_FAILURE[reason], `reset_${reason}`);
    }
    await revalidateUserSockets(result.userId);

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: result.userId },
      include: { organizer: true },
    });

    res.json({
      token: await issueSession(user, req),
      user: toPublicUser(user),
      organizer: user.organizer ? toOrganizerSummary(user.organizer) : null,
    });
  }),
);

const codeResetSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from the email.'),
  password: z.string().min(8, 'Use at least 8 characters.').max(200),
  totpCode: totpCodeField,
});
const CODE_FAILURE: Record<'invalid' | 'expired' | 'locked', string> = {
  invalid: 'That code is not right. Check the latest email from Enhakkore and try again.',
  expired: 'This code has expired. Ask for a new one — codes last 30 minutes.',
  locked: 'Too many wrong codes. Ask for a new email.',
};

/** The same reset with the 6-digit code from the email; signs the member in on this device. */
authRouter.post(
  '/reset-password/code',
  resetLimiter,
  route(async (req, res) => {
    const input = codeResetSchema.parse(req.body);
    const result = await completePasswordResetWithCode(input.email, input.code, input.password, input.totpCode);
    if (!result.ok) {
      const twoFactor = secondFactorError(result.reason);
      if (twoFactor) throw twoFactor;
      const reason = result.reason as keyof typeof CODE_FAILURE;
      throw ApiError.unprocessable(CODE_FAILURE[reason], `reset_code_${reason}`);
    }
    await revalidateUserSockets(result.userId);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: result.userId }, include: { organizer: true } });
    res.json({ token: await issueSession(user, req, { remember: true }), user: toPublicUser(user), organizer: user.organizer ? toOrganizerSummary(user.organizer) : null });
  }),
);

/**
 * Email verification for the signed-in member. Send (or send again) a code to the account's
 * own address, then confirm it. Limits: one email a minute and 5 an hour per account, codes last
 * VERIFY_TTL_MINUTES, 5 wrong codes retire one (ask for a new email). Wrong guesses are also
 * limited per address and account by the credential limiter.
 */
authRouter.post(
  '/email/send-code',
  requireAuth,
  route(async (req, res) => {
    const result = await issueEmailVerification(req.auth!.id);
    if (result.sent) {
      res.json({ ok: true, expiresInMinutes: VERIFY_TTL_MINUTES, emailConnected: env.email.provider === 'resend' });
      return;
    }
    if (result.reason === 'already_verified') {
      res.json({ ok: true, alreadyVerified: true });
      return;
    }
    if (result.reason === 'cooldown') {
      throw new ApiError(429, `Wait ${result.retryAfterSeconds ?? 60} seconds before asking for another code.`, 'verify_cooldown');
    }
    if (result.reason === 'hourly_limit') {
      throw new ApiError(429, 'Too many codes asked for in the last hour. Try again later.', 'verify_hourly_limit');
    }
    throw ApiError.forbidden('This account cannot be verified.');
  }),
);

const VERIFY_FAILURE: Record<'invalid' | 'expired' | 'locked', string> = {
  invalid: 'That code is not right. Check the latest email from Enhakkore and try again.',
  expired: `This code has expired. Ask for a new one — codes last ${VERIFY_TTL_MINUTES} minutes.`,
  locked: `Too many wrong codes (${MAX_VERIFY_ATTEMPTS}). Ask for a new email.`,
};

authRouter.post(
  '/email/verify',
  requireAuth, // first, so the limiter below counts per account
  credentialLimiter,
  route(async (req, res) => {
    const { code } = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from the email.') }).parse(req.body);
    const result = await confirmEmailVerification(req.auth!.id, code);
    if (!result.ok) throw ApiError.unprocessable(VERIFY_FAILURE[result.reason], `verify_${result.reason}`);
    res.json({ ok: true, emailVerified: true, emailVerifiedAt: result.verifiedAt.toISOString() });
  }),
);

/** Signs this device out by revoking its session. */
authRouter.post(
  '/logout',
  requireAuth,
  route(async (req, res) => {
    await prisma.session.update({
      where: { id: req.auth!.sessionId },
      data: { revokedAt: new Date(), revokedBy: req.auth!.id },
    });
    await disconnectSession(req.auth!.sessionId);
    res.json({ ok: true });
  }),
);

/**
 * Renews a "keep me signed in" session, for the phone apps: a fresh token on a
 * new session row, and the old session is closed at the same moment, so one
 * token is never swapped for two. Only member sessions that were remembered can
 * be renewed — team accounts keep their short sessions, and someone who chose
 * not to stay signed in is not kept signed in. A suspended account, a revoked
 * session or a changed password already fails requireAuth before this runs.
 */
authRouter.post(
  '/session/renew',
  credentialLimiter,
  requireAuth,
  route(async (req, res) => {
    const viewer = req.auth!;
    if (viewer.role === 'ADMIN' || viewer.role === 'STAFF') {
      throw new ApiError(403, 'Team accounts sign in again instead of renewing.', 'renew_not_allowed');
    }
    const current = await prisma.session.findUnique({ where: { id: viewer.sessionId }, select: { createdAt: true, expiresAt: true } });
    if (!current) throw ApiError.unauthorized('Please sign in again.');
    const lifetime = current.expiresAt.getTime() - current.createdAt.getTime();
    const wasRemembered = lifetime > sessionLifetimeMs() + 60_000 || lifetime >= REMEMBERED_SESSION_MS - 60_000;
    if (!wasRemembered) {
      throw new ApiError(403, 'This session was not kept signed in. Please sign in again.', 'renew_not_allowed');
    }
    const token = await issueSession({ id: viewer.id, role: viewer.role }, req, { remember: true });
    await prisma.session.update({ where: { id: viewer.sessionId }, data: { revokedAt: new Date(), revokedBy: viewer.id } });
    await disconnectSession(viewer.sessionId);
    const payload = jwt.decode(token) as { exp?: number } | null;
    res.json({ token, expiresAt: payload?.exp ? new Date(payload.exp * 1000).toISOString() : null });
  }),
);

/* ------------------------- Step-up (re-authentication) ------------------------- */

/**
 * Confirms it is still the account holder before a sensitive change: the
 * password, and a fresh authenticator code when two-factor sign-in is on.
 * Returns a short-lived token for the `X-Reauth` header, bound to this account
 * and this session (see assertRecentAuth). Every attempt is recorded.
 */
authRouter.post(
  '/reauth',
  requireAuth,
  credentialLimiter,
  route(async (req, res) => {
    const input = z.object({ password: z.string().min(1, 'Enter your password.').max(200), code: z.string().trim().max(10).optional() }).parse(req.body);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id } });
    if (!(await bcrypt.compare(input.password, user.passwordHash))) {
      await recordLogin(req, user.email, user.id, false, 'reauth_bad_password');
      throw ApiError.badRequest('Your password is not correct.');
    }
    if (user.totpEnabled) {
      if (!input.code) throw new ApiError(401, 'Enter the 6-digit code from your authenticator app.', 'two_factor_required');
      const secret = user.totpSecret ? decryptSecret(user.totpSecret) : null;
      if (!secret || !(await consumeTotp(user.id, secret, input.code))) {
        await recordLogin(req, user.email, user.id, false, 'reauth_bad_2fa_code');
        throw new ApiError(401, 'That code is not right. Check your authenticator app and try again.', 'two_factor_invalid');
      }
    }
    const { token, expiresAt } = signReauthToken(user.id, req.auth!.sessionId);
    await audit(req, { action: 'security', entityType: 'users', entityId: user.id, summary: 'Confirmed their identity for a sensitive change', sensitive: true });
    res.json({ reauthToken: token, expiresAt: expiresAt.toISOString() });
  }),
);

/* ------------------------------ Two-factor sign-in ----------------------------- */

/*
 * Turning two-factor on changes who can sign in to the account, so setup and
 * enable need step-up (A6): a full sign-in in the last 10 minutes, or an
 * X-Reauth token from POST /auth/reauth (password, plus code when 2FA is on).
 * Without it, a stolen or renewed session could switch 2FA on, lock the holder
 * out (email reset needs the code) and keep its own access. Clients answer
 * `reauth_required` by asking for the password and retrying with X-Reauth.
 */

/** Starts setup: a new secret, shown once so it can be added to an authenticator app. */
authRouter.post(
  '/2fa/setup',
  requireAuth,
  credentialLimiter,
  requireRecentAuth,
  route(async (req, res) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id } });
    if (user.totpEnabled) throw ApiError.conflict('Two-factor sign-in is already on. Turn it off first to set up a new device.');
    const secret = generateSecret();
    await prisma.user.update({ where: { id: user.id }, data: { totpSecret: encryptSecret(secret), totpEnabled: false } });
    res.json({ secret, otpauthUrl: otpauthUrl(secret, user.email) });
  }),
);

/**
 * Turns two-factor on. Every other session is signed out (and its live
 * connections closed): whoever else held a session must now sign in with the
 * code. This device stays signed in. The holder is told by email and in-app.
 */
authRouter.post(
  '/2fa/enable',
  requireAuth,
  credentialLimiter,
  requireRecentAuth,
  route(async (req, res) => {
    const { code } = z.object({ code: z.string().trim().min(6).max(10) }).parse(req.body);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id } });
    const secret = user.totpSecret ? decryptSecret(user.totpSecret) : null;
    if (!secret) throw ApiError.badRequest('Start the setup again.');
    if (!(await consumeTotp(user.id, secret, code))) throw new ApiError(422, 'That code is not right.', 'validation_error', { code: 'That code is not right. Codes change every 30 seconds.' });
    const now = new Date();
    const [, revoked] = await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { totpEnabled: true } }),
      prisma.session.updateMany({ where: { userId: user.id, revokedAt: null, id: { not: req.auth!.sessionId } }, data: { revokedAt: now, revokedBy: user.id } }),
    ]);
    await revalidateUserSockets(user.id);
    await audit(req, { action: 'security', entityType: 'users', entityId: user.id, summary: `Turned on two-factor sign-in (signed out ${revoked.count} other session${revoked.count === 1 ? '' : 's'})`, sensitive: true });
    await sendSecurityNotice(user.id, 'two_factor_on', revoked.count);
    res.json({ enabled: true, signedOutOthers: revoked.count });
  }),
);

authRouter.post(
  '/2fa/disable',
  requireAuth,
  credentialLimiter,
  route(async (req, res) => {
    const input = z.object({ password: z.string().min(1), code: z.string().trim().min(6).max(10) }).parse(req.body);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id } });
    if (!(await bcrypt.compare(input.password, user.passwordHash))) throw ApiError.badRequest('Your password is not correct.');
    const secret = user.totpSecret ? decryptSecret(user.totpSecret) : null;
    if (user.totpEnabled && (!secret || !(await consumeTotp(user.id, secret, input.code)))) throw ApiError.badRequest('That code is not right.');
    await prisma.user.update({ where: { id: user.id }, data: { totpEnabled: false, totpSecret: null } });
    await audit(req, { action: 'security', entityType: 'users', entityId: user.id, summary: 'Turned off two-factor sign-in', sensitive: true });
    await sendSecurityNotice(user.id, 'two_factor_off');
    res.json({ enabled: false });
  }),
);

authRouter.get(
  '/2fa',
  requireAuth,
  route(async (req, res) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id }, select: { totpEnabled: true } });
    res.json({ enabled: user.totpEnabled });
  }),
);

/* --------------------------- One-time founder setup --------------------------- */

const SETUP_MARKER = 'setup.completed';
const setupToken = () => process.env.SETUP_TOKEN?.trim() ?? '';

/**
 * The founder's first Super Admin account is created once, through the hidden
 * page /admin/setup, using a long secret (SETUP_TOKEN) known only to whoever
 * controls the API's hosting settings. There is no default account and no
 * public admin registration. The setup is open only while: SETUP_TOKEN is set
 * (24+ characters), no real Super Admin exists, and it has never completed.
 * Once it completes it is closed for good, even if the token is left in place.
 */
async function setupOpen(): Promise<boolean> {
  if (setupToken().length < 24) return false;
  if (await prisma.platformSetting.findUnique({ where: { key: SETUP_MARKER } })) return false;
  return !(await prisma.user.findFirst({ where: { role: 'ADMIN', isDemo: false } }));
}

const sameSecret = (a: string, b: string) => {
  const hash = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(a), hash(b));
};

authRouter.get(
  '/setup/status',
  route(async (_req, res) => {
    res.json({ open: await setupOpen() });
  }),
);

const setupSchema = z.object({
  token: z.string().min(1, 'Enter the setup token.').max(500),
  name: z.string().trim().min(2, 'Your name, please.').max(80),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  password: z
    .string()
    .min(12, 'Use at least 12 characters.')
    .max(200)
    .refine((value) => /[A-Za-z]/.test(value) && /\d/.test(value), 'Use letters and numbers.'),
});

authRouter.post(
  '/setup',
  credentialLimiter,
  route(async (req, res) => {
    const input = setupSchema.parse(req.body);
    if (!(await setupOpen())) throw ApiError.forbidden('Setup is closed. Sign in at /admin/login.');
    if (!sameSecret(input.token, setupToken())) {
      await recordLogin(req, input.email, null, false, 'bad_setup_token');
      throw new ApiError(401, 'That setup token is not right.', 'bad_setup_token');
    }
    const passwordHash = await hashPassword(input.password);
    const existing = await prisma.user.findUnique({ where: { email: input.email } });
    const user = existing
      ? await prisma.user.update({ where: { id: existing.id }, data: { name: input.name, role: 'ADMIN', adminRoleId: null, isDemo: false, status: 'ACTIVE', passwordHash, passwordChangedAt: new Date(), termsVersion: LEGAL_VERSION, termsAcceptedAt: new Date() } })
      : await prisma.user.create({ data: { name: input.name, email: input.email, role: 'ADMIN', passwordHash, termsVersion: LEGAL_VERSION, termsAcceptedAt: new Date() } });
    await prisma.platformSetting.upsert({ where: { key: SETUP_MARKER }, create: { key: SETUP_MARKER, value: new Date().toISOString() }, update: {} });
    await audit(req, { action: 'security', entityType: 'users', entityId: user.id, summary: 'Founder Super Admin account created through the one-time setup', sensitive: true });
    await recordLogin(req, input.email, user.id, true, 'setup');
    const token = await issueSession(user, req, { fullAuth: true });
    res.status(201).json({ token, ...(await sessionPayload(user.id)) });
  }),
);

/* ------------------------------ Owner recovery ------------------------------ */

const recoveryToken = () => process.env.OWNER_RECOVERY_TOKEN?.trim() ?? '';

/**
 * Lost access to the Super Admin account (forgotten password or lost
 * authenticator) while email is not connected. Works only while the hosting
 * owner has set OWNER_RECOVERY_TOKEN (24+ characters) on the API — proving
 * control of the server, like the founder setup. It resets the password, can
 * switch two-factor off so it can be set up again, signs every session out,
 * and is written to the audit log. Remove the variable afterwards.
 */
authRouter.get(
  '/recover-owner/status',
  route(async (_req, res) => {
    res.json({ open: recoveryToken().length >= 24 });
  }),
);

authRouter.post(
  '/recover-owner',
  credentialLimiter,
  route(async (req, res) => {
    const input = z
      .object({
        token: z.string().min(1, 'Enter the recovery token.').max(500),
        email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
        password: setupSchema.shape.password,
        resetTwoFactor: z.boolean().default(false),
      })
      .parse(req.body);
    if (recoveryToken().length < 24) throw ApiError.forbidden('Recovery is not switched on for this server.');
    const owner = await prisma.user.findFirst({ where: { email: input.email, role: 'ADMIN' } });
    if (!sameSecret(input.token, recoveryToken()) || !owner) {
      await recordLogin(req, input.email, owner?.id ?? null, false, 'bad_recovery_token');
      throw new ApiError(401, 'That recovery token or email is not right.', 'bad_recovery_token');
    }
    const now = new Date();
    await prisma.user.update({
      where: { id: owner.id },
      data: {
        passwordHash: await hashPassword(input.password),
        passwordChangedAt: now,
        status: 'ACTIVE',
        ...(input.resetTwoFactor ? { totpEnabled: false, totpSecret: null } : {}),
      },
    });
    await prisma.session.updateMany({ where: { userId: owner.id, revokedAt: null }, data: { revokedAt: now, revokedBy: owner.id } });
    await disconnectUser(owner.id);
    await audit(req, {
      action: 'security',
      entityType: 'users',
      entityId: owner.id,
      summary: `Super Admin access recovered with the server recovery token${input.resetTwoFactor ? ' (two-factor reset)' : ''}`,
      sensitive: true,
    });
    await recordLogin(req, input.email, owner.id, true, 'owner_recovery');
    res.json({ ok: true });
  }),
);
