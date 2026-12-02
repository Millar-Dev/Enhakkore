import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { io as connect, type Socket } from 'socket.io-client';
import { createApp } from '../src/app';
import { attachRealtime } from '../src/realtime/socket';
import { liveTick } from '../src/services/liveFeed';
import { setSportsFetch } from '../src/services/liveSports';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/** R23: real-time scores pushed over the public /sports channel; match centre; other sports; organiser live score. */
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
let api: Api;
let server: http.Server;
let rtUrl = '';
const stamp = Date.now().toString(36).slice(-5);
const req = (method: string, p: string, token?: string, body?: unknown) => api.request(method, p, { token, body });
const sockets: Socket[] = [];

function client() {
  const s = connect(`${rtUrl}/sports`, { path: '/realtime', transports: ['websocket'], forceNew: true });
  sockets.push(s);
  return new Promise<Socket>((resolve) => s.on('connect', () => resolve(s)));
}
const next = <T>(s: Socket, event: string, ms = 3000) => new Promise<T>((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`no ${event}`)), ms);
  s.once(event, (p: T) => { clearTimeout(t); resolve(p); });
});
const settle = () => new Promise((r) => setTimeout(r, 80));

let goals = [0, 0];
let minute = 10;
const fx = (id: number) => ({ fixture: { id, date: '2026-12-02T16:00:00+03:00', status: { short: '1H', long: 'First Half', elapsed: minute }, venue: { name: 'Benjamin Mkapa', city: 'Dar es Salaam' } }, league: { id: 39, name: 'Premier League', logo: 'l.png', round: 'Regular Season - 15' }, teams: { home: { id: 33, name: 'Manchester United', logo: 'mu.png' }, away: { id: 40, name: 'Liverpool', logo: 'lfc.png' } }, goals: { home: goals[0], away: goals[1] } });

