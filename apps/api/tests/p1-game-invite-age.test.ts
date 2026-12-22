import assert from 'node:assert/strict';
import { after, before, describe, mock, test } from 'node:test';
import { ACCOUNTS, prisma } from './helpers';
import { dobFor, harness, type Harness, type Member } from './p1-child-helpers';

/**
 * Follow-up to A2-3: gaming invitation chats (GAME_INVITE) are small private chats, so after a
 * change of age category they follow the private-interaction rule live, on every access (REST and the
 * live channel), exactly like Match Finder chats.
 *
 * Before: leaveCrossCategoryChats marked the seat left, but the next REST read re-admitted the host
 * (the requester counts as "organiser", which skipped the category check) and cleared leftAt, after
 * which the live channel let them back in too. A host whose 16th birthday arrived (no correction, so no
 * seat change at all) kept posting to under-16 guests.
 *
 * Now: a participant (host or guest) is admitted only while they may privately interact with every
 * other live participant of the chat, and guests only while they are in the host's category.
 */
let h: Harness;
let admin = '';

/** A UTC calendar date of birth `years` ago, shifted by `days`. */
function dobYearsAgo(years: number, days = 0, now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear() - years, now.getUTCMonth(), now.getUTCDate() + days));
}

/** An open gaming invitation by `host`, accepted by `guests`, with its temporary chat (as POST /gaming/invites + accept make it). */
async function inviteChat(host: Member, guests: Member[]) {
  const invite = await prisma.gameInvite.create({
    data: { kind: 'FRIENDS', requesterId: host.id, game: 'eFootball', platform: 'PlayStation', slotsNeeded: guests.length + 1, slotsRemaining: 1, expiresAt: new Date(Date.now() + 3 * 86_400_000), status: 'OPEN' },
  });
  const chat = await prisma.conversation.create({
    data: {
      kind: 'GAMING',
      subjectType: 'GAME_INVITE',
      subjectId: invite.id,
      title: `eFootball · ${host.name}`,
      expiresAt: new Date(Date.now() + 3 * 86_400_000),
      members: { create: [{ userId: host.id, role: 'ORGANIZER' }, ...guests.map((g) => ({ userId: g.id }))] },
    },
  });
  await prisma.gameInvite.update({ where: { id: invite.id }, data: { conversationId: chat.id } });
  for (const g of guests) await prisma.gameInviteResponse.create({ data: { inviteId: invite.id, userId: g.id, status: 'ACCEPTED' } });
  return { invite, chat: chat.id };
}

const get = (token: string, chat: string) => h.api.request('GET', `/experience-chats/${chat}`, { token });
const post = (token: string, chat: string, body: string) => h.api.request('POST', `/experience-chats/${chat}/messages`, { token, body: { body } });

