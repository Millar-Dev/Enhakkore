import { createHmac } from 'node:crypto';
import { env } from '../env';
import { notifyStaff } from './notifications';

/**
 * Location privacy for every "who is close to me" feature (Enhakkore Nearby,
 * gaming Nearby players and invitations, friends' distance bands).
 *
 * Threat: a member sends fake positions (stepping around a stationary target)
 * and watches matches open and close, or distance bands change, to work out
 * where the target is. The defences here:
 *
 *  - Positions are snapped to a coarse grid as soon as they arrive, and only
 *    the cell centre is ever stored or compared: about 500 m for 16+, about
 *    1.5 km for under-16s. Nothing finer than the cell exists on the server.
 *  - Distances are measured between cell centres, then shifted by a stable
 *    random offset per pair and per day (HMAC of the pair and the day), so the
 *    exact edge of a radius cannot be found by repeating the probe.
 *  - Client accuracy better than 50 m is not believed.
 *  - Movement is capped: a jump faster than the speed limit is rejected, the
 *    total distance moved in an hour is capped, positions stored per hour are
 *    capped, and accounts that keep "teleporting" are locked out of location
 *    updates for a day and reported to the safety team (no coordinates).
 *
 * The per-account movement history is kept in memory only (no coordinates
 * are persisted beyond the single snapped position each feature already keeps).
 */

export type PositionGroup = 'UNDER16' | 'SIXTEEN_PLUS' | 'UNKNOWN';

/** Grid cell size in metres. Unknown age gets the coarse grid too. */
export const CELL_M = { SIXTEEN_PLUS: 500, UNDER16: 1500, UNKNOWN: 1500 } as const;
/** Client accuracy values below this are treated as this. */
export const MIN_ACCURACY_M = 50;

export const MOVEMENT = {
  /** A single move faster than this between two updates less than an hour apart is rejected. */
  maxSpeedKmh: 300,
  /** Total distance moved (accepted updates) in a rolling hour. */
  maxKmPerHour: 150,
  /** Positions accepted per feature in a rolling hour. */
  maxUpdatesPerHour: 90,
  /** Rejected implausible moves within a day before the account is locked out. */
  flagsBeforeLockout: 3,
  lockoutMs: 24 * 3600_000,
};

