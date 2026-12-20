import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { CONTENT_MODERATION_KEY, clearContentModerationCache } from '../src/services/contentModerationSettings';
import { clearWordFilterCache } from '../src/services/moderationTerms';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi } from './helpers';

/**
 * M8 — matched-word highlights in the EXISTING Stories and Place Reviews
 * queues. These items already wait for a person, so the word filter only
 * marks words (with their category); it never holds, hides or rejects them.
 *
 * Covered here, over HTTP:
 *  - the full place-review workflow (member submits → queue → Publish / Hide,
 *    audited) and the full story workflow (member submits → list → detail →
 *    publish / reject, audited) still work exactly as before;
 *  - highlights follow the master switch, the category switches and each
 *    word's own on/off;
 *  - nothing is held, no status moves, no new queue appears;
 *  - permissions are unchanged (since M11, story highlights also need
 *    stories.publish + reviews.view); chats and DMs are not touched.
 *
 * Only made-up test words are used (never the starter list).
 */

let api: Api;
let owner: string;
let ownerReauth: string;
const stamp = Date.now().toString(36).slice(-6);
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let n = 0;

const WORD = 'snorgleplex'; // INSULTS
const WORD2 = 'grimbaldash'; // THREATS
const BASE = '/cc/content-moderation';

type Highlight = { field: string; term: string; category: string; categoryLabel: string; start: number; end: number; found: string };
type Check = { on: boolean; matches: Highlight[]; categories: { key: string; label: string }[] };

