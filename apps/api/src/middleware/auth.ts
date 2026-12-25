import type { NextFunction, Request, Response } from 'express';
import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { hasPermission, rightsOfRoles, twoFactorModulesOf, type Role } from '@enhakkore/shared';
import { env } from '../env';
import { ApiError } from '../lib/http';
import { parseList } from '../lib/json';
import { prisma } from '../lib/prisma';
import { isDeletedAccount } from '../services/deletedAccounts';
import { retryOnConflict } from '../lib/txConflict';
import type { Prisma } from '@prisma/client';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: string;
  organizerId: string | null;
  /** The session this request belongs to. */
  sessionId: string;
  /** Control-centre permissions that cover everything in their sections: `*` for the owner, the assigned roles' for staff, none for members. */
  permissions: string[];
  /** Rights that reach only the person's own listings (from roles limited to them). See rightTo(). */
  ownPermissions: string[];
  /** OWN for a partner account: every role it holds is limited to its assigned listings. */
  scope: 'ALL' | 'OWN';
  adminRoleName: string | null;
  /**
   * When this session's holder last proved who they are with a full sign-in
   * (password, plus the authenticator code when two-factor is on), in ms.
   * Null for sessions minted any other way (password change, reset, renew).
   */
  authAt: number | null;
  /**
   * Protected areas (finance, donations, payments, settings, staff, security) whose
   * rights wait until this account switches two-step sign-in on (Repair 4 Part C, S-9).
   * Empty once it is on, or when the account holds none of them.
   */
  twoFactorHeld: string[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthUser;
    }
  }
}

interface TokenPayload {
  sub: string;
  role: Role;
  /** Session id. Every token names one, so it can be revoked. */
  sid: string;
  /** Issued-at, in whole seconds. Added by jsonwebtoken on sign. */
  iat?: number;
  /** Issued-at in milliseconds, so staleness can be judged more finely than `iat` allows. */
  iatMs?: number;
  /**
   * Set only on sessions opened by a full sign-in (password + authenticator
   * code when two-factor is on): when that happened, in ms. Sessions handed
   * out by a password change, a reset or a renewal never carry it, so they
   * never count as "recently authenticated" (see assertRecentAuth).
   */
  authAt?: number;
}

/** Session lifetime, matching the token's own expiry. */
export function sessionLifetimeMs(): number {
  const raw = env.jwtExpiresIn;
  const match = /^(\d+)\s*([smhd])?$/.exec(String(raw));
  if (!match) return 7 * 86400000;
  const n = Number(match[1]);
  const unit = { s: 1000, m: 60000, h: 3600000, d: 86400000 }[(match[2] ?? 's') as 's' | 'm' | 'h' | 'd'];
  return n * unit;
}

export function signToken(userId: string, role: Role, sessionId: string, lifetimeMs?: number, authAt?: number): string {
  const now = Date.now();
  const payload: TokenPayload = { sub: userId, role, sid: sessionId, iatMs: now, ...(authAt ? { authAt } : {}) };
  return jwt.sign(payload, env.jwtSecret, {
    expiresIn: lifetimeMs ? Math.floor(lifetimeMs / 1000) : env.jwtExpiresIn,
  } as jwt.SignOptions);
}

/**
 * "Keep me signed in": members stay signed in for 90 days on their own device
 * (closing the browser does not sign them out). Team accounts (ADMIN, STAFF)
 * always keep the standard, shorter session, because they reach the control centre.
 */
export const REMEMBERED_SESSION_MS = 90 * 86_400_000;
export function rememberedLifetime(role: string, remember: boolean): number | undefined {
  if (!remember || role === 'ADMIN' || role === 'STAFF') return undefined;
  return Math.max(REMEMBERED_SESSION_MS, sessionLifetimeMs());
}

