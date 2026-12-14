import type { PublicUser } from '@enhakkore/shared';
import { isReady, resolveIncoming } from '@/core/links';
import accountEn from '@/core/i18n/locales/areas/account.en.json';
import accountSw from '@/core/i18n/locales/areas/account.sw.json';
import { extrasChanges, extrasFrom, interestChoices, menuFor, toggleInterest } from '@/features/account/data';
import {
  decisionsFor,
  editFrom,
  editPatch,
  editProblem,
  hostingTabs,
  isManageKind,
  lifecycleActions,
  localIso,
  manageRoute,
  peopleCount,
  pendingRequests,
  upcomingSessions,
  type ActivityDetail,
  type HostOverview,
  type HostedRequests,
} from '@/features/account/hosting';
import {
  appPathFor,
  bookingRoute,
  experienceCount,
  inList,
  inTab,
  notificationTarget,
  paymentStateKey,
  savedTabs,
  visibilityOf,
  whatsappChat,
  wishlistTiles,
  withoutItem,
  type SavedItem,
} from '@/features/account/records';
import { passwordProblem, passwordStrength } from '@/features/settings/data';

const user = (extra: Partial<PublicUser> = {}): PublicUser => ({
  id: 'u1', name: 'Asha', email: 'asha@example.com', role: 'MEMBER' as PublicUser['role'], status: 'ACTIVE' as PublicUser['status'],
  avatarUrl: null, country: 'Tanzania', city: 'Arusha', bio: null, createdAt: '2026-01-01T00:00:00Z', organizerId: null, username: 'asha', ...extra,
});

describe('My Account never opens the website', () => {
  test('every menu item opens an app screen that exists', () => {
    const items = menuFor(user()).flatMap((g) => g.items);
    for (const item of items) {
      expect(item.app).toBeTruthy();
      const path = item.app.split('?')[0]!;
      expect(isReady(path) || path.startsWith('/members/')).toBe(true);
    }
    const byKey = Object.fromEntries(items.map((i) => [i.key, i.app]));
    expect(byKey).toMatchObject({
      payments: '/account/payments',
      saved: '/account/saved',
      myExperiences: '/account/experiences',
      host: '/host',
      hosting: '/account/hosting',
      privacy: '/account/privacy',
      help: '/account/help',
    });
  });

  test('the manage screen route contract', () => {
    expect(manageRoute('activity', 'ck123')).toBe('/account/hosting/activity/ck123');
    expect(manageRoute('event', 'ev 1')).toBe('/account/hosting/event/ev%201');
    expect(isReady('/account/hosting/activity/ck123')).toBe(true);
    expect(isReady('/account/hosting/event/ck123')).toBe(true);
    expect(isManageKind('activity')).toBe(true);
    expect(isManageKind('trip')).toBe(false);
    expect(resolveIncoming('enhakkore://account/hosting/event/abc')).toBe('/account/hosting/event/abc');
    expect(resolveIncoming('enhakkore://account/password')).toBe('/account/password');
  });

  test('website paths become app screens, or nothing', () => {
    expect(appPathFor('/events/jazz-night')).toBe('/events/jazz-night');
    expect(appPathFor('/account/applications/BK-1?pay=1')).toBe('/account/applications/BK-1');
    expect(appPathFor('https://www.theenhakkore.com/activities/run#top')).toBe('/activities/run');
    expect(appPathFor('/account/payments')).toBe('/account/payments');
    expect(appPathFor('/account/host/activities/ck9')).toBe('/account/hosting/activity/ck9');
    // `..` is resolved by the URL parser to the parent page (the dashboard), never to a listing.
    expect(appPathFor('/account/host/activities/..')).toBe('/account/hosting');
    expect(appPathFor('/faq')).toBe('/account/help');
    expect(appPathFor('/destinations/tanzania')).toBeNull();
    expect(appPathFor('https://evil.example/events/x')).toBeNull();
    expect(appPathFor('//evil.example/x')).toBeNull();
    expect(appPathFor('javascript:alert(1)')).toBeNull();
    expect(appPathFor(null)).toBeNull();
  });

  test('notifications open app screens; Enhakkore pages without one go nowhere', () => {
    expect(notificationTarget('/account/requests')).toEqual({ kind: 'app', route: '/account/requests' });
    expect(notificationTarget('/account/saved')).toEqual({ kind: 'app', route: '/account/saved' });
    expect(notificationTarget('https://www.theenhakkore.com/destinations/kenya')).toBeNull();
    expect(notificationTarget('/destinations/kenya')).toBeNull();
    expect(notificationTarget('https://example.org/info')).toEqual({ kind: 'external', url: 'https://example.org/info' });
    expect(notificationTarget('javascript:alert(1)')).toBeNull();
  });
});

