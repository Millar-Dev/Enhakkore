import type { ExploreCard, ExplorePage, Recap, RecapPage } from '@enhakkore/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import i18n from 'i18next';
import { StyleSheet, Text as RNText } from 'react-native';
import { initI18n } from '@/core/i18n';
import { ExploreScreen } from '@/features/explore/ExploreScreen';
import { RecapCard } from '@/features/recaps/RecapCard';
import { usePhaseColors } from '@/features/voting/VotingList';
import type { CampaignCard, Discovery } from '@/features/voting/data';
import { buildTheme, ThemeProvider } from '@/ui';

/*
 * The content-first Explore header (Stage 3): a compact top bar (brand, country,
 * Search, Filters, profile) with "Explore" as a header only screen readers hear,
 * Activities | Communities | Events as underline tabs, each tab's own views as
 * small pills (Recaps stays one of them), Create & Host pinned beside them where
 * it was before, the category chips with their counts, and a count line that
 * shows the search or city in use with a way to take it off. Recaps and Voting
 * render under the same header in the app's own components.
 */

const mockList = jest.fn();
const mockRecaps = jest.fn();
const mockGet = jest.fn();

jest.mock('@/core/api', () => ({
  api: {
    explore: { list: (...a: unknown[]) => mockList(...a), countries: async () => [{ code: 'TZ', name: 'Tanzania' }] },
    saved: { ids: async () => [], toggle: jest.fn() },
    recaps: { list: (...a: unknown[]) => mockRecaps(...a), react: jest.fn(), remove: jest.fn() },
  },
  client: { get: (...a: unknown[]) => mockGet(...a) },
}));
jest.mock('@/core/session/SessionProvider', () => ({ useSession: () => ({ status: 'signedIn' }) }));
jest.mock('@/core/storage/store', () => {
  const store = new Map<string, string>();
  return { getStore: () => ({ getString: (k: string) => store.get(k), set: (k: string, v: string) => store.set(k, v), remove: (k: string) => store.delete(k), keys: () => [...store.keys()] }) };
});
jest.mock('expo-router', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => false };
  return { router, useRouter: () => router };
});

/** The categories the seeded Explore really has, with long names among them. */
const CHIPS = [
  { key: 'sports', label: 'Sports & Fitness', count: 2 },
  { key: 'meetups', label: 'Meetups', count: 3 },
  { key: 'nightlife', label: 'Nightlife & Social', count: 1 },
  { key: 'outdoor', label: 'Outdoor & Adventure', count: 2 },
  { key: 'creative', label: 'Creative Activities', count: 1 },
  { key: 'learning', label: 'Learning & Skills', count: 1 },
  { key: 'other', label: 'Other', count: 1 },
];
const card = (id: string, extra: Partial<ExploreCard> = {}): ExploreCard => ({
  type: 'ACTIVITY', id, slug: `run-${id}`, title: `Morning run ${id}`, href: `/activities/run-${id}`, image: null, summary: null,
  category: 'Running', chip: 'sports', city: 'Arusha', country: 'Tanzania', where: 'Arusha, Tanzania', startsAt: '2026-12-20T04:00:00.000Z',
  recurring: false, count: 3, countLabel: 'joined', capacity: 20, host: 'Amani', registration: 'OPEN', official: false, global: false, ...extra,
});
const page = (items: ExploreCard[]): ExplorePage => ({
  total: 11, all: 11, page: 1, hasMore: false, chips: CHIPS, cities: [{ name: 'Arusha', count: 4 }], items,
});

