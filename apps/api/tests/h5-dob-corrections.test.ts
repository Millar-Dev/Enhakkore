import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ageGroup } from '@enhakkore/shared';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * H-5 (security audit 2026-12-14): members could change their date of birth at
 * will and so switch age category. Now a member adds it once; afterwards only a
 * reviewed correction request can change it, and an approved change of
 * category applies the consequences and a 14-day discovery pause
 * (docs/nearby/AGE_SAFETY_POLICY.md).
 */
let api: Api;
let admin: string;
const stamp = Date.now().toString(36);
let counter = 0;

function dobFor(age: number, daysPast = 40) {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear() - age, d.getUTCMonth(), d.getUTCDate()) - daysPast * 86400_000);
}
const day = (age: number) => dobFor(age).toISOString().slice(0, 10);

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
  await prisma.user.update({ where: { id }, data: { dateOfBirth: age === null ? null : dobFor(age), profileVisibility: 'MEMBERS' } });
  return { token: r.body.token as string, id, username };
}

/** A team member holding exactly these permissions. */
async function staff(prefix: string, permissions: string[]): Promise<M> {
  const m = await member(prefix, 35);
  counter += 1;
  const role = await prisma.adminRole.create({ data: { name: `h5-${prefix}-${stamp}-${counter}`, permissions: JSON.stringify(permissions) } });
  await prisma.user.update({ where: { id: m.id }, data: { role: 'STAFF', adminRoleId: role.id } });
  return m;
}

const ask = (m: M, dateOfBirth: string, reason = 'I typed the wrong year when I signed up.') =>
  api.request('POST', '/me/date-of-birth/correction', { token: m.token, body: { dateOfBirth, reason } });
const nearbyOn = (m: M) => api.request('PUT', '/nearby/settings', { token: m.token, body: { consent: true, status: 'ACTIVE', radiusM: 2000 } });
const finds = async (viewer: M, target: M) => {
  const r = await api.request('GET', `/social/players?q=${encodeURIComponent(target.username)}`, { token: viewer.token });
  return { status: r.status, code: r.body?.error?.code as string | undefined, found: r.status === 200 && (r.body.items as { id: string }[]).some((i) => i.id === target.id) };
};
const dobOf = async (m: M) => (await prisma.user.findUniqueOrThrow({ where: { id: m.id } })).dateOfBirth;

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
});
after(async () => {
  await api.close();
});

describe('members: first date of birth, then locked', () => {
  test('a member without a date of birth sets it once; a different one afterwards is refused', async () => {
    const m = await member('h5a', null);
    const first = await api.request('PATCH', '/me', { token: m.token, body: { dateOfBirth: day(22) } });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal((await dobOf(m))?.toISOString().slice(0, 10), day(22));
    const status = await api.request('GET', '/me/date-of-birth', { token: m.token });
    assert.equal(status.body.locked, true);
    assert.equal(status.body.request, null);
    const again = await api.request('PATCH', '/me', { token: m.token, body: { dateOfBirth: day(14) } });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'dob_locked');
    assert.equal(ageGroup(await dobOf(m)), 'SIXTEEN_PLUS');
    // Same date: accepted and ignored (clients may resend the whole profile).
    assert.equal((await api.request('PATCH', '/me', { token: m.token, body: { dateOfBirth: day(22), bio: 'hello' } })).status, 200);
  });

  test('a correction request needs a saved date, a real different date and a reason', async () => {
    const none = await member('h5b', null);
    assert.equal((await ask(none, day(20))).status, 400, 'no date yet: add it instead');
    const m = await member('h5c', 25);
    assert.equal((await ask(m, (await dobOf(m))!.toISOString().slice(0, 10))).status, 400, 'same date');
    assert.equal((await ask(m, day(10))).status, 400, 'under the minimum age');
    assert.equal((await ask(m, '2999-01-01')).status, 400, 'future');
    assert.equal((await ask(m, day(26), 'short')).status, 422, 'reason too short');
    assert.equal(await prisma.dobCorrectionRequest.count({ where: { userId: m.id } }), 0);
  });
});

