import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { CONTENT_MODERATION_KEY, clearContentModerationCache } from '../src/services/contentModerationSettings';
import { clearWordFilterCache } from '../src/services/moderationTerms';
import { HOLD_AUDIT_ENTITY } from '../src/services/contentScreening';
import { ACCOUNT_DELETED_REASON, DELETED_ACCOUNT_RETENTION_DAYS, REMOVED_PAYLOAD, applyDeletedAccountRetention } from '../src/services/heldPostRetention';
import { ACCOUNTS, DEMO_PASSWORD, type Api, prisma, startApi } from './helpers';

/**
 * M13 — held posts of deleted accounts.
 *
 *  - Deleting an account withdraws its held posts that are still waiting
 *    (never published; they leave the queue), with a System audit line each.
 *  - All of that member's held posts keep their content for 90 days after
 *    the deletion, then the content is removed from the held copy (text,
 *    photos, the exact words found and where, the device key). The status,
 *    decision, reason, note, matched library words and categories, and the
 *    link to an approved post stay. Rows and existing audit lines are never
 *    deleted or changed; each removal adds one audit line without content.
 *  - Running it again, or twice at once, changes nothing further.
 *  - Nothing of active, suspended or other members is touched, and normal
 *    moderation is unchanged.
 *
 * Only a made-up test word is used (never the starter list), and the switch ends OFF.
 */

let api: Api;
let owner: string;
let ownerReauth: string;
const stamp = Date.now().toString(36).slice(-6);
let n = 0;

const WORD = 'brindlewomp'; // INSULTS
const BASE = '/cc/content-moderation';
const PASSWORD = 'TestPass-123';
const DAY = 86_400_000;
const RETENTION = DELETED_ACCOUNT_RETENTION_DAYS * DAY;

