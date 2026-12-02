import { slugify } from '@enhakkore/shared';
import { env } from '../env';
import { shortCode } from '../lib/ids';
import { readJsonSetting, writeJsonSetting } from '../lib/json';
import { prisma } from '../lib/prisma';
import { ownerAccount } from './owner';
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
export function setClubsFetch(next: Fetch | null) {
  http = next ?? ((...args) => fetch(...args));
}

const BASE = 'https://www.thesportsdb.com/api/v1/json';
const key = () => process.env.THESPORTSDB_KEY || '3';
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

interface State { sports: string[]; queue: { id: string; name: string; sport: string }[]; loaded: boolean; done: number; clubs: number; communities: number; logos: number; lastRunAt?: string; lastError?: string | null }
const initial = (): State => ({ sports: Object.keys(TEAM_SPORTS), queue: [], loaded: false, done: 0, clubs: 0, communities: 0, logos: 0, lastError: null });

export async function worldClubsState(): Promise<State> {
  return { ...initial(), ...(await readJsonSetting<State>(KEY, initial())) };
}
export async function setWorldClubSports(sports: string[]) {
  const s = await worldClubsState();
  await writeJsonSetting(KEY, { ...s, sports: sports.filter((x) => x in TEAM_SPORTS), queue: [], loaded: false });
}

async function getJson<T>(path: string): Promise<T> {
  const r = await http(`${BASE}/${key()}/${path}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`TheSportsDB answered ${r.status}`);
  return (await r.json()) as T;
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
    const r = await http(url.startsWith('http') ? url : `https://${url}`, { signal: AbortSignal.timeout(20_000) });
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
  if (await prisma.community.findFirst({ where: { clubId: club.id, kind: 'COMMUNITY', scope: 'GLOBAL' }, select: { id: true } })) return;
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
  s.communities += 1;
}

/** Imports the teams of a few leagues. Safe to run any time: every club has a stable source id. */
export async function runWorldClubsOnce(leagues = 3) {
  const s = await worldClubsState();
  const owner = await ownerAccount().catch(() => null);
  if (!owner) return { ...s, error: 'No Enhakkore admin account yet.' };
  try {
    if (!s.loaded) {
      const all = await getJson<{ leagues?: { idLeague: string; strLeague: string; strSport: string }[] }>('all_leagues.php');
      s.queue = (all.leagues ?? []).filter((l) => s.sports.includes(l.strSport) && !/^_/.test(l.strLeague)).map((l) => ({ id: l.idLeague, name: l.strLeague, sport: l.strSport }));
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
  s.lastRunAt = new Date().toISOString();
  await writeJsonSetting(KEY, s);
  if (s.lastError) console.warn(`[clubs] ${s.lastError}`);
  return s;
}
