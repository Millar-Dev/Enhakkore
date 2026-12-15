import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { zonedDate } from '@enhakkore/shared';
import { allowanceDay, memberAllowanceDay } from '../src/lib/allowanceDay';
import { nearbyNoticesToday } from '../src/services/nearby';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * Phase 5: daily limits (Nia questions, Nearby notices) reset at the member's
 * local midnight, and the zone is pinned per allowance day so switching zones
 * (saved setting or device header) never buys extra allowance. Voting keeps its
 * UTC allowance day and is not affected.
 */
const DAR = 'Africa/Dar_es_Salaam';
const at = (iso: string) => new Date(iso);
const zoneHeader = (zone: string) => ({ 'X-Time-Zone': zone });
const stamp = Date.now().toString(36).slice(-6);

let api: Api;
let admin = '';
let niaBefore: Record<string, unknown> | null = null;

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
  niaBefore = (await api.request('GET', '/cc/nia', { token: admin })).body.settings;
});
after(async () => {
  if (niaBefore) await api.request('PUT', '/cc/nia', { token: admin, body: niaBefore });
  await prisma.notification.deleteMany({ where: { title: `tz5-${stamp}` } });
  await api.close();
});

describe('TZ5 allowance day (rule)', () => {
  test('switching zone in the middle of the day never opens a new day', () => {
    const state = { day: '2026-12-15', zone: DAR };
    const now = at('2026-12-15T10:00:00Z'); // 13:00 in Dar
    for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Tokyo', 'America/New_York', DAR]) {
      const d = allowanceDay(state, zone, now);
      assert.equal(d.day, '2026-12-15', zone);
      assert.equal(d.zone, DAR, zone);
      assert.equal(d.changed, false, zone);
    }
  });

  test('flying east (Dar to Tokyo): exactly one fresh day, at Tokyo midnight once the Dar day is over', () => {
    let state = { day: '2026-12-15', zone: DAR };
    // In the air: already 16 Dec in Tokyo, but the Dar day has not ended yet.
    assert.equal(allowanceDay(state, 'Asia/Tokyo', at('2026-12-15T20:00:00Z')).day, '2026-12-15');
    // Landed after the Dar day ended (21:00 UTC): the Tokyo day 16 Dec opens.
    const landed = allowanceDay(state, 'Asia/Tokyo', at('2026-12-16T00:00:00Z'));
    assert.deepEqual([landed.day, landed.zone, landed.changed], ['2026-12-16', 'Asia/Tokyo', true]);
    state = { day: landed.day, zone: landed.zone };
    assert.equal(allowanceDay(state, 'Asia/Tokyo', at('2026-12-16T14:59:59Z')).changed, false, 'same day until Tokyo midnight');
    assert.equal(allowanceDay(state, DAR, at('2026-12-16T14:59:59Z')).day, '2026-12-16', 'switching back to Dar does not reopen');
    assert.equal(allowanceDay(state, 'Asia/Tokyo', at('2026-12-16T15:00:00Z')).day, '2026-12-17', 'next fresh day at Tokyo midnight');
  });

  test('flying west (Dar to New York): the used day lasts until New York midnight, then exactly one fresh day', () => {
    const state = { day: '2026-12-15', zone: DAR };
    // 20:00 on 15 Dec in New York: the Dar day is over, but in New York it is still 15 Dec.
    const evening = allowanceDay(state, 'America/New_York', at('2026-12-16T01:00:00Z'));
    assert.equal(evening.day, '2026-12-15');
    assert.equal(evening.changed, false, 'nothing is written; the same count continues');
    assert.equal(evening.start.toISOString(), '2026-12-14T21:00:00.000Z', 'still counted from when the day opened in Dar');
    assert.equal(evening.end.toISOString(), '2026-12-16T05:00:00.000Z');
    const midnight = allowanceDay(state, 'America/New_York', at('2026-12-16T05:00:00Z'));
    assert.deepEqual([midnight.day, midnight.zone, midnight.changed], ['2026-12-16', 'America/New_York', true]);
  });

  test('hopping between the earliest and latest zones every hour gives no more days than staying put', () => {
    const run = (zones: string[]) => {
      let state: { day: string | null; zone: string | null } = { day: null, zone: null };
      let opened = 0;
      for (let h = 0; h < 24 * 7; h++) {
        const d = allowanceDay(state, zones[h % zones.length]!, new Date(Date.parse('2026-12-14T00:30:00Z') + h * 3600_000));
        if (d.changed && d.day !== state.day) opened += 1;
        if (d.changed) state = { day: d.day, zone: d.zone };
      }
      return opened;
    };
    const steady = run([DAR]);
    const hopping = run(['Pacific/Kiritimati', 'Pacific/Pago_Pago']);
    assert.equal(steady, 8, 'a partial first day plus seven local midnights');
    assert.ok(hopping <= steady + 1, `hopping opened ${hopping} days in a week (steady ${steady})`);
  });

  test('no stored day: the local day; invalid zones fall back to Dar; a DST day is 23 hours', () => {
    const fresh = allowanceDay(null, 'America/New_York', at('2026-12-16T03:00:00Z'));
    assert.deepEqual([fresh.day, fresh.changed], ['2026-12-15', true]);
    for (const bad of ['EAT', '+03:00', 'Mars/Base', '', null]) assert.equal(allowanceDay(null, bad, at('2026-12-15T10:00:00Z')).zone, DAR);
    const spring = allowanceDay(null, 'Europe/London', at('2027-03-28T12:00:00Z'));
    assert.equal(spring.end.getTime() - spring.start.getTime(), 23 * 3600_000);
  });
});

