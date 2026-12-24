/**
 * Repair 3, D-3: "An emoji at the wrong position loses notifications, stories
 * and safety reports." Text people write was cut with .slice(), which can split
 * an emoji; PostgreSQL refuses the broken text and the save failed.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, prisma } from './helpers';
import { openAccessDesk, uniq, type Desk } from './acDesk';

let d: Desk;
const T = uniq().replace(/\W/g, '').slice(-8);
type Who = { token: string; id: string };
let reporter: Who, author: Who;
let dmId: string, groupChatId: string, commChatId: string;

describe('Repair 3 · D-3 emoji at the cut point', () => {
  before(async () => {
    d = await openAccessDesk();
    reporter = await d.api.register(`zr3drep${T}`);
    author = await d.api.register(`zr3daut${T}`);
    for (const u of [reporter, author]) await prisma.user.update({ where: { id: u.id }, data: { dateOfBirth: new Date('1990-01-01') } });
    dmId = (await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Direct', requestStatus: 'ACCEPTED', members: { create: [{ userId: reporter.id }, { userId: author.id }] } } as never })).id;
    const comm = await prisma.community.create({ data: { slug: `zr3dc${T}`.toLowerCase(), name: `R3 D3 community ${T}`, kind: 'COMMUNITY', status: 'PUBLISHED', accessType: 'FREE', createdById: author.id } as never });
    for (const u of [author, reporter]) await prisma.communityMember.create({ data: { communityId: comm.id, userId: u.id, role: 'MEMBER', status: 'ACTIVE' } });
    groupChatId = (await prisma.conversation.create({ data: { subjectType: 'COMMUNITY', subjectId: comm.id, title: comm.name, members: { create: [{ userId: author.id }, { userId: reporter.id }] } } as never })).id;
    // Michael's Mikumi trip group (conversations router) from the sample data.
    const michaelId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.michael } })).id;
    commChatId = (await prisma.conversation.findFirstOrThrow({ where: { members: { some: { userId: michaelId } }, tripDateId: { not: null } } })).id;
  });
  after(async () => { await d.api.close(); });

  for (const char of ['😀', '👨‍👩‍👧‍👦', '🇹🇿', '👍🏾']) {
    test(`a group-chat message with ${char} at character 300 can be reported`, async () => {
      const m = await prisma.message.create({ data: { conversationId: groupChatId, userId: author.id, body: `${'a'.repeat(299)}${char} tail ${T}` } });
      const r = await d.api.request('POST', `/experience-chats/${groupChatId}/messages/${m.id}/report`, { token: reporter.token, body: { reason: 'Harassment' } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(await prisma.report.count({ where: { targetId: m.id } }), 1);
    });
  }

  test('a message in a trip group with an emoji at character 300 can be reported', async () => {
    const organiserId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.organizer } })).id;
    const m = await prisma.message.create({ data: { conversationId: commChatId, userId: organiserId, body: `${'a'.repeat(299)}😀 tail ${T}` } });
    const michael = await d.api.login(ACCOUNTS.michael);
    const r = await d.api.request('POST', `/conversations/${commChatId}/messages/${m.id}/report`, { token: michael, body: { reason: 'Harassment' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(await prisma.report.count({ where: { targetId: m.id } }), 1);
  });

  test('a story with an emoji at character 220 is posted', async () => {
    const r = await d.api.request('POST', '/community/stories', { token: reporter.token, body: { title: `Story ${T}`, body: `${'b'.repeat(219)}😀 rest of the story ${T} long enough` } });
    assert.ok(r.status === 201 || r.status === 200, `${r.status} ${JSON.stringify(r.body)}`);
  });

  test('a private message with an emoji at character 120 still notifies the other member', async () => {
    const before = await prisma.notification.count({ where: { userId: reporter.id } });
    const r = await d.api.request('POST', `/messages/${dmId}/messages`, { token: author.token, body: { kind: 'TEXT', body: `${'c'.repeat(119)}🇹🇿 more ${T}` } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    let after = before;
    for (let i = 0; i < 20 && after === before; i++) { await new Promise((res) => setTimeout(res, 50)); after = await prisma.notification.count({ where: { userId: reporter.id } }); }
    assert.equal(after, before + 1, 'the notification was saved');
    const n = await prisma.notification.findFirstOrThrow({ where: { userId: reporter.id }, orderBy: { createdAt: 'desc' } });
    assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(n.body), 'no half emoji in the notice');
  });
});
