import { DEFAULT_TIMEZONE, FOOTBALL_LEAGUES, addLocalDays, isOnLocalDay, utcDaysOverlapping, zonedDate } from '@enhakkore/shared';
import { readJsonSetting, writeJsonSetting } from '../lib/json';
import * as sdb from './sportsDb';
import { paidSportsDbKey } from './worldClubs';

/**
 * Live football data for Teams & Clubs: live scores, fixtures, results,
 * standings, teams and squads, from API-Football (api-sports.io).
 *
 * The key stays on the server (API_FOOTBALL_KEY). Every answer is cached so a
 * small plan goes far: live scores for a minute, fixtures and standings for a
 * few minutes, teams for a day. Nothing is ever invented: without a key, or
 * when the provider fails, callers get "not available" and say so.
 */

const BASE = 'https://v3.football.api-sports.io';
type Fetch = typeof fetch;
let http: Fetch = (...args) => fetch(...args);
/** Tests replace the network with recorded answers. */
export function setSportsFetch(next: Fetch | null) {
  http = next ?? ((...args) => fetch(...args));
  cache.clear();
  inflight.clear();
  recent.length = 0;
  pausedUntil = 0;
  quota.perMinute = null;
  quota.perDay = null;
  quota.remainingToday = null;
  stored = null;
  lastLeague.clear();
  lastProblem = null;
}
/** TheSportsDB (paid key) is used when its key is set, unless SPORTS_PROVIDER=api-football. */
export const usingSportsDb = () => !!paidSportsDbKey() && process.env.SPORTS_PROVIDER !== 'api-football';
export const sportsProvider = () => (usingSportsDb() ? 'TheSportsDB' : 'API-Football');
export const sportsConnected = () => usingSportsDb() || !!process.env.API_FOOTBALL_KEY;
/** Runs the TheSportsDB version, turning its failures into the usual "not available". */
async function viaSdb<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (error) {
    if (error instanceof sdb.SportsDbUnavailable) throw new SportsUnavailable(error.message);
    throw error;
  }
}

export class SportsUnavailable extends Error {}

const cache = new Map<string, { at: number; ttl: number; value: unknown }>();

/**
 * The plan's limits, as the provider reports them on every answer
 * (per minute and per day). Requests are kept under them: when the minute's
 * or the day's allowance is used up, callers get the last good answer or
 * "not available", instead of the provider refusing and the page going blank.
 */
