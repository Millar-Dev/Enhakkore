import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { io as connect, type Socket } from 'socket.io-client';
import { createApp } from '../src/app';
import { sha256 } from '../src/lib/crypto';
import { hashPassword } from '../src/lib/passwords';
import { attachRealtime, broadcastMessage } from '../src/realtime/socket';
import { releaseBooking } from '../src/services/bookings';
import { recordFilterCatch } from '../src/services/safety';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * Independent retest of audit H-2 (private / approval / paid community bypass) and
 * M-2 (removed members keep the live chat channel). Attack-style: every way found
 * of becoming ACTIVE without approval, and every removal path against a live socket.
 */
let api: Api;
let admin = '';
let server: http.Server;
let base = '';
const stamp = Date.now().toString(36).slice(-6);
const sockets: Socket[] = [];
const req = (method: string, path: string, token?: string, body?: unknown) => api.request(method, path, { token, body });
const groupBody = (name: string) => ({ name, summary: 'A group made by a retest.', coverImage: '/media/gaming/gaming-hero.jpg', logoUrl: '/brand/refined/enhakkore-icon-192.png' });
const JOIN_PATHS = (slug: string) => [`/community/xp/communities/${slug}/join`, `/community/communities/${slug}/join`, `/community/groups/${slug}/join`];

let n = 0;
async function community(accessType: string, extra: Record<string, unknown> = {}) {
  n += 1;
  return prisma.community.create({ data: { slug: `zzr-${accessType.toLowerCase()}-${stamp}-${n}`, name: `ZZR ${accessType} ${stamp} ${n}`, kind: 'COMMUNITY', status: 'PUBLISHED', accessType, chatEnabled: true, ...extra } });
}
async function subGroup(parentId: string, accessType = 'FREE', extra: Record<string, unknown> = {}) {
  n += 1;
  return prisma.community.create({ data: { slug: `zzr-sub-${stamp}-${n}`, name: `ZZR sub ${stamp} ${n}`, kind: 'GROUP', parentId, status: 'PUBLISHED', accessType, chatEnabled: true, ...extra } });
}
const membership = (communityId: string, userId: string) => prisma.communityMember.findUnique({ where: { communityId_userId: { communityId, userId } } });
async function person(prefix: string) {
  const m = await api.register(prefix);
  const username = `${prefix}${stamp}${++n}`.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20);
  await prisma.user.update({ where: { id: m.id }, data: { username } });
  return { ...m, username };
}
async function invite(communityId: string, createdById: string, extra: Record<string, unknown> = {}) {
  const token = `zzr-invite-${stamp}-${++n}-${Math.random().toString(36).slice(2)}`;
  await prisma.communityInvite.create({ data: { communityId, createdById, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 86_400_000), ...extra } });
  return token;
}
async function communityChat(communityId: string) {
  const subject = { subjectType: 'COMMUNITY', subjectId: communityId };
  return (await prisma.conversation.findUnique({ where: { subjectType_subjectId: subject } })) ?? prisma.conversation.create({ data: { ...subject, title: 'zzr', kind: 'GROUP' } });
}

