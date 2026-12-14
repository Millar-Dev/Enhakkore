import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { CELL_M, MIN_ACCURACY_M, snapToCell } from '../src/services/locationPrivacy';
import { prisma, startApi, type Api } from './helpers';

/**
 * Security regression tests (audit H-7, M-8, M-9, L-10): location triangulation
 * in every live "near me" feature, mutual opt-in, and under-16 profiles never
 * reaching signed-out visitors or 16+ members.
 */
let api: Api;
const stamp = Date.now().toString(36);
let counter = 0;

// Centre of a 500 m (and 1.5 km) grid cell in Dar es Salaam; offsets in metres.
const BASE = snapToCell(-6.8161, 39.2803, 500);
const at = (northM: number, eastM = 0) => ({ lat: BASE.lat + northM / 111_320, lng: BASE.lng + eastM / (111_320 * Math.cos((BASE.lat * Math.PI) / 180)) });

function dobFor(age: number) {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear() - age, d.getUTCMonth(), d.getUTCDate()) - 40 * 86400_000);
}

type M = { token: string; id: string; username: string };
async function member(prefix: string, age: number | null, extra: Record<string, unknown> = {}): Promise<M> {
  counter += 1;
  const username = `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20);
  const r = await api.request('POST', '/auth/register', {
    body: { name: `${prefix} Person`, email: `${prefix}-${stamp}-${counter}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10', username },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.user.id as string;
  await prisma.user.update({ where: { id }, data: { dateOfBirth: age === null ? null : dobFor(age), profileVisibility: 'MEMBERS', ...extra } });
  return { token: r.body.token as string, id, username };
}

