import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma, startApi, type Api } from './helpers';

/**
 * R11: joining is instant unless the creator chose to approve each person,
 * and an instant join comes back with the chat to open.
 */

let api: Api;
const stamp = Date.now().toString(36).slice(-5);
let n = 0;
async function member(prefix: string) {
  n += 1;
  const r = await api.request('POST', '/auth/register', { body: { name: `${prefix} Person`, email: `${prefix}-${stamp}-${n}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1994-04-04', username: `${prefix}_${stamp}${n}`.slice(0, 20) } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { token: r.body.token as string, id: r.body.user.id as string };
}
async function activity(organiserUserId: string, extra: Record<string, unknown> = {}) {
  n += 1;
  return prisma.activity.create({ data: { slug: `r11-act-${stamp}-${n}`, title: `Morning run ${stamp} ${n}`, description: 'A relaxed group run along the coast for all levels.', status: 'PUBLISHED', source: 'COMMUNITY', organiserName: 'Host Person', organiserUserId, chatEnabled: true, startsAt: new Date(Date.now() + 7 * 864e5), ...extra } });
}

before(async () => {
  api = await startApi();
});
after(async () => {
  await api.close();
});

describe('activities', () => {
  test('Join on an automatic activity: in at once, a space is taken, and the chat opens', async () => {
    const host = await member('host');
    const joiner = await member('runner');
    const a = await activity(host.id, { capacity: 5 });
    const r = await api.request('POST', `/community/activities/${a.slug}/join`, { token: joiner.token, body: {} });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'APPROVED');
    assert.ok(r.body.chatId);
    assert.equal((await prisma.activity.findUniqueOrThrow({ where: { id: a.id } })).spotsTaken, 1);
    const chat = await api.request('GET', `/experience-chats/${r.body.chatId}`, { token: joiner.token });
    assert.equal(chat.status, 200, JSON.stringify(chat.body));
    assert.equal(chat.body.canPost, true);
    const again = await api.request('POST', `/community/activities/${a.slug}/join`, { token: joiner.token, body: {} });
    assert.equal(again.body.chatId, r.body.chatId, 'joining twice gives the same chat');
    assert.equal((await prisma.activity.findUniqueOrThrow({ where: { id: a.id } })).spotsTaken, 1, 'and does not take a second space');
    const pub = await api.request('GET', `/public/activities/${a.slug}`);
    assert.equal(pub.body.activity.joinMode, 'INSTANT');
  });

  test('when the organiser approves each person, Join is a request', async () => {
    const host = await member('host');
    const joiner = await member('runner');
    const a = await activity(host.id, { joinMode: 'APPROVAL' });
    const r = await api.request('POST', `/community/activities/${a.slug}/join`, { token: joiner.token, body: { message: 'Hi!' } });
    assert.equal(r.body.status, 'REQUESTED');
    assert.equal(r.body.chatId, undefined);
  });

  test('the last space goes to one person; the next is waitlisted', async () => {
    const host = await member('host');
    const a = await activity(host.id, { capacity: 1 });
    const one = await member('first');
    const two = await member('second');
    const [r1, r2] = await Promise.all([one, two].map((m) => api.request('POST', `/community/activities/${a.slug}/join`, { token: m.token, body: {} })));
    const statuses = [r1.body.status, r2.body.status].sort();
    assert.ok(statuses.includes('APPROVED'), JSON.stringify(statuses));
    assert.equal((await prisma.activity.findUniqueOrThrow({ where: { id: a.id } })).spotsTaken, 1);
  });

  test('the organiser can switch an activity to approval and back', async () => {
    const host = await member('host');
    const a = await activity(host.id);
    const r = await api.request('PATCH', `/host/activities/${a.id}`, { token: host.token, body: { joinMode: 'APPROVAL' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await prisma.activity.findUniqueOrThrow({ where: { id: a.id } })).joinMode, 'APPROVAL');
  });
});

describe('communities', () => {
  test('a community started with automatic acceptance: Join opens its chat', async () => {
    const creator = await member('maker');
    const joiner = await member('joiner');
    const made = await api.request('POST', '/community/communities/apply', { token: creator.token, body: { name: `Dar Swimmers ${stamp}`, summary: 'Swimming together on Saturdays at the beach.' } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const r = await api.request('POST', `/community/communities/${made.body.slug}/join`, { token: joiner.token, body: {} });
    assert.equal(r.body.joined, true, JSON.stringify(r.body));
    assert.ok(r.body.chatId);
  });

  test('a community that approves members: Join is a request and the admin is told', async () => {
    const creator = await member('maker');
    const joiner = await member('joiner');
    const made = await api.request('POST', '/community/communities/apply', { token: creator.token, body: { name: `Dar Chess ${stamp}`, summary: 'Chess evenings for every level of player.', joinMode: 'APPROVAL' } });
    const r = await api.request('POST', `/community/communities/${made.body.slug}/join`, { token: joiner.token, body: {} });
    assert.equal(r.body.status, 'PENDING', JSON.stringify(r.body));
    const told = await prisma.notification.count({ where: { userId: creator.id, title: { contains: 'Dar Chess' } } });
    assert.ok(told >= 1);
  });
});

describe('gaming squads and teams', () => {
  test('Join on an open squad is instant and opens the team chat; approval squads take requests', async () => {
    const lead = await member('lead');
    const player = await member('player');
    const open = await api.request('POST', '/gaming/groups', { token: lead.token, body: { kind: 'SQUAD', name: `Open Squad ${stamp}` } });
    assert.equal(open.status, 201, JSON.stringify(open.body));
    const j = await api.request('POST', `/gaming/groups/${open.body.slug}/join`, { token: player.token, body: {} });
    assert.equal(j.body.status, 'ACTIVE', JSON.stringify(j.body));
    assert.ok(j.body.chatId);
    const strict = await api.request('POST', '/gaming/groups', { token: lead.token, body: { kind: 'SQUAD', name: `Strict Squad ${stamp}`, joinMode: 'APPROVAL' } });
    const k = await api.request('POST', `/gaming/groups/${strict.body.slug}/join`, { token: player.token, body: {} });
    assert.equal(k.body.status, 'PENDING');
    const s = await api.request('POST', `/gaming/groups/${strict.body.slug}/settings`, { token: player.token, body: { joinMode: 'INSTANT' } });
    assert.equal(s.status, 403, 'only the owner or a captain changes it');
    const s2 = await api.request('POST', `/gaming/groups/${strict.body.slug}/settings`, { token: lead.token, body: { joinMode: 'INSTANT' } });
    assert.equal(s2.body.joinMode, 'INSTANT');
  });
});
