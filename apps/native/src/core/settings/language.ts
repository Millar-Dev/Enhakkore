import { getStore } from '../storage/store';
import { initI18n, type LanguageCode } from '../i18n';

const LANGUAGE_KEY = 'enhakkore.language';

export function savedLanguage(): string | null {
  return getStore().getString(LANGUAGE_KEY) ?? null;
}

/** Switches the app language now and remembers it on this phone. */
export function setLanguage(code: LanguageCode) {
  getStore().set(LANGUAGE_KEY, code);
  initI18n(code);
}
