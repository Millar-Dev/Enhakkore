import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { DEFAULT_ROLES } from '@enhakkore/shared';
import { CONTENT_MODERATION_KEY, clearContentModerationCache } from '../src/services/contentModerationSettings';
import { clearWordFilterCache } from '../src/services/moderationTerms';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi } from './helpers';

/**
 * M11 — who may see matched-word details on member stories.
 *
 * Seeing a story (stories.view) still shows the story exactly as before. The
 * matched-word details (which listed words a story contains, where, and their
 * categories) are moderation information: they are shown only to staff who
 * may decide on the story (stories.publish) AND may see the word library
 * (reviews.view). This is enforced by the API: the field is simply absent for
 * everyone else, in every reply (list, detail, save, status change).
 *
 * Story review, approval, rejection and audit are unchanged. Only made-up
 * test words are used (never the starter list), and the switch ends OFF.
 */

let api: Api;
let owner: string;
let ownerReauth: string;
const stamp = Date.now().toString(36).slice(-6);
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let n = 0;

const WORD = 'flumbertrask'; // INSULTS
const BASE = '/cc/content-moderation';

type Staff = { id: string; token: string };
async function staffWith(prefix: string, permissions: string[]): Promise<Staff> {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${uniq()}@test.local`;
  const created = await api.request('POST', '/cc/people/staff', { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  return { id: created.body.id as string, token: await api.login(email, password) };
}
const defaultRole = (name: string) => {
  const role = DEFAULT_ROLES.find((r) => r.name === name);
  assert.ok(role, `default role ${name}`);
  return role!.permissions;
};

const settings = async () => (await api.request('GET', `${BASE}/settings`, { token: owner })).body;
async function setSwitch(enabled: boolean) {
  const s = await settings();
  const r = await api.request('PUT', `${BASE}/switch`, { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { enabled, reason: 'M11 story permission test', version: s.version } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

async function memberStory(label: string) {
  n += 1;
  const member = await api.register(`m11st${n}`);
  const title = `M11 ${label} ${stamp} ${n}`;
  const body = `On the road to Arusha we met a ${WORD} at the gate, but the rest of the day was lovely.`;
  const r = await api.request('POST', '/community/stories', { token: member.token, body: { title, body } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const row = await prisma.story.findFirstOrThrow({ where: { userId: member.id } });
  assert.equal(row.source, 'COMMUNITY');
  assert.equal(row.status, 'PENDING_REVIEW');
  return { row, title, body };
}

const list = (title: string, token: string) => api.request('GET', `/cc/r/stories?q=${encodeURIComponent(title)}`, { token });
const detail = (id: string, token: string) => api.request('GET', `/cc/r/stories/${id}`, { token });

/** Nothing in the reply may carry moderation details (the story text itself is ordinary content). */
function assertNoModerationDetails(body: unknown, label: string) {
  const json = JSON.stringify(body);
  assert.ok(!json.includes('"wordCheck"'), `${label}: no wordCheck field`);
  assert.ok(!json.includes('"categoryLabel"'), `${label}: no category labels`);
  assert.ok(!json.includes('INSULTS'), `${label}: no category keys`);
}
function assertHasMatches(row: { wordCheck?: { on: boolean; matches: { term: string; category: string }[] } }, label: string) {
  assert.ok(row.wordCheck?.on, `${label}: highlights on`);
  assert.ok(row.wordCheck!.matches.some((m) => m.term === WORD && m.category === 'INSULTS'), `${label}: the listed word is marked`);
}

let roles: Record<string, Staff> = {};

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
  const t = await api.request('POST', `${BASE}/terms`, { token: owner, body: { term: WORD, category: 'INSULTS' } });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  await setSwitch(true);

  roles = {
    viewOnly: await staffWith('m11view', ['stories.view']),
    viewEdit: await staffWith('m11edit', ['stories.view', 'stories.edit']),
    publisherNoLibrary: await staffWith('m11pub', ['stories.view', 'stories.edit', 'stories.publish']),
    libraryNoPublish: await staffWith('m11lib', ['stories.view', 'stories.edit', 'reviews.view', 'reviews.edit']),
    authorised: await staffWith('m11ok', ['stories.view', 'stories.edit', 'stories.publish', 'reviews.view']),
    contentManager: await staffWith('m11cm', defaultRole('Content Manager')),
    communityManager: await staffWith('m11com', defaultRole('Community Manager')),
    generalAdmin: await staffWith('m11ga', defaultRole('General Admin')),
    reviewsOnly: await staffWith('m11rev', ['reviews.view', 'reviews.edit']),
  };
});

after(async () => {
  await setSwitch(false);
  assert.equal((await settings()).enabled, false, 'the switch is left OFF');
  await prisma.moderationHold.deleteMany({});
  await prisma.moderationTerm.deleteMany({});
  await prisma.platformSetting.deleteMany({ where: { key: CONTENT_MODERATION_KEY } });
  clearContentModerationCache();
  clearWordFilterCache();
  await api.close();
});

/* ------------------------------------------------------------------ */

describe('reading stories: ordinary access unchanged, matched words only for authorised reviewers', () => {
  const UNAUTHORISED = ['viewOnly', 'viewEdit', 'publisherNoLibrary', 'libraryNoPublish'] as const;
  const AUTHORISED = ['authorised', 'contentManager', 'communityManager', 'generalAdmin'] as const;

  test('staff who may view stories but not review them see the story, never the matched words', async () => {
    const { row, title, body } = await memberStory('read-unauth');
    for (const key of UNAUTHORISED) {
      const l = await list(title, roles[key]!.token);
      assert.equal(l.status, 200, `${key} list`);
      const item = l.body.items.find((i: { id: string }) => i.id === row.id);
      assert.ok(item, `${key}: the story is listed`);
      assert.equal(item.title, title, `${key}: title shown`);
      assertNoModerationDetails(l.body, `${key} list`);

      const d = await detail(row.id, roles[key]!.token);
      assert.equal(d.status, 200, `${key} detail`);
      assert.equal(d.body.values.body, body, `${key}: full story text shown, as before`);
      assert.equal(d.body.row.status, 'PENDING_REVIEW');
      assertNoModerationDetails(d.body, `${key} detail`);
    }
  });

  test('staff who may decide on stories and see the word library get the matched words (custom and default roles, and the owner)', async () => {
    const { row, title } = await memberStory('read-auth');
    for (const key of AUTHORISED) {
      const l = await list(title, roles[key]!.token);
      assert.equal(l.status, 200, `${key} list`);
      assertHasMatches(l.body.items.find((i: { id: string }) => i.id === row.id), `${key} list`);
      const d = await detail(row.id, roles[key]!.token);
      assert.equal(d.status, 200, `${key} detail`);
      assertHasMatches(d.body.row, `${key} detail`);
    }
    assertHasMatches((await detail(row.id, owner)).body.row, 'owner detail');
  });

  test('staff without stories.view still cannot open stories at all; members neither', async () => {
    const { row } = await memberStory('no-access');
    assert.equal((await api.request('GET', '/cc/r/stories', { token: roles.reviewsOnly!.token })).status, 403);
    assert.equal((await detail(row.id, roles.reviewsOnly!.token)).status, 403);
    const member = await api.register(`m11mem${++n}`);
    assert.equal((await api.request('GET', '/cc/r/stories', { token: member.token })).status, 403);
    assert.equal((await detail(row.id, member.token)).status, 403);
  });

  test('staff-written stories are still never checked, even for authorised reviewers', async () => {
    const created = await api.request('POST', '/cc/r/stories', { token: roles.contentManager!.token, body: { values: { title: `M11 staff ${stamp}`, body: `Team note that names ${WORD} on purpose.`, authorName: 'The team', status: 'DRAFT' } } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.row.wordCheck, undefined);
    assert.equal((await detail(created.body.id, roles.contentManager!.token)).body.row.wordCheck, undefined);
  });
});

describe('saving and deciding: workflow and audit unchanged, replies follow the same rule', () => {
  test('an editor without review rights can still edit; the reply carries no matched words', async () => {
    const { row, title } = await memberStory('edit-unauth');
    const r = await api.request('PATCH', `/cc/r/stories/${row.id}`, { token: roles.viewEdit!.token, body: { values: { title: `${title} edited` } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assertNoModerationDetails(r.body, 'edit reply');
    assert.equal((await prisma.story.findUniqueOrThrow({ where: { id: row.id } })).title, `${title} edited`);
  });

  test('a publisher without the word library can still approve and reject (audited); replies carry no matched words', async () => {
    const a = await memberStory('pub-approve');
    const ok = await api.request('POST', `/cc/r/stories/${a.row.id}/status`, { token: roles.publisherNoLibrary!.token, body: { status: 'PUBLISHED' } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assertNoModerationDetails(ok.body, 'approve reply');
    assert.equal((await prisma.story.findUniqueOrThrow({ where: { id: a.row.id } })).status, 'PUBLISHED');
    const audit = await prisma.auditLog.findFirst({ where: { entityType: 'stories', entityId: a.row.id, action: 'status' } });
    assert.ok(audit, 'approval audited as before');
    assert.equal(audit!.actorId, roles.publisherNoLibrary!.id);

    const b = await memberStory('pub-reject');
    const no = await api.request('POST', `/cc/r/stories/${b.row.id}/status`, { token: roles.publisherNoLibrary!.token, body: { status: 'REJECTED', note: 'Not for the site' } });
    assert.equal(no.status, 200, JSON.stringify(no.body));
    assertNoModerationDetails(no.body, 'reject reply');
    assert.equal((await prisma.story.findUniqueOrThrow({ where: { id: b.row.id } })).status, 'REJECTED');
    assert.ok(await prisma.auditLog.findFirst({ where: { entityType: 'stories', entityId: b.row.id, action: 'status' } }), 'rejection audited as before');
  });

  test('permission to decide is unchanged: view or edit alone still cannot publish', async () => {
    const { row } = await memberStory('cannot-publish');
    for (const key of ['viewOnly', 'viewEdit', 'libraryNoPublish'] as const) {
      assert.equal((await api.request('POST', `/cc/r/stories/${row.id}/status`, { token: roles[key]!.token, body: { status: 'PUBLISHED' } })).status, 403, key);
    }
    assert.equal((await prisma.story.findUniqueOrThrow({ where: { id: row.id } })).status, 'PENDING_REVIEW');
  });

  test('an authorised reviewer keeps the matched words in edit and decision replies', async () => {
    const { row, title } = await memberStory('auth-save');
    const e = await api.request('PATCH', `/cc/r/stories/${row.id}`, { token: roles.authorised!.token, body: { values: { title: `${title} tidied` } } });
    assert.equal(e.status, 200, JSON.stringify(e.body));
    assertHasMatches(e.body.row, 'edit reply');
    const s = await api.request('POST', `/cc/r/stories/${row.id}/status`, { token: roles.authorised!.token, body: { status: 'PUBLISHED' } });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assertHasMatches(s.body.row, 'decision reply');
  });

  test('reading or deciding never holds anything or changes another story', async () => {
    assert.equal(await prisma.moderationHold.count(), 0);
  });
});

describe('switch OFF and other queues', () => {
  test('with the switch OFF, authorised reviewers see "highlights off"; others still get no field at all', async () => {
    const { row } = await memberStory('switch-off');
    await setSwitch(false);
    try {
      assert.deepEqual((await detail(row.id, roles.authorised!.token)).body.row.wordCheck, { on: false, matches: [], categories: [] });
      const d = await detail(row.id, roles.viewOnly!.token);
      assert.equal(d.status, 200);
      assertNoModerationDetails(d.body, 'switch off, view only');
    } finally {
      await setSwitch(true);
    }
  });

  test('place reviews in the moderation queue are unchanged for reviews.view staff', async () => {
    const place = await prisma.place.create({ data: { slug: `m11-place-${uniq()}`, name: `M11 place ${stamp}`, status: 'PUBLISHED', publishedAt: new Date() } });
    const member = await api.register(`m11rv${++n}`);
    assert.equal((await api.request('POST', `/community/places/${place.slug}/reviews`, { token: member.token, body: { rating: 4, body: `Great pool, though the guard was a ${WORD} to us.` } })).status, 201);
    const q = await api.request('GET', '/cc/moderation/queue', { token: roles.reviewsOnly!.token });
    assert.equal(q.status, 200);
    const review = q.body.placeReviews.find((r: { body: string }) => r.body.includes(WORD));
    assert.ok(review?.wordCheck?.matches.length, 'place reviews still highlighted for reviews.view');
  });
});
