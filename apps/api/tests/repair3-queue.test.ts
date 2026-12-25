/**
 * Repair 3 correction 1: the review queue shows urgent open reports first, then the rest, oldest first within
 * each, a page at a time, so every open report can be reached. Before this, it listed only the 60 oldest open
 * reports: an urgent report made after those 60 did not appear at all.
 *
 * Setup: 70 ordinary open reports dated 1989 (older than anything else), then 3 urgent ones dated 1990
 * (harassment, hate or violence, and a report about a member under 18). On the old code the 60 oldest are all
 * ordinary, so none of the urgent ones is listed.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from './helpers';
import { openAccessDesk, roleNamed, uniq, type Desk } from './acDesk';
/** Open reports per page (REPORT_PAGE in routes/cc/moderation.ts); written here so the file also loads on the old code. */
const REPORT_PAGE = 60;

let d: Desk;
const T = uniq().replace(/\W/g, '').slice(-8).toLowerCase();
type Who = { token: string; id: string };
let viewer: Who, support: Who, partner: Who, member: Who, minor: Who;
const ordinary: string[] = [];
const urgent: string[] = [];
const places: string[] = [];

const at = (year: number, minute: number) => new Date(Date.UTC(year, 0, 1, 0, minute));
const queue = (who: string | Who, page?: number | string) =>
  d.api.request('GET', `/cc/moderation/queue${page === undefined ? '' : `?reportPage=${page}`}`, { token: typeof who === 'string' ? who : who.token });

/** Every page of the queue, in order. */
async function allPages(who: string | Who) {
  const first = await queue(who);
  assert.equal(first.status, 200);
  const pages = [first.body];
  for (let p = 2; p <= first.body.reportPaging.pages; p++) {
    const next = await queue(who, p);
    assert.equal(next.status, 200);
    assert.equal(next.body.reportPaging.page, p);
    pages.push(next.body);
  }
  return pages;
}

