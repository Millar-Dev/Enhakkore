import type { Paged, PlaceRow, Showcase } from '@enhakkore/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import i18n from 'i18next';
import { StyleSheet } from 'react-native';
import { initI18n } from '@/core/i18n';
import { Badge, ExperiencesScreen, openPlace } from '@/features/experiences/ExperiencesScreen';

/*
 * The redesigned Experiences tab: a skeleton only on the first load (never over
 * saved places), error and empty states with real ways out, the featured
 * carousel and visits row only where the showcase has them, hearts that save a
 * PLACE, no rating or price on any card, and every testID and label the tests
 * and e2e flows find it by.
 */

const mockShowcase = jest.fn();
const mockPlaces = jest.fn();
const mockToggle = jest.fn();
let mockStatus = 'signedIn';
const mockStore = new Map<string, string>();

jest.mock('@/core/api', () => ({
  api: {
    experiences: { showcase: (...a: unknown[]) => mockShowcase(...a), places: (...a: unknown[]) => mockPlaces(...a) },
    explore: { countries: async () => [{ code: 'TZ', name: 'Tanzania' }, { code: 'KE', name: 'Kenya' }] },
    saved: { ids: async () => ['PLACE:p2'], toggle: (...a: unknown[]) => mockToggle(...a) },
  },
}));
jest.mock('@/core/session/SessionProvider', () => ({ useSession: () => ({ status: mockStatus }) }));
jest.mock('@/core/storage/store', () => ({
  getStore: () => ({ getString: (k: string) => mockStore.get(k), set: (k: string, v: string) => mockStore.set(k, v), remove: (k: string) => mockStore.delete(k), keys: () => [...mockStore.keys()] }),
}));
jest.mock('expo-router', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => false };
  return { router, useRouter: () => router };
});

/** A row as /public/places sends it, with the rating and price fields the cards must never show. */
function row(id: string, extra: Partial<PlaceRow> & Record<string, unknown> = {}): PlaceRow {
  return {
    id,
    slug: `place-${id}`,
    name: `Place ${id}`,
    summary: null,
    coverImage: `/uploads/${id}.webp`,
    sponsored: false,
    visitedAt: null,
    area: 'Kariakoo',
    category: { name: 'Restaurants' },
    city: { name: 'Dar es Salaam' },
    country: { name: 'Tanzania' },
    memberRating: 4.7,
    priceRange: '$$$',
    ...extra,
  } as PlaceRow;
}
function paged(items: PlaceRow[], total = items.length): Paged<PlaceRow> {
  return { items, total, page: 1, pageSize: 24 };
}
const SHOWCASE: Showcase = {
  country: 'TZ',
  sections: [{ key: 'FOOD', count: 2 }],
  featured: [
    { id: 'f1', slug: 'mama-asha', name: 'Mama Asha’s Kitchen', summary: null, image: '/uploads/f1.webp', href: '/experiences/places/mama-asha', category: 'Restaurants', where: 'Kariakoo, Dar es Salaam, Tanzania', sponsored: true, submittedByBusiness: false, visitedAt: '2026-11-01T00:00:00.000Z' },
    { id: 'f2', slug: 'kizimbani', name: 'Kizimbani Spice Farm', summary: null, image: null, href: '/experiences/places/kizimbani', category: 'Tourist attractions', where: 'Zanzibar, Tanzania', sponsored: false, submittedByBusiness: false, visitedAt: '2026-10-01T00:00:00.000Z' },
  ],
  visits: [
    { id: 'f1', slug: 'mama-asha', name: 'Mama Asha’s Kitchen', summary: null, image: '/uploads/f1.webp', href: '/experiences/places/mama-asha', category: 'Restaurants', where: 'Kariakoo, Dar es Salaam, Tanzania', sponsored: true, submittedByBusiness: false, visitedAt: '2026-11-01T00:00:00.000Z' },
    { id: 'v1', slug: 'napuru', name: 'Napuru Waterfalls', summary: null, image: '/uploads/v1.webp', href: '/experiences/places/napuru', category: 'Nature', where: 'Arusha, Tanzania', sponsored: false, submittedByBusiness: false, visitedAt: '2026-09-01T00:00:00.000Z' },
  ],
  videos: [{ url: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'A morning at Chemka', poster: null, addedAt: '2026-11-02T00:00:00.000Z', place: { slug: 'chemka', name: 'Chemka Hot Springs', href: '/experiences/places/chemka', where: 'Moshi, Tanzania', sponsored: false } }],
};
const PLACES_KEY = (extra: { section?: string; q?: string; country?: string } = {}) => ['xp', 'places', { country: 'TZ', section: '', q: '', ...extra }];

