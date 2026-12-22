import { ApiError } from '@enhakkore/api-client';
import { DEFAULT_THEME, enabledThemesFrom, isThemeId, themeOrDefault, type ThemeId, type ThemeState } from '@enhakkore/shared';
import { useSyncExternalStore } from 'react';
import { api } from '../api';
import { getStore } from '../storage/store';

/*
 * The colour theme on this phone (docs/redesign/THEME-PREFERENCE.md). Light and
 * dark are a separate choice (src/redesign/themeChoice.ts).
 *
 * The phone draws what it has saved straight away, also offline. In the
 * background it asks the server which themes an administrator has switched on
 * and which one this member chose. A theme that was switched off becomes
 * Monochrome, on the screen and in what is saved.
 *
 * Signing out leaves the theme on the phone. `by` says whose choice it is, so
 * it is never saved to the account of the next person who signs in.
 */
const KEY = 'settings.colourTheme';
/**
 * `{ by, unsent }`: whose choice (null: made while signed out) and whether their account still has to
 * hear of it. Nothing here: nobody chose, the default is being shown.
 */
const CHOICE_KEY = 'settings.colourTheme.choice';
/** The last list the server sent, so the first frame and an offline start are right. */
const AVAILABLE_KEY = 'settings.colourTheme.available';

interface Choice {
  by: string | null;
  unsent: boolean;
}

/** What happened to a choice: saved, kept to send later, or no longer available. */
export type ChoiceResult = 'saved' | 'later' | 'unavailable';

const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Only used when the phone would not save (or has not opened its storage): lasts until the app closes. */
const memory = new Map<string, string>();
function read(key: string): string | undefined {
  if (memory.has(key)) return memory.get(key);
  try {
    return getStore().getString(key);
  } catch {
    return undefined;
  }
}
function write(key: string, value: string) {
  try {
    getStore().set(key, value);
    memory.delete(key);
  } catch {
    memory.set(key, value);
  }
}
function readJson<T>(key: string): T | null {
  try {
    return JSON.parse(read(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}

const savedChoice = (): Choice | null => readJson<Choice>(CHOICE_KEY);

let lastRaw: string | undefined;
let lastList: ThemeId[] = enabledThemesFrom(undefined);
/** The themes switched on, as last heard. Before the first answer: all of them. The same array until it changes. */
export function availableThemes(): ThemeId[] {
  const raw = read(AVAILABLE_KEY);
  if (raw !== lastRaw) {
    lastRaw = raw;
    lastList = enabledThemesFrom(readJson<ThemeState>(AVAILABLE_KEY)?.enabled);
  }
  return lastList;
}

/** The theme to draw. */
export const colourTheme = (): ThemeId => themeOrDefault(read(KEY), availableThemes());

export const useColourTheme = () => useSyncExternalStore(subscribe, colourTheme, colourTheme);
export const useAvailableThemes = () => useSyncExternalStore(subscribe, availableThemes, availableThemes);

function keep(theme: ThemeId, choice: Choice | null) {
  write(KEY, theme);
  write(CHOICE_KEY, JSON.stringify(choice));
}

/** Takes in what the server sent. True when it switched off the theme in use, which is now Monochrome. */
function receive(state: ThemeState): boolean {
  const before = read(KEY);
  write(AVAILABLE_KEY, JSON.stringify({ enabled: enabledThemesFrom(state.enabled), version: state.version }));
  if (!isThemeId(before) || availableThemes().includes(before)) return false;
  // The server has already moved the accounts that used it, so there is nothing to send.
  keep(DEFAULT_THEME, null);
  return true;
}

/** Goes up with every choice and every change of member, so a slow answer never undoes something newer. */
let turn = 0;

async function send(theme: ThemeId, by: string): Promise<ChoiceResult> {
  const mine = turn;
  try {
    const state = await api.themes.choose(theme);
    if (mine === turn) {
      keep(theme, { by, unsent: false });
      receive(state);
      tell();
    }
    return 'saved';
  } catch (error) {
    if (mine !== turn) return 'later';
    if (!(error instanceof ApiError) || error.status !== 409) return 'later'; // Offline, or the server is waking up: sent at the next check.
    keep(DEFAULT_THEME, null);
    tell();
    try {
      const state = await api.themes.mine();
      if (mine === turn) {
        receive(state);
        tell();
      }
    } catch {
      // The next check brings the list.
    }
    return 'unavailable';
  }
}

/** Someone picked a theme: drawn at once, saved on the phone, and sent to the account in the background. */
export async function chooseColourTheme(theme: ThemeId, member: string | null): Promise<ChoiceResult> {
  turn += 1;
  keep(theme, { by: member, unsent: true });
  tell();
  return member ? send(theme, member) : 'later';
}

/**
 * Asks the server what is available and what this member chose. Called at the
 * start, after signing in or out, when the app comes back to the front and when
 * the theme choices open. Never waited for. True when the theme in use was switched off.
 */
export async function syncColourTheme(member: string | null): Promise<boolean> {
  const mine = turn;
  let state: ThemeState;
  try {
    state = await (member ? api.themes.mine() : api.themes.available());
  } catch {
    return false;
  }
  if (mine !== turn) return false;
  const switchedOff = receive(state);
  if (member) {
    const choice = savedChoice();
    // Theirs, or made here while nobody was signed in. Never the choice of someone who used this phone before.
    const own = !!choice && (choice.by === member || choice.by === null);
    if (own && (choice.unsent || !state.mine)) {
      // Not in the account yet: send it. It stays on the screen meanwhile.
      const here = colourTheme();
      keep(here, { by: member, unsent: true });
      tell();
      return (await send(here, member)) === 'unavailable';
    }
    // The account decides. With nothing chosen there, someone new on this phone starts with the default.
    keep(themeOrDefault(state.mine, availableThemes()), state.mine ? { by: member, unsent: false } : null);
  }
  tell();
  return switchedOff && colourTheme() === DEFAULT_THEME;
}

/** Someone else signed in, or the member signed out: answers still on their way no longer count. */
export function colourThemeMemberChanged() {
  turn += 1;
}

/** Test hook: forgets what is only in memory, as when the app is closed. */
export function resetColourThemeForTests() {
  memory.clear();
  lastRaw = undefined;
  lastList = enabledThemesFrom(undefined);
  turn += 1;
}