describe('payments, wishlist and my experiences', () => {
  test('payment rows open the booking in the app; states are read from the server words', () => {
    expect(bookingRoute('BK 1')).toBe('/account/applications/BK%201');
    expect(paymentStateKey('Receipt under verification')).toBe('underVerification');
    expect(paymentStateKey('Awaiting payment')).toBe('awaiting');
    expect(paymentStateKey('Paid · verified')).toBe('verified');
    expect(paymentStateKey('Refunded')).toBe('refunded');
  });

  const items: SavedItem[] = [
    { itemType: 'TRIP', itemId: 't1', title: 'Zanzibar', href: '/travel/zanzibar', image: 'a.jpg', wishlistId: 'w1' },
    { itemType: 'EXPERIENCE', itemId: 'x1', title: 'Cooking', href: '/experiences/cooking', image: null, wishlistId: null },
    { itemType: 'CITY', itemId: 'c1', title: 'Arusha', href: '/destinations/tz/arusha', image: 'c.jpg', wishlistId: null },
    { itemType: 'EVENT', itemId: 'e1', title: 'Jazz', href: '/events/jazz', image: null, wishlistId: 'w1' },
  ];

  test('lists and tabs group like the website', () => {
    expect(inList(items, '').length).toBe(4);
    expect(inList(items, 'NONE').map((i) => i.itemId)).toEqual(['x1', 'c1']);
    expect(inList(items, 'w1').map((i) => i.itemId)).toEqual(['t1', 'e1']);
    expect(inTab(items, 'TRIP').map((i) => i.itemId)).toEqual(['t1', 'c1']);
    expect(inTab(items, 'ACTIVITY').map((i) => i.itemId)).toEqual(['x1']);
    expect(savedTabs(items)).toEqual([{ key: 'ALL', count: 4 }, { key: 'TRIP', count: 2 }, { key: 'EVENT', count: 1 }, { key: 'ACTIVITY', count: 1 }]);
    const tiles = wishlistTiles(items, [{ id: 'w1', name: 'Holiday', count: 2, cover: null }]);
    expect(tiles.map((t) => t.id)).toEqual(['', 'w1', 'NONE']);
    expect(tiles[1]!.cover).toBe('a.jpg');
    expect(wishlistTiles(items.filter((i) => i.wishlistId), []).map((t) => t.id)).toEqual(['']);
    expect(withoutItem(items, { itemType: 'TRIP', itemId: 't1' }).length).toBe(3);
  });

  test('my experiences counts per tab', () => {
    const data = { upcoming: [1, 2], past: [1], teams: [1], communities: [1, 2], eventPlans: [1], published: [1, 2, 3], savedCount: 0 } as never;
    expect(experienceCount(undefined, 'upcoming')).toBeNull();
    expect(experienceCount(data, 'upcoming')).toBe(2);
    expect(experienceCount(data, 'groups')).toBe(3);
    expect(experienceCount(data, 'hosting')).toBe(4);
  });
});

