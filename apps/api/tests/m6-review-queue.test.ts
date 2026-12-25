import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { heldPostStatusMessage } from '@enhakkore/shared';
import { CONTENT_MODERATION_KEY, clearContentModerationCache } from '../src/services/contentModerationSettings';
import { clearWordFilterCache } from '../src/services/moderationTerms';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi } from './helpers';

/**
 * M6 — the held-post review queue: listing and filtering for moderators,
 * approve and reject over HTTP with permission checks, concurrency, the
 * author's own "posts waiting for review" list and withdraw, notifications
 * and audit records, and staff-authored group resources.
 *
 * Only made-up test words are used (never the starter list).
 */

let api: Api;
let owner: string;
let ownerReauth: string;
let ownerId: string;
let moderator: { id: string; token: string };
let moderator2: { id: string; token: string };
let viewer: { id: string; token: string };
const stamp = Date.now().toString(36).slice(-6);
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let n = 0;
const hoursSeen = new Set<string>();

const WORD = 'blorptastic'; // INSULTS
const WORD2 = 'zangwhizzle'; // THREATS
const Q = '/cc/content-moderation/holds';

async function staffWith(prefix: string, permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${uniq()}@test.local`;
  const created = await api.request('POST', '/cc/people/staff', { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  return { id: created.body.id as string, token: await api.login(email, password) };
}
const person = (prefix: string) => api.register(`${prefix}${++n}`);
async function community(kind: 'COMMUNITY' | 'STUDY_GROUP') {
  n += 1;
  return prisma.community.create({ data: { slug: `m6-${kind.toLowerCase()}-${stamp}-${n}`, name: `M6 ${kind} ${stamp} ${n}`, kind, status: 'PUBLISHED', accessType: 'FREE', chatEnabled: true } });
}
const join_ = (communityId: string, userId: string, role = 'MEMBER') => prisma.communityMember.create({ data: { communityId, userId, role, status: 'ACTIVE' } });
const approve = (id: string, token = moderator.token, body: Record<string, unknown> = {}) => api.request('POST', `${Q}/${id}/approve`, { token, body });
const reject = (id: string, body: Record<string, unknown>, token = moderator.token) => api.request('POST', `${Q}/${id}/reject`, { token, body });
const queue = (query = '', token = moderator.token) => api.request('GET', `${Q}${query ? `?${query}` : ''}`, { token });

/** A community whose admin (an ordinary member) posts announcements. */
async function announcer() {
  const c = await community('COMMUNITY');
  const author = await person('m6an');
  await join_(c.id, author.id, 'ADMIN');
  const post = async (title: string, body: string) => {
    hoursSeen.add(new Date().toISOString().slice(0, 13));
    return api.request('POST', `/community/xp/communities/${c.slug}/announcements`, { token: author.token, body: { title, body } });
  };
  return { c, author, post };
}

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  const step = await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);
  ownerReauth = step.body.reauthToken;
  ownerId = (await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin } })).id;
  moderator = await staffWith('m6-mod', ['reviews.view', 'reviews.edit']);
  moderator2 = await staffWith('m6-mod2', ['reviews.view', 'reviews.edit']);
  viewer = await staffWith('m6-view', ['reviews.view']);
  await prisma.platformSetting.deleteMany({ where: { key: CONTENT_MODERATION_KEY } });
  await prisma.moderationHold.deleteMany({});
  clearContentModerationCache();
  clearWordFilterCache();
  assert.equal(await prisma.moderationTerm.count(), 0, 'the library is empty before the test adds its own words');
  for (const [term, category] of [[WORD, 'INSULTS'], [WORD2, 'THREATS']]) {
    assert.equal((await api.request('POST', '/cc/content-moderation/terms', { token: owner, body: { term, category } })).status, 201);
  }
  assert.equal((await api.request('PUT', '/cc/content-moderation/switch', { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { enabled: true, reason: 'M6 test' } })).status, 200);
});

after(async () => {
  // Leave the shared test database as we found it: empty library, switch off, no held posts.
  await prisma.moderationHold.deleteMany({});
  await prisma.moderationTerm.deleteMany({});
  await prisma.platformSetting.deleteMany({ where: { key: CONTENT_MODERATION_KEY } });
  clearContentModerationCache();
  clearWordFilterCache();
  await api.close();
});

/* ------------------------------------------------------------------ */

describe('permissions — checked on the server', () => {
  test('members and signed-out visitors cannot see or decide; reviews.view sees but cannot decide; reviews.edit decides', async () => {
    const { post } = await announcer();
    const held = await post(`Perm ${stamp}`, `${WORD} everyone`);
    assert.equal(held.status, 202);
    const member = await person('m6pm');

    assert.equal((await api.request('GET', Q)).status, 401);
    assert.equal((await queue('', member.token)).status, 403);
    assert.equal((await approve(held.body.holdId, member.token)).status, 403);
    assert.equal((await reject(held.body.holdId, { reason: 'ABUSIVE' }, member.token)).status, 403);

    const seen = await queue('', viewer.token);
    assert.equal(seen.status, 200);
    assert.equal(seen.body.canDecide, false);
    assert.equal((await approve(held.body.holdId, viewer.token)).status, 403);
    assert.equal((await reject(held.body.holdId, { reason: 'ABUSIVE' }, viewer.token)).status, 403);
    assert.equal((await prisma.moderationHold.findUniqueOrThrow({ where: { id: held.body.holdId } })).status, 'PENDING');

    const list = await queue();
    assert.equal(list.body.canDecide, true);
    assert.equal((await approve(held.body.holdId)).status, 200);
  });
});

describe('the queue', () => {
  test('lists waiting posts oldest first, with author, where it belongs, the text and the matched words marked', async () => {
    await prisma.moderationHold.deleteMany({ where: { status: 'PENDING' } });
    const { c, author, post } = await announcer();
    const first = await post(`Queue one ${stamp}`, `Do not be a ${WORD} on Saturday`);
    const second = await post(`Queue two ${stamp}`, `I will ${WORD2} the referee`);
    assert.equal(first.status, 202);
    assert.equal(second.status, 202);

    const r = await queue();
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ids = r.body.items.map((i: { id: string }) => i.id);
    assert.deepEqual(ids.slice(0, 2), [first.body.holdId, second.body.holdId], 'first come, first served');
    const item = r.body.items[0];
    assert.equal(item.surface, 'ANNOUNCEMENT');
    assert.equal(item.surfaceLabel, 'Announcement');
    assert.equal(item.status, 'PENDING');
    assert.equal(item.statusLabel, 'Waiting for review');
    assert.equal(item.author.id, author.id);
    assert.ok(item.author.name);
    assert.equal(item.author.email, undefined, 'no email addresses in the queue');
    assert.deepEqual(item.context, { label: c.name, kind: 'Community', link: `/experiences/communities/${c.slug}` });
    const body = item.content.fields.find((f: { key: string }) => f.key === 'body');
    assert.equal(body.text, `Do not be a ${WORD} on Saturday`);
    assert.equal(item.matches.length, 1);
    const m = item.matches[0];
    assert.equal(m.field, 'body');
    assert.equal(m.term, WORD);
    assert.equal(m.categoryLabel, 'Insults and personal attacks');
    assert.equal(body.text.slice(m.start, m.end), WORD, 'start/end mark the word in the text');
    assert.deepEqual(item.categories, [{ key: 'INSULTS', label: 'Insults and personal attacks' }]);
    assert.equal(item.decision, null);
    assert.ok(Array.isArray(r.body.reasons) && r.body.reasons.length >= 5);
    assert.equal(r.body.counts.byStatus.PENDING, r.body.total);
    assert.equal(r.body.counts.pendingBySurface.find((s: { key: string }) => s.key === 'ANNOUNCEMENT').count, 2);
  });

  test('filters: kind, category, author; paging', async () => {
    const g = await community('STUDY_GROUP');
    const m = await person('m6fr');
    await join_(g.id, m.id);
    const res = await api.request('POST', `/community/groups/${g.slug}/resources`, { token: m.token, body: { kind: 'NOTE', title: `Notes ${WORD2}`, body: 'Chapter 1' } });
    assert.equal(res.status, 202);

    const bySurface = await queue('surface=GROUP_RESOURCE');
    assert.ok(bySurface.body.items.every((i: { surface: string }) => i.surface === 'GROUP_RESOURCE'));
    assert.ok(bySurface.body.items.some((i: { id: string }) => i.id === res.body.holdId));
    const threats = await queue('category=THREATS');
    assert.ok(threats.body.items.length >= 2);
    assert.ok(threats.body.items.every((i: { categories: { key: string }[] }) => i.categories.some((c) => c.key === 'THREATS')));
    const user = await prisma.user.findUniqueOrThrow({ where: { id: m.id } });
    const byAuthor = await queue(`q=${encodeURIComponent(user.username ?? user.name)}`);
    assert.deepEqual(byAuthor.body.items.map((i: { id: string }) => i.id), [res.body.holdId]);
    const page1 = await queue('limit=1');
    assert.equal(page1.body.items.length, 1);
    assert.equal(page1.body.hasMore, true);
    const page2 = await queue('limit=1&page=2');
    assert.notEqual(page2.body.items[0].id, page1.body.items[0].id);
    assert.equal((await queue('status=NOPE')).status, 422);
    // Owner decision (final closure): chat messages held by the sexual-content filter are a queue kind.
    assert.equal((await queue('surface=CHAT_MESSAGE')).status, 200, 'chat messages are a queue kind');
    assert.equal((await queue('surface=DIRECT_MESSAGE')).status, 422, 'private messages are not a queue kind');

    const detail = await api.request('GET', `${Q}/${res.body.holdId}`, { token: viewer.token });
    assert.equal(detail.status, 200);
    assert.equal(detail.body.context.kind, 'Study group');
    assert.equal(detail.body.content.details.kind, 'NOTE');
    assert.equal((await api.request('GET', `${Q}/nope-${stamp}`, { token: moderator.token })).status, 404);
  });
});

describe('approve and reject over HTTP', () => {
  test('approve publishes under the author, notifies them, is audited; a second decision is refused and names who decided', async () => {
    const { c, author, post } = await announcer();
    const title = `Approve http ${stamp}`;
    const held = await post(title, `Training for ${WORD} beginners and pros`);
    assert.equal(held.status, 202, JSON.stringify(held.body));
    const r = await approve(held.body.holdId, moderator.token, { note: 'Banter, fine' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.status, 'APPROVED');
    assert.ok(r.body.publishedId);
    assert.equal(r.body.publishedLink, `/experiences/communities/${c.slug}`);
    assert.equal(r.body.decision.by.id, moderator.id);
    assert.equal(r.body.decision.note, 'Banter, fine');
    const a = await prisma.communityAnnouncement.findUniqueOrThrow({ where: { id: r.body.publishedId } });
    assert.equal(a.authorId, author.id);
    const conv = await prisma.conversation.findUniqueOrThrow({ where: { subjectType_subjectId: { subjectType: 'COMMUNITY', subjectId: c.id } } });
    assert.equal(await prisma.message.count({ where: { conversationId: conv.id, body: { contains: title } } }), 1);
    const told = await prisma.notification.findMany({ where: { userId: author.id, title: 'Your announcement is now live' } });
    assert.equal(told.length, 1);
    assert.equal(told[0]!.body, heldPostStatusMessage({ surface: 'ANNOUNCEMENT', status: 'APPROVED' }).message);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'content_moderation_hold', entityId: held.body.holdId, action: 'approve' } });
    assert.equal(audit.actorId, moderator.id);
    assert.match(audit.summary, /A moderator note was added$/);
    assert.ok(!audit.summary.includes('Banter') && !(audit.after ?? '').includes('Banter'), 'no note text in the audit line (M18)');

    const again = await approve(held.body.holdId, moderator2.token);
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'already_decided');
    assert.match(again.body.error.message, /already approved by Staff m6-mod/);
    assert.equal((await reject(held.body.holdId, { reason: 'ABUSIVE' }, moderator2.token)).status, 409);
    assert.equal(await prisma.message.count({ where: { conversationId: conv.id, body: { contains: title } } }), 1);

    // The history shows it as a held-post decision.
    const history = await api.request('GET', '/cc/content-moderation/history', { token: viewer.token });
    const row = history.body.items.find((i: { entityId: string }) => i.entityId === held.body.holdId);
    assert.equal(row.what, 'held_post');
    assert.equal(row.by.id, moderator.id);
  });

  test('two moderators deciding at the same moment: exactly one wins, the post exists once', async () => {
    const { c, post } = await announcer();
    const title = `Race http ${stamp}`;
    const held = await post(title, `${WORD} race`);
    const [x, y] = await Promise.all([approve(held.body.holdId, moderator.token), approve(held.body.holdId, moderator2.token)]);
    assert.deepEqual([x.status, y.status].sort(), [200, 409]);
    assert.equal(await prisma.communityAnnouncement.count({ where: { communityId: c.id, title } }), 1);

    const held2 = await post(`Race mixed ${stamp}`, `${WORD} race two`);
    const [p, q] = await Promise.all([approve(held2.body.holdId, moderator.token), reject(held2.body.holdId, { reason: 'ABUSIVE' }, moderator2.token)]);
    assert.deepEqual([p.status, q.status].sort(), [200, 409]);
    const final = await prisma.moderationHold.findUniqueOrThrow({ where: { id: held2.body.holdId } });
    assert.equal(await prisma.communityAnnouncement.count({ where: { communityId: c.id, title: `Race mixed ${stamp}` } }), final.status === 'APPROVED' ? 1 : 0);
  });

  test('reject needs a reason from the list; the author learns the reason and category, never the word or the note', async () => {
    const { c, author, post } = await announcer();
    const title = `Reject http ${stamp}`;
    const held = await post(title, `I will ${WORD2} you`);
    assert.equal((await reject(held.body.holdId, {})).status, 422);
    assert.equal((await reject(held.body.holdId, { reason: 'Because' })).status, 422);
    const r = await reject(held.body.holdId, { reason: 'THREATS', note: 'Second offence this week' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.status, 'REJECTED');
    assert.equal(r.body.decision.reasonLabel, 'Threats or intimidation');
    assert.equal(r.body.decision.note, 'Second offence this week');
    assert.equal(await prisma.communityAnnouncement.count({ where: { communityId: c.id, title } }), 0);
    const told = await prisma.notification.findFirstOrThrow({ where: { userId: author.id, title: 'Your announcement was not published' } });
    assert.match(told.body, /threats or intimidation/);
    assert.match(told.body, /Threats and intimidation/, 'the category');
    assert.ok(!told.body.includes(WORD2), 'never the word');
    assert.ok(!told.body.includes('Second offence'), 'never the internal note');
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'content_moderation_hold', entityId: held.body.holdId, action: 'reject' } });
    assert.match(audit.summary, /Reason: Threats or intimidation\. A moderator note was added$/);
    assert.ok(!audit.summary.includes('Second offence') && !(audit.after ?? '').includes('Second offence'), 'no note text in the audit line (M18)');
  });

  test('approval is refused when the author may no longer post there, or their account is no longer active; the post stays waiting', async () => {
    const { c, author, post } = await announcer();
    const held = await post(`Demoted http ${stamp}`, `${WORD} demoted`);
    await prisma.communityMember.update({ where: { communityId_userId: { communityId: c.id, userId: author.id } }, data: { role: 'MEMBER' } });
    const r = await approve(held.body.holdId);
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'cannot_publish');
    assert.equal((await prisma.moderationHold.findUniqueOrThrow({ where: { id: held.body.holdId } })).status, 'PENDING');
    await prisma.communityMember.update({ where: { communityId_userId: { communityId: c.id, userId: author.id } }, data: { role: 'ADMIN' } });

    const held2 = await post(`Suspended http ${stamp}`, `${WORD} suspended`);
    await prisma.user.update({ where: { id: author.id }, data: { status: 'SUSPENDED' } });
    try {
      const s = await approve(held2.body.holdId);
      assert.equal(s.status, 409);
      assert.equal(s.body.error.code, 'cannot_publish');
      assert.match(s.body.error.message, /no longer active/);
    } finally {
      await prisma.user.update({ where: { id: author.id }, data: { status: 'ACTIVE' } });
    }
  });
});

describe('the author’s own held posts', () => {
  test('waiting, approved, not published and withdrawn — own posts only, with the shared messages; never the matched word or note', async () => {
    const { author, post } = await announcer();
    const other = await announcer();
    const pending = await post(`Mine pending ${stamp}`, `${WORD} pending`);
    assert.equal(pending.body.title, 'Waiting for review');
    assert.equal(pending.body.message, heldPostStatusMessage({ surface: 'ANNOUNCEMENT', status: 'PENDING' }).message);
    const toApprove = await post(`Mine approve ${stamp}`, `${WORD} approve`);
    const toReject = await post(`Mine reject ${stamp}`, `${WORD2} reject`);
    await other.post(`Not mine ${stamp}`, `${WORD} other`);
    assert.equal((await approve(toApprove.body.holdId)).status, 200);
    assert.equal((await reject(toReject.body.holdId, { reason: 'THREATS', note: 'internal only' })).status, 200);

    const r = await api.request('GET', '/me/held-posts', { token: author.token });
    assert.equal(r.status, 200);
    assert.equal(r.body.items.length, 3, 'only my own');
    assert.equal(r.body.pending, 1);
    const byId = new Map(r.body.items.map((i: { id: string }) => [i.id, i]));
    const p = byId.get(pending.body.holdId) as Record<string, any>;
    assert.equal(p.status, 'PENDING');
    assert.equal(p.statusTitle, 'Waiting for review');
    assert.equal(p.tone, 'waiting');
    assert.equal(p.canWithdraw, true);
    assert.deepEqual(p.categories, [], 'no category while waiting');
    assert.equal(p.content.fields.find((f: { key: string }) => f.key === 'title').text, `Mine pending ${stamp}`);
    const a = byId.get(toApprove.body.holdId) as Record<string, any>;
    assert.equal(a.status, 'APPROVED');
    assert.equal(a.statusTitle, 'Published');
    assert.ok(a.publishedLink);
    assert.equal(a.canWithdraw, false);
    const x = byId.get(toReject.body.holdId) as Record<string, any>;
    assert.equal(x.status, 'REJECTED');
    assert.equal(x.statusTitle, 'Not published');
    assert.equal(x.reasonLabel, 'Threats or intimidation');
    assert.deepEqual(x.categories, ['Threats and intimidation']);
    for (const item of r.body.items) {
      assert.equal(item.matches, undefined);
      assert.equal(item.note, undefined);
      assert.equal(item.decision, undefined);
      assert.ok(!JSON.stringify({ ...item, content: null }).includes('internal only'));
    }
    const onlyPending = await api.request('GET', '/me/held-posts?status=PENDING', { token: author.token });
    assert.deepEqual(onlyPending.body.items.map((i: { id: string }) => i.id), [pending.body.holdId]);
    assert.equal((await api.request('GET', '/me/held-posts')).status, 401);
  });

  test('withdraw: only the author, only while waiting; nothing is published; audited; moderators then cannot decide it', async () => {
    const { c, author, post } = await announcer();
    const stranger = await person('m6ws');
    const title = `Withdraw ${stamp}`;
    const held = await post(title, `${WORD} withdraw`);
    assert.equal((await api.request('POST', `/me/held-posts/${held.body.holdId}/withdraw`, { token: stranger.token })).status, 404);
    const w = await api.request('POST', `/me/held-posts/${held.body.holdId}/withdraw`, { token: author.token });
    assert.equal(w.status, 200, JSON.stringify(w.body));
    assert.equal(w.body.status, 'WITHDRAWN');
    assert.equal(w.body.statusTitle, 'Withdrawn');
    assert.equal(w.body.canWithdraw, false);
    assert.equal(await prisma.communityAnnouncement.count({ where: { communityId: c.id, title } }), 0);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'content_moderation_hold', entityId: held.body.holdId, action: 'withdraw' } });
    assert.equal(audit.actorId, author.id);
    const late = await approve(held.body.holdId);
    assert.equal(late.status, 409);
    assert.equal(late.body.error.code, 'already_decided');
    assert.match(late.body.error.message, /withdrawn by its author\.$/);
    const twice = await api.request('POST', `/me/held-posts/${held.body.holdId}/withdraw`, { token: author.token });
    assert.equal(twice.status, 409);

    const decided = await post(`Withdraw late ${stamp}`, `${WORD} late`);
    assert.equal((await approve(decided.body.holdId)).status, 200);
    assert.equal((await api.request('POST', `/me/held-posts/${decided.body.holdId}/withdraw`, { token: author.token })).status, 409);
  });
});

describe('notifications', () => {
  test('the author is told once per held post (a retry does not repeat it); moderators at most once an hour; no post text or word', async () => {
    const org = await person('m6no');
    const joined = await person('m6nj');
    const act = await prisma.activity.create({ data: { slug: `m6-act-${stamp}`, title: `M6 activity ${stamp}`, description: 'A real activity.', organiserName: 'Org', organiserUserId: org.id, status: 'COMPLETED', startsAt: new Date(Date.now() - 86400000) } });
    await prisma.activityParticipant.create({ data: { activityId: act.id, userId: joined.id, status: 'APPROVED' } });
    const body = { activityId: act.id, caption: `What a ${WORD} pace`, media: [{ url: `https://res.cloudinary.com/demo/image/upload/v1/enhakkore/recaps/m6${stamp}.jpg`, kind: 'IMAGE' }], clientKey: `m6key${stamp}x` };
    hoursSeen.add(new Date().toISOString().slice(0, 13));
    const first = await api.request('POST', '/recaps', { token: joined.token, body });
    const again = await api.request('POST', '/recaps', { token: joined.token, body });
    assert.equal(first.status, 202);
    assert.equal(again.body.holdId, first.body.holdId);
    const mine = await prisma.notification.findMany({ where: { userId: joined.id, title: 'Your recap is waiting for review' } });
    assert.equal(mine.length, 1);
    assert.equal(mine[0]!.link, '/account/held-posts');
    assert.ok(!mine[0]!.body.includes(WORD));

    hoursSeen.add(new Date().toISOString().slice(0, 13));
    const forModerator = await prisma.notification.findMany({ where: { userId: moderator.id, title: 'Posts are waiting for review' } });
    assert.ok(forModerator.length >= 1, 'moderators are told');
    assert.ok(forModerator.length <= hoursSeen.size, `at most once an hour (${forModerator.length} for ${hoursSeen.size} hour(s))`);
    assert.ok(forModerator.every((x) => !x.body.includes(WORD) && !x.body.includes(WORD2)));
    // Someone who cannot review is not told.
    assert.equal(await prisma.notification.count({ where: { userId: joined.id, title: 'Posts are waiting for review' } }), 0);

    // Approving the recap links the author to it.
    const r = await approve(first.body.holdId);
    assert.equal(r.status, 200);
    const live = await prisma.notification.findFirstOrThrow({ where: { userId: joined.id, title: 'Your recap is now live' } });
    assert.equal(live.link, `/recaps/${r.body.publishedId}`);
  });
});

