import type { PublicSite, TripListing } from '@enhakkore/api-client';
import { appRouteFor } from '@enhakkore/shared';
import { i18n, initI18n } from '@/core/i18n';
import { cardDates, extraDescription, leadPrice, tripDates, tripLength, tripWhatsApp, upcomingDepartures } from '@/features/travel/data';

const site = (routing?: Record<string, string>): PublicSite => ({
  settings: {
    contact: {
      numbers: [
        { display: '+255 700 000 001', digits: '255700000001', whatsapp: true },
        { display: '+255 700 000 002', digits: '255700000002', whatsapp: true },
        { display: '+255 700 000 003', digits: '255700000003', whatsapp: false },
      ],
      routing,
    },
    whatsapp: { general: 'Hi', trip: 'About "{title}"', privateTrip: 'Private trip please' },
  },
});

const listing = (over: Partial<TripListing> = {}): TripListing => ({
  slug: 'arusha',
  title: 'Arusha weekend',
  subtitle: null,
  summary: 's',
  destinationLabel: 'Arusha',
  durationDays: 3,
  durationNights: 2,
  basePrice: 450000,
  currency: 'TZS',
  priceTiers: [],
  heroImage: '',
  isPast: false,
  nextDeparture: null,
  departures: [],
  ...over,
});

describe('travel', () => {
  beforeAll(async () => {
    await initI18n('en');
  });

  it('writes trip dates like the website (UTC, one date for a same-day trip)', () => {
    expect(tripDates('2027-03-12T00:00:00Z', '2027-03-15T00:00:00Z')).toBe('12 March – 15 March 2027');
    expect(tripDates('2027-03-12T00:00:00Z', '2027-03-12T00:00:00Z')).toBe('12 March 2027');
  });

  it('cards show the next departure, else the last one, else nothing', () => {
    const next = { startDate: '2027-05-01T00:00:00Z', endDate: '2027-05-03T00:00:00Z', seatsLeft: 4, bookable: true, price: 1 };
    expect(cardDates(listing({ nextDeparture: next }))).toBe('1 May – 3 May 2027');
    expect(cardDates(listing({ departures: [{ startDate: '2026-01-01T00:00:00Z', endDate: '2026-01-02T00:00:00Z' }, { startDate: '2026-02-01T00:00:00Z', endDate: '2026-02-02T00:00:00Z' }] }))).toBe('1 February – 2 February 2026');
    expect(cardDates(listing())).toBeNull();
  });

  it('leads with the next departure price, else the base price', () => {
    expect(leadPrice({ basePrice: 450000, currency: 'TZS' }, { price: 500000 })).toContain('500,000');
    expect(leadPrice({ basePrice: 450000, currency: 'TZS' }, null)).toContain('450,000');
  });

  it('writes the length without "0 nights"', () => {
    expect(tripLength(i18n.t, 3, 2)).toBe('3 days / 2 nights');
    expect(tripLength(i18n.t, 1, 0)).toBe('1 day');
  });

  it('drops the summary the description repeats', () => {
    expect(extraDescription('Short.', 'Short. More words.')).toBe('More words.');
    expect(extraDescription('Short.', 'Different.')).toBe('Different.');
  });

  it('keeps only departures that have not happened', () => {
    const d = (past: boolean) => ({ id: String(past), startDate: '', endDate: '', seatsLeft: 1, bookable: true, price: 1, bookingDeadline: null, past, capacity: 10 });
    expect(upcomingDepartures([d(true), d(false)]).map((x) => x.past)).toEqual([false]);
  });

  it('uses the number trip enquiries are routed to, with the trip message', () => {
    expect(tripWhatsApp(site({ TRIP: '2' }), 'Arusha')).toBe(`https://wa.me/255700000002?text=${encodeURIComponent('About "Arusha"')}`);
    expect(tripWhatsApp(site(), 'Arusha')).toContain('wa.me/255700000001');
    expect(tripWhatsApp(site({ TRIP: '2' }), null, 'privateTrip')).toBe(`https://wa.me/255700000001?text=${encodeURIComponent('Private trip please')}`);
  });

  it('offers no WhatsApp link when the site has no WhatsApp number', () => {
    const s = site();
    s.settings.contact.numbers = s.settings.contact.numbers.map((n) => ({ ...n, whatsapp: false }));
    expect(tripWhatsApp(s, 'x')).toBeNull();
    expect(tripWhatsApp(undefined, 'x')).toBeNull();
  });

  it('opens website trip links in the app', () => {
    expect(appRouteFor('https://theenhakkore.com/travel/arusha-weekend')).toBe('/travel/arusha-weekend');
    expect(appRouteFor('https://theenhakkore.com/travel')).toBe('/travel');
  });
});