const recap = (extra: Partial<Recap> = {}): Recap => ({
  id: 'r1', caption: 'The bus ride back was all singing.', media: [{ url: '/impact/mkuranga/bus.webp', kind: 'IMAGE' }], createdAt: '2026-11-30T10:00:00.000Z', status: 'PUBLISHED',
  attended: true, author: { name: 'Chiara', username: null, avatarUrl: null },
  activity: { id: 'a9', slug: 'mkuranga-day-trip', title: 'Mkuranga Village Day Trip', startsAt: null, coverImage: null, href: '/activities/mkuranga-day-trip' },
  community: null, reactions: { '🔥': 2 }, mine: [], comments: 4, canDelete: false, ...extra,
});
const campaign = (slug: string, phase: CampaignCard['phase'], extra: Partial<CampaignCard> = {}): CampaignCard => ({
  id: slug, slug, title: `Campaign ${slug}`, summary: null, coverImage: null, organiserName: 'Dar Music Committee', category: 'Awards', featured: false,
  country: { code: 'TZ', name: 'Tanzania' }, opensAt: '2026-12-10T05:00:00.000Z', closesAt: '2027-01-04T05:00:00.000Z', phase, candidates: 3, ...extra,
});
const discovery: Discovery = {
  featured: [],
  open: [campaign('dar-music-awards', 'OPEN')],
  closingSoon: [],
  upcoming: [campaign('youth-leaders', 'UPCOMING')],
  completed: [campaign('beach-heroes', 'CLOSED')],
  categories: [{ key: 'Awards', count: 2 }, { key: 'Leadership', count: 1 }],
  total: 3,
};

let client: QueryClient | null = null;
async function show() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(
    <QueryClientProvider client={client}>
      <ExploreScreen />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getAllByTestId('explore-card').length).toBeGreaterThan(0));
}
const router = () => jest.requireMock('expo-router').router as { push: jest.Mock };

beforeAll(() => initI18n('en'));
afterEach(() => {
  client?.clear();
  client = null;
});
beforeEach(() => {
  mockList.mockReset();
  mockList.mockImplementation(async () => page([card('a1'), card('a2')]));
  mockRecaps.mockReset();
  mockRecaps.mockResolvedValue({ items: [recap()], hasMore: false, next: null } satisfies RecapPage);
  mockGet.mockReset();
  mockGet.mockResolvedValue(discovery);
  router().push.mockClear();
});

describe('the top bar', () => {
  test('brand, country, Search, Filters and profile in one row; no big title, but screen readers hear "Explore"', async () => {
    await show();
    const bar = screen.getByTestId('explore-topbar');
    for (const id of ['explore-country', 'explore-search-open', 'explore-filters', 'account-button']) expect(within(bar).getByTestId(id)).toBeTruthy();
    const title = screen.getByRole('header', { name: 'Explore' });
    expect(title).toBe(screen.getByTestId('explore-topbar-title'));
    // Clipped to one point and drawn in the background's colour: nobody sees it.
    expect(StyleSheet.flatten(title.props.style)).toMatchObject({ position: 'absolute', width: 1, height: 1, overflow: 'hidden' });
    // It is the only header above the cards: the old title and subtitle are gone.
    expect(screen.queryByTestId('explore-header-title')).toBeNull();
    expect(screen.queryByText('Discover activities around you')).toBeNull();
  });
});

describe('tabs and views', () => {
  test('Activities | Communities | Events; Activities offers Discover, Upcoming and Recaps as visible pills', async () => {
    await show();
    const tabs = within(screen.getByTestId('explore-tabs'));
    expect(tabs.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel)).toEqual(['Activities', 'Communities', 'Events']);
    expect(screen.getByTestId('explore-tabs-activities')).toBeSelected();

    const views = within(screen.getByTestId('explore-views'));
    expect(views.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel)).toEqual(['Discover', 'Upcoming', 'Recaps']);
    expect(screen.getByTestId('explore-views-discover')).toBeSelected();

    await fireEvent.press(screen.getByTestId('explore-views-upcoming'));
    expect(screen.getByTestId('explore-views-upcoming')).toBeSelected();
    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith({ tab: 'activities', country: 'TZ', view: 'upcoming', page: 1 }));

    // Recaps is one press away, and its feed replaces the cards under the same header.
    await fireEvent.press(screen.getByTestId('explore-views-recaps'));
    expect(screen.getByTestId('explore-views-recaps')).toBeSelected();
    expect(await screen.findByTestId('recap-card')).toBeTruthy();
    expect(screen.getByTestId('recap-feed')).toBeTruthy();
    expect(screen.getByTestId('explore-topbar')).toBeTruthy();
    expect(screen.getByTestId('explore-tabs')).toBeTruthy();
  });

  test('Events offers All events and Voting; Communities has no views', async () => {
    await show();
    await fireEvent.press(screen.getByTestId('explore-tabs-events'));
    const views = within(screen.getByTestId('explore-views'));
    expect(views.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel)).toEqual(['All events', 'Voting']);
    expect(screen.getByTestId('explore-views-all')).toBeSelected();
    await fireEvent.press(screen.getByTestId('explore-views-voting'));
    expect(await screen.findByTestId('voting-card-dar-music-awards')).toBeTruthy();
    expect(screen.getByTestId('voting-list')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('explore-tabs-communities'));
    expect(screen.queryByTestId('explore-views')).toBeNull();
  });
});

