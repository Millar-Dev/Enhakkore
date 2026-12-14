import en from '@/core/i18n/locales/en.json';
import sw from '@/core/i18n/locales/sw.json';

const keys = (obj: object, prefix = ''): string[] =>
  Object.entries(obj).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));

const placeholders = (s: string) => (s.match(/{{\w+}}/g) ?? []).sort();

describe('translations', () => {
  it('Swahili has exactly the English keys', () => {
    expect(keys(sw).sort()).toEqual(keys(en).sort());
  });
  it('keeps the same placeholders and no empty strings', () => {
    const get = (o: any, path: string) => path.split('.').reduce((a, k) => a[k], o);
    for (const key of keys(en)) {
      expect(String(get(sw, key)).trim()).not.toBe('');
      expect(placeholders(get(sw, key))).toEqual(placeholders(get(en, key)));
    }
  });
});

// Area files (locales/areas/<area>.<lang>.json) add text for one part of the app.
// Every English area file needs a Swahili twin with the same keys and placeholders.
import fs from 'fs';
import path from 'path';

const AREAS = path.join(__dirname, '../src/core/i18n/locales/areas');
const areaNames = [...new Set(fs.readdirSync(AREAS).filter((f) => f.endsWith('.json')).map((f) => f.split('.')[0]))];

describe('area translations', () => {
  it('every area has both an English and a Swahili file, and both are registered', () => {
    const index = fs.readFileSync(path.join(__dirname, '../src/core/i18n/index.ts'), 'utf8');
    for (const area of areaNames) {
      for (const lang of ['en', 'sw']) {
        expect(fs.existsSync(path.join(AREAS, `${area}.${lang}.json`))).toBe(true);
        expect(index).toContain(`./locales/areas/${area}.${lang}.json`);
      }
    }
  });
  it.each(areaNames)('%s: Swahili has exactly the English keys, the same placeholders and no empty text', (area) => {
    const read = (lang: string) => JSON.parse(fs.readFileSync(path.join(AREAS, `${area}.${lang}.json`), 'utf8'));
    const aEn = read('en');
    const aSw = read('sw');
    expect(keys(aSw).sort()).toEqual(keys(aEn).sort());
    const get = (o: any, p: string) => p.split('.').reduce((a, k) => a[k], o);
    for (const key of keys(aEn)) {
      expect(String(get(aSw, key)).trim()).not.toBe('');
      expect(placeholders(get(aSw, key))).toEqual(placeholders(get(aEn, key)));
    }
  });
});

import { APP_LANGUAGES } from '@enhakkore/shared';
import { initI18n, i18n, LANGUAGES, resolveLanguage } from '@/core/i18n';

describe('language rules', () => {
  it('English is the default, whatever the phone is set to', () => {
    expect(resolveLanguage(null)).toBe('en');
    expect(resolveLanguage('')).toBe('en');
    expect(resolveLanguage('xx')).toBe('en');
  });
  it('accepts regional variants of offered languages', () => {
    expect(resolveLanguage('sw-TZ')).toBe('sw');
  });
  it('offers only registry languages that have a translation file, English first', () => {
    expect(LANGUAGES[0].code).toBe('en');
    for (const l of LANGUAGES) expect(APP_LANGUAGES.map((a) => a.code)).toContain(l.code);
  });
  it('shows English for any text a translation is missing', () => {
    initI18n('sw');
    i18n.addResource('en', 'translation', 'test.onlyInEnglish', 'Only in English');
    expect(i18n.t('test.onlyInEnglish')).toBe('Only in English');
    initI18n('en');
  });
});
