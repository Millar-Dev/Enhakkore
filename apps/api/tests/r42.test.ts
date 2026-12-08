import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import sharp from 'sharp';
import { io as connect } from 'socket.io-client';
import { createApp } from '../src/app';
import { attachRealtime } from '../src/realtime/socket';
import { ensureBanners, readBanners, setBannerFetch } from '../src/services/experienceBanners';
import { ACCOUNTS, prisma, startApi, waitFor, type Api } from './helpers';

/** R42: Experiences category photos, message-request actions, realtime inbox, reply/mention notifications. */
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
  return { token: result.body.token as string, id: result.body.user.id as string, username };
}

async function mutual() {
  const a = await member('rqa');
  const b = await member('rqb');
  await api.request('POST', `/social/follows/${b.id}`, { token: a.token });
  await api.request('POST', `/social/follows/${a.id}`, { token: b.token });
  return { a, b };
}

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
});
after(async () => {
  setBannerFetch(null);
  await api.close();
});

describe('R42 Experiences category photos', () => {
  test('only large, landscape, freely licensed photos are stored, credited, and kept on later runs', async () => {
    const jpeg = await sharp({ create: { width: 1800, height: 1000, channels: 3, background: { r: 200, g: 90, b: 40 } } }).jpeg().toBuffer();
    const searched: string[] = [];
    let n = 0;
    setBannerFetch((async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith('https://commons.wikimedia.org/w/api.php')) {
        searched.push(new URL(url).searchParams.get('gsrsearch') ?? '');
        n += 1;
        const page = (id: number, title: string, license: string, width: number, height: number) => ({
          title, index: id,
          imageinfo: [{ url: `https://upload.example/${id}.jpg`, thumburl: `https://upload.example/thumb-${n}-${id}.jpg`, width, height, descriptionurl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(title)}`, extmetadata: { LicenseShortName: { value: license }, Artist: { value: '<a href="x">Jane Photographer</a>' } } }],
        });
        return new Response(JSON.stringify({ query: { pages: {
          1: page(1, `File:Not free ${n}.jpg`, 'All rights reserved', 3000, 2000),
          2: page(2, `File:Too small ${n}.jpg`, 'CC BY-SA 4.0', 800, 500),
          3: page(3, `File:Portrait ${n}.jpg`, 'CC BY 4.0', 2000, 3000),
          4: page(4, `File:Restaurant logo ${n}.jpg`, 'CC0', 3000, 2000),
          5: page(5, `File:Good photo ${n}.jpg`, 'CC BY-SA 4.0', 4000, 2600),
        } } }), { headers: { 'content-type': 'application/json' } });
      }
      return new Response(new Uint8Array(jpeg), { headers: { 'content-type': 'image/jpeg' } });
    }) as typeof fetch);

    await prisma.platformSetting.deleteMany({ where: { key: 'experiences.banners.v1' } });
    const first = await ensureBanners();
    assert.deepEqual(first.stored.sort(), ['ATTRACTIONS', 'FOOD', 'STAYS', 'VENUES']);
    const set = await readBanners();
    for (const key of ['FOOD', 'STAYS', 'VENUES', 'ATTRACTIONS'] as const) {
      const photo = set[key]!;
      assert.match(photo.file, /^File:Good photo/);
      assert.equal(photo.license, 'CC BY-SA 4.0');
      assert.equal(photo.credit, 'Photo: Jane Photographer, CC BY-SA 4.0, via Wikimedia Commons');
      assert.match(photo.url, /\/uploads\/enhakkore\/experience-banners\/[a-z]+-[a-z0-9]+\.webp$/);
      const stored = await prisma.storedFile.findFirst({ where: { key: `public/${photo.url.split('/uploads/')[1]}` } });
      assert.ok(stored, `stored file for ${key}`);
    }
    // Four categories, four different photos.
    assert.equal(new Set(Object.values(set).filter((v) => typeof v === 'object' && v && 'file' in v).map((v) => (v as { file: string }).file)).size, 4);

    // A later deploy changes nothing.
    const before = searched.length;
    const again = await ensureBanners();
    assert.deepEqual(again.stored, []);
    assert.equal(searched.length, before);

    // Staff can swap one; the old photo is not chosen again.
    const old = set.FOOD!.file;
    const swapped = await api.request('POST', '/cc/experience-banners/FOOD/next', { token: admin });
    assert.equal(swapped.status, 200, JSON.stringify(swapped.body));
    const now = await readBanners();
    assert.notEqual(now.FOOD!.file, old);
    assert.deepEqual(now.skipped?.FOOD, [old]);
  });

  test('banner management is staff only, and the showcase carries the photo with its credit', async () => {
    const someone = await member('xpv');
    assert.equal((await api.request('GET', '/cc/experience-banners', { token: someone.token })).status, 403);
    const listed = await api.request('GET', '/cc/experience-banners', { token: admin });
    assert.equal(listed.status, 200);
    const show = await api.request('GET', '/public/xp/showcase');
    assert.equal(show.status, 200);
    const food = (show.body.banners as { key: string; stock: { url: string; credit: string; source: string } | null }[]).find((b) => b.key === 'FOOD');
    assert.ok(food?.stock?.url.endsWith('.webp'));
    assert.match(food!.stock!.credit, /via Wikimedia Commons/);
    assert.match(food!.stock!.source, /^https:\/\/commons\.wikimedia\.org\//);
  });
});

describe('R42 message requests', () => {
  async function pending() {
    const { a, b } = await mutual();
    const started = await api.request('POST', '/messages/start', { token: a.token, body: { userId: b.id } });
    assert.ok(started.body.id);
    const sent = await api.request('POST', `/messages/${started.body.id}/messages`, { token: a.token, body: { kind: 'TEXT', body: 'Hello there' } });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const box = await api.request('GET', '/messages?box=requests', { token: b.token });
    const row = box.body.items.find((i: { id: string }) => i.id === started.body.id);
    assert.ok(row, 'the request waits in Requests');
    assert.equal(row.member.username, a.username);
    return { a, b, id: started.body.id as string };
  }

  test('accept moves the chat to Personal', async () => {
    const { b, id } = await pending();
    assert.equal((await api.request('POST', `/messages/${id}/respond`, { token: b.token, body: { accept: true } })).status, 200);
    const all = await api.request('GET', '/messages?box=all', { token: b.token });
    assert.ok(all.body.items.some((i: { id: string }) => i.id === id));
    const reqs = await api.request('GET', '/messages?box=requests', { token: b.token });
    assert.ok(!reqs.body.items.some((i: { id: string }) => i.id === id));
  });

  test('delete removes the request without telling the sender', async () => {
    const { a, b, id } = await pending();
    assert.equal((await api.request('POST', `/messages/${id}/respond`, { token: b.token, body: { accept: false } })).status, 200);
    const reqs = await api.request('GET', '/messages?box=requests', { token: b.token });
    assert.ok(!reqs.body.items.some((i: { id: string }) => i.id === id));
    const told = await prisma.notification.count({ where: { userId: a.id, dedupeKey: `dm-accepted:${id}` } });
    assert.equal(told, 0);
  });

  test('block stops the sender messaging; report reaches the safety team', async () => {
    const { a, b, id } = await pending();
    const reported = await api.request('POST', `/messages/${id}/report`, { token: b.token, body: { reason: 'Unwanted message request', block: false } });
    assert.equal(reported.status, 201);
    assert.equal(await prisma.report.count({ where: { reporterId: b.id, targetId: id } }), 1);
    assert.equal((await api.request('POST', '/community/blocks', { token: b.token, body: { userId: a.id } })).status, 201);
    const blocked = await api.request('POST', `/messages/${id}/messages`, { token: a.token, body: { kind: 'TEXT', body: 'Hello again' } });
    assert.ok(blocked.status === 403 || blocked.status === 404, `blocked sender got ${blocked.status}`);
  });
});

describe('R42 realtime inbox', () => {
  test('a new message tells every member device once, flagged mine for the author', async () => {
    const { a, b } = await mutual();
    const started = await api.request('POST', '/messages/start', { token: a.token, body: { userId: b.id } });
    const id = started.body.id as string;
    await api.request('POST', `/messages/${id}/respond`, { token: b.token, body: { accept: true } });

    const server = http.createServer(createApp());
    attachRealtime(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    const heardB: { conversationId: string; mine: boolean }[] = [];
    const heardA: { conversationId: string; mine: boolean }[] = [];
    const sb = connect(base, { path: '/realtime', auth: { token: b.token }, transports: ['websocket'] });
    const sa = connect(base, { path: '/realtime', auth: { token: a.token }, transports: ['websocket'] });
    try {
      sb.on('inbox:changed', (e) => heardB.push(e));
      sa.on('inbox:changed', (e) => heardA.push(e));
      await waitFor(() => (sb.connected && sa.connected ? true : undefined), 5000);
      const sent = await fetch(`${base}/api/messages/${id}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${a.token}` }, body: JSON.stringify({ kind: 'TEXT', body: 'Live hello', clientId: `c${stamp}live01abcdef` }) });
      assert.equal(sent.status, 201);
      await waitFor(() => (heardB.length && heardA.length ? true : undefined), 5000);
      assert.deepEqual(heardB, [{ conversationId: id, mine: false }]);
      assert.deepEqual(heardA, [{ conversationId: id, mine: true }]);
      // The same clientId again (a retry) stores nothing new.
      await fetch(`${base}/api/messages/${id}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${a.token}` }, body: JSON.stringify({ kind: 'TEXT', body: 'Live hello', clientId: `c${stamp}live01abcdef` }) });
      assert.equal(await prisma.message.count({ where: { conversationId: id, clientId: `c${stamp}live01abcdef` } }), 1);
    } finally {
      sa.disconnect();
      sb.disconnect();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('R42 group chat replies and mentions', () => {
  test('a reply or @mention notifies that person; muted members and people who blocked the sender hear nothing', async () => {
    const owner = await member('gco');
    const named = await member('gcn');
    const muted = await member('gcm');
    const blocker = await member('gcb');
    const created = await api.request('POST', '/community/groups', { token: owner.token, body: { kind: 'COMMUNITY', name: `Mentions ${stamp}`, description: 'A friendly group for people who like the same things.', country: 'Tanzania', city: 'Dar es Salaam', contactName: 'Owner Person', contactPhone: '+255700000999' } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const g = await prisma.community.findUniqueOrThrow({ where: { slug: created.body.slug } });
    const opened = await api.request('POST', '/experience-chats/open', { token: owner.token, body: { subjectType: 'COMMUNITY', subjectId: g.id } });
    const chatId = opened.body.id as string;
    assert.ok(chatId);
    for (const m of [named, muted, blocker]) await prisma.conversationMember.create({ data: { conversationId: chatId, userId: m.id } });
    await prisma.conversationMember.updateMany({ where: { conversationId: chatId, userId: muted.id }, data: { muted: true } });
    assert.equal((await api.request('POST', '/community/blocks', { token: blocker.token, body: { userId: owner.id } })).status, 201);
    const sent = await api.request('POST', `/experience-chats/${chatId}/messages`, { token: owner.token, body: { body: `Hi @${named.username} and @${muted.username} and @${blocker.username}` } });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const deadline = Date.now() + 3000;
    let notes: { userId: string; title: string }[] = [];
    while (Date.now() < deadline) {
      notes = await prisma.notification.findMany({ where: { userId: { in: [named.id, muted.id, blocker.id] }, link: `/account/chats/${chatId}` }, select: { userId: true, title: true } });
      if (notes.some((n) => n.userId === named.id)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(notes.some((n) => n.userId === named.id && /mentioned you/.test(n.title)), JSON.stringify(notes));
    assert.ok(!notes.some((n) => n.userId === muted.id));
    assert.ok(!notes.some((n) => n.userId === blocker.id));
  });
});
