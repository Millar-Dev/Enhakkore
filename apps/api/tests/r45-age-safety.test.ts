import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import { io as connect, type Socket } from 'socket.io-client';
import { NEARBY_INTENTIONS, ageGroup, canPrivatelyInteract } from '@enhakkore/shared';
import { createApp } from '../src/app';
import { attachRealtime } from '../src/realtime/socket';
import { ACCOUNTS, prisma, startApi, waitFor, type Api } from './helpers';

/**
 * Age safety (docs/nearby/AGE_SAFETY_POLICY.md): exactly two categories from
 * the stored date of birth — UNDER16 and SIXTEEN_PLUS (age 16 is 16+) — plus
 * UNKNOWN. Enforced in Nearby (queries, notifications, realtime), friend
 * requests, people search, player directories, direct messages, typing and
 * gaming invites. Minors keep Nearby. Existing records are preserved.
 */
let api: Api;
let admin: string;
let realtime: { base: string; close: () => Promise<void> };
const stamp = Date.now().toString(36);
let counter = 0;

const BASE = { lat: -6.7924, lng: 39.2083 };
const at = (northM: number) => ({ lat: BASE.lat + northM / 111_320, lng: BASE.lng });

/** A date of birth that makes someone `age` today, `daysPast` days after their birthday. */
function dobFor(age: number, daysPast = 40) {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear() - age, d.getUTCMonth(), d.getUTCDate()) - daysPast * 86400_000);
}

type M = { token: string; id: string; username: string };
async function member(prefix: string, age: number | null, daysPast = 40): Promise<M> {
  counter += 1;
  const email = `${prefix}-${stamp}-${counter}@test.local`;
  const username = `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20);
  const r = await api.request('POST', '/auth/register', {
    body: { name: `${prefix} Person`, email, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10', username },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.user.id as string;
  // The real date of birth is set directly (older accounts may have none).
  await prisma.user.update({ where: { id }, data: { dateOfBirth: age === null ? null : dobFor(age, daysPast), profileVisibility: 'MEMBERS' } });
  return { token: r.body.token as string, id, username };
}

const nearbyOn = (m: M, extra: Record<string, unknown> = {}) => api.request('PUT', '/nearby/settings', { token: m.token, body: { consent: true, status: 'ACTIVE', radiusM: 2000, ...extra } });
async function move(m: M, pos: { lat: number; lng: number }, extra: Record<string, unknown> = {}) {
  await prisma.nearbyLocation.updateMany({ where: { userId: m.id }, data: { updatedAt: new Date(Date.now() - 60_000) } });
  const r = await api.request('POST', '/nearby/location', { token: m.token, body: { ...pos, accuracy: 15, ...extra } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}
const seen = async (m: M, query = '') => (await api.request('GET', `/nearby${query}`, { token: m.token })).body.matches as { userId: string; band: string }[];
const nearbyNotes = (ids: string[]) => prisma.notification.count({ where: { userId: { in: ids }, type: 'NEARBY' } });

function socketFor(m: M) {
  const events: string[] = [];
  const s: Socket = connect(realtime.base, { path: '/realtime', auth: { token: m.token }, transports: ['websocket'] });
  s.onAny((name: string) => events.push(name));
  return { s, events };
}

async function legacyFriendship(a: M, b: M) {
  const connection = await prisma.connection.create({ data: { requesterId: a.id, addresseeId: b.id, status: 'ACCEPTED', respondedAt: new Date() } });
  const conversation = await prisma.conversation.create({
    data: { kind: 'DIRECT', title: 'Private conversation', directKey: [a.id, b.id].sort().join(':'), requestStatus: 'ACCEPTED', requestedById: a.id, members: { create: [{ userId: a.id }, { userId: b.id }] } },
  });
  await prisma.message.create({ data: { conversationId: conversation.id, userId: a.id, body: 'Hi from before', kind: 'TEXT' } });
  return { connection, conversation };
}

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
  const server = http.createServer(createApp());
  attachRealtime(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  realtime = { base: `http://127.0.0.1:${port}`, close: () => new Promise((resolve) => server.close(() => resolve())) };
});
after(async () => {
  await realtime.close();
  await api.close();
});
beforeEach(async () => {
  await prisma.platformSetting.deleteMany({ where: { key: 'nearby.config.v1' } });
  await prisma.nearbyLocation.deleteMany({});
  await prisma.nearbyMatch.deleteMany({});
});

