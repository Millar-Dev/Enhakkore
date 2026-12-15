import assert from 'node:assert/strict';
import { after, before, describe, mock, test } from 'node:test';
import { ACCOUNTS, prisma } from './helpers';
import { dobFor, harness, type Harness, type Member } from './p1-child-helpers';

/**
 * P1 / A2-3: 1:1 Match Finder chats (GAME_MATCH, kind PLAYER) check the age rule live, every time:
 * the viewer is a player, the match is open, and mayPrivatelyInteract(home, away) holds now, from the
 * current dates of birth and today's date. An approved correction or a natural 16th birthday takes effect
 * at once: the chat becomes history up to that moment (REST read keeps history, posting is refused), the
 * seat is not re-opened by reading it, and the live channel refuses to join. Accepting and creating a
 * challenge re-check the rule. Same-category players and guild matches are unaffected.
 */
let h: Harness;
let admin = '';
let gameId = '';

/** A UTC calendar date of birth `years` ago, shifted by `days`. */
function dobYearsAgo(years: number, days = 0, now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear() - years, now.getUTCMonth(), now.getUTCDate() + days));
}

async function playerMatch(home: Member, away: Member, status = 'ACCEPTED') {
  const match = await prisma.gameMatch.create({ data: { kind: 'PLAYER', gameId, status, homeUserId: home.id, awayUserId: away.id, createdById: home.id } });
  if (status !== 'ACCEPTED') return { match, chat: '' };
  const chat = await prisma.conversation.create({ data: { subjectType: 'GAME_MATCH', subjectId: match.id, title: 'match', kind: 'GROUP', members: { create: [{ userId: home.id }, { userId: away.id }] } } });
  await prisma.gameMatch.update({ where: { id: match.id }, data: { conversationId: chat.id } });
  return { match, chat: chat.id };
}

const get = (token: string, chat: string) => h.api.request('GET', `/experience-chats/${chat}`, { token });
const post = (token: string, chat: string, body: string) => h.api.request('POST', `/experience-chats/${chat}/messages`, { token, body: { body } });
const messages = (token: string, chat: string) => h.api.request('GET', `/experience-chats/${chat}/messages`, { token });

async function card(token: string, name: string) {
  const r = await h.api.request('PUT', '/gaming/cards', { token, body: { gameId, gameUsername: name, playerId: `${Math.floor(Math.random() * 1e9)}` } });
  assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
  return r.body.card as { id: string };
}

before(async () => {
  h = await harness('mc');
  admin = await h.api.login(ACCOUNTS.admin);
  const game = await prisma.category.findFirstOrThrow({ where: { kind: 'GAME', slug: 'efootball' } });
  gameId = game.id;
  await prisma.gameConfig.upsert({ where: { categoryId: gameId }, create: { categoryId: gameId, supportsGuilds: false, modes: JSON.stringify([{ key: '1V1', label: '1 v 1 online' }]) }, update: {} });
});
after(async () => {
  mock.timers.reset();
  await h.close();
});

describe('A2-3 after an approved date-of-birth correction', () => {
  test('REGRESSION (sec-final VULN DOB correction): the 1:1 chat becomes history for both players, posting is refused, reading does not re-open the seat, and the live channel refuses to join', async () => {
    const a = await h.member('mca', 14);
    const b = await h.member('mcb', 14);
    const { chat } = await playerMatch(a, b);
    const before = await post(b.token, chat, 'before the correction');
    assert.equal(before.status, 201, JSON.stringify(before.body));

    const req = await h.api.request('POST', '/me/date-of-birth/correction', { token: a.token, body: { dateOfBirth: dobFor(30), reason: 'I typed the wrong year when I signed up.' } });
    assert.equal(req.status, 201, JSON.stringify(req.body));
    assert.equal((await h.api.request('POST', `/cc/age-reviews/${req.body.id}/approve`, { token: admin, body: { note: 'checked' } })).status, 200);
    assert.ok((await prisma.conversationMember.findFirstOrThrow({ where: { conversationId: chat, userId: a.id } })).leftAt, 'the correction marked the seat left');

    // The under-16 player's live join is refused before any REST visit (the live check, not the seat).
    const bSocket = await h.open(b.token);
    assert.equal((await h.join(bSocket.s, chat)).ok, false, 'the under-16 cannot join the live channel');

    for (const p of [a, b]) {
      const view = await get(p.token, chat);
      assert.equal(view.status, 200, JSON.stringify(view.body));
      assert.ok(view.body.historyUntil, `${p.username} reads history only`);
      assert.equal(view.body.canPost, false);
      const sent = await post(p.token, chat, 'hi, add me elsewhere');
      assert.equal(sent.status, 403, JSON.stringify(sent.body));
      const list = await messages(p.token, chat);
      assert.ok(list.body.items.some((m: { id: string }) => m.id === before.body.id), 'history up to then stays readable');
    }
    const seat = await prisma.conversationMember.findFirstOrThrow({ where: { conversationId: chat, userId: a.id } });
    assert.ok(seat.leftAt, 'reading the chat did not clear leftAt');
    const aSocket = await h.open(a.token);
    assert.equal((await h.join(aSocket.s, chat)).ok, false, 'the 16+ player cannot join the live channel');
    const inbox = await h.api.request('GET', '/experience-chats', { token: a.token });
    const row = inbox.body.items.find((c: { id: string | null }) => c.id === chat);
    assert.ok(!row || row.archived === true, 'listed only as read-only history');
  });
});

