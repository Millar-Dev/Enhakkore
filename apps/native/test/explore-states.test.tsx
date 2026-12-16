import type { ExploreCard, ExplorePage } from '@enhakkore/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import i18n from 'i18next';
import { initI18n } from '@/core/i18n';
import { cardFacts } from '@/features/explore/ExploreCardView';
import { ExploreScreen } from '@/features/explore/ExploreScreen';

/*
 * The redesigned Explore: first-load skeleton (never over saved cards), error and
 * empty states with real actions, honest counts (no zeros, real plurals), and the
 * controls tests and the e2e flow find by testID and label.
 */

const mockList = jest.fn();
const mockToggle = jest.fn();
let mockStatus = 'signedIn';
const mockStore = new Map<string, string>();

jest.mock('@/core/api', () => ({
  api: {
    explore: { list: (...a: unknown[]) => mockList(...a), countries: async () => [{ code: 'TZ', name: 'Tanzania' }, { code: 'KE', name: 'Kenya' }] },
    saved: { ids: async () => [], toggle: (...a: unknown[]) => mockToggle(...a) },
  },
}));
jest.mock('@/core/session/SessionProvider', () => ({ useSession: () => ({ status: mockStatus }) }));
jest.mock('@/core/storage/store', () => ({
  getStore: () => ({ getString: (k: string) => mockStore.get(k), set: (k: string, v: string) => mockStore.set(k, v), remove: (k: string) => mockStore.delete(k), keys: () => [...mockStore.keys()] }),
}));
jest.mock('expo-router', () => { const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => false }; return { router, useRouter: () => router }; });

function card(id: string, extra: Partial<ExploreCard> = {}): ExploreCard {
  return {
    type: 'ACTIVITY', id, slug: `run-${id}`, title: `Morning run ${id}`, href: `/activities/run-${id}`, image: null, summary: null,
    category: 'Running', chip: 'sports', city: 'Arusha', country: 'Tanzania', where: 'Arusha, Tanzania', startsAt: '2026-12-12T04:00:00.000Z',
    recurring: false, count: 3, countLabel: 'joined', capacity: 20, host: 'Amani', registration: 'OPEN', official: false, global: false, ...extra,
  };
}
function page(items: ExploreCard[], extra: Partial<ExplorePage> = {}): ExplorePage {
  return {
    total: items.length, all: items.length, page: 1, hasMore: false,
    chips: [{ key: 'sports', label: 'Sports & Fitness', count: items.length }, { key: 'learning', label: 'Learning & Skills', count: 0 }],
    cities: [{ name: 'Arusha', count: items.length }, { name: 'Dar es Salaam', count: 0 }], items, ...extra,
  };
}

let client: QueryClient | null = null;
function newClient() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  return client;
}
async function show(seed?: (c: QueryClient) => void) {
  const c = newClient();
  seed?.(c);
  await render(
    <QueryClientProvider client={c}>
      <ExploreScreen />
    </QueryClientProvider>,
  );
}
/** A request that never answers: the screen stays in its loading state. */
const pending = () => new Promise<ExplorePage>(() => undefined);

beforeAll(() => initI18n('en'));
afterEach(() => {
  client?.clear();
  client = null;
});
beforeEach(() => {
  mockList.mockReset();
  mockToggle.mockReset();
  mockStore.clear();
  mockStatus = 'signedIn';
  jest.requireMock('expo-router').router.push.mockClear();
});