describe('two age categories', () => {
  test('16 belongs to 16+; categories change on the 16th birthday; who may interact privately', () => {
    const now = new Date('2026-12-13T12:00:00Z');
    assert.equal(ageGroup(null, now), 'UNKNOWN');
    assert.equal(ageGroup('2013-01-01', now), 'UNDER16', '13');
    assert.equal(ageGroup('2011-01-01', now), 'UNDER16', '15');
    assert.equal(ageGroup('2010-12-14', now), 'UNDER16', '15, turns 16 tomorrow');
    assert.equal(ageGroup('2010-12-13', now), 'SIXTEEN_PLUS', '16 today');
    assert.equal(ageGroup('2010-12-14', new Date('2026-12-14T00:00:00Z')), 'SIXTEEN_PLUS', 'moves on the birthday');
    assert.equal(ageGroup('2009-06-01', now), 'SIXTEEN_PLUS', '17');
    assert.equal(ageGroup('1990-01-01', now), 'SIXTEEN_PLUS', '36');
    assert.equal(canPrivatelyInteract('UNDER16', 'UNDER16'), true);
    assert.equal(canPrivatelyInteract('SIXTEEN_PLUS', 'SIXTEEN_PLUS'), true);
    assert.equal(canPrivatelyInteract('UNDER16', 'SIXTEEN_PLUS'), false);
    assert.equal(canPrivatelyInteract('SIXTEEN_PLUS', 'UNDER16'), false);
    assert.equal(canPrivatelyInteract('UNKNOWN', 'UNDER16'), false);
    assert.equal(canPrivatelyInteract('UNKNOWN', 'SIXTEEN_PLUS'), true);
  });

  test('there is no dating intention, at any age', () => {
    const text = JSON.stringify(NEARBY_INTENTIONS).toLowerCase();
    assert.ok(!/dat(e|ing)|romant|singles/.test(text), text);
  });
});

describe('Nearby: minors can use it, within their own category only', () => {
  test('under-16s discover under-16s; 16+ discover 16+; never across (including a 16-year-old and a 15-year-old)', async () => {
    const u1 = await member('nu1', 13);
    const u2 = await member('nu2', 15, 1); // turns 16 tomorrow-ish: still under 16
    const s16 = await member('ns1', 16, 0); // 16 today
    const s30 = await member('ns2', 30);
    const people = [u1, u2, s16, s30];
    for (const p of people) assert.equal((await nearbyOn(p)).status, 200, 'everyone, minors included, can turn Nearby on');
    for (const [i, p] of people.entries()) await move(p, at(5 + i * 5));
    assert.deepEqual((await seen(u1)).map((x) => x.userId), [u2.id]);
    assert.deepEqual((await seen(u2)).map((x) => x.userId), [u1.id]);
    assert.deepEqual((await seen(s16)).map((x) => x.userId), [s30.id]);
    assert.deepEqual((await seen(s30)).map((x) => x.userId), [s16.id]);
    // Approximate proximity only: under-16s see "within 2 km"; nothing contains coordinates or metres.
    for (const x of await seen(u1)) assert.equal(x.band, 'LT2000');
    const body = JSON.stringify((await api.request('GET', '/nearby', { token: u1.token })).body);
    assert.ok(!/"lat"|"lng"|latitude|longitude|accuracy|metres|meters/i.test(body), body.slice(0, 200));
    // Stored matches never pair the two categories.
    const pairs = await prisma.nearbyMatch.findMany({ select: { userAId: true, userBId: true } });
    const minors = new Set([u1.id, u2.id]);
    for (const p of pairs) assert.equal(minors.has(p.userAId), minors.has(p.userBId), 'no cross-category match row');
  });

  test('a member with Nearby off, paused or invisible is not discoverable', async () => {
    const a = await member('no1', 14);
    const b = await member('no2', 14);
    await nearbyOn(a);
    await move(a, at(0));
    await nearbyOn(b);
    await move(b, at(10));
    assert.equal((await seen(a)).length, 1);
    await api.request('PUT', '/nearby/settings', { token: b.token, body: { invisible: true } });
    assert.deepEqual(await seen(a), []);
    await api.request('PUT', '/nearby/settings', { token: b.token, body: { invisible: false, status: 'OFF' } });
    assert.deepEqual(await seen(a), []);
  });

  test('changing request parameters cannot cross categories', async () => {
    const minor = await member('nm1', 14);
    const adult = await member('nm2', 25);
    // Extra fields a client might try to send are ignored; the category comes from the stored date of birth.
    assert.equal((await nearbyOn(minor, { ageGroup: 'SIXTEEN_PLUS', ageCategory: 'SIXTEEN_PLUS', dateOfBirth: '1990-01-01' })).status, 200);
    await nearbyOn(adult, { ageGroup: 'UNDER16' });
    await move(adult, at(0), { ageGroup: 'UNDER16', userId: minor.id });
    await move(minor, at(5), { ageGroup: 'SIXTEEN_PLUS' });
    assert.deepEqual(await seen(adult, '?ageGroup=UNDER16&group=UNDER16&radius=99999'), []);
    assert.deepEqual(await seen(minor, '?ageGroup=SIXTEEN_PLUS'), []);
    assert.equal(ageGroup((await prisma.user.findUniqueOrThrow({ where: { id: minor.id } })).dateOfBirth), 'UNDER16');
    // Forging a match row for another member's card does not reveal them.
    const match = await prisma.nearbyMatch.create({ data: { userAId: minor.id < adult.id ? minor.id : adult.id, userBId: minor.id < adult.id ? adult.id : minor.id, band: 'LT250' } });
    assert.deepEqual(await seen(adult), [], 'the list re-checks the category in its query');
    await prisma.nearbyMatch.delete({ where: { id: match.id } });
  });

  test('notifications: a minor and an adult side by side create no alert; two minors do', async () => {
    const minor = await member('nn1', 15);
    const adult = await member('nn2', 40);
    await nearbyOn(minor);
    await nearbyOn(adult);
    await move(adult, at(0));
    await move(minor, at(3));
    assert.equal(await nearbyNotes([minor.id, adult.id]), 0, 'no cross-category alert, in either direction');
    const minor2 = await member('nn3', 14);
    await nearbyOn(minor2);
    await move(minor2, at(6));
    assert.equal(await nearbyNotes([adult.id]), 0, 'the adult is still told nothing');
    assert.ok((await nearbyNotes([minor.id, minor2.id])) > 0, 'same-category alerts still work for minors');
    const texts = await prisma.notification.findMany({ where: { userId: { in: [minor.id, minor2.id] }, type: 'NEARBY' }, select: { title: true, body: true } });
    for (const t of texts) assert.ok(!t.body.includes('Person') && !t.body.includes(stamp), 'alerts name no one');
  });

  test('realtime: nearby events reach only same-category members', async () => {
    const minor = await member('nr1', 14);
    const adult = await member('nr2', 33);
    const minor2 = await member('nr3', 13);
    for (const m of [minor, adult, minor2]) await nearbyOn(m);
    const sm = socketFor(minor);
    const sa = socketFor(adult);
    try {
      await waitFor(() => (sm.s.connected && sa.s.connected ? true : undefined), 5000);
      await move(adult, at(0));
      await move(minor, at(4));
      await new Promise((r) => setTimeout(r, 300));
      assert.ok(!sa.events.includes('nearby:changed'), 'the adult hears nothing about the minor');
      assert.ok(!sm.events.includes('nearby:changed'), 'the minor hears nothing about the adult');
      await move(minor2, at(8));
      await waitFor(() => (sm.events.includes('nearby:changed') ? true : undefined), 3000);
      await new Promise((r) => setTimeout(r, 200));
      assert.ok(!sa.events.includes('nearby:changed'), 'still nothing for the adult');
    } finally {
      sm.s.disconnect();
      sa.s.disconnect();
    }
  });

  test('unknown age and under-13s cannot use Nearby', async () => {
    const unknown = await member('nk1', null);
    const child = await member('nk2', 12);
    assert.equal((await nearbyOn(unknown)).status, 403);
    assert.equal((await nearbyOn(child)).status, 403);
  });
});

