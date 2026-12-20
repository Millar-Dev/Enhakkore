import en from '@/core/i18n/locales/en.json';
import sw from '@/core/i18n/locales/sw.json';

// M18: the deletion screen must say what happens to held posts and security
// records, in both languages, without inventing a retention period for the
// security records (that period still needs legal review).
describe('account deletion wording', () => {
  const locales = { en, sw } as const;
  for (const [lang, strings] of Object.entries(locales)) {
    const d = strings.deleteAccount as Record<string, string>;
    it(`${lang}: explains held posts, the 90-day stage and security records`, () => {
      expect(d.held).toMatch(/90/);
      expect(d.records.trim()).not.toBe('');
      expect(d.kept.trim()).not.toBe('');
      expect(d.what.trim()).not.toBe('');
    });
    it(`${lang}: gives no fixed period for security records`, () => {
      expect(d.records).not.toMatch(/\d/);
      expect(d.records.toLowerCase()).not.toMatch(/month|year|mwezi|miezi|mwaka|miaka/);
    });
  }
  it('the English text names IP addresses and the 90-day file rule', () => {
    expect(en.deleteAccount.records).toMatch(/IP address/);
    expect(en.deleteAccount.held).toMatch(/photos and videos are deleted/);
    expect(en.deleteAccount.kept).toMatch(/Deleted member/);
  });
});
