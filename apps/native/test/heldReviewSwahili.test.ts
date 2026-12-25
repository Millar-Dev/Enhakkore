import { ApiError } from '@enhakkore/api-client';
import { errorMessage } from '@/core/errors';
import { i18n, initI18n } from '@/core/i18n';

/** A chat message the safety filter holds: the refusal is shown in the member's language. */
describe('waiting-for-review message', () => {
  const held = new ApiError(422, 'held_for_review', 'Your chat message is waiting for a moderator to review it. It will appear once it is approved.');
  beforeAll(async () => { await initI18n(); });
  afterAll(async () => { await i18n.changeLanguage('en'); });

  it('English', async () => {
    await i18n.changeLanguage('en');
    expect(errorMessage(held)).toBe('Your message is waiting for a moderator to review it. It will appear once it is approved.');
  });
  it('Swahili', async () => {
    await i18n.changeLanguage('sw');
    expect(errorMessage(held)).toBe('Ujumbe wako unasubiri msimamizi aukague. Utaonekana pindi utakapoidhinishwa.');
    expect(i18n.t('heldPosts.status.PENDING')).toBe('Linasubiri ukaguzi');
  });
});
