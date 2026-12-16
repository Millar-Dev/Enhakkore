import type { TripListing } from '@enhakkore/api-client';
import i18n from 'i18next';
import { initI18n } from '@/core/i18n';
import { NBSP, availabilityOf, cardRange, keepTogether, lengthLabel, rangeLabel, stagePill, titleSize, typeKey } from '@/features/travel/format';

/*
 * The Travel card's display helpers: they only reshape what the trip says
 * (dates, length, places, stage), keep a fact on one line, and give nothing
 * for a fact the trip does not have.
 */

const NB = new RegExp(NBSP, 'g');
const plain = (s: string | null) => (s ?? '').replace(NB, ' ');
const listing = (extra: Partial<TripListing> = {}): TripListing => ({
  slug: 'arusha-escape', title: 'Arusha Escape', subtitle: null, summary: '', destinationLabel: 'Arusha, Tanzania', durationDays: 3, durationNights: 2,
  basePrice: 270000, currency: 'TZS', priceTiers: [], heroImage: '/packages/arusha/napuru-waterfalls.webp', isPast: false, nextDeparture: null, departures: [], ...extra,
});

beforeAll(() => initI18n('en'));
afterEach(() => void i18n.changeLanguage('en'));

describe('trip dates', () => {
  test('within one month: "18 – 20 December 2026", never broken inside', () => {
    const label = rangeLabel('2026-12-18T12:00:00.000Z', '2026-12-20T12:00:00.000Z', 'en-GB');
    expect(plain(label)).toBe('18 – 20 December 2026');
    expect(label).not.toContain(' ');
  });

  test('in Swahili the month is Swahili and the order the same', () => {
    expect(plain(rangeLabel('2026-12-18T12:00:00.000Z', '2026-12-20T12:00:00.000Z', 'sw-TZ'))).toBe('18 – 20 Desemba 2026');
  });

  test('across two months: both dates whole, a line may break only after the dash', () => {
    const label = rangeLabel('2027-02-27T12:00:00.000Z', '2027-03-01T12:00:00.000Z', 'en-GB');
    expect(plain(label)).toBe('27 February – 1 March 2027');
    expect(label.split(' ')).toEqual([`27${NBSP}February${NBSP}–`, `1${NBSP}March${NBSP}2027`]);
  });

  test('across two years: each date keeps its own year', () => {
    expect(plain(rangeLabel('2026-12-28T12:00:00.000Z', '2027-01-02T12:00:00.000Z', 'en-GB'))).toBe('28 December 2026 – 2 January 2027');
  });

  test('a day trip shows one date', () => {
    expect(plain(rangeLabel('2027-01-10T06:00:00.000Z', '2027-01-10T18:00:00.000Z', 'en-GB'))).toBe('10 January 2027');
  });

  test('dates that cannot be read give nothing', () => {
    expect(rangeLabel('not a date', '2027-01-10T18:00:00.000Z')).toBe('');
  });

  test('a card shows the next departure, else the last one, else nothing', () => {
    const next = { startDate: '2027-02-27T12:00:00.000Z', endDate: '2027-03-01T12:00:00.000Z', seatsLeft: 3, bookable: true, price: 1 };
    const past = [
      { startDate: '2026-08-15T06:00:00.000Z', endDate: '2026-08-15T18:00:00.000Z' },
      { startDate: '2026-11-13T12:00:00.000Z', endDate: '2026-11-15T12:00:00.000Z' },
    ];
    expect(plain(cardRange(listing({ nextDeparture: next, departures: [next] }), 'en-GB'))).toBe('27 February – 1 March 2027');
    expect(plain(cardRange(listing({ departures: past, isPast: true }), 'en-GB'))).toBe('13 – 15 November 2026');
    expect(cardRange(listing(), 'en-GB')).toBeNull();
  });
});