describe('Repair 3 correction 1 · urgent-first review queue with pages', () => {
  before(async () => {
    d = await openAccessDesk();
    viewer = await d.staffWith(`zr3qview${T}`, ['reviews.view']);
    support = await d.staffWith(`zr3qsup${T}`, roleNamed('Customer Support').permissions);
    partner = await d.withRole(`zr3qpar${T}`, roleNamed('Business Partner').permissions, 'OWN');
    member = await d.api.register(`zr3qmem${T}`);
    minor = await d.api.register(`zr3qmin${T}`);
    await prisma.user.update({ where: { id: minor.id }, data: { dateOfBirth: new Date(Date.now() - 15 * 365.25 * 86_400_000) } });
    const reporter = await d.api.register(`zr3qrep${T}`);
    await prisma.user.update({ where: { id: reporter.id }, data: { dateOfBirth: new Date('1990-01-01') } });
    for (let i = 0; i < 70; i++) {
      const place = await prisma.place.create({ data: { slug: `zr3q-${i}-${uniq()}`.toLowerCase(), name: `R3 queue place ${i} ${T}`, status: 'PUBLISHED', latitude: -3.3, longitude: 36.6 } });
      places.push(place.id);
      const r = await prisma.report.create({ data: { reporterId: reporter.id, targetType: 'PLACE', targetId: place.id, reason: 'Spam or scam', createdAt: at(1989, i) } });
      ordinary.push(r.id);
    }
    // Urgent: by reason (harassment, hate) and by age (a report about a member under 18, for an ordinary reason).
    const u1 = await prisma.report.create({ data: { reporterId: reporter.id, targetType: 'PLACE', targetId: places[0]!, reason: 'Harassment or bullying', createdAt: at(1990, 2) } });
    const u2 = await prisma.report.create({ data: { reporterId: reporter.id, targetType: 'USER', targetId: minor.id, reason: 'Spam or scam', createdAt: at(1990, 1) } });
    const u3 = await prisma.report.create({ data: { reporterId: reporter.id, targetType: 'PLACE', targetId: places[1]!, reason: 'Hate speech', createdAt: at(1990, 3) } });
    urgent.push(u2.id, u1.id, u3.id); // oldest first
  });
  after(async () => {
    // Test data only (a throwaway database): close what this file opened so later files see the queue as before.
    await prisma.report.updateMany({ where: { id: { in: [...ordinary, ...urgent] }, status: { in: ['OPEN', 'REVIEWING'] } }, data: { status: 'DISMISSED', resolution: 'test cleanup' } });
    await d.api.close();
  });

  test('urgent reports made after the first 60 are on the first page, first, oldest first', async () => {
    const q = await queue(d.owner);
    assert.equal(q.status, 200);
    const ids = (q.body.reports as any[]).map((r) => r.id);
    assert.deepEqual(ids.slice(0, 3), urgent, 'the three urgent reports open the first page, oldest first');
    for (const r of (q.body.reports as any[]).slice(0, 3)) assert.equal(r.urgent, true);
    assert.equal((q.body.reports as any[]).find((r) => r.id === ordinary[0]).urgent, false);
    assert.ok(q.body.reportPaging.total >= 73);
    assert.equal(q.body.counts.reports, q.body.reportPaging.total, 'the Reports count is every open report, not one page');
    assert.equal(q.body.reportPaging.pageSize, REPORT_PAGE);
  });

  test('every open report is on exactly one page; urgent before ordinary, oldest first within each', async () => {
    const pages = await allPages(d.owner);
    const rows = pages.flatMap((p) => p.reports as any[]);
    const open = await prisma.report.findMany({ where: { status: { in: ['OPEN', 'REVIEWING'] } }, select: { id: true } });
    assert.equal(pages[0].reportPaging.pages, Math.max(1, Math.ceil(open.length / REPORT_PAGE)));
    assert.equal(rows.length, open.length, 'nothing missing, nothing twice');
    assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
    for (const o of open) assert.ok(rows.some((r) => r.id === o.id), `open report ${o.id} is reachable`);
    for (const id of [...ordinary, ...urgent]) assert.ok(rows.some((r) => r.id === id));
    const firstOrdinary = rows.findIndex((r) => !r.urgent);
    assert.ok(rows.slice(firstOrdinary).every((r) => !r.urgent), 'no urgent report after an ordinary one');
    for (const block of [rows.slice(0, firstOrdinary), rows.slice(firstOrdinary)])
      for (let i = 1; i < block.length; i++) assert.ok(new Date(block[i - 1].createdAt) <= new Date(block[i].createdAt), 'oldest first');
    assert.equal(pages[0].reportPaging.urgent, rows.filter((r) => r.urgent).length);
  });

  test('page numbers out of range land on the first or last page', async () => {
    const last = (await queue(d.owner)).body.reportPaging.pages;
    for (const [asked, page] of [['0', 1], ['-3', 1], ['abc', 1], ['999', last]] as const) {
      const q = await queue(d.owner, asked);
      assert.equal(q.status, 200);
      assert.equal(q.body.reportPaging.page, page, `reportPage=${asked}`);
    }
  });

  test('pages show nothing more to anyone: no reports without reviews.view, no reporter name without reviews.edit, no sealed copy', async () => {
    for (const who of [support]) {
      for (const page of [undefined, 2, 5]) {
        const q = await queue(who, page);
        assert.equal(q.status, 200);
        assert.deepEqual(q.body.reports, []);
        assert.equal(q.body.reportPaging.total, 0);
        assert.equal(q.body.counts.reports, 0);
      }
    }
    for (const who of [partner, member]) for (const page of [undefined, 2]) assert.equal((await queue(who, page)).status, 403);
    for (const page of await allPages(viewer)) {
      assert.ok((page.reports as any[]).every((r) => r.reporter === null), 'no reporter name for reviews.view only');
      assert.ok(!JSON.stringify(page).includes('[evidence:'), 'no sealed copy');
    }
    for (const page of await allPages(d.owner)) assert.ok(!JSON.stringify(page).includes('[evidence:'));
  });

  test('actions work from any page: close, hide a place, and the report leaves the queue once', async () => {
    const pages = await allPages(d.owner);
    assert.ok(pages.length >= 2, 'more than one page');
    const later = pages[1].reports as any[];
    const toClose = later.find((r) => ordinary.includes(r.id));
    const toHide = later.find((r) => ordinary.includes(r.id) && r.id !== toClose.id);
    assert.ok(toClose && toHide, 'reports of this file on page 2');
    assert.equal(toHide.target.canHide, true);
    assert.ok(toHide.target.url, 'the link to the item is kept on page 2');
    const before = pages[0].reportPaging.total;

    const closed = await d.api.request('POST', `/cc/moderation/reports/${toClose.id}`, { token: d.owner, body: { status: 'RESOLVED', note: 'Checked from page 2' } });
    assert.equal(closed.status, 200);
    assert.equal((await d.api.request('POST', `/cc/moderation/reports/${toClose.id}`, { token: d.owner, body: { status: 'RESOLVED', note: 'Again' } })).status, 409);
    const hidden = await d.api.request('POST', `/cc/moderation/reports/${toHide.id}/content`, { token: d.owner, body: { action: 'hide', note: 'Hidden from page 2' } });
    assert.equal(hidden.status, 200);
    assert.equal((await prisma.place.findUniqueOrThrow({ where: { id: toHide.targetId } })).status, 'ARCHIVED', 'hidden (stored as archived)');

    const after = await allPages(d.owner);
    const rows = after.flatMap((p) => p.reports as any[]);
    assert.equal(after[0].reportPaging.total, before - 1);
    assert.ok(!rows.some((r) => r.id === toClose.id), 'the closed report is gone from every page');
    assert.equal(rows.find((r) => r.id === toHide.id)?.target.canRestore, true, 'hidden, still open, can be put back');
    const history = await d.api.request('GET', '/cc/moderation/history', { token: d.owner });
    assert.equal(history.status, 200);
    assert.ok(JSON.stringify(history.body).includes(toClose.id) || (await prisma.auditLog.count({ where: { entityId: toClose.id } })) > 0, 'the decision is kept in the history');
  });
});
