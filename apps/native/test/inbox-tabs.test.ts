import type { GroupSummary } from '@enhakkore/api-client';
jest.mock('expo-router', () => ({ useFocusEffect: jest.fn() }));
jest.mock('@/core/api', () => ({ api: {} }));
jest.mock('@/core/realtime', () => ({ watchInbox: jest.fn() }));
import { byRecent, groupRow, isCommunityChat } from '../src/features/chats/inbox';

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