describe('TZ5 allowance day (stored)', () => {
  test('parallel requests at midnight open the day exactly once and agree on it', async () => {
    const m = await api.register('tz5par');
    await prisma.user.update({ where: { id: m.id }, data: { allowanceDay: '2026-12-01', allowanceZone: DAR } });
    const zones = [DAR, 'Asia/Tokyo', 'America/New_York', 'Europe/London', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Australia/Sydney', DAR, 'Asia/Tokyo', 'UTC', 'America/Los_Angeles', DAR];
    const now = at('2026-12-15T10:00:00Z');
    const results = await Promise.all(zones.map((zone) => memberAllowanceDay(m.id, zone, now)));
    assert.equal(results.filter((r) => r.opened).length, 1, 'only one request opens the day');
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: m.id }, select: { allowanceDay: true, allowanceZone: true } });
    for (const r of results) assert.deepEqual([r.day, r.zone], [stored.allowanceDay, stored.allowanceZone]);
  });

  test('an invalid device zone is never stored', async () => {
    const m = await api.register('tz5bad');
    const d = await memberAllowanceDay(m.id, 'Not/AZone', at('2026-12-15T10:00:00Z'));
    assert.equal(d.zone, DAR);
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: m.id }, select: { allowanceZone: true } });
    assert.equal(stored.allowanceZone, DAR);
  });
});

describe('TZ5 Nia daily limit', () => {
  const limit = 2;
  const ask = (token: string, headers: Record<string, string> = {}) => api.request('POST', '/nia/ask', { token, headers, body: { message: 'football' } });
  before(async () => {
    const r = await api.request('PUT', '/cc/nia', { token: admin, body: { ...niaBefore, enabled: true, text: true, dailyLimit: limit } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });

  test('switching zone mid-day, by header or saved setting, never resets the count', async () => {
    const m = await api.register('tz5nia');
    for (let i = 0; i < limit; i++) assert.equal((await ask(m.token, zoneHeader(DAR))).status, 200);
    assert.equal((await ask(m.token, zoneHeader(DAR))).status, 429);
    for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Tokyo']) assert.equal((await ask(m.token, zoneHeader(zone))).status, 429, `header ${zone}`);
    for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      assert.equal((await api.request('PATCH', '/me', { token: m.token, body: { timeZone: zone } })).status, 200);
      assert.equal((await ask(m.token)).status, 429, `saved ${zone}`);
    }
    const config = await api.request('GET', '/nia/config', { token: m.token, headers: zoneHeader('Pacific/Kiritimati') });
    assert.equal(config.body.usedToday, limit + 6, 'every refused question is still counted on the same day');
  });

  test('a new local day after the last one ended gives exactly one fresh allowance', async () => {
    const m = await api.register('tz5day');
    const yesterday = zonedDate(new Date(Date.now() - 86_400_000 * 1.5), DAR);
    await prisma.user.update({ where: { id: m.id }, data: { allowanceDay: yesterday, allowanceZone: DAR } });
    await prisma.niaUsage.create({ data: { userId: m.id, day: yesterday, count: 99 } });
    const first = await ask(m.token, zoneHeader(DAR));
    assert.equal(first.status, 200);
    assert.equal(first.body.usedToday, 1);
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: m.id }, select: { allowanceDay: true } });
    assert.equal(stored.allowanceDay, zonedDate(new Date(), DAR));
  });

  test('members with nothing stored keep working, and UTC-keyed rows from before the change still count', async () => {
    const plain = await api.register('tz5plain');
    assert.equal((await ask(plain.token)).status, 200, 'no saved zone, no header, nothing stored');
    const legacy = await api.register('tz5legacy');
    // A row written before the change, keyed by the UTC date. Reykjavik is UTC+0 all year, so its local date is the UTC date.
    await prisma.niaUsage.create({ data: { userId: legacy.id, day: new Date().toISOString().slice(0, 10), count: limit } });
    assert.equal((await api.request('GET', '/nia/config', { token: legacy.token, headers: zoneHeader('Atlantic/Reykjavik') })).body.usedToday, limit);
    assert.equal((await ask(legacy.token, zoneHeader('Atlantic/Reykjavik'))).status, 429, 'the earlier questions today still count');
  });
});