describe('admin moderation', () => {
  test('suspend and restore one account’s Nearby access; audited; staff-only', async () => {
    const a = await member('ad1', 14);
    const b = await member('ad2', 15);
    await nearbyOn(a);
    await nearbyOn(b);
    await move(a, at(0));
    await move(b, at(5));
    assert.equal((await seen(a)).length, 1);
    assert.equal((await api.request('POST', `/cc/nearby/accounts/${b.id}/suspend`, { token: a.token, body: { reason: 'test' } })).status, 403, 'members cannot suspend');
    const found = await api.request('GET', `/cc/nearby/accounts?q=${b.username}`, { token: admin });
    assert.equal(found.status, 200);
    assert.equal(found.body.items[0].ageCategory, 'UNDER16');
    assert.equal(found.body.items[0].ageVerified, false, 'a date of birth is not a verified age');
    assert.ok(!JSON.stringify(found.body).match(/"lat"|"lng"/));
    const sus = await api.request('POST', `/cc/nearby/accounts/${b.id}/suspend`, { token: admin, body: { reason: 'Safety review' } });
    assert.equal(sus.status, 200, JSON.stringify(sus.body));
    assert.deepEqual(await seen(a), [], 'the card disappears at once');
    assert.equal(await prisma.nearbyLocation.count({ where: { userId: b.id } }), 0, 'their position is deleted');
    const again = await nearbyOn(b);
    assert.equal(again.status, 403, 'cannot switch Nearby back on while suspended');
    assert.equal((await api.request('GET', '/nearby', { token: b.token })).body.suspended, true);
    assert.equal((await api.request('POST', `/cc/nearby/accounts/${b.id}/restore`, { token: admin, body: {} })).status, 200);
    assert.equal((await nearbyOn(b)).status, 200, 'restored: the member can switch it on again');
    const logs = await prisma.auditLog.findMany({ where: { entityId: b.id }, select: { summary: true } });
    assert.ok(logs.some((l) => /suspended/.test(l.summary)) && logs.some((l) => /restored/.test(l.summary)));
  });

  test('owner corrects a date of birth: the category follows; Nearby is switched off; audited without the dates', async () => {
    const m = await member('ac1', 15);
    await nearbyOn(m);
    const bad = await api.request('PUT', `/cc/members/${m.id}/date-of-birth`, { token: admin, body: { dateOfBirth: '2999-01-01', reason: 'typo fix' } });
    assert.equal(bad.status, 400);
    const dob = dobFor(17).toISOString().slice(0, 10);
    const r = await api.request('PUT', `/cc/members/${m.id}/date-of-birth`, { token: admin, body: { dateOfBirth: dob, reason: 'Parent confirmed the correct year' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.ageCategory, 'SIXTEEN_PLUS');
    assert.equal((await prisma.nearbyPreference.findUniqueOrThrow({ where: { userId: m.id } })).status, 'OFF');
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: m.id, summary: { contains: 'Date of birth corrected' } } });
    assert.match(log.summary, /UNDER16 → SIXTEEN_PLUS/);
    assert.ok(!log.summary.includes(dob), 'the date itself is not written to the log');
    assert.equal((await api.request('PUT', `/cc/members/${m.id}/date-of-birth`, { token: m.token, body: { dateOfBirth: dob, reason: 'self change' } })).status, 403);
  });
});

