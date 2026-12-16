import type { TripListing } from '@enhakkore/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import i18n from 'i18next';
import { initI18n } from '@/core/i18n';
import { leadPrice } from '@/features/travel/data';
import { NBSP } from '@/features/travel/format';
import { TravelScreen } from '@/features/travel/TravelScreen';

/*
 * The redesigned Travel tab: a skeleton only when nothing is saved, error and
 * empty states with real ways out, package cards that show only what the trip
 * says, the heart for signed-in members, the trip carousel, completed trips as
 * memories, and the Private & Custom card. testIDs and labels stay as before.
 */

const mockTrips = jest.fn();
const mockTrip = jest.fn();
const mockToggle = jest.fn();
const mockOpenLink = jest.fn();
let mockStatus = 'signedOut';
let mockOnline = true;
let mockSavedIds: string[] = [];
let mockSite: unknown = { settings: { contact: { numbers: [] }, whatsapp: {} } };

jest.mock('@/core/api', () => ({
  api: {
    travel: { trips: (...a: unknown[]) => mockTrips(...a), trip: (...a: unknown[]) => mockTrip(...a) },
    site: async () => mockSite,
    saved: { ids: async () => mockSavedIds, toggle: (...a: unknown[]) => mockToggle(...a) },
  },
}));
jest.mock('@/core/session/SessionProvider', () => ({ useSession: () => ({ status: mockStatus, user: null }) }));
jest.mock('@/core/net/useOnline', () => ({ useOnline: () => mockOnline }));
jest.mock('@/core/links', () => ({ ...jest.requireActual('@/core/links'), openLink: (...a: unknown[]) => mockOpenLink(...a) }));
jest.mock('expo-router', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
  return { router, useRouter: () => router };
});

const WHATSAPP_SITE = { settings: { contact: { numbers: [{ label: 'Trips', digits: '255700000001', whatsapp: true }] }, whatsapp: {} } };
const push = () => jest.requireMock('expo-router').router.push as jest.Mock;
/** Text exactly as drawn, no-break spaces included (the default matcher folds them into spaces). */
const raw = { normalizer: (text: string) => text };
const nb = (text: string) => text.replace(/ /g, NBSP);

type Departure = NonNullable<TripListing['nextDeparture']>;
const departure = (extra: Partial<Departure> = {}): Departure => ({
  startDate: '2026-12-18T12:00:00.000Z', endDate: '2026-12-20T12:00:00.000Z', capacity: 28, seatsLeft: 26, bookable: true, price: 270000, ...extra,
});
function trip(slug: string, title: string, extra: Partial<TripListing> = {}): TripListing {
  return {
    id: `id-${slug}`, slug, title, subtitle: null, summary: '', type: 'GROUP', stage: 'REGISTRATION_OPEN', destinationLabel: 'Arusha, Tanzania',
    durationDays: 3, durationNights: 2, basePrice: 270000, currency: 'TZS', priceTiers: [], heroImage: '/packages/arusha/napuru-waterfalls.webp',
    isPast: false, nextDeparture: null, departures: [], ...extra,
  };
}
const ESCAPE = trip('arusha-escape', 'Arusha Escape', { nextDeparture: departure(), departures: [departure()] });
const MERU = trip('mount-meru', 'Mount Meru Sunrise', {
  type: 'ADVENTURE', stage: 'TRIP_CONFIRMED', destinationLabel: 'Arusha National Park, Tanzania', heroImage: '/packages/arusha/mount-meru.webp',
  nextDeparture: departure({ startDate: '2027-02-27T12:00:00.000Z', endDate: '2027-03-01T12:00:00.000Z', seatsLeft: 3, price: 450000 }),
});
const HERITAGE = trip('heritage-weekend', 'Arusha Heritage Weekend', {
  type: 'CULTURAL', stage: 'COMPLETED', isPast: true, heroImage: '/packages/arusha/cultural-heritage-centre.webp',
  departures: [{ startDate: '2026-11-13T12:00:00.000Z', endDate: '2026-11-15T12:00:00.000Z' }],
});

