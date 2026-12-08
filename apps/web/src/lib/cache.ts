/**
 * Last-seen copies of public lists, kept on this device so a page can show
 * what it showed last time straight away while the fresh copy loads.
 *
 * Only public, non-personal responses go here. The copy is always replaced by
 * the live answer as soon as it arrives, and anything older than a day is
 * ignored. Storage can be missing or full (private windows); then the page
 * simply waits for the network as before.
 */
const PREFIX = 'enh:c:';
const MAX_AGE = 24 * 60 * 60 * 1000;

export function readCache<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const { t, v } = JSON.parse(raw) as { t: number; v: T };
    return Date.now() - t < MAX_AGE ? v : null;
  } catch {
    return null;
  }
}

export function writeCache<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify({ t: Date.now(), v: value }));
  } catch {
    // Storage full or blocked: drop the oldest copies once, then give up quietly.
    try {
      Object.keys(window.localStorage).filter((k) => k.startsWith(PREFIX)).forEach((k) => window.localStorage.removeItem(k));
    } catch { /* ignore */ }
  }
}
