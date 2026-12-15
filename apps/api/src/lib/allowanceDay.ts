/**
 * The member's allowance day for daily limits (Nia questions, Nearby notices).
 *
 * A daily limit resets at the member's local midnight, but switching zones
 * must never buy extra allowance. So the zone is pinned per allowance day:
 *
 *   - While `now` is inside the current allowance day (its own day, in the
 *     zone it was opened in), that is still "today", whatever zone the member
 *     uses now (saved setting or device header).
 *   - A new day opens only after that window has ended AND the member's local
 *     date in their current zone is later than the stored day. Day keys only
 *     move forward, so a traveller gets exactly one fresh day at their new
 *     local midnight, and a zone switch never reopens a day already used.
 *
 * A legacy member (nothing stored yet) simply opens their current local day.
 *
 * Voting does NOT use this: campaign allowances stay on the UTC day.
 */
import { DEFAULT_TIMEZONE, dayStartIn, isPlainDate, nextDayStartIn, parseTimeZone, resolveTimeZone, zonedDate } from '@enhakkore/shared';
import { prisma } from './prisma';

export interface AllowanceState {
  day: string | null | undefined;
  zone: string | null | undefined;
}

export interface AllowanceDay {
  /** Local calendar day (YYYY-MM-DD): the key the day's count is stored under. */
  day: string;
  /** Zone the day is measured in. */
  zone: string;
  /** Instant the day started, in `zone` (inclusive). */
  start: Date;
  /** Instant the day ends, in `zone` (exclusive). */
  end: Date;
  /** True when the stored day or zone must be updated to this one. */
  changed: boolean;
}

function windowOf(day: string, zone: string, changed: boolean): AllowanceDay {
  return { day, zone, start: dayStartIn(day, zone), end: nextDayStartIn(day, zone), changed };
}

/**
 * The allowance day at `now` for a member whose stored day is `state` and whose
 * current zone (saved → device → default) is `currentZone`.
 */
export function allowanceDay(state: AllowanceState | null | undefined, currentZone: string | null | undefined, now: Date = new Date()): AllowanceDay {
  const zone = resolveTimeZone(currentZone, DEFAULT_TIMEZONE);
  const storedDay = state?.day && isPlainDate(state.day) ? state.day : null;
  const storedZone = parseTimeZone(state?.zone);
  if (storedDay && storedZone) {
    // Still inside the stored day: a zone switch changes nothing.
    if (now.getTime() < nextDayStartIn(storedDay, storedZone).getTime()) return windowOf(storedDay, storedZone, false);
    const local = zonedDate(now, zone);
    // The stored day has ended where it was opened, but in the current zone it
    // is not a later date yet (moved west): the same day continues until the
    // current zone's midnight, still counted from when it was opened. Nothing is
    // written, so the next day opens as soon as the local date moves on.
    if (local <= storedDay) return { day: storedDay, zone, start: dayStartIn(storedDay, storedZone), end: nextDayStartIn(storedDay, zone), changed: false };
    return windowOf(local, zone, true);
  }
  return windowOf(zonedDate(now, zone), zone, true);
}

/**
 * The member's allowance day, stored on the member. `currentZone` is the zone
 * the member uses now (memberZone(req) for a request); null when there is no
 * request (a Nearby notice): then saved zone → zone of the current allowance
 * day → Africa/Dar_es_Salaam. Every zone is validated before use; an invalid
 * one falls back and is never written.
 *
 * Opening a day (or re-measuring it in a new zone) is one conditional write on
 * the old value, so two parallel requests at midnight never both open a day or
 * overwrite each other: the loser reads the winner's day and uses it.
 */
export async function memberAllowanceDay(userId: string, currentZone: string | null | undefined, now: Date = new Date()): Promise<AllowanceDay & { opened: boolean }> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { timeZone: true, allowanceDay: true, allowanceZone: true } });
    if (!user) return { ...allowanceDay(null, currentZone, now), opened: false };
    const zone = resolveTimeZone(currentZone, user.timeZone, user.allowanceZone, DEFAULT_TIMEZONE);
    const next = allowanceDay({ day: user.allowanceDay, zone: user.allowanceZone }, zone, now);
    if (!next.changed) return { ...next, opened: false };
    const written = await prisma.user.updateMany({
      where: { id: userId, allowanceDay: user.allowanceDay, allowanceZone: user.allowanceZone },
      data: { allowanceDay: next.day, allowanceZone: next.zone },
    });
    if (written.count === 1) return { ...next, changed: true, opened: next.day !== user.allowanceDay };
  }
  // Still contended after several tries: use what is stored, never a fresh day.
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { allowanceDay: true, allowanceZone: true } });
  return { ...allowanceDay({ day: user?.allowanceDay, zone: user?.allowanceZone }, user?.allowanceZone, now), changed: false, opened: false };
}

/** The allowance day without writing anything (for showing "used today"). */
export async function peekAllowanceDay(userId: string, currentZone: string | null | undefined, now: Date = new Date()): Promise<AllowanceDay> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { timeZone: true, allowanceDay: true, allowanceZone: true } });
  const zone = resolveTimeZone(currentZone, user?.timeZone, user?.allowanceZone, DEFAULT_TIMEZONE);
  return allowanceDay({ day: user?.allowanceDay, zone: user?.allowanceZone }, zone, now);
}