describe('a change of category is never applied directly', () => {
  test('an adult asking for an under-16 date: a request is created, the date is unchanged, they still cannot find minors', async () => {
    const adult = await member('h5d', 30);
    const minor = await member('h5e', 14);
    const otherAdult = await member('h5f', 28);
    const r = await ask(adult, day(14));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'PENDING');
    assert.equal(ageGroup(await dobOf(adult)), 'SIXTEEN_PLUS');
    assert.equal((await finds(adult, minor)).found, false);
    assert.equal((await finds(adult, otherAdult)).found, true);
    // Round 48: a cross-category request gets the same 404 as a missing member (no age oracle).
    assert.equal((await api.request('POST', '/social/friends', { token: adult.token, body: { userId: minor.id } })).status, 404);
    const status = await api.request('GET', '/me/date-of-birth', { token: adult.token });
    assert.equal(status.body.request.status, 'PENDING');
    assert.equal(status.body.ageCategory, 'SIXTEEN_PLUS');
    // The audit records the request without the dates.
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: adult.id, summary: { startsWith: 'Date-of-birth correction requested' } } });
    assert.match(log.summary, /SIXTEEN_PLUS → UNDER16/);
    assert.ok(!log.summary.includes(day(14).slice(0, 4)));
  });

  test('a minor asking for a 16+ date: same — request only, still under 16, cannot find adults', async () => {
    const minor = await member('h5g', 14);
    const adult = await member('h5h', 30);
    const r = await ask(minor, day(20));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(ageGroup(await dobOf(minor)), 'UNDER16');
    assert.equal((await finds(minor, adult)).found, false);
  });

  test('only one pending request at a time, and at most three a year', async () => {
    const m = await member('h5i', 30);
    assert.equal((await ask(m, day(31))).status, 201);
    const second = await ask(m, day(32));
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'correction_limit');
    // Two decided requests plus the pending one reach the yearly limit.
    await prisma.dobCorrectionRequest.updateMany({ where: { userId: m.id }, data: { status: 'REJECTED' } });
    await prisma.dobCorrectionRequest.create({ data: { userId: m.id, currentDob: (await dobOf(m))!, requestedDob: dobFor(33), reason: 'old one', status: 'REJECTED' } });
    assert.equal((await ask(m, day(31))).status, 201);
    await prisma.dobCorrectionRequest.updateMany({ where: { userId: m.id }, data: { status: 'REJECTED' } });
    const fourth = await ask(m, day(31));
    assert.equal(fourth.status, 409);
    assert.equal(fourth.body.error.code, 'correction_limit');
  });
});

