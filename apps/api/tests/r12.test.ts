import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * R12 Gaming Hub: gaming cards, registering an existing guild and the team's
 * review, roles and removals, one guild per game with transfers, chats that
 * follow membership, Match Finder, guild-versus-guild matches, results that
 * count only when confirmed or verified, and leaderboards.
 */

let api: Api;
let admin: string;
let ff: { id: string; slug: string };
let efootball: { id: string; slug: string };
const stamp = Date.now().toString(36).slice(-5);
let n = 0;

async function member(prefix: string, dob = '1994-04-04') {
  n += 1;
  const r = await api.request('POST', '/auth/register', { body: { name: `${prefix} Player`, email: `${prefix}-${stamp}-${n}@test.local`, password: 'TestPass-123', acceptedTerms: true, dateOfBirth: dob, username: `${prefix}_${stamp}${n}`.slice(0, 20), country: 'Tanzania', city: 'Dar es Salaam' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { token: r.body.token as string, id: r.body.user.id as string };
}
const evidence = (userId: string, kind: string) => ({ assetId: `enhakkore/gaming-evidence/${userId}/${kind.toLowerCase()}-${n}`, format: 'png', name: `${kind} screenshot`, kind });
async function card(token: string, gameId: string, name: string) {
  const r = await api.request('PUT', '/gaming/cards', { token, body: { gameId, gameUsername: name, playerId: `${Math.floor(Math.random() * 1e9)}` } });
  assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
  return r.body.card;
}
/** A verified guild led by `leader`, through the real application and review. */
async function guild(leader: { token: string; id: string }, name: string, guildId: string) {
  const applied = await api.request('POST', '/gaming/guild-applications', { token: leader.token, body: { gameId: ff.id, guildName: name, gameGuildId: guildId, applicantPlayerId: '123456789', applicantRole: 'LEADER', modes: ['CS', 'BR'], foundedOn: '2021-03', evidence: [evidence(leader.id, 'GUILD'), evidence(leader.id, 'PROFILE')] } });
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  const decided = await api.request('POST', `/cc/gaming/guild-applications/${applied.body.id}/decision`, { token: admin, body: { decision: 'APPROVE' } });
  assert.equal(decided.status, 200, JSON.stringify(decided.body));
  const row = await prisma.gamingGroup.findFirstOrThrow({ where: { name } });
  return { id: row.id, slug: row.slug };
}

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
  const games = await prisma.category.findMany({ where: { kind: 'GAME', slug: { in: ['free-fire', 'efootball'] } } });
  ff = games.find((g) => g.slug === 'free-fire')!;
  efootball = games.find((g) => g.slug === 'efootball')!;
  // Test databases are built from the bootstrap too; make sure the two games have their settings.
  await prisma.gameConfig.upsert({ where: { categoryId: ff.id }, create: { categoryId: ff.id, supportsGuilds: true, modes: JSON.stringify([{ key: 'CS', label: 'Clash Squad' }, { key: 'BR', label: 'Battle Royale' }]), playerIdLabel: 'Free Fire ID (UID)' }, update: {} });
  await prisma.gameConfig.upsert({ where: { categoryId: efootball.id }, create: { categoryId: efootball.id, supportsGuilds: false, modes: JSON.stringify([{ key: '1V1', label: '1 v 1 online' }]) }, update: {} });
});
after(async () => {
  await api.close();
});

describe('A — gaming cards', () => {
  test('one account, a card per game; eFootball has no guild on it; cards edit separately', async () => {
    const p = await member('cards');
    const a = await card(p.token, ff.id, 'FF Name');
    const b = await card(p.token, efootball.id, 'EF Name');
    const mine = await api.request('GET', '/gaming/cards/mine', { token: p.token });
    assert.equal(mine.body.items.length, 2);
    assert.ok(mine.body.items.every((c: { owner: { id: string } }) => c.owner.id === p.id));
    assert.equal(b.guild, null);
    assert.equal(b.game.supportsGuilds, false);
    const edited = await api.request('PUT', '/gaming/cards', { token: p.token, body: { gameId: ff.id, gameUsername: 'FF Renamed', playerId: a.playerId } });
    assert.equal(edited.body.card.gameUsername, 'FF Renamed');
    const again = await api.request('GET', '/gaming/cards/mine', { token: p.token });
    assert.equal(again.body.items.find((c: { game: { id: string } }) => c.game.id === efootball.id).gameUsername, 'EF Name');
    const bad = await api.request('PUT', '/gaming/cards', { token: p.token, body: { gameId: ff.id, gameUsername: 'X', playerId: '1', photoUrl: 'https://example.com/someone-else.png' } });
    assert.equal(bad.status, 400, 'pictures must be the member’s own uploads');
  });
});

describe('B — registering an existing guild', () => {
  test('application → admin review → verified and listed; the same guild ID cannot be registered twice', async () => {
    const leader = await member('leader');
    const g = await guild(leader, `Slayers ${stamp}`, `GUILD-${stamp}`);
    const dir = await api.request('GET', `/public/gaming/guilds?game=free-fire&q=Slayers ${stamp}`);
    assert.equal(dir.body.items.length, 1);
    assert.equal(dir.body.items[0].verified, true);
    const other = await member('copycat');
    const dup = await api.request('POST', '/gaming/guild-applications', { token: other.token, body: { gameId: ff.id, guildName: 'Different Name', gameGuildId: ` guild ${stamp} `.replace(' guild ', 'GUILD-').trim(), applicantPlayerId: '99999999', applicantRole: 'ELDER', evidence: [evidence(other.id, 'GUILD'), evidence(other.id, 'PROFILE')] } });
    assert.equal(dup.status, 409, JSON.stringify(dup.body));
    // Two pending applications for one in-game guild: the database refuses the second.
    const one = await member('first');
    const two = await member('second');
    const body = (u: { id: string }) => ({ gameId: ff.id, guildName: `Titans ${stamp}`, gameGuildId: `T-${stamp}`, applicantPlayerId: '12121212', applicantRole: 'LEADER', evidence: [evidence(u.id, 'GUILD'), evidence(u.id, 'PROFILE')] });
    const [r1, r2] = await Promise.all([api.request('POST', '/gaming/guild-applications', { token: one.token, body: body(one) }), api.request('POST', '/gaming/guild-applications', { token: two.token, body: body(two) })]);
    assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);
    const noGuilds = await api.request('POST', '/gaming/guild-applications', { token: one.token, body: { ...body(one), gameId: efootball.id, gameGuildId: `E-${stamp}` } });
    assert.equal(noGuilds.status, 400, 'eFootball has no guilds');
    const pending = await api.request('GET', `/public/gaming/guilds?q=Titans ${stamp}`);
    assert.equal(pending.body.items.length, 0, 'pending applications are not listed');
    void g;
  });
});

