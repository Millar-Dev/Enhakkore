import { MINIMUM_AGE, type AgeGroup, ageFrom, ageGroup } from '@enhakkore/shared';
import { AGE_COOLDOWN, dobWhere, inAgeCategoryCooldown } from './ageSafety';
import { CELL_M, MOVEMENT, checkMove, clampAccuracy, fuzzyDistanceM, recordMove, snapFor } from './locationPrivacy';
import { readJsonSetting, writeJsonSetting } from '../lib/json';
import { prisma } from '../lib/prisma';
import { isHiddenOwner } from './ownerPresence';
import { emitToUser } from '../realtime/socket';
import { notify } from './notifications';
import { scheduler } from './quietScheduler';

/**
 * Enhakkore Nearby — finding other members who are physically close.
 *
 * Privacy rules this file enforces (the website only displays what it returns):
 *  - Off by default. A member is only considered while their Nearby is ACTIVE,
 *    not invisible, consented to the current terms, and their account is eligible.
 *  - Discovery is mutual: you can only see people who could also see you.
 *  - Coordinates are kept for minutes in one row per member (no history),
 *    snapped to a coarse grid cell (about 500 m for 16+, 1.5 km for under-16s,
 *    services/locationPrivacy.ts) and never leave this file: members see a
 *    distance band ("under 500 m") worked out from cell centres plus a per-pair
 *    daily offset, staff see counts only.
 *  - Fake positions: client accuracy under 50 m is not believed, moves are
 *    speed- and distance-capped per hour, repeated "teleports" lock the
 *    account out of updates, and a pair that separated cannot match again for
 *    `rematchMin` minutes, so open/close events cannot be used as a fast
 *    "is this person within X metres?" test.
 *  - Blocks in either direction, age rules and profile privacy apply to every
 *    match, notification and list.
 */

export const NEARBY_CONSENT_VERSION = '2026-12-1';
export const SUSPENDED_REASON = 'Your Nearby access has been paused by the Enhakkore safety team. Contact support if you think this is a mistake.';
const SETTING = 'nearby.config.v1';

export interface NearbyConfig {
  enabled: boolean;
  autoDetect: boolean;
  manualDiscovery: boolean;
  cards: boolean;
  push: boolean;
  radiusChoices: number[];
  defaultRadiusM: number;
  minRadiusM: number;
  maxRadiusM: number;
  /** A position older than this is ignored and removed. */
  freshnessSec: number;
  /** Positions sent more often than this are not stored again. */
  minUpdateIntervalSec: number;
  /** Positions less accurate than this never create a match. */
  maxAccuracyM: number;
  /** Hysteresis: a pair stays "near" until they are this much further apart than the radius. */
  exitMarginPct: number;
  cooldownMin: number;
  maxNotificationsPerDay: number;
  sharedInterestNotifications: boolean;
  /** Moves faster than this between two updates are rejected as implausible. */
  maxSpeedKmh: number;
  /** After a pair separates, minutes before the same pair can match again. */
  rematchMin: number;
}

export const NEARBY_DEFAULTS: NearbyConfig = {
  enabled: true,
  autoDetect: true,
  manualDiscovery: true,
  cards: true,
  push: true,
  radiusChoices: [250, 500, 1000, 2000],
  defaultRadiusM: 250,
  minRadiusM: 250,
  maxRadiusM: 2000,
  freshnessSec: 120,
  minUpdateIntervalSec: 20,
  maxAccuracyM: 150,
  exitMarginPct: 30,
  cooldownMin: 30,
  maxNotificationsPerDay: 6,
  sharedInterestNotifications: true,
  maxSpeedKmh: 300,
  rematchMin: 15,
};

export async function nearbyConfig(): Promise<NearbyConfig> {
  const stored = await readJsonSetting<Partial<NearbyConfig>>(SETTING, {});
  return { ...NEARBY_DEFAULTS, ...stored };
}