before(async () => {
  api = await startApi();
  server = http.createServer(createApp());
  attachRealtime(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  rtUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.API_FOOTBALL_KEY = 'test-key';
  await prisma.platformSetting.deleteMany({ where: { key: { startsWith: 'sports.ids.' } } });
  setSportsFetch(mock);
});
const mock = async (url: string | URL | Request) => {
    const u = new URL(String(url));
    const p = u.pathname + u.search;
    if (u.host.startsWith('v1.basketball')) {
      if (p.startsWith('/leagues?search=')) { const q = u.searchParams.get('search')!; return json({ response: [{ id: q === 'NBA' ? 12 : 900 + q.length, name: q, country: { name: q === 'NBA' ? 'USA' : 'World' } }] }); }
      if (p.startsWith('/games?date=')) return json({ response: [{ id: 501, date: '2026-12-02T03:00:00+03:00', status: { short: 'Q3', long: 'Quarter 3', timer: '7' }, league: { id: 12, name: 'NBA', logo: 'nba.png' }, teams: { home: { id: 1, name: 'Lakers', logo: 'lal.png' }, away: { id: 2, name: 'Celtics', logo: 'bos.png' } }, scores: { home: { total: 71 }, away: { total: 68 } } }, { id: 502, date: '2026-12-02T05:00:00+03:00', status: { short: 'NS', long: 'Not Started' }, league: { id: 99, name: 'Other', logo: '' }, teams: { home: { id: 3, name: 'A', logo: '' }, away: { id: 4, name: 'B', logo: '' } }, scores: { home: null, away: null } }] });
      if (p.startsWith('/standings')) return json({ response: [[{ position: 1, team: { id: 2, name: 'Celtics', logo: 'bos.png' }, games: { played: 20, win: { total: 16 }, lose: { total: 4 } }, points: { for: 2300, against: 2100 }, group: { name: 'Eastern Conference' } }]] });
      return json({ response: [] });
    }
    if (p.startsWith('/leagues?id=')) return json({ response: [{ league: { id: Number(u.searchParams.get('id')), name: 'L', type: 'League', logo: 'l.png' }, country: { name: 'England', flag: null }, seasons: [{ year: 2026, current: true }] }] });
    if (p.startsWith('/fixtures?live=all')) return json({ response: [fx(1)] });
    if (p.startsWith('/fixtures?id=')) return json({ response: [{ ...fx(Number(u.searchParams.get('id'))), events: [{ time: { elapsed: 8, extra: null }, team: { id: 33, name: 'Manchester United' }, player: { name: 'A Striker' }, assist: { name: 'A Winger' }, type: 'Goal', detail: 'Normal Goal' }], lineups: [{ team: { id: 33, name: 'Manchester United', logo: 'mu.png' }, formation: '4-2-3-1', coach: { name: 'A Coach' }, startXI: [{ player: { name: 'A Keeper', number: 1, pos: 'G' } }], substitutes: [] }], statistics: [{ team: { id: 33, name: 'Manchester United' }, statistics: [{ type: 'Ball Possession', value: '55%' }] }, { team: { id: 40, name: 'Liverpool' }, statistics: [{ type: 'Ball Possession', value: '45%' }] }] }] });
    return json({ response: [] });
};
after(async () => {
  for (const s of sockets) s.close();
  setSportsFetch(null);
  delete process.env.API_FOOTBALL_KEY;
  await new Promise((r) => server.close(r));
  await api.close();
});

describe('real-time scores', () => {
  test('watchers of live:football get the list, then only changes, with a goal event', async () => {
    const s = await client();
    s.emit('watch', 'live:football');
    await settle();
    const first = next<{ items: { minute: number }[]; changed: number[]; goals: unknown[] }>(s, 'scores');
    await liveTick();
    const a = await first;
    assert.equal(a.items[0]!.minute, 10);
    minute = 34; goals = [1, 0];
    setSportsFetch(mock); // a new provider answer (the 12-second cache is cleared)
    const second = next<{ changed: number[]; goals: { home: string; score: { home: number } }[] }>(s, 'scores');
    await liveTick();
    const b = await second;
    assert.deepEqual(b.changed, [1]);
    assert.equal(b.goals[0]!.home, 'Manchester United');
    assert.equal(b.goals[0]!.score.home, 1);
    // Nothing changed → nothing is pushed.
    setSportsFetch(mock);
    let pushed = false;
    s.once('scores', () => { pushed = true; });
    await liveTick();
    await settle();
    assert.equal(pushed, false, 'unchanged scores are not pushed again');
    s.emit('unwatch', 'live:football');
  });

  test('match centre: REST and live push carry events, lineups and statistics', async () => {
    const r = await req('GET', '/public/sports/match/77');
    assert.equal(r.status, 200);
    assert.equal(r.body.events[0].player, 'A Striker');
    assert.equal(r.body.lineups[0].formation, '4-2-3-1');
    assert.equal(r.body.statistics[1].items[0].value, '45%');
    const s = await client();
    s.emit('watch', 'match:football:77');
    await settle();
    const m = next<{ fixture: { id: number } }>(s, 'match');
    await liveTick();
    assert.equal((await m).fixture.id, 77);
    assert.equal((await req('GET', '/public/sports/match/abc')).status, 404);
  });

  test('other sports: games, live and standings from the same provider; unknown sports 404', async () => {
    const sports = await req('GET', '/public/sports/sports');
    assert.ok(sports.body.items.some((x: { key: string }) => x.key === 'basketball'));
    const live = await req('GET', '/public/sports/s/basketball/live');
    assert.equal(live.body.items.length, 1);
    assert.deepEqual(live.body.items[0].score, { home: 71, away: 68 });
    assert.equal(live.body.items[0].league.slug, 'nba');
    const games = await req('GET', '/public/sports/s/basketball/games?date=2026-12-02');
    assert.equal(games.body.items.length, 1, 'followed leagues only by default');
    const all = await req('GET', '/public/sports/s/basketball/games?date=2026-12-02&all=1');
    assert.equal(all.body.items.length, 2);
    const table = await req('GET', '/public/sports/s/basketball/standings/nba');
    assert.equal(table.status, 200, JSON.stringify(table.body));
    assert.equal((await req('GET', '/public/sports/s/curling/live')).status, 404);
  });

  test('organiser live score: +1 makes the match live and reaches viewers instantly; only the organiser may', async () => {
    const org = await api.register(`lv${stamp}`);
    const made = await req('POST', '/community/sports/competitions', org.token, { name: `Moshi Live Cup ${stamp}`, kind: 'COMMUNITY', countryCode: 'TZ', teams: ['Pasua FC', 'Rau Stars'] });
    const slug = made.body.slug as string;
    const d = await req('GET', `/public/sports/local/${slug}`);
    const [a, b] = d.body.teams;
    const m = await req('POST', `/community/sports/competitions/${slug}/matches`, org.token, { homeTeamId: a.id, awayTeamId: b.id, kickoffAt: new Date(Date.now() + 3600_000).toISOString() });
    const s = await client();
    s.emit('watch', `local:${slug}`);
    s.emit('watch', 'live:local');
    await settle();
    const local = next<unknown>(s, 'local');
    const scores = next<{ items: { score: { home: number } }[] }>(s, 'scores');
    const other = await api.register(`lx${stamp}`);
    assert.equal((await req('POST', `/community/sports/competitions/${slug}/matches/${m.body.id}/score`, other.token, { side: 'home', delta: 1 })).status, 403);
    const up = await req('POST', `/community/sports/competitions/${slug}/matches/${m.body.id}/score`, org.token, { side: 'home', delta: 1 });
    assert.equal(up.status, 200, JSON.stringify(up.body));
    await local;
    assert.equal((await scores).items[0]!.score.home, 1);
    const after = await req('GET', `/public/sports/local/${slug}`);
    const fx1 = after.body.fixtures.find((f: { matchId: string }) => f.matchId === m.body.id);
    assert.equal(fx1.live, true);
    assert.deepEqual(fx1.score, { home: 1, away: 0 });
    await req('POST', `/community/sports/competitions/${slug}/matches/${m.body.id}/score`, org.token, { side: 'away', delta: -1 });
    const again = await req('GET', `/public/sports/local/${slug}`);
    assert.equal(again.body.fixtures.find((f: { matchId: string }) => f.matchId === m.body.id).score.away, 0, 'never below zero');
  });
});
void ACCOUNTS;
