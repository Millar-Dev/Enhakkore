/**
 * Repair 3, A-10: "Many reports have no link, no action and no outcome message."
 *
 * The moderation queue now links every report to its item; a reported place, story or community can be
 * hidden (and restored to exactly its earlier status) by someone with that item's edit right; and the
 * reporter gets one message, in the approved words, whichever screen closes or dismisses the report.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, prisma } from './helpers';
import { openAccessDesk, roleNamed, uniq, type Desk } from './acDesk';

let d: Desk;
const T = uniq().replace(/\W/g, '').slice(-8).toLowerCase();
type Who = { token: string; id: string };
let reporter: Who, reported: Who, moderator: Who, support: Who;
const BODY = 'Thanks for your report. Our team has reviewed it.';
const NOTE = 'Checked: breaks the community rules.';

async function report(targetType: string, targetId: string, who: Who = reporter) {
  const r = await d.api.request('POST', '/community/reports', { token: who.token, body: { targetType, targetId, reason: 'Spam or scam' } });
  assert.equal(r.status, 201, `${targetType}: ${JSON.stringify(r.body)}`);
  return prisma.report.findFirstOrThrow({ where: { targetType, targetId, reporterId: who.id }, orderBy: { createdAt: 'desc' } });
}
const place = (status = 'PUBLISHED') => prisma.place.create({ data: { slug: `zr3j-place-${uniq()}`.toLowerCase(), name: `R3 place ${T}`, status, latitude: -3.3, longitude: 36.6 } });
const story = (status = 'PUBLISHED') => prisma.story.create({ data: { slug: `zr3j-story-${uniq()}`.toLowerCase(), title: `R3 story ${T}`, body: 'A story.', authorName: 'Sample author', status } });
const community = () => prisma.community.create({ data: { slug: `zr3j-comm-${uniq()}`.toLowerCase(), name: `R3 community ${T}`, kind: 'COMMUNITY', status: 'PUBLISHED', accessType: 'FREE' } as never });
const queueRow = async (who: Who | string, id: string) => {
  const q = await d.api.request('GET', '/cc/moderation/queue', { token: typeof who === 'string' ? who : who.token });
  assert.equal(q.status, 200);
  return (q.body.reports as any[]).find((r) => r.id === id);
};
const content = (who: Who | string, id: string, body: Record<string, unknown>) => d.api.request('POST', `/cc/moderation/reports/${id}/content`, { token: typeof who === 'string' ? who : who.token, body });
const outcomes = (id: string) => prisma.notification.findMany({ where: { userId: reporter.id, dedupeKey: `report-closed:${id}` } });

describe('Repair 3 · A-10 link, action and outcome for every report', () => {
  before(async () => {
    d = await openAccessDesk();
    reporter = await d.api.register(`zr3jrep${T}`);
    reported = await d.api.register(`zr3jrpd${T}`);
    moderator = await d.staffWith(`zr3jmod${T}`, roleNamed('Moderator').permissions);
    support = await d.staffWith(`zr3jsup${T}`, roleNamed('Customer Support').permissions);
  });
  after(async () => { await d.api.close(); });

  test('the queue links each kind of reported item', async () => {
    const trip = await prisma.trip.findFirstOrThrow({ select: { id: true, slug: true } });
    const p = await place();
    const s = await story();
    const c = await community();
    const cases: [string, string, RegExp][] = [
      ['PLACE', p.id, new RegExp(`/explore/${p.slug}$`)],
      ['STORY', s.id, new RegExp(`/stories/${s.slug}$`)],
      ['COMMUNITY', c.id, new RegExp(`/experiences/communities/${c.slug}$`)],
      ['TRIP', trip.id, new RegExp(`/trips/${trip.slug}$`)],
      ['USER', reported.id, /\/admin\/members\?id=/],
    ];
    for (const [type, id, url] of cases) {
      const row = await queueRow(d.owner, (await report(type, id)).id);
      assert.ok(row?.target?.url && url.test(row.target.url), `${type}: ${JSON.stringify(row?.target)}`);
    }
    const dm = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Direct', requestStatus: 'ACCEPTED', members: { create: [{ userId: reporter.id }, { userId: reported.id }] } } as never });
    const m = await prisma.message.create({ data: { conversationId: dm.id, userId: reported.id, body: 'hello' } });
    assert.equal((await d.api.request('POST', `/messages/${dm.id}/report`, { token: reporter.token, body: { messageId: m.id, reason: 'Spam or scam' } })).status, 201);
    const dmReport = await prisma.report.findFirstOrThrow({ where: { targetId: m.id } });
    const row = await queueRow(d.owner, dmReport.id);
    assert.equal(row?.target?.url, `/admin/messages?report=${dmReport.id}`, 'a message report links to the audited message screen');
    assert.ok(!JSON.stringify(row).includes('hello'), 'the queue does not show the message');
  });

  test('hide a reported place, then restore it to exactly what it was; audited both ways', async () => {
    const p = await place();
    const r = await report('PLACE', p.id);
    assert.equal((await queueRow(d.owner, r.id))?.target?.canHide, true);
    const hid = await content(d.owner, r.id, { action: 'hide', note: NOTE });
    assert.equal(hid.status, 200, JSON.stringify(hid.body));
    assert.equal((await prisma.place.findUniqueOrThrow({ where: { id: p.id } })).status, 'ARCHIVED');
    assert.equal((await d.api.request('GET', `/public/places/${p.slug}`)).status, 404, 'off the public site');
    assert.equal((await content(d.owner, r.id, { action: 'hide', note: NOTE })).status, 409, 'not twice');
    const back = await content(d.owner, r.id, { action: 'restore', note: 'Owner fixed the listing.' });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal((await prisma.place.findUniqueOrThrow({ where: { id: p.id } })).status, 'PUBLISHED');
    const logs = await prisma.auditLog.findMany({ where: { entityType: 'places', entityId: p.id, action: 'moderation' }, orderBy: { createdAt: 'asc' } });
    assert.equal(logs.length, 2);
    assert.match(logs[0]!.before ?? '', /PUBLISHED/);
    assert.match(logs[1]!.after ?? '', /PUBLISHED/);
    assert.equal((await prisma.report.findUniqueOrThrow({ where: { id: r.id } })).status, 'OPEN', 'hiding does not close the report by itself');
  });

  test('a story goes back to its own earlier status, not a guess', async () => {
    const s = await story('PENDING_REVIEW');
    const r = await report('STORY', s.id);
    assert.equal((await content(d.owner, r.id, { action: 'hide', note: NOTE })).status, 200);
    assert.equal((await content(d.owner, r.id, { action: 'restore', note: 'Back as it was.' })).status, 200);
    assert.equal((await prisma.story.findUniqueOrThrow({ where: { id: s.id } })).status, 'PENDING_REVIEW');
  });

  test('rights, notes and states: the item’s own edit right is needed; a note is needed; closed reports cannot hide', async () => {
    const p = await place();
    const pr = await report('PLACE', p.id);
    assert.equal((await queueRow(moderator, pr.id))?.target?.canHide, false, 'the Moderator has no places.edit');
    assert.equal((await content(moderator, pr.id, { action: 'hide', note: NOTE })).status, 403, 'Moderator on a place');
    assert.equal((await content(support, pr.id, { action: 'hide', note: NOTE })).status, 403, 'Customer Support');
    assert.ok([400, 422].includes((await content(d.owner, pr.id, { action: 'hide', note: '' })).status), 'a note is needed');
    assert.equal((await prisma.place.findUniqueOrThrow({ where: { id: p.id } })).status, 'PUBLISHED');
    const c = await community();
    const cr = await report('COMMUNITY', c.id);
    assert.equal((await content(moderator, cr.id, { action: 'hide', note: NOTE })).status, 200, 'the Moderator has communities.edit');
    assert.equal((await content(moderator, cr.id, { action: 'restore', note: 'Restored.' })).status, 200);
    // A place hidden some other way is not "restored" from a report.
    const other = await place('ARCHIVED');
    const or = await report('PLACE', other.id);
    assert.equal((await content(d.owner, or.id, { action: 'restore', note: 'Try.' })).status, 409);
    assert.equal((await prisma.place.findUniqueOrThrow({ where: { id: other.id } })).status, 'ARCHIVED');
    // Closed report: no hiding from it.
    const p2 = await place();
    const r2 = await report('PLACE', p2.id);
    assert.equal((await d.api.request('POST', `/cc/moderation/reports/${r2.id}`, { token: d.owner, body: { status: 'DISMISSED', note: 'Not a problem.' } })).status, 200);
    assert.equal((await content(d.owner, r2.id, { action: 'hide', note: NOTE })).status, 409);
    // Only places, stories and communities.
    const ur = await report('USER', (await d.api.register(`zr3jx${T}`)).id);
    assert.equal((await content(d.owner, ur.id, { action: 'hide', note: NOTE })).status, 400);
  });

  test('the reporter hears once, in the approved words, from each screen that closes a report', async () => {
    const p = await place();
    const viaQueue = await report('PLACE', p.id);
    assert.equal((await d.api.request('POST', `/cc/moderation/reports/${viaQueue.id}`, { token: d.owner, body: { status: 'RESOLVED', note: NOTE } })).status, 200);
    const s = await story();
    const viaList = await report('STORY', s.id);
    assert.equal((await d.api.request('POST', `/cc/reports/${viaList.id}`, { token: d.owner, body: { status: 'DISMISSED', resolution: 'Not a problem.' } })).status, 200);
    const dm = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Direct', requestStatus: 'ACCEPTED', members: { create: [{ userId: reporter.id }, { userId: reported.id }] } } as never });
    const m = await prisma.message.create({ data: { conversationId: dm.id, userId: reported.id, body: 'spam' } });
    assert.equal((await d.api.request('POST', `/messages/${dm.id}/report`, { token: reporter.token, body: { messageId: m.id, reason: 'Spam or scam' } })).status, 201);
    const viaMessages = await prisma.report.findFirstOrThrow({ where: { targetId: m.id } });
    assert.equal((await d.api.request('POST', `/cc/messages/reports/${viaMessages.id}/resolve`, { token: d.owner, body: { status: 'RESOLVED', resolution: 'Removed.', removeMessage: true } })).status, 200);
    for (const r of [viaQueue, viaList, viaMessages]) {
      const sent = await outcomes(r.id);
      assert.equal(sent.length, 1, `one message for ${r.targetType}`);
      assert.equal(sent[0]!.title, 'Your report was reviewed');
      assert.equal(sent[0]!.body, BODY, 'exact approved wording, says nothing about what was done');
    }
    // Moving a report to "reviewing" says nothing; nobody else hears.
    const p3 = await place();
    const reviewing = await report('PLACE', p3.id);
    assert.equal((await d.api.request('POST', `/cc/moderation/reports/${reviewing.id}`, { token: d.owner, body: { status: 'REVIEWING' } })).status, 200);
    assert.equal((await outcomes(reviewing.id)).length, 0);
    assert.equal(await prisma.notification.count({ where: { dedupeKey: { startsWith: 'report-closed:' }, userId: reported.id } }), 0, 'the person reported is not told');
    void ACCOUNTS;
  });
});
