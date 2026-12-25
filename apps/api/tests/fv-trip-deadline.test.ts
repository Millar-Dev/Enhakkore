/**
 * Final verification, money F3: a trip's "Apply by" date is a plain day. The trip page
 * kept a departure bookable until 03:00 East Africa time the next day, while the
 * application closed at 15:00 East Africa time on the day itself, so members were shown
 * the Apply form and then refused. Both now close at the end of the day in East Africa
 * (23:59:59 EAT). The clock is fixed so the result does not depend on when tests run.
 */
import assert from 'node:assert/strict';
import { after, before, describe, mock, test } from 'node:test';
import { prisma, startApi, type Api } from './helpers';

let api: Api;
before(async () => { api = await startApi(); });
after(async () => { mock.timers.reset(); await api.close(); });

describe('trip "Apply by" ends at the end of the day in East Africa, on the page and in the application', () => {
  test('16:00 EAT on the deadline day: shown bookable and accepted; 00:30 EAT the next day: closed on both', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-03-10T13:00:00Z') }); // 16:00 EAT
    const trip = await prisma.trip.findFirstOrThrow({ where: { slug: 'arusha-escape' } });
    const departure = await prisma.tripDate.create({
      data: { tripId: trip.id, startDate: new Date('2027-05-01T00:00:00Z'), endDate: new Date('2027-05-05T00:00:00Z'), capacity: 20, seatsBooked: 0, status: 'OPEN', bookingDeadline: new Date('2027-03-10T00:00:00Z') },
    });
    const seen = async () => (await api.request('GET', '/public/trips/arusha-escape')).body.departures.find((d: { id: string }) => d.id === departure.id);
    const apply = async () => {
      const member = await api.register('fvdeadline');
      return api.request('POST', '/community/trips/apply', { token: member.token, body: { departureId: departure.id, travellers: [{ fullName: 'Asha Traveller' }], contactPhone: '+255 700 111 222' } });
    };

    assert.equal((await seen())?.bookable, true);
    const open = await apply();
    assert.equal(open.status, 201, JSON.stringify(open.body));

    mock.timers.setTime(Date.parse('2027-03-10T21:30:00Z')); // 00:30 EAT on 11 March
    assert.equal((await seen())?.bookable, false);
    const closed = await apply();
    assert.equal(closed.status, 422, JSON.stringify(closed.body));
    assert.equal(closed.body.error?.code, 'deadline_passed');
    mock.timers.reset();
  });
});
