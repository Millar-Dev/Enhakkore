/**
 * Repair 3, A-2 (approved decision): one reminder a day at 09:00 East Africa
 * time (06:00 UTC) while reports have been open for more than a day.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, prisma } from './helpers';
import { openAccessDesk, roleNamed, uniq, type Desk } from './acDesk';
import { nextReportReminderDue, resetReportReminder, sendOpenReportReminder } from '../src/services/reportReminders';

let d: Desk;
const T = uniq().replace(/\W/g, '').slice(-8);
// A fixed future day, so earlier runs of the suite never collide with this one.
const DAY = Date.UTC(2031, 2, 14);
const at = (h: number, m = 0) => DAY + h * 3600_000 + m * 60_000;

describe('Repair 3 · A-2 daily open-report reminder', () => {
  let moderator: { id: string }, support: { id: string }, ownerId: string;
  before(async () => {
    d = await openAccessDesk();
    moderator = await d.staffWith(`zr3rmod${T}`, roleNamed('Moderator').permissions);
    support = await d.staffWith(`zr3rsup${T}`, roleNamed('Customer Support').permissions);
    ownerId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.admin } })).id;
    await prisma.report.create({ data: { reporterId: null, targetType: 'PLACE', targetId: `p${T}`, reason: 'Spam or scam', createdAt: new Date(DAY - 3 * 86_400_000) } });
  });
  after(async () => { await d.api.close(); });

  test('nothing before 09:00 East Africa time', async () => {
    resetReportReminder();
    assert.equal(await sendOpenReportReminder(at(5, 59)), 0);
  });

  test('at 09:00 the Owner and the Moderator hear how many are waiting; Customer Support does not', async () => {
    resetReportReminder();
    assert.ok((await sendOpenReportReminder(at(6, 0))) > 0);
    const key = 'report-reminder:2031-03-14';
    const rows = await prisma.notification.findMany({ where: { dedupeKey: key } });
    const to = new Set(rows.map((n) => n.userId));
    assert.ok(to.has(ownerId) && to.has(moderator.id));
    assert.ok(!to.has(support.id));
    for (const n of rows) {
      assert.equal(n.type, 'SYSTEM_ALERT');
      assert.equal(n.title, 'Reports waiting for review');
      assert.match(n.body, /^\d+ reports? (has|have) been open for more than a day\.$/);
    }
  });

  test('once a day: a second run, a restart, or 21:00 UTC (midnight in East Africa) sends nothing new', async () => {
    const before = await prisma.notification.count({ where: { dedupeKey: { startsWith: 'report-reminder:' } } });
    assert.equal(await sendOpenReportReminder(at(7)), 0);
    resetReportReminder(); // as after a restart: the per-person key still holds
    await sendOpenReportReminder(at(10));
    assert.equal(await sendOpenReportReminder(at(22)), 0);
    assert.equal(await prisma.notification.count({ where: { dedupeKey: { startsWith: 'report-reminder:' } } }), before);
  });

  test('the scheduler is told the next 09:00, so the database sleeps in between', async () => {
    resetReportReminder();
    assert.equal((await nextReportReminderDue(at(3)))?.toISOString(), new Date(at(6)).toISOString());
    await sendOpenReportReminder(at(6, 5));
    assert.equal((await nextReportReminderDue(at(6, 6)))?.toISOString(), new Date(at(30)).toISOString());
  });
});