/** Upcoming and completed trips as the API would answer them. */
function answer(upcoming: TripListing[], past: TripListing[] = []) {
  mockTrips.mockImplementation(async (when: string) => ({ items: when === 'past' ? past : upcoming }));
}
/** A request that never answers: the screen keeps what it has. */
const pending = () => new Promise<never>(() => undefined);

let client: QueryClient | null = null;
async function show(seed?: (c: QueryClient) => void) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  seed?.(client);
  await render(
    <QueryClientProvider client={client}>
      <TravelScreen />
    </QueryClientProvider>,
  );
}
const cards = () => screen.queryAllByTestId('trip-card');
/** Every piece of text on screen, hidden parts included. */
function allText(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(allText);
  if (node && typeof node === 'object' && 'children' in node) return allText((node as { children: unknown }).children ?? []);
  return [];
}
/** For parts screen readers skip (the look-alike button, the dots): they are read through the card and the pager. */
const hidden = { includeHiddenElements: true };

beforeAll(() => initI18n('en'));
beforeEach(() => {
  mockTrips.mockReset();
  mockTrip.mockReset();
  mockTrip.mockImplementation(pending);
  mockToggle.mockReset();
  mockOpenLink.mockReset();
  mockStatus = 'signedOut';
  mockOnline = true;
  mockSavedIds = [];
  mockSite = { settings: { contact: { numbers: [] }, whatsapp: {} } };
  push().mockClear();
  answer([ESCAPE], [HERITAGE]);
});
afterEach(() => {
  client?.clear();
  client = null;
});

describe('Travel loading, error and empty states', () => {
  test('the first load shows a card-shaped skeleton, then the trips', async () => {
    let reply: (value: { items: TripListing[] }) => void = () => undefined;
    mockTrips.mockImplementation((when: string) => (when === 'past' ? Promise.resolve({ items: [] }) : new Promise((resolve) => (reply = resolve))));
    await show();
    expect(screen.getByTestId('travel-header-title')).toHaveTextContent('Travel');
    expect(screen.getByText('Group trips, safaris and custom journeys')).toBeTruthy();
    expect(screen.getByTestId('travel-skeleton')).toHaveProp('accessibilityLabel', 'Loading…');
    expect(cards()).toHaveLength(0);
    await act(async () => reply({ items: [ESCAPE] }));
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(screen.queryByTestId('travel-skeleton')).toBeNull();
  });

  test('saved trips show at once, with no skeleton, and stay while they reload', async () => {
    mockTrips.mockImplementation(pending);
    await show((c) => c.setQueryData(['travel', 'trips', 'upcoming'], { items: [ESCAPE, MERU] }));
    expect(cards()).toHaveLength(2);
    expect(screen.queryByTestId('travel-skeleton')).toBeNull();
    // Pull to refresh: the request hangs, the cards stay.
    await act(async () => screen.getByTestId('travel-list').props.refreshControl.props.onRefresh());
    expect(mockTrips).toHaveBeenCalledWith('upcoming');
    expect(cards()).toHaveLength(2);
    expect(screen.queryByTestId('travel-skeleton')).toBeNull();
  });

  test('both lists load from the start, so Completed opens without waiting', async () => {
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(mockTrips).toHaveBeenCalledWith('upcoming');
    expect(mockTrips).toHaveBeenCalledWith('past');
    await fireEvent.press(screen.getByTestId('travel-tabs-completed'));
    expect(screen.queryByTestId('travel-skeleton')).toBeNull();
    expect(screen.getByText('Arusha Heritage Weekend')).toBeTruthy();
    expect(mockTrips).toHaveBeenCalledTimes(2);
  });

  test('an error with nothing saved offers to try again', async () => {
    mockTrips.mockImplementation(async (when: string) => {
      if (when === 'upcoming') throw new Error('offline');
      return { items: [] };
    });
    await show();
    const error = await screen.findByTestId('travel-error');
    expect(error).toHaveTextContent(/Trips could not be loaded/);
    answer([ESCAPE]);
    await fireEvent.press(screen.getByTestId('travel-error-retry'));
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(screen.queryByTestId('travel-error')).toBeNull();
  });

  test('offline with nothing saved says so', async () => {
    mockOnline = false;
    mockTrips.mockRejectedValue(new Error('offline'));
    await show();
    expect(await screen.findByTestId('travel-error')).toHaveTextContent(/You're offline/);
  });

  test('no upcoming trips: say so, and offer WhatsApp when the team has a number', async () => {
    mockSite = WHATSAPP_SITE;
    answer([]);
    await show();
    expect(await screen.findByTestId('travel-empty')).toHaveTextContent(/No upcoming trips right now/);
    await fireEvent.press(await screen.findByTestId('travel-message-us'));
    expect(mockOpenLink).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/wa\.me\/255700000001\?text=/), expect.anything());
  });

  test('no WhatsApp number: no WhatsApp buttons at all', async () => {
    answer([]);
    await show();
    await screen.findByTestId('travel-empty');
    await waitFor(() => expect(client!.getQueryData(['site'])).toBeTruthy());
    expect(screen.queryByTestId('travel-message-us')).toBeNull();
    expect(screen.queryByTestId('private-trip-whatsapp')).toBeNull();
    expect(screen.getByTestId('private-trip-start')).toBeTruthy();
  });

  test('no completed trips: say so and go back to Upcoming', async () => {
    answer([ESCAPE], []);
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    await fireEvent.press(screen.getByTestId('travel-tabs-completed'));
    const empty = await screen.findByTestId('travel-empty');
    expect(empty).toHaveTextContent(/No completed trips yet/);
    expect(empty).toHaveTextContent(/Trips appear here once they have taken place\./);
    await fireEvent.press(screen.getByTestId('travel-see-upcoming'));
    expect(screen.getByTestId('travel-tabs-upcoming')).toBeSelected();
    expect(cards()).toHaveLength(1);
  });

  test('nothing in either tab: Completed does not send you to an empty Upcoming', async () => {
    answer([], []);
    await show();
    await screen.findByTestId('travel-empty');
    await fireEvent.press(screen.getByTestId('travel-tabs-completed'));
    await waitFor(() => expect(screen.getByTestId('travel-empty')).toHaveTextContent(/No completed trips yet/));
    expect(screen.queryByTestId('travel-see-upcoming')).toBeNull();
  });
});