describe('C + D — membership, roles, removal, transfer, and the chat that follows', () => {
  test('join request, accept, Elder, permissions, removal: card and chat follow the membership', async () => {
    const leader = await member('lead');
    const g = await guild(leader, `Warriors ${stamp}`, `W-${stamp}`);
    const elder = await member('elder');
    const p = await member('player');
    await card(p.token, ff.id, 'Player FF');
    for (const u of [elder, p]) {
      const r = await api.request('POST', `/gaming/groups/${g.slug}/join`, { token: u.token, body: {} });
      assert.equal(r.body.status, 'PENDING', 'verified guilds take requests by default');
    }
    for (const u of [elder, p]) {
      const r = await api.request('POST', `/gaming/groups/${g.slug}/members/${u.id}`, { token: leader.token, body: { action: 'approve' } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    }
    let mine = await api.request('GET', '/gaming/cards/mine', { token: p.token });
    assert.equal(mine.body.items[0].guild.name, `Warriors ${stamp}`);
    assert.equal(mine.body.items[0].guild.roleLabel, 'Member');
    // The guild chat is in the member's gaming chats.
    const chats = await api.request('GET', '/experience-chats?type=GAMING', { token: p.token });
    const chat = chats.body.items.find((c: { title: string }) => c.title === `Warriors ${stamp}`);
    assert.ok(chat?.id, JSON.stringify(chats.body));
    assert.equal((await api.request('POST', `/experience-chats/${chat.id}/messages`, { token: p.token, body: { body: 'Hi team' } })).status, 201);
    // Elder, but without permission to remove anyone yet.
    await api.request('POST', `/gaming/groups/${g.slug}/members/${elder.id}`, { token: leader.token, body: { action: 'captain' } });
    const pa = await api.request('POST', `/gaming/groups/${g.slug}/members/${p.id}`, { token: p.token, body: { action: 'captain' } });
    assert.equal(pa.status, 403, 'a member cannot give themselves a title');
    const denied = await api.request('POST', `/gaming/groups/${g.slug}/members/${p.id}`, { token: elder.token, body: { action: 'remove' } });
    assert.equal(denied.status, 403);
    await api.request('POST', `/gaming/groups/${g.slug}/members/${elder.id}`, { token: leader.token, body: { action: 'permissions', permissions: ['MEMBERS'] } });
    const elderCard = await card(elder.token, ff.id, 'Elder FF');
    assert.equal(elderCard.guild.roleLabel, 'Elder');
    const removed = await api.request('POST', `/gaming/groups/${g.slug}/members/${p.id}`, { token: elder.token, body: { action: 'remove' } });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    mine = await api.request('GET', '/gaming/cards/mine', { token: p.token });
    assert.equal(mine.body.items.length, 1, 'the card stays');
    assert.equal(mine.body.items[0].guild, null, 'the guild is gone from it');
    // Chat: read-only history, nothing new.
    await api.request('POST', `/experience-chats/${chat.id}/messages`, { token: leader.token, body: { body: 'After you left' } });
    const view = await api.request('GET', `/experience-chats/${chat.id}`, { token: p.token });
    assert.equal(view.status, 200);
    assert.ok(view.body.historyUntil);
    assert.equal(view.body.canPost, false);
    const msgs = await api.request('GET', `/experience-chats/${chat.id}/messages`, { token: p.token });
    const texts = msgs.body.items.map((m: { body: string }) => m.body);
    assert.ok(texts.includes('Hi team') && !texts.includes('After you left'), JSON.stringify(texts));
    assert.equal((await api.request('POST', `/experience-chats/${chat.id}/messages`, { token: p.token, body: { body: 'Still here?' } })).status, 403);
    const archived = await api.request('GET', '/experience-chats?type=GAMING', { token: p.token });
    assert.ok(archived.body.items.some((c: { id: string; archived: boolean }) => c.id === chat.id && c.archived));
    const history = await prisma.gamingMembershipEvent.findMany({ where: { groupId: g.id, userId: p.id } });
    assert.ok(history.some((h) => h.action === 'REMOVED'));
    const rejoin = await api.request('POST', `/gaming/groups/${g.slug}/join`, { token: p.token, body: {} });
    assert.equal(rejoin.status, 403, 'a removed player needs a new invitation');
  });

  test('one guild per game: accepting moves the player; two guilds accepting at once cannot both win', async () => {
    const l1 = await member('l1');
    const l2 = await member('l2');
    const l3 = await member('l3');
    const g1 = await guild(l1, `Alpha ${stamp}`, `A-${stamp}`);
    const g2 = await guild(l2, `Bravo ${stamp}`, `B-${stamp}`);
    const g3 = await guild(l3, `Charlie ${stamp}`, `C-${stamp}`);
    const p = await member('mover');
    await api.request('POST', `/gaming/groups/${g1.slug}/join`, { token: p.token, body: {} });
    await api.request('POST', `/gaming/groups/${g1.slug}/members/${p.id}`, { token: l1.token, body: { action: 'approve' } });
    for (const g of [g2, g3]) await api.request('POST', `/gaming/groups/${g.slug}/join`, { token: p.token, body: {} });
    const [a, b] = await Promise.all([
      api.request('POST', `/gaming/groups/${g2.slug}/members/${p.id}`, { token: l2.token, body: { action: 'approve' } }),
      api.request('POST', `/gaming/groups/${g3.slug}/members/${p.id}`, { token: l3.token, body: { action: 'approve' } }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409], JSON.stringify([a.body, b.body]));
    const active = await prisma.gamingGroupMember.findMany({ where: { userId: p.id, status: 'ACTIVE' } });
    assert.equal(active.length, 1);
    assert.equal((await prisma.gamingGroupMember.findUniqueOrThrow({ where: { groupId_userId: { groupId: g1.id, userId: p.id } } })).status, 'TRANSFERRED');
    const leader = await api.request('POST', `/gaming/groups/${g1.slug}/leave`, { token: l1.token, body: {} });
    assert.equal(leader.status, 400, 'a Leader hands over first');
  });
});

describe('E — Match Finder', () => {
  test('discover, challenge, accept with a match chat, report, confirm; only counted results rank', async () => {
    const a = await member('mfa');
    const b = await member('mfb');
    const kid = await member('mfkid', '2012-01-01');
    await card(a.token, efootball.id, 'A eF');
    const bCard = await card(b.token, efootball.id, `B eF ${stamp}`);
    await card(kid.token, efootball.id, `Kid ${stamp}`);
    const found = await api.request('GET', `/gaming/players?game=efootball&q=${stamp}`, { token: a.token });
    const names = found.body.items.map((c: { gameUsername: string }) => c.gameUsername);
    assert.ok(names.includes(`B eF ${stamp}`) && !names.includes(`Kid ${stamp}`), JSON.stringify(names));
    const sent = await api.request('POST', '/gaming/challenges', { token: a.token, body: { kind: 'PLAYER', gameId: efootball.id, opponentCardId: bCard.id, mode: '1V1' } });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const dup = await api.request('POST', '/gaming/challenges', { token: a.token, body: { kind: 'PLAYER', gameId: efootball.id, opponentCardId: bCard.id } });
    assert.equal(dup.status, 409);
    assert.equal((await api.request('POST', `/gaming/challenges/${sent.body.id}/respond`, { token: a.token, body: { accept: true } })).status, 403, 'the challenger cannot accept for the opponent');
    const ok = await api.request('POST', `/gaming/challenges/${sent.body.id}/respond`, { token: b.token, body: { accept: true } });
    assert.ok(ok.body.chatId);
    const outsider = await member('nosy');
    assert.equal((await api.request('GET', `/experience-chats/${ok.body.chatId}`, { token: outsider.token })).status, 404);
    const rep = await api.request('POST', `/gaming/challenges/${sent.body.id}/result`, { token: a.token, body: { homeScore: 3, awayScore: 1 } });
    assert.equal(rep.status, 200, JSON.stringify(rep.body));
    let lb = await prisma.gameMatch.findUniqueOrThrow({ where: { id: sent.body.id } });
    assert.equal(lb.resultStatus, 'REPORTED', 'one side’s report does not count yet');
    assert.equal((await api.request('POST', `/gaming/challenges/${sent.body.id}/confirm`, { token: a.token, body: { agree: true } })).status, 409, 'the reporter cannot confirm their own result');
    await api.request('POST', `/gaming/challenges/${sent.body.id}/confirm`, { token: b.token, body: { agree: true } });
    lb = await prisma.gameMatch.findUniqueOrThrow({ where: { id: sent.body.id } });
    assert.equal(lb.resultStatus, 'CONFIRMED');
    const again = await api.request('POST', `/gaming/challenges/${sent.body.id}/result`, { token: b.token, body: { homeScore: 0, awayScore: 9 } });
    assert.equal(again.status, 409, 'a settled result cannot be reported again');
    const cards = await api.request('GET', '/gaming/cards/mine', { token: a.token });
    assert.equal(cards.body.items[0].record.wins, 1);
    const kidChallenge = await api.request('POST', '/gaming/challenges', { token: kid.token, body: { kind: 'PLAYER', gameId: efootball.id, opponentCardId: bCard.id } });
    assert.equal(kidChallenge.status, 404, 'a player in the other age category is simply not available');
  });
});

describe('F — guild against guild', () => {
  test('challenge, accept, private rosters, agreed publishing, dispute settled by the team, leaderboard', async () => {
    const l1 = await member('gl1');
    const l2 = await member('gl2');
    const g1 = await guild(l1, `Lions ${stamp}`, `L-${stamp}`);
    const g2 = await guild(l2, `Eagles ${stamp}`, `E2-${stamp}`);
    const p1 = await member('gp1');
    await api.request('POST', `/gaming/groups/${g1.slug}/join`, { token: p1.token, body: {} });
    await api.request('POST', `/gaming/groups/${g1.slug}/members/${p1.id}`, { token: l1.token, body: { action: 'approve' } });
    const notAllowed = await api.request('POST', '/gaming/challenges', { token: p1.token, body: { kind: 'GUILD', homeGuild: g1.slug, awayGuild: g2.slug, mode: 'CS' } });
    assert.equal(notAllowed.status, 403, 'members cannot challenge for the guild');
    const at = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const sent = await api.request('POST', '/gaming/challenges', { token: l1.token, body: { kind: 'GUILD', homeGuild: g1.slug, awayGuild: g2.slug, mode: 'CS', proposedAt: at } });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const accepted = await api.request('POST', `/gaming/challenges/${sent.body.id}/respond`, { token: l2.token, body: { accept: true } });
    assert.ok(accepted.body.chatId);
    const roster = await api.request('POST', `/gaming/challenges/${sent.body.id}/roster`, { token: l1.token, body: { userIds: [p1.id, l1.id] } });
    assert.equal(roster.status, 200, JSON.stringify(roster.body));
    const stranger = await member('gstranger');
    assert.equal((await api.request('POST', `/gaming/challenges/${sent.body.id}/roster`, { token: l1.token, body: { userIds: [stranger.id] } })).status, 400);
    // Not public until both guilds agree.
    assert.equal((await api.request('GET', `/public/gaming/challenges/${sent.body.id}`)).status, 404);
    await api.request('POST', `/gaming/challenges/${sent.body.id}/publish`, { token: l1.token, body: { ok: true } });
    const pub = await api.request('POST', `/gaming/challenges/${sent.body.id}/publish`, { token: l2.token, body: { ok: true, streamUrl: 'https://example.com/live' } });
    assert.equal(pub.body.published, true);
    const card = await api.request('GET', `/public/gaming/challenges/${sent.body.id}`);
    assert.equal(card.status, 200);
    assert.equal(card.body.details, null, 'the public sees the card, not the rosters');
    // Different scores: disputed, nothing counts until the team decides.
    await api.request('POST', `/gaming/challenges/${sent.body.id}/result`, { token: l1.token, body: { homeScore: 2, awayScore: 0 } });
    const disputed = await api.request('POST', `/gaming/challenges/${sent.body.id}/result`, { token: l2.token, body: { homeScore: 0, awayScore: 2 } });
    assert.equal(disputed.body.resultStatus, 'DISPUTED');
    let board = await api.request('GET', '/public/gaming/leaderboards?game=free-fire');
    assert.ok(!board.body.items.some((r: { guild: { slug: string } }) => r.guild.slug === g1.slug), 'disputed results do not rank');
    const verified = await api.request('POST', `/cc/gaming/matches/${sent.body.id}/verify`, { token: admin, body: { decision: 'VERIFY', homeScore: 2, awayScore: 0, note: 'Screenshots checked' } });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    board = await api.request('GET', '/public/gaming/leaderboards?game=free-fire&mode=CS');
    const row = board.body.items.find((r: { guild: { slug: string } }) => r.guild.slug === g1.slug);
    assert.equal(row.wins, 1);
    assert.equal(row.points, 3);
    const hub = await api.request('GET', '/public/gaming/hub');
    assert.equal(hub.status, 200);
    assert.ok(hub.body.games.some((g: { slug: string; supportsGuilds: boolean }) => g.slug === 'free-fire' && g.supportsGuilds));
    const gamePage = await api.request('GET', '/public/gaming/games/efootball');
    assert.equal(gamePage.body.game.supportsGuilds, false);
    assert.deepEqual(gamePage.body.guilds, []);
  });
});
