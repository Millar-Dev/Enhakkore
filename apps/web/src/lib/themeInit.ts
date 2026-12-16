/** Theme constants shared by the inline init script (server) and the useTheme hook (client). */

export type ThemePreference = 'light' | 'dark' | 'system';

export const THEME_KEY = 'enh-theme';

/**
 * Navy and gold is the website's look, so "dark" (navy) is the default for
 * everyone who has not chosen. "Light" is the ivory variant with navy type and
 * gold accents; "System" follows prefers-color-scheme. Admin pins light.
 */
export const DEFAULT_THEME: ThemePreference = 'dark';

/** Inline, runs before paint. Keep it tiny and dependency-free. */
export const THEME_INIT = `(function(){try{var p=localStorage.getItem('${THEME_KEY}')||'${DEFAULT_THEME}';var d=p==='dark'||(p==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.setAttribute('data-theme',d?'dark':'light');document.documentElement.setAttribute('data-theme-pref',p)}catch(e){document.documentElement.setAttribute('data-theme','${DEFAULT_THEME === 'dark' ? 'dark' : 'light'}')}})();`;

