import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { CONTENT_MODERATION_KEY, clearContentModerationCache } from '../src/services/contentModerationSettings';
import { clearWordFilterCache } from '../src/services/moderationTerms';
import { HOLD_AUDIT_ENTITY } from '../src/services/contentScreening';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi } from './helpers';

/**
 * M12 — approving a held recap comment checks the commenter again, as they
 * are now, with the same rule as commenting live:
 *  - the recap is still published and its activity still listed;
 *  - the commenter's account is active;
 *  - the commenter may still see the recap: the recap author's account is
 *    active and their profile is not hidden, the age rule (and the pause
 *    after an age-category change) still lets the commenter see the recap
 *    author — unless the commenter is the recap author or still moderates
 *    recaps (activities.edit or communities.edit).
 * If not, approval is refused (409 cannot_publish) with a clear message,
 * nothing is published, the held comment stays PENDING (so it can still be
 * rejected), and the author is not told anything new.
 *
 * Normal approval, rejection, withdrawal, audit and notifications are
 * unchanged. No new age rule: the existing live rule is reused. Only a
 * made-up test word is used (never the starter list), and the switch ends OFF.
 */

let api: Api;
let owner: string;
let ownerReauth: string;
const stamp = Date.now().toString(36).slice(-6);
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let n = 0;

const WORD = 'quillobrank'; // INSULTS
const BASE = '/cc/content-moderation';
const CANNOT_SEE = 'The author can no longer see this recap.';
const UNAVAILABLE = 'The recap this comment was for is no longer available.';