const nearbyOn = async (m: M, radiusM = 2000) => {
  const r = await api.request('PUT', '/nearby/settings', { token: m.token, body: { consent: true, status: 'ACTIVE', radiusM } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
};

/** Sends a Nearby position as if `ageSec` seconds passed since the last one (the attacker is patient). */
async function nearbyMove(m: M, pos: { lat: number; lng: number }, accuracy = 0, ageSec = 60) {
  await prisma.nearbyLocation.updateMany({ where: { userId: m.id }, data: { updatedAt: new Date(Date.now() - ageSec * 1000) } });
  const r = await api.request('POST', '/nearby/location', { token: m.token, body: { ...pos, accuracy } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as { stored: boolean; throttled: boolean; reason?: string; matches: { userId: string; band: string }[] };
}

async function socialMove(m: M, pos: { lat: number; lng: number }, ageSec = 60) {
  await prisma.user.updateMany({ where: { id: m.id, approxLocatedAt: { not: null } }, data: { approxLocatedAt: new Date(Date.now() - ageSec * 1000) } });
  return api.request('POST', '/social/location', { token: m.token, body: pos });
}

before(async () => {
  api = await startApi();
});
after(async () => api.close());
beforeEach(async () => {
  await prisma.platformSetting.deleteMany({ where: { key: 'nearby.config.v1' } });
  await prisma.nearbyLocation.deleteMany({});
  await prisma.nearbyMatch.deleteMany({});
});

describe('H-7: Nearby positions cannot be pinned down', () => {
  test('accuracy 0 is not believed and only the grid cell centre is stored', async () => {
    const a = await member('lpa', 30);
    await nearbyOn(a);
    const raw = at(123, 77);
    const r = await nearbyMove(a, raw, 0);
    assert.equal(r.stored, true);
    const row = await prisma.nearbyLocation.findUniqueOrThrow({ where: { userId: a.id } });
    assert.equal(row.accuracyM, MIN_ACCURACY_M, 'accuracy 0 is stored as 50 m');
    const cell = snapToCell(raw.lat, raw.lng, CELL_M.SIXTEEN_PLUS);
    assert.equal(row.lat, cell.lat);
    assert.equal(row.lng, cell.lng);
    assert.notEqual(row.lat, raw.lat, 'never the exact position');
    // Under-16s: the coarser 1.5 km grid.
    const kid = await member('lpk', 14);
    await nearbyOn(kid);
    await nearbyMove(kid, raw, 0);
    const kidRow = await prisma.nearbyLocation.findUniqueOrThrow({ where: { userId: kid.id } });
    assert.deepEqual({ lat: kidRow.lat, lng: kidRow.lng }, snapToCell(raw.lat, raw.lng, CELL_M.UNDER16));
  });

  test('an attacker stepping a fake position past a stationary target learns nothing finer than its cell', async () => {
    const attacker = await member('lpx', 30);
    const target = await member('lpt', 30);
    await nearbyOn(attacker);
    await nearbyOn(target);

    /** One pass: the attacker walks from 3 km south to 3 km north in 200 m steps and records every reply. */
    async function probe() {
      const seen: string[] = [];
      for (let m = -3000; m <= 3000; m += 200) {
        // The attacker waits out every rest period between a close and a re-match.
        await prisma.nearbyMatch.updateMany({ where: { status: 'LEFT' }, data: { leftAt: new Date(Date.now() - 60 * 60_000) } });
        const r = await nearbyMove(attacker, at(m), 0);
        assert.equal(r.stored, true, `step ${m}: ${r.reason}`);
        const hit = r.matches.find((x) => x.userId === target.id);
        seen.push(hit ? hit.band : '-');
      }
      return seen;
    }

    // Target stands 150 m south of the cell centre.
    await nearbyMove(target, at(-150), 0);
    await nearbyMove(attacker, at(-3000), 0, 600);
    const first = await probe();
    // Target moves 300 m (still in the same cell); attacker goes back to the start.
    await nearbyMove(attacker, at(-3000), 0, 600);
    await nearbyMove(target, at(150), 0, 600);
    const second = await probe();

    assert.ok(first.some((x) => x !== '-'), 'the probe does find the target');
    assert.ok(first.some((x) => x === '-'), 'and loses it far away');
    assert.deepEqual(second, first, 'identical replies wherever the target stands inside its cell: no convergence');
    // Replies only change at the attacker's own cell boundaries, never inside a cell.
    const steps = Array.from({ length: first.length }, (_, i) => -3000 + i * 200);
    const byCell = new Map<number, Set<string>>();
    steps.forEach((m, i) => {
      const cell = snapToCell(at(m).lat, at(m).lng, 500).lat;
      byCell.set(cell, (byCell.get(cell) ?? new Set()).add(first[i]!));
    });
    for (const replies of byCell.values()) assert.equal(replies.size, 1, 'one reply per attacker cell');
    // No reply ever carries coordinates, cells or metres.
    const body = JSON.stringify(await api.request('GET', '/nearby', { token: attacker.token }).then((r) => r.body));
    assert.ok(!/"lat"|"lng"|latitude|longitude|accuracy|metres|meters|cell/i.test(body), body.slice(0, 300));
  });

  test('a pair that separated cannot match again straight away', async () => {
    const a = await member('lpr', 30);
    const b = await member('lps', 30);
    await nearbyOn(a);
    await nearbyOn(b);
    await nearbyMove(a, at(0));
    assert.equal((await nearbyMove(b, at(20))).matches.length, 1);
    assert.equal((await nearbyMove(b, at(3000))).matches.length, 0);
    assert.equal((await nearbyMove(b, at(20))).matches.length, 0, 'resting: no instant re-match');
    await prisma.nearbyMatch.updateMany({ data: { leftAt: new Date(Date.now() - 16 * 60_000) } });
    assert.equal((await nearbyMove(b, at(20))).matches.length, 1);
  });

  test('teleports are rejected and repeated teleports lock the account out of location updates', async () => {
    const a = await member('lpj', 30);
    await nearbyOn(a);
    assert.equal((await nearbyMove(a, at(0))).stored, true);
    for (let i = 0; i < 3; i += 1) {
      const jump = await nearbyMove(a, at(100_000 * (i + 1)));
      assert.equal(jump.stored, false, 'impossible jump ignored');
    }
    const after = await nearbyMove(a, at(10));
    assert.equal(after.stored, false, 'locked out after repeated teleports');
    assert.match(after.reason ?? '', /paused/);
    // The gaming / friends position is locked too.
    await prisma.user.update({ where: { id: a.id }, data: { nearbyGaming: true } });
    const social = await socialMove(a, at(10));
    assert.equal(social.body.stored, false);
    assert.ok((await prisma.notification.count({ where: { title: 'Location updates paused for an account', link: '/admin/nearby' } })) >= 1, 'the safety team is told (without a position)');
  });

  test('total movement per hour is capped even when each step looks plausible', async () => {
    const a = await member('lpm', 30);
    await nearbyOn(a);
    await nearbyMove(a, at(0));
    let accepted = 0;
    let refused = false;
    for (let i = 1; i <= 45; i += 1) {
      // 4 km a minute (240 km/h): under the speed limit on its own.
      const r = await nearbyMove(a, at(i * 4000));
      if (!r.stored) { refused = true; break; }
      accepted += 1;
    }
    assert.ok(refused, 'refused before 180 km in an hour');
    assert.ok(accepted * 4 <= 150, `accepted ${accepted * 4} km`);
  });
});

describe('M-8: gaming Nearby and friends’ distance', () => {
  test('/social/location needs an opt-in, snaps to the grid and rejects teleports', async () => {
    const a = await member('lsa', 30);
    assert.equal((await socialMove(a, at(0))).status, 409, 'no location feature switched on');
    await api.request('PUT', '/social/me', { token: a.token, body: { nearbyGaming: true } });
    const raw = at(123, 77);
    const ok = await socialMove(a, raw);
    assert.equal(ok.body.stored, true);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: a.id } });
    assert.deepEqual({ lat: row.approxLat, lng: row.approxLng }, snapToCell(raw.lat, raw.lng, 500));
    const quick = await api.request('POST', '/social/location', { token: a.token, body: at(130) });
    assert.equal(quick.body.throttled, true, 'one stored position per 20 s');
    const jump = await socialMove(a, at(300_000));
    assert.equal(jump.body.stored, false, 'teleport rejected');
    // Switching every location feature off forgets the position.
    await api.request('PUT', '/social/me', { token: a.token, body: { nearbyGaming: false } });
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: a.id } })).approxLat, null);
  });

  test('gaming Nearby finder: adults never see under-16s or unknown age; hidden viewers see nobody', async () => {
    const adult = await member('lga', 30);
    const minor = await member('lgm', 14);
    const unknown = await member('lgu', null);
    const peer = await member('lgp', 25);
    const here = { nearbyGaming: true, approxLat: BASE.lat, approxLng: BASE.lng, approxLocatedAt: new Date() };
    for (const m of [adult, minor, unknown, peer]) await prisma.user.update({ where: { id: m.id }, data: here });
    const r = await api.request('GET', '/gaming/nearby?tab=players&km=50', { token: adult.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ids = (r.body.items as { id: string }[]).map((x) => x.id);
    assert.ok(ids.includes(peer.id));
    assert.ok(!ids.includes(minor.id), 'no under-16');
    assert.ok(!ids.includes(unknown.id), 'no unknown age');
    await prisma.user.update({ where: { id: adult.id }, data: { profileVisibility: 'HIDDEN' } });
    const hidden = await api.request('GET', '/gaming/nearby?tab=players', { token: adult.token });
    assert.equal(hidden.body.needs, 'visible');
    assert.deepEqual(hidden.body.items, []);
  });

  test('nearby gaming invitations: sender must opt in, adults never reach under-16s, `reached` reveals nothing', async () => {
    const adult = await member('lia', 30);
    const minor = await member('lim', 14);
    const here = { approxLat: BASE.lat, approxLng: BASE.lng, approxLocatedAt: new Date() };
    await prisma.user.update({ where: { id: adult.id }, data: here });
    await prisma.user.update({ where: { id: minor.id }, data: { ...here, nearbyGaming: true } });
    const body = { kind: 'NEARBY', game: 'Free Fire', platform: 'Mobile', slotsNeeded: 2, minutes: 30 };
    const noOptIn = await api.request('POST', '/gaming/invites', { token: adult.token, body });
    assert.equal(noOptIn.status, 403, 'sender without nearby gaming switched on is refused');
    assert.equal(noOptIn.body.error.code, 'opt_in');
    await prisma.user.update({ where: { id: adult.id }, data: { nearbyGaming: true } });
    const sent = await api.request('POST', '/gaming/invites', { token: adult.token, body });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    assert.equal(sent.body.reached, true, 'constant: nobody nearby looks the same as somebody nearby');
    assert.equal(await prisma.gameInviteRecipient.count({ where: { inviteId: sent.body.id, userId: minor.id } }), 0);
  });

  test('friends’ distance needs both friends’ opt-in; under-16 pairs only see "Within 2 km"', async () => {
    const a = await member('lfa', 30);
    const b = await member('lfb', 31);
    await prisma.connection.create({ data: { requesterId: a.id, addresseeId: b.id, status: 'ACCEPTED', respondedAt: new Date() } });
    const placed = { approxLat: BASE.lat, approxLng: BASE.lng, approxLocatedAt: new Date() };
    await prisma.user.update({ where: { id: a.id }, data: { ...placed, friendLocation: false } });
    await prisma.user.update({ where: { id: b.id }, data: { ...placed, friendLocation: true } });
    const distanceSeenBy = async (viewer: M, other: M) => ((await api.request('GET', '/social/friends', { token: viewer.token })).body.friends as { member: { id: string }; distance: string | null }[]).find((f) => f.member.id === other.id)!.distance;
    assert.equal(await distanceSeenBy(a, b), null, 'the viewer did not opt in');
    assert.equal(await distanceSeenBy(b, a), null, 'the friend did not opt in');
    await prisma.user.update({ where: { id: a.id }, data: { friendLocation: true } });
    assert.equal(typeof (await distanceSeenBy(a, b)), 'string');

    const k1 = await member('lfk', 14);
    const k2 = await member('lfl', 15);
    await prisma.connection.create({ data: { requesterId: k1.id, addresseeId: k2.id, status: 'ACCEPTED', respondedAt: new Date() } });
    await prisma.user.updateMany({ where: { id: { in: [k1.id, k2.id] } }, data: { ...placed, friendLocation: true } });
    assert.equal(await distanceSeenBy(k1, k2), 'Within 2 km');
    // Far apart: nothing at all, never a farther band.
    await prisma.user.update({ where: { id: k2.id }, data: { approxLat: BASE.lat + 0.2 } });
    assert.equal(await distanceSeenBy(k1, k2), null);
    // Adult ↔ minor: never.
    const cross = await prisma.connection.create({ data: { requesterId: a.id, addresseeId: k1.id, status: 'ACCEPTED', respondedAt: new Date() } });
    // r49: an adult–minor friendship is listed only as an unavailable member, never with a distance.
    const row = ((await api.request('GET', '/social/friends', { token: a.token })).body.friends as { id: string; member: { id: string }; distance: string | null; unavailable?: boolean }[]).find((f) => f.id === cross.id)!;
    assert.equal(row.unavailable, true);
    assert.equal(row.member.id, '');
    assert.equal(row.distance, null);
  });
});