const HOUR = 3600_000;
const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceM(aLat: number, aLng: number, bLat: number, bLng: number) {
  const dLat = rad(bLat - aLat);
  const dLng = rad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * The centre of the grid cell a position falls in. Rows are `cellM` tall; within
 * a row, columns are `cellM` wide at the row's centre latitude. Deterministic,
 * so two members in the same cell get exactly the same centre.
 */
export function snapToCell(lat: number, lng: number, cellM: number) {
  const dLat = cellM / 111_320;
  const row = Math.floor((lat + 90) / dLat);
  const centreLat = Math.min(90, Math.max(-90, -90 + (row + 0.5) * dLat));
  const dLng = cellM / (111_320 * Math.max(0.05, Math.cos(rad(centreLat))));
  const col = Math.floor((lng + 180) / dLng);
  let centreLng = -180 + (col + 0.5) * dLng;
  if (centreLng > 180) centreLng -= 360;
  // Rounded so float noise never makes two equal cells differ.
  return { lat: Math.round(centreLat * 1e6) / 1e6, lng: Math.round(centreLng * 1e6) / 1e6 };
}

export const snapFor = (lat: number, lng: number, group: PositionGroup) => snapToCell(lat, lng, CELL_M[group]);

export const clampAccuracy = (accuracy: number) => Math.max(MIN_ACCURACY_M, Math.round(accuracy));

const day = (at = new Date()) => at.toISOString().slice(0, 10);

/** A stable value in [0, 1) for this pair, purpose and day. Same for both members of the pair. */
function pairUnit(a: string, b: string, purpose: string, at = new Date()) {
  const [x, y] = a < b ? [a, b] : [b, a];
  const digest = createHmac('sha256', env.jwtSecret).update(`loc-noise:${purpose}:${x}:${y}:${day(at)}`).digest();
  return digest.readUInt32BE(0) / 2 ** 32;
}

/**
 * The distance two members are treated as being apart: between their cell
 * centres, shifted by a per-pair, per-day offset of up to half a cell either
 * way. Never shown; only compared with a radius or turned into a band.
 */
export function fuzzyDistanceM(a: { id: string; lat: number; lng: number }, b: { id: string; lat: number; lng: number }, cellM: number, purpose = 'nearby', at = new Date()) {
  const centres = distanceM(a.lat, a.lng, b.lat, b.lng);
  const offset = (pairUnit(a.id, b.id, purpose, at) - 0.5) * cellM;
  return Math.max(0, centres + offset);
}

/* -------------------------------------------------------- movement guard */

type Point = { lat: number; lng: number; at: number };
const history = new Map<string, Point[]>();
const flags = new Map<string, number[]>();
const lockedUntil = new Map<string, number>();

export type MoveCheck = { ok: true } | { ok: false; code: 'locked' | 'implausible' | 'too_far' | 'too_many'; reason: string };

const REJECTED = 'That location update looked wrong and was ignored.';

function recent(key: string, now: number) {
  const list = (history.get(key) ?? []).filter((p) => now - p.at < HOUR);
  history.set(key, list);
  return list;
}

async function flag(userId: string, now: number) {
  const list = (flags.get(userId) ?? []).filter((t) => now - t < MOVEMENT.lockoutMs);
  list.push(now);
  flags.set(userId, list);
  if (list.length >= MOVEMENT.flagsBeforeLockout && !(lockedUntil.get(userId)! > now)) {
    lockedUntil.set(userId, now + MOVEMENT.lockoutMs);
    // The safety team hears about it once per lockout; the notice holds no position.
    await notifyStaff('members.edit', {
      type: 'SYSTEM_ALERT',
      title: 'Location updates paused for an account',
      body: 'An account sent several impossible location jumps (possible location spoofing). Its location updates are paused for 24 hours.',
      link: '/admin/nearby',
      dedupeKey: `loc-lockout:${userId}:${day(new Date(now))}`,
    }).catch(() => undefined);
  }
}

/** True while the account is locked out of location updates. */
export function isLocationLocked(userId: string, now = Date.now()) {
  return (lockedUntil.get(userId) ?? 0) > now;
}

/**
 * Checks a new (already snapped) position for one feature before it is stored.
 * `previous` is the feature's stored position, with the time it was stored,
 * when there is one; otherwise the last accepted point in memory is used.
 */
export async function checkMove(userId: string, feature: string, next: { lat: number; lng: number }, previous: { lat: number; lng: number; at: Date } | null, opts: { maxSpeedKmh?: number; now?: Date } = {}): Promise<MoveCheck> {
  const now = (opts.now ?? new Date()).getTime();
  if (isLocationLocked(userId, now)) return { ok: false, code: 'locked', reason: 'Location updates are paused for your account. Contact support if you think this is a mistake.' };
  const key = `${feature}:${userId}`;
  const points = recent(key, now);
  if (points.length >= MOVEMENT.maxUpdatesPerHour) return { ok: false, code: 'too_many', reason: 'Too many location updates. Nearby will try again later.' };
  const last = previous ?? (points.length ? { lat: points[points.length - 1]!.lat, lng: points[points.length - 1]!.lng, at: new Date(points[points.length - 1]!.at) } : null);
  if (last && now - last.at.getTime() < HOUR) {
    const seconds = Math.max(1, (now - last.at.getTime()) / 1000);
    const kmh = (distanceM(last.lat, last.lng, next.lat, next.lng) / seconds) * 3.6;
    if (kmh > (opts.maxSpeedKmh ?? MOVEMENT.maxSpeedKmh)) {
      await flag(userId, now);
      return { ok: false, code: 'implausible', reason: REJECTED };
    }
  }
  // Total distance in the last hour, including this move.
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += distanceM(points[i - 1]!.lat, points[i - 1]!.lng, points[i]!.lat, points[i]!.lng);
  const from = points.length ? points[points.length - 1]! : last && now - last.at.getTime() < HOUR ? last : null;
  if (from) total += distanceM(from.lat, from.lng, next.lat, next.lng);
  if (total / 1000 > MOVEMENT.maxKmPerHour) {
    await flag(userId, now);
    return { ok: false, code: 'too_far', reason: REJECTED };
  }
  return { ok: true };
}

/** Records an accepted position (after it was stored). */
export function recordMove(userId: string, feature: string, point: { lat: number; lng: number }, at = new Date()) {
  const key = `${feature}:${userId}`;
  const list = recent(key, at.getTime());
  list.push({ lat: point.lat, lng: point.lng, at: at.getTime() });
}

/** Tests only: forget all movement history, flags and lockouts. */
export function resetLocationGuards() {
  history.clear();
  flags.clear();
  lockedUntil.clear();
}
