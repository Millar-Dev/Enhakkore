jest.mock('expo-router', () => ({ useFocusEffect: jest.fn() }));
jest.mock('@/core/api', () => ({ api: {} }));
jest.mock('@/core/realtime', () => ({ watchInbox: jest.fn() }));
import { startDay } from '@/features/chats/format';
import type { InboxRow } from '@/features/chats/inbox';
import { chatType, previewParts } from '@/features/chats/preview';

/*
 * The last-message line and the group identification of the redesigned conversation
 * cards: only what the inbox already says (the server's preview, the message kind, the
 * author and the chat's own type), never anything invented.
 */

const direct = (preview: string | null, extra: Partial<InboxRow> = {}): InboxRow => ({
  key: 'd-1', kind: 'direct', id: '1', title: 'Samwel Kade', image: null, author: null, preview, at: null, unread: 0, muted: false, ...extra,
});
const group = (subjectType: string, preview: string | null, extra: Partial<InboxRow> = {}): InboxRow => ({
  key: `g-${subjectType}-1`, kind: 'group', id: '9', title: 'Gaming Meetups', image: null, author: '@blandinaf', preview, at: null, unread: 0, muted: false,
  subjectType, subjectId: 's1', lastKind: 'TEXT', lastAuthorId: 'u-b', category: subjectType, ...extra,
});

describe('previewParts: private chats', () => {
  it('words stay words; your own get "you"', () => {
    expect(previewParts(direct('Habari!'), 'me')).toEqual({ who: null, kind: null, text: 'Habari!' });
    expect(previewParts(direct('Hello', { author: 'you' }), 'me')).toEqual({ who: 'you', kind: null, text: 'Hello' });
  });
  it('a photo, video or file the server sums up as "[image]" shows as that kind, with no made-up words', () => {
    expect(previewParts(direct('[image]'), 'me')).toEqual({ who: null, kind: 'photo', text: null });
    expect(previewParts(direct('[video]', { author: 'you' }), 'me')).toEqual({ who: 'you', kind: 'video', text: null });
    expect(previewParts(direct('[document]'), 'me')).toEqual({ who: null, kind: 'document', text: null });
    // Anything else in brackets is somebody's words.
    expect(previewParts(direct('[smiles]'), 'me')).toEqual({ who: null, kind: null, text: '[smiles]' });
  });
  it('a removed message and an empty chat', () => {
    expect(previewParts(direct('Message removed'), 'me')).toEqual({ who: null, kind: 'removed', text: null });
    expect(previewParts(direct(null), 'me')).toBeNull();
  });
});

describe('previewParts: group chats', () => {
  it('the sender as the chat shows them, or "you" for your own message', () => {
    expect(previewParts(group('COMMUNITY', 'Who is up for EA FC?'), 'me')).toEqual({ who: '@blandinaf', kind: null, text: 'Who is up for EA FC?' });
    expect(previewParts(group('COMMUNITY', 'Count me in', { author: '@photocheck', lastAuthorId: 'me' }), 'me')).toEqual({ who: 'you', kind: null, text: 'Count me in' });
    // Signed out or unknown: never "you".
    expect(previewParts(group('COMMUNITY', 'Count me in', { lastAuthorId: 'me' }), null)?.who).toBe('@blandinaf');
  });
  it('media keep their caption; the website\'s default "Photo" and "Voice message" become the label in the member\'s language', () => {
    expect(previewParts(group('COMMUNITY', 'Sunset at Coco Beach', { lastKind: 'IMAGE' }), 'me')).toEqual({ who: '@blandinaf', kind: 'photo', text: 'Sunset at Coco Beach' });
    expect(previewParts(group('COMMUNITY', 'Photo', { lastKind: 'IMAGE' }), 'me')).toEqual({ who: '@blandinaf', kind: 'photo', text: null });
    expect(previewParts(group('COMMUNITY', 'Voice message', { lastKind: 'VOICE' }), 'me')).toEqual({ who: '@blandinaf', kind: 'voice', text: null });
    expect(previewParts(group('COMMUNITY', 'notes.pdf', { lastKind: 'DOCUMENT' }), 'me')?.kind).toBe('document');
  });
  it('announcements are marked; notices from the app carry nobody\'s name', () => {
    expect(previewParts(group('ACTIVITY', 'Meet at the gate', { lastKind: 'ANNOUNCEMENT' }), 'me')).toEqual({ who: '@blandinaf', kind: 'announcement', text: 'Meet at the gate' });
    expect(previewParts(group('COMMUNITY', 'A message was removed automatically.', { lastKind: 'SYSTEM' }), 'me')).toEqual({ who: null, kind: 'notice', text: 'A message was removed automatically.' });
  });
});

describe('chatType: telling group chats apart from the chat\'s own type', () => {
  it('private chats have none', () => {
    expect(chatType(direct('hi'))).toBeNull();
  });
  it('plain communities get the group icon and no badge (the tab says so); special groups say what they are', () => {
    expect(chatType(group('COMMUNITY', null))).toEqual({ icon: 'users', badgeKey: null, tone: 'neutral' });
    expect(chatType(group('COMMUNITY', null, { category: 'STUDY_GROUP' }))).toMatchObject({ icon: 'users', badgeKey: 'chats.kind.STUDY_GROUP' });
    expect(chatType(group('GAMING_GROUP', null, { category: 'GUILD' }))).toMatchObject({ icon: 'gamepad-2', badgeKey: 'chats.kind.GUILD' });
  });
  it('activities, events and the other group chats use their existing badge words', () => {
    expect(chatType(group('ACTIVITY', null))).toEqual({ icon: 'calendar-days', badgeKey: 'chats.badge.ACTIVITY', tone: 'info' });
    expect(chatType(group('EVENT', null))).toEqual({ icon: 'ticket', badgeKey: 'chats.badge.EVENT', tone: 'gold' });
    expect(chatType(group('GATHERING', null))).toMatchObject({ icon: 'mail', badgeKey: 'chats.badge.GATHERING' });
    expect(chatType(group('TOURNAMENT', null))).toMatchObject({ icon: 'trophy', badgeKey: 'chats.badge.TOURNAMENT' });
  });
});

describe('startDay', () => {
  it('names the day in East Africa Time, and nothing when unknown', () => {
    // 22:30 UTC on Friday is already Saturday in Dar es Salaam.
    expect(startDay('2026-12-18T22:30:00Z', 'en-GB')).toBe('Sat 19 Dec');
    expect(startDay(null)).toBe('');
    expect(startDay('not a date')).toBe('');
  });
});