describe('friend requests, people search and player directories', () => {
  test('cross-category requests are refused on both routes; same category works (16 with 30 included)', async () => {
    const u14 = await member('fa', 14);
    const u15 = await member('fb', 15);
    const s16 = await member('fc', 16, 0);
    const s30 = await member('fd', 30);
    const unknown = await member('fe', null);
    for (const [from, to] of [[s30, u14], [u14, s30], [s16, u15], [u15, s16], [unknown, u14]] as const) {
      const r1 = await api.request('POST', '/social/friends', { token: from.token, body: { userId: to.id } });
      assert.equal(r1.status, 403, `social ${from.username}→${to.username}`);
      assert.equal(r1.body.error.message, "You can't send a request to this member.");
      assert.equal((await api.request('POST', '/community/connections', { token: from.token, body: { userId: to.id } })).status, 403, `community ${from.username}→${to.username}`);
    }
    const ok1 = await api.request('POST', '/social/friends', { token: u15.token, body: { userId: u14.id } });
    assert.equal(ok1.status, 201);
    assert.equal((await api.request('POST', `/social/friends/${ok1.body.id}/respond`, { token: u14.token, body: { accept: true } })).status, 200);
    assert.equal((await api.request('POST', '/social/friends', { token: s16.token, body: { userId: s30.id } })).status, 201, '16 and 30 are the same category');
    assert.equal((await api.request('POST', '/social/friends', { token: unknown.token, body: { userId: s30.id } })).status, 201);
    // An old pending cross-category request cannot be accepted, and is left as it was.
    const old = await prisma.connection.create({ data: { requesterId: s30.id, addresseeId: u15.id } });
    assert.equal((await api.request('POST', `/social/friends/${old.id}/respond`, { token: u15.token, body: { accept: true } })).status, 403);
    assert.equal((await prisma.connection.findUniqueOrThrow({ where: { id: old.id } })).status, 'PENDING');
  });

  test('people search: 16+ never find under-16s; under-16s only find under-16s', async () => {
    const minor = await member('pa', 13);
    const minor2 = await member('pb', 15);
    const s16 = await member('pc', 16, 0);
    const adult = await member('pd', 28);
    for (const route of ['/social/players', '/community/members']) {
      const byAdult = await api.request('GET', `${route}?q=${stamp}`, { token: adult.token });
      const a = (Array.isArray(byAdult.body) ? byAdult.body : byAdult.body.items) as { id: string }[];
      assert.ok(!a.some((i) => i.id === minor.id || i.id === minor2.id), `${route}: no minors for 16+`);
      assert.ok(a.some((i) => i.id === s16.id), `${route}: 16-year-old is found by 16+`);
      const byMinor = await api.request('GET', `${route}?q=${stamp}`, { token: minor2.token });
      const m = (Array.isArray(byMinor.body) ? byMinor.body : byMinor.body.items) as { id: string }[];
      assert.ok(!m.some((i) => i.id === adult.id || i.id === s16.id), `${route}: no 16+ for minors`);
      assert.ok(m.some((i) => i.id === minor.id), `${route}: minors find minors`);
    }
    const rel = await api.request('GET', `/social/relationship/${minor.id}`, { token: adult.token });
    assert.equal(rel.body.canMessage, false);
    assert.equal(rel.body.canConnect, false);
  });
});

describe('existing cross-category friendships: preserved, private contact closed', () => {
  test('records stay; DMs read-only; no reactions, typing or location; counts unchanged', async () => {
    const adult = await member('xa', 35);
    const teen = await member('xt', 15);
    const { connection, conversation } = await legacyFriendship(adult, teen);
    await prisma.user.updateMany({ where: { id: { in: [adult.id, teen.id] } }, data: { friendLocation: true, approxLat: BASE.lat, approxLng: BASE.lng, approxLocatedAt: new Date() } });
    const counts = async () => ({
      connections: await prisma.connection.count({ where: { id: connection.id } }),
      conversations: await prisma.conversation.count({ where: { id: conversation.id } }),
      messages: await prisma.message.count({ where: { conversationId: conversation.id } }),
    });
    const before = await counts();
    const friends = await api.request('GET', '/social/friends', { token: adult.token });
    const row = friends.body.friends.find((f: { member: { id: string } }) => f.member.id === teen.id);
    assert.ok(row, 'still listed as a friend');
    assert.equal(row.distance, null, 'no location sharing');
    const start = await api.request('POST', '/messages/start', { token: adult.token, body: { userId: teen.id } });
    assert.equal(start.body.readOnly, true);
    const view = await api.request('GET', `/messages/${conversation.id}`, { token: teen.token });
    assert.equal(view.body.canSend, false);
    assert.equal(view.body.ageRestricted, true);
    assert.ok(view.body.items.some((m: { body: string }) => m.body === 'Hi from before'), 'history readable');
    for (const who of [adult, teen]) assert.equal((await api.request('POST', `/messages/${conversation.id}/messages`, { token: who.token, body: { body: 'new' } })).status, 403);
    const first = await prisma.message.findFirstOrThrow({ where: { conversationId: conversation.id } });
    assert.equal((await api.request('POST', `/messages/${conversation.id}/messages/${first.id}/react`, { token: teen.token, body: { emoji: '👍' } })).status, 403);

    // Realtime: joining the chat works (to read), but a typing signal is not relayed.
    const sa = socketFor(adult);
    const st = socketFor(teen);
    try {
      await waitFor(() => (sa.s.connected && st.s.connected ? true : undefined), 5000);
      sa.s.emit('conversation:join', conversation.id);
      st.s.emit('conversation:join', conversation.id);
      await waitFor(() => (sa.events.includes('conversation:joined') && st.events.includes('conversation:joined') ? true : undefined), 3000);
      sa.s.emit('conversation:typing', conversation.id);
      await new Promise((r) => setTimeout(r, 300));
      assert.ok(!st.events.includes('conversation:typing'), 'no typing signal across categories');
    } finally {
      sa.s.disconnect();
      st.s.disconnect();
    }
    assert.deepEqual(await counts(), before, 'no row deleted or added');
  });

  test('unknown age cannot start a chat with an under-16', async () => {
    const unknown = await member('ua', null);
    const teen = await member('ub', 14);
    await prisma.follow.createMany({ data: [{ followerId: unknown.id, followingId: teen.id }, { followerId: teen.id, followingId: unknown.id }] });
    assert.equal((await api.request('POST', '/messages/start', { token: unknown.token, body: { userId: teen.id } })).status, 403);
  });
});

