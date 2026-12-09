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