describe('Create & Host', () => {
  test('sits beside the views on Activities and Events, never on Communities, Recaps or Voting, and opens /host', async () => {
    await show();
    const where = () => (screen.queryByTestId('explore-host') ? 'shown' : 'hidden');
    const seen: Record<string, string> = { discover: where() };
    // Pinned in the views row, with its spoken name and the hint the old banner had.
    const host = screen.getByTestId('explore-host');
    expect(host).toHaveProp('accessibilityLabel', 'Create & Host');
    expect(host).toHaveProp('accessibilityHint', i18n.t('host.banner.activity'));
    await fireEvent.press(host);
    expect(router().push).toHaveBeenCalledWith('/host');

    await fireEvent.press(screen.getByTestId('explore-views-upcoming'));
    seen.upcoming = where();
    await fireEvent.press(screen.getByTestId('explore-views-recaps'));
    seen.recaps = where();
    await fireEvent.press(screen.getByTestId('explore-tabs-communities'));
    seen.communities = where();
    await fireEvent.press(screen.getByTestId('explore-tabs-events'));
    seen.events = where();
    expect(screen.getByTestId('explore-host')).toHaveProp('accessibilityHint', i18n.t('host.banner.event'));
    router().push.mockClear();
    await fireEvent.press(screen.getByTestId('explore-host'));
    expect(router().push).toHaveBeenCalledWith('/host');
    await fireEvent.press(screen.getByTestId('explore-views-voting'));
    seen.voting = where();

    expect(seen).toEqual({ discover: 'shown', upcoming: 'shown', recaps: 'hidden', communities: 'hidden', events: 'shown', voting: 'hidden' });
  });
});

describe('category chips', () => {
  test('every category shows its whole name, its icon and its count', async () => {
    await show();
    const all = screen.getByTestId('explore-cats-all');
    expect(all).toHaveTextContent('All11');
    expect(all).toBeSelected();
    for (const chip of CHIPS) {
      const el = screen.getByTestId(`explore-cats-${chip.key}`);
      // The words are the server's, whole (nothing shortened to fit), then the count.
      expect(within(el).getByText(chip.label)).toBeTruthy();
      expect(within(el).getByText(String(chip.count))).toBeTruthy();
    }
    // Choosing one asks for it; the row keeps every chip while that loads (it does not shrink to "All").
    let answer: () => void = () => undefined;
    mockList.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(page([card('o1')])))));
    await fireEvent.press(screen.getByTestId('explore-cats-outdoor'));
    expect(mockList).toHaveBeenLastCalledWith({ tab: 'activities', country: 'TZ', cat: 'outdoor', page: 1 });
    expect(screen.getByTestId('explore-loading')).toBeTruthy();
    for (const chip of CHIPS) expect(screen.getByTestId(`explore-cats-${chip.key}`)).toBeTruthy();
    expect(screen.getByTestId('explore-cats-outdoor')).toBeSelected();
    await act(async () => answer());
    await waitFor(() => expect(screen.getAllByTestId('explore-card')).toHaveLength(1));
    expect(screen.getByTestId('explore-cats-outdoor')).toBeSelected();
  });
});

