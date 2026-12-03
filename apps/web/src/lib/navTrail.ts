/**
 * Whether this tab has come from another Enhakkore page, so a Back button can
 * return to the page the person came from (and only fall back to a fixed page
 * when they arrived from outside: a shared link, a new tab).
 *
 * Moves inside the app are counted; a full page load (a link that reloads,
 * `location.href = …`, a refresh) still counts when the previous page was
 * Enhakkore, which the browser tells us through `document.referrer`.
 */
let moves = 0;
export const noteNavigation = () => { moves += 1; };

function cameFromOurPage() {
  try {
    if (!document.referrer) return false;
    const from = new URL(document.referrer);
    return from.origin === window.location.origin && from.pathname + from.search !== window.location.pathname + window.location.search;
  } catch { return false; }
}

export const cameFromInsideApp = () => typeof window !== 'undefined' && window.history.length > 1 && (moves > 0 || cameFromOurPage());

/*
 * The page before this one, kept for the tab (it survives full page loads),
 * so a Back button with a fixed destination can step back in history when
 * that destination is where the person just was, instead of stacking a copy.
 */
const KEY = 'enh.trail';
const here = () => window.location.pathname + window.location.search;

/** Called on every page (first load included). Pages that only redirect (…/open) are skipped. */
export function rememberPage() {
  if (typeof window === 'undefined' || /\/open$/.test(window.location.pathname)) return;
  try {
    const t = JSON.parse(sessionStorage.getItem(KEY) || '{}') as { cur?: string; prev?: string };
    const now = here();
    if (t.cur === now) return;
    sessionStorage.setItem(KEY, JSON.stringify({ prev: t.cur, cur: now }));
  } catch { /* private mode */ }
}

export function previousPage(): string | null {
  try { return (JSON.parse(sessionStorage.getItem(KEY) || '{}') as { prev?: string }).prev ?? null; } catch { return null; }
}