describe('hosting', () => {
  test('lifecycle buttons follow the server table', () => {
    expect(lifecycleActions('DRAFT').map((a) => a.action)).toEqual(['publish', 'cancel']);
    expect(lifecycleActions('PUBLISHED').map((a) => a.action)).toEqual(['pause', 'complete', 'unpublish', 'cancel']);
    expect(lifecycleActions('FULL').map((a) => a.action)).toEqual(['pause', 'complete', 'cancel']);
    expect(lifecycleActions('PAUSED').map((a) => a.action)).toEqual(['resume', 'cancel']);
    expect(lifecycleActions('CANCELLED')).toEqual([]);
    expect(lifecycleActions('PUBLISHED').find((a) => a.action === 'pause')).toMatchObject({ reason: true });
    expect(lifecycleActions('PUBLISHED').find((a) => a.action === 'cancel')).toMatchObject({ tone: 'danger', confirm: true, reason: true });
  });

  test('answers offered for a request', () => {
    expect(decisionsFor('REQUESTED')).toEqual(['APPROVED', 'WAITLIST', 'DECLINED']);
    expect(decisionsFor('WAITLIST')).toEqual(['APPROVED', 'DECLINED']);
    expect(decisionsFor('APPROVED')).toEqual([]);
  });

  test('pending requests across activities', () => {
    const rows: HostedRequests[] = [
      { id: 'a1', slug: 'a', title: 'Run', status: 'PUBLISHED', startsAt: null, capacity: null, spotsTaken: 0, participants: [
        { id: 'p1', status: 'REQUESTED', message: null, user: { id: 'u', name: 'B', avatarUrl: null, city: null } },
        { id: 'p2', status: 'APPROVED', message: null, user: { id: 'u2', name: 'C', avatarUrl: null, city: null } },
        { id: 'p3', status: 'WAITLIST', message: null, user: { id: 'u3', name: 'D', avatarUrl: null, city: null } },
      ] },
    ];
    expect(pendingRequests(rows).map((p) => [p.id, p.activity.title])).toEqual([['p1', 'Run'], ['p3', 'Run']]);
    expect(pendingRequests(undefined)).toEqual([]);
  });

  test('dashboard sections show only when they have something', () => {
    const overview = { activities: [], events: [{}], trips: [], gaming: [], groups: [{}, {}] } as unknown as HostOverview;
    expect(hostingTabs(overview, 2).map((t) => [t.key, t.count])).toEqual([['requests', 2], ['activities', 0], ['events', 1], ['groups', 2]]);
    expect(hostingTabs(undefined, 0).map((t) => t.key)).toEqual(['requests', 'activities']);
  });

  const activity = { id: 'a1', slug: 'run', title: 'Morning run', status: 'PUBLISHED', scheduleType: 'ONE_TIME', recurrence: null, startsAt: null, endsAt: null, meetingPoint: 'Clock tower', capacity: 20, spotsTaken: 5, verification: 'NONE', description: 'A friendly 5 km run around town.', summary: null, reviewNotes: null } as ActivityDetail['activity'];

  test('edit sends only what changed, and the note only with a change', () => {
    const form = editFrom(activity);
    expect(editPatch(activity, form)).toEqual({});
    expect(editPatch(activity, { ...form, notice: 'hi' })).toEqual({});
    expect(editPatch(activity, { ...form, meetingPoint: ' Market ', notice: ' Moved ' })).toEqual({ meetingPoint: 'Market', notice: 'Moved' });
    expect(editPatch(activity, { ...form, capacity: null })).toEqual({ capacity: null });
    expect(editProblem({ ...form, title: 'Run' }, 5)).toBe('title');
    expect(editProblem({ ...form, description: 'short' }, 5)).toBe('description');
    expect(editProblem({ ...form, capacity: 4 }, 5)).toBe('capacity');
    expect(editProblem(form, 5)).toBeNull();
  });

  test('sessions, people and picked times', () => {
    const now = Date.parse('2026-12-14T12:00:00Z');
    const s = [{ startsAt: '2026-12-14T10:00:00Z' }, { startsAt: '2026-12-14T08:00:00Z' }, { startsAt: '2026-12-20T08:00:00Z' }];
    expect(upcomingSessions(s, now).length).toBe(2);
    const detail = { activity, participants: [{}, {}], sessions: [{ registered: [{}, {}, {}] }, { registered: [] }] } as unknown as ActivityDetail;
    expect(peopleCount(detail)).toBe(5);
    expect(peopleCount(undefined)).toBe(0);
    const iso = localIso('2026-12-20', '18:30')!;
    const back = new Date(iso);
    expect([back.getFullYear(), back.getMonth(), back.getDate(), back.getHours(), back.getMinutes()]).toEqual([2026, 11, 20, 18, 30]);
    expect(localIso('2026-12-20', '')).toBeNull();
    expect(localIso('nope', '10:00')).toBeNull();
  });
});

