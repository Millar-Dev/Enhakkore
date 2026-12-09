import type { PublicUser } from '@enhakkore/shared';
import { absoluteLink, canDelete, changesOf, channelsOf, countFor, formFrom, menuFor, nextBefore, USERNAME } from '@/features/account/data';

import { resolveIncoming } from '@/core/links';

const user = (extra: Partial<PublicUser> = {}): PublicUser => ({
  id: 'u1', name: 'Asha', email: 'asha@example.com', role: 'MEMBER' as PublicUser['role'], status: 'ACTIVE' as PublicUser['status'],
  avatarUrl: null, country: 'Tanzania', city: 'Arusha', bio: null, createdAt: '2026-01-01T00:00:00Z', organizerId: null, username: 'asha', ...extra,
});

describe('My Account', () => {
  test('only changed fields are sent; an emptied username is never sent', () => {
    const u = user({ headline: 'Hiker' });
    expect(changesOf(u, formFrom(u))).toEqual({});
    expect(changesOf(u, { ...formFrom(u), bio: '  Loves maps ', username: '' })).toEqual({ bio: 'Loves maps' });
    expect(changesOf(u, { ...formFrom(u), username: 'Asha_T', hidden: true })).toEqual({ username: 'asha_t', profileVisibility: 'HIDDEN' });
  });

  test('username rule matches the website', () => {
    expect(USERNAME.test('asha_t.01')).toBe(true);
    expect(USERNAME.test('as')).toBe(false);
    expect(USERNAME.test('asha t')).toBe(false);
  });

  test('push is on and email off unless the member changed them', () => {
    expect(channelsOf(user())).toEqual({ push: true, email: false });
    expect(channelsOf(user({ notificationPrefs: { channels: { push: false, email: true } } }))).toEqual({ push: false, email: true });
  });

  test('notification links become website addresses; anything else is dropped', () => {
    expect(absoluteLink('/account/requests')).toBe('https://www.theenhakkore.com/account/requests');
    expect(absoluteLink('https://www.theenhakkore.com/chats')).toBe('https://www.theenhakkore.com/chats');
    expect(absoluteLink('//evil.example')).toBeNull();
    expect(absoluteLink('javascript:alert(1)')).toBeNull();
    expect(absoluteLink(null)).toBeNull();
  });

  test('pages continue from the oldest item only while the server has more', () => {
    const item = { id: 'n', type: 'X', title: 't', body: '', link: null, read: false, createdAt: '2026-12-01T10:00:00Z', category: 'UPDATES', archived: false } as never;
    const counts = { unread: 0, messages: 0, requests: 0, updates: 0 };
    expect(nextBefore({ items: [item], unread: 0, counts, hasMore: true })).toBe('2026-12-01T10:00:00Z');
    expect(nextBefore({ items: [item], unread: 0, counts, hasMore: false })).toBeUndefined();
    expect(countFor('requests', { unread: 5, messages: 1, requests: 3, updates: 1 })).toBe(3);
    expect(countFor('archived', { unread: 5, messages: 1, requests: 3, updates: 1 })).toBe(0);
  });

  test('the menu has the website groups; public profile only with a username', () => {
    const keys = menuFor(user()).map((g) => g.key);
    expect(keys).toEqual(['bookings', 'gaming', 'experiences', 'notifications', 'nearby', 'host', 'profile']);
    const items = (u: PublicUser) => menuFor(u).flatMap((g) => g.items.map((i) => i.key));
    expect(items(user())).toContain('publicProfile');
    expect(items(user({ username: null }))).not.toContain('publicProfile');
    expect(menuFor(user()).flatMap((g) => g.items).find((i) => i.key === 'delete')).toMatchObject({ app: '/account/delete', danger: true });
  });

  test('deleting needs the password and the exact word', () => {
    expect(canDelete('', 'DELETE')).toBe(false);
    expect(canDelete('pw', 'delete')).toBe(false);
    expect(canDelete('pw', ' DELETE ')).toBe(true);
  });

  test('website notification and profile links open the phone screens', () => {
    expect(resolveIncoming('https://www.theenhakkore.com/account/notifications')).toBe('/account/notifications');
    expect(resolveIncoming('https://www.theenhakkore.com/account/profile')).toBe('/account/profile');
  });
});
