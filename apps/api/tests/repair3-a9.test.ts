/**
 * Repair 3, A-9: "A member can unsend a reported private message and erase the
 * evidence." Also group-chat and trip-group messages, which the author can
 * delete outright. A sealed (encrypted) copy of the reported message is now
 * kept with the report; only the audited reported-message screen opens it.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, prisma } from './helpers';
import { openAccessDesk, roleNamed, uniq, type Desk } from './acDesk';
import { detailsWithEvidence, readEvidence, readableDetails, type MessageEvidence } from '../src/services/reports';

let d: Desk;
const T = uniq().replace(/\W/g, '').slice(-8);
type Who = { token: string; id: string };
let reporter: Who, author: Who, moderator: Who, reviewsOnly: Who, support: Who;
let dmId: string, groupChatId: string, tripChatId: string;
const REASON = 'Checking the reported message for the safety review.';
const opened = (r: { body: any }) => (r.body?.messages ?? []).find((m: any) => m.reported);

/** Every place an ordinary report reader, a log or a notice could carry the text. */
async function nowhereElse(secret: string) {
  const reports = await prisma.report.findMany({ where: { details: { contains: secret } } });
  assert.equal(reports.length, 0, 'the report row holds no plain copy');
  for (const [path, perms] of [['/cc/moderation/queue', null], ['/cc/reports?status=all', null], [`/cc/people/members/${author.id}`, null]] as const) {
    const r = await d.api.request('GET', path, { token: d.owner });
    assert.equal(r.status, 200, `${path} ${r.status}`);
    const text = JSON.stringify(r.body);
    assert.ok(!text.includes(secret), `${path} shows the reported text`);
    assert.ok(!text.includes('[evidence:'), `${path} shows the sealed copy`);
    void perms;
  }
  assert.equal(await prisma.notification.count({ where: { OR: [{ body: { contains: secret } }, { title: { contains: secret } }], userId: { not: reporter.id } } }), 0, 'no notification carries it');
  assert.equal(await prisma.auditLog.count({ where: { OR: [{ summary: { contains: secret } }, { before: { contains: secret } }, { after: { contains: secret } }] } }), 0, 'no audit entry carries it');
}