describe('group resources by staff who are not members', () => {
  test('staff with community rights can post, and their held resource can be approved; once the rights are gone it cannot', async () => {
    const g = await community('STUDY_GROUP');
    const communityStaff = await staffWith('m6-cs', ['communities.edit']);
    const add = (title: string, token = communityStaff.token) => api.request('POST', `/community/groups/${g.slug}/resources`, { token, body: { kind: 'NOTE', title, body: 'Official notes' } });

    const held = await add(`Staff ${WORD} notes`);
    assert.equal(held.status, 202, JSON.stringify(held.body));
    const ok = await approve(held.body.holdId);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const res = await prisma.groupResource.findUniqueOrThrow({ where: { id: ok.body.publishedId } });
    assert.equal(res.createdById, communityStaff.id);
    assert.equal(await prisma.communityMember.count({ where: { communityId: g.id, userId: communityStaff.id } }), 0, 'still not a member');

    // The owner account (all rights) too.
    const ownerHeld = await add(`Owner ${WORD} notes`, owner);
    assert.equal(ownerHeld.status, 202);
    assert.equal((await approve(ownerHeld.body.holdId)).status, 200);
    assert.equal((await prisma.groupResource.findUniqueOrThrow({ where: { id: (await prisma.moderationHold.findUniqueOrThrow({ where: { id: ownerHeld.body.holdId } })).publishedId! } })).createdById, ownerId);

    // Rights removed after posting: approval is refused.
    const held2 = await add(`Staff later ${WORD}`);
    const plainRole = await prisma.adminRole.create({ data: { name: `m6-plain-${uniq()}`, permissions: JSON.stringify(['reviews.view']) } });
    await prisma.user.update({ where: { id: communityStaff.id }, data: { adminRoleId: plainRole.id } });
    const refused = await approve(held2.body.holdId);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'cannot_publish');

    // A non-member without staff rights still cannot post at all (unchanged).
    const outsider = await person('m6out');
    assert.equal((await add(`Outsider ${WORD}`, outsider.token)).status, 403);
  });
});
