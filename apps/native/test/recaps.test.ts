import type { Recap, RecapPage } from '@enhakkore/api-client';
import en from '../src/core/i18n/locales/en.json';
import sw from '../src/core/i18n/locales/sw.json';
import { resolveIncoming } from '../src/core/links';
import { agoParts, flattenRecaps, nextCursor, recapPath, toggleReaction, videoPoster } from '../src/features/recaps/data';

const recap = (id: string): Recap => ({
  id,
  caption: '',
  media: [],
  createdAt: '2026-12-01T10:00:00.000Z',
  status: 'PUBLISHED',
  attended: false,
  author: { name: 'Amani', username: 'amani', avatarUrl: null },
  activity: { id: 'a1', slug: 'run', title: 'Morning run', startsAt: null, coverImage: null, href: '/activities/run' },
  community: null,
  reactions: {},
  mine: [],
  comments: 0,
  canDelete: false,
});

describe('recaps', () => {
  test('reactions toggle on and off at once', () => {
    const on = toggleReaction({ '❤️': 2 }, [], '❤️');
    expect(on).toEqual({ reactions: { '❤️': 3 }, mine: ['❤️'] });
    expect(toggleReaction(on.reactions, on.mine, '❤️')).toEqual({ reactions: { '❤️': 2 }, mine: [] });
    expect(toggleReaction({}, ['🔥'], '🔥').reactions['🔥']).toBe(0);
  });

  test('a recap’s screen is opened with its activity’s address, so a private link reaches the comments', () => {
    expect(recapPath(recap('r1'))).toBe('/recaps/r1?activity=run');
  });

  test('pages: next cursor only while the server has more; each recap once', () => {
    const page: RecapPage = { items: [recap('r1'), recap('r2')], hasMore: true, next: '2026-12-01T09:00:00.000Z' };
    expect(nextCursor(page)).toBe(page.next);
    expect(nextCursor({ ...page, hasMore: false })).toBeUndefined();
    expect(flattenRecaps([page, { items: [recap('r2'), recap('r3')], hasMore: false, next: null }]).map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);
  });

  test('pages: an empty reply from the server is nothing more to show, not a crash', () => {
    const page: RecapPage = { items: [recap('r1')], hasMore: true, next: '2026-12-01T09:00:00.000Z' };
    expect(nextCursor(null)).toBeUndefined();
    expect(flattenRecaps([page, null as never, {} as never]).map((r) => r.id)).toEqual(['r1']);
  });

  test('time ago', () => {
    const now = new Date('2026-12-10T12:00:00Z').getTime();
    expect(agoParts('2026-12-10T11:59:40Z', now)).toEqual({ key: 'now', count: 0 });
    expect(agoParts('2026-12-10T11:15:00Z', now)).toEqual({ key: 'minutes', count: 45 });
    expect(agoParts('2026-12-10T07:00:00Z', now)).toEqual({ key: 'hours', count: 5 });
    expect(agoParts('2026-12-07T12:00:00Z', now)).toEqual({ key: 'days', count: 3 });
    expect('date' in agoParts('2026-11-01T12:00:00Z', now)).toBe(true);
  });

  test('video stills only for Cloudinary videos', () => {
    expect(videoPoster('https://res.cloudinary.com/demo/video/upload/v1/recaps/a.mp4')).toBe('https://res.cloudinary.com/demo/video/upload/v1/recaps/a.jpg');
    expect(videoPoster('https://api.example.com/uploads/a.mp4')).toBeNull();
  });

  test('recap links open in the app', () => {
    expect(resolveIncoming('https://theenhakkore.com/recaps/rc1abc')).toBe('/recaps/rc1abc');
  });

  test('every recap text exists in English and Swahili', () => {
    expect(Object.keys(sw.recaps).sort()).toEqual(Object.keys(en.recaps).sort());
    expect(Object.keys(sw.recaps.ago).sort()).toEqual(Object.keys(en.recaps.ago).sort());
  });
});
