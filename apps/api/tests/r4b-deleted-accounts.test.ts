import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { DEMO_PASSWORD, prisma } from './helpers';
import { openAccessDesk, uniq, type Desk } from './acDesk';
import { activityIsMixedAge, communityIsMixedAge } from '../src/services/ageSafety';
import { createPasswordLink } from '../src/services/passwordReset';

/**
 * Repair 4 Part B, Step 1: deleted accounts and children's safety (B1, B2, B3, B17).
 *
 * B1  A deleted account stays deleted: no status route, password link, reset path or sign-in brings it
 *     back, also for an account a team member reactivated before this repair.
 * B2  A member-run space keeps its host's age category after the host deletes their account. An under-16
 *     space never becomes an adult space: adults inside lose their place, new under-16 members wait for
 *     the safety team's review, adults are refused, and the team is told once, with counts and no child's
 *     name. A member who turns 16 inside an under-16 space keeps only what was said before their birthday.
 * B3  A deleted account is never staff or an approved host.
 * B17 Deletion removes the staff type and every extra role; deleted accounts are left out of the team.
 */
let d: Desk;
let owner: { token: string };
const PASSWORD = 'TestPass-123';
type Who = { token: string; id?: string };

before(async () => { d = await openAccessDesk(); owner = { token: d.owner }; });
after(async () => { await d.api.close(); });

/** A date of birth that makes someone `age` today, `daysPast` days after their birthday. */
function dobFor(age: number, daysPast = 40) {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear() - age, now.getUTCMonth(), now.getUTCDate()) - daysPast * 86400_000);
}
async function person(tag: string, age: number | null, daysPast = 40) {
  const m = await d.api.register(`r4b-${tag}`);
  const name = `R4B ${tag} ${uniq()}`;
  await prisma.user.update({ where: { id: m.id }, data: { dateOfBirth: age === null ? null : dobFor(age, daysPast), name } });
  return { ...m, name };
}
const del = async (who: Who) => (await d.call('POST', '/me/delete-account', who, { password: PASSWORD, confirm: 'DELETE' })).status;
const community = (createdById: string, extra: Record<string, unknown> = {}) =>
  prisma.community.create({ data: { slug: `r4b-${uniq()}`.toLowerCase(), name: `R4B group ${uniq()}`, summary: 'Sample group for the tests', kind: 'COMMUNITY', status: 'PUBLISHED', chatEnabled: true, createdById, ...extra } });
const joinCommunity = (slug: string, who: Who) => d.call('POST', `/community/xp/communities/${slug}/join`, who, {});
const chatOf = async (type: string, id: string) => (await prisma.conversation.findFirst({ where: { subjectType: type, subjectId: id } }))!;
const read = async (chatId: string, who: Who) => {
  const r = await d.call('GET', `/experience-chats/${chatId}/messages`, who);
  return { status: r.status, text: JSON.stringify(r.body?.items ?? []) };
};
const post = (chatId: string, who: Who, body: string) => d.call('POST', `/experience-chats/${chatId}/messages`, who, { body });
const pause = (ms = 400) => new Promise((r) => setTimeout(r, ms));
async function safetyTeam() {
  return d.withRole(`r4b-ages-${uniq()}`, ['ages.view', 'ages.edit']);
}

