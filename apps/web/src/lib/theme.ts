'use client';

import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { DEFAULT_THEME, enabledThemesFrom, isThemeId, modeFor, themeInfo, themeOrDefault, type ThemeId, type ThemeMode, type ThemeState } from '@enhakkore/shared';
import { GUEST, colourKeys, newest, settle, type Available } from '@enhakkore/design-tokens/web-theme';
import { themeChoiceFrom, themeKeys, type ThemeChoice } from '@enhakkore/design-tokens/redesign';
import { ApiError, api } from './api';

/**
 * How the website looks for this person: a colour theme (saved on their account
 * too, so the app shows the same) and light, dark or system (this device only).
 *
 * What is on this device is shown at once, before the first paint; the account
 * and the list of available themes are asked for in the background.
 */

const memory = new Map<string, string | null>();
/** Browser storage, or this page's memory where the browser refuses to keep anything. */
const store = {
  get(key: string): string | null {
    if (memory.has(key)) return memory.get(key)!;
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key: string, value: string | null) {
    memory.delete(key);
    try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { memory.set(key, value); }
  },
};

export interface ThemeView {
  theme: ThemeId;
  choice: ThemeChoice;
  /** Light or dark as drawn now: a theme with one mode keeps it. */
  mode: ThemeMode;
  available: ThemeId[];
}

const listeners = new Set<() => void>();
let view: ThemeView | null = null;
/** Told when the person's theme was switched off while they were using it. */
let tellMoved: ((from: ThemeId) => void) | null = null;
export const whenMoved = (tell: ((from: ThemeId) => void) | null) => { tellMoved = tell; };

function available(): Available | null {
  let kept: unknown = null;
  try { kept = JSON.parse(store.get(colourKeys.list) ?? 'null'); } catch { /* unreadable: as if never heard */ }
  return newest(null, kept);
}

const deviceIsDark = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches;

function read(): ThemeView {
  // Before the first answer from the API: what the page itself was drawn with.
  const enabled = available()?.enabled ?? enabledThemesFrom(undefined);
  const theme = themeOrDefault(store.get(colourKeys.theme), enabled);
  const choice = themeChoiceFrom(store.get(themeKeys.web));
  return { theme, choice, mode: modeFor(theme, choice === 'system' ? (deviceIsDark() ? 'dark' : 'light') : choice), available: enabled };
}

/** Puts the page in the saved theme. */
function show() {
  view = read();
  const html = document.documentElement;
  if (html.dataset.palette !== view.theme) html.dataset.palette = view.theme;
  if (view.choice === 'system') delete html.dataset.theme;
  else if (html.dataset.theme !== view.choice) html.dataset.theme = view.choice;
  // The bar around the page (phones). It follows the page's own ground.
  const ground = getComputedStyle(document.body).backgroundColor;
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => { m.content = ground; });
  listeners.forEach((tell) => tell());
}

/** Fades from one look to the other, in one piece. At once when the person asked for less motion. */
function fade() {
  const go = () => flushSync(show);
  if (document.visibilityState === 'visible' && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(go);
  else go();
}

export const chooseMode = (choice: ThemeChoice) => { store.set(themeKeys.web, choice === 'system' ? null : choice); fade(); };

/** Shows the theme now and saves it on the account behind it. The answer says why, if it could not stay. */
export async function chooseColour(theme: ThemeId, userId: string | null): Promise<string | null> {
  store.set(colourKeys.theme, theme);
  store.set(colourKeys.unsent, userId ?? GUEST);
  fade();
  if (!userId) return null;
  return send(theme, userId);
}

async function send(theme: ThemeId, userId: string): Promise<string | null> {
  try {
    const answer = await api.put<ThemeState>('/me/theme', { theme });
    if (store.get(colourKeys.theme) === theme && store.get(colourKeys.unsent) !== null) store.set(colourKeys.unsent, null);
    keep(answer);
    return null;
  } catch (error) {
    if (error instanceof ApiError && error.code === 'theme_unavailable') {
      store.set(colourKeys.unsent, null);
      await refreshThemes(userId);
      return `${themeInfo(theme).name} is not available right now. You are using ${themeInfo(DEFAULT_THEME).name}.`;
    }
    // Offline or busy: it stays on this device and is sent next time.
    return null;
  }
}

const keep = (answer: ThemeState) => store.set(colourKeys.list, JSON.stringify({ enabled: enabledThemesFrom(answer.enabled), version: answer.version }));

let asking: { userId: string | null; done: Promise<void> } | null = null;
/** Asks which themes are available, and for this member's own. Never waited for by the page. */
export function refreshThemes(userId: string | null): Promise<void> {
  if (asking?.userId === userId) return asking.done;
  const first = asking?.done;
  const done = (async () => {
    await first; // somebody signed in or out meanwhile: one answer at a time
    const before = read().theme;
    const choiceBefore = store.get(colourKeys.theme);
    const answer = userId ? await api.get<ThemeState>('/me/theme') : await api.get<ThemeState>('/public/themes', { token: null, cache: 'no-cache' });
    // The person chose something while this was on its way: theirs is newer.
    if (store.get(colourKeys.theme) !== choiceBefore) return;
    keep(answer);
    const next = settle({ local: choiceBefore, unsent: store.get(colourKeys.unsent), userId }, answer);
    if (choiceBefore !== null || next.show !== DEFAULT_THEME) store.set(colourKeys.theme, next.show);
    if (next.show !== before) fade(); else show();
    if (isThemeId(choiceBefore) && next.show !== choiceBefore && !enabledThemesFrom(answer.enabled).includes(choiceBefore)) tellMoved?.(choiceBefore);
    if (next.send && userId) void send(next.send, userId);
    else if (userId) store.set(colourKeys.unsent, null);
  })().catch(() => undefined).finally(() => { if (asking?.done === done) asking = null; });
  asking = { userId, done };
  return done;
}

/** Keeps the page in step with other tabs and with the device. */
export function followTheme(): () => void {
  const other = (e: StorageEvent) => { if (e.key === null || e.key === themeKeys.web || Object.values<string>(colourKeys).includes(e.key)) show(); };
  const device = matchMedia('(prefers-color-scheme: dark)');
  show();
  addEventListener('storage', other);
  addEventListener('pageshow', show);
  device.addEventListener('change', show);
  return () => {
    removeEventListener('storage', other);
    removeEventListener('pageshow', show);
    device.removeEventListener('change', show);
  };
}

/** The current look, or null until the browser has said (the server cannot know it). */
export const useTheme = () => useSyncExternalStore<ThemeView | null>((tell) => { listeners.add(tell); return () => listeners.delete(tell); }, () => (view ??= read()), () => null);
