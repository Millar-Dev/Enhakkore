import type { Request, RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../env';

/**
 * Rate limits keyed by who is asking rather than only where from (change A6).
 *
 * Mobile networks in Tanzania, Kenya and elsewhere put many phones behind one
 * shared address (carrier-grade NAT). Counting per address would throttle all
 * of those members together, so signed-in requests count against the member's
 * own budget, and visitors still count per address.
 *
 * Abuse protection stays in place:
 * - a cheap per-address backstop runs before any token is checked, so a flood
 *   (including fake tokens) is stopped without touching the database;
 * - sign-in style endpoints count per address *and* account, plus an overall
 *   per-address ceiling against password guessing across many accounts;
 * - creating and joining groups count per member.
 */

const MINUTE = 60_000;

/** `u:<id>` for a signed-in member, `ip:<address>` otherwise. */
export function memberOrIpKey(req: Request): string {
  return req.auth ? `u:${req.auth.id}` : `ip:${req.ip ?? 'unknown'}`;
}

function message(text: string) {
  return { error: { code: 'rate_limited', message: text } };
}

/** Public read-only pages are fetched by the website's own servers for every visitor. */
const skipPublicReads = (req: Request) => req.method === 'GET' && req.path.startsWith('/api/public/');

/** Runs before authentication. Generous: room for many members sharing one carrier address. */
export function addressBackstop(limit = 3000): RequestHandler {
  return rateLimit({
    windowMs: MINUTE,
    limit,
    standardHeaders: false,
    legacyHeaders: false,
    skip: skipPublicReads,
    message: message('Too many requests from this network. Try again in a minute.'),
  });
}

/** Runs after authentication: each member has their own budget; visitors share their address's. */
export function perMemberLimiter(memberLimit = 300, visitorLimit = 300): RequestHandler {
  return rateLimit({
    windowMs: MINUTE,
    limit: (req) => (req.auth ? memberLimit : visitorLimit),
    keyGenerator: memberOrIpKey,
    standardHeaders: true,
    legacyHeaders: false,
    skip: skipPublicReads,
    message: message('Slow down a moment and try again.'),
  });
}

/**
 * Sign-in, sign-up, password and two-step endpoints. Counted per address and
 * account (or per member once signed in), so one person's mistakes never lock
 * out the neighbours on their network, while guessing one account stays slow.
 */
export function credentialLimiter(limit = env.isProduction ? 20 : 400): RequestHandler {
  return rateLimit({
    windowMs: 15 * MINUTE,
    limit,
    keyGenerator: (req) => {
      if (req.auth) return `u:${req.auth.id}`;
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 200) : '';
      return `ip:${req.ip ?? 'unknown'}|${email}`;
    },
    standardHeaders: true,
    legacyHeaders: false,
    message: message('Too many attempts. Try again in a few minutes.'),
  });
}

/** Ceiling on credential attempts from one address across all accounts (credential stuffing). */
export function credentialAddressCeiling(limit = env.isProduction ? 300 : 4000): RequestHandler {
  return rateLimit({
    windowMs: 15 * MINUTE,
    limit,
    standardHeaders: false,
    legacyHeaders: false,
    message: message('Too many sign-in attempts from this network. Try again in a few minutes.'),
  });
}

/** Per-member limit for a single action (creating groups, joining with a password…). */
export function actionLimiter(windowMs: number, limit: number, text: string): RequestHandler {
  return rateLimit({ windowMs, limit, keyGenerator: memberOrIpKey, standardHeaders: true, legacyHeaders: false, message: message(text) });
}