export async function saveNearbyConfig(next: NearbyConfig) {
  await writeJsonSetting(SETTING, next);
  if (!next.enabled) await switchOffEveryone();
}

/** Allowed radius choices for members, within the admin's minimum and maximum. */
export function radiusChoices(config: NearbyConfig) {
  const list = config.radiusChoices.filter((r) => r >= config.minRadiusM && r <= config.maxRadiusM).sort((a, b) => a - b);
  return list.length ? list : [config.defaultRadiusM];
}

/* ------------------------------------------------------------------ stats */

const today = () => new Date().toISOString().slice(0, 10);
export async function bump(key: string, by = 1) {
  const day = today();
  await prisma.nearbyStat.upsert({ where: { day_key: { day, key } }, create: { day, key, count: by }, update: { count: { increment: by } } }).catch(() => undefined);
}

/* ------------------------------------------------------------ eligibility */

type EligibilityUser = { id: string; status: string; dateOfBirth: Date | null; profileVisibility: string; ageCategoryChangedAt?: Date | null };
export type NearbyGroup = Exclude<AgeGroup, 'UNKNOWN'>;

/**
 * Who may use Nearby, and the category they match within
 * (docs/nearby/AGE_SAFETY_POLICY.md): under 16 and 16+ never see each other.
 * The category always comes from the stored date of birth. Unknown age cannot
 * use Nearby until a date of birth is added. Minors are not excluded.
 * (Per-account suspension by the safety team is checked with the preference.)
 */
export function eligibility(user: EligibilityUser, config: NearbyConfig): { ok: true; group: NearbyGroup } | { ok: false; reason: string; code: string } {
  if (!config.enabled) return { ok: false, code: 'disabled', reason: 'Enhakkore Nearby is switched off for everyone at the moment.' };
  if (user.status !== 'ACTIVE') return { ok: false, code: 'account', reason: 'Your account cannot use Nearby right now.' };
  const group = ageGroup(user.dateOfBirth);
  if (group === 'UNKNOWN') return { ok: false, code: 'age_unknown', reason: 'Add your date of birth in your profile first. Nearby needs it to keep members safe.' };
  // Sign-up already requires the minimum age; this only guards a corrected date of birth.
  if ((ageFrom(user.dateOfBirth) ?? 0) < MINIMUM_AGE) return { ok: false, code: 'too_young', reason: `Enhakkore is for members aged ${MINIMUM_AGE} and over.` };
  // Paused for 14 days after an approved change of age category (services/ageSafety.ts).
  if (inAgeCategoryCooldown(user.ageCategoryChangedAt)) return { ok: false, code: 'age_cooldown', reason: AGE_COOLDOWN };
  // An invisible website owner is not shown to anyone here either (routes/nearby.ts loads the setting).
  if (isHiddenOwner(user.id)) return { ok: false, code: 'hidden', reason: 'You are invisible to members at the moment. Turn on “Visible in communities” in the Control Centre to use Nearby.' };
  // A 16+ member who hid their profile is not shown to anyone, Nearby included.
  // Under-16s start hidden by policy and Nearby only ever shows them to other under-16s, so they stay eligible.
  if (group === 'SIXTEEN_PLUS' && user.profileVisibility === 'HIDDEN') return { ok: false, code: 'hidden', reason: 'Your profile is hidden. Make it visible to members in Privacy settings to use Nearby.' };
  return { ok: true, group };
}

/** Under-16s are only ever shown to each other as "within 2 km": no finer band. */
export const isUnder16 = (group: NearbyGroup) => group === 'UNDER16';

/* ---------------------------------------------------------------- geometry */

