import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import sharp from 'sharp';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';
import { setImageClassifier, setPhotoFetch } from '../src/services/safety';

/** R41: reliable chat sending (idempotent ids, fast replies), event categories, activity recaps. */
let api: Api;
let admin: string;
const stamp = Date.now().toString(36);
let counter = 0;

async function member(prefix: string) {
  counter += 1;
  const email = `${prefix}-${stamp}-${counter}@test.local`;
  const username = `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20);
  const result = await api.request('POST', '/auth/register', {
    body: { name: `${prefix} Person`, email, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10', username },
  });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return { token: result.body.token as string, id: result.body.user.id as string };
}
const group = (name: string) => ({ kind: 'COMMUNITY', name, description: 'A friendly group for people who like the same things.', country: 'Tanzania', city: 'Dar es Salaam', contactName: 'Owner Person', contactPhone: '+255700000999' });
const cid = (n: number) => `c${stamp}x${n}abcdef`;

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
});
after(async () => api.close());

async function friends() {
  const a = await member('cha');
  const b = await member('chb');
  await api.request('POST', `/social/follows/${b.id}`, { token: a.token });
  await api.request('POST', `/social/follows/${a.id}`, { token: b.token });
  const started = await api.request('POST', '/messages/start', { token: a.token, body: { userId: b.id } });
  await api.request('POST', `/messages/${started.body.id}/respond`, { token: b.token, body: { accept: true } });
  return { a, b, id: started.body.id as string };
}

describe('R41 chat: private messages', () => {
  test('a retried send with the same client id is stored once and returns the same message', async () => {
    const { a, id } = await friends();
    const first = await api.request('POST', `/messages/${id}/messages`, { token: a.token, body: { body: 'Hello once', clientId: cid(1) } });
    assert.equal(first.status, 201);
    assert.equal(first.body.clientId, cid(1));
    const retry = await api.request('POST', `/messages/${id}/messages`, { token: a.token, body: { body: 'Hello once', clientId: cid(1) } });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.id, first.body.id);
    assert.equal(await prisma.message.count({ where: { conversationId: id, clientId: cid(1) } }), 1);
  });

  test('the same send arriving twice at once still makes one message', async () => {
    const { a, id } = await friends();
    const both = await Promise.all([0, 1].map(() => api.request('POST', `/messages/${id}/messages`, { token: a.token, body: { body: 'Twice at once', clientId: cid(2) } })));
    assert.ok(both.every((r) => [200, 201].includes(r.status)), JSON.stringify(both.map((r) => r.body)));
    assert.equal(both[0]!.body.id, both[1]!.body.id);
    assert.equal(await prisma.message.count({ where: { conversationId: id, clientId: cid(2) } }), 1);
  });

  test('rapid consecutive messages are all stored, in order', async () => {
    const { a, id } = await friends();
    for (let i = 0; i < 12; i++) {
      const r = await api.request('POST', `/messages/${id}/messages`, { token: a.token, body: { body: `Quick ${i}`, clientId: cid(100 + i) } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
    }
    const thread = await api.request('GET', `/messages/${id}`, { token: a.token });
    const bodies = thread.body.items.map((m: { body: string }) => m.body).filter((b: string) => b.startsWith('Quick'));
    assert.deepEqual(bodies, Array.from({ length: 12 }, (_, i) => `Quick ${i}`));
  });

  test('another member cannot reuse a client id to read someone else’s message, and outsiders cannot send', async () => {
    const { a, b, id } = await friends();
    await api.request('POST', `/messages/${id}/messages`, { token: a.token, body: { body: 'Mine', clientId: cid(3) } });
    const clash = await api.request('POST', `/messages/${id}/messages`, { token: b.token, body: { body: 'Mine', clientId: cid(3) } });
    assert.equal(clash.status, 409);
    const stranger = await member('chs');
    const refused = await api.request('POST', `/messages/${id}/messages`, { token: stranger.token, body: { body: 'Let me in', clientId: cid(4) } });
    assert.ok([403, 404].includes(refused.status));
  });

  test('older messages page by date and the recipient is notified after the reply', async () => {
    const { a, b, id } = await friends();
    for (let i = 0; i < 6; i++) await api.request('POST', `/messages/${id}/messages`, { token: a.token, body: { body: `Page ${i}`, clientId: cid(200 + i) } });
    const latest = await api.request('GET', `/messages/${id}?limit=3`, { token: b.token });
    assert.equal(latest.body.items.length, 3);
    assert.equal(latest.body.hasMore, true);
    const older = await api.request('GET', `/messages/${id}?limit=3&before=${encodeURIComponent(latest.body.items[0].createdAt)}`, { token: b.token });
    assert.deepEqual(older.body.items.map((m: { body: string }) => m.body), ['Page 0', 'Page 1', 'Page 2']);
    // The notice is written after the reply was sent; give it a moment.
    let notes = 0;
    for (let i = 0; i < 20 && !notes; i++) {
      notes = await prisma.notification.count({ where: { userId: b.id, type: 'DIRECT_MESSAGE' } });
      if (!notes) await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(notes >= 1);
  });
});

describe('R41 chat: community and group chats', () => {
  test('community chat: idempotent client id, reply context in the reply, non-members refused', async () => {
    const creator = await member('cco');
    const created = await api.request('POST', '/community/groups', { token: creator.token, body: group(`Fast Chat ${stamp}`) });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const g = await prisma.community.findUniqueOrThrow({ where: { slug: created.body.slug } });
    const opened = await api.request('POST', '/experience-chats/open', { token: creator.token, body: { subjectType: 'COMMUNITY', subjectId: g.id } });
    const chatId = opened.body.id as string;
    const first = await api.request('POST', `/experience-chats/${chatId}/messages`, { token: creator.token, body: { body: 'Welcome', clientId: cid(5) } });
    assert.equal(first.status, 201);
    const again = await api.request('POST', `/experience-chats/${chatId}/messages`, { token: creator.token, body: { body: 'Welcome', clientId: cid(5) } });
    assert.equal(again.status, 200);
    assert.equal(again.body.id, first.body.id);
    const reply = await api.request('POST', `/experience-chats/${chatId}/messages`, { token: creator.token, body: { body: 'Replying', replyToId: first.body.id, clientId: cid(6) } });
    assert.equal(reply.status, 201);
    assert.equal(reply.body.replyTo.id, first.body.id, 'the reply carries what it answers, so the page needs no reload');
    assert.equal(await prisma.message.count({ where: { conversationId: chatId, clientId: { in: [cid(5), cid(6)] } } }), 2);
    const outsider = await member('cout');
    const refused = await api.request('POST', `/experience-chats/${chatId}/messages`, { token: outsider.token, body: { body: 'Hi', clientId: cid(7) } });
    assert.ok([403, 404].includes(refused.status), String(refused.status));
  });

  test('a big community answers the sender without waiting for every member to be notified', async () => {
    const creator = await member('big');
    const created = await api.request('POST', '/community/groups', { token: creator.token, body: group(`Big Room ${stamp}`) });
    const g = await prisma.community.findUniqueOrThrow({ where: { slug: created.body.slug } });
    const opened = await api.request('POST', '/experience-chats/open', { token: creator.token, body: { subjectType: 'COMMUNITY', subjectId: g.id } });
    const chatId = opened.body.id as string;
    // 400 chat members to notify.
    const users = await Promise.all(Array.from({ length: 400 }, (_, i) => prisma.user.create({ data: { name: `Bulk ${i}`, email: `bulk-${stamp}-${i}@test.local`, passwordHash: 'x' } })));
    await prisma.conversationMember.createMany({ data: users.map((u) => ({ conversationId: chatId, userId: u.id })) });
    const started = Date.now();
    const sent = await api.request('POST', `/experience-chats/${chatId}/messages`, { token: creator.token, body: { body: 'Hello all', clientId: cid(8) } });
    const took = Date.now() - started;
    assert.equal(sent.status, 201);
    console.log(`[r41] community send with 400 members answered in ${took} ms`);
    let notified = 0;
    for (let i = 0; i < 100 && notified < 400; i++) {
      notified = await prisma.notification.count({ where: { userId: { in: users.map((u) => u.id) }, type: 'CHAT_MESSAGE' } });
      if (notified < 400) await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(notified, 400, 'everyone is still notified, after the reply');
  });
});

describe('R41 event categories', () => {
  const cat = (slug: string) => prisma.category.findUniqueOrThrow({ where: { kind_slug: { kind: 'EVENT', slug } } });
  const eventBody = async (extra: Record<string, unknown>) => {
    const tz = await prisma.country.findUniqueOrThrow({ where: { code: 'TZ' } });
    return { values: { title: `Category test ${stamp} ${++counter}`, description: 'A real description.', countryId: tz.id, startsAt: '2027-03-06T19:00', status: 'DRAFT', ...extra } };
  };

  test('the ten main categories and their subcategories exist once, and seeding again adds nothing', async () => {
    const { seedEventTaxonomy, EVENT_TAXONOMY } = await import('../src/services/eventTaxonomy');
    const again = await seedEventTaxonomy(prisma);
    assert.equal(again.created, 0);
    const res = await api.request('GET', '/public/event-categories');
    assert.equal(res.status, 200);
    const names = res.body.categories.map((c: { name: string }) => c.name);
    for (const main of EVENT_TAXONOMY) assert.ok(names.includes(main.name), main.name);
    const music = res.body.categories.find((c: { name: string }) => c.name === 'Music & Festivals');
    assert.deepEqual(music.subcategories.map((s: { name: string }) => s.name), ['Concerts', 'Music Festivals', 'Cultural Festivals', 'Live Performances']);
    const sports = res.body.categories.find((c: { name: string }) => c.name === 'Sports Competitions');
    assert.equal(sports.subcategories.length, 5);
  });

  test('an event takes one category, a subcategory of it and managed tags; a mismatched subcategory is refused', async () => {
    const music = await cat('music-and-festivals');
    const concerts = await cat('music-and-festivals--concerts');
    const football = await cat('sports-competitions--football');
    const tag = await api.request('POST', '/cc/event-categories', { token: admin, body: { kind: 'EVENT_TAG', name: `Free entry ${stamp}` } });
    assert.equal(tag.status, 201);

    const bad = await api.request('POST', '/cc/r/events', { token: admin, body: await eventBody({ categoryId: music.id, subcategoryId: football.id }) });
    assert.equal(bad.status, 422);
    assert.ok(bad.body.error?.fields?.subcategoryId, JSON.stringify(bad.body));
    const subAsMain = await api.request('POST', '/cc/r/events', { token: admin, body: await eventBody({ categoryId: concerts.id }) });
    assert.equal(subAsMain.status, 422);
    const unknownTag = await api.request('POST', '/cc/r/events', { token: admin, body: await eventBody({ categoryId: music.id, tags: ['Made up'] }) });
    assert.equal(unknownTag.status, 422);

    const ok = await api.request('POST', '/cc/r/events', { token: admin, body: await eventBody({ categoryId: music.id, subcategoryId: concerts.id, tags: [`free entry ${stamp}`] }) });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const row = await prisma.event.findUniqueOrThrow({ where: { id: ok.body.id } });
    assert.equal(row.subcategoryId, concerts.id);
    assert.deepEqual(JSON.parse(row.tags), [`Free entry ${stamp}`]);
  });

  test('a switched-off category cannot be chosen for new events, but an event that has it keeps it', async () => {
    const created = await api.request('POST', '/cc/event-categories', { token: admin, body: { name: `Pop-up ${stamp}` } });
    assert.equal(created.status, 201);
    const ev = await api.request('POST', '/cc/r/events', { token: admin, body: await eventBody({ categoryId: created.body.id }) });
    assert.equal(ev.status, 201);
    assert.equal((await api.request('PATCH', `/cc/event-categories/${created.body.id}`, { token: admin, body: { active: false } })).status, 200);
    const refused = await api.request('POST', '/cc/r/events', { token: admin, body: await eventBody({ categoryId: created.body.id }) });
    assert.equal(refused.status, 422);
    const kept = await api.request('PATCH', `/cc/r/events/${ev.body.id}`, { token: admin, body: { values: { title: 'Renamed, same category' } } });
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
    assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: ev.body.id } })).categoryId, created.body.id);
  });

  test('no duplicates; a category in use is moved or archived, never deleted with events on it', async () => {
    const dup = await api.request('POST', '/cc/event-categories', { token: admin, body: { name: 'music & festivals' } });
    assert.equal(dup.status, 409);
    const a = await api.request('POST', '/cc/event-categories', { token: admin, body: { name: `Old type ${stamp}` } });
    const b = await api.request('POST', '/cc/event-categories', { token: admin, body: { name: `New type ${stamp}` } });
    const sub = await api.request('POST', '/cc/event-categories', { token: admin, body: { name: 'Only child', parentId: a.body.id } });
    assert.equal(sub.status, 201);
    assert.equal((await api.request('POST', '/cc/event-categories', { token: admin, body: { name: 'Only child', parentId: a.body.id } })).status, 409);
    const ev = await api.request('POST', '/cc/r/events', { token: admin, body: await eventBody({ categoryId: a.body.id, subcategoryId: sub.body.id }) });
    assert.equal(ev.status, 201);

    assert.equal((await api.request('DELETE', `/cc/event-categories/${a.body.id}`, { token: admin })).status, 409); // has a subcategory
    const subInUse = await api.request('DELETE', `/cc/event-categories/${sub.body.id}`, { token: admin });
    assert.equal(subInUse.status, 409);
    assert.equal((await api.request('DELETE', `/cc/event-categories/${sub.body.id}?archive=1`, { token: admin })).status, 200);
    assert.equal((await prisma.category.findUniqueOrThrow({ where: { id: sub.body.id } })).status, 'ARCHIVED');
    assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: ev.body.id } })).subcategoryId, sub.body.id);

    // Move the event's subcategory away, then the main category's events to another, then delete.
    await prisma.event.update({ where: { id: ev.body.id }, data: { subcategoryId: null } });
    assert.equal((await api.request('DELETE', `/cc/event-categories/${sub.body.id}`, { token: admin })).status, 200);
    const moved = await api.request('DELETE', `/cc/event-categories/${a.body.id}?reassignTo=${b.body.id}`, { token: admin });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: ev.body.id } })).categoryId, b.body.id);
  });

  test('reorder, rename, hide, and members cannot manage categories', async () => {
    const list = await api.request('GET', '/cc/event-categories', { token: admin });
    assert.equal(list.status, 200);
    const ids = list.body.categories.slice(0, 3).map((c: { id: string }) => c.id).reverse();
    assert.equal((await api.request('POST', '/cc/event-categories/reorder', { token: admin, body: { ids } })).status, 200);
    const after = await prisma.category.findMany({ where: { id: { in: ids } }, orderBy: { sortOrder: 'asc' }, select: { id: true } });
    assert.deepEqual(after.map((r) => r.id), ids);
    const search = await api.request('GET', '/cc/event-categories?q=hackath', { token: admin });
    assert.equal(search.body.categories[0].name, 'Technology & Innovation');
    assert.deepEqual(search.body.categories[0].children.map((c: { name: string }) => c.name), ['Hackathons']);

    const tech = await cat('technology-and-innovation');
    assert.equal((await api.request('PATCH', `/cc/event-categories/${tech.id}`, { token: admin, body: { visible: false } })).status, 200);
    const pub = await api.request('GET', '/public/event-categories');
    assert.ok(!pub.body.categories.some((c: { id: string }) => c.id === tech.id));
    await api.request('PATCH', `/cc/event-categories/${tech.id}`, { token: admin, body: { visible: true } });

    const m = await member('ecm');
    assert.equal((await api.request('POST', '/cc/event-categories', { token: m.token, body: { name: 'Nope' } })).status, 403);
  });
});

describe('R41 Experiences banners', () => {
  test('banner media comes from real listings: a video file when one exists, never an embed; featured visits are only visited places', async () => {
    const venueCat = await prisma.category.findFirstOrThrow({ where: { kind: 'PLACE', section: 'VENUES' } });
    const tz = await prisma.country.findUniqueOrThrow({ where: { code: 'TZ' } });
    const base = { categoryId: venueCat.id, countryId: tz.id, status: 'PUBLISHED', isDemo: false } as const;
    await prisma.place.create({ data: { ...base, name: `Hall ${stamp}`, slug: `hall-${stamp}`, coverImage: 'https://example.org/hall.jpg', videos: JSON.stringify([{ url: 'https://youtu.be/abcdefghijk', title: 'Embed' }]) } });
    let res = await api.request('GET', '/public/xp/showcase?country=TZ');
    let venues = res.body.banners.find((b: { key: string }) => b.key === 'VENUES');
    assert.ok(venues.image);
    assert.equal(venues.video, null);
    await prisma.place.create({ data: { ...base, name: `Garden ${stamp}`, slug: `garden-${stamp}`, coverImage: 'https://example.org/garden.jpg', visitedAt: new Date(), featured: true, videos: JSON.stringify([{ url: 'https://example.org/clip.mp4', title: 'Clip' }]) } });
    res = await api.request('GET', '/public/xp/showcase?country=TZ');
    venues = res.body.banners.find((b: { key: string }) => b.key === 'VENUES');
    assert.equal(venues.video.url, 'https://example.org/clip.mp4');
    assert.equal(venues.credit.name, `Garden ${stamp}`); // visited places first
    assert.ok(res.body.featured.every((p: { visitedAt: string | null }) => p.visitedAt));
    assert.ok(res.body.featured.some((p: { name: string }) => p.name === `Garden ${stamp}`));
  });
});

describe('R41 activity recaps', () => {
  const img = (n: number) => `https://res.cloudinary.com/demo/image/upload/v1/enhakkore/recaps/r${stamp}${n}.jpg`;
  // Recap photos must pass the photo check (photos that cannot be checked are refused). These tests are
  // about recaps, not the check: the Cloudinary host answers with a real photo and the classifier says clean.
  before(async () => {
    const jpeg = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#3a7' } }).jpeg().toBuffer();
    setPhotoFetch(async () => new Response(jpeg, { status: 200, headers: { 'content-type': 'image/jpeg' } }));
    setImageClassifier(async () => false);
  });
  after(() => {
    setPhotoFetch(null);
    setImageClassifier(null);
  });
  async function activity(organiserUserId: string, extra: Record<string, unknown> = {}) {
    counter += 1;
    return prisma.activity.create({ data: { slug: `recap-act-${stamp}-${counter}`, title: `Recap activity ${counter}`, description: 'A real activity.', organiserName: 'Org', organiserUserId, status: 'COMPLETED', startsAt: new Date(Date.now() - 86400000), ...extra } });
  }

  test('participants post recaps linked to the activity; others cannot; a retried publish makes one recap', async () => {
    const org = await member('rco');
    const joined = await member('rcj');
    const stranger = await member('rcs');
    const act = await activity(org.id);
    await prisma.activityParticipant.create({ data: { activityId: act.id, userId: joined.id, status: 'APPROVED' } });
    const before = await prisma.activity.count();

    const no = await api.request('POST', '/recaps', { token: stranger.token, body: { activityId: act.id, media: [{ url: img(1), kind: 'IMAGE' }] } });
    assert.equal(no.status, 403);
    const outside = await api.request('POST', '/recaps', { token: joined.token, body: { activityId: act.id, media: [{ url: 'https://example.com/x.jpg', kind: 'IMAGE' }] } });
    assert.equal(outside.status, 400);

    const body = { activityId: act.id, caption: 'Great run!', media: [{ url: img(2), kind: 'IMAGE' }], clientKey: `rk${stamp}abcd` };
    const first = await api.request('POST', '/recaps', { token: joined.token, body });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.activity.id, act.id);
    assert.equal(first.body.attended, false); // signed up is not attended
    const again = await api.request('POST', '/recaps', { token: joined.token, body });
    assert.equal(again.body.id, first.body.id);
    assert.equal(await prisma.activityRecap.count({ where: { activityId: act.id } }), 1);
    assert.equal(await prisma.activity.count(), before); // no duplicate activity

    // Organiser confirms attendance → Attended.
    assert.equal((await api.request('POST', `/recaps/attendance/${act.id}`, { token: stranger.token, body: { userId: joined.id, attended: true } })).status, 403);
    assert.equal((await api.request('POST', `/recaps/attendance/${act.id}`, { token: org.token, body: { userId: joined.id, attended: true } })).status, 200);
    const list = await api.request('GET', `/recaps?activity=${act.slug}`, { token: stranger.token });
    assert.equal(list.body.items[0].attended, true);
  });

  test('a checked-in pass also counts as attended; feed, profile visibility, reactions, comments and moderation', async () => {
    const org = await member('rpo');
    const att = await member('rpa');
    const viewer = await member('rpv');
    const act = await activity(org.id);
    await prisma.pass.create({ data: { reference: `P${stamp}${counter}`, token: `t${stamp}${counter}xyz`, userId: att.id, subjectType: 'ACTIVITY', subjectId: act.id, listingType: 'ACTIVITY', listingId: act.id, title: act.title, holderName: 'Att', status: 'CHECKED_IN', checkedInAt: new Date() } as never });
    const r = await api.request('POST', '/recaps', { token: att.token, body: { activityId: act.id, media: [{ url: img(3), kind: 'IMAGE' }, { url: 'https://res.cloudinary.com/demo/video/upload/v1/clip.mp4', kind: 'VIDEO' }] } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.attended, true);

    const feed = await api.request('GET', '/recaps?limit=30', { token: viewer.token });
    assert.ok(feed.body.items.some((x: { id: string }) => x.id === r.body.id));

    // Profile visibility MEMBERS (the default): visitors don't see it; members do. HIDDEN: nobody else.
    const username = (await prisma.user.findUniqueOrThrow({ where: { id: att.id } })).username!;
    assert.ok(!(await api.request('GET', `/recaps?user=${username}`)).body.items.length);
    assert.equal((await api.request('GET', `/recaps?user=${username}`, { token: viewer.token })).body.items.length, 1);
    await prisma.user.update({ where: { id: att.id }, data: { profileVisibility: 'HIDDEN' } });
    assert.equal((await api.request('GET', `/recaps?user=${username}`, { token: viewer.token })).body.items.length, 0);
    assert.equal((await api.request('GET', `/recaps?user=${username}`, { token: att.token })).body.items.length, 1);
    await prisma.user.update({ where: { id: att.id }, data: { profileVisibility: 'MEMBERS' } });

    const like = await api.request('POST', `/recaps/${r.body.id}/reactions`, { token: viewer.token, body: { emoji: '🔥' } });
    assert.equal(like.body.reactions['🔥'], 1);
    const unlike = await api.request('POST', `/recaps/${r.body.id}/reactions`, { token: viewer.token, body: { emoji: '🔥' } });
    assert.equal(unlike.body.reactions['🔥'], undefined);
    const c = await api.request('POST', `/recaps/${r.body.id}/comments`, { token: viewer.token, body: { body: 'Looks fun' } });
    assert.equal(c.status, 201);
    assert.equal((await api.request('GET', `/recaps/${r.body.id}/comments`, { token: viewer.token })).body.length, 1);
    assert.equal((await api.request('DELETE', `/recaps/${r.body.id}`, { token: viewer.token })).status, 403);
    assert.equal((await api.request('DELETE', `/recaps/${r.body.id}`, { token: admin })).body.status, 'HIDDEN');
    assert.equal((await api.request('GET', `/recaps/${r.body.id}`, { token: viewer.token })).status, 404);
  });

  test('community recaps respect the community’s access and the author’s choice to share', async () => {
    const org = await member('rmo');
    const p = await member('rmp');
    const outsider = await member('rmx');
    const community = await prisma.community.create({ data: { name: `Private ${stamp}`, slug: `private-${stamp}`, accessType: 'PRIVATE', status: 'PUBLISHED' } as never });
    const act = await activity(org.id, { communityId: community.id });
    await prisma.activityParticipant.create({ data: { activityId: act.id, userId: p.id, status: 'APPROVED' } });
    await api.request('POST', '/recaps', { token: p.token, body: { activityId: act.id, media: [{ url: img(4), kind: 'IMAGE' }] } });
    await api.request('POST', '/recaps', { token: p.token, body: { activityId: act.id, shareToCommunity: false, media: [{ url: img(5), kind: 'IMAGE' }] } });
    assert.equal((await api.request('GET', `/recaps?community=${community.slug}`, { token: outsider.token })).status, 403);
    await prisma.communityMember.create({ data: { communityId: community.id, userId: outsider.id, status: 'ACTIVE' } as never });
    const seen = await api.request('GET', `/recaps?community=${community.slug}`, { token: outsider.token });
    assert.equal(seen.status, 200);
    assert.equal(seen.body.items.length, 1);
  });
});