describe('Explore loading, error and empty states', () => {
  test('the first load shows card-shaped skeletons, then the cards', async () => {
    let answer: (p: ExplorePage) => void = () => undefined;
    mockList.mockReturnValueOnce(new Promise<ExplorePage>((resolve) => (answer = resolve)));
    await show();
    expect(screen.getByTestId('explore-loading')).toBeTruthy();
    expect(screen.getByLabelText('Loading…')).toBeTruthy();
    expect(screen.queryByTestId('explore-card')).toBeNull();
    await act(async () => answer(page([card('a1')])));
    await waitFor(() => expect(screen.getAllByTestId('explore-card')).toHaveLength(1));
    expect(screen.queryByTestId('explore-loading')).toBeNull();
  });

  test('saved cards show at once, with no skeleton, while the list reloads', async () => {
    mockList.mockImplementation(pending);
    await show((c) => c.setQueryData(['explore', { tab: 'activities', country: 'TZ' }], { pages: [page([card('a1'), card('a2')])], pageParams: [1] }));
    expect(screen.getAllByTestId('explore-card')).toHaveLength(2);
    expect(screen.queryByTestId('explore-loading')).toBeNull();
    // Pull to refresh: the request hangs, the cards stay.
    await act(async () => screen.getByTestId('explore-list').props.refreshControl.props.onRefresh());
    expect(mockList).toHaveBeenCalledWith({ tab: 'activities', country: 'TZ', page: 1 });
    expect(screen.getAllByTestId('explore-card')).toHaveLength(2);
    expect(screen.queryByTestId('explore-loading')).toBeNull();
  });

  test('an error with nothing saved offers to try again', async () => {
    mockList.mockRejectedValueOnce(new Error('offline'));
    await show();
    const error = await screen.findByTestId('explore-error');
    expect(error).toHaveTextContent(/Explore could not load/);
    mockList.mockResolvedValueOnce(page([card('a1')]));
    await fireEvent.press(screen.getByTestId('explore-error-retry'));
    await waitFor(() => expect(screen.getAllByTestId('explore-card')).toHaveLength(1));
    expect(mockList).toHaveBeenCalledTimes(2);
  });

  test('the empty state offers other countries and Create & Host', async () => {
    mockList.mockResolvedValue(page([]));
    await show();
    const empty = await screen.findByTestId('explore-empty');
    expect(within(empty).getByRole('header')).toHaveTextContent('No activities in Tanzania yet.');
    await fireEvent.press(screen.getByTestId('explore-empty-host'));
    expect(jest.requireMock('expo-router').router.push).toHaveBeenCalledWith('/host');
    await fireEvent.press(screen.getByTestId('explore-empty-countries'));
    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith({ tab: 'activities', page: 1 }));
  });

  test('nothing in a chosen category: say so and offer to clear the filters', async () => {
    mockList.mockImplementation(async (q: { cat?: string }) => (q.cat ? page([], { all: 2, chips: [{ key: 'sports', label: 'Sports & Fitness', count: 2 }, { key: 'learning', label: 'Learning & Skills', count: 0 }] }) : page([card('a1'), card('a2')])));
    await show();
    await waitFor(() => expect(screen.getAllByTestId('explore-card')).toHaveLength(2));
    await fireEvent.press(screen.getByTestId('explore-cats-learning'));
    const empty = await screen.findByTestId('explore-empty');
    expect(empty).toHaveTextContent(/No activities match these filters\./);
    await fireEvent.press(screen.getByTestId('explore-empty-clear'));
    // Back to the unfiltered list, which is still fresh in the cache: no new request needed.
    await waitFor(() => expect(screen.getAllByTestId('explore-card')).toHaveLength(2));
    expect(screen.queryByTestId('explore-empty')).toBeNull();
    expect(screen.getByTestId('explore-cats-all')).toBeSelected();
    expect(mockList).toHaveBeenCalledTimes(2);
  });
});