describe('staff review', () => {
  test('members and staff without the permission are refused; nobody reviews their own request', async () => {
    const m = await member('h5j', 30);
    const req = await ask(m, day(31));
    const id = req.body.id as string;
    assert.equal((await api.request('GET', '/cc/age-reviews', { token: m.token })).status, 403, 'a member');
    assert.equal((await api.request('POST', `/cc/age-reviews/${id}/approve`, { token: m.token, body: {} })).status, 403, 'a member, own request');

    const noPerm = await staff('h5k', ['members.view', 'members.edit']);
    assert.equal((await api.request('GET', '/cc/age-reviews', { token: noPerm.token })).status, 403);
    assert.equal((await api.request('POST', `/cc/age-reviews/${id}/approve`, { token: noPerm.token, body: {} })).status, 403);
    assert.equal((await api.request('POST', `/cc/age-reviews/${id}/reject`, { token: noPerm.token, body: { note: 'no' } })).status, 403);

    const viewer = await staff('h5l', ['ages.view']);
    assert.equal((await api.request('GET', '/cc/age-reviews', { token: viewer.token })).status, 200);
    assert.equal((await api.request('POST', `/cc/age-reviews/${id}/approve`, { token: viewer.token, body: {} })).status, 403, 'view only');

    const reviewer = await staff('h5m', ['ages.*']);
    const own = await ask(reviewer, day(36));
    assert.equal(own.status, 201);
    const self = await api.request('POST', `/cc/age-reviews/${own.body.id}/approve`, { token: reviewer.token, body: {} });
    assert.equal(self.status, 403);
    assert.equal((await api.request('POST', `/cc/age-reviews/${own.body.id}/reject`, { token: reviewer.token, body: { note: 'mine' } })).status, 403);
    assert.equal((await prisma.dobCorrectionRequest.findUniqueOrThrow({ where: { id: own.body.id } })).status, 'PENDING');
    assert.equal(ageGroup(await dobOf(m)), 'SIXTEEN_PLUS');
    assert.equal((await dobOf(m))?.toISOString().slice(0, 10), dobFor(30).toISOString().slice(0, 10), 'nothing applied');

    // The queue shows the dates to the reviewer, and flags their own request.
    const list = await api.request('GET', '/cc/age-reviews', { token: reviewer.token });
    const row = list.body.items.find((i: { id: string }) => i.id === own.body.id);
    assert.equal(row.own, true);
    assert.equal(list.body.canDecide, true);
  });

  test('rejecting keeps the date, needs a note, and is final', async () => {
    const m = await member('h5n', 30);
    const reviewer = await staff('h5o', ['ages.edit', 'ages.view']);
    const req = await ask(m, day(14));
    assert.equal((await api.request('POST', `/cc/age-reviews/${req.body.id}/reject`, { token: reviewer.token, body: {} })).status, 422);
    const r = await api.request('POST', `/cc/age-reviews/${req.body.id}/reject`, { token: reviewer.token, body: { note: 'Please send proof of age to support.' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(ageGroup(await dobOf(m)), 'SIXTEEN_PLUS');
    const row = await prisma.dobCorrectionRequest.findUniqueOrThrow({ where: { id: req.body.id } });
    assert.equal(row.status, 'REJECTED');
    assert.equal(row.reviewerId, reviewer.id);
    assert.ok(row.reviewedAt);
    assert.equal((await api.request('POST', `/cc/age-reviews/${req.body.id}/approve`, { token: reviewer.token, body: {} })).status, 409);
    assert.equal((await api.request('GET', '/me/date-of-birth', { token: m.token })).body.request.note, 'Please send proof of age to support.');
  });

  test('approving a change of category applies it with every consequence and a 14-day pause', async () => {
    const a = await member('h5p', 30);
    const reviewer = await staff('h5q', ['ages.edit', 'ages.view']);
    const adultFriendReq = await member('h5r', 28); // sent a request to a
    const adultTarget = await member('h5s', 27); // a sent a request to them
    const adultDm = await member('h5t', 26); // a sent them a message request
    const adultFriend = await member('h5u', 25); // an existing friendship and chat
    const minorTarget = await member('h5v', 14); // same category as a after the change
    const minorPeer = await member('h5w', 15);

    assert.equal((await nearbyOn(a)).status, 200);
    await api.request('POST', '/nearby/location', { token: a.token, body: { lat: -6.79, lng: 39.2, accuracy: 15 } });
    assert.equal(await prisma.nearbyLocation.count({ where: { userId: a.id } }), 1);
    const c1 = await prisma.connection.create({ data: { requesterId: adultFriendReq.id, addresseeId: a.id } });
    const c2 = await prisma.connection.create({ data: { requesterId: a.id, addresseeId: adultTarget.id } });
    // A pending request with a member who will be in the same category after the change is kept.
    const c3 = await prisma.connection.create({ data: { requesterId: minorTarget.id, addresseeId: a.id } });
    const dmReq = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Private conversation', directKey: [a.id, adultDm.id].sort().join(':'), requestStatus: 'PENDING', requestedById: a.id, members: { create: [{ userId: a.id }, { userId: adultDm.id }] } } });
    await prisma.connection.create({ data: { requesterId: a.id, addresseeId: adultFriend.id, status: 'ACCEPTED', respondedAt: new Date() } });
    const chat = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Private conversation', directKey: [a.id, adultFriend.id].sort().join(':'), requestStatus: 'ACCEPTED', requestedById: a.id, members: { create: [{ userId: a.id }, { userId: adultFriend.id }] } } });
    await prisma.message.create({ data: { conversationId: chat.id, userId: a.id, body: 'Hi from before', kind: 'TEXT' } });

    const req = await ask(a, day(14));
    const r = await api.request('POST', `/cc/age-reviews/${req.body.id}/approve`, { token: reviewer.token, body: { note: 'Checked with a parent.' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.categoryChanged, true);
    assert.equal(r.body.ageCategory, 'UNDER16');

    const user = await prisma.user.findUniqueOrThrow({ where: { id: a.id } });
    assert.equal(user.dateOfBirth?.toISOString().slice(0, 10), day(14));
    assert.equal(user.profileVisibility, 'HIDDEN', 'under-16 profiles are hidden');
    assert.equal(user.nearbyGaming, false);
    assert.ok(user.ageCategoryChangedAt);
    const pref = await prisma.nearbyPreference.findUniqueOrThrow({ where: { userId: a.id } });
    assert.equal(pref.status, 'OFF');
    assert.equal(pref.consentVersion, null, 'consent withdrawn');
    assert.equal(pref.consentAt, null);
    assert.equal(await prisma.nearbyLocation.count({ where: { userId: a.id } }), 0, 'position deleted');
    assert.equal(await prisma.connection.count({ where: { id: { in: [c1.id, c2.id] } } }), 0, 'cross-category requests cancelled');
    assert.equal(await prisma.connection.count({ where: { id: c3.id } }), 1, 'same-category request kept');
    assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: dmReq.id } })).requestStatus, 'DECLINED');
    // The existing cross-category chat is kept but read-only.
    assert.equal(await prisma.message.count({ where: { conversationId: chat.id } }), 1);
    const send = await api.request('POST', `/messages/${chat.id}/messages`, { token: adultFriend.token, body: { body: 'still there?' } });
    assert.equal(send.status, 403);
    assert.equal((await prisma.dobCorrectionRequest.findUniqueOrThrow({ where: { id: req.body.id } })).status, 'APPROVED');

    // The pause: no discovery, no Nearby, no new friend requests either way, and not findable.
    const own = await finds(a, minorPeer);
    assert.equal(own.status, 403);
    assert.equal(own.code, 'age_cooldown');
    assert.equal((await api.request('GET', '/community/members', { token: a.token })).status, 403);
    const near = await nearbyOn(a);
    assert.equal(near.status, 403);
    assert.match(near.body.error.message, /paused/);
    const fr = await api.request('POST', '/social/friends', { token: a.token, body: { userId: minorPeer.id } });
    assert.equal(fr.status, 403);
    assert.equal(fr.body.error.code, 'age_cooldown');
    // The other member's pause is never revealed: the same 404 as a missing member (round 48).
    assert.equal((await api.request('POST', '/social/friends', { token: minorPeer.token, body: { userId: a.id } })).status, 404);
    assert.equal((await api.request('PUT', '/social/me', { token: a.token, body: { nearbyGaming: true } })).body.error?.code, 'age_cooldown');
    assert.equal((await api.request('GET', '/gaming/nearby?tab=players', { token: a.token })).body.needs, 'age_cooldown');
    await prisma.user.update({ where: { id: a.id }, data: { profileVisibility: 'MEMBERS' } });
    assert.equal((await finds(minorPeer, a)).found, false, 'not findable by the new category during the pause');
    const me = await api.request('GET', '/me/date-of-birth', { token: a.token });
    assert.ok(me.body.discoveryPausedUntil);

    // After 14 days everything opens again, in the new category only.
    await prisma.user.update({ where: { id: a.id }, data: { ageCategoryChangedAt: new Date(Date.now() - 15 * 86_400_000) } });
    assert.equal((await finds(minorPeer, a)).found, true);
    assert.equal((await finds(a, minorPeer)).found, true);
    assert.equal((await finds(a, adultTarget)).found, false);
    assert.equal((await api.request('POST', '/social/friends', { token: a.token, body: { userId: minorPeer.id } })).status < 300, true);

    // Audited, never with the dates.
    const logs = await prisma.auditLog.findMany({ where: { OR: [{ entityId: a.id }, { entityId: req.body.id }] }, select: { summary: true, sensitive: true } });
    const applied = logs.find((l) => l.summary.startsWith('Date of birth correction approved'));
    assert.ok(applied, JSON.stringify(logs));
    assert.match(applied.summary, /SIXTEEN_PLUS → UNDER16/);
    for (const l of logs) assert.ok(!l.summary.includes(day(14)) && !l.summary.includes(day(30)), l.summary);
    // Staff see the category change count.
    const rows = await api.request('GET', `/cc/nearby/accounts?q=${encodeURIComponent(a.username)}`, { token: admin });
    assert.equal(rows.body.items.find((x: { id: string }) => x.id === a.id).categoryChanges, 1);
  });

  test('approving a correction within the same category changes only the date (no pause)', async () => {
    const m = await member('h5x', 30);
    const reviewer = await staff('h5y', ['ages.edit']);
    assert.equal((await nearbyOn(m)).status, 200);
    const req = await ask(m, day(31));
    const r = await api.request('POST', `/cc/age-reviews/${req.body.id}/approve`, { token: reviewer.token, body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.categoryChanged, false);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: m.id } });
    assert.equal(user.dateOfBirth?.toISOString().slice(0, 10), day(31));
    assert.equal(user.ageCategoryChangedAt, null);
    assert.equal((await prisma.nearbyPreference.findUniqueOrThrow({ where: { userId: m.id } })).status, 'ACTIVE');
  });

  test('a request made stale by an owner correction cannot be approved; the owner path applies the pause too', async () => {
    const m = await member('h5z', 15);
    const reviewer = await staff('h5za', ['ages.edit']);
    const req = await ask(m, day(20));
    const owner = await api.request('PUT', `/cc/members/${m.id}/date-of-birth`, { token: admin, body: { dateOfBirth: day(17), reason: 'Checked an ID document' } });
    assert.equal(owner.status, 200, JSON.stringify(owner.body));
    const user = await prisma.user.findUniqueOrThrow({ where: { id: m.id } });
    assert.equal(ageGroup(user.dateOfBirth), 'SIXTEEN_PLUS');
    assert.ok(user.ageCategoryChangedAt, 'owner corrections across categories also start the pause');
    const stale = await api.request('POST', `/cc/age-reviews/${req.body.id}/approve`, { token: reviewer.token, body: {} });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'stale_request');
    assert.equal((await prisma.dobCorrectionRequest.findUniqueOrThrow({ where: { id: req.body.id } })).status, 'PENDING');
  });
});
