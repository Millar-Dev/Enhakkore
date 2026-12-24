/**
 * Repair 4 Part B, Step 5: release review tools (B14 and B15).
 *
 * B14: a read-only review, for the owner only, of roles whose saved permissions no longer give what they appear to
 * (limited roles saved before Part A, and permissions that no longer exist). It must match what the server actually
 * grants, count people (deleted accounts left out, other roles taken into account), name nobody and change nothing.
 * Saving a role keeps its safeguards.
 *
 * B15: a list, for the safety team, of member-run spaces with a live host who is not the team (partner account,
 * former staff, organiser no longer verified, member) that still hold members of the other age group. Counts only:
 * no child's name, contact or id. Opening it changes nothing. The team decides explicitly: mark a community
 * official, or close it to the other age group (members leave, messages stay). Unauthorised decisions are refused.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { hasPermission } from '@enhakkore/shared';
import { DEMO_PASSWORD, prisma } from './helpers';
import { openAccessDesk, uniq, type Desk } from './acDesk';

let d: Desk;
const T = uniq().replace(/\W/g, '').slice(-8);
const text = (body: unknown) => JSON.stringify(body);
type Who = { token: string; id: string };

function dobFor(age: number) {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear() - age, now.getUTCMonth(), now.getUTCDate()) - 40 * 86_400_000);
}
async function person(tag: string, age: number | null, name: string) {
  const who = await d.api.register(`r4b5${tag}`);
  await prisma.user.update({ where: { id: who.id }, data: { dateOfBirth: age === null ? null : dobFor(age), name } });
  return who;
}
async function reauth() {
  const step = await d.api.request('POST', '/auth/reauth', { token: d.owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200, text(step.body));
  return { 'X-Reauth': step.body.reauthToken as string };
}

/* ------------------------------------------------------------------ B14 ------------------------------------------------------------------ */

const OLD_LIMITED = ['places.view', 'places.edit', 'finance.view', 'bookings.edit', 'enquiries.view', 'enquiries.edit', 'media.delete', 'events.*', 'members.*'];
const roles: Record<string, string> = {};
let onlyOld: Who & { roleId: string };
let twoRoles: Who;