async function staffWith(prefix: string, permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${uniq()}@test.local`;
  const created = await api.request('POST', '/cc/people/staff', { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  return { id: created.body.id as string, token: await api.login(email, password) };
}

const settings = async () => (await api.request('GET', `${BASE}/settings`, { token: owner })).body;
async function setSwitch(enabled: boolean) {
  const s = await settings();
  const r = await api.request('PUT', `${BASE}/switch`, { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { enabled, reason: 'M8 highlight test', version: s.version } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}
async function setCategory(key: string, on: boolean) {
  const s = await settings();
  const r = await api.request('PUT', `${BASE}/categories`, { token: owner, body: { categories: { [key]: on }, version: s.version } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}
async function addWord(term: string, category: string) {
  const r = await api.request('POST', `${BASE}/terms`, { token: owner, body: { term, category } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.id as string;
}

let placeSlug = '';
async function submitReview(body: string) {
  n += 1;
  const member = await api.register(`m8rv${n}`);
  const r = await api.request('POST', `/community/places/${placeSlug}/reviews`, { token: member.token, body: { rating: 4, body } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const row = await prisma.placeReview.findFirstOrThrow({ where: { userId: member.id } });
  return { member, row };
}
async function submitStory(title: string, body: string) {
  n += 1;
  const member = await api.register(`m8st${n}`);
  const r = await api.request('POST', '/community/stories', { token: member.token, body: { title, body } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const row = await prisma.story.findFirstOrThrow({ where: { userId: member.id } });
  return { member, row };
}

const queueReview = async (id: string, token = owner) => {
  const q = await api.request('GET', '/cc/moderation/queue', { token });
  assert.equal(q.status, 200, JSON.stringify(q.body));
  return { body: q.body, item: (q.body.placeReviews as { id: string; wordCheck: Check }[]).find((r) => r.id === id) };
};
const listReview = async (id: string, token = owner) => {
  const r = await api.request('GET', '/cc/reviews?status=PENDING', { token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (r.body as { id: string; wordCheck: Check }[]).find((x) => x.id === id);
};
const listStory = async (title: string, token = owner) => {
  const r = await api.request('GET', `/cc/r/stories?q=${encodeURIComponent(title)}`, { token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (r.body.items as { id: string; title: string; wordCheck?: Check }[]).find((x) => x.title === title);
};
const storyDetail = async (id: string, token = owner) => {
  const r = await api.request('GET', `/cc/r/stories/${id}`, { token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.row as { id: string; status: string; wordCheck?: Check };
};
const holdCount = () => prisma.moderationHold.count();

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
  placeSlug = `m8-place-${stamp}`;
  await prisma.place.create({ data: { slug: placeSlug, name: `M8 test place ${stamp}`, status: 'PUBLISHED', publishedAt: new Date() } });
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

describe('switch OFF (the default): no highlights, workflows unchanged', () => {
  test('the switch starts OFF; a listed word is not marked anywhere and the queue says highlights are off', async () => {
    assert.equal((await settings()).enabled, false, 'starts OFF');
    await addWord(WORD, 'INSULTS'); // listed, but the switch is OFF

    const { row: review } = await submitReview(`Lovely views but the waiter was a ${WORD} to us.`);
    const { body, item } = await queueReview(review.id);
    assert.deepEqual(body.wordFilter, { on: false });
    assert.ok(item, 'the review is in the existing queue');
    assert.deepEqual(item!.wordCheck, { on: false, matches: [], categories: [] });
    assert.deepEqual((await listReview(review.id))!.wordCheck, { on: false, matches: [], categories: [] });

    const title = `Off story ${stamp}`;
    const { row: story } = await submitStory(title, `We met a ${WORD} on the road to Moshi and the rest of the trip went well.`);
    assert.deepEqual((await listStory(title))!.wordCheck, { on: false, matches: [], categories: [] });
    assert.deepEqual((await storyDetail(story.id)).wordCheck, { on: false, matches: [], categories: [] });
    assert.equal(await holdCount(), 0, 'nothing held');
  });
});

describe('switch ON: detected words and categories are shown, nothing is held', () => {
  before(async () => {
    await setSwitch(true);
    await addWord(WORD2, 'THREATS');
  });

  test('place review: words, categories, labels and exact positions in the queue and the reviews list', async () => {
    const body = `Great food. The guard said he would ${WORD2} us and called my friend a ${WORD}.`;
    const holds = await holdCount();
    const { row } = await submitReview(body);
    assert.equal(row.status, 'PENDING', 'still waits for a person');
    assert.equal(await holdCount(), holds, 'no hold is created');

    const { body: q, item } = await queueReview(row.id);
    assert.deepEqual(q.wordFilter, { on: true });
    const check = item!.wordCheck;
    assert.equal(check.on, true);
    assert.deepEqual(check.matches.map((m) => m.term).sort(), [WORD, WORD2].sort());
    for (const m of check.matches) {
      assert.equal(m.field, 'body');
      assert.equal(body.slice(m.start, m.end).toLowerCase(), m.term, 'offsets point at the word');
      assert.equal(m.found, body.slice(m.start, m.end));
    }
    const byTerm = Object.fromEntries(check.matches.map((m) => [m.term, m]));
    assert.equal(byTerm[WORD].category, 'INSULTS');
    assert.equal(byTerm[WORD2].category, 'THREATS');
    assert.ok(byTerm[WORD].categoryLabel.length > 3 && byTerm[WORD].categoryLabel !== 'INSULTS', 'a readable label');
    assert.deepEqual(check.categories.map((c) => c.key).sort(), ['INSULTS', 'THREATS']);

    assert.deepEqual((await listReview(row.id))!.wordCheck, check, 'same result in GET /cc/reviews');
    assert.equal((await prisma.placeReview.findUniqueOrThrow({ where: { id: row.id } })).status, 'PENDING', 'listing moved nothing');
  });

  test('a clean review has an empty check', async () => {
    const { row } = await submitReview('Friendly staff and a quiet garden, we will come back.');
    const { item } = await queueReview(row.id);
    assert.deepEqual(item!.wordCheck, { on: true, matches: [], categories: [] });
  });

  test('member story: words in the title and the body, in the list and the detail; staff stories are not checked', async () => {
    const title = `The ${WORD} of Arusha ${stamp}`;
    const body = `Our driver was a ${WORD} but the mountain was worth it, every single step of the way.`;
    const holds = await holdCount();
    const { row } = await submitStory(title, body);
    assert.equal(row.status, 'PENDING_REVIEW');
    assert.equal(row.source, 'COMMUNITY');
    assert.equal(await holdCount(), holds, 'no hold is created');

    const listed = await listStory(title);
    assert.ok(listed?.wordCheck?.on);
    const fields = listed!.wordCheck!.matches.map((m) => m.field).sort();
    assert.deepEqual(fields, ['body', 'excerpt', 'title'], 'title, summary and body are all marked');
    const values: Record<string, string> = { title, excerpt: row.excerpt ?? '', body };
    for (const m of listed!.wordCheck!.matches) {
      assert.equal(m.term, WORD);
      assert.equal(m.category, 'INSULTS');
      assert.equal(values[m.field].slice(m.start, m.end).toLowerCase(), WORD);
    }
    const detail = await storyDetail(row.id);
    assert.deepEqual(detail.wordCheck, listed!.wordCheck);
    assert.equal(detail.status, 'PENDING_REVIEW', 'listing moved nothing');

    // A story written by staff (not a member submission) is not checked.
    const staffTitle = `Staff ${WORD} story ${stamp}`;
    await prisma.story.create({ data: { slug: `m8-staff-${uniq()}`, title: staffTitle, body: `Written by the team with ${WORD} in it.`, authorName: 'Team', source: 'ADMIN', status: 'DRAFT' } });
    const staffRow = await listStory(staffTitle);
    assert.ok(staffRow, 'listed');
    assert.equal(staffRow!.wordCheck, undefined, 'no word check on staff stories');
  });

  test('category OFF: its words are not marked; back ON: marked again', async () => {
    const body = `They threatened to ${WORD2} the whole table and called me a ${WORD}.`;
    const { row } = await submitReview(body);
    await setCategory('THREATS', false);
    let check = (await queueReview(row.id)).item!.wordCheck;
    assert.deepEqual(check.matches.map((m) => m.term), [WORD], 'only the Insults word');
    assert.deepEqual(check.categories.map((c) => c.key), ['INSULTS']);
    await setCategory('THREATS', true);
    check = (await queueReview(row.id)).item!.wordCheck;
    assert.deepEqual(check.matches.map((m) => m.term).sort(), [WORD, WORD2].sort());
  });

  test('a word switched off in the library is not marked', async () => {
    const extra = `wobbleqrunk${stamp.replace(/[0-9]/g, 'x')}`;
    const id = await addWord(extra, 'SEXUAL_HARASSMENT');
    const title = `Library toggle ${stamp}`;
    const { row } = await submitStory(title, `A long day out with a ${extra} at the gate, but the falls were beautiful.`);
    assert.ok((await storyDetail(row.id)).wordCheck!.matches.some((m) => m.term === extra));
    const off = await api.request('PATCH', `${BASE}/terms/${id}`, { token: owner, body: { enabled: false, reason: 'M8 test' } });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.ok(!(await storyDetail(row.id)).wordCheck!.matches.some((m) => m.term === extra));
  });
});

describe('the existing review workflows still work (regression)', () => {
  test('place review: Publish, Hide and back to pending via the existing route, each audited', async () => {
    const { row } = await submitReview(`The guide was a ${WORD} but the hike itself was superb.`);
    const pub = await api.request('POST', `/cc/reviews/${row.id}`, { token: owner, body: { status: 'PUBLISHED' } });
    assert.equal(pub.status, 200, JSON.stringify(pub.body));
    assert.equal(pub.body.status, 'PUBLISHED', 'a flagged review can still be published by a person');
    const audit = await prisma.auditLog.findFirst({ where: { entityType: 'reviews', entityId: row.id }, orderBy: { createdAt: 'desc' } });
    assert.ok(audit, 'audited as before');
    assert.equal(audit!.summary, 'Review → PUBLISHED');
    assert.ok(!(await queueReview(row.id)).item, 'leaves the queue once decided');

    const hide = await api.request('POST', `/cc/reviews/${row.id}`, { token: owner, body: { status: 'HIDDEN' } });
    assert.equal(hide.status, 200);
    assert.equal((await prisma.placeReview.findUniqueOrThrow({ where: { id: row.id } })).status, 'HIDDEN');
    assert.equal(await prisma.auditLog.count({ where: { entityType: 'reviews', entityId: row.id } }), 2);

    // Sent back to pending: it returns to the same queue, still highlighted.
    const back = await api.request('POST', `/cc/reviews/${row.id}`, { token: owner, body: { status: 'PENDING' } });
    assert.equal(back.status, 200);
    assert.ok((await queueReview(row.id)).item!.wordCheck.matches.length >= 1);
    assert.equal(await prisma.moderationHold.count({ where: { contextId: row.id } }), 0);
  });

  test('story: publish and reject via the existing status route, audited, published story gets publishedAt', async () => {
    const title = `Publish me ${stamp}`;
    const { row } = await submitStory(title, `We camped near a ${WORD} of a baboon troop and loved every minute of the night.`);
    const pub = await api.request('POST', `/cc/r/stories/${row.id}/status`, { token: owner, body: { status: 'PUBLISHED' } });
    assert.equal(pub.status, 200, JSON.stringify(pub.body));
    const saved = await prisma.story.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(saved.status, 'PUBLISHED');
    assert.ok(saved.publishedAt, 'publishedAt set as before');
    assert.ok(pub.body.row.wordCheck?.matches.length >= 1, 'the saved row keeps its highlights');
    const audit = await prisma.auditLog.findFirst({ where: { entityType: 'stories', entityId: row.id, action: 'status' } });
    assert.ok(audit && /PENDING_REVIEW to PUBLISHED/.test(audit.summary));

    const title2 = `Reject me ${stamp}`;
    const { row: row2 } = await submitStory(title2, `Another tale with a ${WORD} that the team decides to turn down politely.`);
    const rej = await api.request('POST', `/cc/r/stories/${row2.id}/status`, { token: owner, body: { status: 'REJECTED', note: 'Not for the site' } });
    assert.equal(rej.status, 200, JSON.stringify(rej.body));
    assert.equal((await prisma.story.findUniqueOrThrow({ where: { id: row2.id } })).status, 'REJECTED');

    // Editing through the existing form still works and keeps highlights in the reply.
    const edit = await api.request('PATCH', `/cc/r/stories/${row2.id}`, { token: owner, body: { values: { title: `${title2} edited` } } });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.ok(edit.body.row.wordCheck, 'the edit reply carries the word check');
    assert.equal(await holdCount(), 0, 'no holds anywhere from stories or reviews');
  });

  test('the switch going OFF clears highlights but never publishes, hides or rejects anything', async () => {
    const { row } = await submitReview(`Rude ${WORD} at reception, otherwise a decent stay overall.`);
    const title = `Off again ${stamp}`;
    const { row: story } = await submitStory(title, `A ${WORD} sold us fake tickets but the park staff fixed it quickly.`);
    await setSwitch(false);
    assert.deepEqual((await queueReview(row.id)).item!.wordCheck, { on: false, matches: [], categories: [] });
    assert.deepEqual((await storyDetail(story.id)).wordCheck, { on: false, matches: [], categories: [] });
    assert.equal((await prisma.placeReview.findUniqueOrThrow({ where: { id: row.id } })).status, 'PENDING');
    assert.equal((await prisma.story.findUniqueOrThrow({ where: { id: story.id } })).status, 'PENDING_REVIEW');
    await setSwitch(true);
  });
});

describe('permissions are unchanged', () => {
  test('reviews.view sees place reviews (with highlights); reviews.edit is still needed to decide', async () => {
    const { row } = await submitReview(`Called the cook a ${WORD}, sorry, but the chips were cold.`);
    const viewer = await staffWith('m8rview', ['reviews.view']);
    const seen = await queueReview(row.id, viewer.token);
    assert.ok(seen.item?.wordCheck.matches.length, 'a viewer sees the highlights');
    assert.ok(await listReview(row.id, viewer.token));
    assert.equal((await api.request('POST', `/cc/reviews/${row.id}`, { token: viewer.token, body: { status: 'PUBLISHED' } })).status, 403);
    assert.equal((await prisma.placeReview.findUniqueOrThrow({ where: { id: row.id } })).status, 'PENDING');
  });

  test('staff without reviews.view get no place reviews; without stories.view no stories', async () => {
    const other = await staffWith('m8noview', ['activities.view']);
    const q = await api.request('GET', '/cc/moderation/queue', { token: other.token });
    assert.equal(q.status, 200);
    assert.deepEqual(q.body.placeReviews, [], 'no place reviews without reviews.view');
    assert.equal((await api.request('GET', '/cc/reviews', { token: other.token })).status, 403);
    assert.equal((await api.request('GET', '/cc/r/stories', { token: other.token })).status, 403);
    const member = await api.register(`m8mem${++n}`);
    assert.equal((await api.request('GET', '/cc/moderation/queue', { token: member.token })).status, 403);
    assert.equal((await api.request('GET', '/cc/r/stories', { token: member.token })).status, 403);
  });

  test('stories.view can read the story but not its highlights or publish; stories.publish can publish', async () => {
    const title = `Perm story ${stamp}`;
    const { row } = await submitStory(title, `The ${WORD} at the border took ages, but we made it to Zanzibar in the end.`);
    const reader = await staffWith('m8sview', ['stories.view']);
    const seen = await storyDetail(row.id, reader.token);
    assert.equal(seen.id, row.id, 'stories.view still opens the story');
    assert.equal(seen.status, 'PENDING_REVIEW');
    assert.equal(seen.wordCheck, undefined, 'matched words need stories.publish and reviews.view (M11)');
    const reviewer = await staffWith('m8srev', ['stories.view', 'stories.publish', 'reviews.view']);
    assert.ok((await storyDetail(row.id, reviewer.token)).wordCheck?.matches.length);
    assert.equal((await api.request('POST', `/cc/r/stories/${row.id}/status`, { token: reader.token, body: { status: 'PUBLISHED' } })).status, 403);
    const publisher = await staffWith('m8spub', ['stories.view', 'stories.edit', 'stories.publish']);
    assert.equal((await api.request('POST', `/cc/r/stories/${row.id}/status`, { token: publisher.token, body: { status: 'PUBLISHED' } })).status, 200);
  });

  test('reviews.word_filter is not needed to see highlights (they are part of the existing queues)', async () => {
    const { row } = await submitReview(`Honestly a ${WORD} of a manager, but the pool was clean and warm.`);
    const plain = await staffWith('m8plain', ['reviews.view', 'reviews.edit']);
    assert.ok((await queueReview(row.id, plain.token)).item?.wordCheck.matches.length);
  });
});

describe('scope: no new queue, chats and other surfaces untouched', () => {
  test('other resources carry no word check', async () => {
    const places = await api.request('GET', '/cc/r/places?take=5', { token: owner });
    assert.equal(places.status, 200);
    for (const item of places.body.items) assert.equal(item.wordCheck, undefined);
  });

  test('a DM with a listed word is delivered unchanged and nothing is held', async () => {
    const a = await api.register(`m8da${++n}`);
    const b = await api.register(`m8db${++n}`);
    const conv = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'dm', directKey: [a.id, b.id].sort().join(':'), requestStatus: 'ACCEPTED', requestedById: a.id, members: { create: [{ userId: a.id }, { userId: b.id }] } } });
    const text = `haha you ${WORD}, I will ${WORD2} you at FIFA tonight`;
    const before = await holdCount();
    const r = await api.request('POST', `/messages/${conv.id}/messages`, { token: a.token, body: { body: text } });
    assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.body));
    assert.equal(r.body.body, text);
    assert.equal(r.body.wordCheck, undefined);
    assert.equal(await holdCount(), before);
  });

  test('only the three existing review routes use the highlighter; chat code does not', () => {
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
    const users = files
      .filter((f) => !f.endsWith('wordHighlights.ts') && /wordHighlights/.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(root.length + 1))
      .sort();
    assert.deepEqual(users, ['routes/cc/moderation.ts', 'routes/cc/operations.ts', 'routes/cc/resources.ts']);
    // The highlighter writes nothing: no prisma writes, no audit, no status changes.
    const src = readFileSync(join(root, 'services', 'wordHighlights.ts'), 'utf8');
    assert.doesNotMatch(src, /prisma|audit\(|\.update\(|\.create\(|\.delete/);
  });
});
