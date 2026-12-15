/**
 * Time zones.
 *
 * Every dated thing on the platform — an activity, an event, a departure — is
 * stored as a UTC instant together with the IANA time zone it happens in. The
 * administrator types the local time ("Saturday 7am in Lagos"); these helpers
 * turn that into the instant, and turn the instant back into the same local
 * time for every visitor, wherever they are reading from.
 *
 * Dependency-free: built on Intl, which every supported browser and Node
 * version ships with the full time zone database.
 */

export const DEFAULT_TIMEZONE = 'Africa/Dar_es_Salaam';

export function isValidTimeZone(zone: string | null | undefined): zone is string {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

// One formatter per zone: building an Intl.DateTimeFormat is far slower than
// using one, and the day helpers below call this in loops. Same options as
// before, so the output is unchanged.
const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(zone: string): Intl.DateTimeFormat {
  let formatter = partsFormatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    if (partsFormatters.size > 500) partsFormatters.clear();
    partsFormatters.set(zone, formatter);
  }
  return formatter;
}

function partsIn(instant: Date, zone: string): Parts {
  const formatter = partsFormatter(zone);
  const out: Record<string, number> = {};
  for (const part of formatter.formatToParts(instant)) {
    if (part.type !== 'literal') out[part.type] = Number(part.value);
  }
  return {
    year: out.year!,
    month: out.month!,
    day: out.day!,
    hour: out.hour === 24 ? 0 : out.hour!,
    minute: out.minute!,
    second: out.second!,
  };
}

/** Minutes the zone is ahead of UTC at that instant (negative when behind). */
export function zoneOffsetMinutes(instant: Date, zone: string): number {
  const p = partsIn(instant, zone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60000);
}

/**
 * "2026-12-18T07:30" as wall-clock time in `zone` → the UTC instant.
 *
 * Accepts a date alone (midnight is assumed). Returns null for anything that
 * is not a real date and time (2026-02-31, month 13, 25:00): callers must
 * turn null into a field error, never roll the value over.
 *
 * Resolved the same way in every zone (Temporal "compatible"), exactly like
 * wallClockToUtc: a skipped time (clocks went forward) moves forward by the
 * gap; a repeated time (clocks went back) is the earlier occurrence.
 * An unknown zone reads as UTC (wallClockToUtc uses DEFAULT_TIMEZONE).
 */
export function localToUtc(local: string, zone: string): Date | null {
  return wallClockIn(local, isValidTimeZone(zone) ? zone : 'UTC', 'earlier');
}

/** The UTC instant as "YYYY-MM-DDTHH:mm" wall-clock time in `zone` — what a form field shows. */
export function utcToLocalInput(value: string | Date | null | undefined, zone: string): string {
  if (!value) return '';
  const instant = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(instant.getTime())) return '';
  const p = partsIn(instant, isValidTimeZone(zone) ? zone : 'UTC');
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** A short zone label for display: "EAT", "GMT+1", "WAT"… */
export function zoneLabel(instant: Date, zone: string): string {
  try {
    const part = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'short' })
      .formatToParts(instant)
      .find((p) => p.type === 'timeZoneName');
    return part?.value ?? zone;
  } catch {
    return zone;
  }
}

/**
 * Formats an instant in the zone where the thing happens, so "7:00" means 7am
 * at the venue for every reader. Deterministic across server and browser.
 */
export function formatInZone(
  value: string | Date,
  zone: string,
  style: 'date' | 'datetime' | 'time' | 'weekday' | 'full' = 'datetime',
): string {
  const instant = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(instant.getTime())) return '';
  const timeZone = isValidTimeZone(zone) ? zone : 'UTC';
  const options: Intl.DateTimeFormatOptions =
    style === 'date'
      ? { day: 'numeric', month: 'short', year: 'numeric' }
      : style === 'time'
        ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
        : style === 'weekday'
          ? { weekday: 'short', day: 'numeric', month: 'short' }
          : style === 'full'
            ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
            : { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  return new Intl.DateTimeFormat('en-GB', { ...options, timeZone }).format(instant);
}

/**
 * The coming weekend in `zone`: from Friday 17:00 local time up to (not
 * including) Monday 00:00 local time — a half-open range [start, end), so use
 * `startsAt < end`. During a weekend it is the current one, starting now.
 */
export function weekendWindow(zone: string, now: Date = new Date()): { start: Date; end: Date } {
  const tz = isValidTimeZone(zone) ? zone : 'UTC';
  const p = partsIn(now, tz);
  // Day of week of the local date (0 = Sunday).
  const localDay = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  const daysToFriday = localDay === 0 ? -2 : localDay === 6 ? -1 : 5 - localDay;
  const friday = addLocalDays(formatPlainDate(p.year, p.month, p.day), daysToFriday);
  const start = wallClockIn(`${friday}T17:00`, tz, 'earlier')!;
  const end = wallClockIn(`${addLocalDays(friday, 3)}T00:00`, tz, 'earlier')!;
  return { start: start < now && now < end ? now : start, end };
}

/* -------------------------------------------------------------------------- */
/* Local days, member zones and display                                        */
/* -------------------------------------------------------------------------- */
//
// Four kinds of time that are NOT interchangeable:
//   - an instant (Date / ISO string with Z): stored in UTC, the same moment
//     everywhere;
//   - a plain date ("2026-12-15", PlainDate): a calendar day with no zone —
//     birthdays, trip departures, picked days. Never pass one through a zone
//     to "convert" it; turn it into instants only with dayStartIn /
//     nextDayStartIn for the zone whose day you mean;
//   - a member's zone (viewer): how the member reads instants;
//   - a venue / campaign / business zone: where something happens or which
//     rule applies.
//
// Day ranges are half-open: [dayStartIn(d, z), nextDayStartIn(d, z)). A local
// day lasts 23 or 25 hours on daylight-saving days (and other lengths in a few
// zones), so the next day is never "start + 86 400 000 ms".
//
// The helpers below fall back to DEFAULT_TIMEZONE for a missing or unknown
// zone (the older helpers above fall back to UTC; they are left unchanged).

/** A calendar date with no time zone, "YYYY-MM-DD". */
export type PlainDate = string;

/** Anything that names an instant. */
export type InstantInput = Date | string | number;

const DAY_MS = 86_400_000;
const PLAIN_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function plainDateParts(date: string): [number, number, number] | null {
  const match = typeof date === 'string' ? PLAIN_DATE.exec(date) : null;
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1) return null;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > last) return null;
  return [y, m, d];
}

function requirePlainDate(date: string): [number, number, number] {
  const parts = plainDateParts(date);
  if (!parts) throw new RangeError(`Not a calendar date (YYYY-MM-DD): ${String(date)}`);
  return parts;
}

function formatPlainDate(y: number, m: number, d: number): PlainDate {
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

function toInstant(value: InstantInput): Date {
  return value instanceof Date ? value : new Date(value);
}

/** True for a real calendar date written "YYYY-MM-DD" (rejects 2026-02-31). */
export function isPlainDate(value: unknown): value is PlainDate {
  return typeof value === 'string' && plainDateParts(value) !== null;
}

/* ----------------------------- zone resolution ---------------------------- */

const ZONE_SHAPE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)+$/;

let listIndex: Map<string, string> | null = null;
function listedZone(zone: string): string | undefined {
  if (!listIndex) {
    listIndex = new Map();
    for (const option of TIME_ZONES) listIndex.set(option.id.toLowerCase(), option.id);
  }
  return listIndex.get(zone.toLowerCase());
}

