import { TOP_CLUBS, TOP_CLUB_SOURCE_SPORT, slugify } from '@enhakkore/shared';
import { env } from '../env';
import { shortCode } from '../lib/ids';
import { safeFetch } from '../lib/urlGuard';
import { readJsonSetting, writeJsonSetting } from '../lib/json';
import { prisma } from '../lib/prisma';
import { ownerAccount } from './owner';
import { scheduler } from './quietScheduler';
import { processImage, putStoredFile } from './storage/db';

/**
 * One worldwide fan community for every club, in every team sport.
 *
 * Clubs and their badges come from TheSportsDB (a public sports database).
 * Each badge is downloaded once, sized, and kept in our own database, so it
 * never disappears if the source changes. Every community is owned by the
 * Enhakkore owner account, starts with no invented members, and says it is a
 * fan community, not the club's official page.
 *
 * Works through a few leagues at a time from the background timer. The free
 * TheSportsDB key returns a limited number of teams per league; a paid key in
 * THESPORTSDB_KEY lists every team.
 */

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
let http: Fetch = (...args) => fetch(...args);
/** Badge addresses come from TheSportsDB's community-edited data: fetched with the address checks (no private hosts). */
const safeLogoFetch: Fetch = (input, init) => safeFetch(input, { redirect: 'follow', maxBytes: 10 * 1024 * 1024, onTooBig: 'error', timeoutMs: 20_000, signal: init?.signal ?? undefined });
let logoHttp: Fetch = safeLogoFetch;
export function setClubsFetch(next: Fetch | null) {
  http = next ?? ((...args) => fetch(...args));
  logoHttp = next ?? safeLogoFetch;
}

const BASE = 'https://www.thesportsdb.com/api/v1/json';
const KEY = 'clubs.world';

/** TheSportsDB sport → our Sports & Fitness category. Sports without teams (tennis, golf…) are skipped. */
export const TEAM_SPORTS: Record<string, string> = {
  Soccer: 'Football',
  Basketball: 'Basketball',
  Volleyball: 'Volleyball',
  'Ice Hockey': 'Ice Hockey',
  'American Football': 'American Football',
  Baseball: 'Baseball',
  Rugby: 'Rugby',
  Cricket: 'Cricket',
  Handball: 'Handball',
  'Australian Football': 'Australian Football',
  'Field Hockey': 'Hockey',
  Netball: 'Netball',
  Futsal: 'Futsal',
};

interface State { sports: string[]; queue: { id: string; name: string; sport: string }[]; loaded: boolean; done: number; clubs: number; communities: number; logos: number; lastRunAt?: string; lastError?: string | null; paid?: boolean }
const initial = (): State => ({ sports: Object.keys(TEAM_SPORTS), queue: [], loaded: false, done: 0, clubs: 0, communities: 0, logos: 0, lastError: null });

export async function worldClubsState(): Promise<State> {
  return { ...initial(), ...(await readJsonSetting<State>(KEY, initial())) };
}
export async function setWorldClubSports(sports: string[]) {
  const s = await worldClubsState();
  await writeJsonSetting(KEY, { ...s, sports: sports.filter((x) => x in TEAM_SPORTS), queue: [], loaded: false });
}