describe('trip length', () => {
  test('"3 days / 2 nights" is one unbreakable piece', () => {
    const label = lengthLabel(i18n.t.bind(i18n), listing());
    expect(plain(label)).toBe('3 days / 2 nights');
    expect(label).not.toContain(' ');
  });

  test('a day trip is "1 day"; a trip without a length shows none', () => {
    expect(lengthLabel(i18n.t.bind(i18n), listing({ durationDays: 1, durationNights: 0 }))).toBe(`1${NBSP}day`);
    expect(lengthLabel(i18n.t.bind(i18n), listing({ durationDays: 0, durationNights: 0 }))).toBeNull();
  });

  test('Swahili keeps the words together too', async () => {
    await i18n.changeLanguage('sw');
    expect(lengthLabel(i18n.t.bind(i18n), listing())).toBe(keepTogether('Siku 3 / Usiku 2'));
  });
});

describe('places', () => {
  const departure = { startDate: '2027-02-27T12:00:00.000Z', endDate: '2027-03-01T12:00:00.000Z', price: 1 };
  test('only from the departure itself: left, full or closed', () => {
    expect(availabilityOf({ ...departure, seatsLeft: 3, bookable: true })).toEqual({ kind: 'left', count: 3 });
    expect(availabilityOf({ ...departure, seatsLeft: 0, bookable: false })).toEqual({ kind: 'full' });
    expect(availabilityOf({ ...departure, seatsLeft: 5, bookable: false })).toEqual({ kind: 'closed' });
  });

  test('no upcoming departure: nothing is said about places', () => {
    expect(availabilityOf(null)).toBeNull();
  });
});

describe('stage and kind', () => {
  test('each stage the API sends has its status colour and words', () => {
    expect(stagePill('REGISTRATION_OPEN')).toEqual({ status: 'open', key: 'travel.stage.REGISTRATION_OPEN' });
    expect(stagePill('MINIMUM_NOT_REACHED')?.status).toBe('pending');
    expect(stagePill('TRIP_CONFIRMED')?.status).toBe('confirmed');
    expect(stagePill('COMPLETED')?.status).toBe('completed');
    expect(stagePill('CANCELLED')?.status).toBe('cancelled');
    for (const stage of ['REGISTRATION_OPEN', 'MINIMUM_NOT_REACHED', 'MINIMUM_REACHED', 'SUPPLIER_CONFIRMATION', 'TRIP_CONFIRMED', 'DEPARTURE_READY', 'COMPLETED', 'CANCELLED']) {
      const key = stagePill(stage)!.key;
      expect(i18n.exists(key)).toBe(true);
      expect(i18n.exists(key, { lng: 'sw' })).toBe(true);
    }
  });

  test('a missing or unknown stage or kind shows nothing', () => {
    expect(stagePill(undefined)).toBeNull();
    expect(stagePill('SOMETHING_NEW')).toBeNull();
    expect(typeKey(undefined)).toBeNull();
    expect(typeKey('SPACE')).toBeNull();
    expect(typeKey('GROUP')).toBe('travel.type.GROUP');
    expect(i18n.t('travel.type.GROUP')).toBe('Group trip');
  });
});

test('long trip names step down in size; short ones stay large; tall letters get room', () => {
  const base = { size: 30, lineHeight: 36 };
  expect(titleSize('Arusha Escape', base)).toEqual({ fontSize: 28, lineHeight: 34, paddingVertical: 3 });
  expect(titleSize('Arusha Heritage Weekend in the Highlands', base)).toEqual({ fontSize: 24, lineHeight: 30, paddingVertical: 2 });
  expect(titleSize('Mount Meru Sunrise Trek: Three Days on Tanzania’s Second-Highest Peak with Local Guides', base)).toEqual({ fontSize: 22, lineHeight: 28, paddingVertical: 2 });
  // A line already tall enough needs no padding.
  expect(titleSize('Arusha Escape', { size: 20, lineHeight: 32 }).paddingVertical).toBe(0);
});
