import { openLink, resolveIncoming } from '@/core/links';

const mockOpenBrowser = jest.fn(async () => ({ type: 'dismiss' }));
const mockOpenURL = jest.fn(async () => true);
jest.mock('expo-web-browser', () => ({ openBrowserAsync: (...a: unknown[]) => mockOpenBrowser(...(a as [])) }));
jest.mock('expo-linking', () => ({ openURL: (...a: unknown[]) => mockOpenURL(...(a as [])) }));

describe('incoming links (A7)', () => {
  test('website addresses for screens the app has open those screens', () => {
    expect(resolveIncoming('https://theenhakkore.com/')).toBe('/');
    expect(resolveIncoming('https://www.theenhakkore.com/chats')).toBe('/chats');
    expect(resolveIncoming('https://www.theenhakkore.com/host')).toBe('/host');
    expect(resolveIncoming('https://theenhakkore.com/voting/miss-dar-2026')).toBe('/voting/miss-dar-2026');
    expect(resolveIncoming('enhakkore://voting/miss-dar-2026')).toBe('/voting/miss-dar-2026');
    expect(resolveIncoming('https://theenhakkore.com/experiences?x=1')).toBe('/experiences');
  });

  test('Enhakkore pages the app cannot show never open the website', async () => {
    expect(resolveIncoming('https://theenhakkore.com/donate')).toBe('/');
    const push = jest.fn();
    mockOpenBrowser.mockClear();
    expect(await openLink('https://www.theenhakkore.com/admin', { push })).toBe('refused');
    expect(await openLink('https://www.theenhakkore.com/no-such-page', { push }, '/account/notifications')).toBe('app');
    expect(push).toHaveBeenCalledWith('/account/notifications');
    expect(mockOpenBrowser).not.toHaveBeenCalled();
  });

  test('member links open the member profile screen', () => {
    expect(resolveIncoming('https://theenhakkore.com/u/amani')).toBe('/members/amani');
    expect(resolveIncoming('https://theenhakkore.com/account/study-groups')).toBe('/study-groups');
    expect(resolveIncoming('https://theenhakkore.com/experiences/study-groups')).toBe('/study-groups');
    expect(resolveIncoming('https://theenhakkore.com/nia')).toBe('/nia');
  });

  test('other sites and crafted app-scheme links go to the first screen', () => {
    expect(resolveIncoming('https://evil.example/chats')).toBe('/');
    expect(resolveIncoming('enhakkore://admin/users')).toBe('/');
    expect(resolveIncoming('enhakkore://chats')).toBe('/chats');
    // Chats screens are native now.
    expect(resolveIncoming('https://theenhakkore.com/account/messages/abc123')).toBe('/chats/direct/abc123');
    expect(resolveIncoming('https://theenhakkore.com/account/chats/xyz789')).toBe('/chats/group/xyz789');
    // "Open this group's chat" lands on the app's Chats tab, never the website.
    expect(resolveIncoming('https://theenhakkore.com/account/chats/open?type=ACTIVITY&id=1')).toBe('/chats');
    expect(resolveIncoming('/me?token=abc')).toBe('/me');
    expect(resolveIncoming('/whatever')).toBe('/');
  });
});

describe('a recap’s link', () => {
  test('keeps the private activity’s address it came with, and nothing else', async () => {
    const want = '/recaps/r1?activity=secret-run';
    for (const raw of ['https://theenhakkore.com/recaps/r1?activity=secret-run', 'enhakkore://recaps/r1?activity=secret-run', '/recaps/r1?activity=secret-run', 'https://www.theenhakkore.com/recaps/r1?x=1&activity=secret-run#top']) expect(resolveIncoming(raw)).toBe(want);
    for (const raw of ['https://theenhakkore.com/recaps/r1', 'https://theenhakkore.com/recaps/r1?activity=', 'https://theenhakkore.com/recaps/r1?activity=..%2Fme', 'https://theenhakkore.com/recaps/r1?token=abc']) expect(resolveIncoming(raw)).toBe('/recaps/r1');
    expect(resolveIncoming('https://theenhakkore.com/voting/v1?activity=secret-run')).toBe('/voting/v1');
    const push = jest.fn();
    await openLink('https://theenhakkore.com/recaps/r1?activity=secret-run', { push });
    expect(push).toHaveBeenCalledWith(want);
  });
});

describe('tapped links (A7)', () => {
  beforeEach(() => {
    mockOpenBrowser.mockClear();
    mockOpenURL.mockClear();
  });

  test('app screens stay in the app; web pages open in the in-app browser', async () => {
    const push = jest.fn();
    expect(await openLink('https://theenhakkore.com/chats', { push })).toBe('app');
    expect(push).toHaveBeenCalledWith('/chats');
    expect(await openLink('https://example.com/menu', { push })).toBe('browser');
    expect(mockOpenBrowser).toHaveBeenCalledWith('https://example.com/menu');
  });

  test('phone and email go to the phone; unsafe links are refused', async () => {
    const push = jest.fn();
    expect(await openLink('tel:+255700000000', { push })).toBe('system');
    expect(mockOpenURL).toHaveBeenCalledWith('tel:+255700000000');
    for (const bad of ['javascript:alert(1)', 'file:///x', 'http://example.com', 'intent://x']) {
      expect(await openLink(bad, { push })).toBe('refused');
    }
    expect(push).not.toHaveBeenCalled();
    expect(mockOpenBrowser).not.toHaveBeenCalled();
  });
});
