import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { setOsmFetch } from '../src/services/osm';
import { setSportsFetch } from '../src/services/liveSports';
import { ensureTopicGroups, runDefaultCommunitiesOnce } from '../src/services/defaultCommunities';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * R20: Sports & Fitness — the activities directory, community details
 * (members, notifications, groups by topic), Chats → Communities, admin
 * featuring, and Teams & Clubs live data (never invented).
 */
let api: Api;
let admin = '';
const stamp = Date.now().toString(36).slice(-5);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const req = (method: string, path: string, token?: string, body?: unknown) => api.request(method, path, { token, body });

before(async () => {
  setOsmFetch(async () => json({ query: { pages: {} } }));
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
  for (let i = 0; i < 30 && !(await prisma.community.findUnique({ where: { defaultKey: 'SPORTS:football:TZ' } })); i++) await runDefaultCommunitiesOnce(10);
  await ensureTopicGroups(1000);
});
after(async () => {
  setOsmFetch(null);
  setSportsFetch(null);
  delete process.env.API_FOOTBALL_KEY;
  await api.close();
});

describe('communities: joining, groups, members, notifications', () => {
  let member: { token: string; id: string };
  test('national communities have topic groups (Matchmaking, Players Network…) next to the regional ones', async () => {
    const d = await req('GET', '/public/xp/communities/football-tanzania');
    const names = d.body.groups.map((g: { name: string }) => g.name);
    assert.ok(names.includes('Matchmaking'), names.slice(0, 12).join(', '));
    assert.ok(names.includes('Arusha Football'));
    const before = await prisma.community.count({ where: { defaultKey: { contains: ':topic:' } } });
    await ensureTopicGroups(1000);
    assert.equal(await prisma.community.count({ where: { defaultKey: { contains: ':topic:' } } }), before, 'idempotent');
  });

  test('joining a community does not join its groups; groups are joined one by one', async () => {
    member = await api.register(`r20m${stamp}`);
    const j = await req('POST', '/community/xp/communities/football-tanzania/join', member.token);
    assert.ok(j.status < 300, JSON.stringify(j.body));
    const inGroups = await prisma.communityMember.count({ where: { userId: member.id, community: { parent: { slug: 'football-tanzania' } } } });
    assert.equal(inGroups, 0);
    const mine = await req('GET', '/community/xp/my-communities', member.token);
    assert.ok(mine.body.items.some((c: { slug: string }) => c.slug === 'football-tanzania'));
    const group = await prisma.community.findFirstOrThrow({ where: { parent: { slug: 'football-tanzania' }, name: 'Matchmaking' } });
    const g = await req('POST', `/community/xp/communities/${group.slug}/join`, member.token);
    assert.ok(g.status < 300, JSON.stringify(g.body));
    assert.equal((await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: group.id, userId: member.id } } }))?.status, 'ACTIVE');
    // The group's chat is where the member lands (existing messaging).
    const conv = await prisma.conversation.findUnique({ where: { subjectType_subjectId: { subjectType: 'COMMUNITY', subjectId: group.id } } });
    assert.ok(conv && (await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: conv.id, userId: member.id } } })));
  });

  test('members list shows real members only, and notifications can be turned off and on', async () => {
    const people = await req('GET', '/community/xp/communities/football-tanzania/people', member.token);
    assert.equal(people.status, 200);
    assert.ok(people.body.items.some((p: { id: string }) => p.id === member.id));
    assert.ok(people.body.items.every((p: Record<string, unknown>) => !('email' in p) && !('phone' in p)), 'no contact details');
    assert.equal((await req('GET', '/community/xp/communities/football-tanzania/notifications', member.token)).body.on, true);
    assert.equal((await req('POST', '/community/xp/communities/football-tanzania/notifications', member.token, { on: false })).body.on, false);
    assert.equal((await req('GET', '/community/xp/communities/football-tanzania/notifications', member.token)).body.on, false);
    await req('POST', '/community/xp/communities/football-tanzania/notifications', member.token, { on: true });
    const outsider = await api.register(`r20o${stamp}`);
    assert.equal((await req('POST', '/community/xp/communities/football-tanzania/notifications', outsider.token, { on: false })).status, 403);
  });

  test('communities can be saved to a wishlist', async () => {
    const c = await prisma.community.findUniqueOrThrow({ where: { slug: 'football-tanzania' } });
    const s = await req('POST', '/community/saved', member.token, { itemType: 'COMMUNITY', itemId: c.id });
    assert.ok(s.status < 300, JSON.stringify(s.body));
    const list = await req('GET', '/community/saved', member.token);
    assert.ok(JSON.stringify(list.body).includes('Football Tanzania'));
  });

  test('the directory pages through results and filters by country', async () => {
    const p1 = await req('GET', '/public/xp/communities?section=SPORTS&country=TZ&pageSize=3&page=1');
    assert.equal(p1.body.items.length, 3);
    assert.equal(p1.body.hasMore, true);
    const p2 = await req('GET', '/public/xp/communities?section=SPORTS&country=TZ&pageSize=3&page=2');
    assert.ok(!p2.body.items.some((c: { slug: string }) => p1.body.items.some((d: { slug: string }) => d.slug === c.slug)), 'no repeats across pages');
  });
});