type Person = { id: string; token: string };
async function staffWith(prefix: string, permissions: string[]): Promise<Person & { roleId: string }> {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${uniq()}@test.local`;
  const created = await api.request('POST', '/cc/people/staff', { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  return { id: created.body.id as string, token: await api.login(email, password), roleId: role.id };
}
const person = (prefix: string) => api.register(`${prefix}${++n}`);

/** A date of birth `age` years ago (minus 40 days, so the birthday is behind us). */
function dobFor(age: number) {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear() - age, d.getUTCMonth(), d.getUTCDate()) - 40 * 86_400_000);
}

const settings = async () => (await api.request('GET', `${BASE}/settings`, { token: owner })).body;
async function setSwitch(enabled: boolean) {
  const s = await settings();
  const r = await api.request('PUT', `${BASE}/switch`, { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { enabled, reason: 'M12 recap comment test', version: s.version } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

let activityId = '';
let moderator: Person; // reviews.view + reviews.edit only: may decide held posts

/** A published recap on the shared activity, by `author`. */
async function recapBy(author: Person) {
  await prisma.activityParticipant.create({ data: { activityId, userId: author.id, status: 'APPROVED' } }).catch(() => undefined);
  return prisma.activityRecap.create({ data: { activityId, userId: author.id, caption: `M12 recap ${stamp} ${++n}`, media: '[]', status: 'PUBLISHED' } });
}
/** A comment that the word filter holds; returns the held entry's id. */
async function heldComment(commenter: Person, recapId: string): Promise<string> {
  const r = await api.request('POST', `/recaps/${recapId}/comments`, { token: commenter.token, body: { body: `Nice pace, you ${WORD}` } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  return r.body.holdId as string;
}
const approve = (holdId: string, token = moderator.token) => api.request('POST', `${BASE}/holds/${holdId}/approve`, { token, body: {} });
const reject = (holdId: string, token = moderator.token) => api.request('POST', `${BASE}/holds/${holdId}/reject`, { token, body: { reason: 'ABUSIVE' } });
const holdOf = (id: string) => prisma.moderationHold.findUniqueOrThrow({ where: { id } });
const commentsBy = (recapId: string, userId: string) => prisma.recapComment.count({ where: { recapId, userId } });
const liveNotices = (userId: string) => prisma.notification.count({ where: { userId, title: { contains: 'is now live' } } });
const auditFor = (holdId: string, action: string) => prisma.auditLog.count({ where: { entityType: HOLD_AUDIT_ENTITY, entityId: holdId, action } });

/** Approval is refused with `message`; nothing is published; the hold stays pending; the author hears nothing new. */
async function assertRefused(holdId: string, recapId: string, commenterId: string, message: string) {
  const noticesBefore = await liveNotices(commenterId);
  const r = await approve(holdId);
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.error.code, 'cannot_publish');
  assert.ok(String(r.body.error.message).startsWith(message), r.body.error.message);
  assert.equal(await commentsBy(recapId, commenterId), 0, 'no comment was published');
  const hold = await holdOf(holdId);
  assert.equal(hold.status, 'PENDING', 'the held comment is still waiting, so it can be rejected');
  assert.equal(hold.publishedId, null);
  assert.equal(hold.decidedById, null);
  assert.equal(await auditFor(holdId, 'approve'), 0, 'no approval was recorded');
  assert.equal(await liveNotices(commenterId), noticesBefore, 'the author is not told it went live');
}
/** Approval succeeds and the comment is published once, by the commenter, with the usual audit and notification. */
async function assertApproved(holdId: string, recapId: string, commenterId: string) {
  const noticesBefore = await liveNotices(commenterId);
  const r = await approve(holdId);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const hold = await holdOf(holdId);
  assert.equal(hold.status, 'APPROVED');
  assert.equal(hold.decidedById, moderator.id);
  const c = await prisma.recapComment.findUniqueOrThrow({ where: { id: r.body.publishedId } });
  assert.equal(c.recapId, recapId);
  assert.equal(c.userId, commenterId);
  assert.equal(c.body, `Nice pace, you ${WORD}`);
  assert.equal(await commentsBy(recapId, commenterId), 1);
  assert.equal(await auditFor(holdId, 'approve'), 1);
  assert.equal(await liveNotices(commenterId), noticesBefore + 1, 'the author is told it is live (as before)');
}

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

  const org = await person('m12org');
  const act = await prisma.activity.create({ data: { slug: `m12-act-${stamp}`, title: `M12 activity ${stamp}`, description: 'A real activity.', organiserName: 'Org', organiserUserId: org.id, status: 'COMPLETED', startsAt: new Date(Date.now() - 86_400_000) } });
  activityId = act.id;
  moderator = await staffWith('m12mod', ['reviews.view', 'reviews.edit']);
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

describe('the commenter is still eligible: approval works as before', () => {
  test('an adult commenting on an adult member’s recap: approved by a reviews.edit moderator, published, audited, notified', async () => {
    const author = await person('m12ra');
    const commenter = await person('m12ca');
    const recap = await recapBy(author);
    const holdId = await heldComment(commenter, recap.id);
    await assertApproved(holdId, recap.id, commenter.id);
    const shown = await api.request('GET', `/recaps/${recap.id}/comments`, { token: commenter.token });
    assert.equal(shown.status, 200);
    assert.equal(shown.body.length, 1, 'the commenter sees their published comment');
  });

  test('the commenter is the recap author: allowed even with their own profile hidden', async () => {
    const author = await person('m12self');
    const recap = await recapBy(author);
    const holdId = await heldComment(author, recap.id);
    await prisma.user.update({ where: { id: author.id }, data: { profileVisibility: 'HIDDEN' } });
    await assertApproved(holdId, recap.id, author.id);
  });

  test('two under-16 members: allowed (no new age restriction)', async () => {
    const author = await person('m12kra');
    const commenter = await person('m12kca');
    await prisma.user.updateMany({ where: { id: { in: [author.id, commenter.id] } }, data: { dateOfBirth: dobFor(14) } });
    const recap = await recapBy(author);
    const holdId = await heldComment(commenter, recap.id);
    await assertApproved(holdId, recap.id, commenter.id);
  });
});

describe('the commenter lost permission after submitting', () => {
  test('a staff moderator (activities.edit) commented on a hidden profile’s recap, then lost the role: refused; with the role: approved', async () => {
    const author = await person('m12hid');
    const recap = await recapBy(author);
    await prisma.user.update({ where: { id: author.id }, data: { profileVisibility: 'HIDDEN' } });

    const keeps = await staffWith('m12keep', ['activities.edit']);
    const kept = await heldComment(keeps, recap.id);
    await assertApproved(kept, recap.id, keeps.id);

    const loses = await staffWith('m12lose', ['activities.edit']);
    const lost = await heldComment(loses, recap.id);
    await prisma.adminRole.update({ where: { id: loses.roleId }, data: { permissions: JSON.stringify(['bookings.view']) } });
    await assertRefused(lost, recap.id, loses.id, CANNOT_SEE);
    // The live rule agrees: they can no longer open the recap's comments.
    assert.equal((await api.request('GET', `/recaps/${recap.id}/comments`, { token: loses.token })).status, 404);
  });

  test('the commenter’s account is suspended: refused (existing rule, unchanged)', async () => {
    const author = await person('m12sra');
    const commenter = await person('m12sca');
    const recap = await recapBy(author);
    const holdId = await heldComment(commenter, recap.id);
    await prisma.user.update({ where: { id: commenter.id }, data: { status: 'SUSPENDED' } });
    await assertRefused(holdId, recap.id, commenter.id, 'The author’s account is no longer active.');
  });
});

describe('the recap became unavailable or its visibility changed', () => {
  test('the recap author hides their profile: refused, then rejection still works', async () => {
    const author = await person('m12vra');
    const commenter = await person('m12vca');
    const recap = await recapBy(author);
    const holdId = await heldComment(commenter, recap.id);
    await prisma.user.update({ where: { id: author.id }, data: { profileVisibility: 'HIDDEN' } });
    await assertRefused(holdId, recap.id, commenter.id, CANNOT_SEE);
    const r = await reject(holdId);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await holdOf(holdId)).status, 'REJECTED');
    assert.equal(await auditFor(holdId, 'reject'), 1);
  });

  test('the recap author’s account is suspended: refused', async () => {
    const author = await person('m12xra');
    const commenter = await person('m12xca');
    const recap = await recapBy(author);
    const holdId = await heldComment(commenter, recap.id);
    await prisma.user.update({ where: { id: author.id }, data: { status: 'SUSPENDED' } });
    await assertRefused(holdId, recap.id, commenter.id, CANNOT_SEE);
  });

  test('a moderator hid the recap: refused (existing rule, unchanged)', async () => {
    const author = await person('m12hra');
    const commenter = await person('m12hca');
    const recap = await recapBy(author);
    const holdId = await heldComment(commenter, recap.id);
    await prisma.activityRecap.update({ where: { id: recap.id }, data: { status: 'HIDDEN' } });
    await assertRefused(holdId, recap.id, commenter.id, UNAVAILABLE);
  });

  test('the activity is no longer listed: refused (existing rule, unchanged)', async () => {
    const org = await person('m12dorg');
    const author = await person('m12dra');
    const commenter = await person('m12dca');
    const act = await prisma.activity.create({ data: { slug: `m12-draft-${stamp}`, title: `M12 draft ${stamp}`, description: 'A real activity.', organiserName: 'Org', organiserUserId: org.id, status: 'COMPLETED', startsAt: new Date(Date.now() - 86_400_000) } });
    const recap = await prisma.activityRecap.create({ data: { activityId: act.id, userId: author.id, caption: 'Recap', media: '[]', status: 'PUBLISHED' } });
    const holdId = await heldComment(commenter, recap.id);
    await prisma.activity.update({ where: { id: act.id }, data: { status: 'DRAFT' } });
    await assertRefused(holdId, recap.id, commenter.id, UNAVAILABLE);
  });
});

describe('the commenter’s existing age-access eligibility changed before approval', () => {
  test('the commenter is now under 16 and the recap author is an adult: refused (the live rule says the same)', async () => {
    const author = await person('m12ara');
    const commenter = await person('m12aca');
    const recap = await recapBy(author);
    const holdId = await heldComment(commenter, recap.id);
    await prisma.user.update({ where: { id: commenter.id }, data: { dateOfBirth: dobFor(14) } });
    await assertRefused(holdId, recap.id, commenter.id, CANNOT_SEE);
    assert.equal((await api.request('POST', `/recaps/${recap.id}/comments`, { token: commenter.token, body: { body: 'Great day out' } })).status, 404, 'live commenting refuses too');
  });

  test('the commenter is in the pause after an age-category change: refused; once the pause ends: approved', async () => {
    const author = await person('m12pra');
    const commenter = await person('m12pca');
    const recap = await recapBy(author);
    const holdId = await heldComment(commenter, recap.id);
    await prisma.user.update({ where: { id: commenter.id }, data: { ageCategoryChangedAt: new Date() } });
    await assertRefused(holdId, recap.id, commenter.id, CANNOT_SEE);
    await prisma.user.update({ where: { id: commenter.id }, data: { ageCategoryChangedAt: null } });
    await assertApproved(holdId, recap.id, commenter.id);
  });

  test('the recap author is now under 16 and the commenter an adult: refused', async () => {
    const author = await person('m12bra');
    const commenter = await person('m12bca');
    const recap = await recapBy(author);
    const holdId = await heldComment(commenter, recap.id);
    await prisma.user.update({ where: { id: author.id }, data: { dateOfBirth: dobFor(14) } });
    await assertRefused(holdId, recap.id, commenter.id, CANNOT_SEE);
  });
});

describe('rejection and withdrawal are unchanged', () => {
  test('rejection: nothing published, REJECTED, audited, the author is told', async () => {
    const author = await person('m12jra');
    const commenter = await person('m12jca');
    const recap = await recapBy(author);
    const holdId = await heldComment(commenter, recap.id);
    const r = await reject(holdId);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await holdOf(holdId)).status, 'REJECTED');
    assert.equal(await commentsBy(recap.id, commenter.id), 0);
    assert.equal(await auditFor(holdId, 'reject'), 1);
    assert.equal(await prisma.notification.count({ where: { userId: commenter.id, title: { contains: 'was not published' } } }), 1);
    assert.equal((await approve(holdId)).status, 409, 'a decided comment cannot be approved');
  });

  test('withdrawal by the author: nothing published, WITHDRAWN; approval afterwards is refused as already decided', async () => {
    const author = await person('m12wra');
    const commenter = await person('m12wca');
    const recap = await recapBy(author);
    const holdId = await heldComment(commenter, recap.id);
    const w = await api.request('POST', `/me/held-posts/${holdId}/withdraw`, { token: commenter.token });
    assert.equal(w.status, 200, JSON.stringify(w.body));
    assert.equal((await holdOf(holdId)).status, 'WITHDRAWN');
    const r = await approve(holdId);
    assert.equal(r.status, 409);
    assert.notEqual(r.body.error.code, 'cannot_publish', 'refused because it was already decided, not by the new check');
    assert.equal(await commentsBy(recap.id, commenter.id), 0);
  });

  test('a moderator without reviews.edit still cannot decide', async () => {
    const author = await person('m12nra');
    const commenter = await person('m12nca');
    const recap = await recapBy(author);
    const holdId = await heldComment(commenter, recap.id);
    const viewer = await staffWith('m12view', ['reviews.view']);
    assert.equal((await approve(holdId, viewer.token)).status, 403);
    assert.equal((await reject(holdId, viewer.token)).status, 403);
    assert.equal((await holdOf(holdId)).status, 'PENDING');
  });
});
