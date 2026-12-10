import type { Relationship } from '@enhakkore/api-client';
import en from '../src/core/i18n/locales/en.json';
import sw from '../src/core/i18n/locales/sw.json';
import { canOpenChat, followLabelKey, friendState, memberPath } from '../src/features/members/data';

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
});