describe('A2-3 after a natural 16th birthday', () => {
  test('REGRESSION (sec-final VULN birthday): the day before, the chat works; once the clock reaches the birthday, posting is refused, reading is history-only and the live join is refused', async () => {
    const a = await h.member('mcc', 15);
    const b = await h.member('mcd', 14);
    // a turns 16 tomorrow (UTC calendar date, the same everywhere).
    await prisma.user.update({ where: { id: a.id }, data: { dateOfBirth: dobYearsAgo(16, 1) } });
    const { chat } = await playerMatch(a, b);
    assert.equal((await post(a.token, chat, 'still 15')).status, 201, 'the day before the birthday the chat works');
    assert.equal((await get(b.token, chat)).body.canPost, true);

    // The test moves the clock to the birthday itself.
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 86_400_000 });
    try {
      const sent = await post(a.token, chat, 'now 16');
      assert.equal(sent.status, 403, JSON.stringify(sent.body));
      assert.equal((await post(b.token, chat, 'hello?')).status, 403);
      const view = await get(a.token, chat);
      assert.equal(view.status, 200);
      assert.ok(view.body.historyUntil);
      const bSocket = await h.open(b.token);
      assert.equal((await h.join(bSocket.s, chat)).ok, false);
      // A DM between the same two is refused by the same live rule.
      assert.equal((await h.api.request('POST', '/messages/start', { token: a.token, body: { userId: b.id } })).status, 404);
    } finally {
      mock.timers.reset();
    }
  });

  test('a socket that joined before the birthday loses the private typing signal at once; 16 since midnight UTC is 16+', async () => {
    const a = await h.member('mce', 15);
    const b = await h.member('mcf', 14);
    await prisma.user.update({ where: { id: a.id }, data: { dateOfBirth: dobYearsAgo(16, 1) } });
    const { chat } = await playerMatch(a, b);
    const aLive = await h.open(a.token);
    assert.deepEqual(await h.join(aLive.s, chat), { ok: true });
    const typing = () => aLive.s.timeout(4000).emitWithAck('conversation:typing', chat).catch((e: Error) => ({ ok: false, error: `no ack: ${e.message}` })) as Promise<{ ok: boolean; error?: string }>;
    assert.deepEqual(await typing(), { ok: true }, 'typing works the day before');
    // The birthday arrives (stored date of birth now 16 years ago today); nothing else changes.
    await prisma.user.update({ where: { id: a.id }, data: { dateOfBirth: dobYearsAgo(16) } });
    assert.deepEqual(await typing(), { ok: false, error: 'not_allowed' }, 'the live channel re-checks the age rule');
    assert.equal((await post(a.token, chat, 'still here')).status, 403);
    assert.equal((await post(b.token, chat, 'still here')).status, 403);
  });
});

