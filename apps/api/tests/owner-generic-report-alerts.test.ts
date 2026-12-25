/**
 * Final closure (owner item): staff alerts about a new report are generic. The reporter's own words (the
 * reason they typed) are never copied into the alert or its push, which can show on a lock screen. The
 * words stay in the report, for those who open it with the right permission.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, prisma } from './helpers';
import { openAccessDesk, roleNamed, type Desk } from './acDesk';
import { pushTestOutbox } from '../src/services/push';

const T = Date.now().toString(36);
let d: Desk;
let reporter: { token: string; id: string };
let author: { token: string; id: string };
let moderator: { token: string; id: string };
let dmId = '';
const WORDS = `he keeps sending me photos zzprivate${T}`;

async function alertsFor(reportId: string) {
  const key = `report-new:${reportId}`;
  let count = 0;
  for (let i = 0, still = 0; i < 160 && still < 8; i++) {
    await new Promise((r) => setTimeout(r, 50));
    const next = await prisma.notification.count({ where: { dedupeKey: key } });
    still = next > 0 && next === count ? still + 1 : 0;
    count = next;
  }
  return prisma.notification.findMany({ where: { dedupeKey: key } });
}

describe('report alerts carry no words from the reporter', () => {
  before(async () => {
    d = await openAccessDesk();
    reporter = await d.api.register(`zgrrep${T}`);
    author = await d.api.register(`zgraut${T}`);
    for (const u of [reporter, author]) await prisma.user.update({ where: { id: u.id }, data: { dateOfBirth: new Date('1990-01-01') } });
    moderator = await d.staffWith(`zgrmod${T}`, roleNamed('Moderator').permissions);
    dmId = (await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Direct', requestStatus: 'ACCEPTED', members: { create: [{ userId: reporter.id }, { userId: author.id }] } } as never })).id;
  });
  after(async () => { await d.api.close(); });

  test('a report about a member: the alert and its push say only that a report arrived', async () => {
    pushTestOutbox.length = 0;
    const r = await d.api.request('POST', '/community/reports', { token: reporter.token, body: { targetType: 'USER', targetId: author.id, reason: WORDS } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const report = await prisma.report.findFirstOrThrow({ where: { reporterId: reporter.id, targetId: author.id }, orderBy: { createdAt: 'desc' } });
    assert.equal(report.reason, WORDS, 'the words stay in the report');
    const alerts = await alertsFor(report.id);
    assert.ok(alerts.some((n) => n.userId === moderator.id), 'the Moderator is alerted');
    for (const n of alerts) {
      assert.equal(n.body, 'A member sent a report. Open it to review.');
      assert.ok(!`${n.title} ${n.body}`.includes(`zzprivate${T}`));
    }
    assert.ok(!JSON.stringify(pushTestOutbox).includes(`zzprivate${T}`), 'no push carries the words');
    // The Moderator still reads the words in the report itself.
    const list = await d.api.request('GET', '/cc/reports', { token: moderator.token });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.ok(JSON.stringify(list.body).includes(`zzprivate${T}`), 'the Moderator reads the words in the report');
  });

  test('a private-message report: same generic alert', async () => {
    const msg = await prisma.message.create({ data: { conversationId: dmId, userId: author.id, body: `dm ${T}` } });
    const r = await d.api.request('POST', `/messages/${dmId}/report`, { token: reporter.token, body: { messageId: msg.id, reason: WORDS } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const report = await prisma.report.findFirstOrThrow({ where: { targetId: msg.id }, orderBy: { createdAt: 'desc' } });
    const alerts = await alertsFor(report.id);
    assert.ok(alerts.length > 0);
    for (const n of alerts) assert.equal(n.body, 'A member sent a report. Open it to review.');
  });

  test('the Owner is alerted too', async () => {
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.admin } });
    const report = await prisma.report.findFirstOrThrow({ where: { reporterId: reporter.id }, orderBy: { createdAt: 'desc' } });
    const alerts = await prisma.notification.findMany({ where: { dedupeKey: `report-new:${report.id}`, userId: owner.id } });
    assert.equal(alerts.length, 1);
  });
});