/**
 * A usable IANA zone name for `candidate`, or null.
 *
 * Accepts "Area/Location" names Intl knows (any letter case; returned in
 * canonical case) and "UTC". Rejects what `isValidTimeZone` lets through but
 * must not be stored: raw offsets ("+03:00"), abbreviations ("EAT", "EST"),
 * empty or oversized strings.
 */
function normalizeTimeZone(candidate: unknown): string | null {
  if (typeof candidate !== 'string') return null;
  const zone = candidate.trim();
  if (!zone || zone.length > 64) return null;
  if (/^(?:utc|gmt|etc\/utc|etc\/gmt|zulu|etc\/zulu|universal|etc\/universal)$/i.test(zone)) return 'UTC';
  if (!ZONE_SHAPE.test(zone)) return null;
  const listed = listedZone(zone);
  if (listed) return listed;
  if (!isValidTimeZone(zone)) return null;
  let resolved: string | undefined;
  try {
    resolved = new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
  if (!resolved || resolved === zone) return zone;
  // Same name in another case ("africa/nairobi") → the canonical spelling.
  if (resolved.toLowerCase() === zone.toLowerCase()) return resolved;
  // A properly written alias ("US/Eastern") is kept as written; an alias in
  // odd case takes the engine's canonical name.
  return zone === zone.toLowerCase() ? resolved : zone;
}

/** Header clients send with the device's zone ("Europe/London"). Read with parseTimeZone; never trusted blindly. */
export const TIME_ZONE_HEADER = 'X-Time-Zone';

/**
 * Strict check for a zone a client sent: the normalised IANA name, or null
 * when it is not one (raw offsets, abbreviations, unknown or oversized
 * values). Use this to validate member input; resolveTimeZone adds the
 * fallback chain on top.
 */
export function parseTimeZone(candidate: unknown): string | null {
  return normalizeTimeZone(candidate);
}

/**
 * The first usable IANA zone among `candidates`, in order, falling back to
 * DEFAULT_TIMEZONE (Africa/Dar_es_Salaam) when none is usable. Typical chain:
 * request → member setting → city → country.
 *
 *   resolveTimeZone(req.query.tz, req.header('x-time-zone'), user.timeZone)
 *
 * Arrays are flattened, so a prepared list can be passed too.
 */
export function resolveTimeZone(
  ...candidates: Array<string | null | undefined | ReadonlyArray<string | null | undefined>>
): string {
  for (const candidate of candidates) {
    const list = Array.isArray(candidate) ? candidate : [candidate];
    for (const item of list) {
      const zone = normalizeTimeZone(item);
      if (zone) return zone;
    }
  }
  return DEFAULT_TIMEZONE;
}

/**
 * The zone the device or browser runs in, validated; DEFAULT_TIMEZONE when it
 * cannot be read (old engines, locked-down browsers, Hermes builds without
 * time zone data). Safe to call on Node, browsers and React Native / Hermes.
 * On the native app prefer expo-localization's calendar zone first:
 *   resolveTimeZone(getCalendars()[0]?.timeZone, deviceTimeZone())
 */
export function deviceTimeZone(): string {
  try {
    if (typeof Intl === 'undefined' || typeof Intl.DateTimeFormat !== 'function') return DEFAULT_TIMEZONE;
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return resolveTimeZone(zone);
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

/* ------------------------------ local days -------------------------------- */

/** Offset of `zone` from UTC at `ms`, in milliseconds (second precision). */
function offsetMs(ms: number, zone: string): number {
  const p = partsIn(new Date(ms), zone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/**
 * Wall-clock time in `zone` → UTC instant, resolved the same way in every
 * zone (like Temporal's "compatible"):
 *   - a repeated time (clocks went back) → the earlier occurrence, or the
 *     later one with `disambiguation: 'later'`;
 *   - a skipped time (clocks went forward) → moved forward by the length of
 *     the gap (New York 02:30 on 8 Mar 2026 → 03:30 EDT).
 *
 * Strict: returns null for anything that is not a real date and time
 * (2026-02-31, 25:00). Seconds are optional. Unknown zone → DEFAULT_TIMEZONE.
 * localToUtc gives the same result (with UTC instead of DEFAULT_TIMEZONE for
 * an unknown zone).
 */
export function wallClockToUtc(
  local: string,
  zone: string | null | undefined,
  disambiguation: 'earlier' | 'later' = 'earlier',
): Date | null {
  return wallClockIn(local, resolveTimeZone(zone), disambiguation);
}

/** wallClockToUtc for an already chosen zone (no fallback chain). */
function wallClockIn(local: string, tz: string, disambiguation: 'earlier' | 'later'): Date | null {
  if (typeof local !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(local.trim());
  if (!match) return null;
  const date = plainDateParts(match[1]!);
  const h = Number(match[2] ?? 0);
  const mi = Number(match[3] ?? 0);
  const s = Number(match[4] ?? 0);
  if (!date || h > 23 || mi > 59 || s > 59) return null;
  const naive = Date.UTC(date[0], date[1] - 1, date[2], h, mi, s);
  const before = naive - offsetMs(naive - DAY_MS, tz);
  const after = naive - offsetMs(naive + DAY_MS, tz);
  const fits = (t: number) => offsetMs(t, tz) === naive - t;
  const matches = [...new Set([before, after])].filter(fits).sort((a, b) => a - b);
  if (matches.length) return new Date(disambiguation === 'later' ? matches[matches.length - 1]! : matches[0]!);
  // Skipped time: read the wall clock with the offset from before the jump.
  return new Date(before);
}

/** The calendar date of `instant` in `zone`, "YYYY-MM-DD". Throws RangeError for an invalid instant. */
export function zonedDate(instant: InstantInput, zone: string | null | undefined): PlainDate {
  const value = toInstant(instant);
  if (Number.isNaN(value.getTime())) throw new RangeError(`Invalid instant: ${String(instant)}`);
  const p = partsIn(value, resolveTimeZone(zone));
  return formatPlainDate(p.year, p.month, p.day);
}

/**
 * The first instant of the local day `date` in `zone` (usually 00:00; where
 * midnight is skipped by a daylight-saving change, the moment the day begins,
 * e.g. 01:00). Use with nextDayStartIn as a half-open range [start, next).
 * Throws RangeError for anything that is not a real "YYYY-MM-DD" date.
 */
export function dayStartIn(date: PlainDate, zone: string | null | undefined): Date {
  requirePlainDate(date);
  return wallClockToUtc(`${date}T00:00:00`, zone, 'earlier')!;
}

/** The first instant of the local day after `date` in `zone`: the exclusive end of `date`. */
export function nextDayStartIn(date: PlainDate, zone: string | null | undefined): Date {
  return dayStartIn(addLocalDays(date, 1), zone);
}

/** `date` moved by `days` calendar days ("2026-12-31" + 1 → "2027-01-01"). No zone involved. */
export function addLocalDays(date: PlainDate, days: number): PlainDate {
  const [y, m, d] = requirePlainDate(date);
  if (!Number.isInteger(days)) throw new RangeError(`Days must be a whole number: ${String(days)}`);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return formatPlainDate(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
}

/**
 * Day of the week, 0 = Sunday … 6 = Saturday (as Activity.repeatDays).
 *   localWeekday('2026-12-19')              → 6, the calendar date itself;
 *   localWeekday(instant, 'America/New_York') → the weekday there.
 * A plain "YYYY-MM-DD" string is always read as a calendar date, never through a zone.
 */
export function localWeekday(date: PlainDate): number;
export function localWeekday(instant: InstantInput, zone: string | null | undefined): number;
export function localWeekday(value: InstantInput, zone?: string | null): number {
  const plain = typeof value === 'string' && PLAIN_DATE.test(value) ? value : zonedDate(value, zone);
  const [y, m, d] = requirePlainDate(plain);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * The UTC calendar days that overlap the local day `date` in `zone` (one or
 * two, in order). Data kept per UTC day (sports providers) is composed into a
 * member's day from these, then filtered to [dayStartIn, nextDayStartIn).
 */
export function utcDaysOverlapping(date: PlainDate, zone: string | null | undefined): PlainDate[] {
  const start = dayStartIn(date, zone);
  const lastMs = nextDayStartIn(date, zone).getTime() - 1;
  const first = zonedDate(start, 'UTC');
  const last = zonedDate(lastMs, 'UTC');
  const out = [first];
  while (out[out.length - 1]! < last) out.push(addLocalDays(out[out.length - 1]!, 1));
  return out;
}

/** True when `instant` falls on the local day `date` in `zone` (half-open). */
export function isOnLocalDay(instant: InstantInput, date: PlainDate, zone: string | null | undefined): boolean {
  const t = toInstant(instant).getTime();
  return t >= dayStartIn(date, zone).getTime() && t < nextDayStartIn(date, zone).getTime();
}

/* --------------------------- recurring schedules --------------------------- */

export type RepeatEvery = 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'CUSTOM';

export interface RecurrenceInput {
  /** The first session (an instant). Its wall-clock time in `timeZone` is kept for every session. */
  startsAt: InstantInput;
  /** Where it happens (activity.timezone). Unknown → DEFAULT_TIMEZONE. */
  timeZone: string | null | undefined;
  repeatEvery?: RepeatEvery | string | null;
  /** WEEKLY / FORTNIGHTLY: local weekdays, 0 = Sunday … 6 = Saturday. */
  repeatDays?: ReadonlyArray<number> | null;
  /** Last instant a session may start at (inclusive). */
  repeatUntil?: InstantInput | null;
  /** CUSTOM: the exact session instants. */
  customDates?: ReadonlyArray<InstantInput> | null;
  /** Defaults: 60 sessions, 183 local days after the first date. */
  maxSessions?: number;
  horizonDays?: number;
}

/**
 * Start instants of a recurring programme, generated on local calendar dates
 * in the venue zone so every session keeps the same local wall-clock time
 * across daylight-saving changes (never by adding 86 400 000 ms):
 *   - WEEKLY / FORTNIGHTLY: the chosen local weekdays, counting weeks
 *     (Sunday-based) from the week of the first date; fortnightly = every
 *     second week. The first date is included only when its weekday is chosen.
 *   - MONTHLY: the same day of the month as the first date. Months without
 *     that day (31st in April, 29–31 in February) are SKIPPED, not clamped,
 *     so a "31st of the month" programme never moves to the 30th.
 *   - CUSTOM: the given instants, de-duplicated and sorted.
 * A wall time that does not exist on a daylight-saving day moves forward by
 * the gap; a repeated one takes the earlier occurrence. The server and the
 * host previews use this same function, so they always agree.
 */
export function recurringStarts(input: RecurrenceInput): Date[] {
  const max = input.maxSessions ?? 60;
  if (input.repeatEvery === 'CUSTOM') {
    const times = (input.customDates ?? []).map((d) => toInstant(d).getTime()).filter((t) => !Number.isNaN(t));
    return [...new Set(times)].sort((a, b) => a - b).slice(0, max).map((t) => new Date(t));
  }
  const first = toInstant(input.startsAt);
  if (Number.isNaN(first.getTime())) return [];
  const tz = resolveTimeZone(input.timeZone);
  const p = partsIn(first, tz);
  const firstDate = formatPlainDate(p.year, p.month, p.day);
  const pad = (n: number) => String(n).padStart(2, '0');
  const clock = `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
  const at = (date: PlainDate) => wallClockIn(`${date}T${clock}`, tz, 'earlier')!;
  const until = input.repeatUntil != null ? toInstant(input.repeatUntil).getTime() : Number.POSITIVE_INFINITY;
  const lastDate = addLocalDays(firstDate, input.horizonDays ?? 183);
  const out: Date[] = [];
  if (input.repeatEvery === 'MONTHLY') {
    for (let i = 0; out.length < max && i < 1200; i++) {
      const monthIndex = p.month - 1 + i;
      const y = p.year + Math.floor(monthIndex / 12);
      const m = (monthIndex % 12) + 1;
      if (p.day > new Date(Date.UTC(y, m, 0)).getUTCDate()) continue; // no such day this month: skipped
      const date = formatPlainDate(y, m, p.day);
      if (date > lastDate) break;
      const start = at(date);
      if (start.getTime() > until) break;
      out.push(start);
    }
    return out;
  }
  const days = new Set((input.repeatDays ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6));
  if (!days.size) return [];
  const step = input.repeatEvery === 'FORTNIGHTLY' ? 2 : 1;
  const firstWeekday = localWeekday(firstDate);
  for (let i = 0; out.length < max; i++) {
    const date = addLocalDays(firstDate, i);
    if (date > lastDate) break;
    const week = Math.floor((i + firstWeekday) / 7);
    if (week % step !== 0 || !days.has((firstWeekday + i) % 7)) continue;
    const start = at(date);
    if (start.getTime() > until) break;
    out.push(start);
  }
  return out;
}

/** The schedule fields of the host forms (website builder, activity wizard, Android builder). */
export interface ScheduleForm {
  scheduleType: string;
  repeatEvery: RepeatEvery | string;
  repeatDays: ReadonlyArray<number>;
  /** YYYY-MM-DD, local to the venue. */
  startDate: string;
  /** HH:mm, local to the venue. Default 09:00. */
  startTime?: string | null;
  /** YYYY-MM-DD (inclusive), local to the venue. */
  repeatUntil?: string | null;
  customDates: ReadonlyArray<string>;
}

/**
 * What a host form sends to the API for a repeating schedule, as instants:
 * the first session at `startDate startTime`, the last allowed start at
 * `repeatUntil 23:59` and custom dates at `startTime`, all in the venue zone.
 * Null when the form is not a repeating schedule yet.
 */
export function recurrenceFromForm(f: ScheduleForm, zone: string | null | undefined): RecurrenceInput | null {
  if (f.scheduleType !== 'RECURRING' || !isPlainDate(f.startDate)) return null;
  const tz = resolveTimeZone(zone);
  const time = /^\d{2}:\d{2}$/.test(f.startTime ?? '') ? (f.startTime as string) : '09:00';
  const at = (date: string, clock: string) => wallClockToUtc(`${date}T${clock}`, tz);
  const startsAt = at(f.startDate, time);
  if (!startsAt) return null;
  const until = f.repeatUntil && isPlainDate(f.repeatUntil) ? at(f.repeatUntil, '23:59') : null;
  return {
    startsAt,
    timeZone: tz,
    repeatEvery: f.repeatEvery,
    repeatDays: f.repeatDays,
    repeatUntil: until,
    customDates: f.repeatEvery === 'CUSTOM' ? f.customDates.filter(isPlainDate).map((d) => at(d, time)).filter((d): d is Date => d !== null) : undefined,
  };
}

/**
 * The local dates a host form's repeating schedule will create. It runs the
 * same `recurringStarts` as the server (60 sessions, 183 days), so the preview
 * always equals the sessions the API saves.
 */
export function previewSessionDates(f: ScheduleForm, zone: string | null | undefined, limit = 60): PlainDate[] {
  const input = recurrenceFromForm(f, zone);
  if (!input) return [];
  return recurringStarts({ ...input, maxSessions: 60, horizonDays: 183 })
    .slice(0, limit)
    .map((start) => zonedDate(start, input.timeZone));
}

/* -------------------------------- display --------------------------------- */

export type WhenStyle = 'date' | 'datetime' | 'time' | 'weekday' | 'full';

export interface FormatWhenOptions {
  /** The member's zone (setting or device). Used alone for personal items: chats, notifications, scores. */
  viewerTz?: string | null;
  /** Where the thing happens. When set, the venue's time is shown first, with its zone label. */
  venueTz?: string | null;
  style?: WhenStyle;
  /** BCP 47 locale for month and weekday names. Default "en-GB". */
  locale?: string;
  /** Append the zone label ("GMT+3", "BST"). Default: true with a venue zone and a style that shows the time. */
  showZone?: boolean;
  /** With both zones: also show the member's own time when it differs. Default true. */
  showViewerTime?: boolean;
  /** Words after the member's time. Default "your time". */
  viewerLabel?: string;
}

const STYLE_OPTIONS: Record<WhenStyle, Intl.DateTimeFormatOptions> = {
  date: { day: 'numeric', month: 'short', year: 'numeric' },
  time: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  weekday: { weekday: 'short', day: 'numeric', month: 'short' },
  full: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  datetime: { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
};

function formatStyle(instant: Date, zone: string, style: WhenStyle, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { ...STYLE_OPTIONS[style], timeZone: zone }).format(instant);
  } catch {
    return new Intl.DateTimeFormat('en-GB', { ...STYLE_OPTIONS[style], timeZone: zone }).format(instant);
  }
}

/**
 * One way to show an instant everywhere (web, native, push text):
 *
 *   formatWhen(t, { viewerTz })                 → "Sat 19 Dec, 16:00"           (member's time)
 *   formatWhen(t, { venueTz, viewerTz })        → "Sat 19 Dec, 19:00 GMT+3 (16:00 your time)"
 *   formatWhen(t, { venueTz, viewerTz: same })  → "Sat 19 Dec, 19:00 GMT+3"
 *
 * The member's time repeats the day when it falls on another local date
 * ("(Fri 18 Dec, 23:00 your time)"). Deterministic for a given instant, zones
 * and ICU data, so server and browser render the same text when given the
 * same zones. Empty string for an invalid instant. Do not use for plain dates.
 */
export function formatWhen(instant: InstantInput, options: FormatWhenOptions = {}): string {
  const value = toInstant(instant);
  if (Number.isNaN(value.getTime())) return '';
  const style = options.style ?? 'datetime';
  const locale = options.locale ?? 'en-GB';
  const venue = options.venueTz ? normalizeTimeZone(options.venueTz) : null;
  const viewer = resolveTimeZone(options.viewerTz);
  const primary = venue ?? viewer;
  let text = formatStyle(value, primary, style, locale);
  const hasTime = style !== 'date' && style !== 'weekday';
  if (options.showZone ?? (Boolean(venue) && hasTime)) text += ` ${zoneLabel(value, primary)}`;
  if (venue && options.showViewerTime !== false) {
    const note = viewerTimeNote(value, venue, options.viewerTz, { locale, label: options.viewerLabel, dateOnly: style === 'date' || style === 'weekday' ? style : undefined });
    if (note) text += ` (${note})`;
  }
  return text;
}

/**
 * The member's own time for something happening in `venueTz`: "16:00 your time",
 * or "Fri 18 Dec, 23:00 your time" when it is another day for them. Empty when
 * either zone is missing or both zones show the same clock at that instant.
 * With `dateOnly` ("date" / "weekday") it only speaks up when the day differs.
 */
export function viewerTimeNote(
  instant: InstantInput,
  venueTz: string | null | undefined,
  viewerTz: string | null | undefined,
  options: { locale?: string; label?: string; dateOnly?: 'date' | 'weekday' } = {},
): string {
  const value = toInstant(instant);
  if (Number.isNaN(value.getTime()) || !venueTz || !viewerTz) return '';
  const venue = normalizeTimeZone(venueTz);
  const viewer = normalizeTimeZone(viewerTz);
  if (!venue || !viewer) return '';
  if (offsetMs(value.getTime(), venue) === offsetMs(value.getTime(), viewer)) return '';
  const sameDay = zonedDate(value, venue) === zonedDate(value, viewer);
  if (options.dateOnly && sameDay) return '';
  const style: WhenStyle = options.dateOnly ?? (sameDay ? 'time' : 'datetime');
  return `${formatStyle(value, viewer, style, options.locale ?? 'en-GB')} ${options.label ?? 'your time'}`;
}

/**
 * Where a listed thing happens: its own zone, else its city's, else its
 * country's (a country stored as "UTC" — the column default — counts as
 * unknown), else Dar es Salaam. Matches the API's placeZone.
 */
export function venueZoneOf(item: {
  timezone?: string | null;
  timeZone?: string | null;
  city?: { timezone?: string | null } | null;
  country?: { timezone?: string | null } | null;
} | null | undefined): string {
  const country = item?.country?.timezone;
  return resolveTimeZone(item?.timezone ?? item?.timeZone, item?.city?.timezone, country === 'UTC' ? null : country, DEFAULT_TIMEZONE);
}

/**
 * Local dates for a day strip ("Yesterday, Today, Tomorrow…") in `zone`:
 * `count` dates starting `from` days away from today there. Built on calendar
 * days, so a strip never skips or repeats a day around daylight-saving changes.
 */
export function localDayStrip(zone: string | null | undefined, from: number, count: number, now: InstantInput = Date.now()): PlainDate[] {
  const today = zonedDate(now, zone);
  return Array.from({ length: Math.max(0, count) }, (_, i) => addLocalDays(today, from + i));
}

/* ------------------------------ zone list --------------------------------- */

export interface TimeZoneOption {
  /** IANA identifier, what is stored. */
  id: string;
  /** What the picker shows: "City, Country". */
  label: string;
  /** Picker group. */
  region: 'Africa' | 'Europe' | 'Americas' | 'Asia' | 'Middle East' | 'Oceania' | 'Atlantic' | 'Indian Ocean' | 'UTC';
}

/**
 * Supported zones for pickers, especially the native one: Hermes does not
 * offer Intl.supportedValuesOf, so the list is static. Long-established IANA
 * names are used where a newer spelling exists (Europe/Kiev, Asia/Rangoon) so
 * that older Android ICU data accepts every entry. One entry per distinct
 * place a member is likely to search for; the label carries the search words.
 */
export const TIME_ZONES: ReadonlyArray<TimeZoneOption> = [
  // East Africa first: the platform's home region.
  { id: 'Africa/Dar_es_Salaam', label: 'Dar es Salaam, Tanzania', region: 'Africa' },
  { id: 'Africa/Nairobi', label: 'Nairobi, Kenya', region: 'Africa' },
  { id: 'Africa/Kampala', label: 'Kampala, Uganda', region: 'Africa' },
  { id: 'Africa/Kigali', label: 'Kigali, Rwanda', region: 'Africa' },
  { id: 'Africa/Bujumbura', label: 'Bujumbura, Burundi', region: 'Africa' },
  { id: 'Africa/Addis_Ababa', label: 'Addis Ababa, Ethiopia', region: 'Africa' },
  { id: 'Africa/Mogadishu', label: 'Mogadishu, Somalia', region: 'Africa' },
  { id: 'Africa/Djibouti', label: 'Djibouti', region: 'Africa' },
  { id: 'Africa/Asmara', label: 'Asmara, Eritrea', region: 'Africa' },
  { id: 'Africa/Juba', label: 'Juba, South Sudan', region: 'Africa' },
  { id: 'Africa/Khartoum', label: 'Khartoum, Sudan', region: 'Africa' },
  { id: 'Africa/Lusaka', label: 'Lusaka, Zambia', region: 'Africa' },
  { id: 'Africa/Harare', label: 'Harare, Zimbabwe', region: 'Africa' },
  { id: 'Africa/Blantyre', label: 'Lilongwe, Malawi', region: 'Africa' },
  { id: 'Africa/Maputo', label: 'Maputo, Mozambique', region: 'Africa' },
  { id: 'Africa/Lubumbashi', label: 'Lubumbashi, DR Congo', region: 'Africa' },
  { id: 'Africa/Kinshasa', label: 'Kinshasa, DR Congo', region: 'Africa' },
  { id: 'Africa/Brazzaville', label: 'Brazzaville, Congo', region: 'Africa' },
  { id: 'Africa/Johannesburg', label: 'Johannesburg, South Africa', region: 'Africa' },
  { id: 'Africa/Gaborone', label: 'Gaborone, Botswana', region: 'Africa' },
  { id: 'Africa/Windhoek', label: 'Windhoek, Namibia', region: 'Africa' },
  { id: 'Africa/Maseru', label: 'Maseru, Lesotho', region: 'Africa' },
  { id: 'Africa/Mbabane', label: 'Mbabane, Eswatini', region: 'Africa' },
  { id: 'Africa/Luanda', label: 'Luanda, Angola', region: 'Africa' },
  { id: 'Africa/Lagos', label: 'Lagos, Nigeria', region: 'Africa' },
  { id: 'Africa/Douala', label: 'Douala, Cameroon', region: 'Africa' },
  { id: 'Africa/Libreville', label: 'Libreville, Gabon', region: 'Africa' },
  { id: 'Africa/Ndjamena', label: "N'Djamena, Chad", region: 'Africa' },
  { id: 'Africa/Niamey', label: 'Niamey, Niger', region: 'Africa' },
  { id: 'Africa/Accra', label: 'Accra, Ghana', region: 'Africa' },
  { id: 'Africa/Abidjan', label: "Abidjan, Côte d'Ivoire", region: 'Africa' },
  { id: 'Africa/Lome', label: 'Lomé, Togo', region: 'Africa' },
  { id: 'Africa/Porto-Novo', label: 'Porto-Novo, Benin', region: 'Africa' },
  { id: 'Africa/Ouagadougou', label: 'Ouagadougou, Burkina Faso', region: 'Africa' },
  { id: 'Africa/Bamako', label: 'Bamako, Mali', region: 'Africa' },
  { id: 'Africa/Dakar', label: 'Dakar, Senegal', region: 'Africa' },
  { id: 'Africa/Banjul', label: 'Banjul, Gambia', region: 'Africa' },
  { id: 'Africa/Conakry', label: 'Conakry, Guinea', region: 'Africa' },
  { id: 'Africa/Freetown', label: 'Freetown, Sierra Leone', region: 'Africa' },
  { id: 'Africa/Monrovia', label: 'Monrovia, Liberia', region: 'Africa' },
  { id: 'Africa/Nouakchott', label: 'Nouakchott, Mauritania', region: 'Africa' },
  { id: 'Africa/Cairo', label: 'Cairo, Egypt', region: 'Africa' },
  { id: 'Africa/Tripoli', label: 'Tripoli, Libya', region: 'Africa' },
  { id: 'Africa/Tunis', label: 'Tunis, Tunisia', region: 'Africa' },
  { id: 'Africa/Algiers', label: 'Algiers, Algeria', region: 'Africa' },
  { id: 'Africa/Casablanca', label: 'Casablanca, Morocco', region: 'Africa' },
  { id: 'Atlantic/Cape_Verde', label: 'Praia, Cape Verde', region: 'Africa' },
  { id: 'Indian/Antananarivo', label: 'Antananarivo, Madagascar', region: 'Indian Ocean' },
  { id: 'Indian/Comoro', label: 'Moroni, Comoros', region: 'Indian Ocean' },
  { id: 'Indian/Mayotte', label: 'Mayotte', region: 'Indian Ocean' },
  { id: 'Indian/Mauritius', label: 'Port Louis, Mauritius', region: 'Indian Ocean' },
  { id: 'Indian/Reunion', label: 'Réunion', region: 'Indian Ocean' },
  { id: 'Indian/Mahe', label: 'Victoria, Seychelles', region: 'Indian Ocean' },
  { id: 'Indian/Maldives', label: 'Malé, Maldives', region: 'Indian Ocean' },

  { id: 'Europe/London', label: 'London, United Kingdom', region: 'Europe' },
  { id: 'Europe/Dublin', label: 'Dublin, Ireland', region: 'Europe' },
  { id: 'Europe/Lisbon', label: 'Lisbon, Portugal', region: 'Europe' },
  { id: 'Atlantic/Canary', label: 'Canary Islands, Spain', region: 'Europe' },
  { id: 'Atlantic/Reykjavik', label: 'Reykjavik, Iceland', region: 'Europe' },
  { id: 'Europe/Madrid', label: 'Madrid, Spain', region: 'Europe' },
  { id: 'Europe/Paris', label: 'Paris, France', region: 'Europe' },
  { id: 'Europe/Brussels', label: 'Brussels, Belgium', region: 'Europe' },
  { id: 'Europe/Amsterdam', label: 'Amsterdam, Netherlands', region: 'Europe' },
  { id: 'Europe/Luxembourg', label: 'Luxembourg', region: 'Europe' },
  { id: 'Europe/Berlin', label: 'Berlin, Germany', region: 'Europe' },
  { id: 'Europe/Zurich', label: 'Zurich, Switzerland', region: 'Europe' },
  { id: 'Europe/Vienna', label: 'Vienna, Austria', region: 'Europe' },
  { id: 'Europe/Rome', label: 'Rome, Italy', region: 'Europe' },
  { id: 'Europe/Malta', label: 'Valletta, Malta', region: 'Europe' },
  { id: 'Europe/Copenhagen', label: 'Copenhagen, Denmark', region: 'Europe' },
  { id: 'Europe/Oslo', label: 'Oslo, Norway', region: 'Europe' },
  { id: 'Europe/Stockholm', label: 'Stockholm, Sweden', region: 'Europe' },
  { id: 'Europe/Helsinki', label: 'Helsinki, Finland', region: 'Europe' },
  { id: 'Europe/Tallinn', label: 'Tallinn, Estonia', region: 'Europe' },
  { id: 'Europe/Riga', label: 'Riga, Latvia', region: 'Europe' },
  { id: 'Europe/Vilnius', label: 'Vilnius, Lithuania', region: 'Europe' },
  { id: 'Europe/Warsaw', label: 'Warsaw, Poland', region: 'Europe' },
  { id: 'Europe/Prague', label: 'Prague, Czechia', region: 'Europe' },
  { id: 'Europe/Bratislava', label: 'Bratislava, Slovakia', region: 'Europe' },
  { id: 'Europe/Budapest', label: 'Budapest, Hungary', region: 'Europe' },
  { id: 'Europe/Ljubljana', label: 'Ljubljana, Slovenia', region: 'Europe' },
  { id: 'Europe/Zagreb', label: 'Zagreb, Croatia', region: 'Europe' },
  { id: 'Europe/Belgrade', label: 'Belgrade, Serbia', region: 'Europe' },
  { id: 'Europe/Sarajevo', label: 'Sarajevo, Bosnia and Herzegovina', region: 'Europe' },
  { id: 'Europe/Skopje', label: 'Skopje, North Macedonia', region: 'Europe' },
  { id: 'Europe/Tirane', label: 'Tirana, Albania', region: 'Europe' },
  { id: 'Europe/Athens', label: 'Athens, Greece', region: 'Europe' },
  { id: 'Europe/Sofia', label: 'Sofia, Bulgaria', region: 'Europe' },
  { id: 'Europe/Bucharest', label: 'Bucharest, Romania', region: 'Europe' },
  { id: 'Europe/Chisinau', label: 'Chișinău, Moldova', region: 'Europe' },
  { id: 'Europe/Kiev', label: 'Kyiv, Ukraine', region: 'Europe' },
  { id: 'Europe/Minsk', label: 'Minsk, Belarus', region: 'Europe' },
  { id: 'Europe/Istanbul', label: 'Istanbul, Türkiye', region: 'Europe' },
  { id: 'Asia/Nicosia', label: 'Nicosia, Cyprus', region: 'Europe' },
  { id: 'Europe/Moscow', label: 'Moscow, Russia', region: 'Europe' },
  { id: 'Europe/Kaliningrad', label: 'Kaliningrad, Russia', region: 'Europe' },
  { id: 'Europe/Samara', label: 'Samara, Russia', region: 'Europe' },

  { id: 'Asia/Dubai', label: 'Dubai, United Arab Emirates', region: 'Middle East' },
  { id: 'Asia/Muscat', label: 'Muscat, Oman', region: 'Middle East' },
  { id: 'Asia/Qatar', label: 'Doha, Qatar', region: 'Middle East' },
  { id: 'Asia/Bahrain', label: 'Manama, Bahrain', region: 'Middle East' },
  { id: 'Asia/Kuwait', label: 'Kuwait City, Kuwait', region: 'Middle East' },
  { id: 'Asia/Riyadh', label: 'Riyadh, Saudi Arabia', region: 'Middle East' },
  { id: 'Asia/Aden', label: 'Aden, Yemen', region: 'Middle East' },
  { id: 'Asia/Baghdad', label: 'Baghdad, Iraq', region: 'Middle East' },
  { id: 'Asia/Tehran', label: 'Tehran, Iran', region: 'Middle East' },
  { id: 'Asia/Amman', label: 'Amman, Jordan', region: 'Middle East' },
  { id: 'Asia/Damascus', label: 'Damascus, Syria', region: 'Middle East' },
  { id: 'Asia/Beirut', label: 'Beirut, Lebanon', region: 'Middle East' },
  { id: 'Asia/Jerusalem', label: 'Jerusalem, Israel', region: 'Middle East' },
  { id: 'Asia/Gaza', label: 'Gaza, Palestine', region: 'Middle East' },

  { id: 'Asia/Tbilisi', label: 'Tbilisi, Georgia', region: 'Asia' },
  { id: 'Asia/Yerevan', label: 'Yerevan, Armenia', region: 'Asia' },
  { id: 'Asia/Baku', label: 'Baku, Azerbaijan', region: 'Asia' },
  { id: 'Asia/Kabul', label: 'Kabul, Afghanistan', region: 'Asia' },
  { id: 'Asia/Karachi', label: 'Karachi, Pakistan', region: 'Asia' },
  { id: 'Asia/Tashkent', label: 'Tashkent, Uzbekistan', region: 'Asia' },
  { id: 'Asia/Almaty', label: 'Almaty, Kazakhstan', region: 'Asia' },
  { id: 'Asia/Bishkek', label: 'Bishkek, Kyrgyzstan', region: 'Asia' },
  { id: 'Asia/Dushanbe', label: 'Dushanbe, Tajikistan', region: 'Asia' },
  { id: 'Asia/Ashgabat', label: 'Ashgabat, Turkmenistan', region: 'Asia' },
  { id: 'Asia/Yekaterinburg', label: 'Yekaterinburg, Russia', region: 'Asia' },
  { id: 'Asia/Kolkata', label: 'Mumbai, Delhi, Kolkata, India', region: 'Asia' },
  { id: 'Asia/Colombo', label: 'Colombo, Sri Lanka', region: 'Asia' },
  { id: 'Asia/Kathmandu', label: 'Kathmandu, Nepal', region: 'Asia' },
  { id: 'Asia/Thimphu', label: 'Thimphu, Bhutan', region: 'Asia' },
  { id: 'Asia/Dhaka', label: 'Dhaka, Bangladesh', region: 'Asia' },
  { id: 'Asia/Rangoon', label: 'Yangon, Myanmar', region: 'Asia' },
  { id: 'Asia/Novosibirsk', label: 'Novosibirsk, Russia', region: 'Asia' },
  { id: 'Asia/Bangkok', label: 'Bangkok, Thailand', region: 'Asia' },
  { id: 'Asia/Ho_Chi_Minh', label: 'Ho Chi Minh City, Hanoi, Vietnam', region: 'Asia' },
  { id: 'Asia/Phnom_Penh', label: 'Phnom Penh, Cambodia', region: 'Asia' },
  { id: 'Asia/Vientiane', label: 'Vientiane, Laos', region: 'Asia' },
  { id: 'Asia/Jakarta', label: 'Jakarta, Indonesia (West)', region: 'Asia' },
  { id: 'Asia/Makassar', label: 'Bali, Makassar, Indonesia (Central)', region: 'Asia' },
  { id: 'Asia/Jayapura', label: 'Jayapura, Indonesia (East)', region: 'Asia' },
  { id: 'Asia/Krasnoyarsk', label: 'Krasnoyarsk, Russia', region: 'Asia' },
  { id: 'Asia/Kuala_Lumpur', label: 'Kuala Lumpur, Malaysia', region: 'Asia' },
  { id: 'Asia/Singapore', label: 'Singapore', region: 'Asia' },
  { id: 'Asia/Brunei', label: 'Bandar Seri Begawan, Brunei', region: 'Asia' },
  { id: 'Asia/Manila', label: 'Manila, Philippines', region: 'Asia' },
  { id: 'Asia/Shanghai', label: 'Beijing, Shanghai, China', region: 'Asia' },
  { id: 'Asia/Hong_Kong', label: 'Hong Kong', region: 'Asia' },
  { id: 'Asia/Macau', label: 'Macau', region: 'Asia' },
  { id: 'Asia/Taipei', label: 'Taipei, Taiwan', region: 'Asia' },
  { id: 'Asia/Ulaanbaatar', label: 'Ulaanbaatar, Mongolia', region: 'Asia' },
  { id: 'Asia/Irkutsk', label: 'Irkutsk, Russia', region: 'Asia' },
  { id: 'Asia/Seoul', label: 'Seoul, South Korea', region: 'Asia' },
  { id: 'Asia/Pyongyang', label: 'Pyongyang, North Korea', region: 'Asia' },
  { id: 'Asia/Tokyo', label: 'Tokyo, Japan', region: 'Asia' },
  { id: 'Asia/Dili', label: 'Dili, Timor-Leste', region: 'Asia' },
  { id: 'Asia/Vladivostok', label: 'Vladivostok, Russia', region: 'Asia' },
  { id: 'Asia/Magadan', label: 'Magadan, Russia', region: 'Asia' },
  { id: 'Asia/Kamchatka', label: 'Petropavlovsk-Kamchatsky, Russia', region: 'Asia' },

  { id: 'Australia/Perth', label: 'Perth, Australia (WA)', region: 'Oceania' },
  { id: 'Australia/Darwin', label: 'Darwin, Australia (NT)', region: 'Oceania' },
  { id: 'Australia/Adelaide', label: 'Adelaide, Australia (SA)', region: 'Oceania' },
  { id: 'Australia/Brisbane', label: 'Brisbane, Australia (QLD)', region: 'Oceania' },
  { id: 'Australia/Sydney', label: 'Sydney, Canberra, Australia (NSW/ACT)', region: 'Oceania' },
  { id: 'Australia/Melbourne', label: 'Melbourne, Australia (VIC)', region: 'Oceania' },
  { id: 'Australia/Hobart', label: 'Hobart, Australia (TAS)', region: 'Oceania' },
  { id: 'Australia/Lord_Howe', label: 'Lord Howe Island, Australia', region: 'Oceania' },
  { id: 'Pacific/Port_Moresby', label: 'Port Moresby, Papua New Guinea', region: 'Oceania' },
  { id: 'Pacific/Guam', label: 'Guam', region: 'Oceania' },
  { id: 'Pacific/Noumea', label: 'Nouméa, New Caledonia', region: 'Oceania' },
  { id: 'Pacific/Guadalcanal', label: 'Honiara, Solomon Islands', region: 'Oceania' },
  { id: 'Pacific/Efate', label: 'Port Vila, Vanuatu', region: 'Oceania' },
  { id: 'Pacific/Fiji', label: 'Suva, Fiji', region: 'Oceania' },
  { id: 'Pacific/Auckland', label: 'Auckland, Wellington, New Zealand', region: 'Oceania' },
  { id: 'Pacific/Chatham', label: 'Chatham Islands, New Zealand', region: 'Oceania' },
  { id: 'Pacific/Tongatapu', label: "Nuku'alofa, Tonga", region: 'Oceania' },
  { id: 'Pacific/Apia', label: 'Apia, Samoa', region: 'Oceania' },
  { id: 'Pacific/Tarawa', label: 'Tarawa, Kiribati', region: 'Oceania' },
  { id: 'Pacific/Kiritimati', label: 'Kiritimati, Kiribati (Line Islands)', region: 'Oceania' },
  { id: 'Pacific/Tahiti', label: 'Papeete, Tahiti', region: 'Oceania' },
  { id: 'Pacific/Pago_Pago', label: 'Pago Pago, American Samoa', region: 'Oceania' },
  { id: 'Pacific/Honolulu', label: 'Honolulu, Hawaii, United States', region: 'Oceania' },

  { id: 'America/New_York', label: 'New York, Washington DC, United States (Eastern)', region: 'Americas' },
  { id: 'America/Detroit', label: 'Detroit, United States (Eastern)', region: 'Americas' },
  { id: 'America/Chicago', label: 'Chicago, Houston, United States (Central)', region: 'Americas' },
  { id: 'America/Denver', label: 'Denver, United States (Mountain)', region: 'Americas' },
  { id: 'America/Phoenix', label: 'Phoenix, Arizona, United States', region: 'Americas' },
  { id: 'America/Los_Angeles', label: 'Los Angeles, San Francisco, Seattle, United States (Pacific)', region: 'Americas' },
  { id: 'America/Anchorage', label: 'Anchorage, Alaska, United States', region: 'Americas' },
  { id: 'America/Toronto', label: 'Toronto, Ottawa, Montreal, Canada (Eastern)', region: 'Americas' },
  { id: 'America/Winnipeg', label: 'Winnipeg, Canada (Central)', region: 'Americas' },
  { id: 'America/Regina', label: 'Regina, Saskatchewan, Canada', region: 'Americas' },
  { id: 'America/Edmonton', label: 'Calgary, Edmonton, Canada (Mountain)', region: 'Americas' },
  { id: 'America/Vancouver', label: 'Vancouver, Canada (Pacific)', region: 'Americas' },
  { id: 'America/Halifax', label: 'Halifax, Canada (Atlantic)', region: 'Americas' },
  { id: 'America/St_Johns', label: "St. John's, Newfoundland, Canada", region: 'Americas' },
  { id: 'America/Mexico_City', label: 'Mexico City, Mexico', region: 'Americas' },
  { id: 'America/Cancun', label: 'Cancún, Mexico', region: 'Americas' },
  { id: 'America/Tijuana', label: 'Tijuana, Mexico', region: 'Americas' },
  { id: 'America/Guatemala', label: 'Guatemala City, Guatemala', region: 'Americas' },
  { id: 'America/Belize', label: 'Belize City, Belize', region: 'Americas' },
  { id: 'America/El_Salvador', label: 'San Salvador, El Salvador', region: 'Americas' },
  { id: 'America/Tegucigalpa', label: 'Tegucigalpa, Honduras', region: 'Americas' },
  { id: 'America/Managua', label: 'Managua, Nicaragua', region: 'Americas' },
  { id: 'America/Costa_Rica', label: 'San José, Costa Rica', region: 'Americas' },
  { id: 'America/Panama', label: 'Panama City, Panama', region: 'Americas' },
  { id: 'America/Havana', label: 'Havana, Cuba', region: 'Americas' },
  { id: 'America/Jamaica', label: 'Kingston, Jamaica', region: 'Americas' },
  { id: 'America/Nassau', label: 'Nassau, Bahamas', region: 'Americas' },
  { id: 'America/Port-au-Prince', label: 'Port-au-Prince, Haiti', region: 'Americas' },
  { id: 'America/Santo_Domingo', label: 'Santo Domingo, Dominican Republic', region: 'Americas' },
  { id: 'America/Puerto_Rico', label: 'San Juan, Puerto Rico', region: 'Americas' },
  { id: 'America/Barbados', label: 'Bridgetown, Barbados', region: 'Americas' },
  { id: 'America/Port_of_Spain', label: 'Port of Spain, Trinidad and Tobago', region: 'Americas' },
  { id: 'America/Bogota', label: 'Bogotá, Colombia', region: 'Americas' },
  { id: 'America/Lima', label: 'Lima, Peru', region: 'Americas' },
  { id: 'America/Guayaquil', label: 'Quito, Guayaquil, Ecuador', region: 'Americas' },
  { id: 'America/Caracas', label: 'Caracas, Venezuela', region: 'Americas' },
  { id: 'America/La_Paz', label: 'La Paz, Bolivia', region: 'Americas' },
  { id: 'America/Santiago', label: 'Santiago, Chile', region: 'Americas' },
  { id: 'America/Asuncion', label: 'Asunción, Paraguay', region: 'Americas' },
  { id: 'America/Argentina/Buenos_Aires', label: 'Buenos Aires, Argentina', region: 'Americas' },
  { id: 'America/Montevideo', label: 'Montevideo, Uruguay', region: 'Americas' },
  { id: 'America/Sao_Paulo', label: 'São Paulo, Rio de Janeiro, Brazil', region: 'Americas' },
  { id: 'America/Manaus', label: 'Manaus, Brazil (Amazon)', region: 'Americas' },
  { id: 'America/Guyana', label: 'Georgetown, Guyana', region: 'Americas' },
  { id: 'America/Paramaribo', label: 'Paramaribo, Suriname', region: 'Americas' },
  { id: 'Atlantic/Azores', label: 'Azores, Portugal', region: 'Atlantic' },
  { id: 'Atlantic/Bermuda', label: 'Hamilton, Bermuda', region: 'Atlantic' },
  { id: 'Atlantic/South_Georgia', label: 'South Georgia', region: 'Atlantic' },

  { id: 'UTC', label: 'Coordinated Universal Time (UTC)', region: 'UTC' },
];

/* --------------------------- zone picker helpers --------------------------- */

/** The list entry for a zone (any letter case), if it is in TIME_ZONES. */
export function findTimeZone(id: string | null | undefined): TimeZoneOption | undefined {
  if (!id) return undefined;
  const listed = listedZone(id);
  return listed ? TIME_ZONES.find((option) => option.id === listed) : undefined;
}

/** "Dar es Salaam, Tanzania" for a listed zone; otherwise the identifier made readable ("America/Argentina/Cordoba" → "Cordoba (America/Argentina)"). */
export function timeZoneDisplayName(id: string): string {
  const listed = findTimeZone(id);
  if (listed) return listed.label;
  const parts = id.split('/');
  const city = (parts.pop() ?? id).replace(/_/g, ' ');
  return parts.length ? `${city} (${parts.join('/').replace(/_/g, ' ')})` : city;
}

/** The zone's current offset as "UTC+3", "UTC−4:30", "UTC" — independent of locale data. */
export function utcOffsetLabel(zone: string, at: Date = new Date()): string {
  const minutes = Math.round(offsetMs(at.getTime(), resolveTimeZone(zone)) / 60_000);
  if (minutes === 0) return 'UTC';
  const sign = minutes > 0 ? '+' : '−';
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `UTC${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[_/,()−-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Picker search shared by the website and the app, so both find the same
 * zones: every word must match the label, the identifier or the current
 * offset ("london", "tanzania", "new york", "utc+9", "kyiv", "sao paulo").
 * Labels that start with the query come first; otherwise the list order
 * (East Africa first) is kept. An empty query returns the whole list.
 */
export function searchTimeZones(
  queryText: string,
  list: ReadonlyArray<TimeZoneOption> = TIME_ZONES,
  at: Date = new Date(),
): TimeZoneOption[] {
  const raw = String(queryText ?? '')
    .toLowerCase()
    .replace(/\bgmt\b/g, 'utc')
    .replace(/utc\s*([+\-\u2212])\s*(\d{1,2})(?::?(\d{2}))?/g, (_m, sign: string, h: string, m?: string) => ` utc${sign === '+' ? '+' : '\u2212'}${Number(h)}${m && m !== '00' ? `:${m}` : ''} `);
  const words = raw
    .split(/\s+/)
    .flatMap((word) => (/^utc[+\u2212]/.test(word) ? [word] : fold(word).split(' ')))
    .filter(Boolean);
  if (!words.length) return [...list];
  const q = fold(queryText ?? '');
  const scored: Array<{ option: TimeZoneOption; index: number; starts: boolean }> = [];
  list.forEach((option, index) => {
    const offset = utcOffsetLabel(option.id, at).toLowerCase();
    const tokens = `${fold(option.label)} ${fold(option.id)} ${option.region.toLowerCase()}`.split(' ');
    const matches = words.every((word) =>
      word.startsWith('utc') ? offset === word || (word === 'utc' && tokens.includes('utc')) : tokens.some((token) => token.startsWith(word)),
    );
    if (matches) scored.push({ option, index, starts: !!q && fold(option.label).startsWith(q) });
  });
  return scored.sort((a, b) => Number(b.starts) - Number(a.starts) || a.index - b.index).map((item) => item.option);
}

/* ------------------------- picker rows (web + app) ------------------------ */

/** One line of the time-zone picker (website and app use the same rows and order). */
export interface TimeZoneRow {
  key: string;
  /** null: Automatic (follow the phone). */
  id: string | null;
  title: string;
  /** The IANA identifier, or the detected zone for Automatic. */
  subtitle: string;
  /** "UTC+3", following daylight saving. */
  offset: string;
  /** Local time there right now, "14:05". */
  time: string;
  selected: boolean;
}

export interface TimeZoneRowsInput {
  query: string;
  /** The account's saved zone; null = Automatic. */
  saved: string | null | undefined;
  /** The device's zone (deviceTimeZone() on the web; expo-localization on the app). */
  detected: string;
  /** Translated "Automatic (detected: {{zone}})" already filled in. */
  automaticTitle: string;
  now?: Date;
}

// One clock formatter per zone: the list has over 200 rows and re-renders every 30 seconds.
const pickerClocks = new Map<string, Intl.DateTimeFormat>();
function timeIn(zone: string, now: Date): string {
  let clock = pickerClocks.get(zone);
  if (!clock) {
    try {
      clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    } catch {
      return '';
    }
    pickerClocks.set(zone, clock);
  }
  return clock.format(now);
}

/**
 * Rows for the picker: Automatic first (while not searching), then the saved
 * zone if it is not in the static list (chosen elsewhere), then the list —
 * filtered by the shared search so both platforms find the same zones.
 */
export function timeZonePickerRows({ query, saved, detected, automaticTitle, now = new Date() }: TimeZoneRowsInput): TimeZoneRow[] {
  const savedZone = parseTimeZone(saved);
  const rows: TimeZoneRow[] = [];
  const searching = query.trim().length > 0;
  if (!searching) {
    rows.push({ key: 'automatic', id: null, title: automaticTitle, subtitle: detected, offset: utcOffsetLabel(detected, now), time: timeIn(detected, now), selected: !savedZone });
    if (savedZone && !TIME_ZONES.some((option) => option.id === savedZone)) {
      rows.push(zoneRow(savedZone, timeZoneDisplayName(savedZone), true, now));
    }
  }
  for (const option of searchTimeZones(query, TIME_ZONES, now)) rows.push(zoneRow(option.id, option.label, option.id === savedZone, now));
  return rows;
}

function zoneRow(id: string, title: string, selected: boolean, now: Date): TimeZoneRow {
  return { key: id, id, title, subtitle: id.replace(/_/g, ' '), offset: utcOffsetLabel(id, now), time: timeIn(id, now), selected };
}

/** What the settings card shows for the current setting. */
export function timeZoneSummary(saved: string | null | undefined, detected: string, now: Date = new Date()) {
  const savedZone = parseTimeZone(saved);
  const zone = savedZone ?? detected;
  return {
    automatic: !savedZone,
    zone,
    name: timeZoneDisplayName(zone),
    offset: utcOffsetLabel(zone, now),
    time: timeIn(zone, now),
  };
}