describe('Explore counts and words', () => {
  test('chips show a count only when the server has more than zero', async () => {
    mockList.mockResolvedValue(page([card('a1'), card('a2')]));
    await show();
    await waitFor(() => expect(screen.getAllByTestId('explore-card')).toHaveLength(2));
    expect(within(screen.getByTestId('explore-cats-all')).getByText('2')).toBeTruthy();
    expect(within(screen.getByTestId('explore-cats-sports')).getByText('2')).toBeTruthy();
    expect(screen.getByTestId('explore-cats-learning')).toHaveTextContent('Learning & Skills');
    expect(within(screen.getByTestId('explore-cats-learning')).queryByText('0')).toBeNull();
    // Discover / Upcoming / Recaps never carry a number.
    expect(screen.getByTestId('explore-views-discover')).toHaveTextContent('Discover');
  });

  test('events list only the categories that have events', async () => {
    mockList.mockImplementation(async (q: { tab: string }) =>
      q.tab === 'events'
        ? page([card('e1', { type: 'EVENT', countLabel: 'registered', href: '/events/e1' })], { chips: [{ key: 'music-events', label: 'Music events', count: 1 }, { key: 'parties', label: 'Parties', count: 0 }] })
        : page([card('a1')]),
    );
    await show();
    await waitFor(() => expect(screen.getAllByTestId('explore-card')).toHaveLength(1));
    await fireEvent.press(screen.getByRole('tab', { name: 'Events' }));
    await waitFor(() => expect(screen.getByTestId('explore-cats-music-events')).toBeTruthy());
    expect(screen.queryByTestId('explore-cats-parties')).toBeNull();
    expect(screen.getByText('3 registered of 20')).toBeTruthy();
  });

  test('participants are counted in real plurals, never "1 members"', () => {
    const tr = i18n.t.bind(i18n);
    const people = (extra: Partial<ExploreCard>) => cardFacts(card('x', extra), tr, 'en').people;
    expect(people({ type: 'COMMUNITY', count: 1, countLabel: 'members', capacity: null, registration: null })).toBe('1 member');
    expect(people({ type: 'COMMUNITY', count: 1250, countLabel: 'members', capacity: null, registration: null })).toBe('1,250 members');
    expect(people({ type: 'COMMUNITY', count: 0, countLabel: 'members', capacity: null, registration: null })).toBe('Be one of the first to join');
    expect(people({ count: 1, countLabel: 'joined', capacity: null })).toBe('1 joined');
    expect(people({ count: 7, countLabel: 'joined', capacity: 12 })).toBe('7 joined of 12');
    expect(people({ type: 'GATHERING', count: 2, countLabel: 'going', capacity: null })).toBe('2 going');
    // Nobody yet: the places left, or nothing at all; never "0 joined".
    expect(people({ count: 0, capacity: 20 })).toBe('20 places');
    expect(people({ count: 0, capacity: null })).toBeNull();
  });

  test('status, time and place come from the card itself', () => {
    const tr = i18n.t.bind(i18n);
    const facts = (extra: Partial<ExploreCard>) => cardFacts(card('x', extra), tr, 'en');
    expect(facts({ registration: 'OPEN' }).status).toEqual({ status: 'open', label: 'Open' });
    expect(facts({ registration: 'FULL' }).status).toEqual({ status: 'full', label: 'Full' });
    expect(facts({ registration: 'CLOSED' }).status).toEqual({ status: 'closed', label: 'Closed' });
    expect(facts({ type: 'EVENT', registration: 'CLOSED' }).status).toEqual({ status: 'closed', label: 'Ended' });
    expect(facts({ type: 'COMMUNITY', registration: null }).status).toBeNull();
    expect(facts({ startsAt: null, recurring: true })).toMatchObject({ when: 'Repeats — see the dates', whenIcon: 'calendar-days' });
    expect(facts({ startsAt: null, recurring: false }).when).toBe('Date to be announced');
    expect(facts({ type: 'COMMUNITY', global: true, where: 'Worldwide' })).toMatchObject({ where: 'Worldwide', whereIcon: 'globe' });
    expect(facts({ category: null, type: 'GATHERING' }).category).toBe('Social');
  });

  test('Swahili has its own plurals', async () => {
    await act(async () => {
      await i18n.changeLanguage('sw');
    });
    try {
      const tr = i18n.t.bind(i18n);
      expect(cardFacts(card('x', { type: 'COMMUNITY', count: 1, countLabel: 'members', capacity: null, registration: null }), tr, 'sw').people).toBe('Mwanachama 1');
      expect(cardFacts(card('x', { count: 4, countLabel: 'joined', capacity: 10 }), tr, 'sw').people).toBe('4 wamejiunga kati ya 10');
      expect(cardFacts(card('x', { type: 'COMMUNITY', global: true }), tr, 'sw').where).toBe('Duniani kote');
    } finally {
      await act(async () => {
        await i18n.changeLanguage('en');
      });
    }
  });
});

