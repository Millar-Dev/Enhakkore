import { heldPostStatusMessage, isHeldPostReply, type MyHeldPost, type PublicUser } from '@enhakkore/shared';
import { isReady, resolveIncoming } from '@/core/links';
import en from '@/core/i18n/locales/en.json';
import sw from '@/core/i18n/locales/sw.json';
import { menuFor } from '@/features/account/data';
import { notificationTarget } from '@/features/account/records';
import { bodyText, headline, HELD_TABS, pillTone, postsOn, tabCounts } from '@/features/moderation/data';

/** Posts held for a moderator (abusive-word moderation): what the author sees in the app. */

const user = (): PublicUser => ({
  id: 'u1', name: 'Asha', email: 'asha@example.com', role: 'MEMBER' as PublicUser['role'], status: 'ACTIVE' as PublicUser['status'],
  avatarUrl: null, country: 'Tanzania', city: 'Arusha', bio: null, createdAt: '2026-01-01T00:00:00Z', organizerId: null, username: 'asha',
});

const post = (id: string, status: MyHeldPost['status'], fields: MyHeldPost['content']['fields'], extra: Partial<MyHeldPost> = {}): MyHeldPost => {
  const s = heldPostStatusMessage({ surface: 'ANNOUNCEMENT', status, reason: status === 'REJECTED' ? 'THREATS' : null });
  return {
    id, surface: 'ANNOUNCEMENT', surfaceLabel: 'Announcement', status, statusTitle: s.title, message: s.message, tone: s.tone,
    createdAt: '2026-12-01T10:00:00Z', decidedAt: null, context: { label: 'Runners', kind: 'Community', link: '/experiences/communities/runners' },
    content: { fields, details: {} }, categories: [], reasonLabel: null, publishedLink: null, canWithdraw: status === 'PENDING', ...extra,
  };
};

describe('held posts in the app', () => {
  const items = [
    post('a', 'PENDING', [{ key: 'title', label: 'Title', text: 'Training moved' }, { key: 'body', label: 'Message', text: 'We meet at 7am.' }]),
    post('b', 'APPROVED', [{ key: 'caption', label: 'Caption', text: 'Great run' }], { publishedLink: '/recaps/r1' }),
    post('c', 'REJECTED', [{ key: 'body', label: 'Comment', text: 'x'.repeat(200) }], { categories: ['Threats and intimidation'] }),
    post('d', 'WITHDRAWN', [{ key: 'body', label: 'Comment', text: 'Never mind' }]),
  ];

  test('the reply a held post gets is recognised; an ordinary post is not', () => {
    expect(isHeldPostReply({ held: true, holdId: 'h1', status: 'PENDING', surface: 'RECAP', title: 'Waiting for review', message: '…' })).toBe(true);
    expect(isHeldPostReply({ id: 'r1', caption: 'hi' })).toBe(false);
    expect(isHeldPostReply(null)).toBe(false);
  });

  test('tabs and counts: withdrawn posts show only under All', () => {
    expect(HELD_TABS).toEqual(['all', 'PENDING', 'APPROVED', 'REJECTED']);
    expect(tabCounts(items)).toEqual({ all: 4, PENDING: 1, APPROVED: 1, REJECTED: 1 });
    expect(postsOn(items, 'all').map((p) => p.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(postsOn(items, 'PENDING').map((p) => p.id)).toEqual(['a']);
  });

  test('the card shows the title or caption, then the body; long text is shortened', () => {
    expect(headline(items[0]!)).toBe('Training moved');
    expect(bodyText(items[0]!)).toBe('We meet at 7am.');
    expect(headline(items[1]!)).toBe('Great run');
    expect(bodyText(items[2]!)).toBeNull();
    expect(headline(items[2]!)).toHaveLength(118);
  });

  test('status pills: waiting amber, published green, not published red, withdrawn grey', () => {
    expect(items.map((p) => pillTone(p.tone))).toEqual(['default', 'success', 'danger', 'muted']);
  });

  test('the shared messages never name the matched word, and the rejected one gives the reason', () => {
    expect(items[0]!.message).toBe('Your announcement is waiting for a moderator to review it. It will appear once it is approved.');
    expect(items[2]!.message).toMatch(/not published: threats or intimidation/);
  });

  test('"Posts in review" is in the account menu and its link opens the app screen (also from a notification)', () => {
    const row = menuFor(user()).find((g) => g.key === 'notifications')!.items.find((i) => i.key === 'heldPosts');
    expect(row).toMatchObject({ app: '/account/held-posts' });
    expect(isReady('/account/held-posts')).toBe(true);
    expect(resolveIncoming('https://theenhakkore.com/account/held-posts')).toBe('/account/held-posts');
    expect(notificationTarget('/account/held-posts')).toEqual({ kind: 'app', route: '/account/held-posts' });
    expect(notificationTarget('/recaps/r1')).toEqual({ kind: 'app', route: '/recaps/r1' });
  });

  test('every label exists in English and Swahili', () => {
    const keys = (o: Record<string, unknown>, prefix = ''): string[] =>
      Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
    expect(keys(sw.heldPosts)).toEqual(keys(en.heldPosts));
    expect(sw.me.items.heldPosts.label).toBeTruthy();
    expect(en.me.items.heldPosts.label).toBe('Posts in review');
  });
});
