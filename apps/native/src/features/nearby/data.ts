import type { NearbyState } from '@enhakkore/api-client';

/**
 * Enhakkore Nearby in the app: the same rules and endpoints as the website's
 * /account/nearby. Off by default; turning it on and sharing the location are
 * two separate steps. Only while the app is open on screen; never in the
 * background. Nobody's coordinates are ever shown, only a distance band.
 */

export const BANDS = ['LT250', 'LT500', 'LT1000', 'LT2000', 'NEARBY'] as const;

/** i18n key for a distance band; anything unknown reads as plain "Nearby". */
export function bandKey(band: string): string {
  return `nearby.band.${(BANDS as readonly string[]).includes(band) ? band : 'NEARBY'}`;
}

/** The radius as a band label key when one exists, e.g. 500 → LT500. */
export function radiusKey(radiusM: number): string | null {
  return (BANDS as readonly string[]).includes(`LT${radiusM}`) ? `nearby.band.LT${radiusM}` : null;
}

export type NearbyStatus = 'loading' | 'off' | 'paused' | 'invisible' | 'needsLocation' | 'active';

/** One word for where Nearby stands, as the website shows it. */
export function statusOf(state: NearbyState | undefined, phoneDenied: boolean): NearbyStatus {
  const s = state?.settings;
  if (!s) return 'loading';
  if (s.status === 'OFF') return 'off';
  if (s.status === 'PAUSED') return 'paused';
  if (s.invisible) return 'invisible';
  if (phoneDenied || s.locationPermission === 'DENIED' || !state.location) return 'needsLocation';
  return 'active';
}

/** Whether the app should be reading the position right now (while open on screen). */
export function shouldDetect(state: NearbyState | undefined, granted: boolean): boolean {
  const s = state?.settings;
  return !!s && !!state.config.enabled && state.eligible && s.status === 'ACTIVE' && !s.invisible && s.autoDetect && state.config.autoDetect && granted;
}

/** How often to check while open: never faster than the server accepts, never more than once a minute. */
export function detectEveryMs(state: NearbyState | undefined): number {
  return Math.max(60, state?.config.minUpdateIntervalSec ?? 60) * 1000;
}

/** What is sent: rounded accuracy, never below 0, and a broken (0, 0) reading is not sent at all. */
export function positionToSend(coords: { latitude: number; longitude: number; accuracy: number | null }): { lat: number; lng: number; accuracy: number } | null {
  if (Math.abs(coords.latitude) < 1e-6 && Math.abs(coords.longitude) < 1e-6) return null;
  return { lat: coords.latitude, lng: coords.longitude, accuracy: Math.min(100_000, Math.max(0, Math.round(coords.accuracy ?? 1000))) };
}

export const REPORT_REASONS = ['harassment', 'fake', 'inappropriate', 'spam'] as const;

export const SWITCHES = ['autoDetect', 'notify', 'sharedInterestAlerts', 'showPhoto', 'showUsername', 'showInterests', 'invisible'] as const;
