/** Theme constants shared by the inline init script (server) and the useTheme hook (client). */

export type ThemePreference = 'light' | 'dark' | 'system';

export const THEME_KEY = 'enh-theme';

/**
 * Light is the default. "System" follows prefers-color-scheme. While pages
 * are still being migrated to the ds-* tokens, only migrated surfaces (the
 * navigation, footer, shared primitives and redesigned pages) turn dark.
 */
export const DEFAULT_THEME: ThemePreference = 'light';

/** Inline, runs before paint. Keep it tiny and dependency-free. */
export const THEME_INIT = `(function(){try{var p=localStorage.getItem('${THEME_KEY}')||'${DEFAULT_THEME}';var d=p==='dark'||(p==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.setAttribute('data-theme',d?'dark':'light');document.documentElement.setAttribute('data-theme-pref',p)}catch(e){document.documentElement.setAttribute('data-theme','light')}})();`;

