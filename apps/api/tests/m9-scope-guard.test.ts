import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { CONTENT_MODERATION_KEY, clearContentModerationCache } from '../src/services/contentModerationSettings';
import { APPROVE_TRANSACTION, REJECT_REASON_KEYS } from '../src/services/contentScreening';
import { clearWordFilterCache } from '../src/services/moderationTerms';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi } from './helpers';

/**
 * M9 — scope guard. One place that shows, over HTTP and from the source,
 * that the Trust & Safety work (M1–M8) stays inside its approved scope:
 *
 *  1–2  DMs and every group chat are untouched (no hold, no change, no highlight).
 *  3–4  Staff-written stories are never word-checked; member stories are.
 *  5–6  Place reviews keep their workflow; other review-queue sections are untouched.
 *  7    Publish / hide / reject permissions are unchanged.
 *  8–10 The master switch and the category switches only change what is marked
 *       or screened; switching them never makes a moderation decision.
 *  11   Audit records are written exactly as before (one per decision).
 *  12   Nothing outside platformSetting + auditLog changes when settings change.
 *
 * Plus: no exposure of the word list or settings to members or the public.
 * Only made-up test words are used (never the starter list).
 */

let api: Api;
let owner: string;
let ownerReauth: string;
const stamp = Date.now().toString(36).slice(-6);
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let n = 0;

const WORD = 'quibblesnark'; // INSULTS
const WORD2 = 'thrumbleflax'; // THREATS
const BASE = '/cc/content-moderation';
const TEXT = `you ${WORD}, I will ${WORD2} you`;