describe('Repair 3 · A-9 reported messages keep their evidence', () => {
  before(async () => {
    d = await openAccessDesk();
    reporter = await d.api.register(`zr3erep${T}`);
    author = await d.api.register(`zr3eaut${T}`);
    for (const u of [reporter, author]) await prisma.user.update({ where: { id: u.id }, data: { dateOfBirth: new Date('1990-01-01') } });
    moderator = await d.staffWith(`zr3emod${T}`, roleNamed('Moderator').permissions);
    reviewsOnly = await d.staffWith(`zr3erev${T}`, ['reviews.*']);
    support = await d.staffWith(`zr3esup${T}`, roleNamed('Customer Support').permissions);
    dmId = (await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Direct', requestStatus: 'ACCEPTED', members: { create: [{ userId: reporter.id }, { userId: author.id }] } } as never })).id;
    const comm = await prisma.community.create({ data: { slug: `zr3ec${T}`.toLowerCase(), name: `R3 A9 community ${T}`, kind: 'COMMUNITY', status: 'PUBLISHED', accessType: 'FREE', createdById: author.id } as never });
    for (const u of [author, reporter]) await prisma.communityMember.create({ data: { communityId: comm.id, userId: u.id, role: 'MEMBER', status: 'ACTIVE' } });
    groupChatId = (await prisma.conversation.create({ data: { subjectType: 'COMMUNITY', subjectId: comm.id, title: comm.name, members: { create: [{ userId: author.id }, { userId: reporter.id }] } } as never })).id;
    const michaelId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.michael } })).id;
    tripChatId = (await prisma.conversation.findFirstOrThrow({ where: { members: { some: { userId: michaelId } }, tripDateId: { not: null } } })).id;
  });
  after(async () => { await d.api.close(); });

  test('private message: unsent after the report, the team still sees what was reported', async () => {
    const secret = `dm threat ${T}`;
    const sent = await d.api.request('POST', `/messages/${dmId}/messages`, { token: author.token, body: { kind: 'TEXT', body: secret } });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const id = sent.body?.id ?? sent.body?.message?.id;
    assert.equal((await d.api.request('POST', `/messages/${dmId}/report`, { token: reporter.token, body: { messageId: id, reason: 'Harassment' } })).status, 201);
    assert.equal((await d.api.request('DELETE', `/messages/${dmId}/messages/${id}?for=everyone`, { token: author.token })).status, 200);
    const report = await prisma.report.findFirstOrThrow({ where: { targetId: id } });
    const open = await d.api.request('POST', `/cc/messages/reports/${report.id}/open`, { token: d.owner, body: { reason: REASON } });
    assert.equal(open.status, 200, JSON.stringify(open.body));
    const row = opened(open);
    assert.equal(row?.body, '[unsent by the author]', 'the live message still shows as unsent');
    assert.equal(row?.kept?.body, secret, 'the copy kept with the report shows what was reported');
    await nowhereElse(secret);
  });

  test('group chat: deleted by its author after the report, the copy still opens', async () => {
    const secret = `group threat ${T}`;
    const m = await prisma.message.create({ data: { conversationId: groupChatId, userId: author.id, body: secret } });
    assert.equal((await d.api.request('POST', `/experience-chats/${groupChatId}/messages/${m.id}/report`, { token: reporter.token, body: { reason: 'Harassment' } })).status, 201);
    assert.equal((await d.api.request('DELETE', `/experience-chats/${groupChatId}/messages/${m.id}`, { token: author.token })).status, 200);
    assert.equal(await prisma.message.count({ where: { id: m.id } }), 0, 'the message itself is gone');
    const report = await prisma.report.findFirstOrThrow({ where: { targetId: m.id } });
    const open = await d.api.request('POST', `/cc/messages/reports/${report.id}/open`, { token: d.owner, body: { reason: REASON } });
    assert.equal(open.status, 200, JSON.stringify(open.body));
    assert.equal(opened(open)?.kept?.body, secret);
    assert.equal(opened(open)?.authorId, author.id);
    await nowhereElse(secret);
  });

  test('trip group: deleted by its author after the report, the copy still opens', async () => {
    const secret = `trip threat ${T}`;
    const organiserId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.organizer } })).id;
    const m = await prisma.message.create({ data: { conversationId: tripChatId, userId: organiserId, body: secret } });
    const michael = await d.api.login(ACCOUNTS.michael);
    const organiser = await d.api.login(ACCOUNTS.organizer);
    assert.equal((await d.api.request('POST', `/conversations/${tripChatId}/messages/${m.id}/report`, { token: michael, body: { reason: 'Harassment' } })).status, 201);
    assert.equal((await d.api.request('DELETE', `/conversations/${tripChatId}/messages/${m.id}`, { token: organiser })).status, 200);
    const report = await prisma.report.findFirstOrThrow({ where: { targetId: m.id } });
    const open = await d.api.request('POST', `/cc/messages/reports/${report.id}/open`, { token: d.owner, body: { reason: REASON } });
    assert.equal(open.status, 200, JSON.stringify(open.body));
    assert.equal(opened(open)?.kept?.body, secret);
    assert.equal((await prisma.report.count({ where: { details: { contains: secret } } })), 0, 'no plain copy in the report row');
  });

  test('opening needs messages.view, a written reason, and leaves a sensitive audit entry', async () => {
    const secret = `perm check ${T}`;
    const m = await prisma.message.create({ data: { conversationId: groupChatId, userId: author.id, body: secret } });
    await d.api.request('POST', `/experience-chats/${groupChatId}/messages/${m.id}/report`, { token: reporter.token, body: { reason: 'Hate speech' } });
    const report = await prisma.report.findFirstOrThrow({ where: { targetId: m.id } });
    for (const who of [reviewsOnly, support]) {
      const r = await d.api.request('POST', `/cc/messages/reports/${report.id}/open`, { token: who.token, body: { reason: REASON } });
      assert.equal(r.status, 403, `${r.status} ${JSON.stringify(r.body)}`);
    }
    const short = await d.api.request('POST', `/cc/messages/reports/${report.id}/open`, { token: moderator.token, body: { reason: 'look' } });
    assert.ok(short.status === 400 || short.status === 422, `${short.status}`);
    const since = new Date();
    const ok = await d.api.request('POST', `/cc/messages/reports/${report.id}/open`, { token: moderator.token, body: { reason: REASON } });
    assert.equal(ok.status, 200);
    const entry = await prisma.auditLog.findFirst({ where: { entityType: 'private_messages', entityId: report.id, createdAt: { gte: since } } });
    assert.ok(entry?.sensitive, 'sensitive audit entry');
    assert.ok(entry!.summary.includes(REASON));
    assert.ok(!entry!.summary.includes(secret));
  });

  test('text a member types to look like a sealed copy never opens, and ordinary details still read', () => {
    const forged = 'please look [evidence:v1:AAAA:BBBB:CCCC]';
    assert.equal(readEvidence(forged), null);
    const sealed = detailsWithEvidence('Conversation x', { messageId: 'm', conversationId: 'c', authorId: 'a', kind: 'TEXT', body: 'hello', attachments: [], sentAt: new Date().toISOString(), keptAt: new Date().toISOString() } satisfies MessageEvidence);
    assert.equal(readableDetails(sealed), 'Conversation x');
    assert.equal(readEvidence(sealed)?.body, 'hello');
    assert.ok(!sealed.includes('hello'), 'the copy is encrypted');
  });
});
