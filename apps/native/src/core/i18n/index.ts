import { APP_LANGUAGES, DEFAULT_LANGUAGE, normaliseLanguage, type LanguageInfo } from '@enhakkore/shared';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import sw from './locales/sw.json';
import accountEn from './locales/areas/account.en.json';
import accountSw from './locales/areas/account.sw.json';
import gamingEn from './locales/areas/gaming.en.json';
import gamingSw from './locales/areas/gaming.sw.json';
import listingsEn from './locales/areas/listings.en.json';
import listingsSw from './locales/areas/listings.sw.json';
// The six main tabs (Midnight Horizon redesign): each tab adds its own text here.
import exploreEn from './locales/areas/explore.en.json';
import exploreSw from './locales/areas/explore.sw.json';
import exploreFeedsEn from './locales/areas/explorefeeds.en.json';
import exploreFeedsSw from './locales/areas/explorefeeds.sw.json';
import experiencesEn from './locales/areas/experiences.en.json';
import experiencesSw from './locales/areas/experiences.sw.json';
import chatsEn from './locales/areas/chats.en.json';
import chatsSw from './locales/areas/chats.sw.json';
import travelEn from './locales/areas/travel.en.json';
import travelSw from './locales/areas/travel.sw.json';
import impactEn from './locales/areas/impact.en.json';
import impactSw from './locales/areas/impact.sw.json';
import predictionsEn from './locales/areas/predictions.en.json';
import predictionsSw from './locales/areas/predictions.sw.json';

/**
 * The app's languages.
 *
 * - English is the default and the source text. It is used until a member
 *   chooses another language in Me → Language; that choice is saved on their
 *   account (API `locale`), so it follows them to the website and other phones.
 * - Which languages exist is decided once, in `@enhakkore/shared` (APP_LANGUAGES).
 *   This app offers those that have a translation file below.
 * - A translation file may be incomplete: any missing text shows in English.
 *
 * Adding a language: add it to APP_LANGUAGES, add `locales/<code>.json` (start
 * by copying en.json), and register it in RESOURCES. Nothing else changes.
 */
type Tree = Record<string, unknown>;
/** Area files (locales/areas) add keys to the main file; a key in both keeps the area's text. */
function merge(base: Tree, ...extra: Tree[]): Tree {
  const out: Tree = { ...base };
  for (const part of extra) {
    for (const [key, value] of Object.entries(part)) {
      const prev = out[key];
      out[key] = prev && typeof prev === 'object' && value && typeof value === 'object' ? merge(prev as Tree, value as Tree) : value;
    }
  }
  return out;
}
const RESOURCES: Record<string, Tree> = {
  en: merge(en, accountEn, gamingEn, listingsEn, exploreEn, exploreFeedsEn, experiencesEn, chatsEn, travelEn, impactEn, predictionsEn),
  sw: merge(sw, accountSw, gamingSw, listingsSw, exploreSw, exploreFeedsSw, experiencesSw, chatsSw, travelSw, impactSw, predictionsSw),
};

/** Languages a member can pick in this app, English first. */
export const LANGUAGES: readonly LanguageInfo[] = APP_LANGUAGES.filter((l) => RESOURCES[l.code]);
export type LanguageCode = string;

/** A saved or account language → one this app can show; anything else → English. */
export function resolveLanguage(code: string | null | undefined): LanguageCode {
  const normalised = normaliseLanguage(code);
  return RESOURCES[normalised] ? normalised : DEFAULT_LANGUAGE;
}

export function initI18n(saved?: string | null) {
  const lng = resolveLanguage(saved);
  if (!i18n.isInitialized) {
    void i18n.use(initReactI18next).init({
      resources: Object.fromEntries(Object.entries(RESOURCES).map(([code, translation]) => [code, { translation }])),
      lng,
      fallbackLng: DEFAULT_LANGUAGE,
      interpolation: { escapeValue: false },
      returnNull: false,
      returnEmptyString: false, // an empty translation also falls back to English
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