describe('an upcoming trip card', () => {
  test('shows only the trip’s own facts, each kept whole', async () => {
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    const card = cards()[0]!;
    expect(within(card).getByText('Arusha Escape')).toBeTruthy();
    expect(screen.getByTestId('trip-type')).toHaveTextContent('Group trip');
    expect(screen.getByTestId('trip-stage')).toHaveTextContent('Registration open');
    // Dates and length never break inside ("3 / days" was the old bug).
    expect(within(screen.getByTestId('trip-dates')).getByText(nb('18 – 20 December 2026'), raw)).toBeTruthy();
    expect(within(screen.getByTestId('trip-length')).getByText(nb('3 days / 2 nights'), raw)).toBeTruthy();
    expect(screen.getByTestId('trip-destination')).toHaveTextContent('Arusha, Tanzania');
    expect(screen.getByTestId('trip-places')).toHaveTextContent('26 places left');
    const price = screen.getByTestId('trip-price');
    expect(within(price).getByText(leadPrice(ESCAPE, ESCAPE.nextDeparture))).toBeTruthy();
    expect(within(price).getByText(`${NBSP}/${NBSP}person`, raw)).toBeTruthy();
    expect(screen.getByTestId('trip-card-cta', hidden)).toHaveTextContent('View package');
    // One way in, with the same label as before.
    expect(screen.getByLabelText('Arusha Escape. 18 – 20 December 2026. Arusha, Tanzania')).toBe(card);
    expect(card).toHaveProp('accessibilityHint', 'View package');
    expect(screen.getAllByTestId('trip-cover')).toHaveLength(1);
    // Icons are drawn, never emoji.
    const texts = allText(screen.toJSON());
    expect(texts).toEqual(expect.arrayContaining(['Arusha Escape', 'View package', 'Group trip']));
    expect(texts.join(' ')).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  test('opens the trip page, which starts loading as the finger lands', async () => {
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    await fireEvent(cards()[0]!, 'pressIn');
    expect(mockTrip).toHaveBeenCalledWith('arusha-escape');
    await fireEvent.press(cards()[0]!);
    expect(push()).toHaveBeenCalledWith('/travel/arusha-escape');
  });

  test('a fact the trip does not have is left out, and a missing photo becomes a panel', async () => {
    const bare = trip('usambara-walk', 'Usambara Village Walk', { type: 'SOMETHING_NEW', stage: undefined, destinationLabel: null, heroImage: '', durationDays: 4, durationNights: 3, basePrice: 380000 });
    answer([bare]);
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    for (const id of ['trip-dates', 'trip-destination', 'trip-places', 'trip-type', 'trip-stage', 'trip-cover']) expect(screen.queryByTestId(id)).toBeNull();
    expect(screen.getByTestId('trip-cover-fallback')).toBeTruthy();
    expect(within(screen.getByTestId('trip-length')).getByText(nb('4 days / 3 nights'), raw)).toBeTruthy();
    expect(within(screen.getByTestId('trip-price')).getByText(leadPrice(bare))).toBeTruthy();
    expect(screen.getByLabelText('Usambara Village Walk')).toBe(cards()[0]);
  });

  test('places come from the departure: "Full", or "Applications closed"', async () => {
    answer([
      trip('full-trip', 'Chemka Hot Springs Day', { durationDays: 1, durationNights: 0, nextDeparture: departure({ startDate: '2027-01-10T06:00:00.000Z', endDate: '2027-01-10T18:00:00.000Z', seatsLeft: 0, bookable: false }) }),
      trip('closed-trip', 'Lake Duluti Paddle', { nextDeparture: departure({ seatsLeft: 5, bookable: false }) }),
    ]);
    await show();
    await waitFor(() => expect(cards()).toHaveLength(2));
    const places = screen.getAllByTestId('trip-places');
    expect(places[0]).toHaveTextContent('Full');
    expect(places[1]).toHaveTextContent('Applications closed');
    // A day trip: one date and "1 day".
    expect(within(screen.getAllByTestId('trip-dates')[0]!).getByText(nb('10 January 2027'), raw)).toBeTruthy();
    expect(within(screen.getAllByTestId('trip-length')[0]!).getByText(nb('1 day'), raw)).toBeTruthy();
  });

  test('the heart is for signed-in members: save and unsave', async () => {
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(screen.queryByTestId('trip-save-arusha-escape')).toBeNull();
    client?.clear();

    mockStatus = 'signedIn';
    mockToggle.mockResolvedValue({ saved: true });
    await show();
    const heart = await screen.findByTestId('trip-save-arusha-escape');
    expect(heart).toHaveProp('accessibilityLabel', 'Save Arusha Escape');
    await fireEvent.press(heart);
    expect(mockToggle).toHaveBeenCalledWith('TRIP', 'id-arusha-escape');
    await waitFor(() => expect(screen.getByTestId('trip-save-arusha-escape')).toHaveProp('accessibilityLabel', 'Remove Arusha Escape from saved'));
    expect(screen.getByTestId('trip-save-arusha-escape')).toBeSelected();
  });

  test('a saved trip shows as saved; a trip without an id has no heart', async () => {
    mockStatus = 'signedIn';
    mockSavedIds = ['TRIP:id-arusha-escape'];
    answer([ESCAPE, trip('old-cache', 'Old cached trip', { id: undefined })]);
    await show();
    await waitFor(() => expect(screen.getByTestId('trip-save-arusha-escape')).toHaveProp('accessibilityLabel', 'Remove Arusha Escape from saved'));
    expect(screen.queryByTestId('trip-save-old-cache')).toBeNull();
  });
});

describe('the trip carousel', () => {
  test('one trip: no dots', async () => {
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(screen.queryByTestId('travel-carousel-dots')).toBeNull();
  });

  test('several trips: dots and buttons step through them', async () => {
    answer([ESCAPE, MERU]);
    await show();
    await waitFor(() => expect(cards()).toHaveLength(2));
    const dots = screen.getByTestId('travel-carousel-dots');
    expect(dots).toHaveProp('accessibilityLabel', 'Trip 1 of 2');
    expect(screen.getByTestId('travel-carousel-dot-0', hidden)).toBeSelected();
    expect(screen.getByTestId('travel-carousel-prev')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('travel-carousel-next'));
    expect(screen.getByTestId('travel-carousel-dots')).toHaveProp('accessibilityLabel', 'Trip 2 of 2');
    expect(screen.getByTestId('travel-carousel-dot-1', hidden)).toBeSelected();
    expect(screen.getByTestId('travel-carousel-next')).toBeDisabled();
    // Screen readers swipe up and down on the dots.
    await fireEvent(screen.getByTestId('travel-carousel-dots'), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
    expect(screen.getByTestId('travel-carousel-dots')).toHaveProp('accessibilityLabel', 'Trip 1 of 2');
    // The second trip's facts are its own.
    expect(within(screen.getAllByTestId('trip-dates')[1]!).getByText(`27${NBSP}February${NBSP}– 1${NBSP}March${NBSP}2027`, raw)).toBeTruthy();
    expect(screen.getAllByTestId('trip-places')[1]).toHaveTextContent('3 places left');
    expect(screen.getAllByTestId('trip-stage')[1]).toHaveTextContent('Trip confirmed');
    expect(screen.getAllByTestId('trip-type')[1]).toHaveTextContent('Adventure');
  });
});

describe('completed trips', () => {
  test('photo-led memories that still open their page', async () => {
    const cancelled = trip('cancelled-trip', 'Cancelled Safari', { stage: 'CANCELLED', isPast: true, departures: [{ startDate: '2026-10-24T06:00:00.000Z', endDate: '2026-10-24T18:00:00.000Z' }] });
    answer([ESCAPE], [HERITAGE, cancelled]);
    mockStatus = 'signedIn';
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    await fireEvent.press(screen.getByTestId('travel-tabs-completed'));
    await waitFor(() => expect(cards()).toHaveLength(2));
    const pills = screen.getAllByTestId('trip-completed');
    expect(pills[0]).toHaveTextContent('Completed');
    expect(pills[1]).toHaveTextContent('Cancelled');
    expect(within(screen.getAllByTestId('trip-dates')[0]!).getByText(nb('13 – 15 November 2026'), raw)).toBeTruthy();
    expect(screen.getAllByTestId('trip-cover')).toHaveLength(2);
    // A memory, not a sale: no price, places or heart.
    for (const id of ['trip-price', 'trip-places', 'trip-card-cta', 'trip-save-heritage-weekend']) expect(screen.queryByTestId(id, hidden)).toBeNull();
    expect(cards()[0]).toHaveProp('accessibilityHint', 'See the trip');
    await fireEvent.press(cards()[0]!);
    expect(push()).toHaveBeenCalledWith('/travel/heritage-weekend');
  });
});

describe('Private & Custom', () => {
  test('a trip request opens the form; WhatsApp opens the team’s number', async () => {
    mockSite = WHATSAPP_SITE;
    await show();
    expect(screen.getByTestId('private-trip-card')).toHaveTextContent(/Your dates, your people, your pace/);
    await fireEvent.press(screen.getByTestId('private-trip-start'));
    expect(push()).toHaveBeenCalledWith('/private-trips');
    await fireEvent.press(await screen.findByTestId('private-trip-whatsapp'));
    expect(mockOpenLink).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/wa\.me\/255700000001\?text=/), expect.anything());
  });
});

test('in Swahili: the words, the dates and the package button', async () => {
  await act(async () => {
    await i18n.changeLanguage('sw');
  });
  try {
    await show();
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(screen.getByTestId('travel-tabs-upcoming')).toHaveTextContent('Zijazo');
    expect(within(screen.getByTestId('trip-dates')).getByText(nb('18 – 20 Desemba 2026'), raw)).toBeTruthy();
    expect(screen.getByTestId('trip-card-cta', hidden)).toHaveTextContent('Tazama kifurushi');
    expect(screen.getByTestId('trip-type')).toHaveTextContent('Safari ya kikundi');
    expect(screen.getByTestId('trip-stage')).toHaveTextContent('Usajili uko wazi');
  } finally {
    await act(async () => {
      await i18n.changeLanguage('en');
    });
  }
});
