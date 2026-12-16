import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { cleanupNearby, NEARBY_DEFAULTS } from '../src/services/nearby';
import { snapToCell } from '../src/services/locationPrivacy';
import { pushTestOutbox } from '../src/services/push';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/** Enhakkore Nearby: consent, eligibility, matching, privacy, notifications, blocking, expiry, admin. */
let api: Api;
let admin: string;
const stamp = Date.now().toString(36);
let counter = 0;

// A spot in Dar es Salaam (the centre of a 500 m Nearby grid cell), and offsets in metres.
// Positions are snapped to 500 m cells for 16+: offsets under 250 m stay in BASE's cell,
// 250–750 m land in the next cell, and so on.
const BASE = snapToCell(-6.8161, 39.2803, 500);
const at = (northM: number, eastM = 0) => ({ lat: BASE.lat + northM / 111_320, lng: BASE.lng + eastM / (111_320 * Math.cos((BASE.lat * Math.PI) / 180)) });

async function member(prefix: string, opts: { dob?: string; interests?: string[] } = {}) {
  counter += 1;
  const email = `${prefix}-${stamp}-${counter}@test.local`;
  const username = `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20);
  const result = await api.request('POST', '/auth/register', {
    body: { name: `${prefix} Person`, email, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: opts.dob ?? '1995-05-10', username },
  });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  const id = result.body.user.id as string;
  if (opts.interests) await prisma.user.update({ where: { id }, data: { interests: JSON.stringify(opts.interests) } });
  return { token: result.body.token as string, id, username };
}

async function turnOn(m: { token: string }, extra: Record<string, unknown> = {}) {
  const r = await api.request('PUT', '/nearby/settings', { token: m.token, body: { consent: true, status: 'ACTIVE', ...extra } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}

/** Sends a position; the previous one is aged first so the minimum update interval never gets in the way. */
async function move(m: { token: string; id: string }, pos: { lat: number; lng: number }, accuracy = 20) {
  await prisma.nearbyLocation.updateMany({ where: { userId: m.id }, data: { updatedAt: new Date(Date.now() - 60_000) } });
  const r = await api.request('POST', '/nearby/location', { token: m.token, body: { ...pos, accuracy } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as { stored: boolean; throttled: boolean; reason?: string; matches: { matchId: string; userId: string; band: string; sharedInterests: string[]; username: string | null }[] };
}

const list = async (m: { token: string }) => (await api.request('GET', '/nearby', { token: m.token })).body.matches as { matchId: string; userId: string; band: string }[];
const nearbyNotes = (userId: string) => prisma.notification.count({ where: { userId, type: 'NEARBY' } });

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
});
after(async () => api.close());
beforeEach(async () => {
  // Every test starts with the default settings and nobody else on the map.
  await prisma.platformSetting.deleteMany({ where: { key: 'nearby.config.v1' } });
  await prisma.nearbyLocation.deleteMany({});
  await prisma.nearbyMatch.deleteMany({});
});

describe('Nearby: consent and eligibility', () => {
  test('off by default; turning on needs consent; positions are ignored while off', async () => {
    const a = await member('nbo');
    const first = await api.request('GET', '/nearby', { token: a.token });
    assert.equal(first.status, 200);
    assert.equal(first.body.settings.status, 'OFF');
    assert.equal(first.body.eligible, true);
    assert.deepEqual(first.body.matches, []);
    const sent = await move(a, at(0));
    assert.equal(sent.stored, false);
    assert.equal(await prisma.nearbyLocation.count({ where: { userId: a.id } }), 0);
    const noConsent = await api.request('PUT', '/nearby/settings', { token: a.token, body: { status: 'ACTIVE' } });
    assert.equal(noConsent.status, 400);
    const on = await turnOn(a);
    assert.equal(on.settings.status, 'ACTIVE');
    assert.ok(on.settings.consentedAt);
    assert.equal((await move(a, at(0))).stored, true);
  });

  test('unknown age and under-13s cannot turn Nearby on; minors can (in their own category)', async () => {
    const minor = await member('nbm', { dob: '2012-03-01' });
    const r = await api.request('PUT', '/nearby/settings', { token: minor.token, body: { consent: true, status: 'ACTIVE' } });
    assert.equal(r.status, 200, 'an under-16 can use Nearby');
    const child = await member('nbc', { dob: '2012-03-01' });
    await prisma.user.update({ where: { id: child.id }, data: { dateOfBirth: new Date(Date.UTC(new Date().getUTCFullYear() - 12, 0, 1)) } });
    const rc = await api.request('PUT', '/nearby/settings', { token: child.token, body: { consent: true, status: 'ACTIVE' } });
    assert.equal(rc.status, 403);
    const unknown = await member('nbu');
    await prisma.user.update({ where: { id: unknown.id }, data: { dateOfBirth: null } });
    const r2 = await api.request('PUT', '/nearby/settings', { token: unknown.token, body: { consent: true, status: 'ACTIVE' } });
    assert.equal(r2.status, 403);
    // Even if a preference row says ACTIVE, the server ignores their positions.
    await prisma.nearbyPreference.upsert({ where: { userId: child.id }, create: { userId: child.id, status: 'ACTIVE', consentVersion: (await api.request('GET', '/nearby', { token: child.token })).body.consentVersion }, update: {} });
    assert.equal((await move(child, at(0))).stored, false);
  });

  test('radius must be one the admin allows', async () => {
    const a = await member('nbr');
    assert.equal((await api.request('PUT', '/nearby/settings', { token: a.token, body: { radiusM: 777 } })).status, 400);
    const ok = await api.request('PUT', '/nearby/settings', { token: a.token, body: { radiusM: 500 } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.settings.radiusM, 500);
  });
});

describe('Nearby: discovery', () => {
  test('two adults within range find each other without following; no coordinates in any reply', async () => {
    pushTestOutbox.length = 0;
    const a = await member('nba', { interests: ['Basketball', 'Travel'] });
    const b = await member('nbb', { interests: ['basketball', 'Music'] });
    await turnOn(a);
    await turnOn(b);
    await move(a, at(0));
    const seen = await move(b, at(100));
    assert.equal(seen.stored, true);
    assert.equal(seen.matches.length, 1);
    assert.equal(seen.matches[0]!.userId, a.id);
    assert.equal(seen.matches[0]!.band, 'LT250');
    assert.deepEqual(seen.matches[0]!.sharedInterests, ['basketball']);
    const fromA = await api.request('GET', '/nearby', { token: a.token });
    assert.equal(fromA.body.matches.length, 1);
    assert.equal(fromA.body.matches[0].userId, b.id);
    for (const body of [JSON.stringify(seen), JSON.stringify(fromA.body)]) {
      assert.ok(!/"lat"|"lng"|latitude|longitude|accuracy/i.test(body), `no coordinates: ${body.slice(0, 300)}`);
    }
    assert.equal(await prisma.follow.count({ where: { OR: [{ followerId: a.id, followingId: b.id }, { followerId: b.id, followingId: a.id }] } }).catch(() => 0), 0);
    // One notification each, worded without names.
    assert.equal(await nearbyNotes(a.id), 1);
    assert.equal(await nearbyNotes(b.id), 1);
    const note = await prisma.notification.findFirstOrThrow({ where: { userId: a.id, type: 'NEARBY' } });
    assert.ok(!note.body.includes('nbb') && !note.title.includes('nbb'));
    assert.equal(note.link, '/account/nearby');
    assert.ok(pushTestOutbox.some((p) => p.userId === a.id && p.link === '/account/nearby'));
  });

  test('members with Nearby off, out of range, with stale or inaccurate positions are not found', async () => {
    const a = await member('nbx');
    const off = await member('nby');
    const far = await member('nbz');
    const fuzzy = await member('nbf');
    await turnOn(a);
    await turnOn(far);
    await turnOn(fuzzy);
    await move(a, at(0));
    // Nearby off: even sending a position stores nothing.
    await move(off, at(10));
    await move(far, at(5000));
    await move(fuzzy, at(50), 800);
    assert.deepEqual(await list(a), []);
    // A fresh, accurate position next to A does match; once it goes stale it no longer does.
    const now = await move(fuzzy, at(60), 20);
    assert.equal(now.matches.length, 1);
    await prisma.nearbyLocation.update({ where: { userId: fuzzy.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await cleanupNearby();
    assert.deepEqual(await list(a), []);
    assert.equal(await prisma.nearbyLocation.count({ where: { userId: fuzzy.id } }), 0);
    assert.equal((await prisma.nearbyMatch.findFirstOrThrow({ where: { OR: [{ userAId: fuzzy.id }, { userBId: fuzzy.id }] } })).status, 'LEFT');
  });

  test('accuracy decides whether a distance band is claimed', async () => {
    const a = await member('nbq');
    const b = await member('nbp');
    await turnOn(a);
    await turnOn(b);
    await move(a, at(0), 100);
    const r = await move(b, at(80), 100);
    assert.equal(r.matches.length, 1);
    assert.equal(r.matches[0]!.band, 'NEARBY');
  });

  test('each side’s radius applies: the smaller one wins', async () => {
    const a = await member('nbs');
    const b = await member('nbt');
    await turnOn(a, { radiusM: 2000 });
    await turnOn(b, { radiusM: 250 });
    await move(a, at(0));
    // Two cells away (cell centres 1 km apart, plus the pair's offset of up to ±250 m).
    const r = await move(b, at(1000));
    assert.equal(r.matches.length, 0);
    await api.request('PUT', '/nearby/settings', { token: b.token, body: { radiusM: 2000 } });
    const r2 = await move(b, at(1010));
    assert.equal(r2.matches.length, 1);
    assert.ok(['LT1000', 'LT2000'].includes(r2.matches[0]!.band), r2.matches[0]!.band);
  });

  test('blocking hides both members from each other at once and stops alerts', async () => {
    const a = await member('nbk');
    const b = await member('nbl');
    await turnOn(a);
    await turnOn(b);
    await move(a, at(0));
    await move(b, at(30));
    assert.equal((await list(a)).length, 1);
    assert.equal((await api.request('POST', '/community/blocks', { token: b.token, body: { userId: a.id } })).status, 201);
    assert.deepEqual(await list(a), []);
    assert.deepEqual(await list(b), []);
    const before = await nearbyNotes(a.id);
    await move(a, at(5));
    await move(b, at(10));
    assert.deepEqual(await list(a), []);
    assert.equal(await nearbyNotes(a.id), before);
  });

  test('pausing, going invisible and switching off delete the position and end matches', async () => {
    const a = await member('nbg');
    const b = await member('nbh');
    await turnOn(a);
    await turnOn(b);
    await move(a, at(0));
    await move(b, at(30));
    assert.equal((await list(a)).length, 1);
    await api.request('PUT', '/nearby/settings', { token: b.token, body: { status: 'PAUSED' } });
    assert.equal(await prisma.nearbyLocation.count({ where: { userId: b.id } }), 0);
    assert.deepEqual(await list(a), []);
    assert.equal((await move(b, at(30))).stored, false);
    await api.request('PUT', '/nearby/settings', { token: b.token, body: { status: 'ACTIVE', invisible: true } });
    assert.equal((await move(b, at(30))).stored, false);
    assert.deepEqual(await list(a), []);
    await api.request('PUT', '/nearby/settings', { token: b.token, body: { invisible: false } });
    // A pair that separated rests before it can match again (anti-probing); simulate the wait.
    assert.equal((await move(b, at(30))).matches.length, 0, 'no immediate re-match after a close');
    await prisma.nearbyMatch.updateMany({ data: { leftAt: new Date(Date.now() - 16 * 60_000) } });
    await prisma.nearbyLocation.updateMany({ where: { userId: b.id }, data: { updatedAt: new Date(Date.now() - 60_000) } });
    assert.equal((await move(b, at(30))).matches.length, 1);
    const gone = await api.request('DELETE', '/nearby', { token: b.token });
    assert.equal(gone.status, 200);
    assert.equal(gone.body.settings.status, 'OFF');
    assert.equal(gone.body.settings.consentedAt, null);
    assert.equal(await prisma.nearbyLocation.count({ where: { userId: b.id } }), 0);
    assert.deepEqual(await list(a), []);
  });

  test('implausible jumps are rejected; updates sent too often are not stored', async () => {
    const a = await member('nbj');
    await turnOn(a);
    await move(a, at(0));
    // 100 km in 60 s.
    const jump = await move(a, at(100_000));
    assert.equal(jump.stored, false);
    const quick = await api.request('POST', '/nearby/location', { token: a.token, body: { ...at(10), accuracy: 20 } });
    await prisma.nearbyLocation.updateMany({ where: { userId: a.id }, data: { updatedAt: new Date() } });
    const again = await api.request('POST', '/nearby/location', { token: a.token, body: { ...at(12), accuracy: 20 } });
    assert.equal(quick.status, 200);
    assert.equal(again.body.throttled, true);
    assert.equal((await api.request('POST', '/nearby/location', { token: a.token, body: { lat: 0, lng: 0, accuracy: 5 } })).status, 400);
    assert.equal((await api.request('POST', '/nearby/location', { token: a.token, body: { lat: 95, lng: 0, accuracy: 5 } })).status, 422);
  });
});

describe('Nearby: alerts', () => {
  test('no repeat while still near; re-entry inside the cooldown is quiet; after it, one new alert', async () => {
    const a = await member('nbc');
    const b = await member('nbd');
    await turnOn(a);
    await turnOn(b);
    await move(a, at(0));
    await move(b, at(50));
    assert.equal(await nearbyNotes(a.id), 1);
    await move(b, at(60));
    await move(a, at(5));
    assert.equal(await nearbyNotes(a.id), 1, 'still near: no new alert');
    // Small drift inside the same grid cell changes nothing: no flapping.
    await move(b, at(200));
    assert.equal((await list(a)).length, 1);
    // Leave, then come straight back: the pair rests first (no instant re-match to probe with).
    await move(b, at(3000));
    assert.deepEqual(await list(a), []);
    await move(b, at(40));
    assert.deepEqual(await list(a), [], 'no re-match while the pair rests');
    // After the rest (15 min) but within the 30-minute alert cooldown: listed again, but no new notification.
    await prisma.nearbyMatch.updateMany({ data: { leftAt: new Date(Date.now() - 16 * 60_000) } });
    await move(b, at(40));
    assert.equal((await list(a)).length, 1);
    assert.equal(await nearbyNotes(a.id), 1);
    // Leave and return after the cooldown: one new alert (notifications are grouped per 10 minutes, so clear the old one's key).
    await move(b, at(3000));
    await prisma.nearbyMatch.updateMany({ data: { lastNotifiedAt: new Date(Date.now() - 31 * 60_000), leftAt: new Date(Date.now() - 16 * 60_000) } });
    await prisma.notification.updateMany({ where: { userId: { in: [a.id, b.id] }, type: 'NEARBY' }, data: { dedupeKey: null } });
    await move(b, at(40));
    assert.equal(await nearbyNotes(a.id), 2);
  });

  test('a member who turned Nearby notifications off still sees the card but gets no notification', async () => {
    const a = await member('nbn');
    const b = await member('nbe');
    await turnOn(a, { notify: false });
    await turnOn(b);
    await move(a, at(0));
    await move(b, at(20));
    assert.equal((await list(a)).length, 1);
    assert.equal(await nearbyNotes(a.id), 0);
    assert.equal(await nearbyNotes(b.id), 1);
  });

  test('several members arriving together give one grouped notification', async () => {
    const a = await member('nbw');
    await turnOn(a);
    await move(a, at(0));
    for (let i = 0; i < 3; i += 1) {
      const o = await member(`nbv${i}`);
      await turnOn(o);
      await move(o, at(20 + i * 10));
    }
    assert.equal((await list(a)).length, 3);
    assert.equal(await nearbyNotes(a.id), 1);
  });

  test('dismissing hides a card for that member only; report removes it and reaches the safety team', async () => {
    const a = await member('nbi');
    const b = await member('nbk2');
    await turnOn(a);
    await turnOn(b);
    await move(a, at(0));
    const r = await move(b, at(20));
    const matchId = r.matches[0]!.matchId;
    assert.equal((await api.request('POST', `/nearby/matches/${matchId}/dismiss`, { token: b.token })).status, 200);
    assert.deepEqual(await list(b), []);
    assert.equal((await list(a)).length, 1);
    const outsider = await member('nbo2');
    assert.equal((await api.request('POST', `/nearby/matches/${matchId}/dismiss`, { token: outsider.token })).status, 404);
    const rep = await api.request('POST', `/nearby/matches/${matchId}/report`, { token: a.token, body: { reason: 'Made me uncomfortable', block: true } });
    assert.equal(rep.status, 201);
    assert.equal(await prisma.report.count({ where: { reporterId: a.id, targetType: 'USER', targetId: b.id } }), 1);
    assert.deepEqual(await list(a), []);
    assert.deepEqual(await list(b), []);
  });
});

describe('Nearby: age safety', () => {
  test('16+ never match under-16s; under-16s only match under-16s', async () => {
    const adult = await member('nbad');
    const m1 = await member('nbm1', { dob: `${new Date().getUTCFullYear() - 14}-01-01` });
    const m2 = await member('nbm2', { dob: `${new Date().getUTCFullYear() - 14}-06-01` });
    await turnOn(adult);
    await turnOn(m1);
    await turnOn(m2);
    await move(adult, at(0));
    await move(m1, at(10));
    const r = await move(m2, at(20));
    assert.deepEqual(r.matches.map((x) => x.userId), [m1.id]);
    assert.deepEqual(await list(adult), []);
    assert.deepEqual((await list(m1)).map((x) => x.userId), [m2.id]);
  });
});

describe('Nearby: admin', () => {
  test('counts only; owner-only changes; switching off for everyone deletes positions', async () => {
    const a = await member('nbadm');
    await turnOn(a);
    await move(a, at(0));
    const member403 = await api.request('GET', '/cc/nearby', { token: a.token });
    assert.equal(member403.status, 403);
    const view = await api.request('GET', '/cc/nearby', { token: admin });
    assert.equal(view.status, 200);
    assert.equal(view.body.canEdit, true);
    assert.ok(view.body.now.freshLocations >= 1);
    assert.ok(!/"lat"|"lng"|latitude|longitude/i.test(JSON.stringify(view.body)));
    const bad = await api.request('PUT', '/cc/nearby', { token: admin, body: { ...view.body.config, minRadiusM: 2000, maxRadiusM: 1000 } });
    assert.equal(bad.status, 400);
    const off = await api.request('PUT', '/cc/nearby', { token: admin, body: { ...NEARBY_DEFAULTS, enabled: false } });
    assert.equal(off.status, 200);
    assert.equal(await prisma.nearbyLocation.count(), 0);
    const state = await api.request('GET', '/nearby', { token: a.token });
    assert.equal(state.body.eligible, false);
    assert.equal((await move(a, at(0))).stored, false);
    assert.ok(await prisma.auditLog.count({ where: { entityId: 'nearby' } }) >= 1);
  });
});