describe('B1: a deleted account cannot come back', () => {
  test('neither status route reactivates a deleted account', async () => {
    const m = await person('b1-status', 30);
    assert.equal(await del(m), 200);
    const team = await d.withRole('r4b-members', ['members.view', 'members.edit']);
    const cc = await d.call('POST', `/cc/people/members/${m.id}/status`, team, { status: 'ACTIVE', reason: 'Sample' });
    assert.equal(cc.status, 422, JSON.stringify(cc.body));
    assert.equal(cc.body.error.code, 'account_deleted');
    const admin = await d.call('POST', `/admin/users/${m.id}/status`, owner, { status: 'ACTIVE', reason: 'Sample' });
    assert.equal(admin.status, 422, JSON.stringify(admin.body));
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: m.id } })).status, 'DELETED');
  });

  test('the staff password link refuses a deleted account and creates no token', async () => {
    const m = await person('b1-link', 30);
    assert.equal(await del(m), 200);
    const team = await d.withRole('r4b-link', ['members.view', 'members.edit']);
    const r = await d.call('POST', `/cc/people/people/${m.id}/password-link`, team, {});
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.equal(await prisma.passwordResetToken.count({ where: { userId: m.id } }), 0);
    await assert.rejects(() => createPasswordLink(m.id, 2));
  });

  test('an account reactivated before the fix (erased address) cannot reset, sign in or use a session', async () => {
    const m = await person('b1-old', 30);
    // What a reactivation before this repair left behind: status ACTIVE, the erased address, a known password.
    const erased = `deleted-${m.id}@deleted.invalid`;
    await prisma.user.update({ where: { id: m.id }, data: { email: erased, status: 'ACTIVE', name: 'Deleted member' } });
    const login = await d.api.request('POST', '/auth/login', { body: { email: erased, password: PASSWORD } });
    assert.equal(login.status, 401, JSON.stringify(login.body));
    // The session made before it was erased no longer works either.
    assert.equal((await d.call('GET', '/me', m)).status, 401);
    await assert.rejects(() => createPasswordLink(m.id, 2));
    await d.api.request('POST', '/auth/forgot-password', { body: { email: erased } });
    await pause();
    assert.equal(await prisma.passwordResetToken.count({ where: { userId: m.id } }), 0);
  });

  test('the person can register again with the same email: a new, separate account', async () => {
    const m = await person('b1-again', 30);
    const email = (await prisma.user.findUniqueOrThrow({ where: { id: m.id } })).email;
    assert.equal(await del(m), 200);
    const again = await d.api.request('POST', '/auth/register', { body: { name: 'Returning member', email, password: PASSWORD, dateOfBirth: '1990-01-01', country: 'Tanzania', acceptedTerms: true } });
    assert.equal(again.status, 201, JSON.stringify(again.body));
    assert.notEqual(again.body.user.id, m.id);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: m.id } })).status, 'DELETED');
  });
});

describe('B3 and B17: a deleted account is never staff or an approved host', () => {
  test('deletion removes the staff type and every extra role; the team list and role counts leave it out', async () => {
    for (const scope of ['ALL', 'OWN'] as const) {
      const staff = await d.withRole(`r4b-del-${scope.toLowerCase()}`, ['communities.view'], scope);
      await prisma.user.update({ where: { id: staff.id }, data: { passwordHash: await bcrypt.hash(PASSWORD, 4) } });
      const extra = await d.addRole(staff.id, ['gaming.view']);
      assert.equal(await del(staff), 200);
      const row = await prisma.user.findUniqueOrThrow({ where: { id: staff.id }, include: { extraRoles: true } });
      assert.equal(row.role, 'TRAVELER');
      assert.equal(row.adminRoleId, null);
      assert.equal(row.extraRoles.length, 0);
      const list = await d.call('GET', '/cc/people/staff', owner);
      assert.ok(!JSON.stringify(list.body).includes(staff.id), `${scope}: deleted account listed as staff`);
      const roles = await d.call('GET', '/cc/people/roles', owner);
      assert.equal(roles.body.roles.find((r: any) => r.id === staff.roleId)?._count.users, 0);
      assert.equal(await prisma.userAdminRole.count({ where: { roleId: extra.id } }), 0);
    }
  });

  test('a deleted account from before the fix is left out of the team, its role can be deleted, and it is no longer staff', async () => {
    const staff = await d.withRole('r4b-old-staff', ['communities.view']);
    const extra = await d.addRole(staff.id, ['gaming.view']);
    // What a deletion before this repair left: status DELETED, role STAFF, the extra role still attached.
    await prisma.user.update({ where: { id: staff.id }, data: { status: 'DELETED', email: `deleted-${staff.id}@deleted.invalid`, adminRoleId: null } });
    const list = await d.call('GET', '/cc/people/staff', owner);
    assert.ok(!JSON.stringify(list.body).includes(staff.id));
    // Only a deleted account still holds the extra role: the role can be deleted, and the deleted account loses it.
    const step = await d.api.request('POST', '/auth/reauth', { token: owner.token, body: { password: DEMO_PASSWORD } });
    const gone = await d.api.request('DELETE', `/cc/people/roles/${extra.id}?confirm=yes`, { token: owner.token, headers: { 'X-Reauth': step.body.reauthToken } });
    assert.equal(gone.status, 200, JSON.stringify(gone.body));
    assert.equal(await prisma.adminRole.count({ where: { id: extra.id } }), 0);
    const kid = await person('b3-kid', 13);
    const made = await community(staff.id);
    assert.equal(await communityIsMixedAge({ official: false, createdById: staff.id }), false);
    // A child is no longer let into a community that a deleted team member made (it is not official).
    assert.notEqual((await joinCommunity(made.slug, kid)).status, 200);
  });

  test('a deleted approved host no longer makes an activity all-ages', async () => {
    const host = await person('b3-host', 30);
    await prisma.organiserApplication.create({ data: { userId: host.id, status: 'APPROVED', identityCheckedAt: new Date(), legalName: 'Sample organiser', phone: '+255700000001', email: `org-${uniq()}@sample.test`, description: 'Sample' } });
    assert.equal(await activityIsMixedAge({ source: 'COMMUNITY', organiserUserId: host.id }), true);
    assert.equal(await del(host), 200);
    assert.equal(await activityIsMixedAge({ source: 'COMMUNITY', organiserUserId: host.id }), false);
  });
});

