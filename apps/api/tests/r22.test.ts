import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { sendDueReminders } from '../src/services/matchReminders';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/** R22: Leagues & Competitions — local competitions, fixtures & results, reminders. */
let api: Api;
let admin = '';
const stamp = Date.now().toString(36).slice(-5);
const req = (method: string, p: string, token?: string, body?: unknown) => api.request(method, p, { token, body });

before(async () => {
  delete process.env.API_FOOTBALL_KEY;
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
});
after(async () => api.close());

describe('local competitions', () => {
  let org: { token: string; id: string };
  let slug = '';
  test('members cannot create competitions; the team can, and it is listed under its type with teams; it is listed under its type, with no invented results', async () => {
    const member = await api.register(`org${stamp}`);
    const refused = await req('POST', '/community/sports/competitions', member.token, { name: `Member Cup ${stamp}`, kind: 'KNOCKOUT_CUP', teams: ['A', 'B'] });
    assert.equal(refused.status, 403, 'members cannot create competitions or add teams');
    org = { token: admin, id: '' };
    const made = await req('POST', '/community/sports/competitions', org.token, { name: `Arusha Community Cup ${stamp}`, kind: 'KNOCKOUT_CUP', countryCode: 'TZ', region: 'Arusha', teams: ['Njiro FC', 'Kijenge Stars', 'Sakina United', 'Njiro FC'] });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    slug = made.body.slug;
    const cups = await req('GET', '/public/sports/competitions?type=cups');
    assert.ok(cups.body.local.some((c: { slug: string; kindLabel: string }) => c.slug === slug && c.kindLabel === 'Knockout Cup'));
    assert.ok(cups.body.provider.some((c: { slug: string }) => c.slug === 'fa-cup'), 'professional cups are listed too');
    const challenges = await req('GET', '/public/sports/competitions?type=challenges');
    assert.ok(!challenges.body.local.some((c: { slug: string }) => c.slug === slug));
    const d = await req('GET', `/public/sports/local/${slug}`);
    assert.equal(d.body.teams.length, 3, 'duplicate team names are merged');
    assert.equal(d.body.results.length, 0);
    assert.equal(d.body.isOrganiser, false, 'anonymous viewer');
  });

  test('only the organiser adds fixtures and results; the table and Fixtures & Results follow', async () => {
    const d = await req('GET', `/public/sports/local/${slug}`);
    const [a, b] = d.body.teams;
    const kickoff = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const other = await api.register(`oth${stamp}`);
    assert.equal((await req('POST', `/community/sports/competitions/${slug}/matches`, other.token, { homeTeamId: a.id, awayTeamId: b.id, kickoffAt: kickoff })).status, 403);
    assert.equal((await req('POST', `/community/sports/competitions/${slug}/matches`, org.token, { homeTeamId: a.id, awayTeamId: a.id, kickoffAt: kickoff })).status, 400);
    const m = await req('POST', `/community/sports/competitions/${slug}/matches`, org.token, { homeTeamId: a.id, awayTeamId: b.id, kickoffAt: kickoff, round: 'Semi-final', venue: 'Sheikh Amri Abeid' });
    assert.equal(m.status, 201);
    const week = await req('GET', '/public/sports/schedule?mode=fixtures&range=week');
    const hit = week.body.items.find((f: { matchId?: string }) => f.matchId === m.body.id);
    assert.ok(hit, 'local fixture appears in Fixtures & Results');
    assert.equal(hit.source, 'LOCAL');
    assert.match(week.body.unavailable, /not connected/, 'professional fixtures say they are unavailable instead of being invented');
    assert.equal((await req('PATCH', `/community/sports/competitions/${slug}/matches/${m.body.id}`, org.token, { status: 'FINISHED' })).status, 400, 'scores are needed to finish');
    assert.equal((await req('PATCH', `/community/sports/competitions/${slug}/matches/${m.body.id}`, org.token, { homeScore: 2, awayScore: 1, status: 'FINISHED' })).status, 200);
    const after = await req('GET', `/public/sports/local/${slug}`);
    assert.equal(after.body.results[0].score.home, 2);
    assert.equal(after.body.standings.length, 0, 'a knockout cup has no table');
    const asOrg = await req('GET', `/public/sports/local/${slug}`, org.token);
    assert.equal(asOrg.body.isOrganiser, true);
  });

  test('reminders: set once, sent shortly before kick-off, not twice', async () => {
    const fan = await api.register(`fan${stamp}`);
    const d = await req('GET', `/public/sports/local/${slug}`);
    const [a, , c] = d.body.teams;
    const soon = new Date(Date.now() + 20 * 60_000).toISOString();
    const m = await req('POST', `/community/sports/competitions/${slug}/matches`, org.token, { homeTeamId: a.id, awayTeamId: c.id, kickoffAt: soon });
    const set = await req('POST', '/community/sports/reminders', fan.token, { source: 'LOCAL', matchId: m.body.id, title: `${a.name} vs ${c.name}`, kickoffAt: soon, link: `/experiences/sports/clubs/c/${slug}` });
    assert.equal(set.status, 201, JSON.stringify(set.body));
    await req('POST', '/community/sports/reminders', fan.token, { source: 'LOCAL', matchId: m.body.id, title: `${a.name} vs ${c.name}`, kickoffAt: soon });
    assert.equal(await prisma.matchReminder.count({ where: { userId: fan.id } }), 1);
    const mine = await req('GET', '/community/sports/reminders', fan.token);
    assert.ok(mine.body.items.includes(`LOCAL:${m.body.id}`));
    await sendDueReminders();
    await sendDueReminders();
    assert.equal(await prisma.notification.count({ where: { userId: fan.id, title: { contains: 'Starting soon' } } }), 1);
    assert.equal((await req('POST', '/community/sports/reminders', fan.token, { source: 'PROVIDER', matchId: '1', title: 'Old match', kickoffAt: new Date(Date.now() - 3600_000).toISOString() })).status, 400);
  });

  test('the team can feature and hide member competitions', async () => {
    assert.equal((await req('POST', `/cc/sports/competitions/${slug}/moderate`, admin, { featured: true })).status, 200);
    assert.equal((await req('POST', `/cc/sports/competitions/${slug}/moderate`, admin, { status: 'HIDDEN' })).status, 200);
    assert.equal((await req('GET', `/public/sports/local/${slug}`)).status, 404);
    const list = await req('GET', '/public/sports/competitions?type=all');
    assert.ok(!list.body.local.some((c: { slug: string }) => c.slug === slug));
  });
});
