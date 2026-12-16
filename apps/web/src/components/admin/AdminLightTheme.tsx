'use client';

import { useEffect } from 'react';
import { DEFAULT_THEME, THEME_KEY } from '@/lib/themeInit';

/** Pins data-theme="light" on <html> while an admin page is open (sheets and dialogs render under <body>). */
export function AdminLightTheme() {
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', 'light');
    return () => {
      let pref: string = DEFAULT_THEME;
      try { pref = localStorage.getItem(THEME_KEY) || DEFAULT_THEME; } catch { /* private mode */ }
      const dark = pref === 'dark' || (pref === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
      root.setAttribute('data-theme', dark ? 'dark' : 'light');
    };
  }, []);
  return null;
}