describe('B14: older custom role review', () => {
  before(async () => {
    d = await openAccessDesk();
    onlyOld = await d.withRole(`r4b5old${T}`, OLD_LIMITED, 'OWN');
    roles.old = onlyOld.roleId;
    await prisma.adminRole.update({ where: { id: roles.old }, data: { name: `Older limited ${T}` } });
    // A second person on the same role who also holds a full role that gives finance.view.
    twoRoles = await d.staffWith(`r4b5two${T}`, ['analytics.view']);
    await prisma.userAdminRole.create({ data: { userId: twoRoles.id, roleId: roles.old } });
    await d.addRole(twoRoles.id, ['finance.view'], 'ALL');
    // A deleted account still carrying the role (from before deletion removed roles) is not counted.
    const gone = await d.staffWith(`r4b5gone${T}`, ['analytics.view']);
    await prisma.userAdminRole.create({ data: { userId: gone.id, roleId: roles.old } });
    await prisma.user.update({ where: { id: gone.id }, data: { status: 'DELETED' } });
    roles.cleanLimited = (await prisma.adminRole.create({ data: { name: `Clean limited ${T}`, scope: 'OWN', permissions: JSON.stringify(['places.view', 'places.edit', 'media.view', 'events.view', 'events.edit']) } })).id;
    roles.cleanFull = (await prisma.adminRole.create({ data: { name: `Clean full ${T}`, scope: 'ALL', permissions: JSON.stringify(['finance.view', 'bookings.*', '*']) } })).id;
    roles.legacy = (await prisma.adminRole.create({ data: { name: `Legacy full ${T}`, scope: 'ALL', permissions: JSON.stringify(['finance.view', 'legacy.reports']) } })).id;
  });
  after(async () => { /* the desk closes after B15 */ });

  const review = async () => {
    const r = await d.api.request('GET', '/cc/people/roles/review', { token: d.owner });
    assert.equal(r.status, 200, text(r.body));
    return r.body as { roles: any[]; needingReview: number };
  };
  const roleIn = (body: { roles: any[] }, id: string) => body.roles.find((role) => role.id === id);

  test('roles with ineffective saved permissions are identified, with the reason and what still works', async () => {
    const body = await review();
    const old = roleIn(body, roles.old);
    assert.ok(old.needsReview);
    assert.equal(old.scope, 'OWN');
    const bad = Object.fromEntries(old.ineffective.map((item: any) => [item.key, item]));
    for (const key of ['finance.view', 'bookings.edit', 'enquiries.edit', 'media.delete', 'members.*']) assert.ok(bad[key], `${key} is flagged`);
    assert.match(bad['finance.view'].why, /no owner to check/);
    assert.deepEqual(bad['finance.view'].stillWorks, []);
    // A wildcard in a limited role works only in part: the listing rights work, the rest of the section does not.
    assert.ok(bad['events.*'], 'events.* is flagged as working only in part');
    assert.deepEqual(bad['events.*'].stillWorks.map((w: any) => w.key).sort(), ['events.create', 'events.delete', 'events.edit', 'events.publish', 'events.view']);
    assert.equal(old.ineffective.length, 6, text(old.ineffective.map((i: any) => i.key)));
    // Works on their own listings only: what PARTNER rules allow from this role.
    assert.deepEqual(old.ownOnly.map((item: any) => item.key).sort(), ['enquiries.view', 'events.create', 'events.delete', 'events.edit', 'events.publish', 'events.view', 'places.edit', 'places.view'].sort());
    assert.equal(old.works.length, 0, 'a limited role has no full rights');
    assert.ok(old.ineffective.every((item: any) => item.label && item.why), 'each one is explained in words');
    const legacy = roleIn(body, roles.legacy);
    assert.ok(legacy.needsReview);
    assert.deepEqual(legacy.ineffective.map((item: any) => item.key), ['legacy.reports']);
    assert.match(legacy.ineffective[0].why, /no longer exists/);
    assert.deepEqual(legacy.works.map((item: any) => item.key), ['finance.view']);
  });

  test('roles whose permissions all work are not flagged (wildcards included)', async () => {
    const body = await review();
    for (const id of [roles.cleanLimited, roles.cleanFull]) {
      const role = roleIn(body, id);
      assert.equal(role.needsReview, false, role.name);
      assert.deepEqual(role.ineffective, []);
    }
    assert.ok(body.needingReview >= 2);
  });

  test('people are counted without names: deleted accounts left out, another role that gives the permission is shown', async () => {
    const body = await review();
    const old = roleIn(body, roles.old);
    assert.equal(old.people, 2, 'two live holders; the deleted account is not counted');
    const finance = old.ineffective.find((item: any) => item.key === 'finance.view');
    assert.equal(finance.coveredByAnotherRole, 1, 'one holder gets finance.view from a full role');
    assert.equal(old.ineffective.find((item: any) => item.key === 'bookings.edit').coveredByAnotherRole, 0);
    const raw = text(body);
    for (const who of [onlyOld, twoRoles]) {
      const user = await prisma.user.findUniqueOrThrow({ where: { id: who.id } });
      assert.ok(!raw.includes(user.email) && !raw.includes(user.id) && !raw.includes(user.name), 'no team member is named');
    }
  });

  test('the explanation matches what the server actually grants', async () => {
    const old = roleIn(await review(), roles.old);
    const me = (await d.call('GET', '/cc/me', onlyOld)).body;
    assert.deepEqual([...me.ownPermissions].sort(), old.ownOnly.map((item: any) => item.key).sort(), 'own-listing rights are exactly the ones the review lists');
    for (const item of old.ineffective) {
      const lost = item.key.endsWith('.*') ? [`${item.key.split('.')[0]}.view`, `${item.key.split('.')[0]}.edit`, `${item.key.split('.')[0]}.export`].filter((key) => !item.stillWorks.some((w: any) => w.key === key)) : [item.key];
      for (const key of lost) assert.ok(!me.ownPermissions.includes(key) && !hasPermission(me.permissions.filter((p: string) => !me.ownPermissions.includes(p)), key), `${key} gives nothing`);
    }
    // Real addresses: finance.view gives nothing to the person with only this role, and works for the person whose other role gives it.
    assert.equal((await d.call('GET', '/cc/finance/transactions', onlyOld)).status, 403);
    assert.equal((await d.call('GET', '/cc/finance/transactions', twoRoles)).status, 200);
    // places.view works on their own listings.
    assert.equal((await d.call('GET', '/cc/r/places', onlyOld)).status, 200);
  });

  test('only the owner can open the review', async () => {
    const staffAdmin = await d.staffWith(`r4b5staff${T}`, ['staff.*', 'members.*']);
    const member = await d.api.register(`r4b5m${T}`);
    for (const who of [staffAdmin, onlyOld, member]) {
      const r = await d.call('GET', '/cc/people/roles/review', who);
      assert.ok([401, 403].includes(r.status), `${r.status} ${text(r.body)}`);
      assert.ok(!text(r.body).includes(`Older limited ${T}`));
    }
    assert.equal((await d.api.request('GET', '/cc/people/roles/review', {})).status, 401);
  });

  test('opening the review changes no role, no assignment and writes nothing', async () => {
    const snapshot = async () => text({
      roles: await prisma.adminRole.findMany({ orderBy: { id: 'asc' } }),
      extra: await prisma.userAdminRole.findMany({ orderBy: { id: 'asc' } }),
      users: await prisma.user.findMany({ where: { role: { in: ['STAFF', 'ADMIN'] } }, select: { id: true, role: true, adminRoleId: true, updatedAt: true }, orderBy: { id: 'asc' } }),
      audit: await prisma.auditLog.count(),
    });
    const beforeOpen = await snapshot();
    await review();
    await review();
    assert.equal(await snapshot(), beforeOpen);
  });

  test('saving a role keeps its safeguards: password confirmation, the partner rule, and a before-and-after record', async () => {
    // Without a recent confirmation (a session signed in earlier), saving is refused.
    const owner = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN', status: 'ACTIVE' }, orderBy: { createdAt: 'asc' } });
    const session = await d.api.login(owner.email);
    await prisma.session.updateMany({ where: { userId: owner.id, revokedAt: null, createdAt: { gte: new Date(Date.now() - 30_000) } }, data: { createdAt: new Date(Date.now() - 3 * 3_600_000) } });
    const refused = await d.api.request('PATCH', `/cc/people/roles/${roles.old}`, { token: session, body: { permissions: ['places.view'] } });
    assert.equal(refused.status, 403);
    assert.equal(refused.body.error.code, 'reauth_required');
    const headers = await reauth();
    const send = (body: unknown) => d.api.request('PATCH', `/cc/people/roles/${roles.old}`, { token: d.owner, headers, body });
    assert.equal((await send({ permissions: [...OLD_LIMITED] })).status, 422, 'an ineffective permission cannot be saved again');
    const kept = await prisma.adminRole.findUniqueOrThrow({ where: { id: roles.old } });
    assert.deepEqual(JSON.parse(kept.permissions), OLD_LIMITED, 'the refused save changed nothing');
    const saved = await send({ permissions: ['places.view', 'places.edit', 'enquiries.view', 'events.view', 'events.create', 'events.edit', 'events.publish', 'events.delete'] });
    assert.equal(saved.status, 200, text(saved.body));
    const line = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'roles', entityId: roles.old }, orderBy: { createdAt: 'desc' } });
    assert.ok(line.before?.includes('finance.view') && !line.after?.includes('finance.view'), 'before and after are recorded');
    assert.equal(roleIn(await review(), roles.old).needsReview, false, 'after the owner’s own change the role leaves the review list');
    assert.equal(roleIn(await review(), roles.old).people, 2, 'and the people who hold it are unchanged');
  });
});