describe('Explore controls keep their names', () => {
  test('header, search, filters, tabs and Create & Host', async () => {
    mockList.mockResolvedValue(page([card('a1')]));
    await show();
    await waitFor(() => expect(screen.getAllByTestId('explore-card')).toHaveLength(1));
    // No big title or subtitle on screen any more: screen readers still hear an "Explore" header.
    expect(screen.getByRole('header', { name: 'Explore' })).toBe(screen.getByTestId('explore-topbar-title'));
    expect(screen.queryByText('Discover activities around you')).toBeNull();
    expect(screen.getByLabelText('Country: Tanzania. Change')).toBe(screen.getByTestId('explore-country'));
    expect(screen.getByTestId('account-button')).toBeTruthy();
    // Search is a button in the top bar; it opens the field.
    expect(screen.getByLabelText('Search')).toBe(screen.getByTestId('explore-search-open'));
    await fireEvent.press(screen.getByTestId('explore-search-open'));
    expect(screen.getByLabelText('Search activities…')).toBe(screen.getByTestId('explore-search'));
    await fireEvent.press(screen.getByTestId('explore-search-cancel'));
    expect(screen.getByTestId('explore-filters')).toHaveProp('accessibilityLabel', 'Filters');
    for (const name of ['Activities', 'Communities', 'Events']) expect(screen.getByRole('tab', { name })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Activities' })).toBeSelected();
    expect(screen.getByTestId('explore-list')).toBeTruthy();
    const host = screen.getByTestId('explore-host');
    expect(host).toHaveProp('accessibilityLabel', 'Create & Host');
    await fireEvent.press(host);
    expect(jest.requireMock('expo-router').router.push).toHaveBeenCalledWith('/host');
  });

  test('communities have no Create & Host and count "1 member" in the singular', async () => {
    mockList.mockImplementation(async (q: { tab: string }) => page([card(q.tab === 'communities' ? 'c1' : 'a1', q.tab === 'communities' ? { type: 'COMMUNITY', countLabel: 'members', count: 1, capacity: null, registration: null, official: true } : {})]));
    await show();
    await waitFor(() => expect(screen.getAllByTestId('explore-card')).toHaveLength(1));
    await fireEvent.press(screen.getByRole('tab', { name: 'Communities' }));
    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith({ tab: 'communities', country: 'TZ', page: 1 }));
    expect(screen.queryByTestId('explore-host')).toBeNull();
    expect(await screen.findByText('1 member')).toBeTruthy();
    expect(screen.getByText('Official')).toBeTruthy();
    expect(screen.queryByText('1 members')).toBeNull();
  });

  test('a city from the filters sheet narrows the list and lights the filter button', async () => {
    mockList.mockResolvedValue(page([card('a1')]));
    await show();
    await waitFor(() => expect(screen.getAllByTestId('explore-card')).toHaveLength(1));
    await fireEvent.press(screen.getByTestId('explore-filters'));
    await fireEvent.press(await screen.findByTestId('explore-city-Arusha'));
    await fireEvent.press(screen.getByTestId('explore-filters-apply'));
    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith({ tab: 'activities', country: 'TZ', city: 'Arusha', page: 1 }));
    expect(screen.getByTestId('explore-filters')).toHaveProp('accessibilityLabel', 'Filters, 1 on');
    expect(screen.getByTestId('explore-filters-badge')).toHaveTextContent('1');
    expect(screen.getByText('In Arusha')).toBeTruthy();
  });

  test('a long country list can be searched', async () => {
    const many = [['TZ', 'Tanzania'], ['KE', 'Kenya'], ['UG', 'Uganda'], ['RW', 'Rwanda'], ['BI', 'Burundi'], ['MW', 'Malawi'], ['ZM', 'Zambia'], ['GH', 'Ghana'], ['NG', 'Nigeria'], ['EG', 'Egypt']].map(([code, name]) => ({ code, name }));
    const api = jest.requireMock('@/core/api').api;
    const original = api.explore.countries;
    api.explore.countries = async () => many;
    try {
      mockList.mockResolvedValue(page([card('a1')]));
      await show();
      await fireEvent.press(screen.getByTestId('explore-country'));
      const search = await screen.findByTestId('explore-country-search');
      // The country in use comes right after "All countries", already ticked.
      const rows = screen.getAllByTestId(/^explore-country-([A-Z]{2}|all)$/);
      expect(rows.slice(0, 3).map((r) => r.props.testID)).toEqual(['explore-country-all', 'explore-country-TZ', 'explore-country-KE']);
      expect(rows[1]).toBeSelected();
      await fireEvent.changeText(search, 'ug');
      await waitFor(() => expect(screen.queryByText('Kenya')).toBeNull());
      await fireEvent.press(screen.getByText('Uganda'));
      await waitFor(() => expect(mockList).toHaveBeenLastCalledWith({ tab: 'activities', country: 'UG', page: 1 }));
    } finally {
      api.explore.countries = original;
    }
  });
});