/* ------------------------------- socket helpers ------------------------------ */
function open(token: string) {
  const s = connect(base, { path: '/realtime', auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(s);
  const events: { name: string; payload: any }[] = [];
  s.onAny((name: string, payload: unknown) => events.push({ name, payload }));
  const ready = new Promise<string>((resolve) => {
    const t = setTimeout(() => resolve('timeout'), 5000);
    s.once('connect', () => { clearTimeout(t); resolve('connected'); });
    s.once('connect_error', (e) => { clearTimeout(t); resolve(`error:${e.message}`); });
  });
  return { s, events, ready };
}
function ackOf(s: Socket, event: string, payload: unknown) {
  return new Promise<{ ok: boolean; error?: string }>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no ack for ${event}`)), 3000);
    s.emit(event, payload, (r: { ok: boolean; error?: string }) => { clearTimeout(t); resolve(r); });
  });
}
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
function fakeMessage(body: string): any {
  return { id: `zzr-${Math.random()}`, body, kind: 'TEXT', createdAt: new Date().toISOString(), author: null };
}
/** Did this socket receive a broadcast for `conversationId` with this body? */
const heard = (events: { name: string; payload: any }[], conversationId: string, body: string) =>
  events.some((e) => e.name === 'message:new' && e.payload?.conversationId === conversationId && e.payload?.message?.body === body);

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
  server = http.createServer(createApp());
  attachRealtime(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  for (const s of sockets) s.close();
  await new Promise((r) => server.close(r));
  await api.close();
});

/* ==================================== H-2 ==================================== */

describe('H-2 retest: sub-groups never open a closed parent', () => {
  for (const accessType of ['PRIVATE', 'APPROVAL', 'PAID']) {
    for (const subAccess of ['FREE', 'APPROVAL', 'PRIVATE']) {
      test(`${accessType} parent / ${subAccess} sub-group: create, join on every path (with sub invite+password) grants nothing`, async () => {
        const parent = await community(accessType, { passwordHash: await hashPassword('parent-pass-1') });
        const g = await subGroup(parent.id, subAccess, { passwordHash: await hashPassword('sub-pass-1') });
        const insider = await person('zzrin');
        await prisma.communityMember.create({ data: { communityId: parent.id, userId: insider.id, status: 'ACTIVE' } });
        const m = await person('zzratk');
        const create = await req('POST', `/community/xp/communities/${parent.slug}/groups`, m.token, groupBody(`Atk ${accessType}${subAccess} ${stamp}${n}`));
        assert.equal(create.status, 403, JSON.stringify(create.body));
        for (const path of JOIN_PATHS(g.slug)) {
          const r = await req('POST', path, m.token, { password: 'sub-pass-1', invite: await invite(g.id, insider.id) });
          assert.equal(r.status, 403, `${path}: ${JSON.stringify(r.body)}`);
        }
        assert.equal(await membership(parent.id, m.id), null, 'no parent row');
        assert.equal(await membership(g.id, m.id), null, 'no sub-group row');
      });
    }
  }

  for (const status of ['PENDING', 'DECLINED', 'REMOVED', 'BANNED', 'LEFT']) {
    test(`a ${status} row in a PRIVATE parent stays as it is on every path`, async () => {
      const parent = await community('PRIVATE');
      const g = await subGroup(parent.id, 'FREE');
      const m = await person('zzrst');
      await prisma.communityMember.create({ data: { communityId: parent.id, userId: m.id, status, message: status === 'REMOVED' ? 'REMOVED' : null } });
      assert.equal((await req('POST', `/community/xp/communities/${parent.slug}/groups`, m.token, groupBody(`St ${status} ${stamp}${n}`))).status, 403);
      for (const path of [...JOIN_PATHS(g.slug), ...JOIN_PATHS(parent.slug)]) {
        const r = await req('POST', path, m.token, {});
        assert.ok(r.status === 403 || r.status === 400, `${path}: ${r.status} ${JSON.stringify(r.body)}`);
      }
      assert.equal((await membership(parent.id, m.id))?.status, status);
      assert.equal(await membership(g.id, m.id), null);
    });
  }

  test('FREE parent: legacy DECLINED+REMOVED marker and REMOVED rows are not reactivated by group create/join', async () => {
    const parent = await community('FREE');
    const g = await subGroup(parent.id, 'FREE');
    for (const row of [{ status: 'DECLINED', message: 'REMOVED' }, { status: 'REMOVED', message: 'REMOVED' }, { status: 'DECLINED', message: null }, { status: 'BANNED', message: null }]) {
      const m = await person('zzrfr');
      await prisma.communityMember.create({ data: { communityId: parent.id, userId: m.id, ...row } });
      assert.equal((await req('POST', `/community/xp/communities/${parent.slug}/groups`, m.token, groupBody(`Fr ${stamp}${n}`))).status, 403);
      for (const path of JOIN_PATHS(g.slug)) assert.equal((await req('POST', path, m.token, {})).status, 403, path);
      assert.equal((await membership(parent.id, m.id))?.status, row.status);
    }
  });

  test('PAID community: no join route makes anyone ACTIVE', async () => {
    const c = await community('PAID');
    const m = await person('zzrpaid');
    const a = await req('POST', `/community/xp/communities/${c.slug}/join`, m.token, {});
    assert.equal(a.body.status, 'PENDING', JSON.stringify(a.body));
    const b = await req('POST', `/community/groups/${c.slug}/join`, m.token, {});
    assert.ok(b.status === 400 || b.body.status === 'PENDING', JSON.stringify(b.body));
    const cc = await req('POST', `/community/communities/${c.slug}/join`, m.token, {});
    assert.notEqual(cc.body.status, 'ACTIVE');
    assert.equal((await membership(c.id, m.id))?.status, 'PENDING');
  });

  test('APPROVAL: pending -> leave -> rejoin is PENDING again; declined -> leave -> still declined', async () => {
    const c = await community('APPROVAL');
    const m = await person('zzrapp');
    assert.equal((await req('POST', `/community/xp/communities/${c.slug}/join`, m.token)).body.status, 'PENDING');
    await req('POST', `/community/xp/communities/${c.slug}/leave`, m.token);
    for (const path of JOIN_PATHS(c.slug)) {
      const r = await req('POST', path, m.token, {});
      assert.notEqual(r.body?.status, 'ACTIVE', `${path}: ${JSON.stringify(r.body)}`);
    }
    assert.equal((await membership(c.id, m.id))?.status, 'PENDING');
    await prisma.communityMember.update({ where: { communityId_userId: { communityId: c.id, userId: m.id } }, data: { status: 'DECLINED' } });
    await req('POST', `/community/xp/communities/${c.slug}/leave`, m.token);
    await req('POST', `/community/communities/${c.slug}/leave`, m.token);
    for (const path of JOIN_PATHS(c.slug)) assert.equal((await req('POST', path, m.token, {})).status, 403, path);
    assert.equal((await membership(c.id, m.id))?.status, 'DECLINED');
  });
});

describe('H-2 retest: admin add by sub-group roles', () => {
  test('sub-group ADMIN (not a parent admin) cannot pull outsiders, pending, declined or removed parent members in', async () => {
    const parent = await community('PRIVATE');
    const g = await subGroup(parent.id, 'FREE');
    const gadmin = await person('zzrgad');
    await prisma.communityMember.createMany({ data: [{ communityId: parent.id, userId: gadmin.id, status: 'ACTIVE' }, { communityId: g.id, userId: gadmin.id, status: 'ACTIVE', role: 'ADMIN' }] });
    for (const status of [null, 'PENDING', 'DECLINED', 'REMOVED', 'LEFT']) {
      const t = await person('zzrtgt');
      if (status) await prisma.communityMember.create({ data: { communityId: parent.id, userId: t.id, status, message: status === 'REMOVED' ? 'REMOVED' : null } });
      const r = await req('POST', `/community/xp/communities/${g.slug}/add`, gadmin.token, { username: t.username });
      assert.equal(r.status, 403, `${status}: ${JSON.stringify(r.body)}`);
      assert.equal((await membership(parent.id, t.id))?.status ?? null, status);
      assert.equal(await membership(g.id, t.id), null);
    }
  });

  test('FREE parent: a sub-group admin cannot re-add someone removed from the parent', async () => {
    const parent = await community('FREE');
    const g = await subGroup(parent.id, 'FREE');
    const gadmin = await person('zzrgaf');
    const t = await person('zzrtgf');
    await prisma.communityMember.createMany({ data: [{ communityId: parent.id, userId: gadmin.id, status: 'ACTIVE' }, { communityId: g.id, userId: gadmin.id, status: 'ACTIVE', role: 'ADMIN' }, { communityId: parent.id, userId: t.id, status: 'REMOVED', message: 'REMOVED' }] });
    const r = await req('POST', `/community/xp/communities/${g.slug}/add`, gadmin.token, { username: t.username });
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal((await membership(parent.id, t.id))?.status, 'REMOVED');
  });

  test('a sub-group MODERATOR cannot re-add someone removed from the sub-group', async () => {
    const parent = await community('FREE');
    const g = await subGroup(parent.id, 'FREE');
    const mod = await person('zzrmod');
    const t = await person('zzrtm');
    await prisma.communityMember.createMany({ data: [{ communityId: parent.id, userId: mod.id, status: 'ACTIVE' }, { communityId: g.id, userId: mod.id, status: 'ACTIVE', role: 'MODERATOR' }, { communityId: parent.id, userId: t.id, status: 'ACTIVE' }, { communityId: g.id, userId: t.id, status: 'REMOVED', message: 'REMOVED' }] });
    const r = await req('POST', `/community/xp/communities/${g.slug}/add`, mod.token, { username: t.username });
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal((await membership(g.id, t.id))?.status, 'REMOVED');
  });

  test('a parent ADMIN whom staff DECLINED (role kept) can no longer manage the parent\'s sub-groups', async () => {
    const parent = await community('PRIVATE');
    const g = await subGroup(parent.id, 'FREE');
    const exAdmin = await person('zzrexa');
    const victim = await person('zzrvic');
    await prisma.communityMember.createMany({ data: [{ communityId: parent.id, userId: exAdmin.id, status: 'ACTIVE', role: 'ADMIN' }, { communityId: parent.id, userId: victim.id, status: 'ACTIVE' }, { communityId: g.id, userId: victim.id, status: 'ACTIVE' }] });
    const decline = await req('POST', `/cc/communities/${parent.id}/members/${exAdmin.id}/role`, admin, { role: 'DECLINE' });
    assert.equal(decline.status, 200, JSON.stringify(decline.body));
    const row = await membership(parent.id, exAdmin.id);
    assert.equal(row?.status, 'DECLINED');
    const r = await req('POST', `/community/xp/communities/${g.slug}/roles`, exAdmin.token, { userId: victim.id, role: 'REMOVE' });
    assert.equal(r.status, 403, `declined ex-admin still manages the sub-group (role on row: ${row?.role}): ${r.status} ${JSON.stringify(r.body)}`);
  });
});

describe('H-2 retest: invitations and passwords', () => {
  test('a maxUses=1 invite raced by 6 people admits exactly one', async () => {
    const c = await community('PRIVATE');
    const owner = await person('zzrown');
    const token = await invite(c.id, owner.id, { maxUses: 1 });
    const people = await Promise.all(Array.from({ length: 6 }, () => person('zzrrace')));
    const results = await Promise.all(people.map((p) => req('POST', `/community/groups/${c.slug}/join`, p.token, { invite: token })));
    const ok = results.filter((r) => r.status === 200 && r.body.status === 'ACTIVE').length;
    assert.equal(ok, 1, JSON.stringify(results.map((r) => r.status)));
    assert.equal(await prisma.communityMember.count({ where: { communityId: c.id, status: 'ACTIVE' } }), 1);
    assert.equal((await prisma.communityInvite.findUniqueOrThrow({ where: { tokenHash: sha256(token) } })).uses, 1);
  });

  test('revoked, expired, used-up and cross-community invites are refused; a removed member burns no use', async () => {
    const c = await community('PRIVATE');
    const other = await community('PRIVATE');
    const owner = await person('zzrown2');
    const m = await person('zzrinv');
    const revoked = await invite(c.id, owner.id, { revokedAt: new Date() });
    const expired = await invite(c.id, owner.id, { expiresAt: new Date(Date.now() - 1000) });
    const usedUp = await invite(c.id, owner.id, { maxUses: 2, uses: 2 });
    const foreign = await invite(other.id, owner.id);
    for (const t of [revoked, expired, usedUp, foreign, 'nonsense', '']) {
      const r = await req('POST', `/community/groups/${c.slug}/join`, m.token, { invite: t });
      assert.equal(r.status, 403, `${t}: ${JSON.stringify(r.body)}`);
    }
    assert.equal(await membership(c.id, m.id), null);
    const removed = await person('zzrinvrem');
    await prisma.communityMember.create({ data: { communityId: c.id, userId: removed.id, status: 'REMOVED', message: 'REMOVED' } });
    const good = await invite(c.id, owner.id, { maxUses: 5 });
    assert.equal((await req('POST', `/community/groups/${c.slug}/join`, removed.token, { invite: good })).status, 403);
    assert.equal((await prisma.communityInvite.findUniqueOrThrow({ where: { tokenHash: sha256(good) } })).uses, 0, 'no use burnt');
    assert.equal((await membership(c.id, removed.id))?.status, 'REMOVED');
  });

  test('passwords: wrong, empty, object and case variants refused; xp/experiences paths ignore passwords', async () => {
    const c = await community('PRIVATE', { passwordHash: await hashPassword('Right-Pass-9') });
    const m = await person('zzrpw');
    for (const password of ['wrong', 'right-pass-9', 'Right-Pass-9 ', '']) {
      const r = await req('POST', `/community/groups/${c.slug}/join`, m.token, { password });
      assert.equal(r.status, 403, `${password}: ${JSON.stringify(r.body)}`);
    }
    const obj = await req('POST', `/community/groups/${c.slug}/join`, m.token, { password: { $ne: '' } });
    assert.ok(obj.status === 400 || obj.status === 422, String(obj.status));
    for (const path of [`/community/xp/communities/${c.slug}/join`, `/community/communities/${c.slug}/join`]) {
      assert.equal((await req('POST', path, m.token, { password: 'Right-Pass-9' })).status, 403, path);
    }
    assert.equal(await membership(c.id, m.id), null);
    const ok = await req('POST', `/community/groups/${c.slug}/join`, m.token, { password: 'Right-Pass-9' });
    assert.equal(ok.body.status, 'ACTIVE', JSON.stringify(ok.body));
  });

  test('a PRIVATE community with no password set cannot be joined with any password', async () => {
    const c = await community('PRIVATE');
    const m = await person('zzrnopw');
    for (const password of ['x', 'null', 'undefined']) assert.equal((await req('POST', `/community/groups/${c.slug}/join`, m.token, { password })).status, 403);
    assert.equal(await membership(c.id, m.id), null);
  });
});

describe('H-2 retest: removals and study groups', () => {
  test('removed from a parent: sub-group rows LEFT, a pending sub-group request cannot be accepted afterwards, nothing rejoins', async () => {
    const parent = await community('FREE');
    const g = await subGroup(parent.id, 'APPROVAL');
    const g2 = await subGroup(parent.id, 'FREE');
    const gadmin = await person('zzrga2');
    const m = await person('zzrrm');
    await prisma.communityMember.createMany({ data: [{ communityId: parent.id, userId: gadmin.id, status: 'ACTIVE' }, { communityId: g.id, userId: gadmin.id, status: 'ACTIVE', role: 'ADMIN' }] });
    assert.equal((await req('POST', `/community/xp/communities/${parent.slug}/join`, m.token)).body.status, 'ACTIVE');
    assert.equal((await req('POST', `/community/groups/${g.slug}/join`, m.token, {})).body.status, 'PENDING');
    assert.equal((await req('POST', `/community/groups/${g2.slug}/join`, m.token, {})).body.status, 'ACTIVE');
    assert.equal((await req('POST', `/community/xp/communities/${parent.slug}/roles`, admin, { userId: m.id, role: 'REMOVE' })).status, 200);
    assert.equal((await membership(parent.id, m.id))?.status, 'REMOVED');
    assert.equal((await membership(g.id, m.id))?.status, 'LEFT');
    assert.equal((await membership(g2.id, m.id))?.status, 'LEFT');
    const accept = await req('POST', `/community/groups/${g.slug}/requests/${m.id}`, gadmin.token, { accept: true });
    assert.equal(accept.status, 409, JSON.stringify(accept.body));
    for (const slug of [g.slug, g2.slug]) for (const path of JOIN_PATHS(slug)) assert.equal((await req('POST', path, m.token, {})).status, 403, path);
    assert.equal((await req('POST', `/community/xp/communities/${g2.slug}/add`, gadmin.token, { username: m.username })).status, 403);
  });

  test('study group: admin cannot approve a REMOVED or DECLINED person back; staff can', async () => {
    const c = await community('APPROVAL', { kind: 'STUDY_GROUP' });
    const a = await person('zzrsga');
    const r1 = await person('zzrsgr');
    const d1 = await person('zzrsgd');
    await prisma.communityMember.createMany({ data: [{ communityId: c.id, userId: a.id, status: 'ACTIVE', role: 'ADMIN' }, { communityId: c.id, userId: r1.id, status: 'REMOVED', message: 'REMOVED' }, { communityId: c.id, userId: d1.id, status: 'DECLINED' }] });
    for (const t of [r1, d1]) {
      const r = await req('POST', `/community/study-groups/${c.slug}/members/${t.id}`, a.token, { action: 'approve' });
      assert.equal(r.status, 409, JSON.stringify(r.body));
      assert.notEqual((await membership(c.id, t.id))?.status, 'ACTIVE');
      for (const path of JOIN_PATHS(c.slug)) assert.equal((await req('POST', path, t.token, {})).status, 403, path);
    }
  });

  test('CommunityMember writes that bypass canJoin are only staff/owner/system paths (static check)', async () => {
    // Guard against a new route quietly upserting ACTIVE again: every ACTIVE write must be in this allow-list.
    const fs = await import('node:fs');
    const path = await import('node:path');
    const files: string[] = [];
    const walk = (d: string) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (p.endsWith('.ts')) files.push(p); } };
    walk(path.resolve(__dirname, '../src'));
    const hits: string[] = [];
    for (const f of files) {
      const lines = fs.readFileSync(f, 'utf8').split('\n');
      lines.forEach((l, i) => { if (/communityMember\.(upsert|create|createMany)\(/.test(l) && /'ACTIVE'/.test(l)) hits.push(`${path.relative(path.resolve(__dirname, '..'), f)}:${i + 1}`); });
    }
    // The staff-only appoint route in xp.ts is found by its content, not a fixed line number.
    const xpLines = fs.readFileSync(path.resolve(__dirname, '../src/routes/xp.ts'), 'utf8').split('\n');
    const appointLine = xpLines.findIndex((l) => /communityMember\.upsert\(/.test(l) && /create: \{ communityId: c\.id, userId: user\.id, role: input\.role, status: 'ACTIVE' \}/.test(l)) + 1;
    assert.ok(appointLine > 0 && xpLines.slice(Math.max(0, appointLine - 12), appointLine).some((l) => /appoint/.test(l)), 'staff appoint route located');
    const allowed = ['src/services/ownerPresence.ts', 'src/services/globalCommunities.ts', `src/routes/xp.ts:${appointLine}`, 'src/services/communityMembership.ts'];
    const unexpected = hits.filter((h) => !allowed.some((a) => h.startsWith(a)));
    assert.deepEqual(unexpected, [], `unexpected ACTIVE writes: ${unexpected.join(', ')}`);
  });
});

/* ==================================== M-2 ==================================== */

describe('M-2 retest: removal paths against a live socket', () => {
  test('community removal (xp roles REMOVE) takes the socket off the room and a reconnect cannot re-join', async () => {
    const c = await community('PRIVATE');
    const m = await person('zzrm2a');
    await prisma.communityMember.create({ data: { communityId: c.id, userId: m.id, status: 'ACTIVE' } });
    const conv = await communityChat(c.id);
    await prisma.conversationMember.create({ data: { conversationId: conv.id, userId: m.id } });
    const live = open(m.token);
    assert.equal(await live.ready, 'connected');
    assert.deepEqual(await ackOf(live.s, 'conversation:join', conv.id), { ok: true });
    assert.equal((await req('POST', `/community/xp/communities/${c.slug}/roles`, admin, { userId: m.id, role: 'REMOVE' })).status, 200);
    await settle();
    broadcastMessage(conv.id, fakeMessage(`after-remove-${stamp}`));
    await settle();
    assert.equal(heard(live.events, conv.id, `after-remove-${stamp}`), false, 'removed member still hears the chat');
    const again = await ackOf(live.s, 'conversation:join', conv.id);
    assert.equal(again.ok, false);
  });

  test('control-centre DECLINE of an ACTIVE private-community member ends their live channel', async () => {
    const c = await community('PRIVATE');
    const m = await person('zzrm2b');
    await prisma.communityMember.create({ data: { communityId: c.id, userId: m.id, status: 'ACTIVE' } });
    const conv = await communityChat(c.id);
    await prisma.conversationMember.create({ data: { conversationId: conv.id, userId: m.id } });
    const decline = await req('POST', `/cc/communities/${c.id}/members/${m.id}/role`, admin, { role: 'DECLINE' });
    assert.equal(decline.status, 200);
    assert.equal((await membership(c.id, m.id))?.status, 'DECLINED');
    // A fresh connection after the decline: the socket only checks the chat row, not the community.
    const live = open(m.token);
    assert.equal(await live.ready, 'connected');
    const j = await ackOf(live.s, 'conversation:join', conv.id);
    broadcastMessage(conv.id, fakeMessage(`after-decline-${stamp}`));
    await settle();
    assert.equal(heard(live.events, conv.id, `after-decline-${stamp}`), false, `declined ex-member joined the live channel (join ack ${JSON.stringify(j)}) and heard a new message`);
  });

  async function tripSetup(prefix: string) {
    const organizerUser = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.organizer } });
    const conv = await prisma.conversation.findFirstOrThrow({ where: { tripDateId: { not: null }, archivedAt: null, departure: { endDate: { gt: new Date() }, trip: { organizer: { userId: organizerUser.id } } } }, include: { departure: true } });
    const m = await person(prefix);
    const booking = await prisma.booking.create({ data: { reference: `ZZR-${stamp}-${++n}`, tripId: conv.departure!.tripId, tripDateId: conv.tripDateId!, userId: m.id, status: 'CONFIRMED', paymentStatus: 'PAID', tripAmount: 1000, totalAmount: 1000 } });
    await prisma.conversationMember.create({ data: { conversationId: conv.id, userId: m.id, role: 'TRAVELER' } });
    const live = open(m.token);
    assert.equal(await live.ready, 'connected');
    assert.deepEqual(await ackOf(live.s, 'conversation:join', conv.id), { ok: true });
    return { conv, m, booking, live };
  }

  test('trip organiser removes a participant: the removed socket stops hearing the trip chat', async () => {
    const { conv, m, live } = await tripSetup('zzrm2c');
    const organizer = await api.login(ACCOUNTS.organizer);
    const r = await req('POST', `/conversations/${conv.id}/members/${m.id}/remove`, organizer, { reason: 'retest removal of a participant' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await prisma.conversationMember.count({ where: { conversationId: conv.id, userId: m.id } }), 0, 'row deleted');
    // The same push the REST message route makes after saving a message.
    // A real message from the organiser through the REST route (which pushes it to the room).
    const body = `trip-after-remove-${stamp}`;
    const post = await req('POST', `/conversations/${conv.id}/messages`, organizer, { body });
    assert.equal(post.status, 201, JSON.stringify(post.body));
    await settle(500);
    assert.equal(live.events.some((e) => e.name === 'message:new' && e.payload?.conversationId === conv.id && JSON.stringify(e.payload).includes(body)), false, 'removed participant still receives live trip messages');
  });

  test('booking cancellation: the cancelled traveller stops hearing the trip chat', async () => {
    const { conv, booking, live } = await tripSetup('zzrm2d');
    await releaseBooking(booking.id, 'retest cancellation', 'CANCELLED');
    assert.equal(await prisma.conversationMember.count({ where: { conversationId: conv.id, userId: booking.userId } }), 0, 'row deleted');
    const body = `trip-after-cancel-${stamp}`;
    broadcastMessage(conv.id, fakeMessage(body));
    await settle(500);
    assert.equal(heard(live.events, conv.id, body), false, 'cancelled traveller still receives live trip messages');
  });

  // Owner decision (final closure): the safety filter removes nobody. Three catches leave the member in the
  // chat and on its live channel; removing someone is a moderator's decision (covered by the removal tests).
  test('three safety-filter catches in a non-community (activity) chat remove nobody: the member still hears the chat', async () => {
    const m = await person('zzrm2e');
    // A real activity with an approved place: conversation:join now re-checks the activity itself, not only the chat row.
    const host = await person('zzrm2eh');
    const activity = await prisma.activity.create({ data: { slug: `zzr-act-${stamp}-${++n}`, title: 'zzr activity', description: 'A retest activity.', organiserName: 'Host', organiserUserId: host.id, status: 'PUBLISHED', chatEnabled: true, startsAt: new Date(Date.now() + 3 * 86_400_000) } });
    await prisma.activityParticipant.create({ data: { activityId: activity.id, userId: m.id, status: 'APPROVED' } });
    const conv = await prisma.conversation.create({ data: { subjectType: 'ACTIVITY', subjectId: activity.id, title: 'zzr activity', kind: 'GROUP' } });
    await prisma.conversationMember.create({ data: { conversationId: conv.id, userId: m.id } });
    const live = open(m.token);
    assert.equal(await live.ready, 'connected');
    assert.deepEqual(await ackOf(live.s, 'conversation:join', conv.id), { ok: true });
    for (let i = 0; i < 3; i++) await recordFilterCatch({ userId: m.id, conversationId: conv.id, reason: 'retest' });
    const row = await prisma.conversationMember.findUniqueOrThrow({ where: { conversationId_userId: { conversationId: conv.id, userId: m.id } } });
    assert.ok(!row.bannedAt && !row.leftAt, 'still a member in the database');
    broadcastMessage(conv.id, fakeMessage(`after-strike-${stamp}`));
    await settle();
    assert.equal(heard(live.events, conv.id, `after-strike-${stamp}`), true, 'still hears the chat live');
  });

  test('three safety-filter catches in a community chat remove nobody: still a member, still hears the chat', async () => {
    const c = await community('FREE');
    const m = await person('zzrm2f');
    await prisma.communityMember.create({ data: { communityId: c.id, userId: m.id, status: 'ACTIVE' } });
    const conv = await communityChat(c.id);
    await prisma.conversationMember.create({ data: { conversationId: conv.id, userId: m.id } });
    const live = open(m.token);
    assert.equal(await live.ready, 'connected');
    assert.deepEqual(await ackOf(live.s, 'conversation:join', conv.id), { ok: true });
    for (let i = 0; i < 3; i++) await recordFilterCatch({ userId: m.id, conversationId: conv.id, reason: 'retest' });
    assert.equal((await membership(c.id, m.id))?.status, 'ACTIVE');
    broadcastMessage(conv.id, fakeMessage(`after-cstrike-${stamp}`));
    await settle();
    assert.equal(heard(live.events, conv.id, `after-cstrike-${stamp}`), true);
  });
});
