/**
 * Final verification, auth F2: the staff "appoint" action (POST /cc/xp/communities/:slug/appoint)
 * must keep the space's own rules. It used to upsert the membership directly, so it could
 * put an adult in charge of an under-16 member group, quietly reinstate a banned member,
 * and overwrite the owner's role.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma } from './helpers';
import { openAccessDesk, roleNamed, uniq, type Desk, type Staff } from './acDesk';

let d: Desk;
let manager: Staff;
const years = (n: number) => new Date(Date.now() - n * 365.25 * 86_400_000 - 30 * 86_400_000);

async function person(prefix: string, age: number) {
  const made = await d.api.register(prefix);
  const username = `${prefix}${uniq()}`.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24);
  await prisma.user.update({ where: { id: made.id }, data: { dateOfBirth: years(age), username } });
  return { ...made, username };
}

before(async () => {
  d = await openAccessDesk();
  manager = await d.withRole('appoint', roleNamed('Community Manager').permissions);
});
after(async () => { await d.api.close(); });

describe('appointing keeps the space rules', () => {
  test('an adult cannot be made admin of an under-16 member group, and nothing is written', async () => {
    const child = await person('fvkid', 13);
    const adult = await person('fvadult', 30);
    const group = await prisma.community.create({ data: { slug: `fv-kids-${uniq()}`.toLowerCase(), name: `FV kids ${uniq()}`, status: 'PUBLISHED', official: false, createdById: child.id } });
    await prisma.communityMember.create({ data: { communityId: group.id, userId: child.id, role: 'OWNER', status: 'ACTIVE' } });

    const answer = await d.call('POST', `/cc/xp/communities/${group.slug}/appoint`, manager, { username: adult.username, role: 'ADMIN' });
    assert.equal(answer.status, 409, JSON.stringify(answer.body));
    assert.equal(await prisma.communityMember.count({ where: { communityId: group.id, userId: adult.id } }), 0);
  });

  test("the owner's role is not overwritten, and a banned member is not reinstated", async () => {
    const owner = await person('fvowner', 30);
    const banned = await person('fvbanned', 30);
    const club = await prisma.community.create({ data: { slug: `fv-club-${uniq()}`.toLowerCase(), name: `FV club ${uniq()}`, status: 'PUBLISHED', official: false, createdById: owner.id } });
    await prisma.communityMember.create({ data: { communityId: club.id, userId: owner.id, role: 'OWNER', status: 'ACTIVE' } });
    await prisma.communityMember.create({ data: { communityId: club.id, userId: banned.id, role: 'MEMBER', status: 'BANNED' } });

    const demote = await d.call('POST', `/cc/xp/communities/${club.slug}/appoint`, manager, { username: owner.username, role: 'MODERATOR' });
    assert.equal(demote.status, 409, JSON.stringify(demote.body));
    const reinstate = await d.call('POST', `/cc/xp/communities/${club.slug}/appoint`, manager, { username: banned.username, role: 'ADMIN' });
    assert.equal(reinstate.status, 409, JSON.stringify(reinstate.body));

    const rows = await prisma.communityMember.findMany({ where: { communityId: club.id }, select: { userId: true, role: true, status: true } });
    assert.deepEqual(rows.find((r) => r.userId === owner.id), { userId: owner.id, role: 'OWNER', status: 'ACTIVE' });
    assert.deepEqual(rows.find((r) => r.userId === banned.id), { userId: banned.id, role: 'MEMBER', status: 'BANNED' });
  });

  test('an ordinary appointment in an official community still works', async () => {
    const adult = await person('fvmod', 30);
    const official = await prisma.community.create({ data: { slug: `fv-off-${uniq()}`.toLowerCase(), name: `FV official ${uniq()}`, status: 'PUBLISHED', official: true } });
    const answer = await d.call('POST', `/cc/xp/communities/${official.slug}/appoint`, manager, { username: adult.username, role: 'MODERATOR' });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    const row = await prisma.communityMember.findUniqueOrThrow({ where: { communityId_userId: { communityId: official.id, userId: adult.id } } });
    assert.equal(row.role, 'MODERATOR');
    assert.equal(row.status, 'ACTIVE');
  });
});