describe('search', () => {
  test('Search turns the top bar into a field; submit searches, and the search stays visible until it is taken off', async () => {
    await show();
    expect(screen.queryByTestId('explore-search')).toBeNull();
    await fireEvent.press(screen.getByTestId('explore-search-open'));
    const field = screen.getByTestId('explore-search');
    expect(field).toHaveProp('autoFocus', true);
    // The bar's other controls make way; the tabs and chips below stay.
    expect(screen.queryByTestId('explore-country')).toBeNull();
    expect(screen.getByTestId('explore-tabs')).toBeTruthy();
    expect(screen.getByTestId('explore-cats')).toBeTruthy();

    await fireEvent.changeText(field, ' jazz ');
    await fireEvent(field, 'submitEditing');
    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith({ tab: 'activities', country: 'TZ', q: 'jazz', page: 1 }));
    // Back to the usual bar, with the search shown on the button and in the count line.
    expect(screen.queryByTestId('explore-search')).toBeNull();
    const open = screen.getByTestId('explore-search-open');
    expect(open).toHaveProp('accessibilityLabel', 'Search, showing results for “jazz”');
    expect(open).toBeSelected();
    const token = screen.getByTestId('explore-active-q');
    expect(token).toHaveProp('accessibilityLabel', 'Remove the search “jazz”');
    expect(within(token).getByText('Results for “jazz”')).toBeTruthy();

    // Cancel leaves the search as it was.
    await fireEvent.press(open);
    expect(screen.getByTestId('explore-search')).toHaveProp('value', 'jazz');
    await fireEvent.changeText(screen.getByTestId('explore-search'), 'salsa');
    await fireEvent.press(screen.getByTestId('explore-search-cancel'));
    expect(screen.queryByTestId('explore-search')).toBeNull();
    expect(mockList).not.toHaveBeenCalledWith(expect.objectContaining({ q: 'salsa' }));
    expect(screen.getByTestId('explore-active-q')).toBeTruthy();

    // The token's cross takes the search off: back to the whole list (still fresh in the cache).
    await fireEvent.press(screen.getByTestId('explore-active-q'));
    await waitFor(() => expect(screen.queryByTestId('explore-active-q')).toBeNull());
    expect(screen.getAllByTestId('explore-card')).toHaveLength(2);
    expect(screen.getByTestId('explore-search-open')).toHaveProp('accessibilityLabel', 'Search');
  });

  test('the field’s clear button empties the search at once', async () => {
    await show();
    await fireEvent.press(screen.getByTestId('explore-search-open'));
    await fireEvent.changeText(screen.getByTestId('explore-search'), 'jazz');
    await fireEvent(screen.getByTestId('explore-search'), 'submitEditing');
    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'jazz' })));
    await fireEvent.press(screen.getByTestId('explore-search-open'));
    await fireEvent.press(screen.getByTestId('explore-search-clear'));
    expect(screen.getByTestId('explore-search')).toHaveProp('value', '');
    // The search is off at once, while the field stays open for a new one.
    await waitFor(() => expect(screen.queryByTestId('explore-active-q')).toBeNull());
    await fireEvent.press(screen.getByTestId('explore-search-cancel'));
    expect(screen.getByTestId('explore-search-open')).toHaveProp('accessibilityLabel', 'Search');
    expect(screen.getAllByTestId('explore-card')).toHaveLength(2);
  });

  test('the city in use shows in the count line and can be taken off there', async () => {
    await show();
    expect(screen.getByTestId('explore-count')).toHaveTextContent('11 activities · Tanzania');
    await fireEvent.press(screen.getByTestId('explore-filters'));
    await fireEvent.press(await screen.findByTestId('explore-city-Arusha'));
    await fireEvent.press(screen.getByTestId('explore-filters-apply'));
    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith({ tab: 'activities', country: 'TZ', city: 'Arusha', page: 1 }));
    const token = screen.getByTestId('explore-active-city');
    expect(token).toHaveProp('accessibilityLabel', 'Remove the city filter: Arusha');
    await fireEvent.press(token);
    await waitFor(() => expect(screen.queryByTestId('explore-active-city')).toBeNull());
    expect(screen.getByTestId('explore-filters')).toHaveProp('accessibilityLabel', 'Filters');
    expect(screen.getByTestId('explore-count')).toHaveTextContent('11 activities · Tanzania');
  });
});

