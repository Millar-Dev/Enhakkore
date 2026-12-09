import { getLocales } from 'expo-localization';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import sw from './locales/sw.json';

/**
 * Languages the app ships. English is the source; Swahili follows it key for
 * key (checked by a test). Add a language by adding its file here — screens
 * never hard-code text.
 */
export const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'sw', label: 'Kiswahili' },
] as const;
export type LanguageCode = (typeof LANGUAGES)[number]['code'];

const SUPPORTED = LANGUAGES.map((l) => l.code) as string[];

export function deviceLanguage(): LanguageCode {
  for (const locale of getLocales()) {
    const code = locale.languageCode ?? '';
    if (SUPPORTED.includes(code)) return code as LanguageCode;
  }
  return 'en';
}

export function initI18n(saved?: string | null) {
  const lng = saved && SUPPORTED.includes(saved) ? saved : deviceLanguage();
  if (!i18n.isInitialized) {
    void i18n.use(initReactI18next).init({
      resources: { en: { translation: en }, sw: { translation: sw } },
      lng,
      fallbackLng: 'en',
      interpolation: { escapeValue: false },
      returnNull: false,
    });
  } else if (i18n.language !== lng) {
    void i18n.changeLanguage(lng);
  }
  return i18n;
}

export function currentLanguage(): string | undefined {
  return i18n.isInitialized ? i18n.language : undefined;
}

export { i18n };
