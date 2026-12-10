import type { Relationship } from '@enhakkore/api-client';
import en from '../src/core/i18n/locales/en.json';
import sw from '../src/core/i18n/locales/sw.json';
import { ApiError } from '@enhakkore/api-client';
import { api } from '../src/core/api';
import { FRIENDS_TABS, canOpenChat, followLabelKey, friendState, loadMember, memberPath, personLine } from '../src/features/members/data';

const base: Relationship = { following: false, followsYou: false, friend: false, friendRequest: null, blocked: false, canMessage: false, conversation: null } as Relationship;

describe('member profile', () => {
  test('follow button matches the website wording', () => {
    expect(followLabelKey(base)).toBe('follow');
    expect(followLabelKey({ ...base, followsYou: true })).toBe('followBack');
    expect(followLabelKey({ ...base, following: true, followsYou: true })).toBe('following');
  });

  test('friend button states', () => {
    expect(friendState(base)).toBe('add');
    expect(friendState({ ...base, friendRequest: { id: 'r1', incoming: false } } as Relationship)).toBe('sent');
    expect(friendState({ ...base, friendRequest: { id: 'r1', incoming: true } } as Relationship)).toBe('accept');
    expect(friendState({ ...base, friend: true })).toBe('friends');
  });

  test('message only when the server allows it or a chat already exists', () => {
    expect(canOpenChat(base)).toBe(false);
    expect(canOpenChat({ ...base, canMessage: true })).toBe(true);
    expect(canOpenChat({ ...base, conversation: { id: 'c1' } } as Relationship)).toBe(true);
  });

  test('member path needs a username', () => {
    expect(memberPath(null)).toBeNull();
    expect(memberPath('amani')).toBe('/members/amani');
  });

  test('every member text exists in English and Swahili', () => {
    expect(Object.keys(sw.member).sort()).toEqual(Object.keys(en.member).sort());
  });

  test('second line shows username and place', () => {
    expect(personLine({ username: 'amani', city: 'Arusha', country: 'TZ' })).toBe('@amani · Arusha');
    expect(personLine({ username: null, city: null, country: 'TZ' })).toBe('TZ');
    expect(personLine({ username: null, city: null })).toBe('');
  });

  test('a member id (from follower notifications) falls back to the signed-in lookup', async () => {
    const card = { name: 'Amani', username: 'amani', avatarUrl: null, coverImage: null, country: null, city: null, headline: null, bio: null, interests: [], memberSince: '2026-01-01' };
    const byUsername = jest.spyOn(api.members, 'card').mockRejectedValue(new ApiError(404, 'not_found', 'That profile is not available.'));
    const byId = jest.spyOn(api.members, 'byId').mockResolvedValue({ ...card, id: 'cm1' });
    await expect(loadMember('cm1', true)).resolves.toMatchObject({ id: 'cm1' });
    expect(byId).toHaveBeenCalledWith('cm1');
    byId.mockClear();
    await expect(loadMember('cm1', false)).rejects.toBeInstanceOf(ApiError);
    expect(byId).not.toHaveBeenCalled();
    byUsername.mockRestore();
    byId.mockRestore();
  });

  test('friends tabs have English and Swahili names', () => {
    for (const tab of FRIENDS_TABS) {
      expect(en.friends.tab[tab]).toBeTruthy();
      expect(sw.friends.tab[tab]).toBeTruthy();
    }
    expect(Object.keys(sw.friends).sort()).toEqual(Object.keys(en.friends).sort());
  });
});