let client: QueryClient | null = null;
async function show(seed?: (c: QueryClient) => void) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  seed?.(client);
  await render(
    <QueryClientProvider client={client}>
      <ExperiencesScreen />
    </QueryClientProvider>,
  );
}
/** Places and showcase already saved on the phone. */
function cached(c: QueryClient, items: PlaceRow[] = [row('p1', { visitedAt: '2026-11-01T00:00:00.000Z' }), row('p2', { sponsored: true })]) {
  c.setQueryData(PLACES_KEY(), { pages: [paged(items)], pageParams: [1] });
  c.setQueryData(['xp', 'showcase', 'TZ'], SHOWCASE);
  c.setQueryData(['countries'], [{ code: 'TZ', name: 'Tanzania' }, { code: 'KE', name: 'Kenya' }]);
}
const never = <T,>() => new Promise<T>(() => undefined);

beforeAll(() => initI18n('en'));
afterEach(() => {
  client?.clear();
  client = null;
});
beforeEach(() => {
  mockShowcase.mockReset();
  mockPlaces.mockReset();
  mockToggle.mockReset();
  mockStore.clear();
  mockStatus = 'signedIn';
  jest.requireMock('expo-router').router.push.mockClear();
});

describe('Experiences loading, error and empty states', () => {
  test('the first load shows tile-shaped skeletons (and a featured stand-in), then the places', async () => {
    let answer: (p: Paged<PlaceRow>) => void = () => undefined;
    mockPlaces.mockReturnValueOnce(new Promise<Paged<PlaceRow>>((resolve) => (answer = resolve)));
    mockShowcase.mockReturnValue(never());
    await show();
    expect(screen.getByTestId('xp-loading')).toBeTruthy();
    expect(screen.getByLabelText('Loading…')).toBeTruthy();
    // Silent for screen readers (the grid skeleton already says it is loading), but drawn.
    expect(screen.getByTestId('xp-featured-loading', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('xp-card')).toBeNull();
    await act(async () => answer(paged([row('p1')])));
    await waitFor(() => expect(screen.getAllByTestId('xp-card')).toHaveLength(1));
    expect(screen.queryByTestId('xp-loading')).toBeNull();
  });

  test('saved places show at once, with no skeleton, while both lists reload behind', async () => {
    mockPlaces.mockReturnValue(never());
    mockShowcase.mockReturnValue(never());
    await show(cached);
    expect(screen.queryByTestId('xp-loading')).toBeNull();
    expect(screen.queryByTestId('xp-featured-loading')).toBeNull();
    // Two featured cards and two grid tiles.
    expect(screen.getAllByTestId('xp-card')).toHaveLength(4);
    expect(screen.getByTestId('xp-count')).toHaveTextContent('2 places · Tanzania');
  });

  test('a failed first load shows the error with a working retry', async () => {
    mockPlaces.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(paged([row('p1')]));
    mockShowcase.mockResolvedValue({ ...SHOWCASE, featured: [], visits: [], videos: [] });
    await show();
    await waitFor(() => expect(screen.getByTestId('xp-error')).toBeTruthy());
    expect(screen.getByText('Could not load places. Check your connection and try again.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('xp-error-retry'));
    await waitFor(() => expect(screen.getAllByTestId('xp-card')).toHaveLength(1));
    expect(screen.queryByTestId('xp-error')).toBeNull();
  });

  test('a country with no places says so and offers every country', async () => {
    mockPlaces.mockResolvedValue(paged([]));
    mockShowcase.mockResolvedValue({ ...SHOWCASE, featured: [], visits: [], videos: [] });
    await show();
    await waitFor(() => expect(screen.getByTestId('xp-empty')).toBeTruthy());
    expect(screen.getByText('No places in Tanzania yet.')).toBeTruthy();
    expect(screen.queryByTestId('xp-featured')).toBeNull();
    await fireEvent.press(screen.getByTestId('xp-empty-countries'));
    await waitFor(() => expect(mockPlaces).toHaveBeenLastCalledWith(expect.not.objectContaining({ country: expect.anything() })));
    expect(mockStore.get('enh.explore.country')).toBe('ALL');
  });

  test('a category with nothing in it offers to show every place again', async () => {
    mockPlaces.mockImplementation(async (input: { section?: string }) => (input.section ? paged([]) : paged([row('p1')])));
    mockShowcase.mockResolvedValue(SHOWCASE);
    await show();
    await waitFor(() => expect(screen.getAllByTestId('xp-card').length).toBeGreaterThan(0));
    await fireEvent.press(screen.getByTestId('xp-chip-VENUES'));
    await waitFor(() => expect(screen.getByTestId('xp-empty')).toBeTruthy());
    expect(mockPlaces).toHaveBeenLastCalledWith(expect.objectContaining({ section: 'VENUES', country: 'TZ' }));
    expect(screen.getByText('No places match this search or category.')).toBeTruthy();
    // Featured and visits belong to browsing everything; a category shows only its places.
    expect(screen.queryByTestId('xp-featured')).toBeNull();
    expect(screen.queryByTestId('xp-videos')).toBeNull();
    await fireEvent.press(screen.getByTestId('xp-empty-clear'));
    await waitFor(() => expect(screen.getByTestId('xp-featured')).toBeTruthy());
    expect(screen.getByRole('tab', { name: 'Venues' }).props.accessibilityState).toEqual(expect.objectContaining({ selected: false }));
  });
});

describe('Experiences content', () => {
  test('featured places carry the Featured label, Paid promotion when paid, and page dots', async () => {
    mockPlaces.mockReturnValue(never());
    mockShowcase.mockReturnValue(never());
    await show(cached);
    const featured = screen.getByTestId('xp-featured');
    expect(within(featured).getByText('Featured by Enhakkore')).toBeTruthy();
    expect(within(featured).getAllByTestId('xp-card-featured')).toHaveLength(2);
    expect(within(featured).getAllByTestId('xp-card-paid')).toHaveLength(1);
    // The dots are for the eye only: hidden from screen readers, which read each card.
    expect(screen.getByTestId('xp-featured-dots', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('xp-featured-dot-active', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByLabelText('Featured. Mama Asha’s Kitchen. Restaurants. Kariakoo, Dar es Salaam, Tanzania. Visited by Enhakkore. Paid promotion')).toBeTruthy();
    // With Tanzania chosen, cards leave the country out of the location (the header line names it).
    expect(within(featured).getByText('Kariakoo, Dar es Salaam')).toBeTruthy();
  });

  test('the visits row lists videos first and leaves out places already featured', async () => {
    mockPlaces.mockReturnValue(never());
    mockShowcase.mockReturnValue(never());
    await show(cached);
    const reel = screen.getByTestId('xp-videos');
    const cards = within(reel).getAllByTestId('xp-reel-card');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByText('A morning at Chemka')).toBeTruthy();
    expect(within(cards[0]).getByTestId('xp-reel-play')).toBeTruthy();
    expect(within(cards[1]).getByText('Napuru Waterfalls')).toBeTruthy();
    expect(within(reel).queryByText('Mama Asha’s Kitchen')).toBeNull();
    await fireEvent.press(cards[0]);
    expect(jest.requireMock('expo-router').router.push).toHaveBeenLastCalledWith({ pathname: '/experiences/places/[slug]', params: { slug: 'chemka', tab: 'media' } });
  });

  test('grid tiles show category, name and where, and never a rating or a price', async () => {
    mockPlaces.mockReturnValue(never());
    mockShowcase.mockReturnValue(never());
    await show(cached);
    expect(screen.getByText('Place p1')).toBeTruthy();
    expect(screen.getAllByText('Restaurants').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('xp-card-visited').length).toBeGreaterThan(0);
    expect(screen.queryByText(/4\.7/)).toBeNull();
    expect(screen.queryByText(/\$\$\$/)).toBeNull();
    expect(screen.queryByText(/★/)).toBeNull();
    await fireEvent.press(screen.getByLabelText('Place p1. Restaurants. Kariakoo, Dar es Salaam, Tanzania. Visited by Enhakkore'));
    expect(jest.requireMock('expo-router').router.push).toHaveBeenLastCalledWith({ pathname: '/experiences/places/[slug]', params: { slug: 'place-p1' } });
  });

  test('hearts save a PLACE for members and are not drawn for visitors', async () => {
    mockPlaces.mockReturnValue(never());
    mockShowcase.mockReturnValue(never());
    mockToggle.mockResolvedValue({ saved: true });
    await show(cached);
    // p2 is already saved on the server.
    await waitFor(() => expect(screen.getByLabelText('Remove Place p2 from saved')).toBeTruthy());
    await fireEvent.press(screen.getByLabelText('Save Place p1'));
    await waitFor(() => expect(mockToggle).toHaveBeenCalledWith('PLACE', 'p1'));
    expect(screen.getAllByTestId('xp-save').length).toBe(4);

    client?.clear();
    mockStatus = 'signedOut';
    await show(cached);
    expect(screen.queryByTestId('xp-save')).toBeNull();
  });

  test('search runs on submit and the clear button brings every place back', async () => {
    mockPlaces.mockResolvedValue(paged([row('p1')]));
    mockShowcase.mockResolvedValue(SHOWCASE);
    await show();
    await waitFor(() => expect(screen.getAllByTestId('xp-card').length).toBeGreaterThan(0));
    const field = screen.getByTestId('xp-search');
    expect(field.props.placeholder).toBe('Search places by name or area');
    await fireEvent.changeText(field, '  kahawa ');
    await fireEvent(field, 'submitEditing', { nativeEvent: { text: '  kahawa ' } });
    await waitFor(() => expect(mockPlaces).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'kahawa' })));
    expect(screen.getByTestId('xp-heading')).toHaveTextContent('Results for “kahawa”');
    await fireEvent.press(screen.getByTestId('xp-search-clear'));
    await waitFor(() => expect(screen.getByTestId('xp-heading')).toHaveTextContent('All Places'));
  });

  test('the controls keep their testIDs and labels', async () => {
    mockPlaces.mockReturnValue(never());
    mockShowcase.mockReturnValue(never());
    await show(cached);
    expect(screen.getByTestId('xp-list')).toBeTruthy();
    expect(screen.getByTestId('xp-header-title')).toHaveTextContent('Experiences');
    expect(screen.getByText('Eat · Stay · Gather · Explore')).toBeTruthy();
    expect(screen.getByLabelText('Country: Tanzania. Change')).toBe(screen.getByTestId('xp-country'));
    expect(screen.getByTestId('xp-categories')).toBeTruthy();
    for (const [key, name] of [['FOOD', 'Restaurants'], ['STAYS', 'Hotels'], ['VENUES', 'Venues'], ['ATTRACTIONS', 'Attractions']]) {
      expect(screen.getByTestId(`xp-chip-${key}`)).toBe(screen.getByRole('tab', { name }));
    }
    await fireEvent.press(screen.getByTestId('xp-chip-STAYS'));
    expect(screen.getByRole('tab', { name: 'Hotels' }).props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
    expect(screen.getByTestId('xp-heading')).toHaveTextContent('Hotels & Stays');
    // Pressing the chosen category again shows every place.
    await fireEvent.press(screen.getByTestId('xp-chip-STAYS'));
    expect(screen.getByTestId('xp-heading')).toHaveTextContent('All Places');
  });

  test('openPlace keeps its route and the media tab', () => {
    openPlace('napuru');
    expect(jest.requireMock('expo-router').router.push).toHaveBeenLastCalledWith({ pathname: '/experiences/places/[slug]', params: { slug: 'napuru' } });
    openPlace('napuru', 'media');
    expect(jest.requireMock('expo-router').router.push).toHaveBeenLastCalledWith({ pathname: '/experiences/places/[slug]', params: { slug: 'napuru', tab: 'media' } });
  });
});

describe('Experiences in Swahili', () => {
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage('en');
    });
  });

  test('the new words are translated, not left in English', async () => {
    await act(async () => {
      await i18n.changeLanguage('sw');
    });
    mockPlaces.mockReturnValue(never());
    mockShowcase.mockReturnValue(never());
    await show(cached);
    expect(screen.getByTestId('xp-search').props.placeholder).toBe('Tafuta maeneo kwa jina au mtaa');
    expect(screen.getAllByText('Imechaguliwa')).toHaveLength(2);
    expect(screen.getByTestId('xp-categories').props.accessibilityLabel).toBe('Aina za maeneo');
    expect(screen.getByRole('tab', { name: 'Migahawa' })).toBeTruthy();
    expect(screen.getByTestId('xp-count')).toHaveTextContent('maeneo 2 · Tanzania');
  });
});

describe('the legacy Badge other screens import', () => {
  test('keeps its props and draws 12-point text (was 10.5)', async () => {
    await render(
      <>
        <Badge label="Verified" />
        <Badge label="Official" gold style={{ marginTop: 4 }} />
      </>,
    );
    for (const label of ['Verified', 'Official']) {
      const size = StyleSheet.flatten(screen.getByText(label).props.style).fontSize;
      expect(size).toBeGreaterThanOrEqual(12);
    }
  });
});
