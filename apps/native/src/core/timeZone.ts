import { deviceTimeZone as intlTimeZone, resolveTimeZone } from '@enhakkore/shared';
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
