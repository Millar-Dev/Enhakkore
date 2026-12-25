import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { Request } from 'express';
import { CONTENT_MODERATION_KEY, clearContentModerationCache } from '../src/services/contentModerationSettings';
import { clearWordFilterCache } from '../src/services/moderationTerms';
import { heldPostStatusMessage } from '@enhakkore/shared';
import { approveHold, rejectHold } from '../src/services/contentScreening';
import { ACCOUNTS, DEMO_PASSWORD, type Api, prisma, startApi } from './helpers';

/**
 * M5 — abusive-word screening at the five agreed creation points (community
 * and study-group announcements, activity recaps, recap comments, trip
 * reviews, group resources), holding flagged posts, and publishing or
 * rejecting them. Also proves the parts that must NOT change: personal
 * chats, group chats and community chat messages are never screened, the
 * switch OFF creates no holds, and the starter list is not loaded.
 *
 * Only made-up test words are used (never the starter list).
 */

let api: Api;
let owner: string;
let ownerReauth: string;
let ownerUser: { id: string; name: string; email: string };
const stamp = Date.now().toString(36).slice(-6);
let n = 0;

const WORD = 'grubbleflax'; // INSULTS
const WORD2 = 'snorkwump'; // THREATS
const SWITCH = '/cc/content-moderation/switch';
const setSwitch = (enabled: boolean) => api.request('PUT', SWITCH, { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { enabled, reason: 'M5 test' } });

/** The moderator's request, as the M6 endpoints will pass it. */
const moderatorReq = () => ({ auth: { ...ownerUser, permissions: ['*'] }, ip: '127.0.0.1' }) as unknown as Request;

const holdCount = () => prisma.moderationHold.count();
const person = (prefix: string) => api.register(`${prefix}${++n}`);
async function expectApiError(promise: Promise<unknown>, status: number, code: string) {
  await assert.rejects(promise, (error: { status?: number; code?: string; message?: string }) => {
    assert.equal(error.status, status, error.message);
    assert.equal(error.code, code, error.message);
    return true;
  });
}
const notificationsFor = (userId: string, title: string | RegExp) =>
  prisma.notification.findMany({ where: { userId } }).then((rows) => rows.filter((r) => (typeof title === 'string' ? r.title === title : title.test(r.title))));