/**
 * Starts a session and returns its token. Called on sign-in, sign-up and
 * password resets — never anywhere a token could be minted without a row.
 *
 * `fullAuth: true` only where the caller has just checked the password AND,
 * for a two-factor account, a fresh authenticator code (sign-in, sign-up,
 * founder setup). Such a session satisfies assertRecentAuth for
 * REAUTH_WINDOW_MS. Every other session (password change, reset, renewal)
 * must step up with POST /auth/reauth before a sensitive change.
 */
export async function issueSession(
  user: { id: string; role: string },
  req?: Pick<Request, 'ip' | 'headers'>,
  options: { remember?: boolean; fullAuth?: boolean } = {},
): Promise<string> {
  const lifetime = rememberedLifetime(user.role, !!options.remember) ?? sessionLifetimeMs();
  const session = await prisma.session.create({
    data: {
      userId: user.id,
      ip: req?.ip ?? null,
      userAgent: String(req?.headers?.['user-agent'] ?? '').slice(0, 300) || null,
      expiresAt: new Date(Date.now() + lifetime),
    },
  });
  return signToken(user.id, user.role as Role, session.id, lifetime, options.fullAuth ? session.createdAt.getTime() : undefined);
}

/**
 * True when a session token predates the account's last password change.
 *
 * Tokens signed by this version carry `iatMs` (milliseconds), and are judged at
 * millisecond precision: a token minted before the change, even in the same
 * second, is stale; the new session handed back by a reset (minted after the
 * change) is not. Older tokens only have jsonwebtoken's whole-second `iat`, so
 * the change time is floored to match and a token from the same second as the
 * change survives this check. That gap is closed elsewhere: every password
 * change and reset also revokes all of the account's existing Session rows
 * (services/passwordReset.ts), and a revoked session fails before this runs.
 */
export function isTokenStale(iat: number | undefined, passwordChangedAt: Date | null, iatMs?: number): boolean {
  if (!passwordChangedAt) return false;
  if (typeof iatMs === 'number' && Number.isFinite(iatMs)) {
    return iatMs < passwordChangedAt.getTime();
  }
  if (typeof iat !== 'number') return true;
  return iat < Math.floor(passwordChangedAt.getTime() / 1000);
}

/** `lastSeenAt` is written at most this often, so reads stay cheap. */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

/** Verifies a bearer token against the live session, account and password records. Shared with the realtime handshake. */
export async function resolveUser(token: string): Promise<AuthUser | null> {
  let payload: TokenPayload;
  try {
    payload = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] }) as TokenPayload;
  } catch {
    return null;
  }
  if (!payload.sid) return null;

  // The token carries a role claim, but permissions are always decided from the
  // live records — a suspended account, a revoked session or a changed role
  // takes effect on the very next request.
  const session = await prisma.session.findUnique({
    where: { id: payload.sid },
    select: {
      id: true,
      userId: true,
      revokedAt: true,
      expiresAt: true,
      lastSeenAt: true,
      user: { select: ACCOUNT_SELECT },
    },
  });

  if (!session || session.userId !== payload.sub) return null;
  if (session.revokedAt || session.expiresAt.getTime() < Date.now()) return null;
  const user = session.user;
  // A deleted account is never signed in, whatever its status says (B1).
  if (isDeletedAccount(user)) return null;
  if (isTokenStale(payload.iat, user.passwordChangedAt, payload.iatMs)) return null;

  if (Date.now() - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    void prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
  }

  return accountToAuthUser(user, session.id, typeof payload.authAt === 'number' && Number.isFinite(payload.authAt) ? payload.authAt : null);
}

const ACCOUNT_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  status: true,
  passwordChangedAt: true,
  totpEnabled: true,
  organizer: { select: { id: true } },
  adminRole: { select: { name: true, permissions: true, scope: true } },
  extraRoles: { select: { role: { select: { name: true, permissions: true, scope: true } } } },
} as const;

type AccountRow = Prisma.UserGetPayload<{ select: typeof ACCOUNT_SELECT }>;