describe('L-10 / H-6: under-16 profiles stay inside their category', () => {
  test('signed-out visitors and 16+ members get 404 for an under-16 profile, by username or id', async () => {
    const minor = await member('lpm2', 14);
    const minor2 = await member('lpn2', 15);
    const adult = await member('lpa2', 30);
    const unknown = await member('lpu2', null);
    assert.equal((await api.request('GET', `/public/u/${minor.username}`)).status, 404, 'signed out');
    assert.equal((await api.request('GET', `/public/u/${minor.username}`, { token: adult.token })).status, 404, '16+');
    assert.equal((await api.request('GET', `/public/u/${minor.username}`, { token: unknown.token })).status, 404, 'unknown age');
    assert.equal((await api.request('GET', `/public/u/${minor.username}`, { token: minor2.token })).status, 200, 'under-16 peer');
    assert.equal((await api.request('GET', `/public/u/${minor.username}`, { token: minor.token })).status, 200, 'themselves');
    assert.equal((await api.request('GET', `/public/u/${adult.username}`)).status, 200, 'adult profiles stay public');
    const missing = await api.request('GET', `/public/u/nobody_${stamp}`);
    const blocked = await api.request('GET', `/public/u/${minor.username}`);
    assert.deepEqual(blocked.body, missing.body, 'indistinguishable from a missing profile');

    assert.equal((await api.request('GET', `/community/members/${minor.id}`, { token: adult.token })).status, 404);
    assert.equal((await api.request('GET', `/community/members/${minor.id}`, { token: unknown.token })).status, 404);
    assert.equal((await api.request('GET', `/community/members/${minor.id}`, { token: minor2.token })).status, 200);
    assert.equal((await api.request('GET', `/community/members/${minor.id}`, { token: minor.token })).status, 200);

    const rel = await api.request('GET', `/social/relationship/${minor.id}`, { token: adult.token });
    assert.equal(rel.body.username, null, 'no username for a 16+ viewer');
  });

  test('username picker skips under-16s for adults and hidden profiles for everyone', async () => {
    const adult = await member('lun', 30);
    const minor = await member('lum', 14);
    const hiddenAdult = await member('luh', 30, { profileVisibility: 'HIDDEN' });
    const find = async (viewer: M, who: M) => ((await api.request('GET', `/community/usernames?q=${who.username}`, { token: viewer.token })).body.items as { username: string }[]).some((i) => i.username === who.username);
    assert.equal(await find(adult, minor), false);
    assert.equal(await find(adult, hiddenAdult), false);
  });

  test('a hidden 16+ profile cannot use Nearby; hidden under-16s still can (within their category)', async () => {
    const hiddenAdult = await member('lnh', 30, { profileVisibility: 'HIDDEN' });
    const r = await api.request('PUT', '/nearby/settings', { token: hiddenAdult.token, body: { consent: true, status: 'ACTIVE' } });
    assert.equal(r.status, 403);
    const hiddenKid = await member('lnk', 14, { profileVisibility: 'HIDDEN' });
    await nearbyOn(hiddenKid);
  });

  test('an adult cannot open an under-16’s gaming card by id', async () => {
    const minor = await member('lcm', 14);
    const adult = await member('lca', 30);
    const game = await prisma.category.findFirstOrThrow({ where: { kind: 'GAME' } });
    const card = await prisma.gamingProfile.create({ data: { userId: minor.id, gameId: game.id, gameUsername: 'kidgamer' } });
    assert.equal((await api.request('GET', `/gaming/cards/${card.id}`, { token: adult.token })).status, 404);
    const peer = await member('lcp', 15);
    assert.equal((await api.request('GET', `/gaming/cards/${card.id}`, { token: peer.token })).status, 200);
  });
});

describe('M-9: "location: private" is respected', () => {
  test('city filters never match, and cards never show, a private location', async () => {
    const viewer = await member('lvv', 30);
    const city = `Hiddencity${stamp}`;
    const priv = await member('lvp', 30, { city, profileFields: JSON.stringify({ location: 'PRIVATE' }) });
    const open = await member('lvo', 30, { city });
    const found = await api.request('GET', `/community/members?city=${city}`, { token: viewer.token });
    const ids = (found.body as { id: string }[]).map((x) => x.id);
    assert.ok(ids.includes(open.id));
    assert.ok(!ids.includes(priv.id), 'the filter does not reveal a private city');
    await api.request('POST', `/social/follows/${priv.id}`, { token: viewer.token });
    const follows = await api.request('GET', '/social/follows', { token: viewer.token });
    const row = (follows.body.following as { id: string; city: string | null }[]).find((x) => x.id === priv.id)!;
    assert.equal(row.city, null);
  });
});
