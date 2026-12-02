import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { getSettings, saveSettingsGroup } from '../src/services/settings';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * R13: guild recruiting (invite link, adding players by username, the invite
 * list sent on approval), the tournament players' chat, gaming session chats,
 * and the extra games with their settings.
 */

let api: Api;
let admin: string;
let ff: { id: string; slug: string };
const stamp = Date.now().toString(36).slice(-5);
let n = 0;

async function member(prefix: string) {
  n += 1;
  const username = `${prefix}_${stamp}${n}`.slice(0, 20).toLowerCase();
  const r = await api.request('POST', '/auth/register', { body: { name: `${prefix} Player`, email: `${prefix}-${stamp}-${n}@test.local`, password: 'TestPass-123', acceptedTerms: true, dateOfBirth: '1995-05-05', username, country: 'Tanzania', city: 'Arusha' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { token: r.body.token as string, id: r.body.user.id as string, username };
}
const evidence = (userId: string, kind: string) => ({ assetId: `enhakkore/gaming-evidence/${userId}/${kind.toLowerCase()}-${n}`, format: 'png', name: `${kind} screenshot`, kind });

async function guild(leader: { token: string; id: string }, name: string, inviteUsernames: string[] = []) {
  const applied = await api.request('POST', '/gaming/guild-applications', { token: leader.token, body: { gameId: ff.id, guildName: name, gameGuildId: `G-${name.replace(/\W/g, '')}`, applicantPlayerId: '99887766', applicantRole: 'LEADER', evidence: [evidence(leader.id, 'GUILD'), evidence(leader.id, 'PROFILE')], inviteUsernames } });
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  const decided = await api.request('POST', `/cc/gaming/guild-applications/${applied.body.id}/decision`, { token: admin, body: { decision: 'APPROVE' } });
  assert.equal(decided.status, 200, JSON.stringify(decided.body));
  return prisma.gamingGroup.findFirstOrThrow({ where: { name } });
}

before(async () => {
  // Tournaments are open in these tests (R26 gates them behind community size).
  await saveSettingsGroup('gaming', { ...(await getSettings()).gaming, competitionsUnlockMembers: 0 });
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
  ff = await prisma.category.findFirstOrThrow({ where: { kind: 'GAME', slug: 'free-fire' } });
  await prisma.gameConfig.upsert({ where: { categoryId: ff.id }, create: { categoryId: ff.id, supportsGuilds: true }, update: {} });
});
after(async () => {
  await api.close();
});

describe('guild recruiting', () => {
  test('members listed at registration are invited on approval; unknown usernames are reported, not invented', async () => {
    const leader = await member('rlead');
    const a = await member('rmema');
    const b = await member('rmemb');
    const g = await guild(leader, `Recruits ${stamp}`, [`@${a.username}`, b.username, `nobody_${stamp}`]);
    const rows = await prisma.gamingGroupMember.findMany({ where: { groupId: g.id } });
    assert.equal(rows.find((r) => r.userId === a.id)?.status, 'INVITED');
    assert.equal(rows.find((r) => r.userId === b.id)?.status, 'INVITED');
    assert.equal(rows.length, 3, 'the leader plus the two real members');
    const note = await prisma.notification.findFirst({ where: { userId: leader.id, title: { contains: 'is verified' } }, orderBy: { createdAt: 'desc' } });
    assert.match(note!.body!, /2 members were invited/);
    assert.match(note!.body!, /1 username was not found/);
    // Accepting the invitation needs no approval even though verified guilds ask for it.
    const joined = await api.request('POST', `/gaming/groups/${g.slug}/join`, { token: a.token, body: {} });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
    assert.equal(joined.body.joined, true);
    assert.ok(joined.body.chatId, 'straight to the guild chat');
  });

  test('invite link: leaders create, reset and turn it off; joining with it skips approval; a stale code does not', async () => {
    const leader = await member('llead');
    const g = await guild(leader, `Linkers ${stamp}`);
    const outsider = await member('lout');
    assert.equal((await api.request('POST', `/gaming/groups/${g.slug}/invite-link`, { token: outsider.token, body: { action: 'create' } })).status, 403);
    const made = await api.request('POST', `/gaming/groups/${g.slug}/invite-link`, { token: leader.token, body: { action: 'create' } });
    assert.equal(made.status, 200);
    const code = made.body.code as string;
    assert.ok(code && code.length >= 6);
    const detail = await api.request('GET', `/public/gaming/groups/${g.slug}`, { token: leader.token });
    assert.equal(detail.body.inviteCode, code);
    const asOutsider = await api.request('GET', `/public/gaming/groups/${g.slug}`, { token: outsider.token });
    assert.equal(asOutsider.body.inviteCode, null, 'only those who may invite see the code');
    assert.equal((await api.request('GET', `/public/gaming/groups/${g.slug}/invite/${code}`)).body.valid, true);

    // Without the link a verified guild asks for approval.
    const asked = await api.request('POST', `/gaming/groups/${g.slug}/join`, { token: outsider.token, body: {} });
    assert.equal(asked.body.status, 'PENDING');
    await api.request('POST', `/gaming/groups/${g.slug}/leave`, { token: outsider.token });
    const viaLink = await api.request('POST', `/gaming/groups/${g.slug}/join`, { token: outsider.token, body: { invite: code } });
    assert.equal(viaLink.body.joined, true, JSON.stringify(viaLink.body));

    const reset = await api.request('POST', `/gaming/groups/${g.slug}/invite-link`, { token: leader.token, body: { action: 'reset' } });
    assert.notEqual(reset.body.code, code);
    const late = await member('llate');
    const stale = await api.request('POST', `/gaming/groups/${g.slug}/join`, { token: late.token, body: { invite: code } });
    assert.equal(stale.body.status, 'PENDING', 'the old link no longer skips approval');
    await api.request('POST', `/gaming/groups/${g.slug}/invite-link`, { token: leader.token, body: { action: 'off' } });
    assert.equal((await prisma.gamingGroup.findUniqueOrThrow({ where: { id: g.id } })).inviteCode, null);
  });

  test('add players by username or search: any member (not only friends), blocked members cannot be found, cancel works', async () => {
    const leader = await member('alead');
    const g = await guild(leader, `Adders ${stamp}`);
    const target = await member('atarget');
    const found = await api.request('GET', `/gaming/groups/${g.slug}/find-players?q=${target.username.slice(0, 8)}`, { token: leader.token });
    assert.equal(found.status, 200);
    assert.ok(found.body.items.some((p: { userId: string }) => p.userId === target.id));
    const added = await api.request('POST', `/gaming/groups/${g.slug}/invite`, { token: leader.token, body: { username: `@${target.username}` } });
    assert.equal(added.status, 200, JSON.stringify(added.body));
    assert.equal(added.body.status, 'INVITED');
    const note = await prisma.notification.findFirst({ where: { userId: target.id, type: 'INVITATION' } });
    assert.ok(note, 'the player is told');
    const detail = await api.request('GET', `/public/gaming/groups/${g.slug}`, { token: leader.token });
    assert.ok(detail.body.invited.some((p: { userId: string }) => p.userId === target.id));
    const cancelled = await api.request('POST', `/gaming/groups/${g.slug}/members/${target.id}`, { token: leader.token, body: { action: 'uninvite' } });
    assert.equal(cancelled.status, 200);
    assert.equal((await prisma.gamingGroupMember.findFirstOrThrow({ where: { groupId: g.id, userId: target.id } })).status, 'DECLINED');
    const missing = await api.request('POST', `/gaming/groups/${g.slug}/invite`, { token: leader.token, body: { username: `ghost_${stamp}` } });
    assert.equal(missing.status, 404);

    const blocker = await member('ablock');
    await prisma.block.create({ data: { blockerId: blocker.id, blockedId: leader.id } });
    const blocked = await api.request('POST', `/gaming/groups/${g.slug}/invite`, { token: leader.token, body: { userId: blocker.id } });
    assert.equal(blocked.status, 404, 'someone who blocked the leader cannot be invited');
    const member1 = await member('aplain');
    assert.equal((await api.request('GET', `/gaming/groups/${g.slug}/find-players?q=ab`, { token: member1.token })).status, 403, 'only those allowed to invite can search');
  });
});

describe('gaming chats', () => {
  test('tournament players’ chat: registered players and the organiser open it, others are refused', async () => {
    const organiser = await member('torg');
    const created = await api.request('POST', '/gaming/tournaments', { token: organiser.token, body: { title: `Lobby Cup ${stamp}`, category: 'FRIENDLY', organiserType: 'INDIVIDUAL', organiserName: 'Org', contactName: 'Org', contactPhone: '+255700111222', gameId: ff.id, platform: 'Mobile', bracketFormat: 'SINGLE_ELIMINATION', rules: 'Be on time and share screenshots of every result.', startsAt: new Date(Date.now() + 86_400_000).toISOString(), slots: 8 } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const t = await prisma.tournament.findUniqueOrThrow({ where: { slug: created.body.slug } });
    const player = await member('tplay');
    const stranger = await member('tstr');
    assert.equal((await api.request('POST', `/community/tournaments/${t.slug}/register`, { token: player.token, body: { playerName: 'Lobby Player', gameUid: `UID${stamp}`, agreedRules: true } })).status, 201);
    const refused = await api.request('POST', '/experience-chats/open', { token: stranger.token, body: { subjectType: 'TOURNAMENT', subjectId: t.id } });
    assert.equal(refused.status, 403);
    const opened = await api.request('POST', '/experience-chats/open', { token: player.token, body: { subjectType: 'TOURNAMENT', subjectId: t.id } });
    assert.equal(opened.status, 200);
    const byOrganiser = await api.request('POST', '/experience-chats/open', { token: organiser.token, body: { subjectType: 'TOURNAMENT', subjectId: t.id } });
    assert.equal(byOrganiser.body.id, opened.body.id, 'one chat for the tournament');
    const list = await api.request('GET', '/experience-chats?type=GAMING', { token: player.token });
    assert.ok(list.body.items.some((c: { category: string; id: string }) => c.category === 'TOURNAMENT' && c.id === opened.body.id));
  });

  test('gaming session chat: joining puts the player and organiser in it; leaving takes the player out', async () => {
    const host = await member('shost');
    const s = await api.request('POST', '/gaming/sessions', { token: host.token, body: { title: `Scrims ${stamp}`, game: 'Free Fire', platform: 'Mobile', mode: 'ONLINE', startsAt: new Date(Date.now() + 3600_000).toISOString(), capacity: 4, onlinePlatform: 'Room ID in chat' } });
    assert.equal(s.status, 201, JSON.stringify(s.body));
    const slug = s.body.slug ?? s.body.session?.slug;
    const p = await member('splay');
    const joined = await api.request('POST', `/gaming/sessions/${slug}/join`, { token: p.token });
    assert.equal(joined.body.joined, true);
    assert.ok(joined.body.chatId);
    const members = await prisma.conversationMember.findMany({ where: { conversationId: joined.body.chatId } });
    assert.deepEqual(new Set(members.map((m) => m.userId)), new Set([host.id, p.id]));
    const list = await api.request('GET', '/experience-chats?type=GAMING', { token: p.token });
    assert.ok(list.body.items.some((c: { category: string }) => c.category === 'SESSION'));
    await api.request('POST', `/gaming/sessions/${slug}/leave`, { token: p.token });
    assert.equal(await prisma.conversationMember.count({ where: { conversationId: joined.body.chatId, userId: p.id } }), 0);
    const outsider = await member('sout');
    assert.equal((await api.request('POST', '/experience-chats/open', { token: outsider.token, body: { subjectType: 'GAMING_SESSION', subjectId: joined.body.chatId } })).status, 403);
  });
});

describe('more games', () => {
  test('the added games exist with their settings', async () => {
    const r = await api.request('GET', '/public/gaming/game-settings');
    assert.equal(r.status, 200);
    const slugs = new Set((r.body.items ?? r.body.games ?? r.body).map((g: { slug: string }) => g.slug));
    for (const slug of ['honor-of-kings', 'clash-of-clans', 'valorant', 'roblox', 'minecraft', '8-ball-pool']) assert.ok(slugs.has(slug), `${slug} missing`);
    const coc = await prisma.category.findFirstOrThrow({ where: { kind: 'GAME', slug: 'clash-of-clans' }, include: { gameConfig: true } });
    assert.equal(coc.gameConfig?.supportsGuilds, true);
    assert.equal(coc.gameConfig?.guildIdLabel, 'Clan tag (#…)');
  });
});
