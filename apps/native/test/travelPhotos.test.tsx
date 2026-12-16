import type { TripDetail, TripListing } from '@enhakkore/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { initI18n } from '@/core/i18n';
import { TravelScreen } from '@/features/travel/TravelScreen';
import { TripScreen } from '@/features/travel/TripScreen';

/* The Arusha Escape trip as the live API serves it: website paths, not full addresses. */
const SITE = 'https://www.theenhakkore.com';
const PHOTOS = ['napuru-waterfalls', 'mount-meru', 'cultural-heritage-centre', 'arusha-city', 'chemka-1', 'chemka-2'].map((n) => `/packages/arusha/${n}.webp`);
const departure = { startDate: '2026-12-18T12:00:00.000Z', endDate: '2026-12-20T12:00:00.000Z' };
const mockListing = {
  slug: 'arusha-escape', title: 'Arusha Escape', subtitle: null, summary: 'Three days away from the coast.', destinationLabel: 'Arusha, Tanzania',
  durationDays: 3, durationNights: 2, basePrice: 270000, currency: 'TZS', priceTiers: [], heroImage: PHOTOS[0], isPast: false,
  nextDeparture: { ...departure, seatsLeft: 26, bookable: true, price: 270000 }, departures: [departure],
} as unknown as TripListing;
const mockDetail = {
  ...mockListing, id: 't1', description: 'Three days away from the coast.', includes: [], excludes: [], toConfirm: [], requirements: [], itinerary: [],
  galleryItems: PHOTOS.map((src) => ({ src, alt: 'Arusha' })),
  departures: [{ ...departure, id: 'd1', seatsLeft: 26, bookable: true, price: 270000, bookingDeadline: null, past: false, capacity: 28 }],
} as unknown as TripDetail;

jest.mock('@/core/api', () => ({
  api: {
    travel: { trips: async () => ({ items: [mockListing] }), trip: async () => mockDetail },
    site: async () => ({ settings: { contact: { numbers: [] }, whatsapp: {} } }),
  },
}));
jest.mock('expo-router', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
  return { router, useRouter: () => router };
});
// The Travel list reads the session (the save heart is for signed-in members); a visitor here.
jest.mock('@/core/session/SessionProvider', () => ({ useSession: () => ({ status: 'signedOut', user: null }) }));

let client: QueryClient | null = null;
async function show(node: ReactElement) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}
const uris = () => screen.queryAllByTestId('trip-cover').map((n) => (n.props.source as { uri: string }).uri);

beforeAll(() => initI18n('en'));
afterEach(() => {
  client?.clear();
  client = null;
});

describe('trip photos', () => {
  it('the Travel card loads the cover from the website', async () => {
    await show(<TravelScreen />);
    await waitFor(() => expect(screen.getByText('Arusha Escape')).toBeTruthy());
    expect(uris()).toEqual([`${SITE}${PHOTOS[0]}`]);
  });

  it('a cover that cannot be loaded becomes a labelled panel, not a blank box', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await show(<TravelScreen />);
    await waitFor(() => expect(screen.getByTestId('trip-cover')).toBeTruthy());
    await act(async () => screen.getByTestId('trip-cover').props.onError({ error: 'HTTP 404' }));
    expect(screen.getByTestId('trip-cover-fallback')).toBeTruthy();
    expect(screen.getAllByText('Arusha, Tanzania').length).toBeGreaterThan(0);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('arusha-escape'), 'HTTP 404');
    warn.mockRestore();
  });

  it('the trip page loads every photo from the website, once each', async () => {
    await show(<TripScreen slug="arusha-escape" />);
    await waitFor(() => expect(screen.getAllByText('Arusha Escape').length).toBeGreaterThan(0));
    expect(uris()).toEqual(PHOTOS.map((p) => `${SITE}${p}`));
  });
});
