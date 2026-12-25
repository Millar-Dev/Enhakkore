/**
 * Final verification, money F1: the trip editor saved back the seat count and Open/Closed
 * state it had loaded. Places taken on the site while the form was open were overwritten,
 * and a departure cancelled by staff in the meantime was reopened by saving the form.
 * The form now carries what it loaded; saving applies only the editor's own change.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

let api: Api;
let owner: string;
before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
});
after(async () => api.close());

async function freshTrip() {
  const base = await prisma.trip.findUniqueOrThrow({ where: { slug: 'arusha-escape' } });
  const start = new Date(Date.now() + 60 * 86400_000);
  const date = await prisma.tripDate.create({ data: { tripId: base.id, startDate: start, endDate: new Date(start.getTime() + 3 * 86400_000), capacity: 20, seatsBooked: 4, status: 'OPEN' } });
  return { trip: base, date };
}

describe('saving the trip form keeps what happened while it was open', () => {
  test('places taken meanwhile are kept, and the editor\'s own change is added', async () => {
    const { trip, date } = await freshTrip();
    const form = await api.request('GET', `/cc/r/trips/${trip.id}`, { token: owner });
    assert.equal(form.status, 200);
    // Two places are taken on the site after the form was opened.
    await prisma.tripDate.update({ where: { id: date.id }, data: { seatsBooked: { increment: 2 } } });
    // The editor adds one place sold by phone: 4 → 5 in the form.
    const departures = form.body.values.departures.map((row: { id: string; seatsBooked: number }) => (row.id === date.id ? { ...row, seatsBooked: row.seatsBooked + 1 } : row));
    const saved = await api.request('PATCH', `/cc/r/trips/${trip.id}`, { token: owner, body: { values: { departures } } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal((await prisma.tripDate.findUniqueOrThrow({ where: { id: date.id } })).seatsBooked, 7, '4 + 2 taken on the site + 1 added by the editor');
  });

  test('a departure cancelled while the form was open stays closed when the form is saved', async () => {
    const { trip, date } = await freshTrip();
    const form = await api.request('GET', `/cc/r/trips/${trip.id}`, { token: owner });
    await prisma.tripDate.update({ where: { id: date.id }, data: { status: 'CLOSED' } });
    const saved = await api.request('PATCH', `/cc/r/trips/${trip.id}`, { token: owner, body: { values: { departures: form.body.values.departures } } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal((await prisma.tripDate.findUniqueOrThrow({ where: { id: date.id } })).status, 'CLOSED');
  });

  test('the editor can still close and reopen a date on purpose', async () => {
    const { trip, date } = await freshTrip();
    let form = await api.request('GET', `/cc/r/trips/${trip.id}`, { token: owner });
    let departures = form.body.values.departures.map((row: { id: string }) => (row.id === date.id ? { ...row, status: 'CLOSED' } : row));
    assert.equal((await api.request('PATCH', `/cc/r/trips/${trip.id}`, { token: owner, body: { values: { departures } } })).status, 200);
    assert.equal((await prisma.tripDate.findUniqueOrThrow({ where: { id: date.id } })).status, 'CLOSED');
    form = await api.request('GET', `/cc/r/trips/${trip.id}`, { token: owner });
    departures = form.body.values.departures.map((row: { id: string }) => (row.id === date.id ? { ...row, status: 'OPEN' } : row));
    assert.equal((await api.request('PATCH', `/cc/r/trips/${trip.id}`, { token: owner, body: { values: { departures } } })).status, 200);
    assert.equal((await prisma.tripDate.findUniqueOrThrow({ where: { id: date.id } })).status, 'OPEN');
  });
});