async function community(kind: 'COMMUNITY' | 'STUDY_GROUP' | 'GROUP', extra: Record<string, unknown> = {}) {
  n += 1;
  return prisma.community.create({ data: { slug: `m5-${kind.toLowerCase()}-${stamp}-${n}`, name: `M5 ${kind} ${stamp} ${n}`, kind, status: 'PUBLISHED', accessType: 'FREE', chatEnabled: true, ...extra } });
}
const join_ = (communityId: string, userId: string, role = 'MEMBER') => prisma.communityMember.create({ data: { communityId, userId, role, status: 'ACTIVE' } });

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  const step = await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);
  ownerReauth = step.body.reauthToken;
  const u = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin } });
  ownerUser = { id: u.id, name: u.name, email: u.email };
  await prisma.platformSetting.deleteMany({ where: { key: CONTENT_MODERATION_KEY } });
  clearContentModerationCache();
  clearWordFilterCache();
  assert.equal(await prisma.moderationTerm.count(), 0, 'the library is empty before the test adds its own words');
  for (const [term, category] of [[WORD, 'INSULTS'], [WORD2, 'THREATS']]) {
    const r = await api.request('POST', '/cc/content-moderation/terms', { token: owner, body: { term, category } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  assert.equal((await setSwitch(true)).status, 200);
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
/* Community announcements                                             */
/* ------------------------------------------------------------------ */

describe('community announcements', () => {
  let c: { id: string; slug: string };
  let adminMember: { token: string; id: string };
  let plain: { token: string; id: string };
  let conv: { id: string };
  const post = (token: string, title: string, body: string) => api.request('POST', `/community/xp/communities/${c.slug}/announcements`, { token, body: { title, body } });
  const chatCopies = (title: string) => prisma.message.count({ where: { conversationId: conv.id, kind: 'ANNOUNCEMENT', body: { contains: title } } });

  before(async () => {
    c = await community('COMMUNITY');
    adminMember = await person('m5ca');
    plain = await person('m5cm');
    await join_(c.id, adminMember.id, 'ADMIN');
    await join_(c.id, plain.id);
  });

  test('a clean announcement from a community admin publishes at once, with its chat copy (as before)', async () => {
    const title = `Training moved ${stamp}`;
    const r = await post(adminMember.token, title, 'We meet at 7am on Saturday instead.');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.ok(await prisma.communityAnnouncement.findUnique({ where: { id: r.body.id } }));
    conv = await prisma.conversation.findUniqueOrThrow({ where: { subjectType_subjectId: { subjectType: 'COMMUNITY', subjectId: c.id } } });
    assert.equal(await chatCopies(title), 1);
    assert.ok(await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: conv.id, userId: plain.id } } }));
  });

  test('a flagged announcement from a community admin who is a member is held: no post, no chat copy', async () => {
    const before = await holdCount();
    const title = `Held notice ${stamp}`;
    const messagesBefore = await prisma.message.count({ where: { conversationId: conv.id } });
    const r = await post(adminMember.token, title, `You are all ${WORD}, show up on time.`);
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.equal(r.body.held, true);
    assert.equal(r.body.status, 'PENDING');
    assert.equal(r.body.surface, 'ANNOUNCEMENT');
    assert.equal(r.body.message, heldPostStatusMessage({ surface: 'ANNOUNCEMENT', status: 'PENDING' }).message);
    assert.equal(await holdCount(), before + 1);
    assert.equal(await prisma.communityAnnouncement.count({ where: { communityId: c.id, title } }), 0, 'the announcement does not exist');
    assert.equal(await prisma.message.count({ where: { conversationId: conv.id } }), messagesBefore, 'no chat copy');
    const hold = await prisma.moderationHold.findUniqueOrThrow({ where: { id: r.body.holdId } });
    assert.equal(hold.contextId, c.id);
    assert.equal(hold.authorId, adminMember.id);
    assert.deepEqual(JSON.parse(hold.payload), { variant: 'COMMUNITY', title, body: `You are all ${WORD}, show up on time.` });
    const matches = JSON.parse(hold.matches);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].field, 'body');
    assert.equal(matches[0].term, WORD);
    assert.equal(matches[0].category, 'INSULTS');
    assert.equal(matches[0].found, WORD);
  });

  test('staff announcements are exempt: published at once even with a listed word', async () => {
    const before = await holdCount();
    const title = `Staff notice ${stamp}`;
    const r = await post(owner, title, `Reminder: calling people a ${WORD} breaks the rules.`);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(await holdCount(), before);
    assert.equal(await chatCopies(title), 1);
  });

  test('approve: the announcement and its chat copy appear only now; the author is told; audited', async () => {
    const title = `Approve me ${stamp}`;
    const held = await post(adminMember.token, title, `Do not be a ${WORD} at the match.`);
    assert.equal(held.status, 202);
    assert.equal(await chatCopies(title), 0);

    const { hold, publishedId } = await approveHold(moderatorReq(), held.body.holdId, 'Friendly banter, fine');
    assert.equal(hold.status, 'APPROVED');
    assert.equal(hold.publishedId, publishedId);
    assert.equal(hold.decidedById, ownerUser.id);
    assert.ok(hold.decidedAt);
    const a = await prisma.communityAnnouncement.findUniqueOrThrow({ where: { id: publishedId } });
    assert.equal(a.title, title);
    assert.equal(a.authorId, adminMember.id, 'published under the author, not the moderator');
    assert.equal(await chatCopies(title), 1, 'chat copy created on approval');
    const told = await notificationsFor(adminMember.id, 'Your announcement is now live');
    assert.equal(told.length, 1);
    assert.equal(told[0]!.link, `/experiences/communities/${c.slug}`);
    assert.ok(!told[0]!.body.includes(WORD), 'no post text in the notification');
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'content_moderation_hold', entityId: hold.id } });
    assert.equal(audit.action, 'approve');
    assert.equal(audit.actorId, ownerUser.id);
    // M18: the audit line records that a note was added, never what it said.
    assert.match(audit.summary, /approved and published\. A moderator note was added$/);
    assert.ok(!audit.summary.includes('Friendly banter') && !(audit.after ?? '').includes('Friendly banter'), 'no note text in the audit line');

    // A second decision is refused and names who decided.
    await expectApiError(approveHold(moderatorReq(), hold.id), 409, 'already_decided');
    await expectApiError(rejectHold(moderatorReq(), hold.id, 'ABUSIVE'), 409, 'already_decided');
    assert.equal(await chatCopies(title), 1, 'still one chat copy');
  });

  test('two moderators approving at the same moment publish it exactly once', async () => {
    const title = `Race ${stamp}`;
    const held = await post(adminMember.token, title, `${WORD} alert`);
    const results = await Promise.allSettled([approveHold(moderatorReq(), held.body.holdId), approveHold(moderatorReq(), held.body.holdId)]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    assert.equal(failed.reason.code, 'already_decided');
    assert.equal(await prisma.communityAnnouncement.count({ where: { communityId: c.id, title } }), 1);
    assert.equal(await chatCopies(title), 1);
  });

  test('reject: nothing is published; the author learns the category, never the word; audited', async () => {
    const title = `Reject me ${stamp}`;
    const held = await post(adminMember.token, title, `I will ${WORD2} anyone who is late`);
    const hold = await rejectHold(moderatorReq(), held.body.holdId, 'THREATS', 'Second warning');
    assert.equal(hold.status, 'REJECTED');
    assert.equal(hold.reason, 'THREATS');
    assert.equal(hold.note, 'Second warning');
    assert.equal(hold.publishedId, null);
    assert.equal(await prisma.communityAnnouncement.count({ where: { communityId: c.id, title } }), 0);
    assert.equal(await chatCopies(title), 0);
    const told = await notificationsFor(adminMember.id, 'Your announcement was not published');
    assert.equal(told.length, 1);
    assert.match(told[0]!.body, /Threats/);
    assert.ok(!told[0]!.body.includes(WORD2), 'the exact word is never sent to the author');
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'content_moderation_hold', entityId: hold.id } });
    assert.equal(audit.action, 'reject');
    assert.match(audit.summary, /Reason: Threats or intimidation\. A moderator note was added$/);
    assert.ok(!audit.summary.includes('Second warning') && !(audit.after ?? '').includes('Second warning'), 'no note text in the audit line');
    assert.ok(await prisma.moderationHold.findUnique({ where: { id: hold.id } }), 'the held entry is kept');
  });

  test('approval re-checks the author: a demoted admin cannot be published; the hold stays pending', async () => {
    const title = `Demoted ${stamp}`;
    const held = await post(adminMember.token, title, `${WORD} everywhere`);
    await prisma.communityMember.update({ where: { communityId_userId: { communityId: c.id, userId: adminMember.id } }, data: { role: 'MEMBER' } });
    try {
      await expectApiError(approveHold(moderatorReq(), held.body.holdId), 409, 'cannot_publish');
      assert.equal((await prisma.moderationHold.findUniqueOrThrow({ where: { id: held.body.holdId } })).status, 'PENDING');
      assert.equal(await prisma.communityAnnouncement.count({ where: { communityId: c.id, title } }), 0);
      assert.equal(await chatCopies(title), 0);
      // Rejecting it still works.
      assert.equal((await rejectHold(moderatorReq(), held.body.holdId, 'OTHER')).status, 'REJECTED');
    } finally {
      await prisma.communityMember.update({ where: { communityId_userId: { communityId: c.id, userId: adminMember.id } }, data: { role: 'ADMIN' } });
    }
  });

  test('ordinary members still cannot post announcements at all (unchanged)', async () => {
    const before = await holdCount();
    assert.equal((await post(plain.token, `Not mine ${stamp}`, `${WORD} test`)).status, 403);
    assert.equal(await holdCount(), before, 'a refused post is not held either');
  });
});

