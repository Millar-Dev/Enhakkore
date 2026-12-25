/**
 * Repair 6 — activity recaps.
 *
 * S-2: blocking is respected everywhere a recap reaches someone: the feed, opening a recap, reacting,
 * reading and writing comments (both directions), a held comment approved after a block, and live chat
 * messages (the blocker does not receive the blocked author's new messages). The recap's own author can
 * remove an unwanted comment on their recap (audited).
 *
 * A-10 recap part (deferred from Repair 3): a member can report someone else's recap or recap comment;
 * the report is checked against what the member can see; staff are alerted without the reporter's
 * identity or text; the queue shows a preview; those who moderate recaps can hide and put back the item,
 * once each, audited; the reporter hears the outcome; permissions follow the existing roles.
 *
 * Only a made-up test word is used for the word filter; its master switch ends OFF.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { io as connect, type Socket } from 'socket.io-client';
import { createApp } from '../src/app';
import { attachRealtime, broadcastMessage } from '../src/realtime/socket';
import { urgentReportIds } from '../src/services/reports';
import { CONTENT_MODERATION_KEY, clearContentModerationCache } from '../src/services/contentModerationSettings';
import { clearWordFilterCache } from '../src/services/moderationTerms';
import { DEMO_PASSWORD, prisma } from './helpers';
import { openAccessDesk, roleNamed, uniq, type Desk } from './acDesk';

let d: Desk;
const T = uniq().replace(/\W/g, '').slice(-8).toLowerCase();
type Who = { token: string; id: string };
let activityId = '';
let moderator: Who, contentManager: Who, support: Who, communityManager: Who;
const NOTE = 'Checked: breaks the community rules.';

const member = (prefix: string) => d.api.register(`zr6${prefix}${T}`);
const req = (method: string, path: string, who: Who | null, body?: unknown) => d.api.request(method, path, { token: who?.token ?? null, body });

/** A published recap on the shared activity, by `author`. */
async function recapBy(author: Who, status = 'PUBLISHED') {
  await prisma.activityParticipant.create({ data: { activityId, userId: author.id, status: 'APPROVED' } }).catch(() => undefined);
  return prisma.activityRecap.create({ data: { activityId, userId: author.id, caption: `R6 recap ${T} ${uniq()}`, media: '[]', status } });
}
const commentBy = (who: Who, recapId: string, body = `R6 comment ${uniq()}`) => prisma.recapComment.create({ data: { recapId, userId: who.id, body } });
const block = async (blocker: Who, blocked: Who) => assert.equal((await req('POST', '/community/blocks', blocker, { userId: blocked.id })).status, 201);
const feedIds = async (who: Who | null) => {
  const r = await req('GET', '/recaps?limit=30', who);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (r.body.items as { id: string }[]).map((i) => i.id);
};
const commentIds = async (who: Who | null, recapId: string) => {
  const r = await req('GET', `/recaps/${recapId}/comments`, who);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (r.body as { id: string }[]).map((c) => c.id);
};
const recapStatus = async (id: string) => (await prisma.activityRecap.findUniqueOrThrow({ where: { id } })).status;
const reportIt = (who: Who, targetType: string, targetId: string, reason = 'Spam or scam') => req('POST', '/community/reports', who, { targetType, targetId, reason });
async function reported(who: Who, targetType: string, targetId: string, reason = 'Spam or scam') {
  const r = await reportIt(who, targetType, targetId, reason);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return prisma.report.findFirstOrThrow({ where: { targetType, targetId, reporterId: who.id }, orderBy: { createdAt: 'desc' } });
}
/** The report's row in the review queue, on whichever page it is. */
async function queueRow(who: Who | string, id: string) {
  const token = typeof who === 'string' ? who : who.token;
  for (let page = 1; page < 50; page++) {
    const q = await d.api.request('GET', `/cc/moderation/queue?reportPage=${page}`, { token });
    assert.equal(q.status, 200, JSON.stringify(q.body));
    const row = (q.body.reports as any[]).find((r) => r.id === id);
    if (row) return row;
    if (page >= (q.body.paging?.pages ?? q.body.reportPaging?.pages ?? 1)) return undefined;
  }
  return undefined;
}
const content = (who: Who | string, id: string, body: Record<string, unknown>) => d.api.request('POST', `/cc/moderation/reports/${id}/content`, { token: typeof who === 'string' ? who : who.token, body });
const audits = (entityType: string, entityId: string) => prisma.auditLog.findMany({ where: { entityType, entityId, action: 'moderation' }, orderBy: { createdAt: 'asc' } });
async function alertsFor(reportId: string) {
  const key = `report-new:${reportId}`;
  let count = await prisma.notification.count({ where: { dedupeKey: key } });
  for (let i = 0, still = 0; i < 160 && still < 8; i++) {
    await new Promise((r) => setTimeout(r, 50));
    const next = await prisma.notification.count({ where: { dedupeKey: key } });
    still = next > 0 && next === count ? still + 1 : 0;
    count = next;
  }
  return prisma.notification.findMany({ where: { dedupeKey: key } });
}

