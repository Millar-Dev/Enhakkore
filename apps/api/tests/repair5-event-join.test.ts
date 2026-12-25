import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma, startApi, type Api } from './helpers';

/**
 * Repair 5, J-7 (owner decision 4, option A): events register instantly, so the
 * hosting builder no longer offers "You approve each person" for events. Older
 * app versions may still send it: the server stores the event as instant.
 * Activities keep the choice. Existing events are not converted.
 * Audit evidence: an event published with "You approve each person" confirmed a
 * guest at once.
 */
let api: Api;
const stamp = Date.now().toString(36);
let countryId = '';
let cityId = '';

before(async () => {
  api = await startApi();
  const country = await prisma.country.findFirstOrThrow({ where: { cities: { some: {} } }, include: { cities: { take: 1 } } });
  countryId = country.id;
  cityId = country.cities[0].id;
});
after(async () => api.close());

let n = 0;
async function member(dateOfBirth = '1995-05-10') {
  n += 1;
  const email = `j7-${stamp}-${n}@test.local`;
  const r = await api.request('POST', '/auth/register', {
    body: { name: 'Host Tester', email, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10', username: `j7_${stamp}${n}`.slice(0, 20) },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  if (dateOfBirth !== '1995-05-10') await prisma.user.update({ where: { id: r.body.user.id }, data: { dateOfBirth: new Date(dateOfBirth) } });
  return { token: r.body.token as string, id: r.body.user.id as string, username: r.body.user.username as string };
}

const soon = (days: number, hour = 9) => {
  const d = new Date(Date.now() + days * 86400000);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};

function listing(optionKey: string, extra: Record<string, any> = {}) {
  const base: Record<string, any> = {
    optionKey,
    title: `Hosted ${optionKey} ${stamp}`,
    description: 'A friendly gathering for everyone who wants to take part this week.',
    details: {},
    schedule: { type: 'ONE_TIME', startsAt: soon(5), endsAt: soon(5, 11) },
    location: { mode: 'IN_PERSON', countryId, cityId, meetingPoint: 'Main gate of the park' },
    participation: { price: 0, capacity: 20 },
    host: { organiserPhone: '+255700000000' },
    acceptedRules: true,
  };
  for (const [k, v] of Object.entries(extra)) base[k] = typeof v === 'object' && v && !Array.isArray(v) && base[k] ? { ...base[k], ...v } : v;
  return base;
}

/** Fills the required category details from the config, so the test follows the catalogue. */
async function withDetails(token: string, body: Record<string, any>) {
  const config = await api.request('GET', '/host/builder/config', { token });
  const option = config.body.options.find((o: any) => o.key === body.optionKey);
  assert.ok(option, `option ${body.optionKey} is offered`);
  for (const field of option.fields) {
    if (!field.required || body.details[field.key] !== undefined) continue;
    body.details[field.key] =
      field.type === 'number' ? field.min ?? 1 : field.type === 'toggle' ? true : field.type === 'select' ? field.options[0] : field.type === 'chips' || field.type === 'list' ? [field.options?.[0] ?? 'Item'] : 'Provided';
  }
  return body;
}


describe('J-7 events register instantly', () => {
  test('an event published with "You approve each person" is stored as instant, and a guest is confirmed as the page says', async () => {
    const m = await member();
    const body = await withDetails(m.token, listing('community-event', { title: `J7 approval event ${stamp}`, participation: { joinMode: 'APPROVAL' } }));
    const r = await api.request('POST', '/host/builder/publish', { token: m.token, body });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.type, 'EVENT');
    const event = await prisma.event.findUniqueOrThrow({ where: { id: r.body.id }, include: { tickets: true } });
    assert.equal(event.joinMode, 'INSTANT');
    if (event.status === 'PUBLISHED') {
      const reg = await api.request('POST', `/community/events/${event.slug}/register`, { body: { ticketId: event.tickets[0]!.id, quantity: 1, name: 'Sample Guest', phone: '+255 700 555 666' } });
      assert.equal(reg.status, 201);
      assert.equal(reg.body.status, 'CONFIRMED');
    }
  });

  test('an event published with "Anyone can join" is instant, as before', async () => {
    const m = await member();
    const body = await withDetails(m.token, listing('community-event', { title: `J7 open event ${stamp}` }));
    const r = await api.request('POST', '/host/builder/publish', { token: m.token, body });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: r.body.id } })).joinMode, 'INSTANT');
  });

  test('activities keep "You approve each person"', async () => {
    const m = await member();
    const body = await withDetails(m.token, listing('running', { title: `J7 approval run ${stamp}`, participation: { joinMode: 'APPROVAL' } }));
    const r = await api.request('POST', '/host/builder/publish', { token: m.token, body });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.type, 'ACTIVITY');
    assert.equal((await prisma.activity.findUniqueOrThrow({ where: { id: r.body.id } })).joinMode, 'APPROVAL');
  });
});