describe('TZ5 Nearby daily cap', () => {
  test('counts from local midnight; a zone switch mid-day keeps the same day', async () => {
    const m = await api.register('tz5near');
    const note = (iso: string) => prisma.notification.create({ data: { userId: m.id, type: 'NEARBY', title: `tz5-${stamp}`, body: 'x', createdAt: at(iso) } });
    await note('2026-12-09T20:00:00Z'); // 23:00 on 9 Dec in Dar
    await note('2026-12-09T22:00:00Z'); // 01:00 on 10 Dec in Dar (a UTC day would miss it)
    await note('2026-12-10T10:00:00Z');
    assert.equal(await nearbyNoticesToday(m.id, at('2026-12-10T12:00:00Z')), 2);
    await prisma.user.update({ where: { id: m.id }, data: { timeZone: 'Pacific/Kiritimati' } }); // 11 Dec there
    assert.equal(await nearbyNoticesToday(m.id, at('2026-12-10T12:00:00Z')), 2, 'same Dar day after switching');
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: m.id }, select: { allowanceDay: true, allowanceZone: true } });
    assert.deepEqual([stored.allowanceDay, stored.allowanceZone], ['2026-12-10', DAR]);
  });
});

describe('TZ5 voting is unchanged', () => {
  test('daily vote allowance stays on the UTC day, whatever the voter zone', async () => {
    const m = await api.register('tz5vote');
    await api.request('PATCH', '/me', { token: m.token, body: { timeZone: 'Pacific/Kiritimati' } });
    const hours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
    const created = await api.request('POST', '/cc/voting', {
      token: admin,
      body: { title: `TZ5 award ${stamp}`, description: 'Vote for the community that did the most this year.', rules: 'Members vote under the rule shown.', organiserName: 'Enhakkore Awards Committee', category: 'Awards', opensAt: hours(-1), closesAt: hours(48), voteRule: 'ALLOWANCE', allowance: 2, allowanceDaily: true, resultsVisibility: 'LIVE' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const ids: string[] = [];
    for (const [num, name] of [['1', `Asha ${stamp}`], ['2', 'Dar Cyclists']]) ids.push((await api.request('POST', `/cc/voting/${created.body.id}/candidates`, { token: admin, body: { number: num, name } })).body.id);
    await api.request('POST', `/cc/voting/${created.body.id}/status`, { token: admin, body: { action: 'publish' } });
    const vote = (zone: string) => api.request('POST', `/voting/${created.body.slug}/vote`, { token: m.token, headers: zoneHeader(zone), body: { candidateId: ids[0] } });
    assert.equal((await vote('Pacific/Pago_Pago')).status, 201);
    assert.equal((await vote('Asia/Tokyo')).status, 201);
    assert.equal((await vote('Pacific/Kiritimati')).status, 409);
    const keys = (await prisma.vote.findMany({ where: { campaignId: created.body.id, userId: m.id }, select: { slotKey: true } })).map((v) => v.slotKey).sort();
    const utc = new Date().toISOString().slice(0, 10);
    assert.deepEqual(keys, [`u:${m.id}:d:${utc}:n:0`, `u:${m.id}:d:${utc}:n:1`]);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: m.id }, select: { allowanceDay: true } });
    assert.equal(user.allowanceDay, null, 'voting never touches the member allowance day');
  });
});
