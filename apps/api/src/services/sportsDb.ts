import { DEFAULT_TIMEZONE, FOOTBALL_LEAGUES, addLocalDays, isOnLocalDay, utcDaysOverlapping, zonedDate } from '@enhakkore/shared';
import { paidSportsDbKey } from './worldClubs';
import type { Fixture, LeagueInfo, StandingRow } from './liveSports';

/**
 * Live sports from TheSportsDB (paid key, THESPORTSDB_KEY), in the same shapes
 * the API-Football code gives, so pages do not change. Used while the paid key
 * is set (see liveSports). Every answer is cached; nothing is ever invented:
 * a failure becomes "not available" for the caller to say so.
 */

const V1 = 'https://www.thesportsdb.com/api/v1/json';
const V2 = 'https://www.thesportsdb.com/api/v2/json';
type Fetch = typeof fetch;
let http: Fetch = (...args) => fetch(...args);
/** Tests replace the network with recorded answers. */
export function setSportsDbFetch(next: Fetch | null) {
  http = next ?? ((...args) => fetch(...args));
  cache.clear();
  inflight.clear();
  sent.length = 0;
  leagueIds = null;
}

export class SportsDbUnavailable extends Error {}
export let sportsDbProblem: string | null = null;

const cache = new Map<string, { at: number; ttl: number; value: unknown }>();
const sent: number[] = [];
/** The plan allows 100 requests a minute: stay under it. */
function allowance() {
  const now = Date.now();
  while (sent.length && now - sent[0]! > 60_000) sent.shift();
  return sent.length < 90;
}

/**
 * How long an expired answer may still be shown while a fresh one is fetched
 * in the background: a day's list, a table or a team for up to 24 times its
 * freshness; live data (scores, the match minute) for two minutes at most.
 */
export const staleLimitSeconds = (ttl: number) => (ttl >= 300 ? ttl * 24 : 120);
const inflight = new Map<string, Promise<unknown>>();

async function fetchJson<T>(url: string, cacheKey: string, ttl: number, headers: Record<string, string> = {}): Promise<T> {
  const hit = cache.get(cacheKey);
  const age = hit ? (Date.now() - hit.at) / 1000 : Infinity;
  // The shorter of the freshness it was kept with and the one asked for now: a list kept as a
  // coming UTC day (ten minutes) is refreshed once midnight UTC makes it today (live).
  if (hit && age < Math.min(hit.ttl, ttl)) return hit.value as T;
  // Expired but recent enough: answer now, refresh quietly (one refresh per address at a time).
  if (hit && age < staleLimitSeconds(hit.ttl)) {
    if (!inflight.has(cacheKey) && allowance()) void load<T>(url, cacheKey, ttl, headers).catch(() => undefined);
    return hit.value as T;
  }
  return load<T>(url, cacheKey, ttl, headers);
}

/** One request per address at a time: callers asking together share it. */
function load<T>(url: string, cacheKey: string, ttl: number, headers: Record<string, string>): Promise<T> {
  const running = inflight.get(cacheKey);
  if (running) return running as Promise<T>;
  const p = request<T>(url, cacheKey, ttl, headers).finally(() => inflight.delete(cacheKey));
  inflight.set(cacheKey, p);
  return p;
}

async function request<T>(url: string, cacheKey: string, ttl: number, headers: Record<string, string>): Promise<T> {
  const hit = cache.get(cacheKey);
  if (!allowance()) {
    if (hit) return hit.value as T;
    throw new SportsDbUnavailable('The live sports plan’s request allowance is used up for now. Try again shortly.');
  }
  sent.push(Date.now());
  let r: Response;
  try {
    r = await http(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(15_000) });
  } catch (error) {
    if (hit) return hit.value as T;
    throw new SportsDbUnavailable(`The live sports service did not answer (${(error as Error).message}).`);
  }
  if (!r.ok) {
    sportsDbProblem = `${new Date().toISOString()} ${r.status} ${cacheKey.split('?')[0]}`;
    if (hit) return hit.value as T;
    throw new SportsDbUnavailable(`The live sports service answered ${r.status}.`);
  }
  const body = (await r.json().catch(() => null)) as T | null;
  if (body === null) {
    if (hit) return hit.value as T;
    throw new SportsDbUnavailable('The live sports service sent an empty answer.');
  }
  if (cache.size > 800) cache.clear();
  cache.set(cacheKey, { at: Date.now(), ttl, value: body });
  return body;
}

/** A v1 call with the paid key (the key never appears in logs or errors). */
function v1<T>(path: string, ttl: number) {
  const key = paidSportsDbKey();
  if (!key) throw new SportsDbUnavailable('Live sports data is not connected yet.');
  return fetchJson<T>(`${V1}/${encodeURIComponent(key)}/${path}`, `v1/${path}`, ttl);
}
function v2<T>(path: string, ttl: number) {
  const key = paidSportsDbKey();
  if (!key) throw new SportsDbUnavailable('Live sports data is not connected yet.');
  return fetchJson<T>(`${V2}/${path}`, `v2/${path}`, ttl, { 'X-API-KEY': key });
}

/* ------------------------------ Shapes ------------------------------ */

export interface SdbEvent {
  idEvent: string; strEvent?: string | null; strSport?: string | null; idLeague?: string | null; strLeague?: string | null; strLeagueBadge?: string | null;
  idHomeTeam?: string | null; idAwayTeam?: string | null; strHomeTeam?: string | null; strAwayTeam?: string | null; strHomeTeamBadge?: string | null; strAwayTeamBadge?: string | null;
  intHomeScore?: string | number | null; intAwayScore?: string | number | null; strTimestamp?: string | null; dateEvent?: string | null; strTime?: string | null; strEventTime?: string | null;
  strStatus?: string | null; strProgress?: string | number | null; strVenue?: string | null; intRound?: string | number | null;
  strSeason?: string | null; strOfficial?: string | null; intSpectators?: string | number | null; strCity?: string | null; strCountry?: string | null;
}

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
/** A score: a number, or the text some sports use (cricket: "245/6"). */
const scoreOf = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : (String(v) as unknown as number));
const LIVE_RE = /^(1H|2H|HT|ET|BT|P|LIVE|IN PROGRESS|Q[1-4]|OT|P[1-3]|IN\d+|BREAK|HALFTIME|1ST HALF|2ND HALF|EXTRA TIME|PENALTIES|S[1-5])$/i;
const DONE_RE = /^(FT|AET|PEN|AOT|AP|AW|MATCH FINISHED|FINISHED|FINAL|FT_PEN|AFTER OVER TIME|AFTER PENALTIES)$/i;
/** Not started yet: the live feed lists these too, minutes before kick-off. */
const NS_RE = /^(NS|NOT STARTED|TBD|TIME TO BE DEFINED|SCHEDULED)$/i;
const OFF_RE = /^(PST|POSTPONED|CANC|CANCELLED|ABD|ABANDONED|SUSP|SUSPENDED|INT|INTERRUPTED|AWD|WO)$/i;

