import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import { initI18n } from '@/core/i18n';
import { TripScreen } from '@/features/travel/TripScreen';

/**
 * A trip that has taken place shows "Past trip". The stage staff set while it
 * was on sale ("Registration open") stays on the record, and was shown beside
 * it, so the page said the trip was both over and open.
 */
const mockTrip = jest.fn();
jest.mock('@/core/api', () => ({ api: { travel: { trip: () => mockTrip() }, site: () => Promise.resolve({}) } }));
jest.mock('expo-router', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
  return { router, useRouter: () => router };
});

function trip(isPast: boolean) {
  return {
    id: 't1', slug: 'sample-trip', title: 'Sample trip', subtitle: null, destinationLabel: 'Arusha', summary: 'A short sample trip.', description: 'A short sample trip, three days in Arusha.',
    heroImage: null, galleryItems: [], videoUrl: null, itinerary: [], includes: [], excludes: [], toConfirm: [], requirements: null, cancellationPolicy: null,
    departures: isPast ? [] : [{ id: 'd1', startDate: '2099-03-01', endDate: '2099-03-04', seatsLeft: 5, bookable: true }],
    durationDays: 3, durationNights: 2, departureCity: 'Arusha', meetingPoint: null, minParticipants: null, maxParticipants: null, accommodation: null, transport: null,
    currency: 'USD', basePrice: 25000, priceTiers: [], depositAmount: null, paymentInstructions: null, stage: 'REGISTRATION_OPEN', isPast,
  };
}

async function show(isPast: boolean) {
  mockTrip.mockResolvedValue(trip(isPast));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><TripScreen slug="sample-trip" /></QueryClientProvider>);
  await screen.findAllByText('Sample trip');
}

beforeAll(() => initI18n('en'));

test('a past trip shows "Past trip" and not the stage set while it was on sale', async () => {
  await show(true);
  expect(screen.getAllByText('Past trip').length).toBeGreaterThan(0);
  expect(screen.queryByText('Registration open')).toBeNull();
});

test('an upcoming trip still shows its stage', async () => {
  await show(false);
  expect(screen.getAllByText('Registration open').length).toBeGreaterThan(0);
});