async function correct(member: Member, age: number) {
  const req = await h.api.request('POST', '/me/date-of-birth/correction', { token: member.token, body: { dateOfBirth: dobFor(age), reason: 'I typed the wrong year when I signed up.' } });
  assert.equal(req.status, 201, JSON.stringify(req.body));
  const ok = await h.api.request('POST', `/cc/age-reviews/${req.body.id}/approve`, { token: admin, body: { note: 'checked' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
}

async function assertShutOut(p: Member, chat: string, label: string) {
  const view = await get(p.token, chat);
  assert.equal(view.status, 200, `${label}: ${JSON.stringify(view.body)}`);
  assert.ok(view.body.historyUntil, `${label}: history only`);
  assert.equal(view.body.canPost, false, `${label}: cannot post`);
  const sent = await post(p.token, chat, 'still here?');
  assert.equal(sent.status, 403, `${label}: ${JSON.stringify(sent.body)}`);
  const seat = await prisma.conversationMember.findFirstOrThrow({ where: { conversationId: chat, userId: p.id } });
  assert.ok(seat.leftAt, `${label}: reading the chat did not re-open the seat`);
  const s = await h.open(p.token);
  assert.equal((await h.join(s.s, chat)).ok, false, `${label}: the live channel refuses to join`);
  s.s.close();
}

before(async () => {
  h = await harness('gi');
  admin = await h.api.login(ACCOUNTS.admin);
});
after(async () => {
  mock.timers.reset();
  await h.close();
});

describe('GAME_INVITE chat after an approved date-of-birth correction', () => {
  test('the HOST corrected to under-16: not re-admitted by REST or the live channel; adult guests lose live access; staff still moderate', async () => {
    const host = await h.member('gih', 30);
    const b = await h.member('gib', 30);
    const c = await h.member('gic', 31);
    const { chat } = await inviteChat(host, [b, c]);
    assert.equal((await post(host.token, chat, 'before')).status, 201);

    await correct(host, 14);
    assert.ok((await prisma.conversationMember.findFirstOrThrow({ where: { conversationId: chat, userId: host.id } })).leftAt, 'leaveCrossCategoryChats marked the seat left');

    await assertShutOut(host, chat, 'host (now under 16)');
    for (const g of [b, c]) {
      const sent = await post(g.token, chat, 'hello?');
      assert.equal(sent.status, 403, `adult guest ${g.username} can no longer post to the under-16 host's chat`);
      const s = await h.open(g.token);
      assert.equal((await h.join(s.s, chat)).ok, false, `adult guest ${g.username} cannot join live`);
      s.s.close();
    }
    const staff = await get(admin, chat);
    assert.equal(staff.status, 200, 'staff keep moderation access');
  });

  test('a GUEST corrected to under-16: not re-admitted (REST and live); the host and the other guest keep their chat', async () => {
    const host = await h.member('gih', 30);
    const b = await h.member('gib', 30);
    const c = await h.member('gic', 31);
    const { chat } = await inviteChat(host, [b, c]);
    assert.equal((await post(b.token, chat, 'before')).status, 201);

    await correct(b, 14);
    assert.ok((await prisma.conversationMember.findFirstOrThrow({ where: { conversationId: chat, userId: b.id } })).leftAt);
    await assertShutOut(b, chat, 'guest (now under 16)');

    for (const p of [host, c]) {
      const view = await get(p.token, chat);
      assert.equal(view.body.canPost, true, `${p.username} keeps the chat`);
      assert.equal(view.body.historyUntil, null);
      assert.equal((await post(p.token, chat, 'game on')).status, 201);
      const s = await h.open(p.token);
      assert.deepEqual(await h.join(s.s, chat), { ok: true });
      s.s.close();
    }
  });

  test('an under-16 GUEST corrected to 16+: not re-admitted into the under-16 host chat', async () => {
    const host = await h.member('gih', 14);
    const b = await h.member('gib', 15);
    const { chat } = await inviteChat(host, [b]);
    await correct(b, 30);
    await assertShutOut(b, chat, 'guest (now 16+)');
    assert.equal((await post(host.token, chat, 'anyone?')).status, 201, 'the under-16 host, alone with no one across, keeps the chat');
  });
});

describe('GAME_INVITE chat after a natural 16th birthday (no correction, no seat change)', () => {
  test('the host turning 16 with an under-16 guest: neither can post, neither joins live, reading does not re-open', async () => {
    const host = await h.member('gih', 15);
    const b = await h.member('gib', 14);
    await prisma.user.update({ where: { id: host.id }, data: { dateOfBirth: dobYearsAgo(16, 1) } });
    const { chat } = await inviteChat(host, [b]);
    assert.equal((await post(host.token, chat, 'still 15')).status, 201, 'the day before, the chat works');
    assert.equal((await get(b.token, chat)).body.canPost, true);
    // The clock reaches the birthday; nothing is written anywhere (the chat itself is still open).
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 86_400_000 });
    try {
      await assertShutOut(host, chat, 'host (now 16)');
      await assertShutOut(b, chat, 'under-16 guest');
    } finally {
      mock.timers.reset();
    }
  });

  test('a GUEST turning 16 in an under-16 invitation: that guest is out; the host and the other guest carry on', async () => {
    const host = await h.member('gih', 14);
    const b = await h.member('gib', 15);
    const c = await h.member('gic', 13);
    await prisma.user.update({ where: { id: b.id }, data: { dateOfBirth: dobYearsAgo(16, 1) } });
    const { chat } = await inviteChat(host, [b, c]);
    assert.equal((await post(b.token, chat, 'still 15')).status, 201);
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 86_400_000 });
    try {
      await assertShutOut(b, chat, 'guest (now 16)');
      for (const p of [host, c]) {
        const view = await get(p.token, chat);
        assert.equal(view.body.canPost, true, `${p.username} keeps the chat`);
        assert.equal((await post(p.token, chat, 'game on')).status, 201);
      }
    } finally {
      mock.timers.reset();
    }
  });
});

describe('GAME_INVITE legitimate use', () => {
  test('same-category invitations work (REST and live), for under-16s and for 16+', async () => {
    for (const ages of [[14, 15, 13], [17, 30, 45]]) {
      const host = await h.member('gil', ages[0]!);
      const b = await h.member('gim', ages[1]!);
      const c = await h.member('gin', ages[2]!);
      const { chat } = await inviteChat(host, [b, c]);
      for (const p of [host, b, c]) {
        const view = await get(p.token, chat);
        assert.equal(view.status, 200, JSON.stringify(view.body));
        assert.equal(view.body.canPost, true);
        assert.equal((await post(p.token, chat, 'ready')).status, 201);
        const s = await h.open(p.token);
        assert.deepEqual(await h.join(s.s, chat), { ok: true });
        s.s.close();
      }
    }
  });

  test('accepting across categories is still refused by the invitation itself', async () => {
    const host = await h.member('gio', 30);
    const kid = await h.member('gip', 14);
    const { invite } = await inviteChat(host, []);
    await prisma.gameInviteRecipient.create({ data: { inviteId: invite.id, userId: kid.id } });
    const r = await h.api.request('POST', `/gaming/invites/${invite.id}/accept`, { token: kid.token, body: {} });
    assert.equal(r.status, 403, JSON.stringify(r.body));
  });
});
