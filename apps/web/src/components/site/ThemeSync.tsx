'use client';

import { useEffect, useLayoutEffect, useState } from 'react';
import { DEFAULT_THEME, themeInfo, type ThemeId } from '@enhakkore/shared';
import { useSession } from '@/lib/session';
import { followTheme, refreshThemes, whenMoved } from '@/lib/theme';

/** At most this often when somebody goes back and forth between tabs. */
const AGAIN_AFTER_MS = 15_000;

/**
 * Keeps the page in the person's theme. The theme is already on screen (the
 * script in <head> put it there); this asks in the background whether it is
 * still available: on arrival, after signing in, and on coming back to the tab.
 * Somebody whose theme was switched off is told so, once.
 */
export function ThemeSync() {
  const { user, status } = useSession();
  const userId = user?.id ?? null;

  const [gone, setGone] = useState<ThemeId | null>(null);

  // Before the browser paints: if React ever rebuilds the page after a hydration failure it wipes the theme
  // from <html>, and putting it back after the paint showed a frame of the default theme (a white flash).
  useLayoutEffect(() => followTheme(), []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    whenMoved((from) => { setGone(from); clearTimeout(timer); timer = setTimeout(() => setGone(null), 7000); });
    return () => { whenMoved(null); clearTimeout(timer); };
  }, []);

  useEffect(() => {
    if (status === 'loading') return;
    let last = 0;
    const ask = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < AGAIN_AFTER_MS) return;
      last = Date.now();
      void refreshThemes(userId);
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    addEventListener('online', ask);
    return () => {
      document.removeEventListener('visibilitychange', ask);
      removeEventListener('online', ask);
    };
  }, [status, userId]);

  if (!gone) return null;
  return (
    <p role="status" data-testid="theme-moved" className="animate-hero fixed inset-x-4 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-[70] mx-auto max-w-md rounded-2xl bg-white px-4 py-3 text-center text-[0.9rem] font-semibold text-ink shadow-xl ring-1 ring-black/10">
      {themeInfo(gone).name} is no longer available, so you are now using {themeInfo(DEFAULT_THEME).name}.
    </p>
  );
}
