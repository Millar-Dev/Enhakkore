/**
 * Languages Enhakkore offers, in one place for the API, the app and the website.
 *
 * English is the default everywhere. Other languages are optional: a member
 * picks one in their account settings and it is saved on their account, so it
 * follows them across phone and website. Any text not yet translated falls back
 * to English, so a language can be added before every word is done.
 *
 * To add a language: add a row here, add its translation file(s) (the app's
 * `src/core/i18n/locales/<code>.json`), and mark it `review` until a fluent
 * speaker has checked it.
 */
export interface LanguageInfo {
  /** BCP 47 code, e.g. "en", "sw", "fr", "pt-BR". */
  code: string;
  /** Name in English, for staff screens. */
  englishName: string;
  /** Name in the language itself, shown to members in the picker. */
  nativeName: string;
  /** Writing direction. */
  dir: 'ltr' | 'rtl';
  /**
   * ready: reviewed by a fluent speaker.
   * review: usable, translations still being checked (shown with a "beta" note).
   */
  status: 'ready' | 'review';
}

export const DEFAULT_LANGUAGE = 'en';

export const APP_LANGUAGES: readonly LanguageInfo[] = [
  { code: 'en', englishName: 'English', nativeName: 'English', dir: 'ltr', status: 'ready' },
  { code: 'sw', englishName: 'Swahili', nativeName: 'Kiswahili', dir: 'ltr', status: 'review' },
];

export const APP_LANGUAGE_CODES: readonly string[] = APP_LANGUAGES.map((l) => l.code);

export function languageInfo(code: string | null | undefined): LanguageInfo {
  return APP_LANGUAGES.find((l) => l.code === code) ?? APP_LANGUAGES[0];
}

/** Any input → a language we offer. Unknown or empty → English. Accepts "sw-TZ" for "sw". */
export function normaliseLanguage(code: string | null | undefined): string {
  if (!code) return DEFAULT_LANGUAGE;
  const lower = code.trim().toLowerCase();
  const exact = APP_LANGUAGES.find((l) => l.code.toLowerCase() === lower);
  if (exact) return exact.code;
  const base = APP_LANGUAGES.find((l) => l.code.toLowerCase() === lower.split('-')[0]);
  return base?.code ?? DEFAULT_LANGUAGE;
}

export function isSupportedLanguage(code: string): boolean {
  return APP_LANGUAGE_CODES.includes(code);
}
