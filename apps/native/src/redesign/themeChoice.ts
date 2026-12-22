import { themeChoiceFrom, themeKeys, type ThemeChoice } from '@enhakkore/design-tokens/redesign';
import { useSyncExternalStore } from 'react';
import { Appearance } from 'react-native';
import { getStore } from '@/core/storage/store';

/*
 * The theme choice on this phone (docs/redesign/THEME-PREFERENCE.md). It lives in the
 * encrypted settings store under its own key, so signing out leaves it alone.
 */

const listeners = new Set<() => void>();
/** Set only when the phone would not save: the choice then lasts until the app closes. */
let unsaved: ThemeChoice | null = null;

export function savedTheme(): ThemeChoice {
  if (unsaved) return unsaved;
  try {
    return themeChoiceFrom(getStore().getString(themeKeys.app));
  } catch {
    return 'system';
  }
}

/** Keeps the phone's own pieces (date pickers, dialogs, the keyboard on iPhone) in the same theme. */
export function applySavedTheme() {
  const choice = savedTheme();
  // The web preview has no such setting.
  Appearance.setColorScheme?.(choice === 'system' ? 'auto' : choice);
}

/** Applies at once and is remembered. */
export function chooseTheme(choice: ThemeChoice) {
  unsaved = null;
  try {
    getStore().set(themeKeys.app, choice);
  } catch {
    unsaved = choice;
  }
  applySavedTheme();
  listeners.forEach((tell) => tell());
}

export const useThemeChoice = () => useSyncExternalStore((tell) => { listeners.add(tell); return () => listeners.delete(tell); }, savedTheme, savedTheme);
