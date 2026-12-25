import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import sharp from 'sharp';
import { DEFAULT_ROLES } from '@enhakkore/shared';
import { setOsmFetch } from '../src/services/osm';
import { setImageClassifier } from '../src/services/safety';
import { writeJsonSetting } from '../src/lib/json';
import { runWorldClubsOnce, setClubsFetch, setWorldClubSports, worldClubsState } from '../src/services/worldClubs';
import { env } from '../src/env';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';
import { localUploadHeaders } from './uploadSample';

/**
 * R21: uploads kept in the database, the one listing form (rooms, details,
 * nothing compulsory), the Explore Editor role, worldwide club communities
 * with stored logos, WhatsApp-style member management, the sexual-content
 * filter, and the Gaming Hub's competitions and Nearby Finder.
 */
let api: Api;
let admin = '';
const stamp = Date.now().toString(36).slice(-5);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const req = (method: string, p: string, token?: string, body?: unknown) => api.request(method, p, { token, body });

before(async () => {
  setOsmFetch(async () => json({ query: { pages: {} } }));
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
});
after(async () => {
  setOsmFetch(null);
  setClubsFetch(null);
  setImageClassifier(null);
  await api.close();
});

async function uploadImage(token: string, bytes: Buffer, type: string, kind = 'MEDIA_IMAGE') {
  const ticket = await req('POST', '/uploads/ticket', token, { kind, contentType: type, bytes: bytes.length });
  assert.equal(ticket.status, 200, JSON.stringify(ticket.body));
  const form = new FormData();
  for (const [k, v] of Object.entries(ticket.body.fields as Record<string, string>)) form.append(k, v);
  form.append('file', new Blob([new Uint8Array(bytes)], { type }), 'photo');
  const sent = await fetch(ticket.body.uploadUrl, { method: 'POST', body: form, headers: localUploadHeaders(token, ticket.body) });
  const stored = (await sent.json()) as Record<string, string | number>;
  assert.equal(sent.status, 201, JSON.stringify(stored));
  const confirm = await req('POST', '/uploads/confirm', token, { kind, assetId: stored.public_id, version: String(stored.version), signature: stored.signature, format: stored.format, bytes: stored.bytes });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
  return confirm.body as { url: string; format: string; assetId: string };
}

describe('uploads survive redeploys', () => {
  test('any picture format is converted to sized WebP and served from the database when the disk copy is gone', async () => {
    const tiff = await sharp({ create: { width: 3200, height: 1800, channels: 3, background: { r: 200, g: 40, b: 90 } } }).tiff().toBuffer();
    const up = await uploadImage(admin, tiff, 'image/tiff');
    assert.equal(up.format, 'webp');
    const rel = new URL(up.url).pathname.replace(/^\/uploads\//, '');
    fs.rmSync(path.join(env.storage.localDir, 'public', rel), { force: true }); // what a redeploy does
    const served = await fetch(up.url);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('content-type'), 'image/webp');
    const meta = await sharp(Buffer.from(await served.arrayBuffer())).metadata();
    assert.ok((meta.width ?? 0) <= 2000, 'resized');
  });
});

