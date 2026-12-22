import type { RedesignTheme } from './tokens';

/**
 * Light, Dark or System: one person's choice on one device (docs/redesign/THEME-PREFERENCE.md).
 * The rules live here so the website and the app agree. Reading and saving is each platform's own.
 */
export type ThemeChoice = 'system' | RedesignTheme;
export const themeChoices: readonly ThemeChoice[] = ['light', 'dark', 'system'];

/** Where each platform keeps it. */
export const themeKeys = { web: 'enhakkore.theme', app: 'settings.theme' } as const;

/** Whatever was saved, as a choice. Nothing saved, or anything unknown, follows the device. */
export const themeChoiceFrom = (saved: unknown): ThemeChoice => (saved === 'light' || saved === 'dark' ? saved : 'system');

/** The theme to draw. */
export const themeFor = (choice: ThemeChoice, deviceIsDark: boolean): RedesignTheme => (choice === 'system' ? (deviceIsDark ? 'dark' : 'light') : choice);

/** The website runs this before its first paint, so a saved choice never flashes the other theme. */
export const themeBootScript = `try{var t=localStorage.getItem(${JSON.stringify(themeKeys.web)});if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;
