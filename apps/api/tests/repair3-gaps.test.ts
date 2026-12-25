/**
 * Repair 3, approved extra gaps (decision 7):
 *  1. the older /cc/reports list shows no email; the reporter is named only to those who can act;
 *  2. a closed report is not reopened or overwritten without a new note, and its outcome is kept;
 *  3. a reported item must exist (and a chat message must be in a chat the reporter is in, with its copy kept);
 *  4. one open report per member per item, also when sent at the same moment.
 * (5, group-chat evidence kept like A-9, is covered by repair3-a9.test.ts.)
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from './helpers';
import { openAccessDesk, uniq, type Desk } from './acDesk';
import { readEvidence } from '../src/services/reports';

let d: Desk;
const T = uniq().replace(/\W/g, '').slice(-8).toLowerCase();
type Who = { token: string; id: string };
let reporter: Who, other: Who, viewer: Who, editor: Who;

const place = () => prisma.place.create({ data: { slug: `zr3k-place-${uniq()}`.toLowerCase(), name: `R3 gaps place ${T}`, status: 'PUBLISHED', latitude: -3.3, longitude: 36.6 } });
const file = (who: Who, body: Record<string, unknown>) => d.api.request('POST', '/community/reports', { token: who.token, body: { reason: 'Spam or scam', ...body } });

describe('Repair 3 · extra gaps in the report lifecycle', () => {
  before(async () => {
    d = await openAccessDesk();
    reporter = await d.api.register(`zr3krep${T}`);
    other = await d.api.register(`zr3koth${T}`);
    viewer = await d.staffWith(`zr3kview${T}`, ['reviews.view']);
    editor = await d.staffWith(`zr3kedit${T}`, ['reviews.view', 'reviews.edit']);
  });
  after(async () => { await d.api.close(); });

  test('1 · no email in the older list; the reporter is named only to those who can act', async () => {
    const p = await place();
    assert.equal((await file(reporter, { targetType: 'PLACE', targetId: p.id })).status, 201);
    const email = (await prisma.user.findUniqueOrThrow({ where: { id: reporter.id } })).email;
    for (const [who, named] of [[d.owner, true], [editor.token, true], [viewer.token, false]] as const) {
      const list = await d.api.request('GET', '/cc/reports?status=all', { token: who });
      assert.equal(list.status, 200);
      assert.ok(!JSON.stringify(list.body).includes(email), 'no reporter email');
      const row = (list.body as any[]).find((r) => r.targetId === p.id);
      assert.equal(!!row?.reporter?.name, named, `reporter named: ${named}`);
      if (!named) assert.equal(row?.reporterId ?? null, null, 'no reporter id either');
      const queue = await d.api.request('GET', '/cc/moderation/queue', { token: who });
      const q = (queue.body.reports as any[]).find((r) => r.targetId === p.id);
      assert.equal(!!q?.reporter, named, `queue reporter named: ${named}`);
    }
  });

  test('2 · a closed report keeps its outcome; reopening or changing it needs a note, added under it', async () => {
    const p = await place();
    await file(reporter, { targetType: 'PLACE', targetId: p.id });
    const r = await prisma.report.findFirstOrThrow({ where: { targetId: p.id } });
    assert.equal((await d.api.request('POST', `/cc/reports/${r.id}`, { token: d.owner, body: { status: 'RESOLVED', resolution: 'Listing corrected.' } })).status, 200);
    const reopen = await d.api.request('POST', `/cc/reports/${r.id}`, { token: d.owner, body: { status: 'OPEN', resolution: '' } });
    assert.equal(reopen.status, 422, 'no silent reopening');
    const overwrite = await d.api.request('POST', `/cc/reports/${r.id}`, { token: d.owner, body: { status: 'RESOLVED' } });
    assert.equal(overwrite.status, 422, 'no silent overwrite');
    let row = await prisma.report.findUniqueOrThrow({ where: { id: r.id } });
    assert.equal(row.status, 'RESOLVED');
    assert.equal(row.resolution, 'Listing corrected.');
    const withNote = await d.api.request('POST', `/cc/reports/${r.id}`, { token: d.owner, body: { status: 'OPEN', resolution: 'The problem came back.' } });
    assert.equal(withNote.status, 200, JSON.stringify(withNote.body));
    row = await prisma.report.findUniqueOrThrow({ where: { id: r.id } });
    assert.equal(row.status, 'OPEN');
    assert.ok(row.resolution?.startsWith('Listing corrected.'), 'the earlier outcome is kept');
    assert.match(row.resolution ?? '', /RESOLVED → OPEN\] The problem came back\.$/);
    const log = await prisma.auditLog.findFirst({ where: { entityType: 'reports', entityId: r.id, summary: { contains: 'closed report changed' } } });
    assert.ok(log, 'audited');
  });

  test('3 · the reported item must exist; a chat message only from inside its chat, with a sealed copy', async () => {
    assert.equal((await file(reporter, { targetType: 'PLACE', targetId: 'no-such-place-id' })).status, 404);
    assert.equal((await file(reporter, { targetType: 'USER', targetId: 'no-such-member-id' })).status, 404);
    assert.equal((await file(reporter, { targetType: 'USER', targetId: reporter.id })).status, 400, 'not yourself');
    const chat = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Direct', requestStatus: 'ACCEPTED', members: { create: [{ userId: other.id }, { userId: viewer.id }] } } as never });
    const secret = `outside chat ${T}`;
    const m = await prisma.message.create({ data: { conversationId: chat.id, userId: other.id, body: secret } });
    assert.equal((await file(reporter, { targetType: 'MESSAGE', targetId: m.id })).status, 404, 'not from outside the chat');
    await prisma.conversationMember.create({ data: { conversationId: chat.id, userId: reporter.id } });
    assert.equal((await file(reporter, { targetType: 'MESSAGE', targetId: m.id })).status, 201);
    const row = await prisma.report.findFirstOrThrow({ where: { targetType: 'MESSAGE', targetId: m.id } });
    assert.ok(!row.details?.includes(secret), 'no plain copy');
    assert.equal(readEvidence(row.details)?.body, secret, 'sealed copy kept');
  });

  test('4 · one open report per member per item, even sent five times at once; a new one after it closes', async (t) => {
    const p = await place();
    // The alert is sent after the reply, in this same process. Keep what the server logs about failed alerts,
    // so the wait below ends on the real outcome (alert stored, or alert failed) rather than on a fixed delay.
    const failedAlerts: string[] = [];
    const logError = console.error;
    console.error = (...args: unknown[]) => {
      const line = args.map(String).join(' ');
      if (line.includes('[reports] staff alert failed for report')) failedAlerts.push(line);
      logError(...args);
    };
    t.after(() => { console.error = logError; });
    const five = await Promise.all(Array.from({ length: 5 }, () => file(reporter, { targetType: 'PLACE', targetId: p.id })));
    assert.deepEqual(five.map((r) => r.status).sort(), [200, 200, 200, 200, 201], JSON.stringify(five.map((r) => r.body)));
    assert.ok(five.filter((r) => r.status === 200).every((r) => r.body.alreadyReported === true));
    assert.equal(await prisma.report.count({ where: { targetType: 'PLACE', targetId: p.id } }), 1, 'one report');
    const r = await prisma.report.findFirstOrThrow({ where: { targetId: p.id } });
    // Alerts are keyed to the one report (one per person, unique key), so the repeats alerted nobody again.
    // Wait until the alert is stored or the server reports that it failed. The 60-second bound only stops a
    // run that hangs; it is not the expected wait.
    let alerted = 0;
    let failure: string | undefined;
    for (const started = Date.now(); Date.now() - started < 60_000; ) {
      alerted = await prisma.notification.count({ where: { dedupeKey: `report-new:${r.id}` } });
      failure = failedAlerts.find((line) => line.includes(r.id));
      if (alerted || failure) break;
      await new Promise((ok) => setTimeout(ok, 50));
    }
    assert.equal(failure, undefined, `the alert for the first report failed: ${failure}`);
    assert.ok(alerted > 0, 'the first report alerted the team');
    // Another member may still report the same place.
    assert.equal((await file(other, { targetType: 'PLACE', targetId: p.id })).status, 201);
    // Closed: the first member may report it again.
    await d.api.request('POST', `/cc/moderation/reports/${r.id}`, { token: d.owner, body: { status: 'DISMISSED', note: 'Nothing wrong.' } });
    assert.equal((await file(reporter, { targetType: 'PLACE', targetId: p.id })).status, 201);
    // Private messages too.
    const dm = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Direct', requestStatus: 'ACCEPTED', members: { create: [{ userId: reporter.id }, { userId: other.id }] } } as never });
    const msg = await prisma.message.create({ data: { conversationId: dm.id, userId: other.id, body: 'hi' } });
    const twice = await Promise.all([0, 1].map(() => d.api.request('POST', `/messages/${dm.id}/report`, { token: reporter.token, body: { messageId: msg.id, reason: 'Harassment' } })));
    assert.deepEqual(twice.map((x) => x.status).sort(), [200, 201]);
    assert.equal(await prisma.report.count({ where: { targetId: msg.id } }), 1);
  });
});