describe('one listing form', () => {
  test('nothing is compulsory: an empty draft saves; rooms, details and WhatsApp reservations are kept', async () => {
    const empty = await req('POST', '/cc/r/places', admin, { values: {} });
    assert.equal(empty.status, 201, JSON.stringify(empty.body));
    assert.match((await prisma.place.findUniqueOrThrow({ where: { id: empty.body.id } })).name, /^Untitled/);
    const hotel = await prisma.category.findFirst({ where: { kind: 'PLACE' } });
    const r = await req('POST', '/cc/r/places', admin, {
      values: {
        name: `Kilima View Lodge ${stamp}`, categoryId: hotel?.id, website: 'kilimaview.example', whatsapp: '+255 700 000 001', bookingMode: 'WHATSAPP',
        roomTypes: [{ name: 'Double room', kind: 'DOUBLE', beds: '1 large double bed', guests: 2, price: 120000, currency: 'TZS', count: 6, amenities: ['Hot water'], photos: [] }, { name: 'Single room', kind: 'SINGLE', guests: 1 }],
        details: { checkInFrom: '14:00', checkOutUntil: '10:00', pets: 'Not allowed', payments: ['M-Pesa'] },
      },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const row = await prisma.place.findUniqueOrThrow({ where: { id: r.body.id } });
    assert.equal(row.website, 'https://kilimaview.example', 'a bare website is accepted');
    assert.equal(row.bookingMode, 'WHATSAPP');
    const rooms = JSON.parse(row.roomTypes);
    assert.equal(rooms.length, 2);
    assert.equal(rooms[0].price, 120000);
    assert.equal(JSON.parse(row.details).pets, 'Not allowed');
    const form = await req('GET', `/cc/r/places/${r.body.id}`, admin);
    assert.equal(form.body.values.details.checkInFrom, '14:00');
    assert.equal(form.body.values.roomTypes[1].name, 'Single room');
  });

  test('older rooms saved as plain names still load', async () => {
    const p = await prisma.place.create({ data: { slug: `old-rooms-${stamp}`, name: 'Old rooms', roomTypes: JSON.stringify(['Deluxe', 'Standard']) } });
    const form = await req('GET', `/cc/r/places/${p.id}`, admin);
    assert.deepEqual(form.body.values.roomTypes.map((x: { name: string }) => x.name), ['Deluxe', 'Standard']);
  });

  test('the Explore Editor role covers only Explore listings and their photos', () => {
    const role = DEFAULT_ROLES.find((x) => x.name === 'Explore Editor');
    assert.ok(role);
    assert.deepEqual(role.permissions.sort(), ['media.create', 'media.view', 'places.*'].sort());
  });
});

describe('worldwide club communities', () => {
  test('clubs from the sports database get one worldwide community each, owned by Enhakkore, with the badge stored here', async () => {
    const png = await sharp({ create: { width: 600, height: 600, channels: 4, background: { r: 200, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
    let badgeCalls = 0;
    setClubsFetch(async (url) => {
      const u = String(url);
      if (u.includes('all_leagues')) return json({ leagues: [{ idLeague: '9001', strLeague: 'Test Premier League', strSport: 'Soccer' }, { idLeague: '9002', strLeague: 'Test Tennis Tour', strSport: 'Tennis' }] });
      if (u.includes('lookup_all_teams.php?id=9001')) return json({ teams: [{ idTeam: `77${stamp}`, strTeam: `Test United ${stamp}`, strSport: 'Soccer', strLeague: 'Test Premier League', strCountry: 'Tanzania', strBadge: `https://badges.example/${stamp}.png`, intFormedYear: '1936', strStadium: 'Test Park' }] });
      if (u.startsWith('https://badges.example/')) { badgeCalls += 1; return new Response(new Uint8Array(png), { status: 200, headers: { 'Content-Type': 'image/png' } }); }
      return json({}, 404);
    });
    await prisma.platformSetting.deleteMany({ where: { key: 'clubs.world' } });
    await runWorldClubsOnce(5);
    const club = await prisma.club.findUniqueOrThrow({ where: { externalId: `thesportsdb:77${stamp}` } });
    assert.equal(club.status, 'PUBLISHED');
    assert.equal(club.founded, 1936);
    assert.ok(club.logoUrl?.includes('/uploads/enhakkore/club-logos/'));
    const logo = await fetch(`http://127.0.0.1:${new URL(api.base).port}${new URL(club.logoUrl!).pathname}`);
    assert.equal(logo.status, 200, 'the badge is served from our own database');
    const community = await prisma.community.findFirstOrThrow({ where: { clubId: club.id, scope: 'GLOBAL' }, include: { members: true } });
    assert.equal(community.name, `Test United ${stamp} Fans Worldwide`);
    assert.equal(community.members.length, 1, 'only the owner — no invented members');
    assert.equal(community.members[0]!.role, 'OWNER');
    assert.match(community.summary ?? '', /not an official club page/);
    // Running again creates nothing twice and downloads nothing again.
    await prisma.platformSetting.deleteMany({ where: { key: 'clubs.world' } });
    await runWorldClubsOnce(5);
    assert.equal(await prisma.community.count({ where: { clubId: club.id } }), 1);
    assert.equal(badgeCalls, 1);
    // Adding a paid key goes through every league again once, using the key; nothing is doubled.
    let paidCalls = 0;
    setClubsFetch(async (url) => {
      const u = String(url);
      if (u.includes('/json/paidkey/')) paidCalls += 1;
      if (u.includes('all_leagues')) return json({ leagues: [{ idLeague: '9001', strLeague: 'Test Premier League', strSport: 'Soccer' }] });
      if (u.includes('lookup_all_teams.php?id=9001')) return json({ teams: [{ idTeam: `77${stamp}`, strTeam: `Test United ${stamp}`, strSport: 'Soccer' }] });
      return json({}, 404);
    });
    process.env.THESPORTSDB_KEY = 'paidkey';
    try {
      const done = await runWorldClubsOnce(5);
      assert.equal(done.paid, true);
      assert.equal(paidCalls, 2, 'leagues and teams fetched again with the paid key');
      await runWorldClubsOnce(5);
      assert.equal(paidCalls, 2, 'only once');
      assert.equal(await prisma.community.count({ where: { clubId: club.id } }), 1);
    } finally {
      delete process.env.THESPORTSDB_KEY;
      setClubsFetch(null);
    }
    // An endpoint the paid key answers 404 for is asked with the free access; the key keeps working for the rest.
    const seen: string[] = [];
    setClubsFetch(async (url) => {
      const u = String(url);
      seen.push(u);
      if (u.includes('/json/okkey/all_leagues')) return json({}, 404);
      if (u.includes('all_leagues')) return json({ leagues: [{ idLeague: '9001', strLeague: 'Test Premier League', strSport: 'Soccer' }] });
      if (u.includes('/json/okkey/lookup_all_teams.php?id=9001')) return json({ teams: [] });
      return json({}, 404);
    });
    await setWorldClubSports((await worldClubsState()).sports);
    const before = await worldClubsState();
    await writeJsonSetting('clubs.world', { ...before, paid: false });
    process.env.THESPORTSDB_KEY = 'okkey';
    try {
      const r = await runWorldClubsOnce(1);
      assert.equal(r.lastError, null);
      assert.equal(r.paid, true, 'the key was not treated as refused');
      assert.ok(seen.some((u) => /\/json\/(123|3)\/all_leagues/.test(u)), 'league list from the free access');
      assert.ok(seen.some((u) => u.includes('/json/okkey/lookup_all_teams')), 'teams still with the paid key');
    } finally {
      delete process.env.THESPORTSDB_KEY;
      setClubsFetch(null);
    }
    // A key TheSportsDB refuses (400) falls back to the free access, and the full reload waits for a working key.
    const used: string[] = [];
    setClubsFetch(async (url) => {
      const u = String(url);
      used.push(u);
      if (u.includes('/json/badkey/')) return json({}, 400);
      if (u.includes('all_leagues')) return json({ leagues: [{ idLeague: '9001', strLeague: 'Test Premier League', strSport: 'Soccer' }] });
      if (u.includes('lookup_all_teams')) return json({ teams: [] });
      return json({}, 404);
    });
    await setWorldClubSports((await worldClubsState()).sports);
    process.env.THESPORTSDB_KEY = ' badkey ';
    try {
      const after = await runWorldClubsOnce(1);
      assert.equal(after.lastError, null);
      assert.equal(after.paid, false);
      assert.ok(used.some((u) => u.includes('/json/badkey/')), 'the saved key is tried first, trimmed');
      assert.ok(used.some((u) => /\/json\/(123|3)\//.test(u)), 'then the free access');
    } finally {
      delete process.env.THESPORTSDB_KEY;
      setClubsFetch(null);
    }
    const list = await req('GET', `/public/xp/clubs?q=${encodeURIComponent(`Test United ${stamp}`)}`);
    assert.ok(list.body.items.some((c: { slug: string }) => c.slug === club.slug), 'listed in the Teams & Clubs filter');
  });

  test('the owner makes admins, adds people by username and removes them (also from the chat)', async () => {
    const club = await prisma.club.findUniqueOrThrow({ where: { externalId: `thesportsdb:77${stamp}` } });
    const c = await prisma.community.findFirstOrThrow({ where: { clubId: club.id, scope: 'GLOBAL' } });
    const fan = await api.register(`fan${stamp}`);
    await req('PATCH', '/me', fan.token, { username: `fan_${stamp}` });
    const added = await req('POST', `/community/xp/communities/${c.slug}/add`, admin, { username: `fan_${stamp}` });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    const outsider = await api.register(`out${stamp}`);
    assert.equal((await req('POST', `/community/xp/communities/${c.slug}/add`, outsider.token, { username: `fan_${stamp}` })).status, 403);
    assert.equal((await req('POST', `/community/xp/communities/${c.slug}/roles`, admin, { userId: fan.id, role: 'ADMIN' })).status, 200);
    assert.equal((await prisma.communityMember.findUniqueOrThrow({ where: { communityId_userId: { communityId: c.id, userId: fan.id } } })).role, 'ADMIN');
    // A community admin cannot make other admins, but can remove members.
    await req('POST', `/community/xp/communities/${c.slug}/join`, outsider.token);
    assert.equal((await req('POST', `/community/xp/communities/${c.slug}/roles`, fan.token, { userId: outsider.id, role: 'ADMIN' })).status, 403);
    assert.equal((await req('POST', `/community/xp/communities/${c.slug}/roles`, fan.token, { userId: outsider.id, role: 'REMOVE' })).status, 200);
    // Kept as a REMOVED tombstone so the removal sticks; no longer an active member.
    assert.equal((await prisma.communityMember.findUniqueOrThrow({ where: { communityId_userId: { communityId: c.id, userId: outsider.id } } })).status, 'REMOVED');
  });
});

describe('sexual content in community chats waits for a moderator', () => {
  test('explicit words, adult links and sexual photos never reach the chat; no notice; each catch is held and recorded; nobody is removed', async () => {
    const c = await prisma.community.findFirstOrThrow({ where: { defaultKey: { contains: ':topic:' } } });
    const member = await api.register(`chat${stamp}`);
    const joined = await req('POST', `/community/xp/communities/${c.slug}/join`, member.token);
    const conv = await prisma.conversation.findUniqueOrThrow({ where: { subjectType_subjectId: { subjectType: 'COMMUNITY', subjectId: c.id } } });
    assert.ok(joined.status < 300);
    const ok = await req('POST', `/experience-chats/${conv.id}/messages`, member.token, { body: 'Who is playing on Saturday?' });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const bad = await req('POST', `/experience-chats/${conv.id}/messages`, member.token, { body: 'check this pornhub link' });
    assert.equal(bad.status, 422);
    assert.equal(bad.body.error.code, 'held_for_review');
    assert.equal(await prisma.message.count({ where: { conversationId: conv.id, body: { contains: 'pornhub' } } }), 0, 'never stored in the chat');
    assert.equal(await prisma.message.count({ where: { conversationId: conv.id, kind: 'SYSTEM', moderationReason: { not: null } } }), 0, 'no notice in the chat');
    assert.equal(await prisma.moderationHold.count({ where: { surface: 'CHAT_MESSAGE', contextId: conv.id, authorId: member.id, status: 'PENDING' } }), 1);
    setImageClassifier(async () => true);
    const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#fff' } }).png().toBuffer();
    const up = await uploadImage(member.token, png, 'image/png', 'CHAT_MEDIA');
    const pic = await req('POST', `/experience-chats/${conv.id}/messages`, member.token, { body: 'photo', kind: 'IMAGE', attachments: [up.url] });
    assert.equal(pic.status, 422, JSON.stringify(pic.body));
    assert.equal(await prisma.moderationStrike.count({ where: { userId: member.id, reason: 'SEXUAL_IMAGE' } }), 1);
    setImageClassifier(async () => false);
    const fine = await req('POST', `/experience-chats/${conv.id}/messages`, member.token, { body: 'match photo', kind: 'IMAGE', attachments: [up.url] });
    assert.equal(fine.status, 201, 'a clean photo goes through');
    // A third catch: still held, and the member stays in the community and its chat.
    await req('POST', `/experience-chats/${conv.id}/messages`, member.token, { body: 'send nudes' });
    assert.ok((await prisma.moderationStrike.count({ where: { userId: member.id } })) >= 3);
    assert.equal(await prisma.communityMember.count({ where: { communityId: c.id, userId: member.id, status: 'ACTIVE' } }), 1, 'not removed automatically');
    const catches = await req('GET', '/cc/xp/safety', admin);
    assert.ok(catches.body.items.length >= 3);
  });
});

describe('Gaming Hub: competitions and Nearby Finder', () => {
  test('competitions are public; Nearby asks for consent and a position before listing anyone', async () => {
    const comp = await req('GET', '/public/gaming/competitions?status=upcoming');
    assert.equal(comp.status, 200);
    assert.ok(Array.isArray(comp.body.items));
    const p = await api.register(`near${stamp}`);
    assert.equal((await req('GET', '/gaming/nearby?tab=players', p.token)).body.needs, 'opt_in');
    await req('PUT', '/social/me', p.token, { nearbyGaming: true });
    assert.equal((await req('GET', '/gaming/nearby?tab=players', p.token)).body.needs, 'location');
    await req('POST', '/social/location', p.token, { lat: -6.7924, lng: 39.2083 });
    const q = await api.register(`neat${stamp}`);
    await req('PUT', '/social/me', q.token, { nearbyGaming: true });
    await req('POST', '/social/location', q.token, { lat: -6.7999, lng: 39.2101 });
    const found = await req('GET', '/gaming/nearby?tab=players', p.token);
    const hit = found.body.items.find((x: { id: string }) => x.id === q.id);
    assert.ok(hit, JSON.stringify(found.body));
    assert.ok(!('approxLat' in hit) && typeof hit.distance === 'string', 'a distance band, never a position');
    assert.ok(Array.isArray((await req('GET', '/gaming/nearby?tab=guilds', p.token)).body.items));
  });
});