export const quota = { perMinute: null as number | null, perDay: null as number | null, remainingToday: null as number | null };
const recent: number[] = [];
/** After the provider refuses (limit reached, account paused), stay quiet for a while instead of retrying. */
let pausedUntil = 0;
/** The provider's last refusal, for the status page and the logs (never the key). */
export let lastProblem: string | null = null;
let lastSent = 0;
function headerNumber(r: Response, ...names: string[]) {
  for (const n of names) {
    const v = r.headers?.get?.(n);
    if (v != null && v !== '' && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
}
function allowanceLeft() {
  const now = Date.now();
  while (recent.length && now - recent[0]! > 60_000) recent.shift();
  if (now < pausedUntil) return false;
  // The limit the provider reported, else one set by hand, else the free plan's 10 a minute.
  const fallback = process.env.NODE_ENV === 'test' ? null : 10;
  const perMinute = quota.perMinute ?? (Number(process.env.SPORTS_REQUESTS_PER_MINUTE) || fallback);
  if (perMinute && recent.length >= perMinute) return false;
  // Never more than one request at a time to the provider within a second (no bursts).
  if (process.env.NODE_ENV !== 'test' && recent.length && now - recent[recent.length - 1]! < 1_000) return false;
  if (quota.remainingToday !== null && quota.remainingToday <= 0) return false;
  return true;
}
export async function providerGet<T>(path: string, ttlSeconds: number, base = BASE): Promise<T> {
  return get<T>(path, ttlSeconds, base);
}
/** Requests on their way, by address: callers asking for the same list together share one request. */
const inflight = new Map<string, Promise<unknown>>();
function get<T>(path: string, ttlSeconds: number, base = BASE): Promise<T> {
  if (!process.env.API_FOOTBALL_KEY) return Promise.reject(new SportsUnavailable('Live sports data is not connected yet.'));
  const key = `${base}${path}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < Math.min(hit.ttl, ttlSeconds) * 1000) return Promise.resolve(hit.value as T);
  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;
  const request = fetchList<T>(path, ttlSeconds, base).finally(() => inflight.delete(key));
  inflight.set(key, request);
  return request;
}
async function fetchList<T>(path: string, ttlSeconds: number, base = BASE): Promise<T> {
  if (!process.env.API_FOOTBALL_KEY) throw new SportsUnavailable('Live sports data is not connected yet.');
  const key = `${base}${path}`;
  const hit = cache.get(key);
  // The shorter of the freshness it was kept with and the one asked for now: a list kept as a
  // coming day (ten minutes) is fetched again once midnight makes it today (live).
  if (hit && Date.now() - hit.at < Math.min(hit.ttl, ttlSeconds) * 1000) return hit.value as T;
  // No bursts: at most one request a second to the provider (waits up to a second).
  if (process.env.NODE_ENV !== 'test') {
    while (Date.now() - lastSent < 1_000) await new Promise((r) => setTimeout(r, 1_000 - (Date.now() - lastSent) + 5));
    lastSent = Date.now();
  }
  if (!allowanceLeft()) {
    if (hit) return hit.value as T;
    throw new SportsUnavailable('The live sports plan’s request allowance is used up for now. Try again shortly.');
  }
  recent.push(Date.now());
  let response: Response;
  try {
    response = await http(`${base}${path}`, { headers: { 'x-apisports-key': process.env.API_FOOTBALL_KEY!, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
  } catch (error) {
    if (hit) return hit.value as T; // the provider is unreachable: last good answer
    throw new SportsUnavailable(`The live sports service did not answer (${(error as Error).message}).`);
  }
  const perMinute = headerNumber(response, 'x-ratelimit-limit');
  const perDay = headerNumber(response, 'x-ratelimit-requests-limit');
  const remainingToday = headerNumber(response, 'x-ratelimit-requests-remaining');
  if (perMinute) quota.perMinute = perMinute;
  if (perDay) quota.perDay = perDay;
  if (remainingToday !== null) quota.remainingToday = remainingToday;
  const body = (await response.json().catch(() => ({}))) as { response?: T; errors?: unknown };
  const errors = body.errors && (Array.isArray(body.errors) ? body.errors.length : Object.keys(body.errors as object).length);
  if (!response.ok || errors || body.response === undefined) {
    // Only a refusal about the account or its limits pauses requests (for 2 minutes). A request the
    // plan cannot answer (a date or season outside the plan) fails alone; the rest keep working.
    const text = JSON.stringify(body.errors ?? '').toLowerCase();
    const accountProblem = response.status === 429 || response.status === 401 || response.status === 403 || /ratelimit|too many|requests|token|key|account|suspend|subscription/.test(text);
    if (process.env.NODE_ENV !== 'test' && accountProblem) pausedUntil = Date.now() + 2 * 60_000;
    lastProblem = `${new Date().toISOString()} ${response.status} ${text.slice(0, 200)}`;
    if (hit) return hit.value as T;
    throw new SportsUnavailable(`The live sports service refused the request${errors ? `: ${JSON.stringify(body.errors).slice(0, 160)}` : ''}.`);
  }
  if (cache.size > 800) cache.clear();
  cache.set(key, { at: Date.now(), ttl: ttlSeconds, value: body.response });
  return body.response;
}

/**
 * The provider account's state, read once at start (the /status call does not
 * count against the plan): logged so a missing or paused key shows in the logs.
 */
export async function logSportsStatus() {
  if (usingSportsDb()) {
    console.log('[sports] live scores, fixtures and standings from TheSportsDB (paid key)');
    sdb.startFixtureWarmup();
    sdb.startCoverageAudit();
    return;
  }
  if (!process.env.API_FOOTBALL_KEY) { console.warn('[sports] API_FOOTBALL_KEY is not set: Teams & Clubs has no live data.'); return; }
  try {
    const r = await http(`${BASE}/status`, { headers: { 'x-apisports-key': process.env.API_FOOTBALL_KEY!, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
    const b = (await r.json().catch(() => ({}))) as { response?: { subscription?: { plan?: string; active?: boolean; end?: string }; requests?: { current?: number; limit_day?: number } }; errors?: unknown };
    const errs = b.errors && (Array.isArray(b.errors) ? b.errors.length : Object.keys(b.errors as object).length);
    if (!r.ok || errs) { console.warn(`[sports] provider refused the key (${r.status}): ${JSON.stringify(b.errors).slice(0, 200)}`); return; }
    const sub = b.response?.subscription; const req = b.response?.requests;
    console.log(`[sports] connected: plan ${sub?.plan ?? '?'}, active ${sub?.active ?? '?'}, ends ${sub?.end ?? '?'}, requests today ${req?.current ?? '?'} of ${req?.limit_day ?? '?'}`);
    if (req?.limit_day != null && req.current != null) quota.remainingToday = Math.max(0, req.limit_day - req.current);
  } catch (error) { console.warn(`[sports] provider did not answer: ${(error as Error).message}`); }
}

/* --------------------------------- Leagues -------------------------------- */

/** Provider ids for the big competitions; the others are looked up by country once and remembered. */
const KNOWN: Record<string, number> = { 'premier-league': 39, 'la-liga': 140, 'serie-a': 135, bundesliga: 78, 'ligue-1': 61, 'uefa-champions-league': 2, 'uefa-europa-league': 3, 'caf-champions-league': 12, 'caf-confederation-cup': 20, 'fa-cup': 45, 'copa-del-rey': 143, 'coppa-italia': 137, 'dfb-pokal': 81, 'coupe-de-france': 66, 'fifa-world-cup': 1, 'africa-cup-of-nations': 6, 'fifa-club-world-cup': 15 };
/** Competitions found by country: the provider's type and a name pattern. */
const LOOKUP: Record<string, { type: 'league' | 'cup'; re: RegExp }> = { 'tff-championship': { type: 'league', re: /championship|first league|ligi daraja/i }, 'tanzania-fa-cup': { type: 'cup', re: /fa cup|federation|asfc|cup/i } };
const COUNTRY_NAME: Record<string, string> = { TZ: 'Tanzania', KE: 'Kenya', UG: 'Uganda', NG: 'Nigeria', ZA: 'South-Africa', GB: 'England', DE: 'Germany', ES: 'Spain', IT: 'Italy', FR: 'France' };
const MAP_KEY = 'sports.leagueIds';

interface ProviderLeague { league: { id: number; name: string; type: string; logo: string }; country: { name: string; flag: string | null }; seasons: { year: number; current: boolean }[] }

export interface LeagueInfo { slug: string; name: string; shortName: string | null; level: string; country: string | null; id: number | null; season: number | null; logo: string | null }

async function providerIdFor(slug: string): Promise<number | null> {
  if (KNOWN[slug]) return KNOWN[slug]!;
  const map = await readJsonSetting<Record<string, number | null>>(MAP_KEY, {});
  if (slug in map) return map[slug] ?? null;
  const l = FOOTBALL_LEAGUES.find((x) => x.slug === slug);
  if (!l?.country) return null;
  const hint = LOOKUP[slug];
  const list = await get<ProviderLeague[]>(`/leagues?country=${encodeURIComponent(COUNTRY_NAME[l.country] ?? l.country)}&type=${hint?.type ?? 'league'}`, 86_400);
  // The top division: the current league whose name looks like the premier one, else the first.
  const top = hint ? list.find((x) => hint.re.test(x.league.name)) : list.find((x) => /premier|ligi kuu|super|npfl|professional/i.test(x.league.name)) ?? list[0];
  const id = top?.league.id ?? null;
  await writeJsonSetting(MAP_KEY, { ...map, [slug]: id });
  return id;
}

/** The last good answer for each league, kept in memory and in the database (a restart costs no requests). */
const lastLeague = new Map<string, LeagueInfo>();
const INFO_KEY = 'sports.leagueInfo';
let stored: Record<string, LeagueInfo & { at: number }> | null = null;
async function storedInfo() {
  if (!stored) stored = await readJsonSetting<Record<string, LeagueInfo & { at: number }>>(INFO_KEY, {}).catch(() => ({}));
  return stored;
}

export async function leagueInfo(slug: string): Promise<LeagueInfo> {
  if (usingSportsDb()) return viaSdb(() => sdb.leagueInfo(slug));
  const l = FOOTBALL_LEAGUES.find((x) => x.slug === slug);
  if (!l) throw new SportsUnavailable('Unknown league.');
  const saved = (await storedInfo())[slug];
  // Seasons change once a year: the saved answer is good for a day.
  if (saved && saved.id && Date.now() - saved.at < 86_400_000) { lastLeague.set(slug, saved); return saved; }
  try {
    const id = await providerIdFor(slug);
    if (!id) return { slug, name: l.name, shortName: l.shortName, level: l.level, country: l.country, id: null, season: null, logo: null };
    const [info] = await get<ProviderLeague[]>(`/leagues?id=${id}`, 86_400);
    const season = info?.seasons.find((s) => s.current)?.year ?? info?.seasons.at(-1)?.year ?? null;
    const out = { slug, name: l.name, shortName: l.shortName, level: l.level, country: l.country, id, season, logo: info?.league.logo ?? null };
    lastLeague.set(slug, out);
    const all = await storedInfo();
    all[slug] = { ...out, at: Date.now() };
    await writeJsonSetting(INFO_KEY, all).catch(() => undefined);
    return out;
  } catch (error) {
    if (saved) return saved; // an older answer beats none
    throw error;
  }
}

/** One league after another, so the plan's per-minute limit is respected. */
export async function allLeagues() {
  if (usingSportsDb()) return viaSdb(() => sdb.allLeagues());
  const out: LeagueInfo[] = [];
  for (let i = 0; i < FOOTBALL_LEAGUES.length; i += 1) {
    const batch = FOOTBALL_LEAGUES.slice(i, i + 1);
    out.push(...(await Promise.all(batch.map((l) => leagueInfo(l.slug).catch(() => lastLeague.get(l.slug) ?? ({ slug: l.slug, name: l.name, shortName: l.shortName, level: l.level, country: l.country, id: null, season: null, logo: null } as LeagueInfo))))));
  }
  return out;
}

/* -------------------------------- Fixtures -------------------------------- */

interface ProviderFixture {
  fixture: { id: number; date: string; status: { short: string; long: string; elapsed: number | null }; venue?: { name: string | null; city: string | null } };
  league: { id: number; name: string; logo: string; round?: string };
  teams: { home: { id: number; name: string; logo: string; winner: boolean | null }; away: { id: number; name: string; logo: string; winner: boolean | null } };
  goals: { home: number | null; away: number | null };
}
export interface Fixture { id: number; date: string; status: string; statusText: string; minute: number | null; live: boolean; finished: boolean; league: { id: number; name: string; logo: string; slug: string | null; round: string | null; rank?: number }; home: { id: number; name: string; logo: string }; away: { id: number; name: string; logo: string }; score: { home: number | null; away: number | null }; venue: string | null }

/** A provider date ("2026-12-15T19:00:00+03:00") as ISO 8601 UTC, so dates from any source sort and compare the same. */
export function isoUtc(value: string): string {
  const t = new Date(value);
  return Number.isNaN(t.getTime()) ? value : t.toISOString();
}

const LIVE = new Set(['1H', 'HT', '2H', 'ET', 'BT', 'P', 'SUSP', 'INT', 'LIVE']);
const DONE = new Set(['FT', 'AET', 'PEN']);
function toFixture(f: ProviderFixture, slugOf: Map<number, string>): Fixture {
  return {
    id: f.fixture.id, date: isoUtc(f.fixture.date), status: f.fixture.status.short, statusText: f.fixture.status.long, minute: f.fixture.status.elapsed,
    live: LIVE.has(f.fixture.status.short), finished: DONE.has(f.fixture.status.short),
    league: { id: f.league.id, name: f.league.name, logo: f.league.logo, slug: slugOf.get(f.league.id) ?? null, round: f.league.round ?? null },
    home: { id: f.teams.home.id, name: f.teams.home.name, logo: f.teams.home.logo }, away: { id: f.teams.away.id, name: f.teams.away.name, logo: f.teams.away.logo },
    score: { home: f.goals.home, away: f.goals.away }, venue: [f.fixture.venue?.name, f.fixture.venue?.city].filter(Boolean).join(', ') || null,
  };
}
/**
 * Provider id → our league, with no request to the provider: the known ids,
 * plus those looked up before (saved). Fetching 24 leagues on every restart
 * used the free plan's whole minute and left every list empty.
 */
async function ourLeagueIds() {
  const map = new Map<number, string>();
  for (const [slug, id] of Object.entries(KNOWN)) map.set(id, slug);
  const found = await readJsonSetting<Record<string, number | null>>(MAP_KEY, {}).catch(() => ({} as Record<string, number | null>));
  for (const [slug, id] of Object.entries(found)) if (id) map.set(id, slug);
  for (const [slug, info] of Object.entries(await storedInfo())) if (info.id) map.set(info.id, slug);
  // Not yet looked up (Tanzania, Kenya…): look them up quietly in the background, a few a minute.
  void lookUpMissing(map);
  return map;
}
let lookingUp = false;
async function lookUpMissing(have: Map<number, string>) {
  if (lookingUp || !process.env.API_FOOTBALL_KEY) return;
  const known = new Set(have.values());
  const missing = FOOTBALL_LEAGUES.filter((l) => !known.has(l.slug));
  if (!missing.length) return;
  lookingUp = true;
  try { for (const l of missing.slice(0, 3)) await leagueInfo(l.slug).catch(() => undefined); } finally { lookingUp = false; }
}

/** Live matches in the followed competitions (refreshed every minute). */
export async function liveFixtures() {
  if (usingSportsDb()) return viaSdb(() => sdb.liveFixtures());
  const ours = await ourLeagueIds();
  const rows = await get<ProviderFixture[]>('/fixtures?live=all', 12);
  return rows.filter((f) => ours.has(f.league.id)).map((f) => toFixture(f, ours));
}

/**
 * How long a UTC day's list stays fresh, in seconds. Lists are asked for in UTC
 * (timezone=UTC) and cached per UTC day, the provider's own day (its daily
 * quota also resets at 00:00 UTC). Today's list is live; yesterday's stays live
 * until 03:00 UTC (matches that kicked off late are still being played after
 * midnight); then it is a past day (an hour). Coming days: ten minutes.
 */
function dayFreshness(date: string, live: number) {
  const now = Date.now();
  const today = zonedDate(now, 'UTC');
  if (date === today) return live;
  if (date > today) return 600;
  const lateMatchesStillOn = date === addLocalDays(today, -1) && now < Date.parse(`${today}T03:00:00Z`);
  return lateMatchesStillOn ? live : 3600;
}

/** One UTC day of fixtures (one request per UTC day, whatever the members' zones). */
function fixturesOnUtcDay(date: string) {
  return get<ProviderFixture[]>(`/fixtures?date=${date}&timezone=UTC`, dayFreshness(date, 20));
}

/** The member's local day `date` in `zone`, composed from the one or two overlapping UTC days. */
async function onLocalDay<T>(date: string, zone: string, utcDay: (d: string) => Promise<T[]>, when: (row: T) => string, idOf: (row: T) => number): Promise<T[]> {
  const days = utcDaysOverlapping(date, zone);
  const settled = await Promise.allSettled(days.map(utcDay));
  if (settled.every((r) => r.status === 'rejected')) throw (settled[0] as PromiseRejectedResult).reason;
  // A match listed on two UTC days (moved kick-off) is shown once.
  const seen = new Set<number>();
  return settled
    .flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    .filter((row) => isOnLocalDay(when(row), date, zone) && !seen.has(idOf(row)) && !!seen.add(idOf(row)));
}

/** All fixtures on the member's local day (in `zone`), filtered to the followed competitions. */
export async function fixturesOn(date: string, leagueSlug?: string, all = false, zone: string = DEFAULT_TIMEZONE) {
  if (usingSportsDb()) return viaSdb(() => sdb.fixturesOn(date, leagueSlug, all, zone));
  const ours = await ourLeagueIds();
  const rows = await onLocalDay(date, zone, fixturesOnUtcDay, (f) => f.fixture.date, (f) => f.fixture.id);
  const wanted = leagueSlug ? [...ours.entries()].find(([, s]) => s === leagueSlug)?.[0] : undefined;
  return rows.filter((f) => ours.has(f.league.id) && (!wanted || f.league.id === wanted)).map((f) => toFixture(f, ours)).sort((a, b) => a.date.localeCompare(b.date));
}

/* -------------------------------- Standings ------------------------------- */

interface ProviderStanding { rank: number; team: { id: number; name: string; logo: string }; points: number; goalsDiff: number; group: string; form: string | null; all: { played: number; win: number; draw: number; lose: number; goals: { for: number; against: number } } }
export interface StandingRow { rank: number; team: { id: number; name: string; logo: string }; played: number; won: number; drawn: number; lost: number; goalsFor: number; goalsAgainst: number; goalDifference: number; points: number; form: string | null; group: string }

export async function standings(slug: string) {
  if (usingSportsDb()) return viaSdb(() => sdb.standings(slug));
  const l = await leagueInfo(slug);
  if (!l.id || !l.season) return { league: l, groups: [] as { name: string; rows: StandingRow[] }[] };
  const data = await get<{ league: { standings: ProviderStanding[][] } }[]>(`/standings?league=${l.id}&season=${l.season}`, 900);
  const groups = (data[0]?.league.standings ?? []).map((table) => ({
    name: table[0]?.group ?? l.name,
    rows: table.map((r) => ({ rank: r.rank, team: r.team, played: r.all.played, won: r.all.win, drawn: r.all.draw, lost: r.all.lose, goalsFor: r.all.goals.for, goalsAgainst: r.all.goals.against, goalDifference: r.goalsDiff, points: r.points, form: r.form, group: r.group })),
  }));
  return { league: l, groups };
}

/** A competition's page: next fixtures, latest results, standings and teams. */
export async function leagueOverview(slug: string) {
  if (usingSportsDb()) return viaSdb(() => sdb.leagueOverview(slug));
  const l = await leagueInfo(slug);
  if (!l.id || !l.season) return { league: l, upcoming: [], results: [], teams: [] };
  const ours = await ourLeagueIds();
  const [next, last, teams] = await Promise.all([
    get<ProviderFixture[]>(`/fixtures?league=${l.id}&season=${l.season}&next=15&timezone=UTC`, 600),
    get<ProviderFixture[]>(`/fixtures?league=${l.id}&season=${l.season}&last=15&timezone=UTC`, 600),
    get<{ team: { id: number; name: string; logo: string; country: string } }[]>(`/teams?league=${l.id}&season=${l.season}`, 86_400),
  ]);
  return {
    league: l,
    upcoming: next.map((f) => toFixture(f, ours)),
    results: last.map((f) => toFixture(f, ours)).sort((a, b) => b.date.localeCompare(a.date)),
    teams: teams.map((t) => ({ id: t.team.id, name: t.team.name, logo: t.team.logo })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/**
 * A league page that says, part by part, what the provider really holds (see sportsDb.leaguePage).
 * The older provider has no seasons list; its page is described the same way.
 */
export async function leaguePage(slug: string, season?: string | null) {
  if (usingSportsDb()) return viaSdb(() => sdb.leaguePage(slug, season));
  const [o, t] = await Promise.all([leagueOverview(slug), standings(slug).catch(() => ({ groups: [] as { name: string; rows: StandingRow[] }[] }))]);
  const st = (n: number) => (n ? 'ok' : 'empty') as sdb.PartState;
  const label = o.league.season ? String(o.league.season) : null;
  return {
    ...o, standings: t.groups, covered: !!o.league.id, season: label, currentSeason: label, seasons: label ? [label] : [], showingPrevious: false,
    teams: o.teams.map((x) => ({ ...x, country: null })), teamsSource: (o.teams.length ? 'official' : null) as sdb.TeamsSource,
    sections: { table: st(t.groups.length), fixtures: st(o.upcoming.length), results: st(o.results.length), teams: st(o.teams.length) },
  };
}

/* ---------------------------------- Teams --------------------------------- */

export async function team(id: number) {
  if (usingSportsDb()) return viaSdb(() => sdb.team(id));
  const ours = await ourLeagueIds();
  const [info, next, last, squad, comps] = await Promise.all([
    get<{ team: { id: number; name: string; logo: string; country: string; founded: number | null; code: string | null }; venue: { name: string | null; city: string | null; capacity: number | null } }[]>(`/teams?id=${id}`, 86_400),
    get<ProviderFixture[]>(`/fixtures?team=${id}&next=5&timezone=UTC`, 600),
    get<ProviderFixture[]>(`/fixtures?team=${id}&last=5&timezone=UTC`, 600),
    get<{ players: { id: number; name: string; age: number | null; number: number | null; position: string; photo: string }[] }[]>(`/players/squads?team=${id}`, 86_400).catch(() => []),
    get<ProviderLeague[]>(`/leagues?team=${id}&current=true`, 86_400).catch(() => []),
  ]);
  const t = info[0];
  if (!t) return null;
  return {
    team: { id: t.team.id, name: t.team.name, logo: t.team.logo, country: t.team.country, founded: t.team.founded, venue: [t.venue.name, t.venue.city].filter(Boolean).join(', ') || null },
    competitions: comps.map((c) => ({ id: c.league.id, name: c.league.name, logo: c.league.logo, slug: ours.get(c.league.id) ?? null })),
    upcoming: next.map((f) => toFixture(f, ours)),
    results: last.map((f) => toFixture(f, ours)).sort((a, b) => b.date.localeCompare(a.date)),
    squad: (squad[0]?.players ?? []).map((p) => ({ id: p.id, name: p.name, age: p.age, number: p.number, position: p.position, photo: p.photo })),
  };
}

/** Search teams by name (3+ letters). */
export async function searchTeams(q: string) {
  if (usingSportsDb()) return viaSdb(() => sdb.searchTeams(q));
  if (q.trim().length < 3) return [];
  const rows = await get<{ team: { id: number; name: string; logo: string; country: string } }[]>(`/teams?search=${encodeURIComponent(q.trim())}`, 86_400);
  return rows.slice(0, 20).map((r) => ({ id: r.team.id, name: r.team.name, logo: r.team.logo, country: r.team.country }));
}

/* ------------------------------- Match detail ------------------------------- */

interface ProviderDetail extends ProviderFixture {
  events?: { time: { elapsed: number; extra: number | null }; team: { id: number; name: string; logo: string }; player: { name: string | null }; assist: { name: string | null }; type: string; detail: string }[];
  lineups?: { team: { id: number; name: string; logo: string }; formation: string | null; coach: { name: string | null }; startXI: { player: { name: string; number: number | null; pos: string | null } }[]; substitutes: { player: { name: string; number: number | null; pos: string | null } }[] }[];
  statistics?: { team: { id: number; name: string }; statistics: { type: string; value: number | string | null }[] }[];
}

/** One football match as it happens: score, minute, goals, cards and substitutions, lineups and statistics. */
export async function matchDetail(id: number) {
  if (usingSportsDb()) return viaSdb(() => sdb.matchDetail(id));
  const ours = await ourLeagueIds();
  const rows = await get<ProviderDetail[]>(`/fixtures?id=${id}&timezone=UTC`, 15);
  const f = rows[0];
  if (!f) return null;
  return {
    fixture: toFixture(f, ours),
    events: (f.events ?? []).map((e) => ({ minute: e.time.elapsed, extra: e.time.extra, teamId: e.team.id, team: e.team.name, player: e.player.name, assist: e.assist.name, type: e.type, detail: e.detail })),
    lineups: (f.lineups ?? []).map((l) => ({ teamId: l.team.id, team: l.team.name, logo: l.team.logo, formation: l.formation, coach: l.coach.name, startXI: l.startXI.map((p) => p.player), substitutes: l.substitutes.map((p) => p.player) })),
    statistics: (f.statistics ?? []).map((s) => ({ teamId: s.team.id, team: s.team.name, items: s.statistics })),
  };
}

/* ------------------------------- Other sports ------------------------------- */

/**
 * The same provider covers other sports with the same key (each sport is its
 * own product on api-sports.io and must be included in the plan). Games are
 * read by day and normalised to the football fixture shape.
 */
export const OTHER_SPORTS: Record<string, { label: string; base: string; leagues: { slug: string; search: string; country?: string }[] }> = {
  basketball: { label: 'Basketball', base: 'https://v1.basketball.api-sports.io', leagues: [{ slug: 'nba', search: 'NBA', country: 'USA' }, { slug: 'euroleague', search: 'Euroleague' }, { slug: 'bal', search: 'Basketball Africa League' }] },
  volleyball: { label: 'Volleyball', base: 'https://v1.volleyball.api-sports.io', leagues: [{ slug: 'volleyball-nations-league', search: 'Nations League' }, { slug: 'superlega', search: 'SuperLega', country: 'Italy' }] },
  rugby: { label: 'Rugby', base: 'https://v1.rugby.api-sports.io', leagues: [{ slug: 'six-nations', search: 'Six Nations' }, { slug: 'rugby-championship', search: 'Rugby Championship' }, { slug: 'premiership-rugby', search: 'Premiership Rugby' }, { slug: 'urc', search: 'United Rugby Championship' }] },
  hockey: { label: 'Ice Hockey', base: 'https://v1.hockey.api-sports.io', leagues: [{ slug: 'nhl', search: 'NHL', country: 'USA' }, { slug: 'khl', search: 'KHL' }] },
  handball: { label: 'Handball', base: 'https://v1.handball.api-sports.io', leagues: [{ slug: 'ehf-champions-league', search: 'EHF Champions League' }] },
  baseball: { label: 'Baseball', base: 'https://v1.baseball.api-sports.io', leagues: [{ slug: 'mlb', search: 'MLB', country: 'USA' }] },
  'american-football': { label: 'American Football', base: 'https://v1.american-football.api-sports.io', leagues: [{ slug: 'nfl', search: 'NFL', country: 'USA' }] },
};

interface ProviderGame { id: number; date: string; timer?: string | null; status: { short: string; long: string; timer?: string | null }; league: { id: number; name: string; logo: string; season?: number | string }; teams: { home: { id: number; name: string; logo: string }; away: { id: number; name: string; logo: string } }; scores: { home: number | { total: number | null } | null; away: number | { total: number | null } | null } }
const GAME_LIVE = /^(Q[1-4]|OT|BT|HT|P[1-3]|S[1-5]|1H|2H|IN\d*|LIVE|IP|BRK|ET)$/;
const GAME_DONE = /^(FT|AOT|AP|AW|AET|POST|CANC|ABD|AWD|WO)$/;
const total = (s: ProviderGame['scores']['home']) => (s === null || s === undefined ? null : typeof s === 'number' ? s : s.total ?? null);

export function sportKnown(sport: string) {
  if (usingSportsDb()) return sport in sdb.SDB_SPORTS;
  return sport in OTHER_SPORTS;
}

async function sportLeagueIds(sport: string) {
  const conf = OTHER_SPORTS[sport]!;
  const key = `sports.ids.${sport}`;
  const map = await readJsonSetting<Record<string, number | null>>(key, {});
  let changed = false;
  for (const l of conf.leagues) {
    if (l.slug in map) continue;
    const found = await get<{ id: number; name: string; country?: { name: string } }[]>(`/leagues?search=${encodeURIComponent(l.search)}`, 86_400, conf.base).catch(() => []);
    const pick = found.find((x) => (!l.country || x.country?.name === l.country) && x.name.toLowerCase().includes(l.search.toLowerCase())) ?? found[0];
    if (!pick) continue; // not stored: looked up again later (e.g. once the plan covers this sport)
    map[l.slug] = pick.id;
    changed = true;
  }
  if (changed) await writeJsonSetting(key, map);
  return new Map(Object.entries(map).filter(([, id]) => id).map(([slug, id]) => [id as number, slug]));
}

function gameOut(g: ProviderGame, sport: string, slugOf: Map<number, string>): Fixture & { sport: string } {
  const short = g.status.short;
  return {
    sport, id: g.id, date: isoUtc(g.date), status: short, statusText: g.status.long, minute: Number(g.status.timer ?? g.timer) || null,
    live: GAME_LIVE.test(short), finished: GAME_DONE.test(short),
    league: { id: g.league.id, name: g.league.name, logo: g.league.logo, slug: slugOf.get(g.league.id) ?? null, round: null },
    home: g.teams.home, away: g.teams.away, score: { home: total(g.scores.home), away: total(g.scores.away) }, venue: null,
  };
}

/** A local day of games in another sport (followed leagues first; all games when `all`), from UTC-day lists. */
export async function sportGamesOn(sport: string, date: string, opts: { all?: boolean; league?: string; zone?: string } = {}) {
  if (usingSportsDb()) return viaSdb(() => sdb.sportGamesOn(sport, date, opts));
  const conf = OTHER_SPORTS[sport];
  if (!conf) throw new SportsUnavailable('Unknown sport.');
  const ours = await sportLeagueIds(sport);
  const rows = await onLocalDay(date, opts.zone ?? DEFAULT_TIMEZONE, (d) => gamesOnUtcDay(conf.base, d), (g) => g.date, (g) => g.id);
  const wanted = opts.league ? [...ours.entries()].find(([, s]) => s === opts.league)?.[0] : undefined;
  return rows.filter((g) => (wanted ? g.league.id === wanted : opts.all || ours.has(g.league.id))).map((g) => gameOut(g, sport, ours)).sort((a, b) => a.date.localeCompare(b.date));
}

function gamesOnUtcDay(base: string, date: string) {
  return get<ProviderGame[]>(`/games?date=${date}&timezone=UTC`, dayFreshness(date, 15), base);
}

/** Live games: from today's UTC list, plus yesterday's until 06:00 UTC (games that began before midnight). */
export async function sportLive(sport: string) {
  if (usingSportsDb()) return viaSdb(() => sdb.sportLive(sport));
  const conf = OTHER_SPORTS[sport];
  if (!conf) throw new SportsUnavailable('Unknown sport.');
  const ours = await sportLeagueIds(sport);
  const today = zonedDate(Date.now(), 'UTC');
  const days = new Date().getUTCHours() < 6 ? [addLocalDays(today, -1), today] : [today];
  const rows = (await Promise.all(days.map((d) => gamesOnUtcDay(conf.base, d).catch(() => [] as ProviderGame[])))).flat();
  return rows.map((g) => gameOut(g, sport, ours)).filter((g) => g.live).sort((a, b) => a.date.localeCompare(b.date));
}

export async function sportLeagues(sport: string) {
  if (usingSportsDb()) return viaSdb(() => sdb.sportLeagues(sport));
  const conf = OTHER_SPORTS[sport]!;
  const ours = await sportLeagueIds(sport).catch(() => new Map<number, string>());
  return conf.leagues.map((l) => ({ slug: l.slug, name: l.search, id: [...ours.entries()].find(([, s]) => s === l.slug)?.[0] ?? null }));
}

/** Standings for another sport's followed league (current season). */
export async function sportStandings(sport: string, slug: string) {
  if (usingSportsDb()) return viaSdb(() => sdb.sportStandings(sport, slug));
  const conf = OTHER_SPORTS[sport]!;
  const ours = await sportLeagueIds(sport);
  const id = [...ours.entries()].find(([, s]) => s === slug)?.[0];
  if (!id) return { groups: [] };
  const [info] = await get<{ seasons: { season: number | string; current: boolean }[] }[]>(`/leagues?id=${id}`, 86_400, conf.base);
  const season = info?.seasons?.find((s) => s.current)?.season ?? info?.seasons?.at(-1)?.season;
  if (season === undefined) return { groups: [] };
  const data = await get<{ position: number; team: { id: number; name: string; logo: string }; group?: { name: string }; games?: { played: number; win: { total: number }; draw?: { total: number }; lose: { total: number } }; points: number | { for: number; against: number }; goals?: { for: number; against: number } }[][] | { position: number }[]>(`/standings?league=${id}&season=${season}`, 900, conf.base);
  const tables = (Array.isArray(data[0]) ? data : [data]) as unknown as { position: number; team: { id: number; name: string; logo: string }; group?: { name: string }; games?: { played: number; win: { total: number }; draw?: { total: number }; lose: { total: number } }; points: number | { for: number; against: number } }[][];
  return {
    groups: tables.map((rows) => ({
      name: rows[0]?.group?.name ?? slug,
      rows: rows.map((r) => ({ rank: r.position, team: r.team, played: r.games?.played ?? 0, won: r.games?.win.total ?? 0, drawn: r.games?.draw?.total ?? 0, lost: r.games?.lose.total ?? 0, goalDifference: typeof r.points === 'object' ? r.points.for - r.points.against : 0, points: typeof r.points === 'number' ? r.points : null, form: null })),
    })),
  };
}