before(async () => {
  d = await openAccessDesk();
  const org = await member('org');
  const act = await prisma.activity.create({ data: { slug: `zr6-act-${T}`, title: `R6 activity ${T}`, description: 'A real activity.', organiserName: 'Org', organiserUserId: org.id, status: 'COMPLETED', startsAt: new Date(Date.now() - 86_400_000) } });
  activityId = act.id;
  // One at a time: SQLite allows one writer, and staff sign-in writes several rows.
  moderator = await d.staffWith(`zr6mod${T}`, roleNamed('Moderator').permissions);
  contentManager = await d.staffWith(`zr6cm${T}`, roleNamed('Content Manager').permissions);
  support = await d.staffWith(`zr6sup${T}`, roleNamed('Customer Support').permissions);
  communityManager = await d.staffWith(`zr6com${T}`, roleNamed('Community Manager').permissions);
});
after(async () => { await d.api.close(); });

/* ------------------------------------------------------------------ */
describe('S-2: blocks are respected on recaps', () => {
  test('a blocked person no longer sees, opens, reacts to or comments on the blocker’s recap (and the reverse)', async () => {
    const [author, other] = [await member('ba'), await member('bo')];
    const recap = await recapBy(author);
    assert.ok((await feedIds(other)).includes(recap.id), 'visible before the block');
    await block(author, other);
    for (const [viewer, label] of [[other, 'the blocked person'], [author, 'blocked both ways: not the blocker’s own view of the other']] as const) {
      void label;
      if (viewer === author) continue;
      assert.ok(!(await feedIds(viewer)).includes(recap.id), 'not in the feed');
      assert.equal((await req('GET', `/recaps/${recap.id}`, viewer)).status, 404, 'cannot open it');
      assert.equal((await req('POST', `/recaps/${recap.id}/reactions`, viewer, { emoji: '🔥' })).status, 404, 'cannot react');
      assert.equal((await req('GET', `/recaps/${recap.id}/comments`, viewer)).status, 404, 'cannot read its comments');
      assert.equal((await req('POST', `/recaps/${recap.id}/comments`, viewer, { body: 'hello' })).status, 404, 'cannot comment');
    }
    // The other direction: the blocked person's own recap is hidden from the blocker.
    const theirs = await recapBy(other);
    assert.ok(!(await feedIds(author)).includes(theirs.id), 'the blocker does not see the blocked person’s recap');
    assert.equal((await req('GET', `/recaps/${theirs.id}`, author)).status, 404);
    // Signed-out visitors and unrelated members are unaffected.
    const third = await member('bt');
    assert.ok((await feedIds(third)).includes(recap.id));
  });

  test('comments by a blocked person are hidden from the blocker; the recap’s author keeps them and can remove one (audited)', async () => {
    const [author, viewer, troll] = [await member('ca'), await member('cv'), await member('ct')];
    const recap = await recapBy(author);
    const c = await commentBy(troll, recap.id);
    assert.ok((await commentIds(viewer, recap.id)).includes(c.id));
    await block(viewer, troll);
    assert.ok(!(await commentIds(viewer, recap.id)).includes(c.id), 'hidden from someone who blocked the commenter');
    await block(author, troll);
    const forAuthor = await req('GET', `/recaps/${recap.id}/comments`, author);
    const row = (forAuthor.body as any[]).find((x) => x.id === c.id);
    assert.ok(row, 'the recap’s author still sees comments on their recap');
    assert.equal(row.canDelete, true);
    const removed = await req('DELETE', `/recaps/${recap.id}/comments/${c.id}`, author);
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.ok((await prisma.recapComment.findUniqueOrThrow({ where: { id: c.id } })).deletedAt);
    const [a] = await audits('recap-comments', c.id);
    assert.match(a!.summary, /as the recap’s author/);
    assert.equal((await req('DELETE', `/recaps/${recap.id}/comments/${c.id}`, author)).status, 404, 'once');
    // Someone else (not the comment's author, not the recap's author, not a moderator) still cannot.
    const c2 = await commentBy(troll, recap.id);
    assert.equal((await req('DELETE', `/recaps/${recap.id}/comments/${c2.id}`, viewer)).status, 403);
  });

  test('a held comment is not published if the commenter and the recap’s author blocked each other meanwhile', async () => {
    const WORD = `quillobrank${T}`;
    const step = await d.api.request('POST', '/auth/reauth', { token: d.owner, body: { password: DEMO_PASSWORD } });
    assert.equal(step.status, 200);
    const reauth = { 'X-Reauth': step.body.reauthToken as string };
    const sw = async (enabled: boolean) => {
      const s = (await d.api.request('GET', '/cc/content-moderation/settings', { token: d.owner })).body;
      const r = await d.api.request('PUT', '/cc/content-moderation/switch', { token: d.owner, headers: reauth, body: { enabled, reason: 'R6 test', version: s.version } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    };
    const term = await d.api.request('POST', '/cc/content-moderation/terms', { token: d.owner, body: { term: WORD, category: 'INSULTS' } });
    assert.equal(term.status, 201, JSON.stringify(term.body));
    clearWordFilterCache();
    try {
      await sw(true);
      const [author, commenter] = [await member('ha'), await member('hc')];
      const recap = await recapBy(author);
      const held = await req('POST', `/recaps/${recap.id}/comments`, commenter, { body: `nice ${WORD}` });
      assert.equal(held.status, 202, JSON.stringify(held.body));
      await block(author, commenter);
      const approve = await d.api.request('POST', `/cc/content-moderation/holds/${held.body.holdId}/approve`, { token: moderator.token, body: {} });
      assert.equal(approve.status, 409, JSON.stringify(approve.body));
      assert.equal(await prisma.recapComment.count({ where: { recapId: recap.id, userId: commenter.id } }), 0, 'nothing published');
    } finally {
      await sw(false);
      await prisma.moderationTerm.deleteMany({ where: { term: WORD } });
      clearWordFilterCache();
      clearContentModerationCache();
      const s = (await d.api.request('GET', '/cc/content-moderation/settings', { token: d.owner })).body;
      assert.equal(s.enabled, false, 'the word-filter switch is left OFF');
      void CONTENT_MODERATION_KEY;
    }
  });

  test('live chat: someone who blocked the author does not receive the author’s new messages (plain and redacted)', async () => {
    const server = http.createServer(createApp());
    attachRealtime(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const sockets: Socket[] = [];
    try {
      const [author, blocker, friend] = [await member('la'), await member('lb'), await member('lf')];
      const chat = await prisma.conversation.create({ data: { title: `R6 chat ${T}`, kind: 'GROUP' } });
      for (const m of [author, blocker, friend]) await prisma.conversationMember.create({ data: { conversationId: chat.id, userId: m.id } });
      await block(blocker, author);
      const got = new Map<string, string[]>();
      for (const m of [blocker, friend]) {
        const s = connect(base, { path: '/realtime', auth: { token: m.token }, transports: ['websocket'], forceNew: true, reconnection: false });
        sockets.push(s);
        got.set(m.id, []);
        s.on('message:new', (p: { message: { id: string } }) => got.get(m.id)!.push(p.message.id));
        await new Promise<void>((resolve, reject) => { s.once('connect', () => resolve()); s.once('connect_error', reject); });
        const ack = await new Promise<{ ok: boolean }>((resolve) => s.emit('conversation:join', chat.id, resolve));
        assert.deepEqual(ack, { ok: true });
      }
      const msg = (id: string) => ({ id, body: 'hi', createdAt: new Date().toISOString(), author: { id: author.id, name: 'Author' } }) as never;
      broadcastMessage(chat.id, msg('plain-1'));
      broadcastMessage(chat.id, msg('redacted-1'), { author: { id: author.id }, seesAllIds: [], anonymous: { name: 'Member' } });
      for (let i = 0; i < 60 && got.get(friend.id)!.length < 2; i++) await new Promise((r) => setTimeout(r, 50));
      await new Promise((r) => setTimeout(r, 200));
      assert.deepEqual(got.get(friend.id)!.sort(), ['plain-1', 'redacted-1'], 'others still receive it');
      assert.deepEqual(got.get(blocker.id), [], 'the blocker receives neither');
    } finally {
      for (const s of sockets) s.close();
      await new Promise((r) => server.close(r));
    }
  });
});

/* ------------------------------------------------------------------ */
describe('A-10: members report a recap or a recap comment', () => {
  test('report someone else’s recap: thanked, deduplicated, staff alerted without the reporter or text; not your own', async () => {
    const [author, reporter] = [await member('ra'), await member('rr')];
    const recap = await recapBy(author);
    const view = await req('GET', `/recaps/${recap.id}`, reporter);
    assert.equal(view.body.canReport, true);
    assert.equal((await req('GET', `/recaps/${recap.id}`, author)).body.canReport, false, 'not on your own recap');
    const r = await reportIt(reporter, 'RECAP', recap.id, 'Harassment or bullying');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.message, 'Thank you. The community team will look into it.');
    const again = await reportIt(reporter, 'RECAP', recap.id, 'Harassment or bullying');
    assert.equal(again.status, 200);
    assert.equal(again.body.alreadyReported, true);
    assert.equal(await prisma.report.count({ where: { targetType: 'RECAP', targetId: recap.id } }), 1, 'one open report, not two');
    const row = await prisma.report.findFirstOrThrow({ where: { targetType: 'RECAP', targetId: recap.id } });
    const alerts = await alertsFor(row.id);
    assert.ok(alerts.length > 0, 'staff are alerted');
    assert.ok(alerts.some((a) => a.userId === moderator.id), 'the Moderator hears');
    assert.ok(!alerts.some((a) => a.userId === support.id), 'Customer Support (no reviews.view) does not');
    for (const a of alerts) {
      assert.match(a.title + a.body, /an activity recap/);
      assert.ok(!JSON.stringify(a).includes(reporter.id) && !JSON.stringify(a).includes(recap.caption), 'no reporter identity, no recap text');
    }
    assert.equal((await reportIt(author, 'RECAP', recap.id)).status, 400, 'not your own recap');
  });

  test('report a comment; a hidden, removed, missing or blocked recap cannot be reported', async () => {
    const [author, reporter, commenter] = [await member('qa'), await member('qr'), await member('qc')];
    const recap = await recapBy(author);
    const c = await commentBy(commenter, recap.id);
    const list = await req('GET', `/recaps/${recap.id}/comments`, reporter);
    assert.equal((list.body as any[]).find((x) => x.id === c.id)?.canReport, true);
    const r = await reportIt(reporter, 'RECAP_COMMENT', c.id);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const alerts = await alertsFor((await prisma.report.findFirstOrThrow({ where: { targetId: c.id } })).id);
    assert.ok(alerts.length && alerts.every((a) => /a recap comment/.test(a.title + a.body) && !(a.title + a.body).includes(c.body)));
    assert.equal((await reportIt(commenter, 'RECAP_COMMENT', c.id)).status, 400, 'not your own comment');
    const hidden = await recapBy(author, 'HIDDEN');
    const removed = await recapBy(author, 'REMOVED');
    for (const id of [hidden.id, removed.id, 'zr6-does-not-exist']) assert.equal((await reportIt(reporter, 'RECAP', id)).status, 404, id);
    const gone = await commentBy(commenter, recap.id);
    await prisma.recapComment.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    assert.equal((await reportIt(reporter, 'RECAP_COMMENT', gone.id)).status, 404, 'a removed comment');
    // A recap the reporter cannot see because of a block answers like one that does not exist.
    const blocked = await member('qb');
    const theirs = await recapBy(blocked);
    await block(blocked, reporter);
    assert.equal((await reportIt(reporter, 'RECAP', theirs.id)).status, 404);
  });

  test('the blocker can still report a blocked person’s comment on their own recap', async () => {
    const [author, troll] = [await member('wa'), await member('wt')];
    const recap = await recapBy(author);
    const c = await commentBy(troll, recap.id);
    await block(author, troll);
    assert.equal((await reportIt(author, 'RECAP_COMMENT', c.id)).status, 201);
  });

  test('a recap or comment report involving a member under 18 is urgent', async () => {
    const [adult, kid] = [await member('ua'), await member('uk')];
    await prisma.user.update({ where: { id: kid.id }, data: { dateOfBirth: new Date(Date.now() - 15 * 365.25 * 86_400_000) } });
    await prisma.user.update({ where: { id: adult.id }, data: { dateOfBirth: new Date('1990-01-01') } });
    const recap = await recapBy(kid);
    const adultRecap = await recapBy(adult);
    const c = await commentBy(kid, adultRecap.id);
    const rows = [
      { id: 'u1', reason: 'Spam or scam', reporterId: adult.id, targetType: 'RECAP', targetId: recap.id },
      { id: 'u2', reason: 'Spam or scam', reporterId: adult.id, targetType: 'RECAP_COMMENT', targetId: c.id },
      { id: 'u3', reason: 'Harassment', reporterId: adult.id, targetType: 'RECAP', targetId: adultRecap.id },
    ];
    const urgent = await urgentReportIds(rows);
    assert.deepEqual([...urgent].sort(), ['u1', 'u2', 'u3']);
    const notUrgent = await urgentReportIds([{ id: 'u4', reason: 'Spam or scam', reporterId: adult.id, targetType: 'RECAP', targetId: adultRecap.id }]);
    assert.equal(notUrgent.size, 0);
  });
});

/* ------------------------------------------------------------------ */
describe('A-10: staff review, hide and put back a reported recap or comment', () => {
  test('B9: a reported recap whose author deleted the account does not name them in the queue', async () => {
    const [author, reporter] = [await member('sd'), await member('sdr')];
    const recap = await recapBy(author);
    const r = await reported(reporter, 'RECAP', recap.id);
    await prisma.user.update({ where: { id: author.id }, data: { status: 'DELETED' } });
    const row = await queueRow(moderator, r.id);
    assert.ok(row?.target, JSON.stringify(row));
    assert.equal(row.target.preview.author, 'Deleted member');
    assert.ok(!JSON.stringify(row.target).includes(author.id));
  });

  test('the queue shows the recap; the Moderator hides and restores it, once each, audited; the reporter hears the outcome', async () => {
    const [author, reporter, viewer] = [await member('sa'), await member('sr'), await member('sv')];
    const recap = await recapBy(author);
    const r = await reported(reporter, 'RECAP', recap.id);

    const row = await queueRow(moderator, r.id);
    assert.ok(row?.target, JSON.stringify(row));
    assert.match(row.target.title, /Recap of R6 activity/);
    assert.equal(row.target.preview.text, recap.caption);
    await prisma.user.update({ where: { id: author.id }, data: { username: `zr6sa${T}` } });
    assert.equal((await queueRow(moderator, r.id)).target.preview.author, `@zr6sa${T}`, 'shown by @username');
    assert.match(row.target.url, new RegExp(`/recaps/${recap.id}`));
    assert.equal(row.target.canHide, true);
    assert.equal(row.target.canRestore, false);

    const [h1, h2] = await Promise.all([content(moderator, r.id, { action: 'hide', note: NOTE }), content(moderator, r.id, { action: 'hide', note: NOTE })]);
    assert.deepEqual([h1.status, h2.status].sort(), [200, 409], 'two hides at once: one wins');
    assert.equal(await recapStatus(recap.id), 'HIDDEN');
    assert.ok(!(await feedIds(viewer)).includes(recap.id), 'hidden from members');
    assert.equal((await req('GET', `/recaps/${recap.id}`, viewer)).status, 404, 'members cannot open it');
    const asMod = await req('GET', `/recaps/${recap.id}`, moderator);
    assert.equal(asMod.status, 200, 'a moderator can still open it');
    assert.equal(asMod.body.canRestore, true);
    assert.equal((await queueRow(moderator, r.id)).target.canRestore, true);

    const back = await content(moderator, r.id, { action: 'restore', note: 'Looked again: fine.' });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal(await recapStatus(recap.id), 'PUBLISHED');
    assert.equal((await content(moderator, r.id, { action: 'restore', note: NOTE })).status, 409, 'not twice');
    const log = await audits('activity-recaps', recap.id);
    assert.deepEqual(log.map((a) => a.summary.split(' ')[0]), ['Hidden', 'Restored']);
    assert.ok(log.every((a) => a.actorId === moderator.id && a.summary.includes(r.id)));

    const close = await d.api.request('POST', `/cc/moderation/reports/${r.id}`, { token: moderator.token, body: { status: 'RESOLVED', note: NOTE } });
    assert.equal(close.status, 200, JSON.stringify(close.body));
    const told = await prisma.notification.findMany({ where: { dedupeKey: `report-closed:${r.id}` } });
    assert.equal(told.length, 1, 'the reporter hears once');
    assert.equal(told[0]!.userId, reporter.id);
    assert.equal(await prisma.notification.count({ where: { userId: author.id, dedupeKey: `report-closed:${r.id}` } }), 0, 'the author is not told about the report');
    assert.equal((await content(moderator, r.id, { action: 'hide', note: NOTE })).status, 409, 'no hide from a closed report');
  });

  test('a reported comment is taken down and put back; a comment its author removed is never put back', async () => {
    const [author, reporter, commenter] = [await member('ma'), await member('mr'), await member('mc')];
    const recap = await recapBy(author);
    const c = await commentBy(commenter, recap.id);
    const r = await reported(reporter, 'RECAP_COMMENT', c.id);
    const row = await queueRow(moderator, r.id);
    assert.equal(row.target.preview.text, c.body);
    assert.match(row.target.title, /Comment on a recap of/);
    assert.equal((await content(moderator, r.id, { action: 'hide', note: NOTE })).status, 200);
    assert.ok(!(await commentIds(reporter, recap.id)).includes(c.id));
    assert.equal((await queueRow(moderator, r.id)).target.canRestore, true);
    assert.equal((await content(moderator, r.id, { action: 'restore', note: 'Fine after all.' })).status, 200);
    assert.ok((await commentIds(reporter, recap.id)).includes(c.id));

    const own = await commentBy(commenter, recap.id);
    const r2 = await reported(reporter, 'RECAP_COMMENT', own.id);
    assert.equal((await req('DELETE', `/recaps/${recap.id}/comments/${own.id}`, commenter)).status, 200, 'its author removes it');
    assert.equal((await queueRow(moderator, r2.id)).target.canRestore, false);
    assert.equal((await content(moderator, r2.id, { action: 'restore', note: NOTE })).status, 409, 'an author’s removal stands');
    assert.equal((await prisma.recapComment.findUniqueOrThrow({ where: { id: own.id } })).deletedAt !== null, true);
  });

  test('permissions: Content Manager sees but cannot act; Support sees nothing; members cannot reach the staff tools', async () => {
    const [author, reporter] = [await member('pa'), await member('pr')];
    const recap = await recapBy(author);
    const r = await reported(reporter, 'RECAP', recap.id);
    const cm = await queueRow(contentManager, r.id);
    assert.ok(cm?.target, 'Content Manager (reviews.view) sees the report');
    assert.equal(cm.target.canHide, false);
    assert.equal((await content(contentManager, r.id, { action: 'hide', note: NOTE })).status, 403);
    assert.equal(await queueRow(support, r.id), undefined, 'Customer Support sees no reports');
    assert.equal((await content(support, r.id, { action: 'hide', note: NOTE })).status, 403);
    assert.equal((await content(reporter, r.id, { action: 'hide', note: NOTE })).status, 403);
    assert.equal(await recapStatus(recap.id), 'PUBLISHED', 'nothing changed');
    const com = await content(communityManager, r.id, { action: 'hide', note: NOTE });
    assert.equal(com.status, 200, `Community Manager can: ${JSON.stringify(com.body)}`);
  });

  test('the recap page’s own hide and put back: moderators only, once each, audited; an author-removed recap stays removed', async () => {
    const [author, viewer] = [await member('xa'), await member('xv')];
    const recap = await recapBy(author);
    assert.equal((await req('DELETE', `/recaps/${recap.id}`, viewer)).status, 403);
    assert.equal((await req('DELETE', `/recaps/${recap.id}`, moderator)).status, 200);
    assert.equal((await req('DELETE', `/recaps/${recap.id}`, moderator)).status, 409, 'not twice');
    for (const who of [viewer, author, contentManager, support]) assert.equal((await req('POST', `/recaps/${recap.id}/restore`, who)).status, 403);
    assert.equal((await req('POST', `/recaps/${recap.id}/restore`, moderator)).status, 200);
    assert.equal((await req('POST', `/recaps/${recap.id}/restore`, moderator)).status, 409, 'not twice');
    assert.deepEqual((await audits('activity-recaps', recap.id)).map((a) => a.summary), ['Hid an activity recap', 'Put back an activity recap']);
    assert.equal((await req('DELETE', `/recaps/${recap.id}`, author)).status, 200, 'the author removes it');
    const stays = await req('POST', `/recaps/${recap.id}/restore`, moderator);
    assert.equal(stays.status, 409);
    assert.match(stays.body.error.message, /Its author removed this recap/);
    assert.equal(await recapStatus(recap.id), 'REMOVED');
  });
});
