'use client';

import { palettes, themeChoiceFrom, themeChoices, themeKeys, type RedesignTheme, type ThemeChoice } from '@enhakkore/design-tokens/redesign';
import { useEffect, useId, useSyncExternalStore, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { Icon } from './base';
import { lessMotion } from './spring';

/*
 * The theme choice on this device. Only redesigned pages may use it: a page that
 * is still drawn for one theme must never get data-theme.
 */

const listeners = new Set<() => void>();
/** Set only when the browser would not save: the choice then lasts until the page closes. */
let unsaved: ThemeChoice | null = null;

function saved(): ThemeChoice {
  if (unsaved) return unsaved;
  try { return themeChoiceFrom(localStorage.getItem(themeKeys.web)); } catch { return 'system'; }
}

function show(choice: ThemeChoice) {
  const html = document.documentElement;
  if (choice === 'system') delete html.dataset.theme; else html.dataset.theme = choice;
  listeners.forEach((tell) => tell());
}

/** Applies at once and is remembered. The page fades across, unless the person asked for less motion. */
export function chooseTheme(choice: ThemeChoice) {
  unsaved = null;
  try {
    if (choice === 'system') localStorage.removeItem(themeKeys.web); else localStorage.setItem(themeKeys.web, choice);
  } catch { unsaved = choice; }
  const go = () => flushSync(() => show(choice));
  if (!lessMotion() && document.startViewTransition) document.startViewTransition(go); else go();
}

/** The choice, or null until the browser has said (the server cannot know it). */
export const useThemeChoice = () => useSyncExternalStore<ThemeChoice | null>((tell) => { listeners.add(tell); return () => listeners.delete(tell); }, saved, () => null);

/** Put on every redesigned page: keeps it in the chosen theme, also when another tab changes it. */
export function useChosenTheme() {
  useEffect(() => {
    const again = () => show(saved());
    const other = (e: StorageEvent) => { if (e.key === themeKeys.web || e.key === null) { unsaved = null; again(); } };
    again();
    addEventListener('storage', other);
    addEventListener('pageshow', again);
    return () => {
      removeEventListener('storage', other);
      removeEventListener('pageshow', again);
      delete document.documentElement.dataset.theme;
    };
  }, []);
}

/** A small screen drawn in one theme's own colours. */
function Mini({ theme }: { theme: RedesignTheme }) {
  const c = palettes[theme];
  return (
    <span className="en-mini" style={{ background: c.background, '--line': c.text, '--soft': c.fill, '--main': c.accent } as CSSProperties}>
      <i /><i /><i /><i />
    </span>
  );
}

/**
 * Light, Dark and System as three small screens. NOT SHOWN TO MEMBERS YET: it
 * goes into Profile, Settings when the real pages support both themes.
 */
export function ThemePicker({ label, words }: { label: string; words: Record<ThemeChoice, string> }) {
  const name = useId();
  const chosen = useThemeChoice();
  return (
    <div className="en-themes" role="radiogroup" aria-label={label}>
      {themeChoices.map((key) => (
        <label key={key} data-chosen={key === chosen}>
          <input type="radio" name={name} className="en-only-read" checked={key === chosen} onChange={() => chooseTheme(key)} />
          <span className="en-theme-screen" aria-hidden="true">
            {key === 'system' ? <><Mini theme="light" /><Mini theme="dark" /></> : <Mini theme={key} />}
            <span className="en-theme-tick"><Icon name="check" size={16} /></span>
          </span>
          {words[key]}
        </label>
      ))}
    </div>
  );
}