/* ------------------------------------------------------------------ B15 ------------------------------------------------------------------ */

const KID = `ZqKid${T}`;
const KID2 = `ZqKidTwo${T}`;
const space: Record<string, string> = {};
let kid: Who;
let kid2: Who;
let safety: Who;
let viewOnly: Who;

async function community(key: string, createdById: string | null, members: { id: string; role?: string }[], extra: Record<string, unknown> = {}) {
  const row = await prisma.community.create({ data: { slug: `r4b5${key}${T}`.toLowerCase(), name: `Space ${key} ${T}`, kind: 'GROUP', status: 'PUBLISHED', accessType: 'FREE', createdById, ...extra } as never });
  for (const m of members) await prisma.communityMember.create({ data: { communityId: row.id, userId: m.id, role: m.role ?? 'MEMBER', status: 'ACTIVE' } });
  space[key] = row.id;
  return row;
}

describe('B15: spaces to review for age safety', () => {
  let chatId: string;
  let kidMessage: string;
  before(async () => {
    const partner = await d.withRole(`r4b5p${T}`, ['places.view'], 'OWN');
    await prisma.user.update({ where: { id: partner.id }, data: { dateOfBirth: dobFor(35) } });
    const teamHost = await d.staffWith(`r4b5team${T}`, ['communities.view']);
    await prisma.user.update({ where: { id: teamHost.id }, data: { dateOfBirth: dobFor(30) } });
    kid = await person('k1', 14, KID);
    kid2 = await person('k2', 13, KID2);
    const adult = await person('ad', 25, `ZqAdult${T}`);
    const unknown = await person('un', null, `ZqUnknown${T}`);
    const memberHost = await person('mh', 28, `ZqMemberHost${T}`);
    const youngHost = await person('yh', 15, `ZqYoungHost${T}`);
    const formerStaff = await d.staffWith(`r4b5fs${T}`, ['communities.view']);
    await prisma.user.update({ where: { id: formerStaff.id }, data: { dateOfBirth: dobFor(40) } });
    const revoked = await d.api.request('PATCH', `/cc/people/staff/${formerStaff.id}`, { token: d.owner, headers: await reauth(), body: { roleIds: [] } });
    assert.equal(revoked.status, 200, text(revoked.body));

    const host = { id: partner.id, role: 'ADMIN' };
    const p1 = await community('partner', partner.id, [host, kid, kid2, adult, unknown, teamHost]);
    await community('official', partner.id, [host, kid], { official: true });
    await community('team', teamHost.id, [{ id: teamHost.id, role: 'ADMIN' }, kid]);
    await community('member', memberHost.id, [{ id: memberHost.id, role: 'ADMIN' }, kid, adult]);
    await community('adults', partner.id, [host, adult, unknown]);
    await community('former', formerStaff.id, [{ id: formerStaff.id, role: 'ADMIN' }, kid2]);
    await community('young', youngHost.id, [{ id: youngHost.id, role: 'ADMIN' }, kid, adult]);
    space.activity = (await prisma.activity.create({ data: { slug: `r4b5act${T}`.toLowerCase(), title: `Activity ${T}`, description: 'Sample activity', organiserName: 'Sample organiser', source: 'MEMBER', status: 'PUBLISHED', visibility: 'PUBLIC', scheduleType: 'ONGOING', startsAt: new Date(Date.now() + 5 * 86_400_000), organiserUserId: partner.id, createdById: partner.id } as never })).id;
    await prisma.activityParticipant.create({ data: { activityId: space.activity, userId: kid.id, status: 'APPROVED' } });
    const chat = await prisma.conversation.create({ data: { subjectType: 'COMMUNITY', subjectId: p1.id, title: p1.name, members: { create: [{ userId: partner.id }, { userId: kid.id }, { userId: adult.id }] } } });
    chatId = chat.id;
    kidMessage = (await prisma.message.create({ data: { conversationId: chat.id, userId: kid.id, body: `Hello from the group ${T}` } })).id;

    safety = await d.staffWith(`r4b5safe${T}`, ['ages.view', 'ages.edit', 'communities.view', 'communities.edit']);
    viewOnly = await d.staffWith(`r4b5view${T}`, ['ages.view']);
  });
  after(async () => {
    await d.api.close();
  });

  const list = async (who: { token: string } = safety) => {
    const r = await d.call('GET', '/cc/age-reviews/mixed-spaces', who);
    assert.equal(r.status, 200, text(r.body));
    return r.body as { items: any[]; canDecide: boolean; canMarkOfficial: boolean };
  };
  const entry = (body: { items: any[] }, key: string) => body.items.find((item) => item.id === space[key]);

  test('partner-run and other non-team spaces holding the other age group are listed, with owner type and accurate counts', async () => {
    const body = await list();
    const p = entry(body, 'partner');
    assert.ok(p, 'the partner-run group is listed');
    assert.equal(p.ownerType, 'PARTNER');
    assert.equal(p.ownerTypeLabel, 'Partner account');
    assert.equal(p.hostCategory, 'SIXTEEN_PLUS');
    assert.deepEqual(p.counts, { under16: 2, sixteenPlus: 1, unknown: 1, team: 1 }, 'host left out; the team member counted apart');
    assert.equal(p.cutOff, 2, 'the two children are cut off');
    assert.match(p.reason, /partner account/);
    assert.equal(p.closeLabel, 'Close to under-16 members');
    assert.equal(entry(body, 'member').ownerType, 'MEMBER');
    assert.equal(entry(body, 'member').cutOff, 1);
    assert.equal(entry(body, 'former').ownerType, 'FORMER_STAFF');
    const young = entry(body, 'young');
    assert.equal(young.hostCategory, 'UNDER16');
    assert.equal(young.cutOff, 1, 'an adult in an under-16 member space');
    assert.equal(young.closeLabel, 'Close to members aged 16 and over');
    const act = entry(body, 'activity');
    assert.equal(act.type, 'ACTIVITY');
    assert.equal(act.canClose, false, 'activities can hold paid places: no change from this list');
    assert.equal(act.canMarkOfficial, false);
  });

  test('official, team-run and single-age spaces are not listed', async () => {
    const body = await list();
    for (const key of ['official', 'team', 'adults']) assert.equal(entry(body, key), undefined, key);
  });

  test("children's names, contacts and ids never appear; there is no member search", async () => {
    const raw = text(await list());
    for (const who of [kid, kid2]) {
      const user = await prisma.user.findUniqueOrThrow({ where: { id: who.id } });
      for (const value of [user.name, user.email, user.id, user.username ?? `@none-${T}`, user.phone ?? `+none-${T}`]) assert.ok(!raw.includes(value), `not shown: ${value}`);
    }
    const searched = await d.call('GET', `/cc/age-reviews/mixed-spaces?q=${encodeURIComponent(KID)}`, safety);
    assert.equal(text(searched.body).includes(KID), false);
    assert.equal(searched.body.items.length, (await list()).items.length, 'a search term filters nothing: there is no member search');
    const keys = new Set((await list()).items.flatMap((item) => Object.keys(item)));
    assert.deepEqual([...keys].sort(), ['canClose', 'canMarkOfficial', 'closeLabel', 'counts', 'cutOff', 'hostCategory', 'id', 'kind', 'name', 'ownerType', 'ownerTypeLabel', 'reason', 'slug', 'status', 'type'].sort());
  });

  test('opening the list changes no access and no community status', async () => {
    const snapshot = async () => text({
      members: await prisma.communityMember.findMany({ where: { communityId: { in: Object.values(space) } }, orderBy: { id: 'asc' } }),
      communities: await prisma.community.findMany({ where: { id: { in: Object.values(space) } }, select: { id: true, official: true, status: true, updatedAt: true }, orderBy: { id: 'asc' } }),
      seats: await prisma.conversationMember.findMany({ where: { conversationId: chatId }, orderBy: { id: 'asc' } }),
      participants: await prisma.activityParticipant.findMany({ where: { activityId: space.activity }, orderBy: { id: 'asc' } }),
      audit: await prisma.auditLog.count(),
    });
    const beforeOpen = await snapshot();
    await list();
    await list(viewOnly);
    assert.equal(await snapshot(), beforeOpen);
  });

  test('unauthorised people cannot open the list or decide', async () => {
    const partnerAges = await d.withRole(`r4b5pa${T}`, ['ages.*', 'communities.*'], 'OWN');
    const moderator = await d.staffWith(`r4b5mod${T}`, ['communities.*']);
    for (const who of [kid, partnerAges, moderator]) {
      const r = await d.call('GET', '/cc/age-reviews/mixed-spaces', who);
      assert.ok([401, 403].includes(r.status), `${r.status}`);
    }
    const view = await list(viewOnly);
    assert.equal(view.canDecide, false);
    assert.equal(view.canMarkOfficial, false);
    const reason = { reason: 'Checked with the partner' };
    for (const who of [viewOnly, partnerAges, moderator, kid]) {
      assert.ok([401, 403].includes((await d.call('POST', `/cc/age-reviews/mixed-spaces/COMMUNITY/${space.partner}/close`, who, reason)).status));
      assert.ok([401, 403].includes((await d.call('POST', `/cc/age-reviews/mixed-spaces/COMMUNITY/${space.member}/official`, who, reason)).status));
    }
    const agesOnly = await d.staffWith(`r4b5ao${T}`, ['ages.view', 'ages.edit']);
    assert.equal((await d.call('POST', `/cc/age-reviews/mixed-spaces/COMMUNITY/${space.member}/official`, agesOnly, reason)).status, 403, 'marking official also needs the communities right');
    assert.equal((await d.call('POST', `/cc/age-reviews/mixed-spaces/COMMUNITY/${space.partner}/close`, safety, {})).status, 422, 'a reason is required');
    assert.equal((await d.call('POST', `/cc/age-reviews/mixed-spaces/COMMUNITY/${space.adults}/close`, safety, reason)).status, 404, 'only spaces on the list');
    assert.equal((await d.call('POST', `/cc/age-reviews/mixed-spaces/ACTIVITY/${space.activity}/close`, safety, reason)).status, 404, 'no change to activities from here');
    const members = await prisma.communityMember.count({ where: { communityId: space.partner, status: 'ACTIVE' } });
    assert.equal(members, 6, 'nothing changed');
    assert.equal((await prisma.community.findUniqueOrThrow({ where: { id: space.member } })).official, false);
  });

  test('closing to under-16 members: the children leave, everyone else stays, messages are kept, and the rule holds afterwards', async () => {
    const r = await d.call('POST', `/cc/age-reviews/mixed-spaces/COMMUNITY/${space.partner}/close`, safety, { reason: 'Partner group is for adults; moving the children' });
    assert.equal(r.status, 200, text(r.body));
    assert.equal(r.body.ended, 2);
    const rows = await prisma.communityMember.findMany({ where: { communityId: space.partner } });
    const status = (id: string) => rows.find((row) => row.userId === id)?.status;
    assert.equal(status(kid.id), 'LEFT');
    assert.equal(status(kid2.id), 'LEFT');
    assert.equal(rows.filter((row) => row.status === 'ACTIVE').length, 4, 'host, adult, unknown-age member and team member stay');
    assert.ok(await prisma.message.findUnique({ where: { id: kidMessage } }), 'the child’s earlier message is kept');
    const seat = await prisma.conversationMember.findFirstOrThrow({ where: { conversationId: chatId, userId: kid.id } });
    assert.ok(seat.leftAt, 'the chat seat ended');
    assert.equal(entry(await list(), 'partner'), undefined, 'the space leaves the list');
    const line = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'communities', entityId: space.partner }, orderBy: { createdAt: 'desc' } });
    assert.match(line.summary, /closed .* to under-16 members .*2 place\(s\) ended.*Reason: Partner group/);
    assert.ok(!line.summary.includes(KID) && !(line.before ?? '').includes(KID) && !(line.after ?? '').includes(KID), 'the record names no child');
    // The existing rule still applies: a child cannot join again.
    const rejoin = await d.call('POST', `/community/communities/${(await prisma.community.findUniqueOrThrow({ where: { id: space.partner } })).slug}/join`, kid, {});
    assert.notEqual(rejoin.body?.status, 'ACTIVE', text(rejoin.body));
    assert.equal(status(kid.id), 'LEFT');
    assert.equal((await prisma.communityMember.findFirstOrThrow({ where: { communityId: space.partner, userId: kid.id } })).status, 'LEFT');
  });

  /* Final B15 correction: members removed by a closure are told, privately and once. */
  const noticeKey = (key: string) => `age-space-closed:${space[key]}`;
  const noticesFor = (key: string) => prisma.notification.findMany({ where: { dedupeKey: noticeKey(key) }, orderBy: { userId: 'asc' } });
  const NO_AGE = /\b(age|aged|ages|under|over|16|years?|old|child|children|adult|minor)\b/i;

  test('closure notices go only to the members who lost their place, and say nothing about ages, other members or the review', async () => {
    // The partner space was closed to under-16 members in the test above.
    const notes = await noticesFor('partner');
    assert.deepEqual(notes.map((n) => n.userId).sort(), [kid.id, kid2.id].sort(), 'exactly the two children who were removed');
    const name = (await prisma.community.findUniqueOrThrow({ where: { id: space.partner } })).name;
    for (const n of notes) {
      assert.equal(n.type, 'SYSTEM_ALERT', 'an essential notice: members cannot turn it off');
      assert.equal(n.title, `Access to “${name}” has changed`);
      assert.equal(n.body, `You can no longer take part in the group “${name}” because its access arrangements have changed.`);
      const shown = `${n.title} ${n.body}`.split(name).join('');
      assert.doesNotMatch(shown, NO_AGE, 'no age is mentioned');
      for (const value of [KID, KID2, `ZqAdult${T}`, `ZqUnknown${T}`, 'review', 'safety', 'partner', 'Reason']) assert.ok(!shown.includes(value), `not in the notice: ${value}`);
    }
    // The members who stay eligible are not told.
    const stayed = await prisma.communityMember.findMany({ where: { communityId: space.partner, status: 'ACTIVE' }, select: { userId: true } });
    assert.equal(stayed.length, 4);
    assert.equal(await prisma.notification.count({ where: { userId: { in: stayed.map((m) => m.userId) }, dedupeKey: noticeKey('partner') } }), 0, 'nobody who stays is told');
    // The outcome is recorded with the decision, and the record still names no child.
    const line = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'communities', entityId: space.partner }, orderBy: { createdAt: 'desc' } });
    assert.match(line.summary, /2 member\(s\) told/);
    assert.ok(!line.summary.includes(KID) && !line.summary.includes(kid.id));
  });

  test('a repeated decision or a retry never sends a second notice', async () => {
    const again = await d.call('POST', `/cc/age-reviews/mixed-spaces/COMMUNITY/${space.partner}/close`, safety, { reason: 'Second press of the same decision' });
    assert.equal(again.status, 404, 'the space is no longer on the list');
    const retry = await d.call('POST', `/cc/age-reviews/mixed-spaces/COMMUNITY/${space.partner}/notices`, safety, {});
    assert.equal(retry.status, 200, text(retry.body));
    assert.deepEqual({ notified: retry.body.notified, notSent: retry.body.notSent }, { notified: 2, notSent: 0 });
    for (const who of [kid, kid2]) assert.equal(await prisma.notification.count({ where: { userId: who.id, dedupeKey: noticeKey('partner') } }), 1, 'still one notice each');
  });

  test('when a notice cannot be written it is reported as not sent, listed for the team, and can be sent again (closing to members aged 16 and over)', async () => {
    const delegate = prisma.notification as unknown as { create: (...args: unknown[]) => unknown };
    const original = delegate.create;
    delegate.create = async () => { throw new Error('notification store unavailable'); };
    let r;
    try {
      r = await d.call('POST', `/cc/age-reviews/mixed-spaces/COMMUNITY/${space.young}/close`, safety, { reason: 'Under-16 study group; the adult moves on' });
    } finally {
      delegate.create = original;
    }
    assert.equal(r.status, 200, text(r.body));
    assert.deepEqual({ ended: r.body.ended, notified: r.body.notified, notSent: r.body.notSent }, { ended: 1, notified: 0, notSent: 1 }, 'the failure is not reported as sent');
    const left = await prisma.communityMember.findMany({ where: { communityId: space.young, status: 'LEFT' }, select: { userId: true } });
    assert.equal(left.length, 1, 'the adult left; the under-16 member stays');
    assert.equal(left[0].userId === kid.id, false);
    assert.equal(await prisma.communityMember.count({ where: { communityId: space.young, userId: kid.id, status: 'ACTIVE' } }), 1);
    assert.equal((await noticesFor('young')).length, 0);
    const line = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'communities', entityId: space.young }, orderBy: { createdAt: 'desc' } });
    assert.match(line.summary, /closed .* to members aged 16 and over .*0 member\(s\) told, 1 notice\(s\) not sent yet/);

    // The review list shows the closure with a count only.
    const body = (await d.call('GET', '/cc/age-reviews/mixed-spaces', safety)).body;
    const pending = body.unsentNotices.find((u: { id: string }) => u.id === space.young);
    assert.ok(pending, 'listed for the team');
    assert.equal(pending.notSent, 1);
    assert.deepEqual(Object.keys(pending).sort(), ['closedAt', 'id', 'kind', 'name', 'notSent']);
    assert.ok(!text(body.unsentNotices).includes(left[0].userId), 'no member id');

    // Only the safety team can send again; a space never closed has nothing to send.
    assert.equal((await d.call('POST', `/cc/age-reviews/mixed-spaces/COMMUNITY/${space.young}/notices`, viewOnly, {})).status, 403);
    assert.equal((await d.call('POST', `/cc/age-reviews/mixed-spaces/COMMUNITY/${space.former}/notices`, safety, {})).status, 404);

    const retry = await d.call('POST', `/cc/age-reviews/mixed-spaces/COMMUNITY/${space.young}/notices`, safety, {});
    assert.equal(retry.status, 200, text(retry.body));
    assert.deepEqual({ notified: retry.body.notified, notSent: retry.body.notSent }, { notified: 1, notSent: 0 });
    const notes = await noticesFor('young');
    assert.deepEqual(notes.map((n) => n.userId), [left[0].userId], 'only the adult who left; the under-16 member who stays is not told');
    assert.doesNotMatch(`${notes[0].title} ${notes[0].body}`.replace(/“[^”]*”/g, ''), NO_AGE);
    const twice = await d.call('POST', `/cc/age-reviews/mixed-spaces/COMMUNITY/${space.young}/notices`, safety, {});
    assert.equal(twice.body.notified, 1);
    assert.equal((await noticesFor('young')).length, 1, 'no duplicate');
    assert.equal((await d.call('GET', '/cc/age-reviews/mixed-spaces', safety)).body.unsentNotices.some((u: { id: string }) => u.id === space.young), false, 'off the list once sent');
    const resent = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'communities', entityId: space.young }, orderBy: { createdAt: 'desc' } });
    assert.match(resent.summary, /sent closure notices again .*1 member\(s\) told/);
  });

  test('marking official: an explicit decision with the right permissions; the space mixes ages again and leaves the list', async () => {
    const r = await d.call('POST', `/cc/age-reviews/mixed-spaces/COMMUNITY/${space.member}/official`, safety, { reason: 'Long-running community, now run with the team' });
    assert.equal(r.status, 200, text(r.body));
    const row = await prisma.community.findUniqueOrThrow({ where: { id: space.member } });
    assert.equal(row.official, true);
    assert.equal(await prisma.communityMember.count({ where: { communityId: space.member, status: 'ACTIVE' } }), 3, 'nobody was removed');
    assert.equal(entry(await list(), 'member'), undefined);
    const again = await d.call('POST', `/cc/age-reviews/mixed-spaces/COMMUNITY/${space.member}/official`, safety, { reason: 'Second press' });
    assert.equal(again.status, 404, 'decided once');
    const line = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'communities', entityId: space.member }, orderBy: { createdAt: 'desc' } });
    assert.match(line.summary, /marked the group .* official .*Reason: Long-running/);
    // Spaces nobody decided on are untouched.
    assert.equal((await prisma.community.findUniqueOrThrow({ where: { id: space.former } })).official, false);
    assert.equal(await prisma.communityMember.count({ where: { communityId: space.former, status: 'ACTIVE' } }), 2);
  });
});
