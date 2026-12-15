'use client';

import { useCallback, useEffect, useState } from 'react';

import { DEFAULT_THEME, THEME_KEY, type ThemePreference } from './themeInit';

export { DEFAULT_THEME, THEME_KEY, type ThemePreference };

function resolve(pref: ThemePreference): 'light' | 'dark' {
  if (pref === 'system') return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  return pref;
}

function apply(pref: ThemePreference) {
  const root = document.documentElement;
  root.setAttribute('data-theme', resolve(pref));
  root.setAttribute('data-theme-pref', pref);
}

/** The saved theme choice and a setter that applies it at once (no reload). */
export function useTheme() {
  const [pref, setPref] = useState<ThemePreference>(DEFAULT_THEME);
  useEffect(() => {
    let saved: ThemePreference = DEFAULT_THEME;
    try {
      const v = localStorage.getItem(THEME_KEY);
      if (v === 'light' || v === 'dark' || v === 'system') saved = v;
    } catch { /* private mode */ }
    setPref(saved);
  }, []);
  useEffect(() => {
    if (pref !== 'system') return;
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const on = () => apply('system');
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [pref]);
  const choose = useCallback((next: ThemePreference) => {
    setPref(next);
    try { localStorage.setItem(THEME_KEY, next); } catch { /* private mode */ }
    apply(next);
  }, []);
  return { preference: pref, setPreference: choose };
}
