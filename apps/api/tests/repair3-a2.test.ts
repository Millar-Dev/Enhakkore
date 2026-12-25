/**
 * Repair 3, A-2: "New safety reports alert nobody." Reports about people,
 * private messages, group chats and places were saved, and no one on the team
 * was told. Now the people who can act on them hear at once (bell and phone),
 * the Owner always does, and harassment, hate or violence, or a member under
 * 18, makes the alert urgent.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, prisma } from './helpers';
import { openAccessDesk, roleNamed, uniq, type Desk } from './acDesk';

let d: Desk;
const T = uniq().replace(/\W/g, '').slice(-8);
type Who = { token: string; id: string };
let reporter: Who, kid: Who, author: Who, moderator: Who, support: Who, finance: Who, reviewsOnly: Who, partner: Who;
let ownerId: string, dmId: string, groupChatId: string, placeId: string;

async function alertsFor(reportId: string, wait = true) {
  // Alerts go out one person at a time, so with many team accounts the fan-out takes a while: wait until the
  // count stops growing (or 8 seconds) before judging who was, and who was not, told.
  const key = `report-new:${reportId}`;
  let count = await prisma.notification.count({ where: { dedupeKey: key } });
  for (let i = 0, still = 0; wait && i < 160 && still < 8; i++) {
    await new Promise((r) => setTimeout(r, 50));
    const next = await prisma.notification.count({ where: { dedupeKey: key } });
    still = next > 0 && next === count ? still + 1 : 0;
    count = next;
  }
  return prisma.notification.findMany({ where: { dedupeKey: key } });
}
const latestReport = (where: object) => prisma.report.findFirstOrThrow({ where, orderBy: { createdAt: 'desc' } });

describe('Repair 3 · A-2 staff hear about new reports', () => {
  before(async () => {
    d = await openAccessDesk();
    reporter = await d.api.register(`zr3arep${T}`);
    kid = await d.api.register(`zr3akid${T}`);
    author = await d.api.register(`zr3aaut${T}`);
    for (const u of [reporter, author]) await prisma.user.update({ where: { id: u.id }, data: { dateOfBirth: new Date('1990-01-01') } });
    await prisma.user.update({ where: { id: kid.id }, data: { dateOfBirth: new Date(Date.now() - 15 * 365.25 * 86_400_000) } });
    moderator = await d.staffWith(`zr3amod${T}`, roleNamed('Moderator').permissions);
    support = await d.staffWith(`zr3asup${T}`, roleNamed('Customer Support').permissions);
    finance = await d.staffWith(`zr3afin${T}`, roleNamed('Finance Manager').permissions);
    reviewsOnly = await d.staffWith(`zr3arev${T}`, ['reviews.*']);
    partner = await d.withRole(`zr3apar${T}`, ['reviews.*', 'messages.view', 'places.*'], 'OWN');
    ownerId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.admin } })).id;
    dmId = (await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Direct', requestStatus: 'ACCEPTED', members: { create: [{ userId: reporter.id }, { userId: author.id }] } } as never })).id;
    const comm = await prisma.community.create({ data: { slug: `zr3ac${T}`.toLowerCase(), name: `R3 A2 community ${T}`, kind: 'COMMUNITY', status: 'PUBLISHED', accessType: 'FREE', createdById: author.id } as never });
    for (const u of [author, reporter]) await prisma.communityMember.create({ data: { communityId: comm.id, userId: u.id, role: 'MEMBER', status: 'ACTIVE' } });
    groupChatId = (await prisma.conversation.create({ data: { subjectType: 'COMMUNITY', subjectId: comm.id, title: comm.name, members: { create: [{ userId: author.id }, { userId: reporter.id }] } } as never })).id;
    placeId = (await prisma.place.create({ data: { slug: `zr3ap${T}`.toLowerCase(), name: `R3 A2 place ${T}`, status: 'PUBLISHED' } })).id;
  });
  after(async () => { await d.api.close(); });

  test('a report about a member reaches the Moderator and the Owner, and nobody without the right', async () => {
    const r = await d.api.request('POST', '/community/reports', { token: reporter.token, body: { targetType: 'USER', targetId: author.id, reason: 'Fake account', details: `secret detail ${T}` } });
    assert.equal(r.status, 201);
    const report = await latestReport({ reporterId: reporter.id, targetId: author.id });
    const alerts = await alertsFor(report.id);
    const to = new Set(alerts.map((n) => n.userId));
    assert.ok(to.has(moderator.id), 'Moderator');
    assert.ok(to.has(ownerId), 'Owner');
    assert.ok(to.has(reviewsOnly.id), 'reviews right');
    for (const [label, who] of [['Customer Support', support], ['Finance Manager', finance], ['partner (own-listing rights)', partner], ['reporter', reporter], ['reported member', author]] as const) assert.ok(!to.has(who.id), `${label} must not be alerted`);
    for (const n of alerts) {
      assert.equal(n.type, 'SYSTEM_ALERT');
      assert.match(n.title, /^New report about a member$/);
      const text = `${n.title} ${n.body}`;
      for (const secret of [`secret detail ${T}`, `zr3arep${T}`, reporter.id]) assert.ok(!text.includes(secret), `the alert carries ${secret}`);
    }
  });

  test('a private-message report reaches those who can open it (messages.view) and the Owner', async () => {
    const msg = await prisma.message.create({ data: { conversationId: dmId, userId: author.id, body: `dm words ${T}` } });
    assert.equal((await d.api.request('POST', `/messages/${dmId}/report`, { token: reporter.token, body: { messageId: msg.id, reason: 'Spam or scam' } })).status, 201);
    const report = await latestReport({ targetId: msg.id });
    const alerts = await alertsFor(report.id);
    const to = new Set(alerts.map((n) => n.userId));
    assert.ok(to.has(moderator.id) && to.has(ownerId));
    assert.ok(!to.has(reviewsOnly.id), 'reviews alone cannot open private messages, so no alert');
    assert.ok(!to.has(support.id) && !to.has(partner.id));
    for (const n of alerts) assert.ok(!`${n.title} ${n.body}`.includes(`dm words ${T}`));
    assert.equal(alerts[0]!.title, 'New report about a private message');
  });

  test('harassment, hate or violence make it urgent', async () => {
    for (const reason of ['Harassment', 'Hate or violence', 'Threats of violence']) {
      const m = await prisma.message.create({ data: { conversationId: groupChatId, userId: author.id, body: `group words ${reason} ${T}` } });
      assert.equal((await d.api.request('POST', `/experience-chats/${groupChatId}/messages/${m.id}/report`, { token: reporter.token, body: { reason } })).status, 201);
      const alerts = await alertsFor((await latestReport({ targetId: m.id })).id);
      assert.ok(alerts.length > 0, reason);
      for (const n of alerts) assert.equal(n.title, 'Urgent report about a chat message', reason);
    }
  });

  test('a member under 18 makes it urgent, as reporter or as the member reported', async () => {
    assert.equal((await d.api.request('POST', '/community/reports', { token: kid.token, body: { targetType: 'PLACE', targetId: placeId, reason: 'Spam or scam' } })).status, 201);
    const byKid = await alertsFor((await latestReport({ reporterId: kid.id })).id);
    assert.ok(byKid.length > 0 && byKid.every((n) => n.title === 'Urgent report about a place'));
    assert.equal((await d.api.request('POST', '/community/reports', { token: reporter.token, body: { targetType: 'USER', targetId: kid.id, reason: 'Spam or scam' } })).status, 201);
    const aboutKid = await alertsFor((await latestReport({ reporterId: reporter.id, targetId: kid.id })).id);
    assert.ok(aboutKid.length > 0 && aboutKid.every((n) => n.title === 'Urgent report about a member'));
    for (const n of [...byKid, ...aboutKid]) assert.ok(!/under 18|age|1[0-7]/i.test(`${n.title} ${n.body}`.replace('Spam or scam', '')), 'the alert does not state an age');
    // An adult, ordinary reason: not urgent.
    assert.equal((await d.api.request('POST', '/community/reports', { token: reporter.token, body: { targetType: 'PLACE', targetId: placeId, reason: 'Wrong or misleading information' } })).status, 201);
    const plain = await alertsFor((await latestReport({ reporterId: reporter.id, targetId: placeId })).id);
    assert.ok(plain.length > 0 && plain.every((n) => n.title === 'New report about a place'));
  });

  test('trip-group reports alert too; one alert per person per report', async () => {
    const michael = await d.api.login(ACCOUNTS.michael);
    const michaelId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.michael } })).id;
    const organiserId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.organizer } })).id;
    const trip = await prisma.conversation.findFirstOrThrow({ where: { members: { some: { userId: michaelId } }, tripDateId: { not: null } } });
    const m = await prisma.message.create({ data: { conversationId: trip.id, userId: organiserId, body: `trip words ${T}` } });
    assert.equal((await d.api.request('POST', `/conversations/${trip.id}/messages/${m.id}/report`, { token: michael, body: { reason: 'Harassment' } })).status, 201);
    const alerts = await alertsFor((await latestReport({ targetId: m.id })).id);
    const counts = new Map<string, number>();
    for (const n of alerts) counts.set(n.userId, (counts.get(n.userId) ?? 0) + 1);
    assert.ok(counts.get(ownerId) === 1 && counts.get(moderator.id) === 1, JSON.stringify([...counts]));
  });
});
