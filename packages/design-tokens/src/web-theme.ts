import { THEME_IDS, enabledThemesFrom, isThemeId, themeOrDefault, type ThemeId, type ThemeState } from '../../shared/src/themes';
import { themeKeys } from './redesign/themeChoice';

/**
 * The website's rules for which colour theme to show. Pure, so they can be
 * tested here; apps/web/src/lib/theme.ts does the reading, saving and asking.
 */

/** Where the browser keeps it. Light/dark has its own key (`themeKeys.web`). */
export const colourKeys = {
  /** The theme shown on this device. */
  theme: 'enhakkore.colour-theme',
  /** The list of available themes this browser last received. */
  list: 'enhakkore.themes',
  /** A choice the account does not have yet: whose it is, or "guest" when made signed out. */
  unsent: 'enhakkore.colour-theme.unsent',
} as const;
export const GUEST = 'guest';

export type Available = Pick<ThemeState, 'enabled' | 'version'>;

/** The newer of what the page was built with and what this browser last heard. */
export function newest(page: Available | null | undefined, kept: unknown): Available | null {
  const k = kept as Partial<Available> | null;
  const known = k && Array.isArray(k.enabled) && typeof k.version === 'number' ? { enabled: enabledThemesFrom(k.enabled), version: k.version } : null;
  const now = page ? { enabled: enabledThemesFrom(page.enabled), version: page.version } : null;
  if (!known || !now) return now ?? known;
  return known.version > now.version ? known : now;
}

/**
 * What to show and what to send, once the API has answered.
 *  - A choice made here that the account does not have yet is sent.
 *  - Otherwise the account's own choice is shown, on every device.
 *  - A member who never chose gets the default, also on a browser where
 *    somebody else had chosen another theme.
 *  - A theme that is switched off always becomes the default.
 */
export function settle(now: { local: unknown; unsent: string | null; userId: string | null }, answer: ThemeState): { show: ThemeId; send: ThemeId | null } {
  const enabled = enabledThemesFrom(answer.enabled);
  const local = themeOrDefault(now.local, enabled);
  if (!now.userId) return { show: local, send: null };
  const own = answer.mine ?? null;
  const waiting = now.unsent === now.userId || (now.unsent === GUEST && !own);
  if (waiting && isThemeId(now.local)) return { show: local, send: local };
  return { show: themeOrDefault(own, enabled), send: null };
}

/**
 * Runs in <head> before the first paint, so the right theme is there from the
 * first frame. A theme known to be switched off is not shown even once.
 */
export function colourBootScript(page: Available | null | undefined): string {
  return `(function(){try{var d=document.documentElement,s=localStorage,p=${JSON.stringify(page ? { enabled: enabledThemesFrom(page.enabled), version: page.version } : null)},k=null;`
    + `try{k=JSON.parse(s.getItem(${JSON.stringify(colourKeys.list)}))}catch(e){}`
    + `var a=k&&k.enabled&&k.enabled.indexOf&&(!p||k.version>p.version)?k:p,t=s.getItem(${JSON.stringify(colourKeys.theme)}),m=s.getItem(${JSON.stringify(themeKeys.web)});`
    + `if(a&&a===p)s.setItem(${JSON.stringify(colourKeys.list)},JSON.stringify(p));`
    + `if(m==="light"||m==="dark")d.dataset.theme=m;`
    + `if(t&&${JSON.stringify(THEME_IDS)}.indexOf(t)>=0&&(!a||a.enabled.indexOf(t)>=0))d.dataset.palette=t;`
    + `}catch(e){}})()`;
}
