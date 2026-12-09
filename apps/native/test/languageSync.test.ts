import { setStoreForTests, memoryStore } from '@/core/storage/store';

const mockUpdate = jest.fn();
jest.mock('@/core/api', () => ({ api: { me: { update: (...a: unknown[]) => mockUpdate(...a) } } }));

import { currentLanguage } from '@/core/i18n';
import { resetLanguage, savedLanguage, setLanguage, syncLanguage } from '@/core/settings/language';

beforeEach(() => {
  setStoreForTests(memoryStore());
  mockUpdate.mockReset();
  resetLanguage();
});

describe('language saved on the account', () => {
  it('a choice is applied at once and saved to the account', async () => {
    mockUpdate.mockResolvedValue({});
    await setLanguage('sw', true);
    expect(currentLanguage()).toBe('sw');
    expect(savedLanguage()).toBe('sw');
    expect(mockUpdate).toHaveBeenCalledWith({ locale: 'sw' });
  });

  it('a choice made offline is sent on the next session check instead of being overwritten', async () => {
    mockUpdate.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({});
    await setLanguage('sw', true);
    await syncLanguage('en'); // account still says English
    expect(mockUpdate).toHaveBeenLastCalledWith({ locale: 'sw' });
    expect(currentLanguage()).toBe('sw');
  });

  it("otherwise the account's language wins (e.g. changed on the website)", async () => {
    await syncLanguage('sw');
    expect(currentLanguage()).toBe('sw');
    await syncLanguage(null);
    expect(currentLanguage()).toBe('en');
  });

  it('sign-out returns the phone to English', async () => {
    await syncLanguage('sw');
    resetLanguage();
    expect(currentLanguage()).toBe('en');
  });
});