/* ------------------------------------------------------------------ */
/* Study-group announcements                                           */
/* ------------------------------------------------------------------ */

describe('study-group announcements', () => {
  let g: { id: string; slug: string };
  let groupAdmin: { token: string; id: string };
  let plain: { token: string; id: string };
  const post = (token: string, title: string, body: string) => api.request('POST', `/community/study-groups/${g.slug}/announcements`, { token, body: { title, body } });
  const memberNotices = (title: string) => prisma.notification.count({ where: { userId: plain.id, type: 'COMMUNITY_ANNOUNCEMENT', title: { contains: title } } });

  before(async () => {
    g = await community('STUDY_GROUP');
    groupAdmin = await person('m5sa');
    plain = await person('m5sm');
    await join_(g.id, groupAdmin.id, 'ADMIN');
    await join_(g.id, plain.id);
  });

  test('clean: published at once and members are notified (as before)', async () => {
    const title = `Revision Monday ${stamp}`;
    const r = await post(groupAdmin.token, title, 'Bring past papers from 2023.');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(await memberNotices(title), 1);
  });

  test('flagged: held; no announcement and no member notification until approved', async () => {
    const title = `Held revision ${stamp}`;
    const r = await post(groupAdmin.token, title, `Whoever is a ${WORD} can stay home.`);
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.equal(await prisma.communityAnnouncement.count({ where: { communityId: g.id, title } }), 0);
    assert.equal(await memberNotices(title), 0, 'nobody is notified of a held announcement');
    const hold = await prisma.moderationHold.findUniqueOrThrow({ where: { id: r.body.holdId } });
    assert.equal(JSON.parse(hold.payload).variant, 'STUDY_GROUP');

    const { publishedId } = await approveHold(moderatorReq(), hold.id);
    assert.equal((await prisma.communityAnnouncement.findUniqueOrThrow({ where: { id: publishedId } })).communityId, g.id);
    assert.equal(await memberNotices(title), 1, 'members are notified on approval');
  });

  test('rejected: members are never notified', async () => {
    const title = `Rejected revision ${stamp}`;
    const r = await post(groupAdmin.token, title, `${WORD2} you`);
    await rejectHold(moderatorReq(), r.body.holdId, 'THREATS');
    assert.equal(await prisma.communityAnnouncement.count({ where: { communityId: g.id, title } }), 0);
    assert.equal(await memberNotices(title), 0);
  });

  test('staff are exempt', async () => {
    const before = await holdCount();
    const title = `Staff revision ${stamp}`;
    const r = await post(owner, title, `The word ${WORD} is not allowed here.`);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(await holdCount(), before);
    assert.equal(await memberNotices(title), 1);
  });
});