const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;
export function distanceM(aLat: number, aLng: number, bLat: number, bLng: number) {
  const dLat = rad(bLat - aLat);
  const dLng = rad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * A distance band from the fuzzed cell-centre distance (services/locationPrivacy.ts).
 * It is only claimed when both positions are accurate enough for it; the cell
 * size and per-pair offset already cover the remaining uncertainty.
 */
export function bandFor(d: number, accA: number, accB: number): 'LT250' | 'LT500' | 'LT1000' | 'LT2000' | 'NEARBY' {
  const uncertainty = accA + accB;
  if (uncertainty > 120) return 'NEARBY';
  const worst = d;
  if (worst < 250) return 'LT250';
  if (worst < 500) return 'LT500';
  if (worst < 1000) return 'LT1000';
  if (worst < 2000) return 'LT2000';
  return 'NEARBY';
}

export const UNDER16_BAND = 'LT2000';
const pair = (a: string, b: string) => (a < b ? { userAId: a, userBId: b } : { userAId: b, userBId: a });

/* --------------------------------------------------------- preferences */

export async function preferenceOf(userId: string) {
  return prisma.nearbyPreference.findUnique({ where: { userId } });
}

/** Active = on, not paused, not invisible, consented to the current terms, and not suspended by the safety team. */
function active(p: { status: string; invisible: boolean; consentVersion: string | null; suspendedAt?: Date | null } | null | undefined) {
  return !!p && p.status === 'ACTIVE' && !p.invisible && !p.suspendedAt && p.consentVersion === NEARBY_CONSENT_VERSION;
}

/** Pausing, switching off, going invisible or becoming ineligible: forget the position and end every match. */
export async function withdraw(userId: string) {
  await prisma.nearbyLocation.deleteMany({ where: { userId } });
  const open = await prisma.nearbyMatch.findMany({ where: { status: 'NEAR', OR: [{ userAId: userId }, { userBId: userId }] } });
  if (open.length) {
    await prisma.nearbyMatch.updateMany({ where: { id: { in: open.map((m) => m.id) } }, data: { status: 'LEFT', leftAt: new Date() } });
    for (const m of open) emitToUser(m.userAId === userId ? m.userBId : m.userAId, 'nearby:changed', {});
  }
}

async function switchOffEveryone() {
  await prisma.nearbyLocation.deleteMany({});
  await prisma.nearbyMatch.updateMany({ where: { status: 'NEAR' }, data: { status: 'LEFT', leftAt: new Date() } });
}

/* ------------------------------------------------------------- location */

export type LocationResult =
  | { stored: true; throttled: false }
  | { stored: false; throttled: boolean; reason?: string };

export async function updateLocation(userId: string, input: { lat: number; lng: number; accuracy: number }): Promise<LocationResult> {
  const config = await nearbyConfig();
  const [user, pref, prev] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, status: true, dateOfBirth: true, ageCategoryChangedAt: true, profileVisibility: true } }),
    preferenceOf(userId),
    prisma.nearbyLocation.findUnique({ where: { userId } }),
  ]);
  if (!user || !active(pref)) return { stored: false, throttled: false, reason: 'Nearby is not on.' };
  const ok = eligibility(user, config);
  if (!ok.ok) {
    await withdraw(userId);
    return { stored: false, throttled: false, reason: ok.reason };
  }
  if (!config.autoDetect && !config.manualDiscovery) return { stored: false, throttled: false, reason: 'Nearby discovery is paused for everyone.' };
  const now = new Date();
  if (prev && now.getTime() - prev.updatedAt.getTime() < config.minUpdateIntervalSec * 1000) return { stored: false, throttled: true };
  // Only the cell centre is kept: the exact position is dropped here.
  const cell = snapFor(input.lat, input.lng, ok.group);
  // Impossible speed, too much movement in an hour, too many updates, or a locked account.
  const move = await checkMove(userId, 'nearby', cell, prev ? { lat: prev.lat, lng: prev.lng, at: prev.updatedAt } : null, { maxSpeedKmh: Math.min(config.maxSpeedKmh, MOVEMENT.maxSpeedKmh), now });
  if (!move.ok) {
    await bump(move.code === 'too_many' ? 'rejected_rate' : 'rejected_implausible');
    return { stored: false, throttled: move.code === 'too_many', reason: move.reason };
  }
  const row = { lat: cell.lat, lng: cell.lng, accuracyM: clampAccuracy(input.accuracy), updatedAt: now, expiresAt: new Date(now.getTime() + config.freshnessSec * 1000) };
  await prisma.nearbyLocation.upsert({ where: { userId }, create: { userId, ...row }, update: row });
  recordMove(userId, 'nearby', cell, now);
  await bump('location_updates');
  await evaluate(userId, config, ok.group);
  return { stored: true, throttled: false };
}