function eventDate(e: SdbEvent) {
  const ts = e.strTimestamp?.trim();
  if (ts) return /[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? new Date(ts).toISOString() : new Date(`${ts}Z`).toISOString();
  if (e.dateEvent) return new Date(`${e.dateEvent}T${(e.strTime || e.strEventTime || '00:00:00').slice(0, 8)}Z`).toISOString();
  return new Date().toISOString();
}

/** Our league for an event: by the saved id map, else by the league's name. */
function slugFor(idLeague: string | null | undefined, name: string | null | undefined) {
  const id = num(idLeague);
  if (id !== null && leagueIds?.has(id)) return leagueIds.get(id)!;
  if (name) for (const [slug, re] of Object.entries(LEAGUE_NAMES)) if (re.test(name)) return slug;
  return null;
}

export function eventToFixture(e: SdbEvent, live = false): Fixture {
  const status = String(e.strStatus ?? '').trim();
  const progress = num(e.strProgress);
  const isLive = live ? (!!status || (progress ?? 0) > 0) && !NS_RE.test(status) && !DONE_RE.test(status) && !OFF_RE.test(status) : LIVE_RE.test(status) || (progress !== null && progress > 0 && !DONE_RE.test(status));
  const finished = DONE_RE.test(status);
  const homeScore = scoreOf(e.intHomeScore);
  const awayScore = scoreOf(e.intAwayScore);
  return {
    id: Number(e.idEvent), date: eventDate(e),
    status: finished ? 'FT' : isLive ? (status || 'LIVE') : OFF_RE.test(status) ? status : 'NS',
    statusText: status || (finished ? 'Match Finished' : isLive ? 'In progress' : 'Not Started'),
    minute: isLive ? progress : null, live: isLive, finished,
    league: { id: num(e.idLeague) ?? 0, name: e.strLeague ?? '', logo: e.strLeagueBadge ?? '', slug: slugFor(e.idLeague, e.strLeague), round: e.intRound != null && e.intRound !== '' ? `Round ${e.intRound}` : null, rank: 1000 },
    home: { id: num(e.idHomeTeam) ?? 0, name: e.strHomeTeam ?? '', logo: e.strHomeTeamBadge ?? '' },
    away: { id: num(e.idAwayTeam) ?? 0, name: e.strAwayTeam ?? '', logo: e.strAwayTeamBadge ?? '' },
    // A match that has not started has no score yet (the database may send 0 or empty).
    score: finished || isLive ? { home: homeScore, away: awayScore } : { home: null, away: null },
    venue: e.strVenue || null,
  };
}

/* ------------------------------ Leagues ------------------------------ */

/** How each followed competition is named in TheSportsDB. */
const LEAGUE_NAMES: Record<string, RegExp> = {
  'premier-league': /^English Premier League$/i,
  bundesliga: /^German Bundesliga$/i,
  'la-liga': /^Spanish La Liga$/i,
  'serie-a': /^Italian Serie A$/i,
  'ligue-1': /^French Ligue 1$/i,
  'tanzania-premier-league': /^(Tanzani\w* (Premier|Ligi Kuu)|NBC Premier League)/i,
  'kenyan-premier-league': /^Kenyan Premier/i,
  'uganda-premier-league': /^Ugand\w* Premier/i,
  'nigeria-premier-football-league': /^Nigeri\w* (Premier|Professional)/i,
  'south-african-premiership': /^South African? (Premier|PSL)/i,
  'caf-champions-league': /^CAF Champions League$/i,
  'caf-confederation-cup': /^CAF Confederation/i,
  'uefa-champions-league': /^UEFA Champions League$/i,
  'uefa-europa-league': /^UEFA Europa League$/i,
  'tff-championship': /^Tanzani\w* (Championship|First)/i,
  'fa-cup': /^English FA Cup$/i,
  'copa-del-rey': /^(Spanish )?Copa del Rey$/i,
  'coppa-italia': /^(Italian )?Coppa Italia$/i,
  'dfb-pokal': /^(German )?DFB.?Pokal$/i,
  'coupe-de-france': /^(French )?Coupe de France$/i,
  'tanzania-fa-cup': /^Tanzani\w* (FA Cup|Federation)/i,
  'fifa-world-cup': /^FIFA World Cup$/i,
  'africa-cup-of-nations': /^Africa(n)? Cup of Nations$/i,
  'fifa-club-world-cup': /^FIFA Club World Cup$/i,
};
/** Well-known ids, used until the full list is read. */
const KNOWN_IDS: Record<string, number> = { 'premier-league': 4328, bundesliga: 4331, 'la-liga': 4335, 'serie-a': 4332, 'ligue-1': 4334, 'uefa-champions-league': 4480, 'uefa-europa-league': 4481, 'fa-cup': 4482 };

let leagueIds: Map<number, string> | null = null;
/** Our competitions → TheSportsDB league ids (the full league list, read once a day). */
async function ourLeagues() {
  if (leagueIds && cache.has('v1/all_leagues.php')) return leagueIds;
  const map = new Map<number, string>();
  for (const [slug, id] of Object.entries(KNOWN_IDS)) map.set(id, slug);
  try {
    const all = await v1<{ leagues?: { idLeague: string; strLeague: string; strSport: string }[] | null }>('all_leagues.php', 86_400);
    for (const l of all.leagues ?? []) {
      if (l.strSport !== 'Soccer') continue;
      for (const [slug, re] of Object.entries(LEAGUE_NAMES)) if (re.test(l.strLeague) && ![...map.values()].includes(slug)) map.set(Number(l.idLeague), slug);
    }
  } catch { /* the known ids still work */ }
  await findMissingLeagues(map);
  leagueIds = map;
  return map;
}

/** TheSportsDB country names for the domestic leagues we follow. */
const COUNTRY_NAMES: Record<string, string> = { TZ: 'Tanzania', KE: 'Kenya', UG: 'Uganda', NG: 'Nigeria', ZA: 'South Africa', GB: 'England', ES: 'Spain', IT: 'Italy', DE: 'Germany', FR: 'France' };
/** A club that plays in the league, for when the league's name is not one we recognise. */
const ANCHOR_TEAMS: Record<string, number> = { 'tanzania-premier-league': 139753 /* Simba */ };
/** Clubs looked up by name in each country, whose competitions point to the leagues we follow. */
const ANCHOR_NAMES: Record<string, string[]> = { TZ: ['Simba', 'Young Africans', 'Azam'], NG: ['Enyimba', 'Rangers International'] };
/**
 * Looser names, used only for leagues TheSportsDB itself files under the right country (the
 * country search, or a club from that country), so a sponsor name like "NBC Premier League"
 * or "CRDB Bank Federation Cup" is still recognised.
 */
const LOOSE_NAMES: Record<string, RegExp> = {
  'tanzania-premier-league': /premier|ligi kuu|nbc|mainland/i,
  'tff-championship': /championship|first (league|division)|ligi ya kwanza|division one/i,
  'tanzania-fa-cup': /fa cup|federation|crdb|azam sports|\bcup\b/i,
  'nigeria-premier-football-league': /premier|professional|npfl/i,
};
const NOT_SENIOR = /women|female|u-?\d{2}|under.?\d{2}|youth|reserve|zanzibar|mapinduzi|cecafa|kagame|shield|super cup/i;
/** TheSportsDB's holding buckets for clubs without a league, e.g. "_No League Soccer": never a competition. */
const NO_LEAGUE = /^_|no league/i;

interface SdbTeamLeagues { idTeam?: string; strTeam?: string; strCountry?: string | null; strSport?: string | null; [k: string]: string | null | undefined }
/** A club's competitions as [id, name] pairs (TheSportsDB lists up to seven). */
function teamLeagues(t: SdbTeamLeagues) {
  const out: [number, string][] = [];
  for (const n of ['', '2', '3', '4', '5', '6', '7']) {
    const id = Number(t[`idLeague${n}`]);
    if (id) out.push([id, t[`strLeague${n}`] ?? '']);
  }
  return out;
}

/**
 * The full league list leaves out many smaller leagues, so any followed
 * domestic league still missing is looked for among its country's leagues,
 * then through clubs known to play in it. All answers are kept for a day, and
 * what was found is logged so a league that stays missing can be explained.
 */
async function findMissingLeagues(map: Map<number, string>) {
  const has = (slug: string) => [...map.values()].includes(slug);
  const missing = () => FOOTBALL_LEAGUES.filter((l) => l.country && COUNTRY_NAMES[l.country] && !has(l.slug));
  const sought = missing().map((l) => l.slug);
  const take = (country: string, id: number, name: string, loose: boolean) => {
    if (!id || map.has(id) || NOT_SENIOR.test(name) || NO_LEAGUE.test(name)) return;
    const lg = missing().find((l) => l.country === country && (LEAGUE_NAMES[l.slug]?.test(name) || (loose && LOOSE_NAMES[l.slug]?.test(name))));
    if (lg) map.set(id, lg.slug);
  };
  const log: string[] = [];
  const countries = [...new Set(missing().map((l) => l.country as string))];
  const found = await Promise.all(countries.map((c) =>
    v1<{ countries?: { idLeague: string; strLeague: string }[] | null; leagues?: { idLeague: string; strLeague: string }[] | null }>(`search_all_leagues.php?c=${encodeURIComponent(COUNTRY_NAMES[c]!)}&s=Soccer`, 86_400)
      .then((r) => ({ c, leagues: r.countries ?? r.leagues ?? [], failed: false }), () => ({ c, leagues: [] as { idLeague: string; strLeague: string }[], failed: true }))));
  // Strict names first across every country, then the looser ones.
  for (const loose of [false, true]) for (const { c, leagues } of found) for (const l of leagues) take(c, Number(l.idLeague), l.strLeague, loose);
  for (const { c, leagues, failed } of found) log.push(`${c} country search: ${failed ? 'failed' : leagues.length ? leagues.map((l) => `${l.strLeague}#${l.idLeague}`).join(', ') : 'no leagues'}`);

  const anchors = Object.entries(ANCHOR_TEAMS).filter(([slug]) => !has(slug));
  const teams = await Promise.all(anchors.map(([slug, team]) =>
    v1<{ teams?: SdbTeamLeagues[] | null }>(`lookupteam.php?id=${team}`, 86_400).then((r) => ({ slug, team, row: r.teams?.[0] ?? null }), () => ({ slug, team, row: null }))));
  for (const { slug, team, row } of teams) {
    const id = Number(row?.idLeague);
    log.push(`club #${team}: ${row ? `${row.strTeam} (${row.strCountry ?? '?'}) ${teamLeagues(row).map(([i, n]) => `${n}#${i}`).join(', ') || 'no leagues'}` : 'not found'}`);
    if (id && !map.has(id) && !has(slug) && !NO_LEAGUE.test(row?.strLeague ?? '')) map.set(id, slug);
    if (row) for (const [i, n] of teamLeagues(row)) take(FOOTBALL_LEAGUES.find((l) => l.slug === slug)?.country ?? '', i, n, true);
  }

  // Clubs by name in the countries that still miss a league.
  const still = [...new Set(missing().map((l) => l.country as string))].filter((c) => ANCHOR_NAMES[c]);
  const named = await Promise.all(still.flatMap((c) => ANCHOR_NAMES[c]!.map((name) =>
    v1<{ teams?: SdbTeamLeagues[] | null }>(`searchteams.php?t=${encodeURIComponent(name)}`, 86_400)
      .then((r) => ({ c, name, rows: (r.teams ?? []).filter((t) => t.strCountry === COUNTRY_NAMES[c] && (!t.strSport || t.strSport === 'Soccer')) }), () => ({ c, name, rows: [] as SdbTeamLeagues[] })))));
  for (const { c, name, rows } of named) {
    log.push(`club "${name}" in ${c}: ${rows.length ? rows.map((t) => `${t.strTeam}#${t.idTeam} ${teamLeagues(t).map(([i, n]) => `${n}#${i}`).join(', ') || 'no leagues'}`).join('; ') : 'not found'}`);
    for (const t of rows) {
      const lg = teamLeagues(t);
      // A club's main competition is its domestic league, whatever it is called.
      const top = missing().find((l) => l.country === c && l.level === 'DOMESTIC' && LOOSE_NAMES[l.slug] && /premier|professional/i.test(l.name));
      if (top && lg[0] && !map.has(lg[0][0]) && lg[0][1] && !NOT_SENIOR.test(lg[0][1]) && !NO_LEAGUE.test(lg[0][1])) map.set(lg[0][0], top.slug);
      for (const [i, n] of lg) take(c, i, n, true);
    }
  }
  if (log.length) {
    const mapped = sought.map((slug) => `${slug}=${idOf(map, slug) ?? 'none'}`);
    console.log(`[sports-discovery] ${log.join(' | ')} || ${mapped.join(' ')}`);
  }
}
const idOf = (map: Map<number, string>, slug: string) => [...map.entries()].find(([, s]) => s === slug)?.[0] ?? null;

interface SdbLeague { idLeague: string; strLeague: string; strCurrentSeason?: string | null; strBadge?: string | null; strLogo?: string | null }
async function leagueRow(id: number) {
  const r = await v1<{ leagues?: SdbLeague[] | null }>(`lookupleague.php?id=${id}`, 86_400);
  return r.leagues?.[0] ?? null;
}

/** Same shape as the API-Football version; `season` is the start year of the current season. */
export async function leagueInfo(slug: string): Promise<LeagueInfo & { seasonLabel?: string | null }> {
  const l = FOOTBALL_LEAGUES.find((x) => x.slug === slug);
  if (!l) throw new SportsDbUnavailable('Unknown league.');
  const id = idOf(await ourLeagues(), slug);
  const base = { slug, name: l.name, shortName: l.shortName, level: l.level, country: l.country };
  if (!id) return { ...base, id: null, season: null, logo: null };
  const row = await leagueRow(id).catch(() => null);
  const label = row?.strCurrentSeason ?? null;
  return { ...base, id, season: label ? Number(label.slice(0, 4)) || null : null, seasonLabel: label, logo: row?.strBadge ?? row?.strLogo ?? null };
}

export async function allLeagues() {
  const out: LeagueInfo[] = [];
  for (const l of FOOTBALL_LEAGUES) out.push(await leagueInfo(l.slug).catch(() => ({ slug: l.slug, name: l.name, shortName: l.shortName, level: l.level, country: l.country, id: null, season: null, logo: null })));
  return out;
}

/* ------------------------------ Fixtures ------------------------------ */

/*
 * TheSportsDB lists events per UTC day (eventsday.php?d=). Those lists are
 * the only thing fetched and cached, keyed on the UTC day, whatever zone the
 * member is in. A member's local day is composed from the one or two UTC days
 * that overlap it (utcDaysOverlapping) and filtered to
 * [dayStartIn(date, zone), nextDayStartIn(date, zone)), so a new zone never
 * adds provider requests: every zone's day is made of the same cached lists.
 */
const utcToday = () => zonedDate(Date.now(), 'UTC');

/**
 * One UTC day of events. Today's and yesterday's UTC lists carry live scores
 * (matches that kicked off late yesterday UTC are still on after midnight), so
 * both get the live freshness; older days an hour; coming days ten minutes.
 */
async function eventsOnUtcDay(sport: string, day: string) {
  const today = utcToday();
  const ttl = day === today || day === addLocalDays(today, -1) ? 30 : day < today ? 3600 : 600;
  const r = await v1<{ events?: SdbEvent[] | null }>(`eventsday.php?d=${day}&s=${encodeURIComponent(sport)}`, ttl);
  return r.events ?? [];
}

/**
 * Keeps the UTC days around today loaded (four back to four ahead): enough to
 * build three local days back to three ahead in every zone from UTC−12 to
 * UTC+14, so moving between days answers from memory. Nine requests every 10
 * minutes, far inside the plan's 100 a minute; expired days refresh in the background.
 */
export async function warmFixtureDays(now = new Date(Date.now())) {
  const today = zonedDate(now, 'UTC');
  const days = Array.from({ length: 9 }, (_, i) => addLocalDays(today, i - 4));
  await Promise.all(days.map((d) => eventsOnUtcDay('Soccer', d).catch(() => [])));
}
let warming: NodeJS.Timeout | null = null;
export function startFixtureWarmup() {
  if (warming || !paidSportsDbKey()) return;
  setTimeout(() => void warmFixtureDays(), 20_000).unref();
  warming = setInterval(() => void warmFixtureDays(), 10 * 60_000);
  warming.unref();
}

/** Every event on the member's local day `date` in `zone`, from the overlapping UTC days. */
async function eventsOnLocalDay(sport: string, date: string, zone: string = DEFAULT_TIMEZONE) {
  const days = utcDaysOverlapping(date, zone);
  const settled = await Promise.allSettled(days.map((d) => eventsOnUtcDay(sport, d)));
  // One UTC list missing still shows the rest of the day; none at all is "not available".
  if (settled.every((r) => r.status === 'rejected')) throw (settled[0] as PromiseRejectedResult).reason;
  const seen = new Set<string>();
  return settled
    .flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    .filter((e) => isOnLocalDay(eventDate(e), date, zone) && !seen.has(e.idEvent) && !!seen.add(e.idEvent));
}

/** Events of the UTC days that can hold a match being played now (today and yesterday). */
async function eventsAroundNow(sport: string) {
  const today = utcToday();
  const lists = await Promise.all([eventsOnUtcDay(sport, addLocalDays(today, -1)).catch(() => [] as SdbEvent[]), eventsOnUtcDay(sport, today)]);
  return lists.flat();
}

async function liveSoccer(): Promise<SdbEvent[]> {
  try {
    const r = await v2<{ livescore?: SdbEvent[] | null; livescores?: SdbEvent[] | null }>('livescore/soccer', 20);
    return r.livescore ?? r.livescores ?? [];
  } catch {
    // The day's list carries the live status too.
    return (await eventsAroundNow('Soccer')).filter((e) => eventToFixture(e).live);
  }
}

export async function liveFixtures() {
  const ours = await ourLeagues();
  const rows = await liveSoccer();
  return rows.map((e) => ranked(eventToFixture(e, true), FOOTBALL_RANK)).filter((f) => f.live && (f.league.slug || ours.has(f.league.id))).sort(byBoard);
}

/** Order of the competitions on the scores board (the biggest first); the rest follow by name. */
const FOOTBALL_RANK = ['uefa-champions-league', 'premier-league', 'la-liga', 'serie-a', 'bundesliga', 'ligue-1', 'tanzania-premier-league', 'caf-champions-league', 'uefa-europa-league', 'caf-confederation-cup', 'fifa-world-cup', 'africa-cup-of-nations', 'fifa-club-world-cup', 'kenyan-premier-league', 'uganda-premier-league', 'south-african-premiership', 'nigeria-premier-football-league', 'fa-cup', 'copa-del-rey', 'coppa-italia', 'dfb-pokal', 'coupe-de-france', 'tanzania-fa-cup', 'tff-championship'];
const ranked = (f: Fixture, order: string[]): Fixture => ({ ...f, league: { ...f.league, rank: f.league.slug && order.includes(f.league.slug) ? order.indexOf(f.league.slug) : 1000 } });
/** Followed competitions first (in their order), then the others by name; in each, by kick-off. */
const byBoard = (a: Fixture, b: Fixture) => (a.league.rank ?? 1000) - (b.league.rank ?? 1000) || a.league.name.localeCompare(b.league.name) || a.date.localeCompare(b.date);

/** A day of football: the followed competitions, or every competition with `all`. */
export async function fixturesOn(date: string, leagueSlug?: string, all = false, zone: string = DEFAULT_TIMEZONE) {
  await ourLeagues();
  const rows = (await eventsOnLocalDay('Soccer', date, zone)).map((e) => ranked(eventToFixture(e), FOOTBALL_RANK));
  return rows.filter((f) => (leagueSlug ? f.league.slug === leagueSlug : all || f.league.slug)).sort(byBoard);
}

/* ------------------------------ Standings ------------------------------ */

interface SdbTableRow { intRank?: string | number; idTeam: string; strTeam: string; strBadge?: string | null; strTeamBadge?: string | null; intPlayed?: string | number; intWin?: string | number; intDraw?: string | number; intLoss?: string | number; intGoalsFor?: string | number; intGoalsAgainst?: string | number; intGoalDifference?: string | number; intPoints?: string | number; strForm?: string | null; strGroup?: string | null; strDescription?: string | null }

function tableRows(rows: SdbTableRow[]): StandingRow[] {
  return rows.map((r) => ({
    rank: num(r.intRank) ?? 0, team: { id: Number(r.idTeam), name: r.strTeam, logo: r.strBadge ?? r.strTeamBadge ?? '' },
    played: num(r.intPlayed) ?? 0, won: num(r.intWin) ?? 0, drawn: num(r.intDraw) ?? 0, lost: num(r.intLoss) ?? 0,
    goalsFor: num(r.intGoalsFor) ?? 0, goalsAgainst: num(r.intGoalsAgainst) ?? 0, goalDifference: num(r.intGoalDifference) ?? 0, points: num(r.intPoints) ?? 0,
    form: r.strForm || null, group: r.strGroup || '',
  }));
}
function grouped(rows: StandingRow[], fallback: string) {
  const by = new Map<string, StandingRow[]>();
  for (const r of rows) by.set(r.group || fallback, [...(by.get(r.group || fallback) ?? []), r]);
  return [...by.entries()].map(([name, list]) => ({ name, rows: list.sort((a, b) => a.rank - b.rank) }));
}

/** A league table; an empty answer means the league has none (cups, many smaller leagues), not a failure. */
function tableOf(id: number, season: string) {
  return v1<{ table?: SdbTableRow[] | null }>(`lookuptable.php?l=${id}&s=${encodeURIComponent(season)}`, 900).catch((e: unknown) => {
    if (e instanceof SportsDbUnavailable && /empty answer/.test(e.message)) return { table: [] as SdbTableRow[] };
    throw e;
  });
}

export async function standings(slug: string) {
  const l = await leagueInfo(slug);
  if (!l.id || !l.seasonLabel) return { league: l, groups: [] as { name: string; rows: StandingRow[] }[] };
  const r = await tableOf(l.id, l.seasonLabel);
  return { league: l, groups: grouped(tableRows(r.table ?? []), l.name) };
}

export async function leagueOverview(slug: string) {
  const l = await leagueInfo(slug);
  if (!l.id) return { league: l, upcoming: [], results: [], teams: [] };
  const [next, last, teams] = await Promise.all([
    v1<{ events?: SdbEvent[] | null }>(`eventsnextleague.php?id=${l.id}`, 600).catch(() => ({ events: [] })),
    v1<{ events?: SdbEvent[] | null }>(`eventspastleague.php?id=${l.id}`, 600).catch(() => ({ events: [] })),
    v1<{ teams?: { idTeam: string; strTeam: string; strBadge?: string | null }[] | null }>(`lookup_all_teams.php?id=${l.id}`, 86_400).catch(() => ({ teams: [] })),
  ]);
  return {
    league: l,
    upcoming: (next.events ?? []).map((e) => eventToFixture(e)).sort((a, b) => a.date.localeCompare(b.date)),
    results: (last.events ?? []).map((e) => eventToFixture(e)).sort((a, b) => b.date.localeCompare(a.date)),
    teams: (teams.teams ?? []).map((t) => ({ id: Number(t.idTeam), name: t.strTeam, logo: t.strBadge ?? '' })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/* ------------------------------ League pages ------------------------------ */

/** What one part of a league page holds: data, genuinely nothing, or a provider failure. */
export type PartState = 'ok' | 'empty' | 'error';
export interface LeagueTeam { id: number; name: string; logo: string; country: string | null }
export type TeamsSource = 'official' | 'table' | 'fixtures' | null;

const SEASON_RE = /^\d{4}(-\d{4})?$/;
async function settle<T>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
  try { return { ok: true, value: await p }; } catch { return { ok: false }; }
}
const stateOf = (r: { ok: boolean }, n: number): PartState => (n > 0 ? 'ok' : r.ok ? 'empty' : 'error');

/** The seasons TheSportsDB holds for a league, newest first. */
async function seasonsOf(id: number) {
  const r = await v1<{ seasons?: { strSeason: string }[] | null }>(`search_all_seasons.php?id=${id}`, 86_400);
  return [...new Set((r.seasons ?? []).map((x) => x.strSeason).filter((x) => SEASON_RE.test(x)))].sort((a, b) => b.localeCompare(a));
}

type TeamListRow = { idTeam: string; strTeam: string; strBadge?: string | null; strCountry?: string | null };
/** Clubs in a competition without duplicates, from whichever source has them. */
function uniqueTeams(list: LeagueTeam[]) {
  const seen = new Map<number, LeagueTeam>();
  for (const t of list) if (t.id && t.name && !seen.has(t.id)) seen.set(t.id, t);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function seasonPage(id: number, name: string, season: string, current: boolean) {
  const now = Date.now();
  const tableP = settle(tableOf(id, season).then((r) => grouped(tableRows(r.table ?? []), name)));
  let upcoming: Fixture[] = [];
  let results: Fixture[] = [];
  let fixturesState: { ok: boolean };
  let official: LeagueTeam[] = [];
  let officialState: { ok: boolean } = { ok: true };
  let officialFrom = 'n/a';
  if (current) {
    const [next, past, teams] = await Promise.all([
      settle(v1<{ events?: SdbEvent[] | null }>(`eventsnextleague.php?id=${id}`, 600)),
      settle(v1<{ events?: SdbEvent[] | null }>(`eventspastleague.php?id=${id}`, 600)),
      settle(v1<{ teams?: { idTeam: string; strTeam: string; strBadge?: string | null; strCountry?: string | null }[] | null }>(`lookup_all_teams.php?id=${id}`, 86_400)),
    ]);
    upcoming = next.ok ? (next.value.events ?? []).map((e) => eventToFixture(e)) : [];
    results = past.ok ? (past.value.events ?? []).map((e) => eventToFixture(e)) : [];
    fixturesState = { ok: next.ok && past.ok };
    if (teams.ok) official = (teams.value.teams ?? []).map((t) => ({ id: Number(t.idTeam), name: t.strTeam, logo: t.strBadge ?? '', country: t.strCountry || null }));
    officialState = teams;
    officialFrom = teams.ok ? (official.length ? 'v1' : 'v1-empty') : 'v1-failed';
    if (!official.length) {
      // The newer list endpoint, for when the older one sends nothing.
      const listed = await settle(v2<{ list?: TeamListRow[] | null; teams?: TeamListRow[] | null }>(`list/teams/${id}`, 86_400));
      const rows = listed.ok ? listed.value.list ?? listed.value.teams ?? [] : [];
      official = rows.map((t) => ({ id: Number(t.idTeam), name: t.strTeam, logo: t.strBadge ?? '', country: t.strCountry || null }));
      officialFrom += listed.ok ? (official.length ? ' v2' : ' v2-empty') : ' v2-failed';
      if (listed.ok) officialState = listed;
    }
  } else {
    // Earlier seasons: the whole season's matches (past seasons rarely change, so kept a day).
    const all = await settle(v1<{ events?: SdbEvent[] | null }>(`eventsseason.php?id=${id}&s=${encodeURIComponent(season)}`, 86_400));
    fixturesState = all;
    const fixtures = all.ok ? (all.value.events ?? []).map((e) => eventToFixture(e)) : [];
    results = fixtures.filter((f) => f.finished || Date.parse(f.date) < now);
    upcoming = fixtures.filter((f) => !f.finished && Date.parse(f.date) >= now);
  }
  upcoming.sort((a, b) => a.date.localeCompare(b.date));
  results.sort((a, b) => b.date.localeCompare(a.date));
  const table = await tableP;
  const standings = table.ok ? table.value : [];
  // Clubs: the competition's own list when it has one (current season only), else the clubs in
  // its table, else the clubs in its confirmed matches. Nothing is invented.
  // Clubs: this season's table, else this season's matches; the provider's club list (which can
  // hold every club that ever took part, hundreds for a cup) only when neither has any, and
  // otherwise just to add each club's country. Nothing is invented.
  const countryOf = new Map(official.map((t) => [t.id, t.country]));
  const withCountry = (t: LeagueTeam) => ({ ...t, country: countryOf.get(t.id) ?? null });
  let teams = uniqueTeams(standings.flatMap((g) => g.rows.map((r) => withCountry({ id: Number(r.team.id), name: r.team.name, logo: r.team.logo ?? '', country: null }))));
  let teamsSource: TeamsSource = teams.length ? 'table' : null;
  if (!teams.length) {
    teams = uniqueTeams([...upcoming, ...results].flatMap((f) => [f.home, f.away].map((x) => withCountry({ id: Number(x.id), name: x.name, logo: x.logo ?? '', country: null }))));
    if (teams.length) teamsSource = 'fixtures';
  }
  if (!teams.length) {
    teams = uniqueTeams(official);
    if (teams.length) teamsSource = 'official';
  }
  const fixturesN = upcoming.length;
  const sections = {
    table: stateOf(table, standings.reduce((n, g) => n + g.rows.length, 0)),
    fixtures: stateOf(fixturesState, fixturesN),
    results: stateOf(fixturesState, results.length),
    teams: teams.length ? 'ok' as PartState : !officialState.ok || !table.ok || !fixturesState.ok ? 'error' as PartState : 'empty' as PartState,
  };
  return { season, upcoming, results, standings, teams, teamsSource, sections, officialFrom };
}

/**
 * A league page with only what TheSportsDB really holds for the chosen season: each part says
 * whether it has data, has none, or could not be read. With no season asked for, the league's
 * current season is used; when that has nothing at all yet, the previous season is shown and
 * marked as such.
 */
export async function leaguePage(slug: string, wanted?: string | null) {
  const info = await leagueInfo(slug);
  const none = { table: 'empty', fixtures: 'empty', results: 'empty', teams: 'empty' } as Record<string, PartState>;
  if (!info.id) return { league: info, covered: false, season: null as string | null, currentSeason: null as string | null, seasons: [] as string[], showingPrevious: false, upcoming: [] as Fixture[], results: [] as Fixture[], standings: [] as { name: string; rows: StandingRow[] }[], teams: [] as LeagueTeam[], teamsSource: null as TeamsSource, sections: none, officialFrom: 'n/a' };
  const seasonsR = await settle(seasonsOf(info.id));
  const seasons = seasonsR.ok ? seasonsR.value : [];
  const currentSeason = info.seasonLabel ?? seasons[0] ?? null;
  const asked = wanted && SEASON_RE.test(wanted) ? wanted : null;
  const season = asked ?? currentSeason;
  if (!season) return { league: info, covered: true, season: null, currentSeason, seasons, showingPrevious: false, upcoming: [], results: [], standings: [], teams: [], teamsSource: null, sections: none, officialFrom: 'n/a' };
  let page = await seasonPage(info.id, info.name, season, season === info.seasonLabel);
  let showingPrevious = false;
  const empty = (x: typeof page) => Object.values(x.sections).every((v) => v === 'empty');
  if (!asked && empty(page)) {
    const previous = seasons.find((x) => x < season);
    if (previous) {
      const before = await seasonPage(info.id, info.name, previous, false);
      if (!empty(before)) { page = before; showingPrevious = true; }
    }
  }
  return { league: info, covered: true, currentSeason, seasons, showingPrevious, ...page };
}

/* ------------------------------ Coverage audit ------------------------------ */

export type Coverage = 'complete' | 'partial' | 'none' | 'error';
const coverage = new Map<string, { coverage: Coverage; season: string | null }>();
export const coverageOf = (slug: string) => coverage.get(slug) ?? null;

/**
 * Asks about every followed league in turn, slowly (a few requests every 8 seconds, far inside
 * the plan's limit), and writes one line per league to the server log: what TheSportsDB holds
 * for its season. The answers stay in memory, so the league pages open from them afterwards.
 */
export async function auditCoverage(gapMs = 8_000) {
  for (const l of FOOTBALL_LEAGUES) {
    try {
      const p = await leaguePage(l.slug);
      const s = p.sections;
      const parts = Object.values(s);
      const kind: Coverage = !p.covered || parts.every((v) => v === 'empty') ? 'none' : parts.every((v) => v === 'ok') ? 'complete' : parts.some((v) => v === 'ok') ? 'partial' : 'error';
      coverage.set(l.slug, { coverage: kind, season: p.season });
      console.log(`[sports-coverage] ${l.slug} ${kind} id=${p.league.id ?? 'none'} season=${p.season ?? 'none'}${p.showingPrevious ? ' (previous; current ' + p.currentSeason + ' empty)' : ''} seasons=${p.seasons.length} table=${s.table}:${p.standings.reduce((n, g) => n + g.rows.length, 0)} fixtures=${s.fixtures}:${p.upcoming.length} results=${s.results}:${p.results.length} teams=${s.teams}:${p.teams.length}${p.teamsSource ? '/' + p.teamsSource : ''} official=${p.officialFrom}`);
    } catch (error) {
      coverage.set(l.slug, { coverage: 'error', season: null });
      console.log(`[sports-coverage] ${l.slug} error ${(error as Error).message}`);
    }
    if (gapMs) await new Promise((r) => setTimeout(r, gapMs).unref());
  }
}
let auditing: NodeJS.Timeout | null = null;
/** First audit two minutes after start, then twice a day. */
export function startCoverageAudit() {
  if (auditing || !paidSportsDbKey()) return;
  setTimeout(() => void auditCoverage().catch(() => undefined), 120_000).unref();
  auditing = setInterval(() => void auditCoverage().catch(() => undefined), 12 * 3600_000);
  auditing.unref();
}

/* ------------------------------ Teams ------------------------------ */

interface SdbTeamRow { idTeam: string; strTeam: string; strBadge?: string | null; strCountry?: string | null; intFormedYear?: string | null; strStadium?: string | null; strLocation?: string | null; idLeague?: string | null; strLeague?: string | null; idLeague2?: string | null; strLeague2?: string | null; idLeague3?: string | null; strLeague3?: string | null; idLeague4?: string | null; strLeague4?: string | null }

export async function team(id: number) {
  const ours = await ourLeagues();
  const [info, next, last, players] = await Promise.all([
    v1<{ teams?: SdbTeamRow[] | null }>(`lookupteam.php?id=${id}`, 86_400),
    v1<{ events?: SdbEvent[] | null }>(`eventsnext.php?id=${id}`, 600).catch(() => ({ events: [] })),
    v1<{ results?: SdbEvent[] | null; events?: SdbEvent[] | null }>(`eventslast.php?id=${id}`, 600).catch(() => ({ results: [] })),
    v1<{ player?: { idPlayer: string; strPlayer: string; strPosition?: string | null; strNumber?: string | null; dateBorn?: string | null; strCutout?: string | null; strThumb?: string | null }[] | null }>(`lookup_all_players.php?id=${id}`, 86_400).catch(() => ({ player: [] })),
  ]);
  const t = info.teams?.[0];
  if (!t) return null;
  const comps = ([[t.idLeague, t.strLeague], [t.idLeague2, t.strLeague2], [t.idLeague3, t.strLeague3], [t.idLeague4, t.strLeague4]] as [string | null | undefined, string | null | undefined][])
    .filter(([lid, name]) => lid && name)
    .map(([lid, name]) => ({ id: Number(lid), name: name!, logo: '', slug: ours.get(Number(lid)) ?? slugFor(lid, name) }));
  const age = (born?: string | null) => (born ? Math.floor((Date.now() - new Date(born).getTime()) / (365.25 * 86_400_000)) || null : null);
  return {
    team: { id: Number(t.idTeam), name: t.strTeam, logo: t.strBadge ?? '', country: t.strCountry ?? '', founded: num(t.intFormedYear), venue: [t.strStadium, t.strLocation].filter(Boolean).join(', ') || null },
    competitions: comps,
    upcoming: (next.events ?? []).map((e) => eventToFixture(e)),
    results: ((last as { results?: SdbEvent[] | null }).results ?? (last as { events?: SdbEvent[] | null }).events ?? []).map((e) => eventToFixture(e)).sort((a, b) => b.date.localeCompare(a.date)),
    squad: (players.player ?? []).filter((p) => p.strPosition !== 'Manager' && p.strPosition !== 'Coach').map((p) => ({ id: Number(p.idPlayer), name: p.strPlayer, age: age(p.dateBorn), number: num(p.strNumber), position: p.strPosition ?? '', photo: p.strCutout ?? p.strThumb ?? '' })),
  };
}

export async function searchTeams(q: string) {
  if (q.trim().length < 3) return [];
  const r = await v1<{ teams?: SdbTeamRow[] | null }>(`searchteams.php?t=${encodeURIComponent(q.trim())}`, 86_400);
  return (r.teams ?? []).slice(0, 20).map((t) => ({ id: Number(t.idTeam), name: t.strTeam, logo: t.strBadge ?? '', country: t.strCountry ?? '' }));
}

/* ------------------------------ Match detail ------------------------------ */

export async function matchDetail(id: number) {
  await ourLeagues();
  const ev = await v1<{ events?: SdbEvent[] | null }>(`lookupevent.php?id=${id}`, 15);
  const e = ev.events?.[0];
  if (!e) return null;
  const fixture = eventToFixture(e);
  const [timeline, lineup, stats] = await Promise.all([
    v1<{ timeline?: { strTimeline?: string | null; strTimelineDetail?: string | null; strHome?: string | null; strPlayer?: string | null; strAssist?: string | null; intTime?: string | number | null; idTeam?: string | null; strTeam?: string | null }[] | null }>(`lookuptimeline.php?id=${id}`, 30).catch(() => ({ timeline: [] })),
    v1<{ lineup?: { strPlayer: string; idPlayer?: string | null; strCutout?: string | null; strThumb?: string | null; strPosition?: string | null; strHome?: string | null; strSubstitute?: string | null; intSquadNumber?: string | number | null }[] | null }>(`lookuplineup.php?id=${id}`, 300).catch(() => ({ lineup: [] })),
    v1<{ eventstats?: { strStat: string; intHome?: string | number | null; intAway?: string | number | null }[] | null }>(`lookupeventstats.php?id=${id}`, 60).catch(() => ({ eventstats: [] })),
  ]);
  const sideOf = (home?: string | null) => (String(home).toLowerCase() === 'yes' ? fixture.home : fixture.away);
  const typeOf = (t?: string | null) => (/goal/i.test(t ?? '') ? 'Goal' : /card/i.test(t ?? '') ? 'Card' : /sub/i.test(t ?? '') ? 'subst' : t ?? '');
  const events = (timeline.timeline ?? []).map((x) => {
    const side = sideOf(x.strHome);
    return { minute: num(x.intTime), extra: null, teamId: num(x.idTeam) ?? side.id, team: x.strTeam ?? side.name, player: x.strPlayer ?? null, assist: x.strAssist || null, type: typeOf(x.strTimeline), detail: x.strTimelineDetail ?? x.strTimeline ?? '' };
  });
  const lineups = [fixture.home, fixture.away].map((side, i) => {
    const mine = (lineup.lineup ?? []).filter((p) => (String(p.strHome).toLowerCase() === 'yes') === (i === 0));
    const player = (p: (typeof mine)[number]) => ({ name: p.strPlayer, number: num(p.intSquadNumber), pos: p.strPosition ?? null, photo: p.strCutout || p.strThumb || null });
    return { teamId: side.id, team: side.name, logo: side.logo, formation: null, coach: null, startXI: mine.filter((p) => String(p.strSubstitute).toLowerCase() !== 'yes').map(player), substitutes: mine.filter((p) => String(p.strSubstitute).toLowerCase() === 'yes').map(player) };
  }).filter((l) => l.startXI.length || l.substitutes.length);
  const rows = stats.eventstats ?? [];
  const statistics = rows.length ? [
    { teamId: fixture.home.id, team: fixture.home.name, items: rows.map((s) => ({ type: s.strStat, value: s.intHome ?? null })) },
    { teamId: fixture.away.id, team: fixture.away.name, items: rows.map((s) => ({ type: s.strStat, value: s.intAway ?? null })) },
  ] : [];
  const [h2h, form, table] = await Promise.all([headToHead(fixture, e), recentForm(fixture), matchTable(e)]);
  return { sport: sportKeyOf(e.strSport), fixture, events, lineups, statistics: statistics.length ? statistics : cardsFromTimeline(fixture, events), h2h, form, table, info: { referee: e.strOfficial || null, spectators: num(e.intSpectators), season: e.strSeason || null, city: [e.strCity, e.strCountry].filter(Boolean).join(', ') || null } };
}

/** Our sport key for TheSportsDB's sport name. */
function sportKeyOf(name?: string | null) {
  if (!name || /^soccer$/i.test(name)) return 'football';
  return Object.entries(SDB_SPORTS).find(([, c]) => c.sport.toLowerCase() === name.toLowerCase())?.[0] ?? 'football';
}

/** No statistics from the provider: the cards counted from the match timeline (real events only). */
function cardsFromTimeline(fixture: Fixture, events: { teamId: number; type: string; detail: string }[]) {
  const cards = events.filter((x) => x.type === 'Card');
  if (!cards.length) return [];
  const count = (teamId: number, red: boolean) => cards.filter((c) => c.teamId === teamId && /red/i.test(c.detail) === red).length;
  return [fixture.home, fixture.away].map((t) => ({ teamId: t.id, team: t.name, items: [{ type: 'Yellow Cards', value: count(t.id, false) }, { type: 'Red Cards', value: count(t.id, true) }] }));
}

/** Earlier meetings of the two teams (both venues), newest first. */
async function headToHead(fixture: Fixture, e: SdbEvent) {
  if (!e.strHomeTeam || !e.strAwayTeam) return [];
  const q = (a: string, b: string) => v1<{ event?: SdbEvent[] | null }>(`searchevents.php?e=${encodeURIComponent(`${a}_vs_${b}`.replace(/ /g, '_'))}`, 21_600).then((r) => r.event ?? []).catch(() => [] as SdbEvent[]);
  const [a, b] = await Promise.all([q(e.strHomeTeam, e.strAwayTeam), q(e.strAwayTeam, e.strHomeTeam)]);
  const ids = new Set([fixture.home.id, fixture.away.id]);
  const seen = new Set<string>();
  return [...a, ...b]
    .filter((x) => x.idEvent !== e.idEvent && !seen.has(x.idEvent) && seen.add(x.idEvent) && ids.has(num(x.idHomeTeam) ?? -1) && ids.has(num(x.idAwayTeam) ?? -1))
    .map((x) => eventToFixture(x))
    .filter((f) => f.finished)
    .sort((x, y) => y.date.localeCompare(x.date))
    .slice(0, 10);
}

/** Each team's last results. */
async function recentForm(fixture: Fixture) {
  const last = (id: number) => (id ? v1<{ results?: SdbEvent[] | null; events?: SdbEvent[] | null }>(`eventslast.php?id=${id}`, 3_600).then((r) => r.results ?? r.events ?? []).catch(() => [] as SdbEvent[]) : Promise.resolve([] as SdbEvent[]));
  const [h, a] = await Promise.all([last(fixture.home.id), last(fixture.away.id)]);
  const rows = (list: SdbEvent[]) => list.map((x) => eventToFixture(x)).filter((f) => f.finished && f.id !== fixture.id).sort((x, y) => y.date.localeCompare(x.date)).slice(0, 5);
  return { home: rows(h), away: rows(a) };
}

/** The competition's table for the match's season (empty for cups and friendlies). */
async function matchTable(e: SdbEvent) {
  const id = num(e.idLeague);
  if (!id || !e.strSeason) return [];
  const r = await v1<{ table?: SdbTableRow[] | null }>(`lookuptable.php?l=${id}&s=${encodeURIComponent(e.strSeason)}`, 900).catch(() => ({ table: [] }));
  return grouped(tableRows(r.table ?? []), e.strLeague ?? '');
}

/* ------------------------------ Other sports ------------------------------ */

/** Our sport keys → TheSportsDB's sport names and the followed leagues (by name). */
export const SDB_SPORTS: Record<string, { sport: string; leagues: Record<string, RegExp> }> = {
  basketball: { sport: 'Basketball', leagues: { nba: /^NBA$/i, euroleague: /^EuroLeague( Basketball)?$/i, bal: /^Basketball Africa League$/i, wnba: /^WNBA$/i, ncaa: /^NCAA( Division I)?( Basketball)?$/i } },
  cricket: { sport: 'Cricket', leagues: { ipl: /^Indian Premier League$/i, 'big-bash': /^Big Bash League$/i, test: /Test (Cricket|Match|Series)|^ICC.*Test/i, odi: /One Day International|^ODI/i, t20i: /Twenty20 International|T20 International|^T20I/i, 't20-world-cup': /T20 World Cup/i, 'the-hundred': /^The Hundred/i } },
  volleyball: { sport: 'Volleyball', leagues: { 'volleyball-nations-league': /Nations League/i, superlega: /SuperLega/i } },
  rugby: { sport: 'Rugby', leagues: { 'six-nations': /Six Nations/i, 'rugby-championship': /^The Rugby Championship|^Rugby Championship/i, 'premiership-rugby': /Premiership Rugby/i, urc: /United Rugby Championship/i } },
  hockey: { sport: 'Ice Hockey', leagues: { nhl: /^NHL$/i, khl: /^KHL$/i } },
  handball: { sport: 'Handball', leagues: { 'ehf-champions-league': /EHF Champions League/i } },
  baseball: { sport: 'Baseball', leagues: { mlb: /^MLB$/i } },
  'american-football': { sport: 'American Football', leagues: { nfl: /^NFL$/i } },
};
const sportSlug = (sport: string, name?: string | null) => (name ? Object.entries(SDB_SPORTS[sport]?.leagues ?? {}).find(([, re]) => re.test(name))?.[0] ?? null : null);

function sportFixture(sport: string, e: SdbEvent, live = false) {
  const order = Object.keys(SDB_SPORTS[sport]!.leagues);
  const f = eventToFixture(e, live);
  return { ...ranked({ ...f, league: { ...f.league, slug: sportSlug(sport, f.league.name) } }, order), sport };
}

/** A day of games in another sport: the followed leagues, or every league with `all`. */
export async function sportGamesOn(sport: string, date: string, opts: { all?: boolean; league?: string; zone?: string } = {}) {
  const conf = SDB_SPORTS[sport];
  if (!conf) throw new SportsDbUnavailable('Unknown sport.');
  const rows = await eventsOnLocalDay(conf.sport, date, opts.zone);
  return rows
    .map((e) => sportFixture(sport, e))
    .filter((f) => (opts.league ? f.league.slug === opts.league : opts.all || f.league.slug))
    .sort(byBoard);
}

/** Live games of another sport: the plan's live feed (every 2 minutes), else the day's list. */
export async function sportLive(sport: string) {
  const conf = SDB_SPORTS[sport];
  if (!conf) throw new SportsDbUnavailable('Unknown sport.');
  try {
    const r = await v2<{ livescore?: SdbEvent[] | null; livescores?: SdbEvent[] | null }>(`livescore/${conf.sport.toLowerCase().replace(/ /g, '_')}`, 20);
    return (r.livescore ?? r.livescores ?? []).map((e) => sportFixture(sport, e, true)).filter((g) => g.live).sort(byBoard);
  } catch {
    return (await eventsAroundNow(conf.sport)).map((e) => sportFixture(sport, e)).filter((g) => g.live).sort(byBoard);
  }
}

async function sportLeagueIds(sport: string) {
  const conf = SDB_SPORTS[sport]!;
  const all = await v1<{ leagues?: { idLeague: string; strLeague: string; strSport: string }[] | null }>('all_leagues.php', 86_400).catch(() => ({ leagues: [] }));
  const map = new Map<string, { id: number; name: string }>();
  for (const l of all.leagues ?? []) {
    if (l.strSport !== conf.sport) continue;
    const slug = sportSlug(sport, l.strLeague);
    if (slug && !map.has(slug)) map.set(slug, { id: Number(l.idLeague), name: l.strLeague });
  }
  return map;
}

export async function sportLeagues(sport: string) {
  const ids = await sportLeagueIds(sport);
  return Object.keys(SDB_SPORTS[sport]!.leagues).map((slug) => ({ slug, name: ids.get(slug)?.name ?? slug, id: ids.get(slug)?.id ?? null }));
}

export async function sportStandings(sport: string, slug: string) {
  const l = (await sportLeagueIds(sport)).get(slug);
  if (!l) return { groups: [] };
  const row = await leagueRow(l.id).catch(() => null);
  if (!row?.strCurrentSeason) return { groups: [] };
  const r = await tableOf(l.id, row.strCurrentSeason);
  return { groups: grouped(tableRows(r.table ?? []), l.name).map((g) => ({ name: g.name, rows: g.rows.map((x) => ({ rank: x.rank, team: x.team, played: x.played, won: x.won, drawn: x.drawn, lost: x.lost, goalDifference: x.goalDifference, points: x.points, form: x.form })) })) };
}

/* ------------------------------ Predictions: picking a fixture ------------------------------ */

/** Football competitions whose name matches the search (followed ones first). */
export async function soccerCompetitions(q: string) {
  const ours = await ourLeagues();
  const all = await v1<{ leagues?: { idLeague: string; strLeague: string; strSport: string; strLeagueAlternate?: string | null }[] | null }>('all_leagues.php', 86_400).catch(() => ({ leagues: [] }));
  const needle = q.trim().toLowerCase();
  return (all.leagues ?? [])
    .filter((l) => l.strSport === 'Soccer' && (!needle || `${l.strLeague} ${l.strLeagueAlternate ?? ''}`.toLowerCase().includes(needle)))
    .map((l) => ({ id: Number(l.idLeague), name: l.strLeague, followed: ours.has(Number(l.idLeague)) || !!slugFor(l.idLeague, l.strLeague) }))
    .sort((a, b) => Number(b.followed) - Number(a.followed) || a.name.localeCompare(b.name))
    .slice(0, 40);
}

/** The next fixtures of a competition, from the data provider. */
export async function upcomingInLeague(leagueId: number) {
  await ourLeagues();
  const r = await v1<{ events?: SdbEvent[] | null }>(`eventsnextleague.php?id=${leagueId}`, 600);
  return (r.events ?? []).map((e) => eventToFixture(e)).filter((f) => !f.finished).sort((a, b) => a.date.localeCompare(b.date));
}

/** Upcoming fixtures of the teams whose name matches the search. */
export async function upcomingForTeam(q: string) {
  if (q.trim().length < 3) return [];
  await ourLeagues();
  const teams = await v1<{ teams?: SdbTeamRow[] | null }>(`searchteams.php?t=${encodeURIComponent(q.trim())}`, 86_400).catch(() => ({ teams: [] }));
  const ids = (teams.teams ?? []).slice(0, 3).map((t) => t.idTeam);
  const lists = await Promise.all(ids.map((id) => v1<{ events?: SdbEvent[] | null }>(`eventsnext.php?id=${id}`, 600).then((r) => r.events ?? []).catch(() => [] as SdbEvent[])));
  const seen = new Set<string>();
  return lists.flat().filter((e) => !seen.has(e.idEvent) && seen.add(e.idEvent)).map((e) => eventToFixture(e)).filter((f) => !f.finished).sort((a, b) => a.date.localeCompare(b.date));
}

/** One event as the provider describes it now, with its season and sport. */
export async function eventSnapshot(id: number) {
  await ourLeagues();
  const r = await v1<{ events?: SdbEvent[] | null }>(`lookupevent.php?id=${id}`, 30);
  const e = r.events?.[0];
  if (!e) return null;
  return { fixture: eventToFixture(e), season: e.strSeason ?? null, sport: e.strSport ?? 'Soccer' };
}

/**
 * Finds the provider's event for a match typed in by hand (teams and kick-off),
 * so it can be followed and settled from real data. Team names are matched to
 * the provider's own names first; the kick-off must agree within a day and a half.
 */
export async function findEvent(home: string, away: string, kickoff: Date) {
  const canonical = async (name: string) => (await searchTeams(name).catch(() => []))[0]?.name ?? name;
  const [h, a] = await Promise.all([canonical(home), canonical(away)]);
  const search = (x: string, y: string) => v1<{ event?: SdbEvent[] | null }>(`searchevents.php?e=${encodeURIComponent(`${x}_vs_${y}`.replace(/ /g, '_'))}`, 3_600).then((r) => r.event ?? []).catch(() => [] as SdbEvent[]);
  const list = [...(await search(h, a)), ...(h !== home || a !== away ? await search(home, away) : [])];
  const near = list.filter((e) => !e.strSport || /soccer/i.test(e.strSport)).map((e) => ({ e, f: eventToFixture(e) })).filter(({ f }) => Math.abs(new Date(f.date).getTime() - kickoff.getTime()) < 36 * 3_600_000);
  near.sort((x, y) => Math.abs(new Date(x.f.date).getTime() - kickoff.getTime()) - Math.abs(new Date(y.f.date).getTime() - kickoff.getTime()));
  return near[0] ? Number(near[0].e.idEvent) : null;
}

/** A team's players, for "Player to score". */
export async function squadOf(teamId: number) {
  const r = await v1<{ player?: { idPlayer: string; strPlayer: string; strPosition?: string | null; strNumber?: string | null }[] | null }>(`lookup_all_players.php?id=${teamId}`, 86_400).catch(() => ({ player: [] }));
  return (r.player ?? []).filter((p) => p.strPosition !== 'Manager' && p.strPosition !== 'Coach').map((p) => ({ id: p.idPlayer, name: p.strPlayer, position: p.strPosition ?? '', number: num(p.strNumber) }));
}