describe('group spaces and gaming', () => {
  test('mixed-age community group chat still works, without opening private messages', async () => {
    const adult = await member('ga', 40);
    const teen = await member('gt', 14);
    const created = await api.request('POST', '/community/groups', {
      token: adult.token,
      body: { kind: 'COMMUNITY', name: `Mixed Age Football ${stamp}`, description: 'Football for everyone in the neighbourhood, all ages.', country: 'Tanzania', city: 'Dar es Salaam', contactName: 'Owner Person', contactPhone: '+255700000998' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const joined = await api.request('POST', `/community/groups/${created.body.slug}/join`, { token: teen.token, body: {} });
    assert.equal(joined.status, 200);
    assert.equal((await api.request('POST', `/experience-chats/${joined.body.chatId}/messages`, { token: teen.token, body: { body: 'Training Saturday?' } })).status, 201);
    assert.equal((await api.request('POST', `/experience-chats/${joined.body.chatId}/messages`, { token: adult.token, body: { body: '9am at the field.' } })).status, 201);
    assert.equal((await api.request('POST', '/messages/start', { token: adult.token, body: { userId: teen.id } })).status, 403, 'sharing a group does not open DMs');
  });

  test('gaming friend invitations and outside links stay within one category', async () => {
    const adult = await member('gia', 22);
    const s16 = await member('gib', 16, 0);
    const teen = await member('gic', 15);
    await prisma.connection.createMany({ data: [
      { requesterId: adult.id, addresseeId: s16.id, status: 'ACCEPTED' },
      { requesterId: adult.id, addresseeId: teen.id, status: 'ACCEPTED' },
    ] });
    const r = await api.request('POST', '/gaming/invites', { token: adult.token, body: { kind: 'FRIENDS', game: 'EA FC 26', platform: 'PlayStation', slotsNeeded: 2 } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const recipients = await prisma.gameInviteRecipient.findMany({ where: { inviteId: r.body.id }, select: { userId: true } });
    assert.deepEqual(recipients.map((x) => x.userId), [s16.id]);
    assert.equal(await prisma.notification.count({ where: { userId: teen.id, type: 'GAMING_INVITE' } }), 0, 'no invitation notification across categories');
    assert.equal((await api.request('POST', '/gaming/invites', { token: adult.token, body: { kind: 'FRIENDS', game: 'EA FC 26', platform: 'PlayStation', slotsNeeded: 1, friendIds: [teen.id] } })).status, 400);
    // An outside link forwarded to an under-16 cannot be accepted.
    const ext = await api.request('POST', '/gaming/invites', { token: adult.token, body: { kind: 'EXTERNAL', game: 'EA FC 26', platform: 'PlayStation', slotsNeeded: 2 } });
    assert.equal(ext.status, 201, JSON.stringify(ext.body));
    const token = ext.body.token ?? (typeof ext.body.link === 'string' ? ext.body.link.split('/').pop() : undefined);
    assert.ok(token, JSON.stringify(ext.body));
    assert.equal((await api.request('POST', `/gaming/invites/${ext.body.id}/accept`, { token: teen.token, body: { token } })).status, 403);
    assert.equal((await api.request('POST', `/gaming/invites/${ext.body.id}/accept`, { token: s16.token, body: { token } })).status, 200);
  });
});

describe('members without a valid date of birth', () => {
  test('never appear in people search, player directories or the username picker, for any category', async () => {
    const unknown = await member('ka', null);
    const ancient = await member('kb', null);
    await prisma.user.update({ where: { id: ancient.id }, data: { dateOfBirth: new Date('1850-01-01') } }); // not a valid date of birth
    const adult = await member('kc', 30);
    const minor = await member('kd', 14);
    for (const viewer of [adult, minor]) {
      for (const route of ['/social/players', '/community/members']) {
        const r = await api.request('GET', `${route}?q=${stamp}`, { token: viewer.token });
        assert.equal(r.status, 200);
        const ids = ((Array.isArray(r.body) ? r.body : r.body.items) as { id: string }[]).map((i) => i.id);
        assert.ok(!ids.includes(unknown.id) && !ids.includes(ancient.id), `${route}: no member without a valid date of birth`);
      }
      const picker = await api.request('GET', '/community/usernames?q=k', { token: viewer.token });
      const names = (picker.body.items as { username: string }[]).map((i) => i.username);
      assert.ok(!names.includes(unknown.username) && !names.includes(ancient.username));
    }
    const picker = await api.request('GET', `/community/usernames?q=${minor.username.slice(0, 4)}`, { token: adult.token });
    assert.ok(!(picker.body.items as { username: string }[]).some((i) => i.username === minor.username), 'the username picker never shows an under-16 to 16+');
  });

  test('must add a valid date of birth before using discovery features', async () => {
    const unknown = await member('ke', null);
    const ancient = await member('kf', null);
    await prisma.user.update({ where: { id: ancient.id }, data: { dateOfBirth: new Date('1850-01-01') } });
    const game = await prisma.category.findFirstOrThrow({ where: { kind: 'GAME', slug: 'efootball' } });
    for (const who of [unknown, ancient]) {
      for (const path of ['/social/players?q=ab', '/community/members', '/community/usernames?q=ab', `/gaming/players?game=${game.slug}`]) {
        const r = await api.request('GET', path, { token: who.token });
        assert.equal(r.status, 403, `${path} → ${r.status}`);
        assert.equal(r.body.error.code, 'dob_required');
      }
      assert.equal((await nearbyOn(who)).status, 403, 'no Nearby either');
    }
    // Once a valid date of birth is added, discovery opens (own category only).
    assert.equal((await api.request('PATCH', '/me', { token: unknown.token, body: { dateOfBirth: dobFor(20).toISOString().slice(0, 10) } })).status, 200);
    assert.equal((await api.request('GET', '/social/players?q=ab', { token: unknown.token })).status, 200);
  });
});

describe('privacy defaults and existing settings', () => {
  const signUp = async (prefix: string, age: number) => {
    counter += 1;
    const r = await api.request('POST', '/auth/register', {
      body: { name: `${prefix} Person`, email: `${prefix}-${stamp}-${counter}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: dobFor(age).toISOString().slice(0, 10), username: `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20) },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return prisma.user.findUniqueOrThrow({ where: { id: r.body.user.id } });
  };

  test('new accounts aged 13–17 start private; 18+ unchanged; the category split stays at 16', async () => {
    for (const age of [13, 15, 16, 17]) assert.equal((await signUp(`pv${age}`, age)).profileVisibility, 'HIDDEN', `age ${age}`);
    const adult = await signUp('pv18', 18);
    assert.equal(adult.profileVisibility, 'MEMBERS');
    assert.equal(ageGroup((await signUp('pvx16', 16)).dateOfBirth), 'SIXTEEN_PLUS', 'a private 16-year-old is still in the 16+ category');
  });

  test('a 16–17-year-old can change their own privacy setting', async () => {
    const teen = await signUp('pvc', 17);
    const login = await api.request('POST', '/auth/login', { body: { email: teen.email, password: 'TestPass-123' } });
    const r = await api.request('PATCH', '/me', { token: login.body.token, body: { profileVisibility: 'MEMBERS' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: teen.id } })).profileVisibility, 'MEMBERS');
  });

  test('existing members keep their visibility; nothing is made public', async () => {
    const hidden = await member('ex1', 30);
    await prisma.user.update({ where: { id: hidden.id }, data: { profileVisibility: 'HIDDEN' } });
    const open = await member('ex2', null);
    // A 17-year-old adding a date of birth later keeps their setting (no change is needed for safety).
    assert.equal((await api.request('PATCH', '/me', { token: open.token, body: { dateOfBirth: dobFor(17).toISOString().slice(0, 10) } })).status, 200);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: open.id } })).profileVisibility, 'MEMBERS');
    // An under-16 adding one is made private (a safety rule), never the reverse.
    const kid = await member('ex3', null);
    await api.request('PATCH', '/me', { token: kid.token, body: { dateOfBirth: dobFor(14).toISOString().slice(0, 10) } });
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: kid.id } })).profileVisibility, 'HIDDEN');
    // The age-safety rules themselves never touch anyone's visibility.
    await nearbyOn(hidden);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: hidden.id } })).profileVisibility, 'HIDDEN');
  });
});

