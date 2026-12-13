import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { NEARBY_INTENTIONS, ageGroup, canPrivatelyInteract } from '@enhakkore/shared';
import { prisma, startApi, type Api } from './helpers';

/**
 * Age safety (docs/nearby/AGE_SAFETY_POLICY.md): age groups 13–15 / 16–17 / 18+,
 * under-13 and unknown age; enforced in Nearby, friend requests, people
 * search, direct messages and gaming invites. Existing records are preserved.
 */
let api: Api;
const stamp = Date.now().toString(36);
let counter = 0;

const BASE = { lat: -6.7924, lng: 39.2083 };
const at = (northM: number) => ({ lat: BASE.lat + northM / 111_320, lng: BASE.lng });

/** A date of birth that makes someone `age` years old today (and not near a birthday). */
function dobFor(age: number) {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear() - age, d.getUTCMonth(), d.getUTCDate())).getTime() - 40 * 86400_000;
}

type M = { token: string; id: string; username: string };
async function member(prefix: string, age: number | null): Promise<M> {
  counter += 1;
  const email = `${prefix}-${stamp}-${counter}@test.local`;
  const username = `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20);
  const r = await api.request('POST', '/auth/register', {
    body: { name: `${prefix} Person`, email, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10', username },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.user.id as string;
  // Set the real date of birth directly (sign-up refuses under-13s; older accounts may have none).
  await prisma.user.update({ where: { id }, data: { dateOfBirth: age === null ? null : new Date(dobFor(age)), profileVisibility: 'MEMBERS' } });
  return { token: r.body.token as string, id, username };
}

async function nearbyOn(m: M) {
  const r = await api.request('PUT', '/nearby/settings', { token: m.token, body: { consent: true, status: 'ACTIVE', radiusM: 2000 } });
  return r;
}
async function move(m: M, pos: { lat: number; lng: number }) {
  await prisma.nearbyLocation.updateMany({ where: { userId: m.id }, data: { updatedAt: new Date(Date.now() - 60_000) } });
  const r = await api.request('POST', '/nearby/location', { token: m.token, body: { ...pos, accuracy: 15 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}
const seen = async (m: M) => (await api.request('GET', '/nearby', { token: m.token })).body.matches as { userId: string; band: string }[];

/** Makes an accepted friendship and a DIRECT chat with one message, as it could exist from before these rules. */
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
});
after(async () => api.close());
beforeEach(async () => {
  await prisma.platformSetting.deleteMany({ where: { key: 'nearby.config.v1' } });
  await prisma.nearbyLocation.deleteMany({});
  await prisma.nearbyMatch.deleteMany({});
});

describe('age groups', () => {
  test('bands, birthdays and who may interact privately', () => {
    const now = new Date('2026-12-13T12:00:00Z');
    assert.equal(ageGroup(null, now), 'UNKNOWN');
    assert.equal(ageGroup('2014-06-01', now), 'UNDER13');
    assert.equal(ageGroup('2011-12-14', now), 'TEEN_YOUNG', 'turns 15 tomorrow');
    assert.equal(ageGroup('2010-12-14', now), 'TEEN_YOUNG', 'turns 16 tomorrow');
    assert.equal(ageGroup('2010-12-14', new Date('2026-12-14T12:00:00Z')), 'TEEN_OLDER', 'moves group on the 16th birthday');
    assert.equal(ageGroup('2008-12-14', now), 'TEEN_OLDER');
    assert.equal(ageGroup('2008-12-14', new Date('2026-12-14T12:00:00Z')), 'ADULT', 'moves group on the 18th birthday');
    assert.equal(canPrivatelyInteract('ADULT', 'ADULT'), true);
    assert.equal(canPrivatelyInteract('ADULT', 'UNKNOWN'), true);
    assert.equal(canPrivatelyInteract('ADULT', 'TEEN_OLDER'), false);
    assert.equal(canPrivatelyInteract('UNKNOWN', 'TEEN_YOUNG'), false);
    assert.equal(canPrivatelyInteract('TEEN_YOUNG', 'TEEN_YOUNG'), true);
    assert.equal(canPrivatelyInteract('TEEN_YOUNG', 'TEEN_OLDER'), false);
    assert.equal(canPrivatelyInteract('UNDER13', 'UNDER13'), false);
  });

  test('there is no dating intention, at any age', () => {
    const text = JSON.stringify(NEARBY_INTENTIONS).toLowerCase();
    assert.ok(!/dat(e|ing)|romant|singles/.test(text), text);
    assert.ok(!NEARBY_INTENTIONS.find((i) => i.key === 'NETWORKING')!.teens, 'networking is adults only');
  });
});

describe('Nearby: same age group only', () => {
  test('14s see 14s, 16s see 16s, adults see adults; teens only "within 2 km" and get no alerts', async () => {
    const y1 = await member('ay1', 14);
    const y2 = await member('ay2', 14);
    const o1 = await member('ao1', 16);
    const o2 = await member('ao2', 17);
    const a1 = await member('aa1', 30);
    const a2 = await member('aa2', 19);
    const people = [y1, y2, o1, o2, a1, a2];
    for (const p of people) assert.equal((await nearbyOn(p)).status, 200);
    for (const [i, p] of people.entries()) await move(p, at(5 + i * 5));
    assert.deepEqual((await seen(y1)).map((x) => x.userId), [y2.id]);
    assert.deepEqual((await seen(o1)).map((x) => x.userId), [o2.id]);
    assert.deepEqual((await seen(a1)).map((x) => x.userId), [a2.id]);
    // Whatever the radius or order, an adult's list never holds a minor, nor the reverse.
    for (const adult of [a1, a2]) for (const x of await seen(adult)) assert.ok(![y1.id, y2.id, o1.id, o2.id].includes(x.userId));
    for (const teen of [y1, y2, o1, o2]) for (const x of await seen(teen)) assert.ok(![a1.id, a2.id].includes(x.userId));
    // Teens are only ever shown as within 2 km, even 5 m apart; adults get the fine band.
    for (const x of await seen(y1)) assert.equal(x.band, 'LT2000');
    assert.equal((await seen(a1))[0]!.band, 'LT250');
    const state = await api.request('GET', '/nearby', { token: y1.token });
    assert.equal(state.body.coarseOnly, true);
    assert.ok(!/"lat"|"lng"|latitude|longitude|accuracy|metres|meters/i.test(JSON.stringify(state.body)));
    assert.equal(await prisma.notification.count({ where: { userId: { in: [y1.id, y2.id, o1.id, o2.id] }, type: 'NEARBY' } }), 0, 'teens get no arrival alerts');
    assert.ok((await prisma.notification.count({ where: { userId: { in: [a1.id, a2.id] }, type: 'NEARBY' } })) > 0, 'adults still do');
  });

  test('unknown age and under-13s cannot use Nearby; the admin kill switch removes every teen at once', async () => {
    const unknown = await member('aun', null);
    const child = await member('ach', 12);
    assert.equal((await nearbyOn(unknown)).status, 403);
    assert.equal((await nearbyOn(child)).status, 403);
    const t1 = await member('ak1', 15);
    const t2 = await member('ak2', 14);
    await nearbyOn(t1);
    await nearbyOn(t2);
    await move(t1, at(0));
    await move(t2, at(10));
    assert.equal((await seen(t1)).length, 1);
    await prisma.platformSetting.create({ data: { key: 'nearby.config.v1', value: JSON.stringify({ minorPolicy: 'DISABLED' }) } });
    assert.deepEqual(await seen(t1), [], 'cards disappear immediately under the kill switch');
    await move(t2, at(12));
    assert.equal(await prisma.nearbyLocation.count({ where: { userId: t2.id } }), 0, 'their position is forgotten');
  });
});

describe('friend and connection requests', () => {
  test('adult↔minor, unknown↔minor and cross-band requests are refused on both routes; same band works', async () => {
    const adult = await member('fra', 25);
    const teen = await member('frt', 14);
    const teen2 = await member('frt2', 15);
    const older = await member('fro', 17);
    const unknown = await member('fru', null);
    for (const [from, to] of [[adult, teen], [teen, adult], [unknown, teen], [older, teen]] as const) {
      const r1 = await api.request('POST', '/social/friends', { token: from.token, body: { userId: to.id } });
      assert.equal(r1.status, 403, `social ${from.username}→${to.username}`);
      assert.equal(r1.body.error.message, "You can't send a request to this member.");
      const r2 = await api.request('POST', '/community/connections', { token: from.token, body: { userId: to.id } });
      assert.equal(r2.status, 403, `community ${from.username}→${to.username}`);
    }
    const ok = await api.request('POST', '/social/friends', { token: teen2.token, body: { userId: teen.id } });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const accepted = await api.request('POST', `/social/friends/${ok.body.id}/respond`, { token: teen.token, body: { accept: true } });
    assert.equal(accepted.status, 200);
    assert.equal((await api.request('POST', '/social/friends', { token: unknown.token, body: { userId: adult.id } })).status, 201, 'unknown age ↔ adult keeps today’s rules');
    // An old pending adult→minor request cannot be accepted; the row is left as it was.
    const old = await prisma.connection.create({ data: { requesterId: adult.id, addresseeId: older.id } });
    assert.equal((await api.request('POST', `/social/friends/${old.id}/respond`, { token: older.token, body: { accept: true } })).status, 403);
    assert.equal((await prisma.connection.findUniqueOrThrow({ where: { id: old.id } })).status, 'PENDING');
  });

  test('people search never shows minors to adults, or other bands to teens', async () => {
    const adult = await member('psa', 28);
    const teen = await member('pst', 13);
    const teenSame = await member('pss', 15);
    const older = await member('pso', 16);
    for (const route of ['/social/players', '/community/members']) {
      const byAdult = await api.request('GET', `${route}?q=${teen.username}`, { token: adult.token });
      assert.equal(byAdult.status, 200);
      const items = (Array.isArray(byAdult.body) ? byAdult.body : byAdult.body.items) as { id: string }[];
      assert.ok(!items.some((i) => i.id === teen.id), `${route}: adult cannot find a minor`);
      const byTeen = await api.request('GET', `${route}?q=${stamp}`, { token: teenSame.token });
      const teenItems = (Array.isArray(byTeen.body) ? byTeen.body : byTeen.body.items) as { id: string }[];
      assert.ok(!teenItems.some((i) => i.id === adult.id || i.id === older.id), `${route}: teen sees only their band`);
    }
    const rel = await api.request('GET', `/social/relationship/${teen.id}`, { token: adult.token });
    assert.equal(rel.body.canMessage, false);
    assert.equal(rel.body.canConnect, false);
  });
});

describe('existing adult–minor friendships are preserved, private contact is closed', () => {
  test('records stay; DMs become read-only; no new chat; no location; counts unchanged', async () => {
    const adult = await member('pfa', 35);
    const teen = await member('pft', 16);
    const { connection, conversation } = await legacyFriendship(adult, teen);
    // Both share an approximate location and allow friends to see the distance.
    await prisma.user.updateMany({ where: { id: { in: [adult.id, teen.id] } }, data: { friendLocation: true, approxLat: BASE.lat, approxLng: BASE.lng, approxLocatedAt: new Date() } });
    const counts = async () => ({
      connections: await prisma.connection.count({ where: { id: connection.id } }),
      conversations: await prisma.conversation.count({ where: { id: conversation.id } }),
      messages: await prisma.message.count({ where: { conversationId: conversation.id } }),
      users: await prisma.user.count({ where: { id: { in: [adult.id, teen.id] } } }),
    });
    const before = await counts();

    const friends = await api.request('GET', '/social/friends', { token: adult.token });
    const row = friends.body.friends.find((f: { member: { id: string } }) => f.member.id === teen.id);
    assert.ok(row, 'the friendship is still listed');
    assert.equal(row.distance, null, 'no location sharing between them');

    const start = await api.request('POST', '/messages/start', { token: adult.token, body: { userId: teen.id } });
    assert.equal(start.status, 200);
    assert.equal(start.body.readOnly, true);
    const view = await api.request('GET', `/messages/${conversation.id}`, { token: teen.token });
    assert.equal(view.status, 200);
    assert.equal(view.body.canSend, false);
    assert.equal(view.body.ageRestricted, true);
    assert.ok(view.body.items.some((m: { body: string }) => m.body === 'Hi from before'), 'history is readable');
    for (const who of [adult, teen]) {
      const send = await api.request('POST', `/messages/${conversation.id}/messages`, { token: who.token, body: { body: 'new message' } });
      assert.equal(send.status, 403);
    }
    const first = await prisma.message.findFirstOrThrow({ where: { conversationId: conversation.id } });
    assert.equal((await api.request('POST', `/messages/${conversation.id}/messages/${first.id}/react`, { token: teen.token, body: { emoji: '👍' } })).status, 403);

    // Same-band friends keep messaging as before.
    const t2 = await member('pfs', 17);
    const fr = await api.request('POST', '/social/friends', { token: t2.token, body: { userId: teen.id } });
    const acc = await api.request('POST', `/social/friends/${fr.body.id}/respond`, { token: teen.token, body: { accept: true } });
    assert.ok(acc.body.conversationId);
    assert.equal((await api.request('POST', `/messages/${acc.body.conversationId}/messages`, { token: t2.token, body: { body: 'hey' } })).status, 201);

    assert.deepEqual(await counts(), before, 'no row was deleted or added');
    assert.equal((await prisma.connection.findUniqueOrThrow({ where: { id: connection.id } })).status, 'ACCEPTED');
  });

  test('unknown age cannot start a chat with a minor', async () => {
    const unknown = await member('umu', null);
    const teen = await member('umt', 15);
    await prisma.follow.createMany({ data: [{ followerId: unknown.id, followingId: teen.id }, { followerId: teen.id, followingId: unknown.id }] });
    const r = await api.request('POST', '/messages/start', { token: unknown.token, body: { userId: teen.id } });
    assert.equal(r.status, 403);
  });
});

describe('group spaces stay open to all ages', () => {
  test('an adult and a teen in the same community group can both post in its chat', async () => {
    const adult = await member('gsa', 40);
    const teen = await member('gst', 14);
    const created = await api.request('POST', '/community/groups', {
      token: adult.token,
      body: { kind: 'COMMUNITY', name: `Mixed Age Football ${stamp}`, description: 'Football for everyone in the neighbourhood, all ages.', country: 'Tanzania', city: 'Dar es Salaam', contactName: 'Owner Person', contactPhone: '+255700000998' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const joined = await api.request('POST', `/community/groups/${created.body.slug}/join`, { token: teen.token, body: {} });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
    const teenPost = await api.request('POST', `/experience-chats/${joined.body.chatId}/messages`, { token: teen.token, body: { body: 'Training on Saturday?' } });
    assert.equal(teenPost.status, 201, JSON.stringify(teenPost.body));
    const adultPost = await api.request('POST', `/experience-chats/${joined.body.chatId}/messages`, { token: adult.token, body: { body: 'Yes, 9am at the field.' } });
    assert.equal(adultPost.status, 201, JSON.stringify(adultPost.body));
  });

  test('gaming friend invitations only go to friends the inviter may talk to privately', async () => {
    const adult = await member('gia', 22);
    const adultFriend = await member('gib', 24);
    const teenFriend = await member('gic', 16);
    await prisma.connection.createMany({
      data: [
        { requesterId: adult.id, addresseeId: adultFriend.id, status: 'ACCEPTED' },
        { requesterId: adult.id, addresseeId: teenFriend.id, status: 'ACCEPTED' },
      ],
    });
    const r = await api.request('POST', '/gaming/invites', { token: adult.token, body: { kind: 'FRIENDS', game: 'EA FC 26', platform: 'PlayStation', slotsNeeded: 2 } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const recipients = await prisma.gameInviteRecipient.findMany({ where: { inviteId: r.body.id }, select: { userId: true } });
    assert.deepEqual(recipients.map((x) => x.userId), [adultFriend.id]);
    const onlyTeen = await api.request('POST', '/gaming/invites', { token: adult.token, body: { kind: 'FRIENDS', game: 'EA FC 26', platform: 'PlayStation', slotsNeeded: 1, friendIds: [teenFriend.id] } });
    assert.equal(onlyTeen.status, 400);
  });
});
