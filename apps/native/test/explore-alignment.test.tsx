import type { ExploreCard, ExplorePage } from '@enhakkore/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { initI18n } from '@/core/i18n';
import { ExploreCardView, heartPlacement } from '@/features/explore/ExploreCardView';
import { ExploreScreen } from '@/features/explore/ExploreScreen';
import { buildTheme, gutterFor } from '@/ui';

/*
 * Two rules the owner asked for after the first Explore previews:
 * 1. The card's save heart must not take taps meant for the title. On the
 *    photo-first card its 48-point touch area sits wholly on the photo, in the
 *    top-right corner, well above the title, and outside the card's own button.
 * 2. The header (top bar, tabs, views, chips) must not jump when Discover
 *    changes to Recaps or Voting: all three lists pad it the same way.
 */

const mockList = jest.fn();
jest.mock('@/core/api', () => ({
  api: {
    explore: { list: (...a: unknown[]) => mockList(...a), countries: async () => [{ code: 'TZ', name: 'Tanzania' }] },
    saved: { ids: async () => [], toggle: jest.fn() },
    // Recaps and Voting stay loading: only their padding matters here.
    recaps: { list: () => new Promise(() => undefined) },
  },
  client: { get: () => new Promise(() => undefined) },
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

const card = (id: string, extra: Partial<ExploreCard> = {}): ExploreCard => ({
  type: 'ACTIVITY', id, slug: `walk-${id}`, title: 'Materuni Waterfalls Day Hike and Coffee Farm Tour', href: `/activities/walk-${id}`, image: null, summary: null,
  category: 'Hiking & Nature Walks', chip: 'sports', city: 'Moshi', country: 'Tanzania', where: 'Moshi, Tanzania', startsAt: '2026-12-20T05:00:00.000Z',
  recurring: false, count: 3, countLabel: 'joined', capacity: 12, host: 'Amani', registration: 'OPEN', official: false, global: false, ...extra,
});
const page = (items: ExploreCard[]): ExplorePage => ({
  total: items.length, all: items.length, page: 1, hasMore: false,
  chips: [{ key: 'sports', label: 'Sports & Fitness', count: items.length }], cities: [{ name: 'Moshi', count: items.length }], items,
});

const t = buildTheme('dark');
let client: QueryClient | null = null;
function wrap(ui: React.ReactElement) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

beforeAll(() => initI18n('en'));
afterEach(() => {
  client?.clear();
  client = null;
  mockList.mockReset();
});

describe('the Explore card heart', () => {
  // The card is the window less two gutters: 320 on a 360-point phone, 344 at 384, 353 at 393, 372 at 412, and wider on tablets.
  test.each([320, 344, 353, 372, 560])('at a %i-point card its whole touch area is on the photo, clear of the title', (cardWidth) => {
    const p = heartPlacement(t, cardWidth);
    expect(p.touch.width).toBeGreaterThanOrEqual(48);
    expect(p.touch.height).toBeGreaterThanOrEqual(48);
    // On the photo (and so inside the card: Android drops touches outside the parent).
    expect(p.touch.x).toBeGreaterThanOrEqual(p.photo.x);
    expect(p.touch.y).toBeGreaterThanOrEqual(p.photo.y);
    expect(p.touch.x + p.touch.width).toBeLessThanOrEqual(p.photo.x + p.photo.width);
    expect(p.touch.y + p.touch.height).toBeLessThanOrEqual(p.photo.y + p.photo.height);
    // The title starts under the photo: the touch area ends a long way above it.
    expect(p.titleTop - (p.touch.y + p.touch.height)).toBeGreaterThan(80);
  });

  test('the card draws it there: top-right on the photo, a 40-point dark circle with a 48-point touch area', async () => {
    await render(wrap(<ExploreCardView card={card('a1')} saved={false} onPress={jest.fn()} onSave={jest.fn()} />));
    const heart = screen.getByTestId('explore-save');
    const p = heartPlacement(t, 320);
    expect(StyleSheet.flatten(heart.props.style)).toMatchObject({ position: 'absolute', top: p.inset, right: p.inset });
    expect(StyleSheet.flatten(heart.props.style).left).toBeUndefined();
    expect(heart.props.hitSlop).toBe(p.slop);
    expect(p.heart + p.slop * 2).toBe(t.touchTarget);
    expect(screen.getByTestId('explore-save-heart', { includeHiddenElements: true }).parent).toHaveStyle({ backgroundColor: t.colors.scrim, width: p.heart, height: p.heart });
  });

  test('a press on the heart saves and never opens the card; a press on the card opens it and never saves', async () => {
    const onSave = jest.fn();
    const onPress = jest.fn();
    await render(wrap(<ExploreCardView card={card('a1')} saved={false} onPress={onPress} onSave={onSave} />));
    // The heart is not inside the card's button, so the two can never take each other's taps.
    const cardButton = screen.getByTestId('explore-card');
    expect(screen.queryAllByTestId('explore-save').filter((h) => isInside(h, cardButton))).toHaveLength(0);
    await fireEvent.press(screen.getByTestId('explore-save'));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('explore-card-title'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  test('the category and the status sit on the photo; the title, when, where and joined sit under it', async () => {
    await render(wrap(<ExploreCardView card={card('a1')} saved={false} onPress={jest.fn()} onSave={jest.fn()} />));
    const photo = screen.getByTestId('explore-card-media');
    expect(isInside(screen.getByTestId('explore-card-category'), photo)).toBe(true);
    expect(isInside(screen.getByTestId('explore-card-status'), photo)).toBe(true);
    expect(isInside(screen.getByTestId('explore-card-title'), photo)).toBe(false);
    expect(isInside(screen.getByTestId('explore-card-people'), photo)).toBe(false);
  });

  test('a long title may take three lines before it is cut', async () => {
    await render(wrap(<ExploreCardView card={card('a1')} saved={false} onPress={jest.fn()} onSave={jest.fn()} />));
    expect(screen.getByText('Materuni Waterfalls Day Hike and Coffee Farm Tour').props.numberOfLines).toBe(3);
  });
});

/** Whether a rendered element is inside another one. */
function isInside(node: { parent: unknown } | null, container: unknown): boolean {
  for (let n = node?.parent as { parent: unknown } | null; n; n = n.parent as { parent: unknown } | null) if (n === container) return true;
  return false;
}

describe('the Explore header stays put when the view changes', () => {
  const padding = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.contentContainerStyle);

  test('Discover, Recaps and Voting pad the shared header exactly the same way', async () => {
    mockList.mockResolvedValue(page([card('a1')]));
    await render(wrap(<ExploreScreen />));
    await waitFor(() => expect(screen.getAllByTestId('explore-card')).toHaveLength(1));
    const discover = padding('explore-list');
    // The screen's own gutter (24 in the test window, which is tablet-wide; 20 on phones).
    expect(discover).toMatchObject({ paddingHorizontal: gutterFor(Dimensions.get('window').width) });
    expect(discover.paddingTop ?? discover.padding).toBeUndefined();

    await fireEvent.press(screen.getByTestId('explore-views-recaps'));
    expect(screen.getByTestId('explore-topbar')).toBeTruthy();
    expect(padding('recap-feed')).toEqual(discover);

    await fireEvent.press(screen.getByTestId('explore-tabs-events'));
    await fireEvent.press(screen.getByTestId('explore-views-voting'));
    expect(screen.getByTestId('explore-topbar')).toBeTruthy();
    expect(padding('voting-list')).toEqual(discover);
  });
});