describe('personal invitations', () => {
  test('invitations by username only reach the same category', async () => {
    const adult = await member('ia', 30);
    const minor = await member('ib', 14);
    const adult2 = await member('ic', 22);
    const activity = await prisma.activity.findFirstOrThrow({ where: { status: { in: ['PUBLISHED', 'FULL'] } } });
    const r = await api.request('POST', '/community/invites', { token: adult.token, body: { subjectType: 'ACTIVITY', subjectId: activity.id, usernames: [minor.username, adult2.username] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.sent, 1);
    assert.equal(await prisma.notification.count({ where: { userId: minor.id, type: 'INVITATION' } }), 0, 'the under-16 is not told');
    assert.equal(await prisma.notification.count({ where: { userId: adult2.id, type: 'INVITATION' } }), 1);
  });
});

describe('security review fixes', () => {
  test('a group admin cannot add a member of the other category; same category still works', async () => {
    const adult = await member('sa', 30);
    const minor = await member('sb', 14);
    const adult2 = await member('sc', 25);
    const created = await api.request('POST', '/community/groups', {
      token: adult.token,
      body: { kind: 'COMMUNITY', name: `Small Group ${stamp}`, description: 'A small group made by one member for testing adds.', country: 'Tanzania', city: 'Dar es Salaam', contactName: 'Owner Person', contactPhone: '+255700000997' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const slug = created.body.slug;
    const add = (u: M) => api.request('POST', `/community/xp/communities/${slug}/add`, { token: adult.token, body: { username: u.username } });
    assert.equal((await add(minor)).status, 403);
    assert.equal(await prisma.communityMember.count({ where: { userId: minor.id, community: { slug } } }), 0);
    assert.equal((await add(adult2)).status, 201);
  });

  test('community member lists show only the viewer’s category, and need a valid date of birth', async () => {
    const adult = await member('sd', 30);
    const minor = await member('se', 14);
    const unknown = await member('sf', null);
    const created = await api.request('POST', '/community/groups', {
      token: adult.token,
      body: { kind: 'COMMUNITY', name: `Directory ${stamp}`, description: 'A community for testing the member directory filter.', country: 'Tanzania', city: 'Dar es Salaam', contactName: 'Owner Person', contactPhone: '+255700000996' },
    });
    const slug = created.body.slug;
    for (const who of [minor, unknown]) await api.request('POST', `/community/xp/communities/${slug}/join`, { token: who.token, body: {} });
    assert.equal(await prisma.communityMember.count({ where: { userId: { in: [minor.id, unknown.id] }, community: { slug } } }), 2, 'both really joined');
    const list = await api.request('GET', `/community/xp/communities/${slug}/people`, { token: adult.token });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const ids = (list.body.items as { id: string }[]).map((i) => i.id);
    assert.ok(!ids.includes(minor.id) && !ids.includes(unknown.id), 'no under-16s and no unknown age in an adult’s view');
    const byMinor = await api.request('GET', `/community/xp/communities/${slug}/people`, { token: minor.token });
    assert.ok(!(byMinor.body.items as { id: string }[]).some((i) => i.id === adult.id), 'no adults in an under-16’s view');
    const byUnknown = await api.request('GET', `/community/xp/communities/${slug}/people`, { token: unknown.token });
    assert.equal(byUnknown.status, 403);
    assert.equal(byUnknown.body.error.code, 'dob_required');
  });

  test('gaming group invitations, follows and two-player sessions stay within one category', async () => {
    const adult = await member('sg', 30);
    const minor = await member('sh', 14);
    const minor2 = await member('si', 15);
    const guild = await api.request('POST', '/gaming/groups', { token: adult.token, body: { kind: 'GUILD', name: `Guild ${stamp}x`, game: 'Free Fire' } });
    assert.equal(guild.status, 201, JSON.stringify(guild.body));
    assert.equal((await api.request('POST', `/gaming/groups/${guild.body.slug}/invite`, { token: adult.token, body: { username: minor.username } })).status, 404);
    assert.equal(await prisma.notification.count({ where: { userId: minor.id, type: 'INVITATION' } }), 0);
    assert.equal((await api.request('POST', `/social/follows/${minor.id}`, { token: adult.token })).status, 404, 'no cross-category follow');
    assert.equal(await prisma.notification.count({ where: { userId: minor.id, type: 'NEW_FOLLOWER' } }), 0);
    assert.equal((await api.request('POST', `/social/follows/${minor2.id}`, { token: minor.token })).status, 201, 'same category can follow');
    const session = await api.request('POST', '/gaming/sessions', { token: adult.token, body: { title: 'One on one', game: 'eFootball', platform: 'Mobile', mode: 'ONLINE', startsAt: new Date(Date.now() + 3600_000).toISOString(), capacity: 2, onlinePlatform: 'Room code on joining' } });
    assert.equal(session.status, 201, JSON.stringify(session.body));
    assert.equal((await api.request('POST', `/gaming/sessions/${session.body.slug}/join`, { token: minor.token })).status, 404, 'a two-player session is private contact');
  });

  test('under-16 Nearby is always "within 2 km": a saved smaller distance is ignored', async () => {
    const a = await member('sj', 14);
    const b = await member('sk', 15);
    for (const m of [a, b]) assert.equal((await nearbyOn(m, { radiusM: 250 })).status, 200);
    const state = await api.request('GET', '/nearby', { token: a.token });
    assert.deepEqual(state.body.config.radiusChoices, [2000]);
    assert.equal((await prisma.nearbyPreference.findUniqueOrThrow({ where: { userId: a.id } })).radiusM, 2000);
    await prisma.nearbyPreference.updateMany({ where: { userId: { in: [a.id, b.id] } }, data: { radiusM: 250 } }); // an older saved value
    await move(a, at(0));
    await move(b, at(1000));
    assert.deepEqual((await seen(a)).map((x) => x.userId), [b.id], '1 km apart (same 1.5 km cell) still matches: 2 km, never 250 m');
  });

  test('Gaming Hub nearby players: under-16s only see "Within 2 km"', async () => {
    const a = await member('sl', 14);
    const b = await member('sm', 15);
    const near = { approxLat: BASE.lat, approxLng: BASE.lng, approxLocatedAt: new Date(), nearbyGaming: true, profileVisibility: 'MEMBERS' };
    await prisma.user.update({ where: { id: a.id }, data: near });
    await prisma.user.update({ where: { id: b.id }, data: { ...near, approxLat: BASE.lat + 0.004 } });
    const r = await api.request('GET', '/gaming/nearby?tab=players&km=50', { token: a.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const row = (r.body.items as { id: string; distance: string }[]).find((i) => i.id === b.id);
    assert.ok(row, JSON.stringify(r.body));
    assert.equal(row.distance, 'Within 2 km');
  });
});

describe('members change their own date of birth', () => {
  const day = (age: number) => dobFor(age).toISOString().slice(0, 10);
  const dobAudits = (id: string) => prisma.auditLog.findMany({ where: { entityType: 'user', entityId: id, summary: { startsWith: 'Date of birth' } }, orderBy: { createdAt: 'asc' } });

  test('a change within the same group is saved, audited without the date, and leaves Nearby on', async () => {
    const m = await member('dc1', 30);
    assert.equal((await nearbyOn(m)).status, 200);
    const r = await api.request('PATCH', '/me', { token: m.token, body: { dateOfBirth: day(31) } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: m.id } })).dateOfBirth?.toISOString().slice(0, 10), day(31));
    assert.equal((await prisma.nearbyPreference.findUniqueOrThrow({ where: { userId: m.id } })).status, 'ACTIVE');
    const logs = await dobAudits(m.id);
    assert.equal(logs.length, 1);
    assert.match(logs[0].summary, /SIXTEEN_PLUS, unchanged/);
    assert.ok(!logs[0].summary.includes(day(31).slice(0, 4)), 'the audit never contains the date');
  });

  test('a change of group moves the member at once, switches Nearby off and is counted for staff', async () => {
    const a = await member('dc2', 14);
    const b = await member('dc3', 15);
    const adult = await member('dc4', 30);
    for (const x of [a, b]) assert.equal((await nearbyOn(x)).status, 200);
    await move(a, at(0));
    await move(b, at(100));
    assert.deepEqual((await seen(b)).map((x) => x.userId), [a.id]);

    assert.equal((await api.request('PATCH', '/me', { token: a.token, body: { dateOfBirth: day(20) } })).status, 200);
    assert.equal((await prisma.nearbyPreference.findUniqueOrThrow({ where: { userId: a.id } })).status, 'OFF');
    assert.deepEqual(await seen(b), [], 'their Nearby card is gone for the under-16');
    const logs = await dobAudits(a.id);
    assert.match(logs[0].summary, /UNDER16 → SIXTEEN_PLUS; Nearby switched off/);
    // The new group applies everywhere straight away.
    const search = await api.request('GET', `/social/players?q=${encodeURIComponent(adult.username)}`, { token: a.token });
    assert.ok((search.body.items as { id: string }[]).some((i) => i.id === adult.id), 'now finds 16+ members');
    const kids = await api.request('GET', `/social/players?q=${encodeURIComponent(b.username)}`, { token: a.token });
    assert.ok(!(kids.body.items as { id: string }[]).some((i) => i.id === b.id), 'and no longer finds under-16s');

    // Changing back into the under-16 group is allowed too; the profile goes private again.
    await prisma.user.update({ where: { id: a.id }, data: { profileVisibility: 'MEMBERS' } });
    assert.equal((await api.request('PATCH', '/me', { token: a.token, body: { dateOfBirth: day(14) } })).status, 200);
    const back = await prisma.user.findUniqueOrThrow({ where: { id: a.id } });
    assert.equal(ageGroup(back.dateOfBirth), 'UNDER16');
    assert.equal(back.profileVisibility, 'HIDDEN');
    assert.equal(back.nearbyGaming, false);

    const rows = await api.request('GET', `/cc/nearby/accounts?q=${encodeURIComponent(a.username)}`, { token: admin });
    assert.equal(rows.status, 200, JSON.stringify(rows.body));
    assert.equal(rows.body.items.find((r: { id: string }) => r.id === a.id).categoryChanges, 2);
  });

  test('the date must still be real and 13 or over; saving the same date changes nothing', async () => {
    const m = await member('dc5', 25);
    for (const bad of ['2999-01-01', '1800-01-01', day(10)]) {
      assert.equal((await api.request('PATCH', '/me', { token: m.token, body: { dateOfBirth: bad } })).status, 400, bad);
    }
    const before = (await prisma.user.findUniqueOrThrow({ where: { id: m.id } })).dateOfBirth!.toISOString().slice(0, 10);
    assert.equal((await api.request('PATCH', '/me', { token: m.token, body: { dateOfBirth: before } })).status, 200);
    assert.equal((await dobAudits(m.id)).length, 0);
  });

  test('an under-16 fixing their date within the group keeps their own privacy choice', async () => {
    const m = await member('dc6', 14);
    await prisma.user.update({ where: { id: m.id }, data: { profileVisibility: 'MEMBERS' } });
    assert.equal((await api.request('PATCH', '/me', { token: m.token, body: { dateOfBirth: day(15) } })).status, 200);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: m.id } })).profileVisibility, 'MEMBERS');
  });
});