describe('activities directory and joining', () => {
  let organiser: { token: string; id: string };
  let slug = '';
  test('All, Upcoming, Following and country filters show real activities only', async () => {
    organiser = await api.register(`r20a${stamp}`);
    const group = await prisma.community.findFirstOrThrow({ where: { parent: { slug: 'football-tanzania' }, name: 'Arusha Football' } });
    await req('POST', `/community/xp/communities/${group.slug}/join`, organiser.token);
    // Picked days are East Africa days (UTC+3), the product's day. The activity starts at 01:30 EAT
    // the day after tomorrow, which is 22:30 UTC tomorrow, so the date filter below is checked across
    // the hours where the UTC and East Africa dates differ, whatever hour the test runs at. The days
    // are worked out once, so passing midnight during the test cannot move them.
    const eatDay = (days: number) => new Date(Date.now() + 3 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);
    const [tomorrowOnly, dayAfter] = [eatDay(1), eatDay(2)];
    const made = await req('POST', `/community/xp/groups/${group.slug}/activities`, organiser.token, { title: `Arusha Saturday kickabout ${stamp}`, description: 'Friendly game, all levels. Bring water.', startsAt: new Date(`${dayAfter}T01:30:00+03:00`).toISOString(), meetingPoint: 'Sheikh Amri Abeid Stadium', capacity: 2 });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    slug = made.body.slug;
    const all = await req('GET', '/public/xp/activities?filter=upcoming&country=TZ');
    const hit = all.body.items.find((a: { slug: string }) => a.slug === slug);
    assert.ok(hit, 'listed');
    assert.equal(hit.joined, 0, 'nobody invented');
    assert.equal(hit.capacity, 2);
    const ke = await req('GET', '/public/xp/activities?country=KE');
    assert.ok(!ke.body.items.some((a: { slug: string }) => a.slug === slug));
    const anon = await req('GET', '/public/xp/activities?filter=following');
    assert.equal(anon.body.needsSignIn, true);
    const fan = await api.register(`r20f${stamp}`);
    await req('POST', `/social/follows/${organiser.id}`, fan.token);
    const following = await req('GET', '/public/xp/activities?filter=following', fan.token);
    const viaGroup = await req('GET', '/public/xp/activities?filter=following', organiser.token);
    assert.ok(viaGroup.body.items.some((a: { slug: string }) => a.slug === slug), 'activities of my groups');
    if (following.status === 200 && (await prisma.follow.count({ where: { followerId: fan.id } }))) assert.ok(following.body.items.some((a: { slug: string }) => a.slug === slug), 'activities by people I follow');
    const dated = await req('GET', `/public/xp/activities?from=${tomorrowOnly}&to=${tomorrowOnly}`);
    assert.ok(!dated.body.items.some((a: { slug: string }) => a.slug === slug), 'date filter');
    const onItsDay = await req('GET', `/public/xp/activities?from=${dayAfter}&to=${dayAfter}`);
    assert.ok(onItsDay.body.items.some((a: { slug: string }) => a.slug === slug), 'date filter: listed on its own East Africa day');
  });

  test('joining an activity does not join a community or group, cannot be done twice, and respects capacity', async () => {
    const a = await prisma.activity.findUniqueOrThrow({ where: { slug } });
    const p1 = await api.register(`r20p${stamp}`);
    const p2 = await api.register(`r20q${stamp}`);
    const j1 = await req('POST', `/community/activities/${slug}/join`, p1.token);
    assert.ok(j1.status < 300, JSON.stringify(j1.body));
    const again = await req('POST', `/community/activities/${slug}/join`, p1.token);
    assert.ok(again.status < 300 || again.status === 409);
    assert.equal(await prisma.activityParticipant.count({ where: { activityId: a.id, userId: p1.id } }), 1, 'no duplicates');
    assert.equal(await prisma.communityMember.count({ where: { userId: p1.id } }), 0, 'no community or group joined');
    await req('POST', `/community/activities/${slug}/join`, p2.token);
    const p3 = await api.register(`r20r${stamp}`);
    await req('POST', `/community/activities/${slug}/join`, p3.token);
    assert.ok(await prisma.activityParticipant.count({ where: { activityId: a.id, status: 'APPROVED' } }) <= 2, 'capacity enforced');
    const detail = await req('GET', `/public/activities/${slug}`);
    assert.equal(detail.body.host.group.name, 'Arusha Football');
    assert.equal(detail.body.host.group.parent.slug, 'football-tanzania');
  });

  test('only the team can feature an activity, and it is audited', async () => {
    const a = await prisma.activity.findUniqueOrThrow({ where: { slug } });
    assert.equal((await req('POST', `/cc/xp/activities/${a.id}/feature`, organiser.token, { featured: true })).status, 403);
    assert.equal((await req('POST', `/cc/xp/activities/${a.id}/feature`, admin, { featured: true })).status, 200);
    assert.equal((await prisma.activity.findUniqueOrThrow({ where: { id: a.id } })).featured, true);
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'ACTIVITY_FEATURED', entityId: a.id } }));
    const list = await req('GET', '/cc/xp/activities', admin);
    assert.ok(list.body.items.some((x: { id: string; featured: boolean }) => x.id === a.id && x.featured));
  });

  test('the team edits a community description', async () => {
    const r = await req('POST', '/cc/xp/communities/football-tanzania/details', admin, { summary: 'Football across Tanzania.' });
    assert.equal(r.status, 200);
    assert.equal((await prisma.community.findUniqueOrThrow({ where: { slug: 'football-tanzania' } })).summary, 'Football across Tanzania.');
    assert.equal((await req('POST', '/cc/xp/communities/football-tanzania/details', organiser.token, { summary: 'x' })).status, 403);
  });
});

