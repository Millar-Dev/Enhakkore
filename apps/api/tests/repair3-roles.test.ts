/**
 * Repair 3 role matrix: what each role can do with safety reports, checked against the real routes.
 *
 * Roles: Owner, General Admin, Customer Support, Finance Manager, Travel Manager, Moderator,
 * Community Manager, Gaming Manager, a partner (Business Partner, own listings only), an ordinary member,
 * a custom role (reviews.view only) and a combined role (Customer Support plus a second role holding
 * reviews.act_on_reports and messages.view).
 *
 * For each: open the review queue, see the reports in it, see who reported, get the new-report alert,
 * close a report, hide the reported place, suspend the member a report is about, open a reported private
 * message (with a reason), remove it and suspend its author, and change the messaging settings.
 * Every role gets its own reports, so one role's action never changes what the next one sees.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from './helpers';
import { openAccessDesk, roleNamed, uniq, type Desk } from './acDesk';

let d: Desk;
const T = uniq().replace(/\W/g, '').slice(-8).toLowerCase();
type Who = { token: string; id: string };
const REASON = 'Confirmed on review: repeated abuse towards other members.';

interface Row { queue: number; seesReports: boolean; named: boolean; alerted: boolean; close: number; hide: number; suspend: number; open: number; msgSuspend: number; settings: number }
/** What each role is expected to be able to do. 403 = refused by permission. */
const EXPECTED: Record<string, Row> = {
  'Owner':             { queue: 200, seesReports: true,  named: true,  alerted: true,  close: 200, hide: 200, suspend: 200, open: 200, msgSuspend: 200, settings: 200 },
  'General Admin':     { queue: 200, seesReports: true,  named: true,  alerted: true,  close: 200, hide: 200, suspend: 200, open: 403, msgSuspend: 403, settings: 403 },
  'Customer Support':  { queue: 200, seesReports: false, named: false, alerted: false, close: 403, hide: 403, suspend: 403, open: 403, msgSuspend: 403, settings: 403 },
  'Finance Manager':   { queue: 200, seesReports: false, named: false, alerted: false, close: 403, hide: 403, suspend: 403, open: 403, msgSuspend: 403, settings: 403 },
  'Travel Manager':    { queue: 200, seesReports: false, named: false, alerted: false, close: 403, hide: 403, suspend: 403, open: 403, msgSuspend: 403, settings: 403 },
  'Moderator':         { queue: 200, seesReports: true,  named: true,  alerted: true,  close: 200, hide: 403, suspend: 200, open: 200, msgSuspend: 200, settings: 403 },
  'Community Manager': { queue: 200, seesReports: true,  named: true,  alerted: true,  close: 200, hide: 403, suspend: 200, open: 403, msgSuspend: 403, settings: 403 },
  'Gaming Manager':    { queue: 200, seesReports: true,  named: true,  alerted: true,  close: 200, hide: 403, suspend: 403, open: 403, msgSuspend: 403, settings: 403 },
  'Business Partner':  { queue: 403, seesReports: false, named: false, alerted: false, close: 403, hide: 403, suspend: 403, open: 403, msgSuspend: 403, settings: 403 },
  'Member':            { queue: 403, seesReports: false, named: false, alerted: false, close: 403, hide: 403, suspend: 403, open: 403, msgSuspend: 403, settings: 403 },
  'Custom (reviews.view)': { queue: 200, seesReports: true, named: false, alerted: true, close: 403, hide: 403, suspend: 403, open: 403, msgSuspend: 403, settings: 403 },
  'Combined (Support + act on reports)': { queue: 200, seesReports: false, named: false, alerted: false, close: 403, hide: 403, suspend: 403, open: 200, msgSuspend: 200, settings: 403 },
};

async function who(role: string): Promise<Who> {
  const tag = `zr3r${role.replace(/\W/g, '').slice(0, 10).toLowerCase()}${T}`;
  switch (role) {
    case 'Owner': {
      const owner = await prisma.user.findFirstOrThrow({ where: { email: 'admin@enhakkore.com' } });
      return { token: d.owner as unknown as string, id: owner.id };
    }
    case 'Member': return d.api.register(tag);
    case 'Custom (reviews.view)': return d.staffWith(tag, ['reviews.view']);
    case 'Combined (Support + act on reports)': {
      const staff = await d.staffWith(tag, roleNamed('Customer Support').permissions);
      await d.addRole(staff.id, ['reviews.act_on_reports', 'messages.view']);
      return staff;
    }
    case 'Business Partner': return d.withRole(tag, roleNamed('Business Partner').permissions, 'OWN');
    default: return d.staffWith(tag, roleNamed(role).permissions);
  }
}

const adult = async (tag: string) => {
  const m = await d.api.register(`${tag}${T}`);
  await prisma.user.update({ where: { id: m.id }, data: { dateOfBirth: new Date('1990-01-01') } });
  return m;
};