/* ------------------------------------------------------------------ */
/* Activity recaps and recap comments                                  */
/* ------------------------------------------------------------------ */

describe('activity recaps and recap comments', () => {
  const img = (k: number) => `https://res.cloudinary.com/demo/image/upload/v1/enhakkore/recaps/m5${stamp}${k}.jpg`;
  let act: { id: string };
  let joinedA: { token: string; id: string };
  let joinedB: { token: string; id: string };
  let cleanRecapId = '';

  before(async () => {
    const org = await person('m5ro');
    joinedA = await person('m5ra');
    joinedB = await person('m5rb');
    act = await prisma.activity.create({ data: { slug: `m5-act-${stamp}`, title: `M5 activity ${stamp}`, description: 'A real activity.', organiserName: 'Org', organiserUserId: org.id, status: 'COMPLETED', startsAt: new Date(Date.now() - 86400000) } });
    for (const p of [joinedA, joinedB]) await prisma.activityParticipant.create({ data: { activityId: act.id, userId: p.id, status: 'APPROVED' } });
  });

  test('clean recap publishes at once (as before)', async () => {
    const r = await api.request('POST', '/recaps', { token: joinedB.token, body: { activityId: act.id, caption: 'Great run this morning!', media: [{ url: img(1), kind: 'IMAGE' }] } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    cleanRecapId = r.body.id;
  });

  test('flagged caption is held; a retry with the same client key returns the same held entry; approve publishes it once', async () => {
    const body = { activityId: act.id, caption: `Pace was slow, what a ${WORD}`, media: [{ url: img(2), kind: 'IMAGE' }], clientKey: `m5key${stamp}a` };
    const first = await api.request('POST', '/recaps', { token: joinedA.token, body });
    assert.equal(first.status, 202, JSON.stringify(first.body));
    assert.equal(await prisma.activityRecap.count({ where: { activityId: act.id, userId: joinedA.id } }), 0, 'no recap exists');
    const again = await api.request('POST', '/recaps', { token: joinedA.token, body });
    assert.equal(again.status, 202);
    assert.equal(again.body.holdId, first.body.holdId, 'a double tap does not create a second held entry');
    assert.equal(await prisma.moderationHold.count({ where: { surface: 'RECAP', authorId: joinedA.id } }), 1);

    const { publishedId } = await approveHold(moderatorReq(), first.body.holdId);
    const recap = await prisma.activityRecap.findUniqueOrThrow({ where: { id: publishedId } });
    assert.equal(recap.caption, body.caption);
    assert.equal(recap.activityId, act.id);
    assert.equal(recap.userId, joinedA.id);
    assert.deepEqual(JSON.parse(recap.media), body.media);
    // The same client key now returns the published recap, not a new one.
    const replay = await api.request('POST', '/recaps', { token: joinedA.token, body });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.id, publishedId);
    assert.equal(await prisma.activityRecap.count({ where: { activityId: act.id, userId: joinedA.id } }), 1);
    assert.equal((await notificationsFor(joinedA.id, 'Your recap is now live')).length, 1);
  });

  test('rejected recap is never published', async () => {
    const r = await api.request('POST', '/recaps', { token: joinedB.token, body: { activityId: act.id, caption: `${WORD2} the referee`, media: [{ url: img(3), kind: 'IMAGE' }] } });
    assert.equal(r.status, 202);
    await rejectHold(moderatorReq(), r.body.holdId, 'THREATS');
    assert.equal(await prisma.activityRecap.count({ where: { activityId: act.id, userId: joinedB.id } }), 1, 'only the earlier clean recap');
  });

  test('the existing sexual-content check still runs first (unchanged)', async () => {
    const before = await holdCount();
    const r = await api.request('POST', '/recaps', { token: joinedB.token, body: { activityId: act.id, caption: `send nudes ${WORD}`, media: [{ url: img(4), kind: 'IMAGE' }] } });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.equal(await holdCount(), before);
  });

  test('comments: clean publishes, flagged is held, approve publishes, reject does not', async () => {
    const path = `/recaps/${cleanRecapId}/comments`;
    const clean = await api.request('POST', path, { token: joinedA.token, body: { body: 'Well done everyone!' } });
    assert.equal(clean.status, 201, JSON.stringify(clean.body));

    const flagged = await api.request('POST', path, { token: joinedA.token, body: { body: `You ran like a ${WORD}` } });
    assert.equal(flagged.status, 202, JSON.stringify(flagged.body));
    assert.equal(await prisma.recapComment.count({ where: { recapId: cleanRecapId, body: { contains: WORD } } }), 0);
    const hold = await prisma.moderationHold.findUniqueOrThrow({ where: { id: flagged.body.holdId } });
    assert.equal(hold.surface, 'RECAP_COMMENT');
    assert.equal(hold.contextId, cleanRecapId);
    const { publishedId } = await approveHold(moderatorReq(), hold.id);
    assert.equal((await prisma.recapComment.findUniqueOrThrow({ where: { id: publishedId } })).body, `You ran like a ${WORD}`);

    const flagged2 = await api.request('POST', path, { token: joinedA.token, body: { body: `${WORD2} you all` } });
    await rejectHold(moderatorReq(), flagged2.body.holdId, 'THREATS');
    assert.equal(await prisma.recapComment.count({ where: { recapId: cleanRecapId, body: { contains: WORD2 } } }), 0);
  });
});

/* ------------------------------------------------------------------ */
/* Trip reviews                                                        */
/* ------------------------------------------------------------------ */

describe('trip reviews', () => {
  let trip: { id: string };
  async function finishedBooking(userId: string) {
    const start = new Date(Date.now() - 10 * 86_400_000);
    const dep = await prisma.tripDate.create({ data: { tripId: trip.id, startDate: start, endDate: new Date(start.getTime() + 3 * 86_400_000), capacity: 20, seatsBooked: 1, status: 'OPEN' } });
    return prisma.booking.create({ data: { reference: `M5-${stamp}-${++n}`, tripId: trip.id, tripDateId: dep.id, userId, status: 'CONFIRMED', paymentStatus: 'PAID', tripAmount: 1000, totalAmount: 1000 } });
  }
  const review = (token: string, bookingReference: string, body: string, title?: string) => api.request('POST', '/me/reviews', { token, body: { bookingReference, rating: 4, title, body } });

  before(async () => {
    // A trip of its own, so no seed trip's rating changes.
    const seed = await prisma.trip.findFirstOrThrow();
    trip = await prisma.trip.create({ data: { organizerId: seed.organizerId, destinationId: seed.destinationId, title: `M5 trip ${stamp}`, slug: `m5-trip-${stamp}`, summary: 'Test trip.', description: 'Test trip for review moderation.', durationDays: 3, durationNights: 2, basePrice: 1000, heroImage: seed.heroImage } });
  });

  test('clean review publishes at once and completes the booking (as before)', async () => {
    const m = await person('m5tr');
    const b = await finishedBooking(m.id);
    const r = await review(m.token, b.reference, 'A wonderful three days with a very kind guide.');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status, 'COMPLETED');
    assert.equal((await prisma.trip.findUniqueOrThrow({ where: { id: trip.id } })).reviewCount, 1);
  });

  test('flagged review is held; the booking is unchanged; a second review waits (review_pending); approve publishes and refreshes ratings', async () => {
    const m = await person('m5th');
    const b = await finishedBooking(m.id);
    const r = await review(m.token, b.reference, 'The driver was a total grubbleflax the whole way.', 'Mixed');
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.equal(await prisma.review.count({ where: { bookingId: b.id } }), 0);
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status, 'CONFIRMED', 'booking not completed while held');
    const second = await review(m.token, b.reference, 'Trying again with a cleaner review text here.');
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'review_pending');

    const { publishedId } = await approveHold(moderatorReq(), r.body.holdId);
    const saved = await prisma.review.findUniqueOrThrow({ where: { id: publishedId } });
    assert.equal(saved.bookingId, b.id);
    assert.equal(saved.userId, m.id);
    assert.equal(saved.rating, 4);
    assert.equal(saved.title, 'Mixed');
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status, 'COMPLETED');
    assert.equal((await prisma.trip.findUniqueOrThrow({ where: { id: trip.id } })).reviewCount, 2, 'ratings refreshed on approval');
    assert.equal((await review(m.token, b.reference, 'One more review should not be possible now.')).body.error.code, 'already_reviewed');
  });

  test('rejected review publishes nothing; the traveller may then write a new one', async () => {
    const m = await person('m5tj');
    const b = await finishedBooking(m.id);
    const r = await review(m.token, b.reference, `I will ${WORD2} the organiser if this happens again.`);
    assert.equal(r.status, 202);
    await rejectHold(moderatorReq(), r.body.holdId, 'THREATS');
    assert.equal(await prisma.review.count({ where: { bookingId: b.id } }), 0);
    assert.equal((await prisma.trip.findUniqueOrThrow({ where: { id: trip.id } })).reviewCount, 2);
    const again = await review(m.token, b.reference, 'Calmer now: the trip was fine but the bus was late.');
    assert.equal(again.status, 201, JSON.stringify(again.body));
  });
});

