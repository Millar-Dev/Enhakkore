import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { hasPermission, highlightPieces } from '@enhakkore/shared';
import { CONTENT_MODERATION_KEY, clearContentModerationCache } from '../src/services/contentModerationSettings';
import { clearWordFilterCache } from '../src/services/moderationTerms';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi } from './helpers';

/**
 * M7 — the Admin Content Moderation Control Centre. The dashboard is a web
 * page over the endpoints built in M3–M6, so these tests walk the same
 * journey the page does, in the same order, over HTTP: the switch starts
 * OFF, the Owner turns it on, adds a word, a post is held, the queue finds it
 * by search and filter, it is approved or rejected, and the switch is turned
 * off again without publishing anything still waiting. Then the permission
 * matrix the page uses for its access indicators, and the highlight helper
 * the page uses to mark detected words.
 *
 * Only made-up test words are used (never the starter list).
 */

let api: Api;
let owner: string;
let ownerReauth: string;
const stamp = Date.now().toString(36).slice(-6);
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let n = 0;

const WORD = 'flumpwizzle'; // INSULTS
const BASE = '/cc/content-moderation';

async function staffWith(prefix: string, permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${uniq()}@test.local`;
  const created = await api.request('POST', '/cc/people/staff', { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  const token = await api.login(email, password);
  const step = await api.request('POST', '/auth/reauth', { token, body: { password } });
  assert.equal(step.status, 200);
  return { id: created.body.id as string, token, reauth: step.body.reauthToken as string };
}

async function announcer(prefix: string) {
  n += 1;
  const c = await prisma.community.create({ data: { slug: `m7-${stamp}-${n}`, name: `M7 community ${stamp} ${n}`, kind: 'COMMUNITY', status: 'PUBLISHED', accessType: 'FREE', chatEnabled: true } });
  const author = await api.register(`${prefix}${n}`);
  await prisma.communityMember.create({ data: { communityId: c.id, userId: author.id, role: 'ADMIN', status: 'ACTIVE' } });
  const post = (title: string, body: string) => api.request('POST', `/community/xp/communities/${c.slug}/announcements`, { token: author.token, body: { title, body } });
  return { c, author, post };
}

const settings = async (token = owner) => api.request('GET', `${BASE}/settings`, { token });
const setSwitch = (enabled: boolean, version: number, token = owner, reauth = ownerReauth, reason = 'M7 dashboard test') =>
  api.request('PUT', `${BASE}/switch`, { token, headers: { 'X-Reauth': reauth }, body: { enabled, reason, version } });

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  const step = await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);
  ownerReauth = step.body.reauthToken;
  await prisma.platformSetting.deleteMany({ where: { key: CONTENT_MODERATION_KEY } });
  await prisma.moderationHold.deleteMany({});
  await prisma.moderationTerm.deleteMany({});
  clearContentModerationCache();
  clearWordFilterCache();
});

after(async () => {
  await prisma.moderationHold.deleteMany({});
  await prisma.moderationTerm.deleteMany({});
  await prisma.platformSetting.deleteMany({ where: { key: CONTENT_MODERATION_KEY } });
  clearContentModerationCache();
  clearWordFilterCache();
  await api.close();
});

/* ------------------------------------------------------------------ */

describe('highlightPieces — how the dashboard marks detected words', () => {
  test('marks one word and keeps the text around it', () => {
    assert.deepEqual(highlightPieces('you are a twit ok', [{ start: 10, end: 14, label: 'Insults' }]), [
      { text: 'you are a ', hit: false, labels: [] },
      { text: 'twit', hit: true, labels: ['Insults'] },
      { text: ' ok', hit: false, labels: [] },
    ]);
  });

  test('merges overlapping ranges in any order and keeps every label once', () => {
    const pieces = highlightPieces('abcdefghij', [
      { start: 5, end: 8, label: 'Threats' },
      { start: 2, end: 6, label: 'Insults' },
      { start: 3, end: 4, label: 'Insults' },
    ]);
    assert.deepEqual(pieces, [
      { text: 'ab', hit: false, labels: [] },
      { text: 'cdefgh', hit: true, labels: ['Insults', 'Threats'] },
      { text: 'ij', hit: false, labels: [] },
    ]);
    assert.equal(pieces.map((p) => p.text).join(''), 'abcdefghij', 'nothing is lost or repeated');
  });

  test('ignores ranges outside the text, empty ranges and NaN, and clamps a range running past the end', () => {
    assert.deepEqual(highlightPieces('hello', [{ start: 9, end: 12 }, { start: 2, end: 2 }, { start: Number.NaN, end: 3 }, { start: 3, end: 99 }]), [
      { text: 'hel', hit: false, labels: [] },
      { text: 'lo', hit: true, labels: [] },
    ]);
  });

  test('empty text and no ranges both give one plain piece', () => {
    assert.deepEqual(highlightPieces('', [{ start: 0, end: 3 }]), [{ text: '', hit: false, labels: [] }]);
    assert.deepEqual(highlightPieces('plain', []), [{ text: 'plain', hit: false, labels: [] }]);
  });

  test('adjacent ranges stay separate marks', () => {
    const pieces = highlightPieces('aabb', [{ start: 0, end: 2 }, { start: 2, end: 4 }]);
    assert.deepEqual(pieces.map((p) => [p.text, p.hit]), [['aa', true], ['bb', true]]);
  });
});

describe('the Owner runs moderation from the dashboard, end to end', () => {
  test('starts OFF → turn ON → add a word → post held → find it → approve/reject → turn OFF keeps waiting posts waiting', async () => {
    // 1. The page opens on OFF with an empty library and nothing waiting.
    const first = await settings();
    assert.equal(first.status, 200);
    assert.equal(first.body.enabled, false, 'the switch starts OFF');
    assert.equal(first.body.canManage, true, 'the Owner can manage it');
    assert.equal(first.body.pendingHolds, 0);
    assert.equal(first.body.categories.length, 6, 'six category controls');
    assert.ok(first.body.categories.every((c: { enabled: boolean }) => c.enabled), 'categories default on');
    const terms0 = await api.request('GET', `${BASE}/terms?limit=1`, { token: owner });
    assert.equal(terms0.body.counts.total, 0, 'the starter list is not loaded');

    // While OFF, a post that would be flagged publishes normally.
    const { author, post } = await announcer('m7own');
    const early = await post(`Before ${stamp}`, `${WORD} said before the switch`);
    assert.equal(early.status, 201, 'OFF means no word filtering');

    // 2. Turn it ON with a reason (as the switch sheet does).
    const noReason = await api.request('PUT', `${BASE}/switch`, { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { enabled: true, reason: '', version: first.body.version } });
    assert.equal(noReason.status, 422, 'a reason is required');
    const on = await setSwitch(true, first.body.version, owner, ownerReauth, 'Launching moderation for community posts');
    assert.equal(on.status, 200, JSON.stringify(on.body));
    assert.equal(on.body.enabled, true);
    assert.equal(on.body.lastSwitchChange.reason, 'Launching moderation for community posts');
    const stale = await setSwitch(false, first.body.version);
    assert.equal(stale.status, 409, 'a second tab with an old copy cannot overwrite');
    assert.equal(stale.body.error.code, 'stale_settings');

    // 3. Add a word from the Words tab; the Test tab sees it.
    const added = await api.request('POST', `${BASE}/terms`, { token: owner, body: { term: WORD, category: 'INSULTS' } });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    const tried = await api.request('POST', `${BASE}/test`, { token: owner, body: { text: `what a ${WORD}` } });
    assert.equal(tried.status, 200);
    assert.equal(tried.body.wouldHold, true);

    // 4. Category toggle: Insults off → the word no longer holds; back on.
    const s2 = (await settings()).body;
    const off = await api.request('PUT', `${BASE}/categories`, { token: owner, body: { categories: { INSULTS: false }, version: s2.version } });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal((await post(`Cat off ${stamp}`, `${WORD} with insults off`)).status, 201);
    const back = await api.request('PUT', `${BASE}/categories`, { token: owner, body: { categories: { INSULTS: true }, version: off.body.version } });
    assert.equal(back.status, 200);

    // 5. Three posts are held.
    const a = await post(`Held A ${stamp}`, `You ${WORD}`);
    const b = await post(`Held B ${stamp}`, `Another ${WORD} here`);
    const c = await post(`Held C ${stamp}`, `Third ${WORD}`);
    for (const r of [a, b, c]) assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.equal((await settings()).body.pendingHolds, 3, 'the queue badge counts them');

    // 6. Queue search and filters.
    const authorRow = await prisma.user.findUniqueOrThrow({ where: { id: author.id } });
    const byName = await api.request('GET', `${BASE}/holds?q=${encodeURIComponent(authorRow.username ?? authorRow.name)}`, { token: owner });
    assert.equal(byName.status, 200);
    assert.equal(byName.body.items.length, 3, 'search by author finds all three');
    const noMatch = await api.request('GET', `${BASE}/holds?q=nobody-${stamp}`, { token: owner });
    assert.equal(noMatch.body.items.length, 0);
    const bySurface = await api.request('GET', `${BASE}/holds?surface=ANNOUNCEMENT&category=INSULTS`, { token: owner });
    assert.equal(bySurface.body.items.length, 3);
    const otherCat = await api.request('GET', `${BASE}/holds?category=THREATS`, { token: owner });
    assert.equal(otherCat.body.items.length, 0);
    assert.equal(byName.body.counts.byStatus.PENDING, 3);

    // 7. Detail: the matched word is marked at the right place.
    const detail = await api.request('GET', `${BASE}/holds/${a.body.holdId}`, { token: owner });
    assert.equal(detail.status, 200);
    const m = detail.body.matches[0];
    const field = detail.body.content.fields.find((f: { key: string }) => f.key === m.field);
    assert.equal(field.text.slice(m.start, m.end).toLowerCase(), WORD);
    const marked = highlightPieces(field.text, detail.body.matches.filter((x: { field: string }) => x.field === m.field));
    assert.ok(marked.some((p) => p.hit && p.text.toLowerCase() === WORD), 'the page marks exactly the detected word');

    // 8. Approve with a team note; reject with a reason.
    const ok = await api.request('POST', `${BASE}/holds/${a.body.holdId}/approve`, { token: owner, body: { note: 'Friendly banter, fine' } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.status, 'APPROVED');
    assert.ok(ok.body.publishedId, 'approving publishes the post');
    const again = await api.request('POST', `${BASE}/holds/${a.body.holdId}/approve`, { token: owner, body: {} });
    assert.equal(again.status, 409, 'a post cannot be decided twice');
    const no = await api.request('POST', `${BASE}/holds/${b.body.holdId}/reject`, { token: owner, body: { reason: 'ABUSIVE', note: 'Clear insult' } });
    assert.equal(no.status, 200, JSON.stringify(no.body));
    assert.equal(no.body.status, 'REJECTED');
    assert.equal(no.body.publishedId, null);

    // 9. Turn OFF: the last waiting post stays waiting; nothing is published.
    const beforeOff = await prisma.moderationHold.findUniqueOrThrow({ where: { id: c.body.holdId } });
    const announcementsBefore = await prisma.communityAnnouncement.count();
    const s3 = (await settings()).body;
    const turnedOff = await setSwitch(false, s3.version, owner, ownerReauth, 'Pausing for the weekend');
    assert.equal(turnedOff.status, 200);
    assert.equal(turnedOff.body.enabled, false);
    assert.equal(turnedOff.body.pendingHolds, 1, 'the waiting post is still counted');
    assert.deepEqual(await prisma.moderationHold.findUniqueOrThrow({ where: { id: c.body.holdId } }), beforeOff, 'unchanged and still PENDING');
    assert.equal(await prisma.communityAnnouncement.count(), announcementsBefore, 'turning OFF published nothing');
    const stillQueued = await api.request('GET', `${BASE}/holds?status=PENDING`, { token: owner });
    assert.deepEqual(stillQueued.body.items.map((i: { id: string }) => i.id), [c.body.holdId]);

    // New posts publish normally while OFF; the waiting one can still be decided.
    assert.equal((await post(`After ${stamp}`, `${WORD} after the switch`)).status, 201);
    const late = await api.request('POST', `${BASE}/holds/${c.body.holdId}/approve`, { token: owner, body: {} });
    assert.equal(late.status, 200, 'a moderator can still approve while OFF');

    // 10. History lists every step, newest first, with who and why.
    const hist = await api.request('GET', `${BASE}/history?limit=50`, { token: owner });
    assert.equal(hist.status, 200);
    const kinds = hist.body.items.map((i: { what: string }) => i.what);
    for (const k of ['switch', 'categories', 'word', 'held_post']) assert.ok(kinds.includes(k), `history has ${k}`);
    const lastSwitch = hist.body.items.find((i: { what: string }) => i.what === 'switch');
    assert.ok(lastSwitch.by?.name, 'who changed it');
    assert.match(lastSwitch.summary, /off/i);
  });
});

describe('permissions behind the dashboard access indicators', () => {
  test('viewer (reviews.view) sees everything but cannot decide, change categories or the switch', async () => {
    const viewer = await staffWith('m7-view', ['reviews.view']);
    const s = await settings(viewer.token);
    assert.equal(s.status, 200);
    assert.equal(s.body.canManage, false);
    const q = await api.request('GET', `${BASE}/holds`, { token: viewer.token });
    assert.equal(q.status, 200);
    assert.equal(q.body.canDecide, false);
    assert.equal((await api.request('GET', `${BASE}/terms`, { token: viewer.token })).body.canManage, false);
    assert.equal((await api.request('GET', `${BASE}/history`, { token: viewer.token })).status, 200);
    assert.equal((await setSwitch(true, s.body.version, viewer.token, viewer.reauth)).status, 403);
    assert.equal((await api.request('PUT', `${BASE}/categories`, { token: viewer.token, body: { categories: { THREATS: false }, version: s.body.version } })).status, 403);
    assert.equal((await api.request('POST', `${BASE}/terms`, { token: viewer.token, body: { term: `zz${stamp}`, category: 'INSULTS' } })).status, 403);

    const hold = await prisma.moderationHold.create({ data: { surface: 'ANNOUNCEMENT', contextId: `m7-${uniq()}`, authorId: `m7-author-${uniq()}`, payload: JSON.stringify({ title: 'x', body: 'y' }), matches: '[]' } });
    assert.equal((await api.request('POST', `${BASE}/holds/${hold.id}/approve`, { token: viewer.token, body: {} })).status, 403);
    assert.equal((await api.request('POST', `${BASE}/holds/${hold.id}/reject`, { token: viewer.token, body: { reason: 'ABUSIVE' } })).status, 403);
    assert.equal((await prisma.moderationHold.findUniqueOrThrow({ where: { id: hold.id } })).status, 'PENDING');
    await prisma.moderationHold.delete({ where: { id: hold.id } });
  });

  test('moderator (reviews.view + reviews.edit) can decide but the switch stays locked', async () => {
    const mod = await staffWith('m7-mod', ['reviews.view', 'reviews.edit']);
    const s = await settings(mod.token);
    assert.equal(s.body.canManage, false);
    assert.equal((await api.request('GET', `${BASE}/holds`, { token: mod.token })).body.canDecide, true);
    assert.equal((await setSwitch(true, s.body.version, mod.token, mod.reauth)).status, 403);
    const { post } = await announcer('m7mod');
    await prisma.moderationTerm.deleteMany({});
    clearWordFilterCache();
    const word = `qrxblat${stamp}`;
    assert.equal((await api.request('POST', `${BASE}/terms`, { token: owner, body: { term: word, category: 'THREATS' } })).status, 201);
    const s2 = (await settings()).body;
    assert.equal((await setSwitch(true, s2.version)).status, 200);
    const held = await post(`Mod ${stamp}`, `${word} now`);
    assert.equal(held.status, 202);
    const rej = await api.request('POST', `${BASE}/holds/${held.body.holdId}/reject`, { token: mod.token, body: { reason: 'THREATS' } });
    assert.equal(rej.status, 200, JSON.stringify(rej.body));
    assert.equal(rej.body.status, 'REJECTED');
    const s3 = (await settings()).body;
    assert.equal((await setSwitch(false, s3.version)).status, 200);
  });

  test('a role with reviews.* still cannot touch the switch (word_filter is special)', async () => {
    assert.equal(hasPermission(['reviews.*'], 'reviews.word_filter'), false);
    assert.equal(hasPermission(['*'], 'reviews.word_filter'), true);
    assert.equal(hasPermission(['reviews.word_filter'], 'reviews.word_filter'), true);
    const wide = await staffWith('m7-wide', ['reviews.*']);
    const s = await settings(wide.token);
    assert.equal(s.status, 200);
    assert.equal(s.body.canManage, false);
    assert.equal((await setSwitch(true, s.body.version, wide.token, wide.reauth)).status, 403);
  });

  test('an explicit reviews.word_filter grant can run the switch', async () => {
    const mgr = await staffWith('m7-mgr', ['reviews.view', 'reviews.word_filter']);
    const s = await settings(mgr.token);
    assert.equal(s.body.canManage, true);
    const on = await setSwitch(true, s.body.version, mgr.token, mgr.reauth, 'Delegated manager test');
    assert.equal(on.status, 200, JSON.stringify(on.body));
    assert.equal((await setSwitch(false, on.body.version, mgr.token, mgr.reauth, 'Delegated manager off')).status, 200);
  });

  test('staff without reviews.view are refused every section; members and visitors too', async () => {
    const other = await staffWith('m7-none', ['bookings.view']);
    const member = await api.register(`m7mem${stamp}`);
    for (const path of ['/settings', '/holds', '/terms', '/history']) {
      assert.equal((await api.request('GET', `${BASE}${path}`, { token: other.token })).status, 403, path);
      assert.equal((await api.request('GET', `${BASE}${path}`, { token: member.token })).status, 403, path);
      assert.equal((await api.request('GET', `${BASE}${path}`)).status, 401, path);
    }
  });

  test('reporting still works with the switch OFF', async () => {
    assert.equal((await settings()).body.enabled, false);
    const member = await api.register(`m7rep${stamp}`);
    const target = await api.register(`m7tgt${stamp}`);
    const filed = await api.request('POST', '/community/reports', { token: member.token, body: { targetType: 'USER', targetId: target.id, reason: 'Abusive language', details: 'M7 report with the filter off' } });
    assert.equal(filed.status, 201, JSON.stringify(filed.body));
  });
});