/* -------------------------------------------------------------- matching */

const CANDIDATE_LIMIT = 200;

/**
 * Compares one member's fresh position with other members' fresh positions
 * inside a bounding box (indexed on lat/lng), applies every rule, and opens or
 * closes the pair's match. New matches notify both sides (subject to their
 * preferences, the pair cooldown and the daily limit).
 */
export async function evaluate(userId: string, config?: NearbyConfig, group?: NearbyGroup) {
  config = config ?? (await nearbyConfig());
  const now = new Date();
  const [me, myPref, myUser] = await Promise.all([
    prisma.nearbyLocation.findUnique({ where: { userId } }),
    preferenceOf(userId),
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, status: true, dateOfBirth: true, ageCategoryChangedAt: true, profileVisibility: true, interests: true } }),
  ]);
  if (!me || me.expiresAt <= now || !myPref || !myUser || !active(myPref)) return;
  if (!group) {
    const ok = eligibility(myUser, config);
    if (!ok.ok) return;
    group = ok.group;
  }
  const reach = config.maxRadiusM * (1 + config.exitMarginPct / 100);
  const dLat = reach / 111_320;
  const dLng = reach / (111_320 * Math.max(0.05, Math.cos(rad(me.lat))));
  const nearbyRows = await prisma.nearbyLocation.findMany({
    // Age safety in the query itself: only members of the same age group are ever read.
    where: { userId: { not: userId }, expiresAt: { gt: now }, lat: { gte: me.lat - dLat, lte: me.lat + dLat }, lng: { gte: me.lng - dLng, lte: me.lng + dLng }, user: dobWhere(group, now) },
    take: CANDIDATE_LIMIT,
  });
  const ids = nearbyRows.map((r) => r.userId);
  const [prefs, users, blocks, existing] = await Promise.all([
    prisma.nearbyPreference.findMany({ where: { userId: { in: ids } } }),
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, dateOfBirth: true, ageCategoryChangedAt: true, profileVisibility: true, interests: true } }),
    prisma.block.findMany({ where: { OR: [{ blockerId: userId, blockedId: { in: ids } }, { blockedId: userId, blockerId: { in: ids } }] }, select: { blockerId: true, blockedId: true } }),
    prisma.nearbyMatch.findMany({ where: { OR: [{ userAId: userId }, { userBId: userId }] } }),
  ]);
  const prefOf = new Map(prefs.map((p) => [p.userId, p]));
  const userOf = new Map(users.map((u) => [u.id, u]));
  const blocked = new Set(blocks.map((b) => (b.blockerId === userId ? b.blockedId : b.blockerId)));
  const matchOf = new Map(existing.map((m) => [m.userAId === userId ? m.userBId : m.userAId, m]));
  const stillNear = new Set<string>();
  const fresh: { otherId: string; shared: string[] }[] = [];

  for (const loc of nearbyRows) {
    const other = loc.userId;
    const theirPref = prefOf.get(other);
    const theirUser = userOf.get(other);
    if (!theirPref || !theirUser || !active(theirPref) || blocked.has(other)) continue;
    const theirOk = eligibility(theirUser, config);
    if (!theirOk.ok || theirOk.group !== group) continue;
    // Between cell centres, plus a stable per-pair daily offset: repeated probing never narrows it below a cell.
    const d = fuzzyDistanceM({ id: userId, lat: me.lat, lng: me.lng }, { id: other, lat: loc.lat, lng: loc.lng }, CELL_M[group], 'nearby', now);
    // Under-16s: always the full 2 km, whatever distance is saved, so a match never narrows where another child is.
    const radius = isUnder16(group) ? config.maxRadiusM : Math.min(myPref.radiusM, theirPref.radiusM, config.maxRadiusM);
    const accurate = me.accuracyM <= config.maxAccuracyM && loc.accuracyM <= config.maxAccuracyM;
    const match = matchOf.get(other);
    const wasNear = match?.status === 'NEAR';
    // A pair that just separated cannot match again straight away (open/close is not a fast oracle).
    const resting = !wasNear && match?.status === 'LEFT' && !!match.leftAt && now.getTime() - match.leftAt.getTime() < Math.max(5, config.rematchMin ?? NEARBY_DEFAULTS.rematchMin) * 60_000;
    const near = wasNear ? d <= radius * (1 + config.exitMarginPct / 100) : !resting && accurate && d <= radius;
    if (!near) continue;
    stillNear.add(other);
    const band = bandFor(d, me.accuracyM, loc.accuracyM);
    if (wasNear) {
      await prisma.nearbyMatch.update({ where: { id: match!.id }, data: { lastSeenAt: now, band } });
      continue;
    }
    const key = pair(userId, other);
    const cooled = !match?.lastNotifiedAt || now.getTime() - match.lastNotifiedAt.getTime() >= config.cooldownMin * 60_000;
    const row = await prisma.nearbyMatch.upsert({
      where: { userAId_userBId: key },
      create: { ...key, band, lastNotifiedAt: cooled ? now : null },
      update: { status: 'NEAR', band, enteredAt: now, lastSeenAt: now, leftAt: null, dismissedByA: null, dismissedByB: null, ...(cooled ? { lastNotifiedAt: now } : {}) },
    });
    await bump('matches');
    emitToUser(other, 'nearby:changed', {});
    if (cooled) fresh.push({ otherId: other, shared: sharedInterests(myUser.interests, theirUser.interests) });
    void row;
  }

  // Pairs no longer within range (or no longer eligible) are closed: a later re-entry can alert again.
  const gone = existing.filter((m) => m.status === 'NEAR' && !stillNear.has(m.userAId === userId ? m.userBId : m.userAId));
  if (gone.length) {
    await prisma.nearbyMatch.updateMany({ where: { id: { in: gone.map((m) => m.id) } }, data: { status: 'LEFT', leftAt: now } });
    for (const m of gone) emitToUser(m.userAId === userId ? m.userBId : m.userAId, 'nearby:changed', {});
  }

  // Alerts only ever go to the two members of a same-category match (the text names no one).
  for (const f of fresh) {
    await alert(userId, f.shared, config, myPref);
    const theirPref = prefOf.get(f.otherId)!;
    await alert(f.otherId, f.shared, config, theirPref);
  }
  if (fresh.length || gone.length) emitToUser(userId, 'nearby:changed', {});
}

