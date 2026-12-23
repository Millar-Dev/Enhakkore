import type { TripDeparture } from '@enhakkore/api-client';
import { applyProblem, existingReference, maxTravellers, openDepartures, tierOptions, totals, unitPrice } from '../src/features/travel/apply';

const dep = (id: string, extra: Partial<TripDeparture> = {}): TripDeparture => ({
  id, startDate: '2027-03-01', endDate: '2027-03-04', seatsLeft: 5, bookable: true, price: 500000, bookingDeadline: null, past: false, capacity: 12, ...extra,
});
const trip = { currency: 'TZS', priceTiers: [{ label: 'Resident', amount: 500000, currency: 'TZS' }, { label: 'International visitor', amount: 350, currency: 'USD' }] };

describe('departures and travellers', () => {
  it('offers only bookable dates', () => {
    expect(openDepartures([dep('a'), dep('b', { bookable: false })]).map((d) => d.id)).toEqual(['a']);
  });
  it('caps travellers at ten and at the places left', () => {
    expect(maxTravellers(dep('a', { seatsLeft: 3 }))).toBe(3);
    expect(maxTravellers(dep('a', { seatsLeft: 40 }))).toBe(10);
    expect(maxTravellers(undefined)).toBe(0);
  });
});

describe('prices', () => {
  it('hides a tier that repeats the standard price', () => {
    expect(tierOptions(trip, dep('a')).map((x) => x.label)).toEqual(['International visitor']);
  });
  it('uses the tier price and currency when chosen', () => {
    expect(unitPrice(trip, dep('a'), null)).toEqual({ amount: 500000, currency: 'TZS' });
    expect(unitPrice(trip, dep('a'), 'International visitor')).toEqual({ amount: 350, currency: 'USD' });
  });
  it('splits the deposit out of the total, never on top', () => {
    const tzs = (amount: number) => ({ amount, currency: 'TZS' });
    expect(totals(tzs(500000), 2, { depositAmount: null, currency: 'TZS' })).toEqual({ total: 1000000, deposit: null, balance: null, fullPayment: false });
    expect(totals(tzs(500000), 2, { depositAmount: 100000, currency: 'TZS' })).toEqual({ total: 1000000, deposit: 200000, balance: 800000, fullPayment: false });
    expect(totals(tzs(50000), 1, { depositAmount: 100000, currency: 'TZS' })).toEqual({ total: 50000, deposit: 50000, balance: 0, fullPayment: false });
  });
  it('never applies a deposit set in another currency: the full price is due', () => {
    expect(totals({ amount: 25000, currency: 'USD' }, 2, { depositAmount: 50000, currency: 'TZS' })).toEqual({ total: 50000, deposit: null, balance: null, fullPayment: true });
    expect(totals({ amount: 25000, currency: 'USD' }, 2, { depositAmount: 5000, currency: 'USD' })).toEqual({ total: 50000, deposit: 10000, balance: 40000, fullPayment: false });
  });
});

describe('applyProblem', () => {
  const ok = { departureId: 'a', names: ['Asha Mussa'], phone: '+255 712 345 678', acceptedTerms: true };
  it('passes a complete form', () => {
    expect(applyProblem(ok, 5)).toBeNull();
  });
  it('names the first problem', () => {
    expect(applyProblem({ ...ok, departureId: '' }, 5)).toBe('travel.apply.problem.date');
    expect(applyProblem({ ...ok, names: ['Asha', ' '] }, 5)).toBe('travel.apply.problem.name');
    expect(applyProblem({ ...ok, names: ['Asha', 'Juma'] }, 1)).toBe('travel.apply.problem.seats');
    expect(applyProblem({ ...ok, phone: 'call me' }, 5)).toBe('travel.apply.problem.phone');
    expect(applyProblem({ ...ok, acceptedTerms: false }, 5)).toBe('travel.apply.problem.terms');
  });
});

describe('existingReference', () => {
  it('reads the reference from the API message', () => {
    expect(existingReference('You already have an application for this date (ENH-AB12CD).')).toBe('ENH-AB12CD');
    expect(existingReference('Something else')).toBeNull();
  });
});
