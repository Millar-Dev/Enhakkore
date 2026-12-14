import type { NextFunction, Request, Response } from 'express';
import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { hasPermission, type Role } from '@enhakkore/shared';
import { env } from '../env';
import { ApiError } from '../lib/http';
import { parseList } from '../lib/json';
import { prisma } from '../lib/prisma';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: string;
  organizerId: string | null;
  /** The session this request belongs to. */
  sessionId: string;
  /** Control-centre permissions: `*` for the owner, the assigned role's for staff, none for members. */
  permissions: string[];
  /** ALL, or OWN for partner roles limited to their assigned listings. */
  scope: 'ALL' | 'OWN';
  adminRoleName: string | null;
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

export function signToken(userId: string, role: Role, sessionId: string, lifetimeMs?: number): string {
  return jwt.sign({ sub: userId, role, sid: sessionId } satisfies TokenPayload, env.jwtSecret, {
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
 */
export async function issueSession(
  user: { id: string; role: string },
  req?: Pick<Request, 'ip' | 'headers'>,
  options: { remember?: boolean } = {},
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
  return signToken(user.id, user.role as Role, session.id, lifetime);
}

/**
 * True when a session token predates the account's last password change.
 *
 * `iat` is whole seconds, so the change time is floored to match: a token
 * issued in the same second as the change (the new session handed back by a
 * reset) stays valid.
 */
export function isTokenStale(iat: number | undefined, passwordChangedAt: Date | null): boolean {
  if (!passwordChangedAt) return false;
  if (typeof iat !== 'number') return true;
  return iat < Math.floor(passwordChangedAt.getTime() / 1000);
}

/** `lastSeenAt` is written at most this often, so reads stay cheap. */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

/** Verifies a bearer token against the live session, account and password records. Shared with the realtime handshake. */
export async function resolveUser(token: string): Promise<AuthUser | null> {
  let payload: TokenPayload;
  try {
    payload = jwt.verify(token, env.jwtSecret) as TokenPayload;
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
      user: {
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          status: true,
          passwordChangedAt: true,
          organizer: { select: { id: true } },
          adminRole: { select: { name: true, permissions: true, scope: true } },
          extraRoles: { select: { role: { select: { name: true, permissions: true, scope: true } } } },
        },
      },
    },
  });

  if (!session || session.userId !== payload.sub) return null;
  if (session.revokedAt || session.expiresAt.getTime() < Date.now()) return null;
  const user = session.user;
  if (isTokenStale(payload.iat, user.passwordChangedAt)) return null;

  if (Date.now() - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    void prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
  }

  const role = user.role as Role;
  // A staff member may hold several roles: permissions are the union, and the
  // OWN scope applies only when every role they hold is limited to their own listings.
  const staffRoles = role === 'STAFF' ? [user.adminRole, ...user.extraRoles.map((item) => item.role)].filter((item): item is NonNullable<typeof item> => !!item) : [];
  const permissions = role === 'ADMIN' ? ['*'] : [...new Set(staffRoles.flatMap((item) => parseList(item.permissions)))];

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role,
    status: user.status,
    organizerId: user.organizer?.id ?? null,
    sessionId: session.id,
    permissions,
    scope: staffRoles.length > 0 && staffRoles.every((item) => item.scope === 'OWN') ? 'OWN' : 'ALL',
    adminRoleName: role === 'ADMIN' ? 'Owner' : staffRoles.map((item) => item.name).join(', ') || null,
  };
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

/** The owner only. */
export const requireAdmin = requireRole('ADMIN');

/** Anyone who works in the control centre: the owner, or staff with a role. */
export function requireStaff(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) return next(ApiError.unauthorized());
  if (req.auth.role !== 'ADMIN' && !(req.auth.role === 'STAFF' && req.auth.permissions.length > 0)) {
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
  if (!hasPermission(req.auth.permissions, permission)) {
    throw ApiError.forbidden(`You do not have permission for this (${permission}). Ask the owner to change your role.`);
  }
}

export function can(req: Request, permission: string): boolean {
  return !!req.auth && hasPermission(req.auth.permissions, permission);
}

/* --------------------------- Recent re-authentication --------------------------- */

/**
 * Sensitive changes (roles, permissions, team membership, password links,
 * resetting someone's two-factor, suspending a team account) need proof that
 * the person at the keyboard signed in recently (audit L-3). Either:
 *  - this session was opened by a full sign-in (password, plus the
 *    authenticator code when two-factor is on) within REAUTH_WINDOW_MS, or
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
  const session = await prisma.session.findUnique({ where: { id: req.auth.sessionId }, select: { createdAt: true } });
  if (session && Date.now() - session.createdAt.getTime() <= REAUTH_WINDOW_MS) return;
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

type TargetAccount = {
  id: string;
  role: string;
  adminRole?: { permissions: string } | null;
  extraRoles?: { role: { permissions: string } }[];
};

/** The control-centre permissions an account holds (owner: `*`). */
export function permissionsOf(target: TargetAccount): string[] {
  if (target.role === 'ADMIN') return ['*'];
  if (target.role !== 'STAFF') return [];
  const lists = [target.adminRole?.permissions, ...(target.extraRoles ?? []).map((item) => item.role.permissions)].filter((item): item is string => !!item);
  return [...new Set(lists.flatMap((item) => parseList(item)))];
}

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

/** Refuses a change that would leave no active, real owner account. */
export async function assertNotLastAdmin(targetId: string): Promise<void> {
  const others = await prisma.user.count({ where: { role: 'ADMIN', status: 'ACTIVE', isDemo: false, id: { not: targetId } } });
  if (others === 0) throw ApiError.unprocessable('This is the last owner account. Add another owner before changing it.', 'last_admin');
}
