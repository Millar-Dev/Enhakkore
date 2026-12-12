import type { BookingRequestRow, MemberPass, MyTripRow, ReservationRow } from '@enhakkore/api-client';
import { dateRange, outstanding, passesFor, requestsFor, reservationsFor, toneFor, tripsFor } from '../src/features/bookings/data';
import { qrPath } from '../src/features/bookings/QrCode';

const trip = (reference: string, phase: MyTripRow['phase'], startDate: string, extra: Partial<MyTripRow> = {}): MyTripRow => ({
  reference, title: 'Trip', image: null, destination: null, startDate, endDate: startDate, travellers: 1,
  status: 'CONFIRMED', statusLabel: 'Confirmed', phase, outstanding: 0, currency: 'TZS', href: '/account/payments', tripHref: '/travel/x', ...extra,
});

describe('tripsFor', () => {
  const rows = [trip('a', 'UPCOMING', '2027-03-01'), trip('b', 'COMPLETED', '2026-01-01'), trip('c', 'COMPLETED', '2026-06-01'), trip('d', 'CANCELLED', '2026-02-01')];
  it('sorts trips into their tabs, most recent past trip first', () => {
    expect(tripsFor(rows, 'upcoming').map((r) => r.reference)).toEqual(['a']);
    expect(tripsFor(rows, 'completed').map((r) => r.reference)).toEqual(['c', 'b']);
    expect(tripsFor(rows, 'cancelled').map((r) => r.reference)).toEqual(['d']);
  });
});

describe('reservationsFor and requestsFor', () => {
  const res = (reference: string, state: string) => ({ reference, state }) as ReservationRow;
  const req = (id: string, state: string) => ({ id, state }) as BookingRequestRow;
  it('keeps waiting and confirmed reservations active', () => {
    const rows = [res('a', 'PENDING'), res('b', 'CONFIRMED'), res('c', 'DECLINED'), res('d', 'COMPLETED')];
    expect(reservationsFor(rows, 'active').map((r) => r.reference)).toEqual(['a', 'b']);
    expect(reservationsFor(rows, 'history').map((r) => r.reference)).toEqual(['c', 'd']);
  });
  it('splits requests into pending and answered', () => {
    const rows = [req('a', 'PENDING'), req('b', 'ACCEPTED'), req('c', 'CLOSED')];
    expect(requestsFor(rows, 'pending').map((r) => r.id)).toEqual(['a']);
    expect(requestsFor(rows, 'processed').map((r) => r.id)).toEqual(['b', 'c']);
  });
});

describe('passesFor', () => {
  const pass = (reference: string, status: string) => ({ reference, status }) as MemberPass;
  it('treats valid and used passes as active', () => {
    const rows = [pass('a', 'VALID'), pass('b', 'CHECKED_IN'), pass('c', 'EXPIRED'), pass('d', 'CANCELLED')];
    expect(passesFor(rows, 'active').map((p) => p.reference)).toEqual(['a', 'b']);
    expect(passesFor(rows, 'history').map((p) => p.reference)).toEqual(['c', 'd']);
  });
});

describe('toneFor', () => {
  it('colours states consistently', () => {
    expect(toneFor('CONFIRMED')).toBe('success');
    expect(toneFor('VALID')).toBe('success');
    expect(toneFor('DECLINED')).toBe('danger');
    expect(toneFor('EXPIRED')).toBe('muted');
    expect(toneFor('PENDING')).toBe('default');
  });
});

describe('dateRange', () => {
  it('handles single days, ranges and missing dates', () => {
    expect(dateRange(null, null, 'en-GB')).toBeNull();
    expect(dateRange('bad', null, 'en-GB')).toBeNull();
    expect(dateRange('2027-03-12T10:00:00Z', '2027-03-12T18:00:00Z', 'en-GB')).toBe('12 March 2027');
    expect(dateRange('2027-03-12T10:00:00Z', '2027-03-15T10:00:00Z', 'en-GB')).toBe('12 March – 15 March 2027');
    expect(dateRange('2026-12-30T10:00:00Z', '2027-01-02T10:00:00Z', 'en-GB')).toBe('30 December 2026 – 2 January 2027');
  });
});

describe('outstanding', () => {
  it('shows only money still to pay on live bookings', () => {
    expect(outstanding({ outstanding: 0, currency: 'TZS', status: 'CONFIRMED' })).toBeNull();
    expect(outstanding({ outstanding: 5000, currency: 'TZS', status: 'CANCELLED' })).toBeNull();
    expect(outstanding({ outstanding: 150000, currency: 'TZS', status: 'PENDING_PAYMENT' })).toMatch(/150,000/);
  });
});

describe('qrPath', () => {
  it('draws a square code with a quiet zone', () => {
    const { path: d, size } = qrPath('ENH1.abcdef123456');
    expect(size).toBeGreaterThanOrEqual(21 + 8);
    expect(d.startsWith('M')).toBe(true);
    // The top-left finder pattern starts right after the 4-module margin.
    expect(d).toContain('M4 4h1v1h-1z');
  });
});