describe('Recaps and Voting in the new style', () => {
  test('a recap: author, the Attended badge, the photo, the activity, reactions, comments and share', async () => {
    client = new QueryClient();
    await render(
      <QueryClientProvider client={client}>
        <RecapCard recap={recap()} />
      </QueryClientProvider>,
    );
    expect(screen.getByText('Chiara')).toBeTruthy();
    const attended = screen.getByTestId('recap-attended');
    expect(attended).toHaveTextContent('Attended');
    // The app's success badge, not a hand-made pill.
    expect(within(attended).getByText('Attended')).toHaveStyle({ color: buildTheme('dark').colors.success });
    await fireEvent.press(screen.getByTestId('recap-activity'));
    expect(router().push).toHaveBeenLastCalledWith('/activities/mkuranga-day-trip');
    expect(screen.getByTestId('recap-comments')).toHaveProp('accessibilityLabel', '4 comments');
    await fireEvent.press(screen.getByTestId('recap-comments'));
    expect(router().push).toHaveBeenLastCalledWith('/recaps/r1');
    expect(screen.getByTestId('recap-share')).toHaveProp('accessibilityLabel', 'Share');
    expect(screen.queryByTestId('recap-remove')).toBeNull();
  });

  test('an unverified recap has no Attended badge; the author may remove their own', async () => {
    client = new QueryClient();
    await render(
      <QueryClientProvider client={client}>
        <RecapCard recap={recap({ attended: false, canDelete: true, media: [] })} />
      </QueryClientProvider>,
    );
    expect(screen.queryByTestId('recap-attended')).toBeNull();
    expect(screen.queryByTestId('recap-photo')).toBeNull();
    expect(screen.getByTestId('recap-remove')).toHaveProp('accessibilityLabel', 'Remove this recap?');
  });

  test('voting: status and category chips, a section per phase, and campaign cards that open the campaign', async () => {
    await show();
    await fireEvent.press(screen.getByTestId('explore-tabs-events'));
    await fireEvent.press(screen.getByTestId('explore-views-voting'));
    const open = await screen.findByTestId('voting-card-dar-music-awards');
    // One sentence for screen readers (the time is the phone's own clock).
    expect(open.props.accessibilityLabel).toMatch(/^Campaign dar-music-awards\. Voting open\. Awards\. Closes 4 Jan, \d\d:\d\d\. Tanzania\. Organised by Dar Music Committee\. 3 candidates$/);
    // Drawn like Explore's cards: the category on the cover's top-left, the phase along its bottom.
    const cover = within(open).getByTestId('voting-card-dar-music-awards-media');
    expect(within(cover).getByTestId('voting-card-category')).toHaveTextContent('Awards');
    expect(within(cover).getByTestId('voting-card-phase')).toHaveTextContent('Voting open');
    expect(within(open).getByText('Tanzania')).toBeTruthy();
    expect(within(open).getByText('Organised by Dar Music Committee')).toBeTruthy();
    expect(within(open).getByText('3 candidates')).toBeTruthy();
    expect(within(open).getByText('Vote')).toBeTruthy();
    expect(within(screen.getByTestId('voting-card-beach-heroes')).getByText('View')).toBeTruthy();
    for (const key of ['open', 'upcoming', 'completed']) expect(screen.getByTestId(`voting-section-${key}`)).toBeTruthy();
    expect(within(screen.getByTestId('voting-cats-Awards')).getByText('2')).toBeTruthy();
    await fireEvent.press(open);
    expect(router().push).toHaveBeenLastCalledWith('/voting/dar-music-awards');

    await fireEvent.press(screen.getByTestId('voting-status-upcoming'));
    expect(screen.queryByTestId('voting-card-dar-music-awards')).toBeNull();
    expect(screen.getByTestId('voting-card-youth-leaders')).toBeTruthy();
  });

  test('campaign phase colours come from the theme', async () => {
    const t = buildTheme('dark');
    let colours: ReturnType<ReturnType<typeof usePhaseColors>>[] = [];
    function Probe() {
      const of = usePhaseColors();
      colours = (['OPEN', 'PAUSED', 'UPCOMING', 'CLOSED'] as const).map(of);
      return <RNText>ok</RNText>;
    }
    await render(
      <ThemeProvider override="dark">
        <Probe />
      </ThemeProvider>,
    );
    expect(colours).toEqual([
      { bg: t.colors.successSurface, fg: t.colors.success },
      { bg: t.colors.warningSurface, fg: t.colors.warning },
      { bg: t.colors.infoSurface, fg: t.colors.info },
      { bg: t.colors.surfaceRaised, fg: t.colors.textMuted },
    ]);
  });
});
