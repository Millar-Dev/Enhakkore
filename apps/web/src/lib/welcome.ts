const SKIP_KEY = 'enh.welcome.skipped';

/** Remembers on this device that the member chose Skip on Get Started, so they are not sent back. */
export function markWelcomeSkipped() {
  try { window.localStorage.setItem(SKIP_KEY, '1'); } catch { /* private mode */ }
}
export function welcomeSkipped() {
  try { return window.localStorage.getItem(SKIP_KEY) === '1'; } catch { return false; }
}
