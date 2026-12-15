import { deviceTimeZone as intlTimeZone, formatWhen, parseTimeZone, resolveTimeZone, viewerTimeNote, type WhenStyle } from '@enhakkore/shared';
import { getCalendars } from 'expo-localization';

/**
 * The phone's time zone: expo-localization's calendar zone first (the
 * operating system's setting), then the JavaScript engine's (Hermes Intl),
 * then Africa/Dar_es_Salaam. Always a valid IANA name.
 *
 * Read again at most once a minute, so a member who lands in another country
 * sees their new zone without restarting the app, and requests stay cheap.
 */
const TTL_MS = 60_000;
let cached: { zone: string; at: number } | null = null;

export function deviceTimeZone(now: number = Date.now()): string {
  if (cached && now - cached.at < TTL_MS) return cached.zone;
  let system: string | null | undefined;
  try {
    system = getCalendars()[0]?.timeZone;
  } catch {
    system = undefined;
  }
  const zone = resolveTimeZone(system, intlTimeZone());
  cached = { zone, at: now };
  return zone;
}

/** Tests only: forget the cached zone. */
export function resetDeviceTimeZone() {
  cached = null;
}

/**
 * The member's zone for personal times (chats, notifications, bookings, scores):
 * the zone saved on the account (Me → Time zone), else the phone's.
 *
 * Read from the signed-in profile the session keeps on the phone, so formatters
 * can call it without a React context; the session rewrites that copy whenever
 * the profile changes, and a changed copy is parsed again.
 */
const USER_KEY = 'enhakkore.user';
let savedCache: { raw: string | null; zone: string | null } = { raw: null, zone: null };

export function memberTimeZone(now: number = Date.now()): string {
  let raw: string | null = null;
  try {
    // Imported lazily so this file stays usable in tests that do not set up storage.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getStore } = require('./storage/store') as typeof import('./storage/store');
    raw = getStore().getString(USER_KEY) ?? null;
  } catch {
    raw = null;
  }
  if (raw !== savedCache.raw) {
    let zone: string | null = null;
    try {
      zone = parseTimeZone((raw ? (JSON.parse(raw) as { timeZone?: string | null }) : null)?.timeZone ?? null);
    } catch {
      zone = null;
    }
    savedCache = { raw, zone };
  }
  return savedCache.zone ?? deviceTimeZone(now);
}

/**
 * A venue time on the phone, the same rule as the website:
 * "Sat 19 Dec, 19:00 GMT+3 (16:00 your time)" — the venue's clock with its zone
 * label, and the member's own time when their clock differs.
 */
export function venueWhen(
  iso: string,
  venueTz: string | null | undefined,
  options: { locale?: string; style?: WhenStyle; yourTime?: string; viewerTz?: string } = {},
): string {
  return formatWhen(iso, {
    venueTz: resolveTimeZone(venueTz),
    viewerTz: options.viewerTz ?? memberTimeZone(),
    style: options.style ?? 'datetime',
    locale: options.locale,
    viewerLabel: options.yourTime,
  });
}

/** Only the member's own time for a venue time shown elsewhere on screen ("16:00 your time"), or "" when it matches. */
export function yourTimeNote(iso: string, venueTz: string | null | undefined, options: { locale?: string; yourTime?: string; viewerTz?: string } = {}): string {
  return viewerTimeNote(iso, resolveTimeZone(venueTz), options.viewerTz ?? memberTimeZone(), { locale: options.locale, label: options.yourTime });
}
