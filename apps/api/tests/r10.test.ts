import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { readLink, setHostCheck, setLinkFetch } from '../src/services/linkReader';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * R10: chats that work for creators and the team, groups that go live at once
 * (join instantly or with approval, straight into the chat), reading a link
 * to add a place, the Explore globe spotlight and directions.
 */

let api: Api;
let owner: string;
const stamp = Date.now().toString(36).slice(-5);
let n = 0;
async function member(prefix: string) {
  n += 1;
  const r = await api.request('POST', '/auth/register', { body: { name: `${prefix} Person`, email: `${prefix}-${stamp}-${n}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1994-04-04', username: `${prefix}_${stamp}${n}`.slice(0, 20) } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { token: r.body.token as string, id: r.body.user.id as string };
}
const group = (name: string, extra: Record<string, unknown> = {}) => ({ kind: 'COMMUNITY', name, description: 'A friendly group for people who like the same things.', country: 'Tanzania', city: 'Dar es Salaam', contactName: 'Owner Person', contactPhone: '+255700000999', ...extra });

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
});
after(async () => {
  setLinkFetch(null);
  setHostCheck(null);
  await api.close();
});

describe('groups and their chats', () => {
  test('a new group is live at once; joining puts you straight into its chat; the team sees the join', async () => {
    const creator = await member('creator');
    const joiner = await member('joiner');
    const created = await api.request('POST', '/community/groups', { token: creator.token, body: group(`Dar Runners ${stamp}`) });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const row = await prisma.community.findUniqueOrThrow({ where: { slug: created.body.slug } });
    assert.equal(row.status, 'PUBLISHED');
    const joined = await api.request('POST', `/community/groups/${created.body.slug}/join`, { token: joiner.token, body: {} });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
    assert.ok(joined.body.chatId, 'the chat id comes back so the page can open it');
    const chat = await api.request('GET', `/experience-chats/${joined.body.chatId}`, { token: joiner.token });
    assert.equal(chat.body.canPost, true);
    assert.equal(chat.body.memberCount, 2, 'the count is the group members, not only who opened the chat');
    const sent = await api.request('POST', `/experience-chats/${joined.body.chatId}/messages`, { token: joiner.token, body: { body: 'Hello everyone' } });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const overview = await api.request('GET', '/cc/groups/overview', { token: owner });
    const listed = overview.body.items.find((i: { slug: string }) => i.slug === created.body.slug);
    assert.equal(listed.members, 2);
    assert.ok(overview.body.recentJoins.some((j: { slug: string; status: string }) => j.slug === created.body.slug && j.status === 'ACTIVE'));
  });

  test('the Super Admin can open and post in any group chat, and is on its live channel', async () => {
    const creator = await member('owner2');
    const created = await api.request('POST', '/community/groups', { token: creator.token, body: group(`Staff Visible ${stamp}`) });
    const g = await prisma.community.findUniqueOrThrow({ where: { slug: created.body.slug } });
    const opened = await api.request('POST', '/experience-chats/open', { token: owner, body: { subjectType: 'COMMUNITY', subjectId: g.id } });
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    const chat = await api.request('GET', `/experience-chats/${opened.body.id}`, { token: owner });
    assert.equal(chat.body.canPost, true);
    const sent = await api.request('POST', `/experience-chats/${opened.body.id}/messages`, { token: owner, body: { body: 'Welcome from the Enhakkore team' } });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const admin = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin } });
    assert.ok(await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: opened.body.id, userId: admin.id } } }), 'on the live channel, so the connection does not stay on “reconnecting”');
  });

  test('approval mode: people ask, an admin accepts, and they get the chat', async () => {
    const creator = await member('approver');
    const asker = await member('asker');
    const created = await api.request('POST', '/community/groups', { token: creator.token, body: group(`Careful Club ${stamp}`, { joinMode: 'APPROVAL' }) });
    assert.equal(created.status, 201);
    const asked = await api.request('POST', `/community/groups/${created.body.slug}/join`, { token: asker.token, body: { message: 'I run every Saturday' } });
    assert.equal(asked.body.status, 'PENDING');
    const list = await api.request('GET', `/community/groups/${created.body.slug}/requests`, { token: creator.token });
    assert.equal(list.body.items.length, 1);
    const outsider = await api.request('GET', `/community/groups/${created.body.slug}/requests`, { token: asker.token });
    assert.ok([403, 404].includes(outsider.status), 'only group admins see requests');
    const accepted = await api.request('POST', `/community/groups/${created.body.slug}/requests/${asker.id}`, { token: creator.token, body: { accept: true } });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    const again = await api.request('POST', `/community/groups/${created.body.slug}/requests/${asker.id}`, { token: creator.token, body: { accept: false } });
    assert.equal(again.status, 409, 'a request is answered once');
    const note = await prisma.notification.findFirst({ where: { userId: asker.id, title: { contains: 'Welcome to' } } });
    assert.match(note?.link ?? '', /\/account\/chats\//);
  });

  test('the owner of a community can answer join requests too', async () => {
    const creator = await member('ownerapprover');
    const asker = await member('ownerasker');
    const created = await api.request('POST', '/community/groups', { token: creator.token, body: group(`Owned Club ${stamp}`, { joinMode: 'APPROVAL' }) });
    assert.equal(created.status, 201);
    const g = await prisma.community.findUniqueOrThrow({ where: { slug: created.body.slug } });
    await prisma.communityMember.updateMany({ where: { communityId: g.id, userId: creator.id }, data: { role: 'OWNER' } });
    await api.request('POST', `/community/groups/${created.body.slug}/join`, { token: asker.token, body: { message: 'Hello' } });
    const list = await api.request('GET', `/community/groups/${created.body.slug}/requests`, { token: creator.token });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.equal(list.body.items.length, 1);
    const accepted = await api.request('POST', `/community/groups/${created.body.slug}/requests/${asker.id}`, { token: creator.token, body: { accept: true } });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  });

  test('the old “apply to start a community” route now publishes straight away', async () => {
    const m = await member('applier');
    const applied = await api.request('POST', '/community/communities/apply', { token: m.token, body: { name: `Old Flow ${stamp}`, summary: 'A community started from the older form.', description: 'Started from the older form, live straight away.' } });
    assert.equal(applied.status, 201, JSON.stringify(applied.body));
    assert.equal(applied.body.status, 'PUBLISHED');
  });
});

describe('adding a place from a link', () => {
  test('Google Maps links give the pin and name; booking sites are refused; social links are kept, not read', async () => {
    const maps = await readLink('https://www.google.com/maps/place/The+Slipway/@-6.75,39.27,17z/data=!3d-6.7503144!4d39.2739871');
    assert.equal(maps.name, 'The Slipway');
    assert.equal(maps.latitude, -6.7503144);
    await assert.rejects(readLink('https://www.booking.com/hotel/tz/x.html'), /not read/);
    await assert.rejects(readLink('https://maps.app.goo.gl/abc'), /short Google Maps link/);
    const insta = await readLink('https://www.instagram.com/thebeachclub/');
    assert.deepEqual(insta.socials, [{ label: 'Instagram', url: 'https://www.instagram.com/thebeachclub/' }]);
  });

  test('a business website: details, pin, hours, menu and social links from its own public tags', async () => {
    setHostCheck(async () => undefined);
    setLinkFetch(async () => new Response(`<!doctype html><html><head><title>Beach Club</title><meta property="og:image" content="https://beachclub.example/hero.jpg"><meta name="description" content="Seafood by the ocean.">
      <script type="application/ld+json">{"@type":"Restaurant","name":"The Beach Club","telephone":"+255 700 111 222","address":{"streetAddress":"Toure Drive","addressLocality":"Dar es Salaam"},"geo":{"latitude":-6.76,"longitude":39.28},"openingHours":["Mo-Su 10:00-23:00"],"hasMenu":"/menu","sameAs":["https://www.instagram.com/thebeachclub","https://www.tiktok.com/@thebeachclub"]}</script></head>
      <body><a href="mailto:hello@beachclub.example">Email</a><a href="https://facebook.com/thebeachclub">fb</a></body></html>`, { status: 200, headers: { 'content-type': 'text/html' } }));
    const site = await readLink('https://beachclub.example/');
    assert.equal(site.name, 'The Beach Club');
    assert.equal(site.phone, '+255 700 111 222');
    assert.equal(site.email, 'hello@beachclub.example');
    assert.equal(site.latitude, -6.76);
    assert.equal(site.menuUrl, 'https://beachclub.example/menu');
    assert.deepEqual(site.socials.map((s) => s.label).sort(), ['Facebook', 'Instagram', 'TikTok']);
    assert.ok(site.images.includes('https://beachclub.example/hero.jpg'));
    setLinkFetch(null);
    setHostCheck(null);
  });

  test('private addresses are never fetched', async () => {
    await assert.rejects(readLink('http://127.0.0.1/admin'), /cannot be read/);
    await assert.rejects(readLink('http://localhost:4000/api/health'), /cannot be read|unusual port/);
  });

  test('saving by hand: publishing needs the details confirmed; photos from a website need permission', async () => {
    const category = await prisma.category.findFirstOrThrow({ where: { kind: 'PLACE' } });
    const base = { name: `Beach Club ${stamp}`, categoryId: category.id, country: 'TZ', city: 'Dar es Salaam', latitude: -6.76, longitude: 39.28, socials: [{ label: 'Instagram', url: 'https://www.instagram.com/thebeachclub' }] };
    const unconfirmed = await api.request('POST', '/cc/places-import/manual', { token: owner, body: { ...base, publish: true } });
    assert.equal(unconfirmed.status, 422);
    const noPermission = await api.request('POST', '/cc/places-import/manual', { token: owner, body: { ...base, coverImage: 'https://beachclub.example/hero.jpg', photoFromWebsite: true } });
    assert.equal(noPermission.status, 422);
    const saved = await api.request('POST', '/cc/places-import/manual', { token: owner, body: { ...base, detailsConfirmed: true, publish: true } });
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    const page = await api.request('GET', `/public/places/${saved.body.slug}`);
    assert.equal(page.body.place.infoSource, 'VERIFIED');
    assert.equal(page.body.place.socials[0].label, 'Instagram');
    assert.equal(page.body.place.latitude, -6.76);
  });
});

describe('globe', () => {
  test('the Explore spotlight lists only live places with a pin', async () => {
    const spot = await api.request('GET', '/public/explore/spotlight');
    assert.equal(spot.status, 200);
    for (const item of spot.body.items) assert.ok(item.latitude != null && item.longitude != null);
  });

  test('directions: a route, or an honest straight line when the road router is unreachable', async () => {
    const result = await api.request('GET', '/public/route?from=-6.80,39.27&to=-6.76,39.28&mode=walking');
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.ok(['ROAD', 'STRAIGHT'].includes(result.body.kind));
    assert.ok(result.body.distance > 3000 && result.body.distance < 8000);
    if (result.body.kind === 'STRAIGHT') assert.equal(result.body.duration, null, 'no made-up travel time');
    const bad = await api.request('GET', '/public/route?from=999,1&to=1,1');
    assert.equal(bad.status, 422);
  });
});
