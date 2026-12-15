/**
 * Which time zone a request should be read in.
 *
 *   saved zone (User.timeZone) → device zone from the X-Time-Zone header → Africa/Dar_es_Salaam
 *
 * The header is validated with the shared strict parser and ignored when it is
 * not a real IANA zone, so a client can never make the server use "+03:00",
 * "EAT" or anything arbitrary. A missing or invalid header keeps today's
 * Tanzanian behaviour.
 *
 * Responses whose body depends on the zone MUST call `zoneDependent(req, res)`
 * (or `useMemberZone`): it adds `Vary: X-Time-Zone`, so a browser or CDN never
 * serves one visitor's zone-dependent public response to another, and it gives
 * the zone to put in any in-memory cache key (`zoneCacheKey`).
 *
 * Phase 2 adds only this plumbing. Business rules still use their current
 * zones until Phase 3 switches them over.
 */
import type { Request, Response } from 'express';
import { DEFAULT_TIMEZONE, TIME_ZONE_HEADER, parseTimeZone } from '@enhakkore/shared';
import { prisma } from './prisma';

export type ZoneSource = 'account' | 'device' | 'default';

export interface MemberZone {
  timeZone: string;
  source: ZoneSource;
}

const cache = new WeakMap<Request, Promise<MemberZone>>();

/** The device zone the client sent, when it is a valid IANA zone; otherwise null. */
export function headerZone(req: Request): string | null {
  const raw = req.get(TIME_ZONE_HEADER);
  return raw ? parseTimeZone(raw) : null;
}

/** The zone and where it came from. Looked up once per request. */
export function memberZoneInfo(req: Request): Promise<MemberZone> {
  let pending = cache.get(req);
  if (!pending) {
    pending = (async (): Promise<MemberZone> => {
      if (req.auth) {
        const user = await prisma.user.findUnique({ where: { id: req.auth.id }, select: { timeZone: true } });
        const saved = parseTimeZone(user?.timeZone);
        if (saved) return { timeZone: saved, source: 'account' };
      }
      const device = headerZone(req);
      if (device) return { timeZone: device, source: 'device' };
      return { timeZone: DEFAULT_TIMEZONE, source: 'default' };
    })();
    cache.set(req, pending);
  }
  return pending;
}

/** saved zone → valid X-Time-Zone header → Africa/Dar_es_Salaam. */
export async function memberZone(req: Request): Promise<string> {
  return (await memberZoneInfo(req)).timeZone;
}

/** Marks the response as varying by the client's zone header. Call before sending. */
export function zoneDependent(res: Response): void {
  res.vary(TIME_ZONE_HEADER);
}

/** memberZone + zoneDependent: the zone for a response whose content depends on it. */
export async function useMemberZone(req: Request, res: Response): Promise<string> {
  zoneDependent(res);
  return memberZone(req);
}

/** An in-memory cache key that keeps different zones apart. */
export function zoneCacheKey(key: string, timeZone: string): string {
  return `${key}|tz=${timeZone}`;
}
