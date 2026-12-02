import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { retireSampleOwner } from '../src/lib/sampleOwner';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/** R28: the seed's sample owner is retired once a real owner exists; new groups need a cover photo and a logo. */
let api: Api;

before(async () => { api = await startApi(); });
after(async () => api.close());

describe('R28 sample owner', () => {
  test('a demo owner loses access when a real owner exists, and can no longer sign in', async () => {
    const stamp = Date.now();
    const password = 'Sample-Owner-123';
    const sample = await prisma.user.create({ data: { name: 'Sample Owner', email: `sample-${stamp}@test.local`, role: 'ADMIN', isDemo: true, passwordHash: await bcrypt.hash(password, 10) } });
    const before = await api.request('POST', '/auth/login', { body: { email: sample.email, password } });
    assert.equal(before.status, 200, JSON.stringify(before.body));
    await prisma.user.upsert({ where: { email: `real-owner-${stamp}@test.local` }, create: { name: 'Real Owner', email: `real-owner-${stamp}@test.local`, role: 'ADMIN', isDemo: false, passwordHash: await bcrypt.hash(password, 10) }, update: {} });
    const retired = await retireSampleOwner(prisma, [sample.id]);
    assert.deepEqual(retired, [sample.email]);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: sample.id } });
    assert.equal(row.role, 'TRAVELER');
    assert.equal(row.status, 'SUSPENDED');
    const again = await api.request('POST', '/auth/login', { body: { email: sample.email, password } });
    assert.notEqual(again.status, 200);
    const old = await api.request('GET', '/auth/me', { token: before.body.token });
    assert.notEqual(old.status, 200);
  });
});

describe('R28 group pictures', () => {
  test('a group needs a cover photo and a logo; both show on its card; its admin can change them', async () => {
    const member = await api.login(ACCOUNTS.michael);
    const stamp = Date.now();
    const base = { name: `Picture Group ${stamp}`, summary: 'A group to check that pictures are required.', city: 'Arusha' };
    const noCover = await api.request('POST', '/community/xp/communities/football-tanzania/groups', { token: member, body: { ...base, logoUrl: '/brand/refined/enhakkore-icon-192.png' } });
    assert.equal(noCover.status, 422);
    assert.match(JSON.stringify(noCover.body), /cover photo/);
    const noLogo = await api.request('POST', '/community/xp/communities/football-tanzania/groups', { token: member, body: { ...base, coverImage: '/media/gaming/gaming-hero.jpg' } });
    assert.equal(noLogo.status, 422);
    assert.match(JSON.stringify(noLogo.body), /logo/);
    const made = await api.request('POST', '/community/xp/communities/football-tanzania/groups', { token: member, body: { ...base, coverImage: '/media/gaming/gaming-hero.jpg', logoUrl: '/brand/refined/enhakkore-icon-192.png' } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const parent = await api.request('GET', '/public/xp/communities/football-tanzania');
    const card = parent.body.groups.find((g: { slug: string }) => g.slug === made.body.slug);
    assert.equal(card.image, '/media/gaming/gaming-hero.jpg');
    assert.equal(card.logo, '/brand/refined/enhakkore-icon-192.png');
    const changed = await api.request('POST', `/community/xp/communities/${made.body.slug}/look`, { token: member, body: { logoUrl: '/brand/refined/enhakkore-icon-512.png' } });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    const other = await api.login(ACCOUNTS.grace);
    const refused = await api.request('POST', `/community/xp/communities/${made.body.slug}/look`, { token: other, body: { logoUrl: '/x.png' } });
    assert.equal(refused.status, 403);
    const group = await api.request('GET', `/public/xp/communities/${made.body.slug}`);
    assert.equal(group.body.community.logo, '/brand/refined/enhakkore-icon-512.png');
  });
});