function accountToAuthUser(user: AccountRow, sessionId: string, authAt: number | null): AuthUser {
  const role = user.role as Role;
  // A staff member may hold several roles. What a limited role (scope OWN) gives stays limited to
  // their own listings whatever else they hold: it is kept apart in `ownPermissions`, which no
  // ordinary permission check reads.
  const staffRoles = role === 'STAFF' ? [user.adminRole, ...user.extraRoles.map((item) => item.role)].filter((item): item is NonNullable<typeof item> => !!item) : [];
  const rights = role === 'ADMIN' ? { full: ['*'], own: [] } : rightsOfRoles(staffRoles.map((item) => ({ scope: item.scope, permissions: parseList(item.permissions) })));

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role,
    status: user.status,
    organizerId: user.organizer?.id ?? null,
    sessionId,
    permissions: rights.full,
    ownPermissions: rights.own,
    scope: staffRoles.length > 0 && staffRoles.every((item) => item.scope === 'OWN') ? 'OWN' : 'ALL',
    adminRoleName: role === 'ADMIN' ? 'Owner' : staffRoles.map((item) => item.name).join(', ') || null,
    authAt,
    // Read live with the account, so switching two-step sign-in on (or off) applies on the next request.
    twoFactorHeld: user.totpEnabled ? [] : twoFactorModulesOf([...rights.full, ...rights.own]),
  };
}

/**
 * The account's current rights, without a session: used only to check again, on a moderator's
 * approval, that the author of a held chat message may still post where they wrote it. Null for
 * a missing, deleted or inactive account.
 */
export async function authUserForAccount(userId: string): Promise<AuthUser | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: ACCOUNT_SELECT });
  if (!user || isDeletedAccount(user) || user.status !== 'ACTIVE') return null;
  return accountToAuthUser(user, '', null);
}

/* ------------------------- Two-step sign-in for protected areas ------------------------- */

export const TWO_FACTOR_SETUP_REQUIRED = 'two_factor_setup_required';
export const twoFactorSetupRequired = () => new ApiError(403, 'Set up two-step sign-in to open this area.', TWO_FACTOR_SETUP_REQUIRED);

/** Whether this permission sits in an area on hold until two-step sign-in is on. `*` means owner-only work. */
export function isHeldForTwoFactor(auth: Partial<Pick<AuthUser, 'twoFactorHeld'>> | undefined, permission: string): boolean {
  const held = auth?.twoFactorHeld ?? [];
  if (held.length === 0) return false;
  return permission === '*' || held.includes(permission.split('.')[0]!);
}

function extractToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

/** Attaches `req.auth` when a valid token is present, but never rejects. */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const token = extractToken(req);
  if (!token) return next();
  try {
    const user = await resolveUser(token);
    if (user && user.status === 'ACTIVE') req.auth = user;
    next();
  } catch (error) {
    next(error);
  }
}

/** Requires a signed-in, active account. */
export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) return next(ApiError.unauthorized());
  if (req.auth.status !== 'ACTIVE') {
    return next(ApiError.forbidden('This account is suspended.'));
  }
  next();
}

/** Requires one of the listed roles. Admins are never implicitly included. */
export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) return next(ApiError.unauthorized());
    if (!roles.includes(req.auth.role)) {
      return next(ApiError.forbidden('Your account type cannot access this area.'));
    }
    next();
  };
}

/**
 * Requires an organizer account with a linked organizer record. Verification is
 * checked separately — an unverified organizer can build drafts but cannot
 * publish, which is enforced at the route level.
 */
export function requireOrganizer(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) return next(ApiError.unauthorized());
  if (req.auth.role !== 'ORGANIZER' || !req.auth.organizerId) {
    return next(ApiError.forbidden('This area is for tour operators on Enhakkore.'));
  }
  next();
}

/** The owner only, with two-step sign-in on (owner-only work covers the team, roles and security). */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  requireRole('ADMIN')(req, res, (error?: unknown) => {
    if (error) return next(error);
    if (isHeldForTwoFactor(req.auth, '*')) return next(twoFactorSetupRequired());
    next();
  });
}

/** Holds any control-centre right, limited to their own listings or not. */
export const isTeamMember = (auth: Pick<AuthUser, 'permissions'> & { ownPermissions?: string[] }): boolean => auth.permissions.length + (auth.ownPermissions?.length ?? 0) > 0;