const settings = async () => (await api.request('GET', `${BASE}/settings`, { token: owner })).body;
async function setSwitch(enabled: boolean) {
  const s = await settings();
  const r = await api.request('PUT', `${BASE}/switch`, { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { enabled, reason: 'M13 retention test', version: s.version } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

type Person = { id: string; token: string };
const person = (prefix: string): Promise<Person> => api.register(`${prefix}${++n}`);
const img = (k: string) => `https://res.cloudinary.com/demo/image/upload/v1/enhakkore/recaps/m13${stamp}${k}.jpg`;

let activityId = '';
let cleanRecapId = '';

async function joinActivity(p: Person) {
  await prisma.activityParticipant.create({ data: { activityId, userId: p.id, status: 'APPROVED' } });
}
const commentText = (label: string) => `${label} ${stamp}: you ran like a ${WORD}`;
async function heldComment(p: Person, label: string): Promise<string> {
  const r = await api.request('POST', `/recaps/${cleanRecapId}/comments`, { token: p.token, body: { body: commentText(label) } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  return r.body.holdId;
}
async function heldRecap(p: Person, label: string): Promise<string> {
  const r = await api.request('POST', '/recaps', { token: p.token, body: { activityId, caption: `${label} ${stamp} what a ${WORD}`, media: [{ url: img(label), kind: 'IMAGE' }], clientKey: `m13${stamp}${label}` } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  return r.body.holdId;
}
const approve = (id: string) => api.request('POST', `${BASE}/holds/${id}/approve`, { token: owner, body: {} });
const reject = (id: string, note?: string) => api.request('POST', `${BASE}/holds/${id}/reject`, { token: owner, body: { reason: 'ABUSIVE', ...(note ? { note } : {}) } });
const deleteAccount = (p: Person) => api.request('POST', '/me/delete-account', { token: p.token, body: { password: PASSWORD, confirm: 'DELETE' } });
const holdRow = (id: string) => prisma.moderationHold.findUniqueOrThrow({ where: { id } });
const moderatorView = async (id: string) => {
  const r = await api.request('GET', `${BASE}/holds/${id}`, { token: owner });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};
const auditFor = (ids: string[]) => prisma.auditLog.findMany({ where: { entityType: HOLD_AUDIT_ENTITY, entityId: { in: ids } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
const deletionTime = async (userId: string) =>
  (await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'User', entityId: userId, action: 'ACCOUNT_DELETED' } })).createdAt.getTime();
/** The fields that must survive the removal unchanged. */
const kept = (h: Awaited<ReturnType<typeof holdRow>>) => ({ id: h.id, surface: h.surface, contextId: h.contextId, authorId: h.authorId, status: h.status, publishedId: h.publishedId, decidedById: h.decidedById, decidedAt: h.decidedAt?.toISOString() ?? null, reason: h.reason, note: h.note, createdAt: h.createdAt.toISOString() });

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

  const org = await person('m13org');
  const act = await prisma.activity.create({ data: { slug: `m13-act-${stamp}`, title: `M13 activity ${stamp}`, description: 'A real activity.', organiserName: 'Org', organiserUserId: org.id, status: 'COMPLETED', startsAt: new Date(Date.now() - DAY) } });
  activityId = act.id;
  const poster = await person('m13post');
  await joinActivity(poster);
  const clean = await api.request('POST', '/recaps', { token: poster.token, body: { activityId, caption: 'Great run this morning!', media: [{ url: img('clean'), kind: 'IMAGE' }] } });
  assert.equal(clean.status, 201, JSON.stringify(clean.body));
  cleanRecapId = clean.body.id;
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

describe('a member with held posts deletes their account', () => {
  let member: Person;
  let bystander: Person; // an active member with a held post of their own
  let suspended: Person; // a suspended (not deleted) member with a held post
  const ids = { pendingComment: '', pendingRecap: '', approved: '', rejected: '', withdrawnByAuthor: '', bystander: '', suspended: '' };
  let publishedCommentId = '';
  let auditBefore: Awaited<ReturnType<typeof auditFor>> = [];
  let deletedAtMs = 0;

  before(async () => {
    member = await person('m13del');
    bystander = await person('m13by');
    suspended = await person('m13sus');
    for (const p of [member, bystander, suspended]) await joinActivity(p);

    ids.approved = await heldComment(member, 'approved');
    const a = await approve(ids.approved);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    publishedCommentId = a.body.publishedId;
    ids.rejected = await heldComment(member, 'rejected');
    assert.equal((await reject(ids.rejected, 'Second warning')).status, 200);
    ids.withdrawnByAuthor = await heldComment(member, 'withdrawn');
    assert.equal((await api.request('POST', `/me/held-posts/${ids.withdrawnByAuthor}/withdraw`, { token: member.token })).status, 200);
    ids.pendingComment = await heldComment(member, 'pending');
    ids.pendingRecap = await heldRecap(member, 'pendingrecap');
    ids.bystander = await heldComment(bystander, 'bystander');
    ids.suspended = await heldComment(suspended, 'suspended');
    await prisma.user.update({ where: { id: suspended.id }, data: { status: 'SUSPENDED' } });
    auditBefore = await auditFor(Object.values(ids));
  });

  test('deleting the account withdraws only the waiting held posts, as the System, with nothing published', async () => {
    const before = await Promise.all([ids.approved, ids.rejected, ids.withdrawnByAuthor].map(holdRow));
    const r = await deleteAccount(member);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    deletedAtMs = await deletionTime(member.id);

    for (const id of [ids.pendingComment, ids.pendingRecap]) {
      const h = await holdRow(id);
      assert.equal(h.status, 'WITHDRAWN');
      assert.equal(h.reason, ACCOUNT_DELETED_REASON);
      assert.equal(h.decidedById, null, 'withdrawn by the system, not by a person');
      assert.ok(h.decidedAt);
      assert.equal(h.publishedId, null);
      assert.notEqual(h.payload, REMOVED_PAYLOAD, 'the content is kept for now (90-day retention)');
      const lines = (await auditFor([id])).filter((l) => l.action === 'withdraw');
      assert.equal(lines.length, 1);
      assert.equal(lines[0]!.actorId, null);
      assert.equal(lines[0]!.actorName, 'System');
      assert.ok(!JSON.stringify(lines[0]).includes(WORD), 'no post content in the audit line');
    }
    assert.equal(await prisma.recapComment.count({ where: { userId: member.id, body: { contains: 'pending' } } }), 0);
    assert.equal(await prisma.activityRecap.count({ where: { userId: member.id } }), 0, 'the held recap was never published');
    // Already-decided held posts are not changed by the deletion.
    const after = await Promise.all([ids.approved, ids.rejected, ids.withdrawnByAuthor].map(holdRow));
    assert.deepEqual(after.map((h) => ({ ...kept(h), payload: h.payload, matches: h.matches })), before.map((h) => ({ ...kept(h), payload: h.payload, matches: h.matches })));
    // Others are untouched.
    assert.equal((await holdRow(ids.bystander)).status, 'PENDING');
    assert.equal((await holdRow(ids.suspended)).status, 'PENDING');
    // The approved comment stays published (existing rule), under the deleted member.
    assert.ok(await prisma.recapComment.findUnique({ where: { id: publishedCommentId } }));
  });

  test('moderators: the withdrawn posts leave the waiting queue; history shows "Deleted member", System and the reason', async () => {
    const pending = await api.request('GET', `${BASE}/holds?status=PENDING&limit=50`, { token: owner });
    assert.equal(pending.status, 200);
    const pendingIds = pending.body.items.map((i: { id: string }) => i.id);
    assert.ok(!pendingIds.includes(ids.pendingComment) && !pendingIds.includes(ids.pendingRecap));
    assert.ok(pendingIds.includes(ids.bystander), 'other members’ posts still wait');
    const v = await moderatorView(ids.pendingComment);
    assert.equal(v.author.name, 'Deleted member');
    assert.equal(v.author.username, null);
    assert.equal(v.author.active, false);
    assert.equal(v.decision.by, null);
    assert.equal(v.decision.reasonLabel, 'The author deleted their account');
    assert.equal(v.content.fields[0].text, commentText('pending'), 'content is still there during the 90 days');
    assert.equal(v.content.removed, undefined);
    // A withdrawn post cannot be approved.
    assert.equal((await approve(ids.pendingComment)).status, 409);
  });

  test('before 90 days: nothing is removed', async () => {
    const result = await applyDeletedAccountRetention(new Date(deletedAtMs + RETENTION - 60_000));
    assert.equal(result.removed, 0);
    for (const id of [ids.approved, ids.rejected, ids.withdrawnByAuthor, ids.pendingComment, ids.pendingRecap]) {
      assert.notEqual((await holdRow(id)).payload, REMOVED_PAYLOAD);
    }
  });

  test('after 90 days: the content of every held post of the deleted member is removed; decisions, words and links stay', async () => {
    const memberIds = [ids.approved, ids.rejected, ids.withdrawnByAuthor, ids.pendingComment, ids.pendingRecap];
    const before = await Promise.all(memberIds.map(holdRow));
    const others = await Promise.all([ids.bystander, ids.suspended].map(holdRow));
    const auditLinesBefore = await auditFor(memberIds);

    const result = await applyDeletedAccountRetention(new Date(deletedAtMs + RETENTION + 60_000));
    assert.equal(result.removed, 5);
    assert.equal(result.withdrawn, 0);

    for (const [i, id] of memberIds.entries()) {
      const h = await holdRow(id);
      assert.equal(h.payload, REMOVED_PAYLOAD);
      assert.equal(h.clientKey, null);
      assert.deepEqual(kept(h), kept(before[i]!), 'status, decision, reason, note, links and dates are unchanged');
      const matches = JSON.parse(h.matches);
      const original = JSON.parse(before[i]!.matches);
      assert.equal(matches.length, original.length);
      for (const [j, m] of matches.entries()) {
        assert.deepEqual(Object.keys(m).sort(), ['category', 'field', 'term', 'termId']);
        assert.equal(m.term, original[j].term);
        assert.equal(m.category, 'INSULTS');
      }
      assert.ok(!h.matches.includes(stamp), 'none of the author’s own text remains');
    }
    assert.equal((await holdRow(ids.rejected)).note, 'Second warning', 'the moderator’s note stays');

    // Audit: existing lines are unchanged; one "redact" line per hold, System, no content.
    const auditLinesAfter = await auditFor(memberIds);
    const existing = auditLinesAfter.filter((l) => auditLinesBefore.some((b) => b.id === l.id));
    assert.deepEqual(existing, auditLinesBefore);
    const redactions = auditLinesAfter.filter((l) => l.action === 'redact');
    assert.equal(redactions.length, 5);
    for (const l of redactions) {
      assert.equal(l.actorName, 'System');
      assert.ok(!JSON.stringify(l).includes(WORD) && !JSON.stringify(l).includes(stamp));
    }
    assert.ok(auditBefore.every((b) => auditLinesAfter.some((a) => a.id === b.id) || [ids.bystander, ids.suspended].includes(b.entityId!)), 'no audit line was deleted');

    // Published posts follow the existing rule and stay.
    assert.ok(await prisma.recapComment.findUnique({ where: { id: publishedCommentId } }));
    // Active and suspended members are untouched.
    assert.deepEqual(await Promise.all([ids.bystander, ids.suspended].map(holdRow)), others);
  });

  test('moderators see that the content was removed, with the decision kept', async () => {
    const v = await moderatorView(ids.rejected);
    assert.deepEqual(v.content.fields, []);
    assert.deepEqual(v.content.details, {});
    assert.equal(v.content.removed, true);
    assert.equal(v.decision.status, 'REJECTED');
    assert.equal(v.decision.note, 'Second warning');
    assert.equal(v.categories[0].key, 'INSULTS');
    assert.equal(v.matches[0].found, undefined);
    const recap = await moderatorView(ids.pendingRecap);
    assert.deepEqual(recap.content.details, {}, 'the photo link is gone too');
    const approved = await moderatorView(ids.approved);
    assert.equal(approved.publishedId, publishedCommentId);
  });

  test('running again changes nothing (no new rows, no new audit lines)', async () => {
    const memberIds = [ids.approved, ids.rejected, ids.withdrawnByAuthor, ids.pendingComment, ids.pendingRecap];
    const before = await Promise.all(memberIds.map(holdRow));
    const lines = await auditFor(memberIds);
    for (const days of [91, 365, 1000]) {
      const result = await applyDeletedAccountRetention(new Date(deletedAtMs + days * DAY));
      assert.deepEqual(result, { withdrawn: 0, removed: 0 });
    }
    assert.deepEqual(await Promise.all(memberIds.map(holdRow)), before);
    assert.deepEqual(await auditFor(memberIds), lines);
    assert.equal((await holdRow(ids.bystander)).status, 'PENDING', 'an active member is never touched, however late');
    assert.notEqual((await holdRow(ids.bystander)).payload, REMOVED_PAYLOAD);
  });
});

describe('repeated and concurrent processing', () => {
  test('two runs at once: each post is withdrawn and removed exactly once', async () => {
    const m = await person('m13conc');
    await joinActivity(m);
    const a = await heldComment(m, 'conca');
    const b = await heldComment(m, 'concb');
    // Deleted outside the route (as if the withdrawal step at deletion had failed): the job catches up.
    await prisma.user.update({ where: { id: m.id }, data: { status: 'DELETED', name: 'Deleted member' } });
    const at = new Date(Date.now() + RETENTION + DAY);
    const results = await Promise.all([applyDeletedAccountRetention(at), applyDeletedAccountRetention(at)]);
    assert.equal(results.reduce((s, r) => s + r.withdrawn, 0), 2);
    assert.equal(results.reduce((s, r) => s + r.removed, 0), 2);
    const lines = await auditFor([a, b]);
    assert.equal(lines.filter((l) => l.action === 'withdraw').length, 2);
    assert.equal(lines.filter((l) => l.action === 'redact').length, 2);
    for (const id of [a, b]) {
      const h = await holdRow(id);
      assert.equal(h.status, 'WITHDRAWN');
      assert.equal(h.payload, REMOVED_PAYLOAD);
    }
  });

  test('a deletion without its audit line falls back to the account’s last update for the 90 days', async () => {
    const m = await person('m13old');
    await joinActivity(m);
    const id = await heldComment(m, 'old');
    const u = await prisma.user.update({ where: { id: m.id }, data: { status: 'DELETED', name: 'Deleted member' } });
    const early = await applyDeletedAccountRetention(new Date(u.updatedAt.getTime() + RETENTION - DAY));
    assert.equal(early.withdrawn, 1, 'waiting posts are withdrawn straight away');
    assert.notEqual((await holdRow(id)).payload, REMOVED_PAYLOAD);
    await applyDeletedAccountRetention(new Date(u.updatedAt.getTime() + RETENTION + DAY));
    assert.equal((await holdRow(id)).payload, REMOVED_PAYLOAD);
  });
});

describe('normal moderation is unchanged for active members', () => {
  test('hold, approve, reject and the author’s own withdrawal still work', async () => {
    const m = await person('m13norm');
    await joinActivity(m);
    const a = await heldComment(m, 'norma');
    assert.equal((await approve(a)).status, 200);
    const b = await heldComment(m, 'normb');
    assert.equal((await reject(b)).status, 200);
    const c = await heldComment(m, 'normc');
    assert.equal((await api.request('POST', `/me/held-posts/${c}/withdraw`, { token: m.token })).status, 200);
    const hc = await holdRow(c);
    assert.equal(hc.decidedById, m.id, 'an author’s own withdrawal is still recorded as theirs');
    assert.equal(hc.reason, null);
    await applyDeletedAccountRetention(new Date(Date.now() + 1000 * DAY));
    for (const id of [a, b, c]) assert.notEqual((await holdRow(id)).payload, REMOVED_PAYLOAD, 'active members are never affected');
  });
});
