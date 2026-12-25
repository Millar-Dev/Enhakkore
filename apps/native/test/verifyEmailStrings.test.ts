import { ApiError } from '@enhakkore/api-client';
import { errorMessage } from '@/core/errors';
import { i18n, initI18n } from '@/core/i18n';

describe('email verification wording', () => {
  beforeAll(async () => { await initI18n(); });
  afterAll(async () => { await i18n.changeLanguage('en'); });

  test('verification errors come out in the member language', async () => {
    await i18n.changeLanguage('sw');
    expect(errorMessage(new ApiError(422, 'verify_locked', 'Too many wrong codes (5). Ask for a new email.'))).toBe('Misimbo mingi isiyo sahihi. Omba barua pepe mpya.');
    await i18n.changeLanguage('en');
    expect(errorMessage(new ApiError(429, 'verify_cooldown', 'Wait 42 seconds before asking for another code.'))).toBe('Wait a minute before asking for another code.');
  });

  test('the card has its words in both languages', async () => {
    await i18n.changeLanguage('sw');
    expect(i18n.t('verifyEmail.title')).toBe('Thibitisha barua pepe yako');
    expect(i18n.t('verifyEmail.body', { email: 'a@b.tz' })).toContain('a@b.tz');
  });
});