/** The free key that worked last (TheSportsDB has changed its public test key before). */
let freeKey = '';
/** Set when TheSportsDB refuses the paid key: the free keys are used instead until the server restarts. */
let paidKeyRefused = false;
export const paidSportsDbKey = () => (paidKeyRefused ? '' : (process.env.THESPORTSDB_KEY ?? '').trim().replace(/^["']|["']$/g, ''));
/** Paths the paid key answered 404 for: those are asked with the free access (the key itself still works elsewhere). */
const paidMissing = new Set<string>();
async function getJson<T>(path: string): Promise<T> {
  const endpoint = path.split('?')[0]!;
  const paid = paidMissing.has(endpoint) ? '' : paidSportsDbKey();
  const keys = paid ? [paid] : [...new Set([freeKey, '123', '3'].filter(Boolean))];
  let status = 0;
  for (const k of keys) {
    const r = await http(`${BASE}/${encodeURIComponent(k)}/${path}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
    if (r.ok) {
      if (!paid) freeKey = k;
      return (await r.json()) as T;
    }
    status = r.status;
    if (paid && r.status === 404) {
      paidMissing.add(endpoint);
      console.warn(`[clubs] TheSportsDB has no ${endpoint} for the paid key (404); asking it with the free access`);
      return getJson<T>(path);
    }
    if (paid && [400, 401, 403].includes(r.status)) {
      paidKeyRefused = true;
      console.warn(`[clubs] TheSportsDB refused THESPORTSDB_KEY (${r.status}). Check the value in Render (only the key, no spaces or quotes). Using the free access for now.`);
      return getJson<T>(path);
    }
    if (r.status !== 401 && r.status !== 403) break;
  }
  throw new Error(`TheSportsDB answered ${status}`);
}

interface SdbTeam { idTeam: string; strTeam: string; strSport: string; strLeague?: string | null; strCountry?: string | null; strBadge?: string | null; strTeamBadge?: string | null; strLogo?: string | null; intFormedYear?: string | null; strStadium?: string | null; strWebsite?: string | null; strDescriptionEN?: string | null }

async function sportCategory(sport: string) {
  const name = TEAM_SPORTS[sport]!;
  const existing = await prisma.category.findFirst({ where: { kind: 'ACTIVITY', OR: [{ name }, { slug: slugify(name) }] } });
  if (existing) return existing.id;
  const created = await prisma.category.create({ data: { kind: 'ACTIVITY', name, slug: slugify(name), experienceSection: 'SPORTS', section: 'SPORTS', status: 'PUBLISHED' } });
  return created.id;
}

/** Downloads a badge, sizes it (512px WebP, transparency kept) and stores it with us. Returns our own address. */
export async function storeLogo(url: string, name: string): Promise<string | null> {
  try {
    const r = await logoHttp(url.startsWith('http') ? url : `https://${url}`, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return null;
    const type = r.headers.get('content-type') ?? 'image/png';
    const out = await processImage(Buffer.from(await r.arrayBuffer()), type.startsWith('image/') ? type : 'image/png', 512);
    const file = `enhakkore/club-logos/${name}.${out.format}`;
    await putStoredFile(`public/${file}`, out.bytes, out.contentType);
    return `${env.apiUrl}/uploads/${file}`;
  } catch {
    return null;
  }
}

async function countryId(name: string | null | undefined) {
  if (!name) return null;
  const n = name.replace(/^USA$/, 'United States').replace(/^England|Scotland|Wales|Northern Ireland$/, 'United Kingdom');
  return (await prisma.country.findFirst({ where: { name: n }, select: { id: true } }))?.id ?? null;
}

/** Adds one club (or links an existing one) and its worldwide community. */
export async function importTeam(t: SdbTeam, owner: string, s: State) {
  if (!t.idTeam || !t.strTeam || !(t.strSport in TEAM_SPORTS)) return;
  const externalId = `thesportsdb:${t.idTeam}`;
  let club = await prisma.club.findUnique({ where: { externalId } });
  const sportId = await sportCategory(t.strSport);
  if (!club) {
    club = await prisma.club.findFirst({ where: { externalId: null, name: t.strTeam } });
    let slug = slugify(t.strTeam);
    if (!club && (await prisma.club.findUnique({ where: { slug } }))) slug = `${slug}-${slugify(t.strSport)}`;
    if (!club && (await prisma.club.findUnique({ where: { slug } }))) slug = `${slug}-${shortCode(4).toLowerCase()}`;
    const badge = t.strBadge || t.strTeamBadge || t.strLogo;
    const logoUrl = badge ? await storeLogo(`${badge}`, slug) : null;
    if (logoUrl) s.logos += 1;
    const data = { externalId, leagueName: t.strLeague ?? null, sportId, countryId: await countryId(t.strCountry), founded: Number(t.intFormedYear) || null, stadium: t.strStadium || null, website: t.strWebsite ? (t.strWebsite.startsWith('http') ? t.strWebsite : `https://${t.strWebsite}`) : null, description: t.strDescriptionEN ? t.strDescriptionEN.slice(0, 1500) : null, status: 'PUBLISHED' };
    club = club
      ? await prisma.club.update({ where: { id: club.id }, data: { ...data, logoUrl: club.logoUrl ?? logoUrl } })
      : await prisma.club.create({ data: { ...data, slug, name: t.strTeam, logoUrl, createdById: owner } });
    s.clubs += 1;
  }
  if (await ensureClubCommunity(club, owner, sportId)) s.communities += 1;
}

/** The single worldwide fan community of a club (created once). Returns true when it was created now. */
async function ensureClubCommunity(club: { id: string; name: string; leagueName: string | null; logoUrl: string | null }, owner: string, sportId: string) {
  if (await prisma.community.findFirst({ where: { clubId: club.id, kind: 'COMMUNITY', scope: 'GLOBAL' }, select: { id: true } })) return false;
  const name = `${club.name} Fans Worldwide`;
  let slug = slugify(name);
  if (await prisma.community.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
  await prisma.community.create({
    data: {
      slug, name, kind: 'COMMUNITY', scope: 'GLOBAL', official: true, clubId: club.id, categoryId: sportId, coverImage: club.logoUrl,
      summary: `The worldwide community for ${club.name} supporters${club.leagueName ? ` (${club.leagueName})` : ''}. A fan community on Enhakkore, not an official club page.`,
      status: 'PUBLISHED', publishedAt: new Date(), chatEnabled: true, accessType: 'FREE', createdById: owner,
      members: { create: { userId: owner, role: 'OWNER', status: 'ACTIVE' } },
    },
  });
  return true;
}

/**
 * The world's big clubs (shared TOP_CLUBS) — each gets its club record and
 * exactly one worldwide community straight away, without waiting for the
 * league-by-league import. Badges are filled in afterwards by fillTopClubLogos.
 */
export async function ensureTopClubs() {
  const owner = await ownerAccount().catch(() => null);
  if (!owner) return { clubs: 0, communities: 0 };
  let made = 0;
  for (const [i, t] of TOP_CLUBS.entries()) {
    const sportId = await sportCategory(TOP_CLUB_SOURCE_SPORT[t.sport]);
    let club = await prisma.club.findFirst({ where: { name: t.name, OR: [{ sportId }, { sportId: null }] } }) ?? (t.search ? await prisma.club.findFirst({ where: { name: t.search, sportId } }) : null);
    if (club) {
      club = await prisma.club.update({ where: { id: club.id }, data: { topRank: i + 1, status: 'PUBLISHED', sportId: club.sportId ?? sportId, leagueName: club.leagueName ?? t.league, countryId: club.countryId ?? (await countryId(t.country)) } });
    } else {
      let slug = slugify(t.name);
      if (await prisma.club.findUnique({ where: { slug } })) slug = `${slug}-${slugify(t.sport)}`;
      if (await prisma.club.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
      club = await prisma.club.create({ data: { slug, name: t.name, sportId, countryId: await countryId(t.country), leagueName: t.league, topRank: i + 1, status: 'PUBLISHED', createdById: owner } });
    }
    if (await ensureClubCommunity(club, owner, sportId)) made += 1;
  }
  return { clubs: TOP_CLUBS.length, communities: made };
}

/** Fetches badges for big clubs that have none yet (a few per run), stores them with us, and uses them as community covers. */
export async function fillTopClubLogos(limit = 8) {
  const rows = await prisma.club.findMany({ where: { topRank: { not: null }, logoUrl: null }, orderBy: { topRank: 'asc' }, take: limit });
  let filled = 0;
  for (const c of rows) {
    const t = TOP_CLUBS[c.topRank! - 1];
    if (!t || t.name !== c.name) continue;
    try {
      const r = await getJson<{ teams?: SdbTeam[] | null }>(`searchteams.php?t=${encodeURIComponent(t.search ?? t.name)}`);
      const want = TOP_CLUB_SOURCE_SPORT[t.sport];
      const hit = (r.teams ?? []).find((x) => x.strSport === want);
      const badge = hit && (hit.strBadge || hit.strTeamBadge || hit.strLogo);
      if (!hit || !badge) continue;
      const logoUrl = await storeLogo(badge, c.slug);
      if (!logoUrl) continue;
      const externalId = `thesportsdb:${hit.idTeam}`;
      const taken = await prisma.club.findUnique({ where: { externalId }, select: { id: true } });
      await prisma.club.update({ where: { id: c.id }, data: { logoUrl, ...(taken ? {} : { externalId }), founded: c.founded ?? (Number(hit.intFormedYear) || null), stadium: c.stadium ?? (hit.strStadium || null) } });
      await prisma.community.updateMany({ where: { clubId: c.id, scope: 'GLOBAL', coverImage: null }, data: { coverImage: logoUrl } });
      filled += 1;
    } catch (e) {
      console.warn(`[clubs] badge for ${c.name}: ${(e as Error).message}`);
    }
  }
  return filled;
}

/** Leagues of the big clubs go first in the worldwide import. */
const PRIORITY = /English Premier League|Spanish La Liga|Italian Serie A|German Bundesliga|French Ligue 1|NBA|Dutch Eredivisie|Portuguese Primeira|Scottish Premier|Turkish Super|Egyptian Premier|South African Premier|Tanzanian|Kenyan Premier|Brazilian Serie A|Argentin|Mexican|American Major League Soccer|Saudi|NFL|MLB|NHL|EuroLeague|Indian Premier League/i;

/** Imports the teams of a few leagues. Safe to run any time: every club has a stable source id. */
export async function runWorldClubsOnce(leagues = 3) {
  const s = await worldClubsState();
  const owner = await ownerAccount().catch(() => null);
  if (!owner) return { ...s, error: 'No Enhakkore admin account yet.' };
  try {
    // A paid key lists every team: go through all the leagues once more with it (clubs already here are kept, not doubled).
    if (paidSportsDbKey() && !s.paid) {
      s.paid = true;
      s.loaded = false;
      s.queue = [];
      console.log('[clubs] paid TheSportsDB key found: loading every league again with full team lists');
    }
    if (!s.loaded) {
      const all = await getJson<{ leagues?: { idLeague: string; strLeague: string; strSport: string }[] }>('all_leagues.php');
      s.queue = (all.leagues ?? []).filter((l) => s.sports.includes(l.strSport) && !/^_/.test(l.strLeague)).map((l) => ({ id: l.idLeague, name: l.strLeague, sport: l.strSport }));
      s.queue.sort((a, b) => Number(PRIORITY.test(b.name)) - Number(PRIORITY.test(a.name)));
      s.loaded = true;
    }
    for (let i = 0; i < leagues && s.queue.length; i++) {
      const league = s.queue[0]!;
      const r = await getJson<{ teams?: SdbTeam[] | null }>(`lookup_all_teams.php?id=${league.id}`);
      for (const t of r.teams ?? []) await importTeam(t, owner, s);
      s.queue.shift();
      s.done += 1;
    }
    s.lastError = null;
  } catch (e) {
    s.lastError = (e as Error).message;
  }
  // The key was refused: go through the leagues again once a working key is saved.
  if (paidKeyRefused) s.paid = false;
  s.lastRunAt = new Date().toISOString();
  await writeJsonSetting(KEY, s);
  if (s.lastError) console.warn(`[clubs] ${s.lastError}`);
  return s;
}

let topStarted = false;
/** Creates the big clubs' communities shortly after start, then keeps filling their badges until all have one. */
export function startTopClubs() {
  if (topStarted) return;
  topStarted = true;
  setTimeout(() => void ensureTopClubs().then(() => fillTopClubLogos()).catch((e) => console.error('[clubs]', e)), 20_000);
  // Background work: runs while people are using Enhakkore (see quietScheduler) and stops for good once every badge is in.
  scheduler.register({
    name: 'top-club-logos',
    everyMs: 3 * 60_000,
    run: async () => {
      const filled = await fillTopClubLogos();
      if (filled > 0) return;
      const left = await prisma.club.count({ where: { topRank: { not: null }, logoUrl: null } });
      if (!left) scheduler.unregister('top-club-logos');
    },
  });
}
