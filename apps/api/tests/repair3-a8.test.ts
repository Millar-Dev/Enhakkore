/**
 * Repair 3, A-8: "Moderators can read reported messages but cannot act on them."
 *
 * The Moderator now holds one narrow special right, reviews.act_on_reports: from an open report only,
 * remove the reported message and suspend the member the report is about. It is not messages.edit
 * (which also changes the messaging settings), gives no access to other conversations, never reaches a
 * team, organiser or owner account, needs a written reason, is audited, and applies once.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { hasPermission } from '@enhakkore/shared';
import { ACCOUNTS, prisma } from './helpers';
import { openAccessDesk, roleNamed, uniq, type Desk } from './acDesk';

let d: Desk;
const T = uniq().replace(/\W/g, '').slice(-8);
type Who = { token: string; id: string };
let moderator: Who, moderator2: Who, reviewsOnly: Who;
const REASON = 'Repeated threats in private messages, confirmed on review.';

/** A private conversation between two people, a message from `from`, and `to`'s report of it. */
async function reportedMessage(from: Who | { id: string; token: string }, to: Who, text = `reported ${uniq()}`) {
  const dm = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Direct', requestStatus: 'ACCEPTED', members: { create: [{ userId: from.id }, { userId: to.id }] } } as never });
  const message = await prisma.message.create({ data: { conversationId: dm.id, userId: from.id, body: text } });
  const made = await d.api.request('POST', `/messages/${dm.id}/report`, { token: to.token, body: { messageId: message.id, reason: 'Harassment' } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const report = await prisma.report.findFirstOrThrow({ where: { targetId: message.id } });
  return { dm, message, report };
}
const member = async (tag: string) => {
  const who = await d.api.register(`${tag}${T}`);
  await prisma.user.update({ where: { id: who.id }, data: { dateOfBirth: new Date('1990-01-01') } });
  return who;
};
const resolve = (who: Who | string, id: string, body: Record<string, unknown>) => d.api.request('POST', `/cc/messages/reports/${id}/resolve`, { token: typeof who === 'string' ? who : who.token, body });

describe('Repair 3 · A-8 Moderators act on reports, narrowly', () => {
  before(async () => {
    d = await openAccessDesk();
    moderator = await d.staffWith(`zr3hmod${T}`, roleNamed('Moderator').permissions);
    moderator2 = await d.staffWith(`zr3hmo2${T}`, roleNamed('Moderator').permissions);
    reviewsOnly = await d.staffWith(`zr3hrev${T}`, ['reviews.*', 'messages.view']);
  });
  after(async () => { await d.api.close(); });

  test('the Moderator right is narrow: not messages.edit, not in reviews.*, no messaging settings', async () => {
    const perms = roleNamed('Moderator').permissions;
    assert.ok(perms.includes('reviews.act_on_reports'));
    assert.ok(!hasPermission(perms, 'messages.edit'), 'the Moderator does not hold messages.edit');
    assert.ok(!hasPermission(['reviews.*'], 'reviews.act_on_reports'), 'reviews.* does not include the special right');
    for (const name of ['General Admin', 'Customer Support', 'Finance Manager', 'Travel Manager', 'Community Manager', 'Gaming Manager']) {
      const role = roleNamed(name);
      if (role) assert.ok(!hasPermission(role.permissions, 'reviews.act_on_reports'), `${name} does not gain it`);
    }
    const put = await d.api.request('PUT', '/cc/messages/settings', { token: moderator.token, body: { unsendMinutes: 5 } });
    assert.equal(put.status, 403, 'the Moderator cannot change the messaging settings');
  });

  test('a Moderator removes a reported message and closes the report, with an audit entry', async () => {
    const [a, b] = [await member('zr3ha'), await member('zr3hb')];
    const { message, report } = await reportedMessage(a, b);
    const r = await resolve(moderator, report.id, { status: 'RESOLVED', resolution: 'Removed: a threat.', removeMessage: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const after = await prisma.message.findUniqueOrThrow({ where: { id: message.id } });
    assert.ok(after.deletedAt, 'the reported message is removed');
    assert.equal((await prisma.report.findUniqueOrThrow({ where: { id: report.id } })).status, 'RESOLVED');
    const log = await prisma.auditLog.findFirst({ where: { entityId: report.id, actorId: moderator.id } });
    assert.ok(log?.sensitive, 'audited as sensitive');
  });

  test('a Moderator suspends the author of the reported message: signed out, audited with the reason', async () => {
    const [a, b] = [await member('zr3hc'), await member('zr3hd')];
    const { report } = await reportedMessage(a, b);
    const r = await resolve(moderator, report.id, { status: 'RESOLVED', resolution: REASON, suspendUserId: a.id });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const user = await prisma.user.findUniqueOrThrow({ where: { id: a.id } });
    assert.equal(user.status, 'SUSPENDED');
    assert.equal(user.statusReason, REASON);
    assert.equal(await prisma.session.count({ where: { userId: a.id, revokedAt: null } }), 0, 'every session is signed out');
    const log = await prisma.auditLog.findFirst({ where: { entityType: 'members', entityId: a.id, actorId: moderator.id } });
    assert.ok(log?.sensitive && log.summary.includes(report.id) && log.summary.includes('Repeated threats'), 'audited with the report and the reason');
    assert.equal((await d.api.request('GET', '/auth/session', { token: a.token })).status, 401, 'the suspended member is signed out');
  });

  test('never anyone else: not the reporter, not an unrelated member', async () => {
    const [a, b, c] = [await member('zr3he'), await member('zr3hf'), await member('zr3hg')];
    const { report } = await reportedMessage(a, b);
    for (const other of [b, c]) {
      const r = await resolve(moderator, report.id, { status: 'RESOLVED', resolution: REASON, suspendUserId: other.id });
      assert.equal(r.status, 403, `${other === b ? 'reporter' : 'unrelated'}: ${JSON.stringify(r.body)}`);
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).status, 'ACTIVE');
    }
    assert.equal((await prisma.report.findUniqueOrThrow({ where: { id: report.id } })).status, 'OPEN', 'a refused action leaves the report open');
  });

  test('never a team, organiser or owner account, even when it is the subject', async () => {
    const b = await member('zr3hh');
    const staff = await d.staffWith(`zr3hstf${T}`, ['reviews.view']);
    const byEmail = async (email: string) => ({ token: await d.api.login(email), id: (await prisma.user.findUniqueOrThrow({ where: { email } })).id });
    const organiser = await byEmail(ACCOUNTS.organizer);
    const owner = await byEmail(ACCOUNTS.admin);
    for (const [label, subject] of [['team', staff], ['organiser', organiser], ['owner', owner]] as const) {
      const { report } = await reportedMessage(subject, b);
      const r = await resolve(moderator, report.id, { status: 'RESOLVED', resolution: REASON, suspendUserId: subject.id });
      assert.equal(r.status, 403, `${label}: ${JSON.stringify(r.body)}`);
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: subject.id } })).status, 'ACTIVE', `${label} stays active`);
      assert.equal((await prisma.report.findUniqueOrThrow({ where: { id: report.id } })).status, 'OPEN');
    }
  });

  test('a reason is required, and the right is needed: reviews.* alone or other roles cannot act', async () => {
    const [a, b] = [await member('zr3hi'), await member('zr3hj')];
    const { report } = await reportedMessage(a, b);
    assert.ok([400, 422].includes((await resolve(moderator, report.id, { status: 'RESOLVED', resolution: 'no', suspendUserId: a.id })).status), 'no reason');
    assert.equal((await resolve(moderator, report.id, { status: 'RESOLVED', resolution: 'Bad words', suspendUserId: a.id })).status, 422, 'a suspension needs a real reason');
    assert.equal((await resolve(reviewsOnly, report.id, { status: 'RESOLVED', resolution: REASON, removeMessage: true })).status, 403, 'reviews.* alone');
    for (const name of ['Customer Support', 'Finance Manager', 'Community Manager', 'Gaming Manager']) {
      const role = roleNamed(name);
      if (!role) continue;
      const who = await d.staffWith(`zr3hx${name.replace(/\W/g, '').slice(0, 6).toLowerCase()}${T}`, role.permissions);
      assert.equal((await resolve(who, report.id, { status: 'RESOLVED', resolution: REASON, suspendUserId: a.id })).status, 403, name);
    }
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: a.id } })).status, 'ACTIVE');
    assert.equal((await prisma.report.findUniqueOrThrow({ where: { id: report.id } })).status, 'OPEN');
  });

  test('only once: two Moderators at the same moment, then again after it closed', async () => {
    const [a, b] = [await member('zr3hk'), await member('zr3hl')];
    const { report } = await reportedMessage(a, b);
    const both = await Promise.all([moderator, moderator2].map((who) => resolve(who, report.id, { status: 'RESOLVED', resolution: REASON, suspendUserId: a.id, removeMessage: true })));
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], JSON.stringify(both.map((r) => r.body)));
    assert.equal(await prisma.auditLog.count({ where: { entityType: 'members', entityId: a.id } }), 1, 'one suspension entry');
    assert.equal(await prisma.auditLog.count({ where: { entityType: 'reports', entityId: report.id } }), 1, 'one close entry');
    assert.equal((await resolve(moderator, report.id, { status: 'DISMISSED', resolution: 'Second look.' })).status, 409, 'a closed report is not acted on again');
    assert.equal((await prisma.report.findUniqueOrThrow({ where: { id: report.id } })).status, 'RESOLVED');
  });

  test('only once on the full path too: two owner requests at the same moment', async () => {
    const [a, b] = [await member('zr3hq'), await member('zr3hr')];
    const { report } = await reportedMessage(a, b);
    const second = await d.api.login(ACCOUNTS.admin);
    const both = await Promise.all([d.owner, second].map((token) => resolve(token, report.id, { status: 'RESOLVED', resolution: 'Suspended by the owner.', suspendUserId: a.id })));
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], JSON.stringify(both.map((r) => r.body)));
    assert.equal(await prisma.auditLog.count({ where: { entityType: 'reports', entityId: report.id } }), 1, 'one close entry');
  });

  test('a report about a member, in the moderation queue: the Moderator suspends that member only', async () => {
    const [a, b] = [await member('zr3hm'), await member('zr3hn')];
    const made = await d.api.request('POST', '/community/reports', { token: b.token, body: { targetType: 'USER', targetId: a.id, reason: 'Harassment' } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const report = await prisma.report.findFirstOrThrow({ where: { targetType: 'USER', targetId: a.id } });
    const short = await d.api.request('POST', `/cc/moderation/reports/${report.id}`, { token: moderator.token, body: { status: 'RESOLVED', note: 'Bad', memberAction: 'suspend' } });
    assert.equal(short.status, 422, 'a reason is needed');
    const r = await d.api.request('POST', `/cc/moderation/reports/${report.id}`, { token: moderator.token, body: { status: 'RESOLVED', note: REASON, memberAction: 'suspend' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: a.id } })).status, 'SUSPENDED');
    assert.ok(await prisma.auditLog.findFirst({ where: { entityType: 'members', entityId: a.id, actorId: moderator.id, sensitive: true } }));
    // A report about a team account cannot suspend it.
    const staff = await d.staffWith(`zr3hst2${T}`, ['reviews.view']);
    await d.api.request('POST', '/community/reports', { token: b.token, body: { targetType: 'USER', targetId: staff.id, reason: 'Harassment' } });
    const onStaff = await prisma.report.findFirstOrThrow({ where: { targetType: 'USER', targetId: staff.id } });
    assert.equal((await d.api.request('POST', `/cc/moderation/reports/${onStaff.id}`, { token: moderator.token, body: { status: 'RESOLVED', note: REASON, memberAction: 'suspend' } })).status, 403);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: staff.id } })).status, 'ACTIVE');
    assert.equal((await prisma.report.findUniqueOrThrow({ where: { id: onStaff.id } })).status, 'OPEN');
  });

  test('the owner keeps the existing full path (messages.edit with members.edit)', async () => {
    const [a, b] = [await member('zr3ho'), await member('zr3hp')];
    const { report } = await reportedMessage(a, b);
    const r = await resolve(d.owner, report.id, { status: 'RESOLVED', resolution: 'Suspended by the owner.', suspendUserId: a.id });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: a.id } })).status, 'SUSPENDED');
  });
});