/** Anyone who works in the control centre: the owner, or staff with a role. */
export function requireStaff(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) return next(ApiError.unauthorized());
  if (req.auth.role !== 'ADMIN' && !(req.auth.role === 'STAFF' && isTeamMember(req.auth))) {
    return next(ApiError.forbidden('This area is for the Enhakkore team.'));
  }
  next();
}

/**
 * Requires a control-centre permission, e.g. `finance.view`. Checked on the
 * server for every request — the dashboard hiding a button is never the
 * protection.
 */
export function requirePermission(...wanted: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) return next(ApiError.unauthorized());
    if (wanted.some((permission) => isHeldForTwoFactor(req.auth, permission))) return next(twoFactorSetupRequired());
    const missing = wanted.find((permission) => !hasPermission(req.auth!.permissions, permission));
    if (missing) {
      return next(ApiError.forbidden(`You do not have permission for this (${missing}). Ask the owner to change your role.`));
    }
    next();
  };
}

/** Throws unless the viewer has the permission. For checks inside a handler. */
export function assertPermission(req: Request, permission: string): void {
  if (!req.auth) throw ApiError.unauthorized();
  if (isHeldForTwoFactor(req.auth, permission)) throw twoFactorSetupRequired();
  if (!hasPermission(req.auth.permissions, permission)) {
    throw ApiError.forbidden(`You do not have permission for this (${permission}). Ask the owner to change your role.`);
  }
}

export function can(req: Request, permission: string): boolean {
  return !!req.auth && !isHeldForTwoFactor(req.auth, permission) && hasPermission(req.auth.permissions, permission);
}

/* ---------------------------- Limited (own) rights ---------------------------- */

/**
 * `can`, `assertPermission` and `requirePermission` never count a right that
 * comes from a role limited to the person's own listings. A route that is safe
 * for partners asks here instead, and must then narrow what it touches to the
 * viewer's own listings whenever the answer is 'OWN'.
 */
export function rightTo(auth: Pick<AuthUser, 'permissions' | 'ownPermissions'> & Partial<Pick<AuthUser, 'twoFactorHeld'>> | undefined, permission: string): 'ALL' | 'OWN' | null {
  if (!auth) return null;
  if (isHeldForTwoFactor(auth, permission)) return null;
  if (hasPermission(auth.permissions, permission)) return 'ALL';
  return auth.ownPermissions.includes(permission) ? 'OWN' : null;
}

/** The right, or the usual refusal. */
export function assertRightTo(req: Request, permission: string): 'ALL' | 'OWN' {
  const right = rightTo(req.auth, permission);
  if (right) return right;
  assertPermission(req, permission);
  throw ApiError.forbidden();
}

/* --------------------------- Recent re-authentication --------------------------- */

/**
 * Sensitive changes (roles, permissions, team membership, password links,
 * resetting someone's two-factor, suspending a team account) need proof that
 * the person at the keyboard signed in recently (audit L-3). Either:
 *  - this session was opened by a full sign-in (password, plus the
 *    authenticator code when two-factor is on) within REAUTH_WINDOW_MS —
 *    marked by the signed `authAt` claim, which only the sign-in, sign-up and
 *    founder-setup routes set. A session from a password change, a reset or
 *    a renewal is new but carries no such claim, so it does not count
 *    (round-2 finding: changing the password with only the password must not
 *    stand in for the authenticator code), or
 *  - the request carries an `X-Reauth` step-up token from POST /auth/reauth
 *    (password, plus a fresh authenticator code when two-factor is on),
 *    bound to this account and this session, valid for REAUTH_WINDOW_MS.
 * The step-up token is signed with a key derived for this purpose only, so it
 * can never be used as a session token, and a session token is never accepted
 * as a step-up token.
 */
export const REAUTH_WINDOW_MS = 10 * 60 * 1000;

const reauthKey = () => createHash('sha256').update(`${env.jwtSecret}:reauth`).digest('hex');