/* ------------------------------------------------------------------ */
/* Group resources                                                     */
/* ------------------------------------------------------------------ */

describe('group resources', () => {
  let g: { id: string; slug: string };
  let m: { token: string; id: string };
  const add = (title: string, body: string) => api.request('POST', `/community/groups/${g.slug}/resources`, { token: m.token, body: { kind: 'NOTE', title, body } });

  before(async () => {
    g = await community('STUDY_GROUP');
    m = await person('m5gr');
    await join_(g.id, m.id);
  });

  test('clean publishes; flagged is held; approve publishes; reject does not', async () => {
    assert.equal((await add(`Heart sounds ${stamp}`, 'S1 and S2 explained.')).status, 201);

    const held = await add(`Notes for ${WORD}`, 'Chapter 3 summary.');
    assert.equal(held.status, 202, JSON.stringify(held.body));
    assert.equal(await prisma.groupResource.count({ where: { communityId: g.id, title: `Notes for ${WORD}` } }), 0);
    const hold = await prisma.moderationHold.findUniqueOrThrow({ where: { id: held.body.holdId } });
    assert.equal(JSON.parse(hold.matches)[0].field, 'title');
    const { publishedId } = await approveHold(moderatorReq(), hold.id);
    const res = await prisma.groupResource.findUniqueOrThrow({ where: { id: publishedId } });
    assert.equal(res.createdById, m.id);
    assert.equal(res.kind, 'NOTE');
    assert.equal(res.body, 'Chapter 3 summary.');

    const rejected = await add(`Chapter 4 ${stamp}`, `${WORD2} anyone who copies`);
    await rejectHold(moderatorReq(), rejected.body.holdId, 'THREATS');
    assert.equal(await prisma.groupResource.count({ where: { communityId: g.id, title: `Chapter 4 ${stamp}` } }), 0);
  });

  test('a muted author cannot be published on approval', async () => {
    const held = await add(`Muted ${stamp}`, `${WORD} notes`);
    await prisma.communityMember.update({ where: { communityId_userId: { communityId: g.id, userId: m.id } }, data: { mutedUntil: new Date(Date.now() + 3_600_000) } });
    try {
      await expectApiError(approveHold(moderatorReq(), held.body.holdId), 409, 'cannot_publish');
      assert.equal(await prisma.groupResource.count({ where: { communityId: g.id, title: `Muted ${stamp}` } }), 0);
    } finally {
      await prisma.communityMember.update({ where: { communityId_userId: { communityId: g.id, userId: m.id } }, data: { mutedUntil: null } });
    }
  });
});