describe('B2: an under-16 space keeps its category when its host deletes their account', () => {
  test('community: adults lose their place, joining pauses, the team is told once, and review resumes joining', async () => {
    const host = await person('b2-host', 14);
    const kid = await person('b2-kid', 13);
    const aged = await person('b2-aged', 15);
    const team = await safetyTeam();
    const c = await community(host.id);
    assert.equal((await joinCommunity(c.slug, host)).status, 200);
    assert.equal((await joinCommunity(c.slug, kid)).status, 200);
    assert.equal((await joinCommunity(c.slug, aged)).status, 200);
    const chat = await chatOf('COMMUNITY', c.id);
    // Said three days ago, while `aged` was still 15.
    await prisma.message.create({ data: { conversationId: chat.id, userId: kid.id, body: 'before the birthday', kind: 'TEXT', createdAt: new Date(Date.now() - 3 * 86400_000) } });
    // `aged` turns 16 (the date moves by the calendar, not by an edit): their birthday is now in the past.
    await prisma.user.update({ where: { id: aged.id }, data: { dateOfBirth: dobFor(16, 1) } });
    await prisma.notification.deleteMany({ where: { userId: team.id } });
    assert.equal(await del(host), 200);

    // Their place ended at deletion.
    const seat = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: aged.id } } });
    assert.equal(seat?.status, 'LEFT');
    // The space keeps the host's category: a child may not join yet (paused), an adult never.
    const kid2 = await person('b2-kid2', 12);
    const paused = await joinCommunity(c.slug, kid2);
    assert.equal(paused.status, 403, JSON.stringify(paused.body));
    assert.equal(paused.body.error.code, 'space_paused');
    const adult = await person('b2-adult', 30);
    assert.equal((await joinCommunity(c.slug, adult)).status, 404);
    // The children carry on as before.
    assert.equal((await post(chat.id, kid, 'after the host left')).status, 201);
    assert.ok((await read(chat.id, kid)).text.includes('after the host left'));
    // The member who turned 16 reads only what was said before their birthday.
    const theirs = await read(chat.id, aged);
    assert.equal(theirs.status, 200);
    assert.ok(theirs.text.includes('before the birthday'), theirs.text);
    assert.ok(!theirs.text.includes('after the host left'));
    // One notice for the team, naming the space and no child.
    const notices = await prisma.notification.findMany({ where: { userId: team.id, title: 'An under-16 space has no host' } });
    assert.equal(notices.length, 1);
    assert.ok(notices[0].body.includes(c.name));
    // Counts leave out the deleted host: one child stays, one member aged 16 lost their place.
    assert.ok(notices[0].body.includes('Under 16 still in it: 1.'), notices[0].body);
    assert.ok(notices[0].body.includes('who lost their place: 1.'), notices[0].body);
    for (const child of [kid, kid2]) assert.ok(!notices[0].body.includes(child.name));
    // The review list shows it, waiting; reviewing keeps it under 16 and joining resumes.
    const list = await d.call('GET', '/cc/age-reviews/spaces', team);
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const row = list.body.items.find((i: any) => i.id === c.id);
    assert.equal(row.category, 'UNDER16');
    assert.equal(row.paused, true);
    assert.equal(row.counts.under16, 1);
    assert.equal(JSON.stringify(row).includes(kid.name), false);
    assert.equal((await d.call('POST', `/cc/age-reviews/spaces/COMMUNITY/${c.id}/review`, team, {})).status, 200);
    assert.equal((await joinCommunity(c.slug, kid2)).status, 200);
    assert.equal((await joinCommunity(c.slug, adult)).status, 404);
  });

  test('the birthday gap: a member who turns 16 gets no message or notification from that day, host present or not', async () => {
    const host = await person('gap-host', 14);
    const kid = await person('gap-kid', 13);
    const aged = await person('gap-aged', 15);
    const c = await community(host.id);
    assert.equal((await joinCommunity(c.slug, kid)).status, 200);
    assert.equal((await joinCommunity(c.slug, aged)).status, 200);
    const chat = await chatOf('COMMUNITY', c.id);
    await prisma.user.update({ where: { id: aged.id }, data: { dateOfBirth: dobFor(16, 1) } });
    await prisma.notification.deleteMany({ where: { userId: aged.id } });
    assert.equal((await post(chat.id, kid, 'after their birthday')).status, 201);
    await pause(800);
    assert.equal(await prisma.notification.count({ where: { userId: aged.id, type: 'CHAT_MESSAGE' } }), 0);
    const theirs = await read(chat.id, aged);
    assert.ok(!theirs.text.includes('after their birthday'), theirs.text);
    assert.notEqual((await post(chat.id, aged, 'can I still post')).status, 201);
  });

  test('a space whose host was deleted before the fix: an adult let in through the gap is removed and their messages stay hidden from children until review', async () => {
    const host = await person('pre-host', 14);
    const kid = await person('pre-kid', 13);
    const team = await safetyTeam();
    const c = await community(host.id);
    assert.equal((await joinCommunity(c.slug, kid)).status, 200);
    const chat = await chatOf('COMMUNITY', c.id);
    // A deletion before this repair: no record of the host's category, the date of birth erased.
    await prisma.user.update({ where: { id: host.id }, data: { status: 'DELETED', dateOfBirth: null, email: `deleted-${host.id}@deleted.invalid` } });
    await pause(20);
    // Before the fix an adult could get in and post.
    const adult = await person('pre-adult', 30);
    await prisma.communityMember.create({ data: { communityId: c.id, userId: adult.id, status: 'ACTIVE', role: 'MEMBER' } });
    await prisma.conversationMember.create({ data: { conversationId: chat.id, userId: adult.id } });
    await prisma.message.create({ data: { conversationId: chat.id, userId: adult.id, body: 'adult gap message', kind: 'TEXT', createdAt: new Date(Date.now() + 1000) } });
    // The child no longer sees it, and the adult is out.
    const kidView = await read(chat.id, kid);
    assert.equal(kidView.status, 200);
    assert.ok(!kidView.text.includes('adult gap message'));
    assert.equal((await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: adult.id } } }))?.status, 'LEFT');
    // The adult who got in through the gap reads nothing of the children's space.
    assert.ok(!(await read(chat.id, adult)).text.includes('adult gap message'));
    // The team sees one hidden message; showing it is the team's choice.
    const list = await d.call('GET', '/cc/age-reviews/spaces', team);
    const row = list.body.items.find((i: any) => i.id === c.id);
    assert.equal(row.category, 'UNDER16');
    assert.equal(row.hiddenMessages, 1);
    assert.equal((await d.call('POST', `/cc/age-reviews/spaces/COMMUNITY/${c.id}/review`, team, { showHiddenMessages: true })).status, 200);
    assert.ok((await read(chat.id, kid)).text.includes('adult gap message'));
    // Nothing was deleted.
    assert.equal(await prisma.message.count({ where: { conversationId: chat.id, body: 'adult gap message', deletedAt: null } }), 1);
  });

  test('gaming group: an adult member loses their place, children wait for review, adults are refused', async () => {
    const owner = await person('gg-owner', 14);
    const kid = await person('gg-kid', 13);
    const adult = await person('gg-adult', 30);
    const group = await prisma.gamingGroup.create({ data: { slug: `r4b-gg-${uniq()}`.toLowerCase(), kind: 'SQUAD', name: `R4B squad ${uniq()}`, ownerId: owner.id } });
    await prisma.gamingGroupMember.create({ data: { groupId: group.id, userId: owner.id, status: 'ACTIVE', role: 'OWNER' } });
    await prisma.gamingGroupMember.create({ data: { groupId: group.id, userId: adult.id, status: 'ACTIVE', role: 'MEMBER' } });
    assert.equal(await del(owner), 200);
    assert.equal((await prisma.gamingGroupMember.findUnique({ where: { groupId_userId: { groupId: group.id, userId: adult.id } } }))?.status, 'LEFT');
    const paused = await d.call('POST', `/gaming/groups/${group.slug}/join`, kid, {});
    assert.equal(paused.status, 403, JSON.stringify(paused.body));
    const adult2 = await person('gg-adult2', 30);
    assert.equal((await d.call('POST', `/gaming/groups/${group.slug}/join`, adult2, {})).status, 404);
  });

  test('gathering: children wait for review, adults are refused', async () => {
    const host = await person('ga-host', 14);
    const g = await prisma.gathering.create({ data: { slug: `r4b-ga-${uniq()}`.toLowerCase(), title: 'R4B gathering', description: 'Sample', hostId: host.id, startsAt: new Date(Date.now() + 5 * 86400_000), status: 'PUBLISHED', shareCode: uniq() } as any });
    assert.equal(await del(host), 200);
    const kid = await person('ga-kid', 13);
    const adult = await person('ga-adult', 30);
    const r = await d.call('POST', `/community/xp/gatherings/${g.slug}/rsvp`, kid, { status: 'GOING' });
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal((await d.call('POST', `/community/xp/gatherings/${g.slug}/rsvp`, adult, { status: 'GOING' })).status, 404);
  });

  test('member activity: children wait for review, adults are refused', async () => {
    const host = await person('ac-host', 14);
    const a = await prisma.activity.create({ data: { slug: `r4b-ac-${uniq()}`.toLowerCase(), title: 'R4B activity', description: 'Sample', status: 'PUBLISHED', source: 'COMMUNITY', organiserName: 'Organiser', organiserUserId: host.id, startsAt: new Date(Date.now() + 5 * 86400_000), chatEnabled: true } });
    assert.equal(await del(host), 200);
    const kid = await person('ac-kid', 13);
    const adult = await person('ac-adult', 30);
    const r = await d.call('POST', `/community/activities/${a.slug}/join`, kid, {});
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal((await d.call('POST', `/community/activities/${a.slug}/join`, adult, {})).status, 404);
  });

  test('study group and group: children wait for review, adults are refused', async () => {
    for (const kind of ['STUDY_GROUP', 'GROUP'] as const) {
      const host = await person(`sg-host-${kind}`, 14);
      const c = await community(host.id, { kind });
      assert.equal(await del(host), 200);
      const kid = await person(`sg-kid-${kind}`, 13);
      const adult = await person(`sg-adult-${kind}`, 30);
      const r = await joinCommunity(c.slug, kid);
      assert.equal(r.status, 403, `${kind}: ${JSON.stringify(r.body)}`);
      assert.equal((await joinCommunity(c.slug, adult)).status, 404, kind);
    }
  });

  test('adult spaces and official communities are unaffected', async () => {
    const host = await person('ad-host', 30);
    const adult = await person('ad-member', 30);
    const kid = await person('ad-kid', 13);
    const c = await community(host.id);
    const official = await community(host.id, { official: true });
    assert.equal((await joinCommunity(c.slug, adult)).status, 200);
    assert.equal(await del(host), 200);
    // The adult stays, another adult can join, a child still cannot; no pause, no review needed.
    assert.equal((await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: adult.id } } }))?.status, 'ACTIVE');
    const adult2 = await person('ad-member2', 30);
    assert.equal((await joinCommunity(c.slug, adult2)).status, 200);
    assert.equal((await joinCommunity(c.slug, kid)).status, 404);
    // An official community stays open to everyone.
    assert.equal((await joinCommunity(official.slug, kid)).status, 200);
    assert.equal((await joinCommunity(official.slug, adult2)).status, 200);
  });
});