interface ReauthPayload {
  sub: string;
  sid: string;
  typ: 'reauth';
}

export function signReauthToken(userId: string, sessionId: string): { token: string; expiresAt: Date } {
  const token = jwt.sign({ sub: userId, sid: sessionId, typ: 'reauth' } satisfies ReauthPayload, reauthKey(), {
    expiresIn: Math.floor(REAUTH_WINDOW_MS / 1000),
    algorithm: 'HS256',
  });
  return { token, expiresAt: new Date(Date.now() + REAUTH_WINDOW_MS) };
}

function validReauthHeader(req: Request): boolean {
  const raw = req.headers['x-reauth'];
  const token = Array.isArray(raw) ? raw[0] : raw;
  if (!token || !req.auth) return false;
  try {
    const payload = jwt.verify(token, reauthKey(), { algorithms: ['HS256'] }) as Partial<ReauthPayload>;
    return payload.typ === 'reauth' && payload.sub === req.auth.id && payload.sid === req.auth.sessionId;
  } catch {
    return false;
  }
}

/** Throws `reauth_required` (403) unless the viewer re-authenticated recently. */
export async function assertRecentAuth(req: Request): Promise<void> {
  if (!req.auth) throw ApiError.unauthorized();
  if (validReauthHeader(req)) return;
  const authAt = req.auth.authAt;
  if (authAt !== null && authAt <= Date.now() + 60_000 && Date.now() - authAt <= REAUTH_WINDOW_MS) {
    // The claim is stamped from the session row's creation time; the row is
    // re-checked too, so a token can only count for the session it names.
    const session = await prisma.session.findUnique({ where: { id: req.auth.sessionId }, select: { createdAt: true } });
    if (session && session.createdAt.getTime() === authAt) return;
  }
  throw new ApiError(
    403,
    'For your security, confirm it is you: sign in again (or confirm your password and authenticator code) and repeat this within 10 minutes.',
    'reauth_required',
  );
}

/** Route middleware form of assertRecentAuth. */
export function requireRecentAuth(req: Request, _res: Response, next: NextFunction) {
  assertRecentAuth(req).then(() => next(), next);
}

/* ------------------------- Acting on another account ------------------------- */

type RoleHolder = { adminRole?: { permissions: string; scope: string } | null; extraRoles?: { role: { permissions: string; scope: string } }[] };
type TargetAccount = RoleHolder & { id: string; role: string };

/** Every role an account holds, ready for rightsOfRoles. */
export const rolesOf = (user: RoleHolder) =>
  [user.adminRole, ...(user.extraRoles ?? []).map((item) => item.role)].filter((role): role is NonNullable<typeof role> => !!role).map((role) => ({ scope: role.scope, permissions: parseList(role.permissions) }));

/** The control-centre permissions an account holds (owner: `*`), limited ones included. */
export function permissionsOf(target: TargetAccount): string[] {
  if (target.role === 'ADMIN') return ['*'];
  if (target.role !== 'STAFF') return [];
  const rights = rightsOfRoles(rolesOf(target));
  return [...rights.full, ...rights.own];
}

/** Only the rights that cover everything in their sections, for checks on an account that is not the viewer. */
export const fullPermissionsOf = (target: RoleHolder & { role: string }): string[] =>
  target.role === 'ADMIN' ? ['*'] : target.role === 'STAFF' ? rightsOfRoles(rolesOf(target)).full : [];

/**
 * Hierarchy rule for team actions on another account (audit item 5):
 *  - nobody acts on their own account through these routes;
 *  - only the owner (ADMIN) acts on an ADMIN account;
 *  - a STAFF member may act on another STAFF account only when they strictly
 *    out-rank it: every permission the target holds is covered by the actor's,
 *    and the actor holds something the target does not. Equal or greater
 *    permissions are refused.
 * Members and organisers (no control-centre permissions) can be acted on by
 * anyone who has the route's own permission.
 */
