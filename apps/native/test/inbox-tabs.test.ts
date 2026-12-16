import type { DirectSummary, GroupSummary } from '@enhakkore/api-client';
jest.mock('expo-router', () => ({ useFocusEffect: jest.fn() }));
jest.mock('@/core/api', () => ({ api: {} }));
jest.mock('@/core/realtime', () => ({ watchInbox: jest.fn() }));
import { byRecent, directCard, directRow, groupCard, groupRow, isCommunityChat, listStatus } from '../src/features/chats/inbox';

const g = (subjectType: string, subjectId: string, at: string | null, extra: Partial<GroupSummary> = {}): GroupSummary => ({
  id: `c-${subjectId}`, subjectType, subjectId, category: subjectType, section: null, gaming: false, image: null, archived: false, title: subjectId, href: '/', unreadCount: 0,
  lastMessage: at ? { body: 'hi', createdAt: at, author: { id: 'u', name: '@ana' } } : null, ...extra,
});

describe('Chats tabs: Communities vs Activities & Events', () => {
  it('puts community and guild chats under Communities, everything with a date under Activities & Events', () => {
    const rows = [g('COMMUNITY', 'c1', null), g('GAMING_GROUP', 'guild', null), g('ACTIVITY', 'walk', null), g('EVENT', 'gig', null), g('GATHERING', 'party', null)].map(groupRow);
    expect(rows.filter(isCommunityChat).map((r) => r.subjectId)).toEqual(['c1', 'guild']);
    expect(rows.filter((r) => !isCommunityChat(r)).map((r) => r.subjectId)).toEqual(['walk', 'gig', 'party']);
  });

  it('keeps one row per activity or event, newest message first, with its date and status', () => {
    const rows = [
      g('ACTIVITY', 'a', '2026-12-10T10:00:00Z', { startsAt: '2026-12-20T07:00:00Z', lifecycle: 'UPCOMING' }),
      g('EVENT', 'e', '2026-12-12T10:00:00Z', { lifecycle: 'CANCELLED' }),
      g('ACTIVITY', 'b', null),
    ].map(groupRow).sort(byRecent);
    expect(rows.map((r) => r.subjectId)).toEqual(['e', 'a', 'b']);
    expect(rows[1]).toMatchObject({ startsAt: '2026-12-20T07:00:00Z', lifecycle: 'UPCOMING', author: '@ana' });
    expect(new Set(rows.map((r) => r.key)).size).toBe(3);
  });
});

const d = (id: string, extra: Partial<DirectSummary> = {}): DirectSummary => ({
  id, member: { id: `u-${id}`, name: `Member ${id}`, username: null, avatarUrl: null, available: true }, requestStatus: 'ACCEPTED', incomingRequest: false,
  waitingForThem: false, muted: false, archived: false, unread: 0, lastMessage: null, updatedAt: '2026-12-01T10:00:00Z', ...extra,
});

describe('Chats cards: what the card adds to a row (presentation only)', () => {
  it('a group card is the group row plus the last message kind, its author id and the kind of group', () => {
    const summary = g('COMMUNITY', 'study', '2026-12-10T10:00:00Z', { category: 'STUDY_GROUP', lastMessage: { body: 'Photo', kind: 'IMAGE', createdAt: '2026-12-10T10:00:00Z', author: { id: 'u-7', name: '@ana' } } });
    expect(groupCard(summary)).toEqual({ ...groupRow(summary), lastKind: 'IMAGE', lastAuthorId: 'u-7', category: 'STUDY_GROUP' });
    // No kind from the server means words; no message means nothing to describe.
    expect(groupCard(g('ACTIVITY', 'walk', '2026-12-10T10:00:00Z')).lastKind).toBe('TEXT');
    expect(groupCard(g('ACTIVITY', 'quiet', null))).toMatchObject({ lastKind: null, lastAuthorId: null });
  });

  it('a private card reads the kind from the server summary ("[image]") and keeps every row field', () => {
    const photo = d('p', { unread: 2, lastMessage: { mine: false, preview: '[image]', createdAt: '2026-12-10T10:00:00Z' } });
    expect(directCard(photo)).toEqual({ ...directRow(photo), lastKind: 'IMAGE' });
    expect(directCard(d('t', { lastMessage: { mine: true, preview: 'Hello', createdAt: '2026-12-10T10:00:00Z' } }))).toMatchObject({ lastKind: 'TEXT', author: 'you', preview: 'Hello' });
    expect(directCard(d('n')).lastKind).toBeNull();
  });

  it('cards never change which chats are listed or how they are sorted', () => {
    const groups = [g('COMMUNITY', 'c1', '2026-12-09T10:00:00Z'), g('EVENT', 'e', '2026-12-12T10:00:00Z'), g('GAMING_GROUP', 'guild', null), g('ACTIVITY', 'a', '2026-12-10T10:00:00Z')];
    const keys = (rows: { key: string }[]) => rows.map((r) => r.key);
    expect(keys(groups.map(groupCard).filter(isCommunityChat).sort(byRecent))).toEqual(keys(groups.map(groupRow).filter(isCommunityChat).sort(byRecent)));
    expect(keys(groups.map(groupCard).filter((r) => !isCommunityChat(r)).sort(byRecent))).toEqual(keys(groups.map(groupRow).filter((r) => !isCommunityChat(r)).sort(byRecent)));
  });
});

describe('Chats list status: saved lists first, placeholders only for a list never loaded', () => {
  it('loading only while the first load runs with nothing saved', () => {
    expect(listStatus({ data: undefined, error: null, isPending: true, fetchStatus: 'fetching' })).toEqual({ loading: true, failed: false });
    expect(listStatus({ data: { items: [] }, error: null, isPending: false, fetchStatus: 'fetching' })).toEqual({ loading: false, failed: false });
  });
  it('failed when nothing is saved and it could not load, or it is waiting for a connection', () => {
    expect(listStatus({ data: undefined, error: new Error('down'), isPending: false, fetchStatus: 'idle' })).toEqual({ loading: false, failed: true });
    expect(listStatus({ data: undefined, error: null, isPending: true, fetchStatus: 'paused' })).toEqual({ loading: false, failed: true });
    // A saved list stays on screen when a refresh fails.
    expect(listStatus({ data: { items: [] }, error: new Error('down'), isPending: false, fetchStatus: 'idle' })).toEqual({ loading: false, failed: false });
  });
});