describe('Teams & Clubs live data', () => {
  test('without a provider key nothing is invented: every live answer says unavailable', async () => {
    delete process.env.API_FOOTBALL_KEY;
    const status = await req('GET', '/public/sports/status');
    assert.equal(status.body.connected, false);
    for (const path of ['/public/sports/live', '/public/sports/fixtures', '/public/sports/standings/premier-league', '/public/sports/leagues/premier-league', '/public/sports/teams/33']) {
      const r = await req('GET', path);
      assert.equal(r.status, 200, path);
      assert.equal(r.body.available, false, path);
      assert.ok(!('items' in r.body) && !('groups' in r.body), `${path}: no data`);
    }
    const leagues = await req('GET', '/public/sports/leagues');
    assert.ok(leagues.body.items.some((l: { slug: string; logo: null }) => l.slug === 'premier-league' && l.logo === null));
  });

  test('with a provider, live scores, fixtures, standings and teams come from it (and are cached)', async () => {
    process.env.API_FOOTBALL_KEY = 'test-key';
    let calls = 0;
    const fx = (id: number, short: string, elapsed: number | null, gh: number | null, ga: number | null) => ({ fixture: { id, date: '2026-12-01T16:00:00+03:00', status: { short, long: short, elapsed }, venue: { name: 'Old Trafford', city: 'Manchester' } }, league: { id: 39, name: 'Premier League', logo: 'https://media.api-sports.io/football/leagues/39.png', round: 'Regular Season - 14' }, teams: { home: { id: 33, name: 'Manchester United', logo: 'mu.png', winner: null }, away: { id: 40, name: 'Liverpool', logo: 'lfc.png', winner: null } }, goals: { home: gh, away: ga } });
    setSportsFetch(async (url) => {
      calls += 1;
      const u = new URL(String(url));
      const p = u.pathname + u.search;
      if (p.startsWith('/leagues?id=')) return json({ response: [{ league: { id: Number(u.searchParams.get('id')), name: 'L', type: 'League', logo: 'logo.png' }, country: { name: 'England', flag: null }, seasons: [{ year: 2026, current: true }] }] });
      if (p.startsWith('/leagues?country=')) return json({ response: [] });
      if (p.startsWith('/leagues?team=')) return json({ response: [{ league: { id: 39, name: 'Premier League', type: 'League', logo: 'l.png' }, country: { name: 'England', flag: null }, seasons: [] }] });
      if (p === '/fixtures?live=all') return json({ response: [fx(1, '2H', 67, 1, 2), { ...fx(2, '1H', 12, 0, 0), league: { id: 9999, name: 'Unfollowed', logo: '' } }] });
      if (p.startsWith('/fixtures?date=')) return json({ response: [fx(3, 'NS', null, null, null), fx(4, 'FT', 90, 3, 1)] });
      if (p.startsWith('/fixtures?league=') || p.startsWith('/fixtures?team=')) return json({ response: [fx(5, p.includes('next') ? 'NS' : 'FT', null, 2, 2)] });
      if (p.startsWith('/standings')) return json({ response: [{ league: { standings: [[{ rank: 1, team: { id: 40, name: 'Liverpool', logo: 'lfc.png' }, points: 34, goalsDiff: 20, group: 'Premier League', form: 'WWDWW', all: { played: 14, win: 11, draw: 1, lose: 2, goals: { for: 30, against: 10 } } }]] } }] });
      if (p.startsWith('/teams?league=')) return json({ response: [{ team: { id: 40, name: 'Liverpool', logo: 'lfc.png', country: 'England' } }] });
      if (p.startsWith('/teams?id=')) return json({ response: [{ team: { id: 33, name: 'Manchester United', logo: 'mu.png', country: 'England', founded: 1878, code: 'MUN' }, venue: { name: 'Old Trafford', city: 'Manchester', capacity: 74000 } }] });
      if (p.startsWith('/players/squads')) return json({ response: [{ players: [{ id: 7, name: 'A Player', age: 24, number: 7, position: 'Attacker', photo: 'p.png' }] }] });
      if (p.startsWith('/teams?search=')) return json({ response: [{ team: { id: 33, name: 'Manchester United', logo: 'mu.png', country: 'England' } }] });
      return json({ errors: { endpoint: 'unknown' }, response: [] });
    });
    const live = await req('GET', '/public/sports/live');
    assert.equal(live.body.available, true);
    assert.equal(live.body.items.length, 1, 'only followed competitions');
    assert.equal(live.body.items[0].minute, 67);
    assert.equal(live.body.items[0].live, true);
    assert.deepEqual(live.body.items[0].score, { home: 1, away: 2 });
    assert.equal(live.body.items[0].league.slug, 'premier-league');
    const fixtures = await req('GET', '/public/sports/fixtures?date=2026-12-01&league=premier-league');
    assert.deepEqual(fixtures.body.items.map((f: { status: string }) => f.status).sort(), ['FT', 'NS']);
    const table = await req('GET', '/public/sports/standings/premier-league');
    assert.equal(table.body.groups[0].rows[0].team.name, 'Liverpool');
    assert.equal(table.body.groups[0].rows[0].points, 34);
    const league = await req('GET', '/public/sports/leagues/premier-league');
    assert.equal(league.body.teams[0].name, 'Liverpool');
    assert.equal(league.body.upcoming.length, 1);
    const team = await req('GET', '/public/sports/teams/33');
    assert.equal(team.body.team.founded, 1878);
    assert.equal(team.body.squad[0].position, 'Attacker');
    assert.equal(team.body.competitions[0].slug, 'premier-league');
    const search = await req('GET', '/public/sports/search?q=manch');
    assert.equal(search.body.teams[0].id, 33);
    const before = calls;
    await req('GET', '/public/sports/live');
    assert.equal(calls, before, 'answers are cached');
    assert.equal((await req('GET', '/public/sports/leagues/not-a-league')).status, 404);
  });

  test('after a restart, live scores need one request: no looking up every league first', async () => {
    process.env.API_FOOTBALL_KEY = 'test-key';
    const paths: string[] = [];
    setSportsFetch(async (url) => {
      const u = new URL(String(url));
      paths.push(u.pathname + u.search);
      if (u.pathname === '/fixtures' && u.searchParams.get('live') === 'all') return json({ response: [{ fixture: { id: 9, date: '2026-12-01T16:00:00+03:00', status: { short: '1H', long: 'First Half', elapsed: 20 } }, league: { id: 2, name: 'UEFA Champions League', logo: '' }, teams: { home: { id: 1, name: 'A', logo: '', winner: null }, away: { id: 2, name: 'B', logo: '', winner: null } }, goals: { home: 0, away: 0 } }] });
      return json({ errors: { plan: 'Free plans do not have access to this.' }, response: [] });
    });
    const live = await req('GET', '/public/sports/live');
    assert.equal(live.body.available, true);
    assert.equal(live.body.items.length, 1);
    assert.equal(live.body.items[0].league.slug, 'uefa-champions-league');
    assert.equal(paths[0], '/fixtures?live=all', 'the scores are asked for first');
    // A request the plan cannot answer does not stop the others.
    await req('GET', '/public/sports/fixtures?date=2020-01-01');
    setSportsFetch(async (url) => (String(url).includes('live=all') ? json({ response: [] }) : json({ errors: { plan: 'x' }, response: [] })));
    assert.equal((await req('GET', '/public/sports/live')).body.available, true);
  });

  test('when the provider refuses, the page says so instead of showing anything', async () => {
    process.env.API_FOOTBALL_KEY = 'test-key';
    setSportsFetch(async () => json({ errors: { token: 'Your subscription does not cover this.' }, response: [] }));
    const r = await req('GET', '/public/sports/live');
    assert.equal(r.body.available, false);
    assert.match(r.body.reason, /refused/);
  });
});