/** Fresh reports for one role: a place, a member, a private message. */
async function reports(i: number) {
  const reporter = await adult(`zr3rrep${i}`);
  const subject = await adult(`zr3rsub${i}`);
  const author = await adult(`zr3raut${i}`);
  const place = await prisma.place.create({ data: { slug: `zr3r-place-${i}-${uniq()}`.toLowerCase(), name: `R3 roles place ${i}`, status: 'PUBLISHED', latitude: -3.3, longitude: 36.6 } });
  assert.equal((await d.api.request('POST', '/community/reports', { token: reporter.token, body: { targetType: 'PLACE', targetId: place.id, reason: 'Spam or scam' } })).status, 201);
  assert.equal((await d.api.request('POST', '/community/reports', { token: reporter.token, body: { targetType: 'USER', targetId: subject.id, reason: 'Harassment or abuse' } })).status, 201);
  const dm = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Direct', requestStatus: 'ACCEPTED', members: { create: [{ userId: author.id }, { userId: reporter.id }] } } as never });
  const message = await prisma.message.create({ data: { conversationId: dm.id, userId: author.id, body: `roles ${i} ${uniq()}` } });
  assert.equal((await d.api.request('POST', `/messages/${dm.id}/report`, { token: reporter.token, body: { messageId: message.id, reason: 'Spam' } })).status, 201);
  const placeReport = await prisma.report.findFirstOrThrow({ where: { targetType: 'PLACE', targetId: place.id } });
  const userReport = await prisma.report.findFirstOrThrow({ where: { targetType: 'USER', targetId: subject.id } });
  const msgReport = await prisma.report.findFirstOrThrow({ where: { targetId: message.id } });
  const reporterName = (await prisma.user.findUniqueOrThrow({ where: { id: reporter.id } })).name;
  return { placeReport, userReport, msgReport, author, reporterName };
}

const results: Record<string, Row> = {};

describe('Repair 3 · role matrix for safety reports', () => {
  before(async () => { d = await openAccessDesk(); });
  after(async () => {
    // Printed so the handover can show the table exactly as observed.
    console.log('ROLE MATRIX ' + JSON.stringify(results));
    await d.api.close();
  });

  Object.keys(EXPECTED).forEach((role, i) => {
    test(`${role}`, async () => {
      const me = await who(role);
      const r = await reports(i);
      const call = (method: string, path: string, body?: unknown) => d.api.request(method, path, { token: me.token, body });
      // The queue lists the 60 oldest open reports (unchanged from the accepted baseline). Earlier test files leave
      // open reports behind, so date this probe report early enough to be on the list whatever else is open.
      await prisma.report.update({ where: { id: r.placeReport.id }, data: { createdAt: new Date('2000-01-01T00:00:00Z') } });
      const queue = await call('GET', '/cc/moderation/queue');
      const mine = queue.status === 200 ? (queue.body.reports as any[]).find((x) => x.id === r.placeReport.id) : null;
      let alerted = 0;
      // Alerts go out one person at a time: wait for the fan-out to finish (count steady) before judging.
      for (let k = 0, last = -1, still = 0; k < 160 && still < 8; k++) {
        const all = await prisma.notification.count({ where: { dedupeKey: `report-new:${r.placeReport.id}` } });
        still = all > 0 && all === last ? still + 1 : 0; last = all;
        await new Promise((ok) => setTimeout(ok, 50));
      }
      alerted = await prisma.notification.count({ where: { userId: me.id, dedupeKey: `report-new:${r.placeReport.id}` } });
      const hide = await call('POST', `/cc/moderation/reports/${r.placeReport.id}/content`, { action: 'hide', note: 'Hidden while we check it.' });
      const close = await call('POST', `/cc/moderation/reports/${r.placeReport.id}`, { status: 'RESOLVED', note: 'Checked and handled.' });
      const suspend = await call('POST', `/cc/moderation/reports/${r.userReport.id}`, { status: 'RESOLVED', note: REASON, memberAction: 'suspend' });
      const open = await call('POST', `/cc/messages/reports/${r.msgReport.id}/open`, { reason: 'Checking the reported message for the report.' });
      const msgSuspend = await call('POST', `/cc/messages/reports/${r.msgReport.id}/resolve`, { status: 'RESOLVED', resolution: REASON, removeMessage: true, suspendUserId: r.author.id });
      const settings = await call('PUT', '/cc/messages/settings', { unsendMinutes: 15, pendingLimit: 3 });
      const row: Row = {
        queue: queue.status, seesReports: !!mine, named: !!mine?.reporter?.name && mine.reporter.name === r.reporterName, alerted: alerted > 0,
        close: close.status, hide: hide.status, suspend: suspend.status, open: open.status, msgSuspend: msgSuspend.status, settings: settings.status,
      };
      results[role] = row;
      assert.deepEqual(row, EXPECTED[role], `${role}: ${JSON.stringify({ hide: hide.body?.error, close: close.body?.error, suspend: suspend.body?.error, open: open.body?.error, msgSuspend: msgSuspend.body?.error })}`);
      // What actually happened matches the answers: a refused action changed nothing.
      const subject = await prisma.user.findUniqueOrThrow({ where: { id: r.userReport.targetId } });
      assert.equal(subject.status === 'SUSPENDED', row.suspend === 200, 'member suspended only when allowed');
      const author = await prisma.user.findUniqueOrThrow({ where: { id: r.author.id } });
      assert.equal(author.status === 'SUSPENDED', row.msgSuspend === 200, 'author suspended only when allowed');
      const place = await prisma.place.findUniqueOrThrow({ where: { id: r.placeReport.targetId } });
      assert.equal(place.status === 'ARCHIVED', row.hide === 200, 'place hidden only when allowed');
      // Opening a reported message is always written to the audit log, as sensitive.
      if (row.open === 200) assert.ok(await prisma.auditLog.findFirst({ where: { actorId: me.id, entityType: 'private_messages', entityId: r.msgReport.id, sensitive: true } }), 'opening audited');
    });
  });
});