/* ------------------------------------------------------------------ */
/* Chats and DMs: unchanged                                            */
/* ------------------------------------------------------------------ */

describe('personal chats, group chats and community chat messages are never screened', () => {
  const text = `Haha you ${WORD}, I will ${WORD2} you at FIFA tonight`;

  test('a private (DM) message with listed words is delivered unchanged, no hold', async () => {
    const a = await person('m5da');
    const b = await person('m5db');
    const conv = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'dm', directKey: [a.id, b.id].sort().join(':'), requestStatus: 'ACCEPTED', requestedById: a.id, members: { create: [{ userId: a.id }, { userId: b.id }] } } });
    const before = await holdCount();
    const r = await api.request('POST', `/messages/${conv.id}/messages`, { token: a.token, body: { body: text } });
    assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.body));
    assert.equal(await holdCount(), before);
    assert.equal(r.body.body, text);
    // Private messages are encrypted at rest; the recipient reads exactly what was sent.
    const saved = await prisma.message.findFirstOrThrow({ where: { conversationId: conv.id, userId: a.id } });
    assert.equal(saved.moderatedAt, null);
    const read = await api.request('GET', `/messages/${conv.id}`, { token: b.token });
    assert.equal(read.status, 200);
    assert.ok(read.body.items.some((m: { body: string }) => m.body === text), 'delivered word for word');
  });

  test('a community chat message with listed words is delivered unchanged, no hold', async () => {
    const c = await community('COMMUNITY');
    const m = await person('m5cc');
    await join_(c.id, m.id);
    const opened = await api.request('POST', '/experience-chats/open', { token: m.token, body: { subjectType: 'COMMUNITY', subjectId: c.id } });
    assert.ok(opened.status < 300, JSON.stringify(opened.body));
    const before = await holdCount();
    const r = await api.request('POST', `/experience-chats/${opened.body.id}/messages`, { token: m.token, body: { body: text } });
    assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.body));
    assert.equal(await holdCount(), before);
    const saved = await prisma.message.findFirstOrThrow({ where: { conversationId: opened.body.id, userId: m.id } });
    assert.equal(saved.body, text);
    assert.equal(saved.moderatedAt, null);
  });

  test('a group (study group) chat message with listed words is delivered unchanged, no hold', async () => {
    const g = await community('STUDY_GROUP');
    const m = await person('m5gc');
    await join_(g.id, m.id);
    const opened = await api.request('POST', '/experience-chats/open', { token: m.token, body: { subjectType: 'COMMUNITY', subjectId: g.id } });
    assert.ok(opened.status < 300, JSON.stringify(opened.body));
    const before = await holdCount();
    const r = await api.request('POST', `/experience-chats/${opened.body.id}/messages`, { token: m.token, body: { body: text } });
    assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.body));
    assert.equal(await holdCount(), before);
    assert.equal((await prisma.message.findFirstOrThrow({ where: { conversationId: opened.body.id, userId: m.id } })).body, text);
  });

  test('a trip group chat message with listed words is delivered unchanged, no hold', async () => {
    const organizerUser = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.organizer } });
    const conv = await prisma.conversation.findFirstOrThrow({ where: { tripDateId: { not: null }, archivedAt: null, departure: { endDate: { gt: new Date() }, trip: { organizer: { userId: organizerUser.id } } } }, include: { departure: true } });
    const m = await person('m5tc');
    await prisma.booking.create({ data: { reference: `M5C-${stamp}-${++n}`, tripId: conv.departure!.tripId, tripDateId: conv.tripDateId!, userId: m.id, status: 'CONFIRMED', paymentStatus: 'PAID', tripAmount: 1000, totalAmount: 1000 } });
    await prisma.conversationMember.create({ data: { conversationId: conv.id, userId: m.id, role: 'TRAVELER' } });
    const before = await holdCount();
    const r = await api.request('POST', `/conversations/${conv.id}/messages`, { token: m.token, body: { body: text } });
    assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.body));
    assert.equal(await holdCount(), before);
    assert.equal((await prisma.message.findFirstOrThrow({ where: { conversationId: conv.id, userId: m.id } })).body, text);
  });

  test('scope guard: only the five covered posting routes use the screening service', () => {
    const root = resolve(__dirname, '../src');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (full.endsWith('.ts')) files.push(full);
      }
    };
    walk(root);
    const users = files
      .filter((f) => !f.endsWith('contentScreening.ts') && /contentScreening/.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(root.length + 1))
      .sort();
    // The five posting routes, plus (from M6) the moderators' queue and the author's own list, which only read and decide holds,
    // plus (from M13) the deleted-account retention job, which only withdraws and clears holds and never screens,
    // plus (owner decision, final closure) the two chat routes, which hold what the sexual-content filter catches
    // (holdPost) and never run the word filter, and safety.ts, which only names the queue in a comment.
    assert.deepEqual(users, ['routes/cc/contentModeration.ts', 'routes/conversations.ts', 'routes/groupChats.ts', 'routes/groups.ts', 'routes/me.ts', 'routes/recaps.ts', 'routes/studyGroups.ts', 'routes/xp.ts', 'services/heldPostQueue.ts', 'services/heldPostRetention.ts', 'services/safety.ts']);
    const screeners = files
      .filter((f) => !f.endsWith('contentScreening.ts') && /screenPost\(/.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(root.length + 1))
      .sort();
    assert.deepEqual(screeners, ['routes/groups.ts', 'routes/me.ts', 'routes/recaps.ts', 'routes/studyGroups.ts', 'routes/xp.ts']);
    // The chat, DM, realtime, story, place-review and prediction code does not screen with the word filter.
    for (const f of ['routes/messages.ts', 'routes/groupChats.ts', 'routes/conversations.ts', 'realtime/socket.ts', 'routes/predictions.ts', 'routes/explore.ts', 'routes/community.ts']) {
      assert.doesNotMatch(readFileSync(join(root, f), 'utf8'), /screenPost|wordFilter|moderationTerms|contentModerationSettings/, f);
    }
    // DMs, the live socket, stories, place reviews and predictions do not touch the held-post service at all.
    for (const f of ['routes/messages.ts', 'realtime/socket.ts', 'routes/predictions.ts', 'routes/explore.ts', 'routes/community.ts']) {
      assert.doesNotMatch(readFileSync(join(root, f), 'utf8'), /contentScreening/, f);
    }
    // The two chat routes use only the hold side of it, for the sexual-content filter.
    for (const f of ['routes/groupChats.ts', 'routes/conversations.ts']) {
      const line = readFileSync(join(root, f), 'utf8').match(/^import \{([^}]*)\} from '\.\.\/services\/contentScreening';$/m);
      assert.ok(line, f);
      assert.deepEqual(line![1].split(',').map((n) => n.trim()).sort(), ['cannotPublish', 'heldChatError', 'holdPost', 'registerHeldPublisher'], f);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Switch OFF                                                          */
/* ------------------------------------------------------------------ */

describe('Abusive-Word Moderation OFF', () => {
  test('no new holds; flagged posts publish normally; posts already held stay held; existing checks still run', async () => {
    const c = await community('COMMUNITY');
    const adminMember = await person('m5off');
    await join_(c.id, adminMember.id, 'ADMIN');
    const post = (title: string, body: string) => api.request('POST', `/community/xp/communities/${c.slug}/announcements`, { token: adminMember.token, body: { title, body } });

    // Held while ON.
    const heldTitle = `Held before off ${stamp}`;
    const held = await post(heldTitle, `${WORD} before the switch`);
    assert.equal(held.status, 202);

    assert.equal((await setSwitch(false)).status, 200);
    try {
      const before = await holdCount();
      const title = `While off ${stamp}`;
      const r = await post(title, `${WORD} while the switch is off`);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(await holdCount(), before, 'no new holds while OFF');
      const conv = await prisma.conversation.findUniqueOrThrow({ where: { subjectType_subjectId: { subjectType: 'COMMUNITY', subjectId: c.id } } });
      assert.equal(await prisma.message.count({ where: { conversationId: conv.id, body: { contains: title } } }), 1);

      // Turning the switch OFF does not publish what was already held.
      const stillHeld = await prisma.moderationHold.findUniqueOrThrow({ where: { id: held.body.holdId } });
      assert.equal(stillHeld.status, 'PENDING');
      assert.equal(stillHeld.publishedId, null);
      assert.equal(await prisma.communityAnnouncement.count({ where: { communityId: c.id, title: heldTitle } }), 0);

      // Group resource, too.
      const g = await community('STUDY_GROUP');
      const m = await person('m5offg');
      await join_(g.id, m.id);
      assert.equal((await api.request('POST', `/community/groups/${g.slug}/resources`, { token: m.token, body: { kind: 'NOTE', title: `${WORD} notes`, body: 'x' } })).status, 201);
      assert.equal(await holdCount(), before);

      // Reporting still works with the switch off.
      const reporter = await person('m5rep');
      const filed = await api.request('POST', '/community/reports', { token: reporter.token, body: { targetType: 'USER', targetId: adminMember.id, reason: 'Abusive language', details: 'M5 test report with the filter off' } });
      assert.equal(filed.status, 201, JSON.stringify(filed.body));
    } finally {
      assert.equal((await setSwitch(true)).status, 200);
    }
  });
});

describe('the starter list is not loaded', () => {
  test('the library holds only this test\'s two made-up words; no starter-list entry is in the database', async () => {
    const terms = await prisma.moderationTerm.findMany({ select: { term: true } });
    assert.deepEqual(terms.map((t) => t.term).sort(), [WORD, WORD2].sort());
    const draft = JSON.parse(readFileSync(resolve(__dirname, '../../../docs/trust-safety/starter-word-list.draft.json'), 'utf8'));
    const entries: { term: string }[] = draft.entries ?? draft.terms ?? [];
    assert.ok(entries.length > 0, 'the draft file is readable');
    const listed = new Set(terms.map((t) => t.term));
    assert.ok(entries.every((e) => !listed.has(e.term)));
  });
});