describe('A2-3 challenges', () => {
  test('accepting a challenge re-checks the age rule (neutral 404, still pending); declining still works', async () => {
    const a = await h.member('mcg', 14);
    const b = await h.member('mch', 15);
    const { match } = await playerMatch(a, b, 'PENDING');
    // b turned 16 since the challenge was sent.
    await prisma.user.update({ where: { id: b.id }, data: { dateOfBirth: dobYearsAgo(16) } });
    const accept = await h.api.request('POST', `/gaming/challenges/${match.id}/respond`, { token: b.token, body: { accept: true } });
    assert.equal(accept.status, 404, JSON.stringify(accept.body));
    const still = await prisma.gameMatch.findUniqueOrThrow({ where: { id: match.id } });
    assert.equal(still.status, 'PENDING');
    assert.equal(still.conversationId, null, 'no chat was opened');
    const decline = await h.api.request('POST', `/gaming/challenges/${match.id}/respond`, { token: b.token, body: { accept: false } });
    assert.equal(decline.status, 200, JSON.stringify(decline.body));
  });

  test('creating a challenge across categories is refused (404); within a category it works and accepting opens the chat', async () => {
    const kid = await h.member('mci', 14);
    const kid2 = await h.member('mcj', 15);
    const adult = await h.member('mck', 30);
    await card(kid.token, `kid ${kid.username}`);
    const kid2Card = await card(kid2.token, `kid2 ${kid2.username}`);
    const adultCard = await card(adult.token, `adult ${adult.username}`);
    const across = await h.api.request('POST', '/gaming/challenges', { token: kid.token, body: { kind: 'PLAYER', gameId, opponentCardId: adultCard.id } });
    assert.equal(across.status, 404, JSON.stringify(across.body));
    const within = await h.api.request('POST', '/gaming/challenges', { token: kid.token, body: { kind: 'PLAYER', gameId, opponentCardId: kid2Card.id } });
    assert.equal(within.status, 201, JSON.stringify(within.body));
    const ok = await h.api.request('POST', `/gaming/challenges/${within.body.id}/respond`, { token: kid2.token, body: { accept: true } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(ok.body.chatId);
    assert.equal((await post(kid.token, ok.body.chatId, 'gg')).status, 201);
  });
});

describe('A2-3 legitimate use', () => {
  test('same-category players keep their chat (REST and live); the 16+ pair too', async () => {
    for (const [ageA, ageB] of [[14, 15], [17, 34]]) {
      const a = await h.member('mcl', ageA);
      const b = await h.member('mcm', ageB);
      const { chat } = await playerMatch(a, b);
      const view = await get(a.token, chat);
      assert.equal(view.status, 200);
      assert.equal(view.body.canPost, true);
      assert.equal(view.body.historyUntil, null);
      assert.equal((await post(a.token, chat, 'ready?')).status, 201);
      assert.equal((await post(b.token, chat, 'ready')).status, 201);
      const s = await h.open(b.token);
      assert.deepEqual(await h.join(s.s, chat), { ok: true });
    }
  });

  test('a guild match (team v team, run by organisers) is unaffected by the 1:1 rule', async () => {
    const leaderA = await h.member('mcn', 30);
    const leaderB = await h.member('mco', 31);
    const kid = await h.member('mcp', 14);
    const adult = await h.member('mcq', 25);
    const stamp = Date.now().toString(36);
    const home = await prisma.gamingGroup.create({ data: { slug: `p1-home-${stamp}`, kind: 'GUILD', name: 'P1 Home', ownerId: leaderA.id, gameId, verification: 'VERIFIED' } });
    const away = await prisma.gamingGroup.create({ data: { slug: `p1-away-${stamp}`, kind: 'GUILD', name: 'P1 Away', ownerId: leaderB.id, gameId, verification: 'VERIFIED' } });
    const match = await prisma.gameMatch.create({ data: { kind: 'GUILD', gameId, status: 'ACCEPTED', homeGuildId: home.id, awayGuildId: away.id, createdById: leaderA.id } });
    await prisma.gameMatchRoster.createMany({ data: [{ matchId: match.id, side: 'HOME', userId: kid.id }, { matchId: match.id, side: 'AWAY', userId: adult.id }] });
    const chat = await prisma.conversation.create({ data: { subjectType: 'GAME_MATCH', subjectId: match.id, title: 'guild match', kind: 'GROUP', members: { create: [{ userId: kid.id }, { userId: adult.id }] } } });
    for (const p of [kid, adult]) {
      const view = await get(p.token, chat.id);
      assert.equal(view.status, 200, JSON.stringify(view.body));
      assert.equal(view.body.canPost, true, `${p.username} can post in the guild match chat`);
      assert.equal((await post(p.token, chat.id, 'good luck')).status, 201);
    }
  });
});