export function sharedInterests(a: string | null | undefined, b: string | null | undefined) {
  const list = (s: string | null | undefined) => {
    try {
      const v = JSON.parse(s || '[]');
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  };
  const theirs = new Set(list(b).map((x) => x.toLowerCase()));
  return list(a).filter((x) => theirs.has(x.toLowerCase())).slice(0, 4);
}

/** One in-app notice (and push, if allowed) for a new nearby member. The text names no one: it shows on lock screens. */
async function alert(userId: string, shared: string[], config: NearbyConfig, pref: { notify: boolean; sharedInterestAlerts: boolean }) {
  if (!pref.notify) return;
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const sentToday = await prisma.notification.count({ where: { userId, type: 'NEARBY', createdAt: { gte: start } } });
  if (sentToday >= config.maxNotificationsPerDay) {
    await bump('notifications_suppressed');
    return;
  }
  const withShared = shared.length > 0 && config.sharedInterestNotifications && pref.sharedInterestAlerts;
  // Several members arriving within ten minutes are grouped into one notice.
  const window = Math.floor(Date.now() / (10 * 60_000));
  const created = await notify({
    userId,
    type: 'NEARBY',
    title: 'Enhakkore Nearby',
    body: withShared ? 'Someone with shared interests is nearby. Open Enhakkore to discover who’s around.' : 'An Enhakkore member is nearby. Open Enhakkore to discover who’s around.',
    link: '/account/nearby',
    dedupeKey: `nearby:${window}`,
    onPush: config.push ? (accepted) => void bump(accepted > 0 ? 'push_delivered' : 'push_not_delivered') : undefined,
  });
  await bump(created ? 'notifications' : 'notifications_grouped');
}

/* --------------------------------------------------------------- listing */

export interface NearbyCard {
  matchId: string;
  userId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  band: string;
  sharedInterests: string[];
  interests: string[];
  since: string;
}

/** Who this member can see right now. Re-checks every rule; returns no coordinates. */
export async function currentMatches(userId: string): Promise<NearbyCard[]> {
  const config = await nearbyConfig();
  const now = new Date();
  const [pref, me, myUser] = await Promise.all([
    preferenceOf(userId),
    prisma.nearbyLocation.findUnique({ where: { userId } }),
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, status: true, dateOfBirth: true, ageCategoryChangedAt: true, profileVisibility: true, interests: true } }),
  ]);
  if (!pref || !myUser || !active(pref) || !me || me.expiresAt <= now) return [];
  const mine = eligibility(myUser, config);
  if (!mine.ok) return [];
  const matches = await prisma.nearbyMatch.findMany({ where: { status: 'NEAR', OR: [{ userAId: userId }, { userBId: userId }] }, orderBy: { enteredAt: 'desc' } });
  const coarse = isUnder16(mine.group);
  const visible = matches.filter((m) => !(m.userAId === userId ? m.dismissedByA : m.dismissedByB));
  const ids = visible.map((m) => (m.userAId === userId ? m.userBId : m.userAId));
  if (!ids.length) return [];
  const [users, prefs, locs, blocks] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids }, ...dobWhere(mine.group, now) }, select: { id: true, name: true, username: true, avatarUrl: true, status: true, dateOfBirth: true, ageCategoryChangedAt: true, profileVisibility: true, interests: true, profileFields: true } }),
    prisma.nearbyPreference.findMany({ where: { userId: { in: ids } } }),
    prisma.nearbyLocation.findMany({ where: { userId: { in: ids }, expiresAt: { gt: now } }, select: { userId: true } }),
    prisma.block.findMany({ where: { OR: [{ blockerId: userId, blockedId: { in: ids } }, { blockedId: userId, blockerId: { in: ids } }] } }),
  ]);
  const userOf = new Map(users.map((u) => [u.id, u]));
  const prefOf = new Map(prefs.map((p) => [p.userId, p]));
  const fresh = new Set(locs.map((l) => l.userId));
  const blocked = new Set(blocks.map((b) => (b.blockerId === userId ? b.blockedId : b.blockerId)));
  const cards: NearbyCard[] = [];
  for (const m of visible) {
    const otherId = m.userAId === userId ? m.userBId : m.userAId;
    const u = userOf.get(otherId);
    const p = prefOf.get(otherId);
    if (!u || !p || !active(p) || !fresh.has(otherId) || blocked.has(otherId)) continue;
    const ok = eligibility(u, config);
    if (!ok.ok || ok.group !== mine.group) continue;
    let fields: Record<string, string> = {};
    try { fields = JSON.parse(u.profileFields || '{}'); } catch { /* default */ }
    const interestsVisible = p.showInterests && (fields.interests ?? 'MEMBERS') !== 'PRIVATE';
    const theirInterests = interestsVisible ? (JSON.parse(u.interests || '[]') as string[]).slice(0, 6) : [];
    cards.push({
      matchId: m.id,
      userId: u.id,
      name: u.name.split(' ')[0] + (u.name.includes(' ') ? ` ${u.name.split(' ').slice(-1)[0]![0]}.` : ''),
      username: p.showUsername ? u.username : null,
      avatarUrl: p.showPhoto ? u.avatarUrl : null,
      band: coarse ? UNDER16_BAND : m.band,
      interests: theirInterests,
      sharedInterests: interestsVisible && pref.showInterests ? sharedInterests(myUser.interests, u.interests) : [],
      since: m.enteredAt.toISOString(),
    });
  }
  return cards;
}