async function staffWith(prefix: string, permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${uniq()}@test.local`;
  const created = await api.request('POST', '/cc/people/staff', { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  const token = await api.login(email, password);
  const step = await api.request('POST', '/auth/reauth', { token, body: { password } });
  return { id: created.body.id as string, token, reauth: step.body.reauthToken as string };
}
const settings = async () => (await api.request('GET', `${BASE}/settings`, { token: owner })).body;
async function setSwitch(enabled: boolean) {
  const s = await settings();
  const r = await api.request('PUT', `${BASE}/switch`, { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { enabled, reason: 'M9 scope guard', version: s.version } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}
async function setCategory(key: string, on: boolean) {
  const s = await settings();
  const r = await api.request('PUT', `${BASE}/categories`, { token: owner, body: { categories: { [key]: on }, version: s.version } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}
async function announcer() {
  n += 1;
  const c = await prisma.community.create({ data: { slug: `m9-${stamp}-${n}`, name: `M9 community ${stamp} ${n}`, kind: 'COMMUNITY', status: 'PUBLISHED', accessType: 'FREE', chatEnabled: true } });
  const author = await api.register(`m9an${n}`);
  await prisma.communityMember.create({ data: { communityId: c.id, userId: author.id, role: 'ADMIN', status: 'ACTIVE' } });
  const post = (title: string, body: string) => api.request('POST', `/community/xp/communities/${c.slug}/announcements`, { token: author.token, body: { title, body } });
  return { c, author, post };
}

/** A fingerprint of everything moderation could touch, apart from settings and the audit log. */
async function snapshot() {
  const [holds, reviews, stories, announcements, messages, terms] = await Promise.all([
    prisma.moderationHold.findMany({ select: { id: true, status: true, decidedAt: true, publishedId: true }, orderBy: { id: 'asc' } }),
    prisma.placeReview.findMany({ select: { id: true, status: true }, orderBy: { id: 'asc' } }),
    prisma.story.findMany({ select: { id: true, status: true }, orderBy: { id: 'asc' } }),
    prisma.communityAnnouncement.count(),
    prisma.message.count(),
    prisma.moderationTerm.findMany({ select: { id: true, enabled: true, updatedAt: true }, orderBy: { id: 'asc' } }),
  ]);
  return JSON.stringify({ holds, reviews, stories, announcements, messages, terms });
}

let placeSlug = '';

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
  for (const [term, category] of [[WORD, 'INSULTS'], [WORD2, 'THREATS']]) {
    const r = await api.request('POST', `${BASE}/terms`, { token: owner, body: { term, category } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  await setSwitch(true);
  placeSlug = `m9-place-${stamp}`;
  await prisma.place.create({ data: { slug: placeSlug, name: `M9 place ${stamp}`, status: 'PUBLISHED', publishedAt: new Date() } });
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

describe('1–2. DMs and group chats are untouched (switch ON, every category ON)', () => {
  test('a DM with listed words: delivered word for word, editable/readable as before, no hold, no highlight field', async () => {
    const a = await api.register(`m9da${++n}`);
    const b = await api.register(`m9db${++n}`);
    const conv = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'dm', directKey: [a.id, b.id].sort().join(':'), requestStatus: 'ACCEPTED', requestedById: a.id, members: { create: [{ userId: a.id }, { userId: b.id }] } } });
    const holds = await prisma.moderationHold.count();
    const sent = await api.request('POST', `/messages/${conv.id}/messages`, { token: a.token, body: { body: TEXT } });
    assert.ok(sent.status === 200 || sent.status === 201, JSON.stringify(sent.body));
    assert.equal(sent.body.body, TEXT);
    const read = await api.request('GET', `/messages/${conv.id}`, { token: b.token });
    const got = read.body.items.find((m: { body: string }) => m.body === TEXT);
    assert.ok(got, 'the other person reads exactly what was sent');
    assert.equal(got.wordCheck, undefined);
    assert.equal(await prisma.moderationHold.count(), holds);
  });

  test('community chat, study-group chat: delivered unchanged, no hold', async () => {
    for (const kind of ['COMMUNITY', 'STUDY_GROUP'] as const) {
      n += 1;
      const c = await prisma.community.create({ data: { slug: `m9-chat-${kind.toLowerCase()}-${stamp}-${n}`, name: `M9 chat ${kind} ${n}`, kind, status: 'PUBLISHED', accessType: 'FREE', chatEnabled: true } });
      const m = await api.register(`m9gc${n}`);
      await prisma.communityMember.create({ data: { communityId: c.id, userId: m.id, role: 'MEMBER', status: 'ACTIVE' } });
      const opened = await api.request('POST', '/experience-chats/open', { token: m.token, body: { subjectType: 'COMMUNITY', subjectId: c.id } });
      assert.ok(opened.status < 300, JSON.stringify(opened.body));
      const holds = await prisma.moderationHold.count();
      const r = await api.request('POST', `/experience-chats/${opened.body.id}/messages`, { token: m.token, body: { body: TEXT } });
      assert.ok(r.status === 200 || r.status === 201, `${kind}: ${JSON.stringify(r.body)}`);
      assert.equal(await prisma.moderationHold.count(), holds, kind);
      const saved = await prisma.message.findFirstOrThrow({ where: { conversationId: opened.body.id, userId: m.id } });
      assert.equal(saved.body, TEXT, kind);
      assert.equal(saved.moderatedAt, null, kind);
    }
  });

  test('source guard: no code that creates chat messages uses the word filter, except the announcement route', () => {
    const root = join(__dirname, '..', 'src');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts')) files.push(p);
      }
    };
    walk(root);
    // The word filter itself. (Owner decision, final closure: the chat routes may hold what the sexual-content
    // filter catches through contentScreening's holdPost, checked below, but never use the word filter.)
    const MOD = /services\/(wordFilter|moderationTerms|wordHighlights|heldPostQueue|contentModerationSettings)'|screenPost\(/;
    const HOLD_ONLY = ['routes/groupChats.ts', 'routes/conversations.ts'];
    const messageWriters = files.filter((f) => /\.message\.create\(|\.message\.createMany\(/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(root.length + 1)).sort();
    assert.ok(messageWriters.length >= 5, `found the message writers: ${messageWriters.join(', ')}`);
    for (const f of messageWriters) {
      const src = readFileSync(join(root, f), 'utf8');
      if (f === 'routes/xp.ts') {
        // xp.ts screens community announcements (approved) and posts the announcement's chat copy only once published.
        assert.equal(src.match(/screenPost\(/g)?.length, 1, 'xp.ts screens in exactly one place');
        const at = src.indexOf('screenPost(');
        assert.match(src.slice(Math.max(0, at - 1500), at), /announcement/i, 'that place is the announcement route');
        continue;
      }
      assert.doesNotMatch(src, MOD, `${f} writes chat messages and must not use the word filter`);
      if (!HOLD_ONLY.includes(f)) assert.doesNotMatch(src, /services\/contentScreening'/, `${f} writes chat messages and must not use moderation`);
    }
    // The live socket and the chat routes never touch moderation.
    for (const f of ['realtime/socket.ts', 'routes/messages.ts', 'routes/groupChats.ts', 'routes/conversations.ts', 'routes/gaming.ts', 'routes/gamingHub.ts', 'services/safety.ts']) {
      const src = readFileSync(join(root, f), 'utf8');
      assert.doesNotMatch(src, MOD, f);
      if (!HOLD_ONLY.includes(f)) assert.doesNotMatch(src, /services\/contentScreening'/, f);
    }
  });
});

describe('3–4. stories: staff-written never checked, member-submitted checked', () => {
  test('a staff story created and duplicated through the real admin form has no word check; a member story does', async () => {
    const title = `Staff ${WORD} note ${stamp}`;
    const created = await api.request('POST', '/cc/r/stories', { token: owner, body: { values: { title, body: `Written by the team and it mentions ${WORD} on purpose.`, authorName: 'The team', status: 'DRAFT' } } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal((await prisma.story.findUniqueOrThrow({ where: { id: created.body.id } })).source, 'ADMIN');
    assert.equal(created.body.row?.wordCheck, undefined, 'create reply');
    const detail = await api.request('GET', `/cc/r/stories/${created.body.id}`, { token: owner });
    assert.equal(detail.body.row.wordCheck, undefined, 'detail');
    const dup = await api.request('POST', `/cc/r/stories/${created.body.id}/duplicate`, { token: owner, body: {} });
    assert.equal(dup.status, 201, JSON.stringify(dup.body));
    assert.equal((await prisma.story.findUniqueOrThrow({ where: { id: dup.body.id } })).source, 'ADMIN', 'a copy is staff-written');
    const list = await api.request('GET', `/cc/r/stories?q=${encodeURIComponent(`Staff ${WORD}`)}`, { token: owner });
    assert.ok(list.body.items.length >= 2);
    for (const item of list.body.items) assert.equal(item.wordCheck, undefined, 'list');

    const member = await api.register(`m9st${++n}`);
    const sub = await api.request('POST', '/community/stories', { token: member.token, body: { title: `Member ${WORD} tale ${stamp}`, body: `A long day with a ${WORD} at the gate but the falls were beautiful and calm.` } });
    assert.equal(sub.status, 201);
    const row = await prisma.story.findFirstOrThrow({ where: { userId: member.id } });
    assert.equal(row.source, 'COMMUNITY');
    assert.equal(row.status, 'PENDING_REVIEW', 'not held, not rejected — waits for a person as before');
    const check = (await api.request('GET', `/cc/r/stories/${row.id}`, { token: owner })).body.row.wordCheck;
    assert.ok(check?.on && check.matches.some((m: { term: string }) => m.term === WORD));
  });
});

describe('5–6. place reviews keep their workflow; other review-queue sections are untouched', () => {
  test('the other queue sections carry no highlight fields; place reviews do', async () => {
    const member = await api.register(`m9rv${++n}`);
    assert.equal((await api.request('POST', `/community/places/${placeSlug}/reviews`, { token: member.token, body: { rating: 3, body: `Nice garden, but a ${WORD} at the desk spoiled it.` } })).status, 201);
    const q = await api.request('GET', '/cc/moderation/queue', { token: owner });
    assert.equal(q.status, 200);
    for (const key of ['listings', 'reports', 'applications', 'campaigns']) {
      assert.ok(Array.isArray(q.body[key]), key);
      for (const item of q.body[key]) assert.equal(item.wordCheck, undefined, `${key} has no word check`);
    }
    assert.deepEqual(Object.keys(q.body.counts).sort(), ['applications', 'campaigns', 'listings', 'placeReviews', 'reports'], 'same sections as before');
    const review = q.body.placeReviews.find((r: { body: string }) => r.body.includes(WORD));
    assert.ok(review?.wordCheck?.matches.length, 'place reviews are highlighted');
    assert.equal((await prisma.placeReview.findUniqueOrThrow({ where: { id: review.id } })).status, 'PENDING');
  });
});

describe('7. publish / hide / reject permissions are unchanged', () => {
  test('matrix over the existing routes', async () => {
    const member = await api.register(`m9pm${++n}`);
    const viewOnly = await staffWith('m9view', ['reviews.view', 'stories.view']);
    const editor = await staffWith('m9edit', ['reviews.view', 'reviews.edit', 'stories.view', 'stories.edit']);
    const reviewsAll = await staffWith('m9rall', ['reviews.*']);

    assert.equal((await api.request('POST', `/community/places/${placeSlug}/reviews`, { token: member.token, body: { rating: 4, body: `Good stay overall even with a ${WORD} neighbour next door.` } })).status, 201);
    const rv = await prisma.placeReview.findFirstOrThrow({ where: { userId: member.id } });
    assert.equal((await api.request('POST', `/cc/reviews/${rv.id}`, { token: member.token, body: { status: 'PUBLISHED' } })).status, 403, 'member');
    assert.equal((await api.request('POST', `/cc/reviews/${rv.id}`, { token: viewOnly.token, body: { status: 'PUBLISHED' } })).status, 403, 'view only');
    assert.equal((await api.request('POST', `/cc/reviews/${rv.id}`, { token: editor.token, body: { status: 'HIDDEN' } })).status, 200, 'reviews.edit may decide');

    const st = await prisma.story.create({ data: { slug: `m9-perm-${uniq()}`, title: `Perm ${stamp}`, body: `A member wrote this with ${WORD} inside it.`, authorName: 'X', source: 'COMMUNITY', status: 'PENDING_REVIEW' } });
    assert.equal((await api.request('POST', `/cc/r/stories/${st.id}/status`, { token: viewOnly.token, body: { status: 'PUBLISHED' } })).status, 403, 'stories.view cannot publish');
    assert.equal((await api.request('POST', `/cc/r/stories/${st.id}/status`, { token: editor.token, body: { status: 'PUBLISHED' } })).status, 403, 'stories.edit cannot publish (publish permission, as before)');
    assert.equal((await api.request('POST', `/cc/r/stories/${st.id}/status`, { token: owner, body: { status: 'REJECTED' } })).status, 200, 'owner can reject');

    // Moderation settings: members and plain staff are kept out; reviews.* does not include managing the filter.
    for (const path of ['/settings', '/terms', '/holds', '/history']) assert.equal((await api.request('GET', `${BASE}${path}`, { token: member.token })).status, 403, `member ${path}`);
    assert.equal((await api.request('POST', `${BASE}/test`, { token: member.token, body: { text: 'hi' } })).status, 403);
    assert.equal((await api.request('PUT', `${BASE}/switch`, { token: reviewsAll.token, headers: { 'X-Reauth': reviewsAll.reauth }, body: { enabled: false, reason: 'try', version: (await settings()).version } })).status, 403, 'reviews.* cannot switch');
    assert.equal((await api.request('POST', `${BASE}/terms`, { token: reviewsAll.token, body: { term: `zz${stamp}`, category: 'OTHER' } })).status, 403, 'reviews.* cannot add words');
    assert.equal((await settings()).enabled, true, 'still ON');
  });
});

describe('8–10. switches change only what is marked; they never make a moderation decision', () => {
  test('turning a category off, then the master switch off and on, leaves held posts, reviews and stories exactly as they were', async () => {
    const { post } = await announcer();
    const held = await post(`Held ${stamp}`, `You ${WORD2} people at the meet-up.`);
    assert.equal(held.status, 202, JSON.stringify(held.body));
    const holdId = held.body.holdId as string;

    const before = await snapshot();
    const auditBefore = await prisma.auditLog.count({ where: { entityType: { not: 'content_moderation' } } });

    await setCategory('THREATS', false); // the held post's only category
    assert.equal(await snapshot(), before, 'category off: nothing released, rejected or changed');
    const hold = await api.request('GET', `${BASE}/holds/${holdId}`, { token: owner });
    assert.equal(hold.body.status, 'PENDING', 'still waiting for a person');

    await setSwitch(false);
    assert.equal(await snapshot(), before, 'switch off: nothing published or rejected');
    await setSwitch(true);
    await setCategory('THREATS', true);
    assert.equal(await snapshot(), before, 'switch and category back on: still nothing decided');
    assert.equal(await prisma.auditLog.count({ where: { entityType: { not: 'content_moderation' } } }), auditBefore, 'no other audit entries');

    // Independence: Insults words keep working while Threats is off.
    await setCategory('THREATS', false);
    const t = await api.request('POST', `${BASE}/test`, { token: owner, body: { text: TEXT } });
    assert.deepEqual(t.body.matches.map((m: { term: string }) => m.term), [WORD]);
    assert.deepEqual(t.body.inactiveMatches.map((m: { term: string; why: string }) => [m.term, m.why]), [[WORD2, 'category_off']]);
    await setCategory('THREATS', true);
  });
});

describe('11–12. audit and data', () => {
  test('one audit entry per setting change and per decision; settings changes write nothing else', async () => {
    const settingsAudit = () => prisma.auditLog.count({ where: { entityType: 'content_moderation' } });
    const a0 = await settingsAudit();
    const before = await snapshot();
    await setSwitch(false);
    await setSwitch(true);
    assert.equal(await settingsAudit(), a0 + 2, 'each switch change is audited once');
    assert.equal(await snapshot(), before);

    const member = await api.register(`m9au${++n}`);
    await api.request('POST', `/community/places/${placeSlug}/reviews`, { token: member.token, body: { rating: 5, body: 'Clean rooms and a very kind team, thank you so much.' } });
    const rv = await prisma.placeReview.findFirstOrThrow({ where: { userId: member.id } });
    await api.request('POST', `/cc/reviews/${rv.id}`, { token: owner, body: { status: 'PUBLISHED' } });
    assert.equal(await prisma.auditLog.count({ where: { entityType: 'reviews', entityId: rv.id } }), 1, 'review decision audited once, as before');
  });
});

describe('no exposure of the word list or settings', () => {
  test('public site settings and a member’s own held-post list never contain the words', async () => {
    const site = await api.request('GET', '/public/site');
    assert.equal(site.status, 200);
    const siteText = JSON.stringify(site.body);
    assert.doesNotMatch(siteText, new RegExp(`${WORD}|${WORD2}|contentModeration`, 'i'));

    const { author, post } = await announcer();
    const held = await post(`Mine ${stamp}`, `Some ${WORD} text that waits for review.`);
    assert.equal(held.status, 202);
    assert.doesNotMatch(JSON.stringify(held.body), new RegExp(WORD, 'i'), 'the hold reply does not name the word');
    const mine = await api.request('GET', '/me/held-posts', { token: author.token });
    assert.equal(mine.status, 200);
    const item = mine.body.items.find((i: { id: string }) => i.id === held.body.holdId);
    assert.ok(item);
    assert.equal(item.matches, undefined, 'no matches for the author');
    assert.deepEqual(item.categories, [], 'no categories while waiting');
    // Their own text is shown back to them, but no field outside it names the word.
    const { content, ...rest } = item;
    assert.ok(content);
    assert.doesNotMatch(JSON.stringify(rest), new RegExp(WORD, 'i'));
    const stranger = await api.register(`m9sx${++n}`);
    const theirs = await api.request('GET', '/me/held-posts', { token: stranger.token });
    assert.ok(!theirs.body.items.some((i: { id: string }) => i.id === held.body.holdId), 'not visible to other members');
  });
});

/* ------------------------------------------------------------------ */
/* Fixes made in M9 (found by the M9 review), with their regression tests */
/* ------------------------------------------------------------------ */

describe('M9 fix: approving a held announcement in a large community', () => {
  test('the approval transaction has a longer limit than Prisma’s 5-second default', () => {
    assert.ok(APPROVE_TRANSACTION.timeout >= 30_000, 'approvals may take longer than 5 s in a big community');
    const src = readFileSync(join(__dirname, '../src/services/contentScreening.ts'), 'utf8');
    const approve = src.slice(src.indexOf('export async function approveHold'), src.indexOf('export async function rejectHold'));
    assert.match(approve, /\}, APPROVE_TRANSACTION\)/, 'approveHold passes the longer limit to its transaction');
  });

  test('every active member is added to the community chat, once, when it is approved', async () => {
    const { c, author, post } = await announcer();
    const MEMBERS = 300;
    const tag = uniq();
    const ids = Array.from({ length: MEMBERS }, (_, i) => `m9big${tag}u${i}`);
    await prisma.user.createMany({ data: ids.map((id) => ({ id, email: `${id}@test.local`, passwordHash: 'x', name: 'Member' })) });
    await prisma.communityMember.createMany({ data: ids.map((userId) => ({ communityId: c.id, userId, role: 'MEMBER', status: 'ACTIVE' })) });
    const held = await post('Big community', `hello ${WORD}`);
    assert.equal(held.status, 202, JSON.stringify(held.body));
    const messagesBefore = await prisma.message.count();
    const r = await api.request('POST', `${BASE}/holds/${held.body.holdId}/approve`, { token: owner, body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await prisma.moderationHold.findUnique({ where: { id: held.body.holdId } }))?.status, 'APPROVED');
    const conv = await prisma.conversation.findUnique({ where: { subjectType_subjectId: { subjectType: 'COMMUNITY', subjectId: c.id } } });
    assert.ok(conv);
    const members = await prisma.conversationMember.findMany({ where: { conversationId: conv!.id }, select: { userId: true } });
    assert.equal(members.length, MEMBERS, 'every other active member, and only them');
    assert.ok(!members.some((m) => m.userId === author.id));
    assert.equal(await prisma.message.count(), messagesBefore + 1, 'one chat copy of the announcement');
  });
});

describe('M9 fix: the author never learns which moderator decided', () => {
  test('withdrawing an already-rejected post says so without the moderator’s name; moderators still see it', async () => {
    const mod = await staffWith('m9mod', ['reviews.view', 'reviews.edit']);
    const modName = (await prisma.user.findUnique({ where: { id: mod.id }, select: { name: true } }))!.name;
    const { author, post } = await announcer();
    const held = await post('Withdraw me', `hello ${WORD}`);
    assert.equal(held.status, 202, JSON.stringify(held.body));
    const rejected = await api.request('POST', `${BASE}/holds/${held.body.holdId}/reject`, { token: mod.token, body: { reason: REJECT_REASON_KEYS[0] } });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.body));

    const w = await api.request('POST', `/me/held-posts/${held.body.holdId}/withdraw`, { token: author.token });
    assert.equal(w.status, 409, JSON.stringify(w.body));
    assert.match(w.body.error.message, /already rejected/);
    assert.ok(!w.body.error.message.includes(modName), 'no moderator name for the author');
    assert.ok(!w.body.error.message.includes(' by '), 'no "by …" at all');

    const again = await api.request('POST', `${BASE}/holds/${held.body.holdId}/approve`, { token: owner, body: {} });
    assert.equal(again.status, 409, JSON.stringify(again.body));
    assert.ok(again.body.error.message.includes(`by ${modName}`), 'moderators still see who decided');
  });
});