export function assertCanActOn(req: Request, target: TargetAccount): void {
  const viewer = req.auth;
  if (!viewer) throw ApiError.unauthorized();
  if (target.id === viewer.id) throw ApiError.forbidden('You cannot do this to your own account.');
  if (viewer.role === 'ADMIN') return;
  if (target.role === 'ADMIN') throw ApiError.forbidden('Only the owner can do this to the owner account.');
  const theirs = permissionsOf(target);
  if (theirs.length === 0) return;
  const covered = theirs.every((permission) => hasPermission(viewer.permissions, permission));
  const more = viewer.permissions.some((permission) => !hasPermission(theirs, permission));
  if (!covered || !more) throw ApiError.forbidden('You cannot do this to a team member whose access is equal to or greater than yours.');
}

/**
 * Maker-checker for money (audit L-9): nobody on the team confirms, records a
 * payment on, refunds or verifies money on their own booking, registration or
 * donation. Another member of the team has to. Same answer as the receipt
 * self-approval refusal.
 */
export function assertNotOwnMoney(req: Request, ownerUserId: string | null | undefined, message = 'You cannot verify a payment on your own booking. Ask another member of the team.'): void {
  if (!req.auth) throw ApiError.unauthorized();
  if (ownerUserId && ownerUserId === req.auth.id) throw ApiError.forbidden(message);
}

/** Refuses a change that would leave no active, real owner account. Pass `db` to check inside a transaction. */
export async function assertNotLastAdmin(targetId: string, db: Prisma.TransactionClient = prisma): Promise<void> {
  const others = await db.user.count({ where: { role: 'ADMIN', status: 'ACTIVE', isDemo: false, id: { not: targetId } } });
  if (others === 0) throw ApiError.unprocessable('This is the last owner account. Add another owner before changing it.', 'last_admin');
}

/** The PlatformSetting row every change to a team account's status or role locks first. */
const ACCOUNT_LOCK_KEY = 'lock.team-accounts';

/**
 * Runs a change to another account's status or role so that it can never
 * leave the platform without an active, real owner, even when two owners act
 * on each other at the same moment (audit item 5, last-owner race).
 *
 * How: one transaction that first writes a shared lock row. On PostgreSQL the
 * row lock queues concurrent changes behind each other, and each statement
 * after it reads committed data, so the second change sees the first one's
 * result; on SQLite the first write takes the database's single writer lock,
 * with the same effect. Only then is the target re-read and the check made, so
 * the check and the update are atomic. A losing transaction that hits a
 * database-level conflict is retried, and then fails the check cleanly.
 *
 *  - `owner: 'protect'` (suspending or demoting someone who may be an owner):
 *    refused with 422 last_admin if the target is an active real owner and no
 *    other one exists.
 *  - `owner: 'refuse'` (routes that never act on the owner): refused with 403
 *    if the target is an owner by the time the lock is held.
 */
export async function changeAccountKeepingAnOwner<T>(
  targetId: string,
  owner: 'protect' | 'refuse',
  apply: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  // Make sure the lock row exists (outside the transaction: two first-ever
  // creations racing each other is harmless, the loser's insert just fails).
  await prisma.platformSetting
    .upsert({ where: { key: ACCOUNT_LOCK_KEY }, create: { key: ACCOUNT_LOCK_KEY, value: '0' }, update: {} })
    .catch(() => undefined);
  return retryOnConflict(() =>
    prisma.$transaction(
      async (tx) => {
        await tx.platformSetting.update({ where: { key: ACCOUNT_LOCK_KEY }, data: { value: String(Date.now()) } });
        const target = await tx.user.findUniqueOrThrow({ where: { id: targetId }, select: { id: true, role: true, status: true, isDemo: true } });
        if (target.role === 'ADMIN') {
          if (owner === 'refuse') throw ApiError.forbidden('The owner account cannot be changed here.');
          if (target.status === 'ACTIVE' && !target.isDemo) await assertNotLastAdmin(target.id, tx);
        }
        return apply(tx);
      },
      { maxWait: 10_000, timeout: 20_000 },
    ),
  );
}
