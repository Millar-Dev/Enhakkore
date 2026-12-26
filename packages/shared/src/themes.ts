/**
 * The colour themes that exist, in one list for the API, the website and the app.
 *
 * Only names and rules live here. The colours are in packages/design-tokens
 * (src/themes.ts), and a test there fails if the two ever differ, so this list
 * is always exactly the themes that are really built. To add one: build its
 * colours there, then add a line here. Administrators then find it in
 * Control centre → Theme Management, with its own switch.
 *
 * Red (deleting, signing out) and green (verified, success) belong to no theme:
 * they keep their meaning in all of them.
 */
export type ThemeMode = 'light' | 'dark';

export interface ThemeInfo {
  id: string;
  name: string;
  description: string;
  /** A theme with one mode keeps it, whatever the device or the person's light/dark choice. */
  modes: readonly ThemeMode[];
}

export const THEMES = [
  { id: 'monochrome', name: 'Monochrome', description: 'White pages in light mode, charcoal in dark mode, with warm amber accents.', modes: ['light', 'dark'] },
  { id: 'raspberry', name: 'Raspberry Pink', description: 'White or charcoal pages with raspberry pink buttons.', modes: ['light', 'dark'] },
  { id: 'midnight-horizon', name: 'Midnight Horizon', description: 'Navy blue with champagne gold. Always dark.', modes: ['dark'] },
  { id: 'champagne-night', name: 'Champagne Night', description: 'Ivory and ink with champagne gold.', modes: ['light', 'dark'] },
] as const satisfies readonly ThemeInfo[];

export type ThemeId = (typeof THEMES)[number]['id'];
export const THEME_IDS = THEMES.map((t) => t.id) as readonly ThemeId[];

/** For everyone who has not chosen, and where people go when their theme is switched off. It cannot be switched off. */
export const DEFAULT_THEME: ThemeId = 'monochrome';

export const isThemeId = (value: unknown): value is ThemeId => typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value);
export const themeInfo = (id: ThemeId): ThemeInfo => THEMES.find((t) => t.id === id)!;

/** Known themes only, in the list's own order, and always with the default. */
export function enabledThemesFrom(value: unknown): ThemeId[] {
  const on = new Set(Array.isArray(value) ? value : THEME_IDS);
  return THEME_IDS.filter((id) => id === DEFAULT_THEME || on.has(id));
}

/** The theme to draw: the person's own while it is available, otherwise the default. */
export const themeOrDefault = (chosen: unknown, enabled: readonly ThemeId[]): ThemeId => (isThemeId(chosen) && enabled.includes(chosen) ? chosen : DEFAULT_THEME);

/** What a theme can show: its only mode, or the wanted one. */
export const modeFor = (id: ThemeId, wanted: ThemeMode): ThemeMode => {
  const { modes } = themeInfo(id);
  return modes.includes(wanted) ? wanted : modes[0]!;
};

/** Sent to the website and the app. `mine` is only there for a signed-in member; null means never chosen. */
export interface ThemeState {
  enabled: ThemeId[];
  default: ThemeId;
  /** Goes up by one each time an administrator changes something. */
  version: number;
  mine?: ThemeId | null;
}

/** Control centre → Theme Management. */
export interface ThemeAdminState {
  themes: (ThemeInfo & { id: ThemeId; enabled: boolean; isDefault: boolean; /** Accounts that chose it. */ usedBy: number })[];
  version: number;
  lastChange: { by: string | null; at: string; theme: ThemeId; enabled: boolean } | null;
  canManage: boolean;
}