describe('profile, privacy, password and help', () => {
  test('profile extras: only changes are sent', () => {
    const u = user({ interests: ['Hiking'], phone: '+255700000000' });
    expect(extrasChanges(u, extrasFrom(u))).toEqual({});
    expect(extrasChanges(u, { ...extrasFrom(u), country: 'Kenya', interests: ['Hiking', 'Gaming'] })).toEqual({ country: 'Kenya', interests: ['Hiking', 'Gaming'] });
    expect(extrasChanges(u, { ...extrasFrom(u), avatarUrl: 'https://x/y.jpg', phone: '' })).toEqual({ avatarUrl: 'https://x/y.jpg', phone: '' });
  });

  test('interests toggle without doubles', () => {
    expect(toggleInterest(['Hiking'], 'hiking')).toEqual([]);
    expect(toggleInterest(['Hiking'], '  Chess ')).toEqual(['Hiking', 'Chess']);
    expect(toggleInterest(['Hiking'], '   ')).toEqual(['Hiking']);
    expect(interestChoices(['Hiking', 'Gaming'], ['gaming', 'Chess'])).toEqual(['Hiking', 'Gaming', 'Chess']);
  });

  test('who sees each part: Members unless chosen', () => {
    expect(visibilityOf(user())).toEqual({ bio: 'MEMBERS', interests: 'MEMBERS', location: 'MEMBERS', communities: 'MEMBERS', activities: 'MEMBERS' });
    expect(visibilityOf(user({ profileFields: { bio: 'PUBLIC', location: 'PRIVATE', interests: 'nonsense' } })).bio).toBe('PUBLIC');
    expect(visibilityOf(user({ profileFields: { interests: 'nonsense' } })).interests).toBe('MEMBERS');
  });

  test('password rules match the website', () => {
    expect(passwordProblem('', 'abcdefgh', 'abcdefgh')).toBe('current');
    expect(passwordProblem('old', 'short', 'short')).toBe('short');
    expect(passwordProblem('abcdefgh', 'abcdefgh', 'abcdefgh')).toBe('same');
    expect(passwordProblem('old', 'abcdefgh', 'abcdefgx')).toBe('mismatch');
    expect(passwordProblem('old', 'abcdefgh', 'abcdefgh')).toBeNull();
    expect(passwordStrength('abc')).toBe(0);
    expect(passwordStrength('abcdefgh')).toBe(1);
    expect(passwordStrength('Abcdefgh1!')).toBe(3);
  });

  test('WhatsApp opens the app itself', () => {
    expect(whatsappChat('+255 745 341 440', 'Hi there')).toBe('whatsapp://send?phone=255745341440&text=Hi%20there');
  });

  test('account translations: Swahili has every English key and placeholder', () => {
    const keys = (obj: object, prefix = ''): string[] => Object.entries(obj).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
    const get = (o: any, path: string) => path.split('.').reduce((a, k) => a[k], o);
    const holes = (s: string) => (s.match(/{{\w+}}/g) ?? []).sort();
    expect(keys(accountSw).sort()).toEqual(keys(accountEn).sort());
    for (const key of keys(accountEn)) {
      expect(String(get(accountSw, key)).trim()).not.toBe('');
      expect(holes(get(accountSw, key))).toEqual(holes(get(accountEn, key)));
    }
  });
});