export async function dismiss(userId: string, matchId: string) {
  const m = await prisma.nearbyMatch.findUnique({ where: { id: matchId } });
  if (!m || (m.userAId !== userId && m.userBId !== userId)) return false;
  await prisma.nearbyMatch.update({ where: { id: matchId }, data: m.userAId === userId ? { dismissedByA: new Date() } : { dismissedByB: new Date() } });
  return true;
}

/** The other member of a match this member is part of (for report/block from a card). */
export async function otherInMatch(userId: string, matchId: string) {
  const m = await prisma.nearbyMatch.findUnique({ where: { id: matchId } });
  if (!m || (m.userAId !== userId && m.userBId !== userId)) return null;
  return m.userAId === userId ? m.userBId : m.userAId;
}

/* --------------------------------------------------------------- cleanup */

/** Deletes expired positions, closes their matches, and forgets old closed pairs once their cooldown is over. */
export async function cleanupNearby() {
  const config = await nearbyConfig();
  const now = new Date();
  const expired = await prisma.nearbyLocation.findMany({ where: { expiresAt: { lte: now } }, select: { userId: true } });
  if (expired.length) {
    const ids = expired.map((e) => e.userId);
    await prisma.nearbyLocation.deleteMany({ where: { userId: { in: ids }, expiresAt: { lte: now } } });
    const open = await prisma.nearbyMatch.findMany({ where: { status: 'NEAR', OR: [{ userAId: { in: ids } }, { userBId: { in: ids } }] } });
    if (open.length) {
      await prisma.nearbyMatch.updateMany({ where: { id: { in: open.map((m) => m.id) } }, data: { status: 'LEFT', leftAt: now } });
      for (const m of open) { emitToUser(m.userAId, 'nearby:changed', {}); emitToUser(m.userBId, 'nearby:changed', {}); }
    }
  }
  const keep = Math.max(config.cooldownMin * 60_000, 24 * 3600_000);
  await prisma.nearbyMatch.deleteMany({ where: { status: 'LEFT', leftAt: { lt: new Date(now.getTime() - keep) } } });
  // Daily counters are kept for 90 days.
  const cutoff = new Date(now.getTime() - 90 * 24 * 3600_000).toISOString().slice(0, 10);
  await prisma.nearbyStat.deleteMany({ where: { day: { lt: cutoff } } });
  return { expired: expired.length };
}

/** When the next shared position expires (null: nobody is sharing). Old rows are tidied at the same runs. */
export async function nextNearbyExpiry(): Promise<Date | null> {
  const next = await prisma.nearbyLocation.findFirst({ orderBy: { expiresAt: 'asc' }, select: { expiresAt: true } });
  return next?.expiresAt ?? null;
}

let started = false;
export function startNearbyCleanup(intervalMs = 60_000) {
  if (started) return;
  started = true;
  scheduler.register({ name: 'nearby-cleanup', everyMs: intervalMs, run: () => cleanupNearby(), nextDue: () => nextNearbyExpiry() });
}
