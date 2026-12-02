import { DEFAULT_COMMUNITIES, DEFAULT_COMMUNITY_COUNTRIES, DEFAULT_TOPIC_GROUPS, TOPIC_KIND, slugify } from '@enhakkore/shared';
import { shortCode } from '../lib/ids';
import { readJsonSetting, writeJsonSetting } from '../lib/json';
import { prisma } from '../lib/prisma';
import { citiesOf } from '../routes/geo';
import { ownerAccount } from './owner';
import { searchCommons } from './osm';

/**
 * Enhakkore's own communities: in every supported country, one national
 * community per sport and one for movies ("Football Tanzania", "Movies
 * Nigeria"), owned by the Enhakkore account, each with ready-made groups for
 * the country's states or regions (or its biggest cities where a country has
 * very many small districts). Members join them, and create more groups.
 *
 * No members, messages or activity are invented: everything starts empty.
 * Cover photos are freely licensed Wikimedia Commons pictures, credited.
 * Runs a few communities at a time from the background timer.
 */

export const DEFAULTS_KEY = 'experiences.defaults';
interface State { countries: string[]; done: Record<string, true>; photos: Record<string, { url: string; credit: string } | null>; lastRunAt?: string; lastError?: string }
const initial = (): State => ({ countries: [...DEFAULT_COMMUNITY_COUNTRIES], done: {}, photos: {} });

export async function defaultsState() {
  return { ...initial(), ...(await readJsonSetting<State>(DEFAULTS_KEY, initial())) };
}

type RegionData = [string, string, [string, string][]][];
let regionData: RegionData | null = null;
function regions(code: string): string[] {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  regionData ??= (require('country-region-data/dist/data-umd.js') as { countryShortCode: string; regions: { name: string }[] }[]).map((c) => [c.countryShortCode, c.countryShortCode, c.regions.map((r) => [r.name, ''] as [string, string])]);
  return regionData.find((c) => c[0] === code)?.[2].map((r) => r[0]) ?? [];
}

/** States or regions, or the 20 biggest towns where a country lists very many small districts. */
export function groupPlaces(code: string): string[] {
  const list = regions(code);
  if (list.length && list.length <= 50) return list;
  const towns = citiesOf(code).slice(0, 20).map((c) => c.name);
  return towns.length ? towns : list.slice(0, 20);
}

/** The word a cover photo's title must contain, so a "swimming" photo really shows swimming. */
const MUST: Record<string, RegExp> = { football: /football|soccer/i, running: /marathon|running|runner|race/i, basketball: /basketball/i, tennis: /tennis/i, volleyball: /volleyball/i, cycling: /cycling|cyclist|bicycle race|tour du/i, swimming: /swimming|swimmer/i, gym: /gym|fitness|weight|workout/i, movies: /cinema|movie|film|theatre|theater/i };
/** Maps, logos and old archive pictures are never used as covers. */
const NOT_PHOTO = /\b(map|logo|flag|coat of arms|diagram|chart|svg|icon|stair|ca\.|statelib|library|archive|18\d\d|19[0-7]\d)\b/i;
export function goodCover(key: string, raw: string) {
  const file = raw.replace(/_/g, ' ');
  return !NOT_PHOTO.test(file) && (MUST[key]?.test(file) ?? true);
}

async function coverFor(spec: (typeof DEFAULT_COMMUNITIES)[number], countryName: string, state: State) {
  const key = `${spec.key}:${countryName}`;
  if (key in state.photos) return state.photos[key];
  let photo = (await searchCommons(`${spec.photo} ${countryName}`, 20)).find((p) => goodCover(spec.key, p.file));
  photo ??= (await searchCommons(spec.photo, 20)).find((p) => goodCover(spec.key, p.file));
  const value = photo ? { url: photo.thumb, credit: photo.credit } : null;
  state.photos[key] = value;
  return value;
}

/**
 * Covers chosen before the stricter rule: if a cover's file no longer passes, it is
 * cleared so fillMissingCovers picks a better one.
 */
export async function recheckCovers() {
  const rows = await prisma.community.findMany({ where: { defaultKey: { not: null }, kind: 'COMMUNITY', coverImage: { not: null } }, select: { id: true, defaultKey: true, coverImage: true } });
  const state = await defaultsState();
  let cleared = 0;
  for (const r of rows) {
    const spec = DEFAULT_COMMUNITIES.find((s) => r.defaultKey?.startsWith(`${s.section}:${s.key}:`));
    const file = decodeURIComponent(r.coverImage!.split('?')[0]!.split('/').pop() ?? '');
    if (spec && !goodCover(spec.key, file)) {
      await prisma.community.update({ where: { id: r.id }, data: { coverImage: null, coverCredit: null } });
      for (const k of Object.keys(state.photos)) if (k.startsWith(`${spec.key}:`) && state.photos[k]?.url === r.coverImage) delete state.photos[k];
      cleared += 1;
    }
  }
  if (cleared) await writeJsonSetting(DEFAULTS_KEY, state);
  return cleared;
}

/** Creates up to `batch` national communities (with their groups). Safe to run again: everything has a stable key. */
export async function runDefaultCommunitiesOnce(batch = 4) {
  const state = await defaultsState();
  const owner = await ownerAccount().catch(() => null);
  if (!owner) return { created: 0, groups: 0, remaining: -1, error: 'No Enhakkore admin account yet.' };
  let created = 0;
  let groups = 0;
  let lastError: string | undefined;
  outer: for (const code of state.countries) {
    const country = await prisma.country.findFirst({ where: { code } });
    if (!country) continue;
    for (const spec of DEFAULT_COMMUNITIES) {
      // Entertainment has one worldwide community per category instead.
      if (spec.section === 'ENTERTAINMENT') continue;
      const key = `${spec.section}:${spec.key}:${code}`;
      if (state.done[key]) continue;
      if (created >= batch) break outer;
      try {
        const category = await prisma.category.findFirst({ where: { kind: 'ACTIVITY', OR: [{ name: spec.category }, { slug: slugify(spec.category) }] } });
        let main = await prisma.community.findUnique({ where: { defaultKey: key } });
        // Repair: made before its category existed.
        if (main && !main.categoryId && category) {
          main = await prisma.community.update({ where: { id: main.id }, data: { categoryId: category.id } });
          await prisma.community.updateMany({ where: { parentId: main.id, categoryId: null }, data: { categoryId: category.id } });
        }
        if (!main) {
          const photo = await coverFor(spec, country.name, state).catch(() => null);
          const name = `${spec.name} ${country.name}`;
          let slug = slugify(name);
          if (await prisma.community.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
          main = await prisma.community.create({
            data: {
              slug, name, defaultKey: key, kind: 'COMMUNITY', official: true, scope: 'COUNTRY',
              summary: `The national ${spec.name.toLowerCase()} community for ${country.name}. Find a local group, meet players and join activities near you.`,
              description: `${name} is run by Enhakkore. Join the community, then join the group for your area (or start one). Announcements from the community team appear in your Chats.`,
              categoryId: category?.id ?? null, countryId: country.id, coverImage: photo?.url ?? null, coverCredit: photo?.credit ?? null,
              status: 'PUBLISHED', publishedAt: new Date(), chatEnabled: false, accessType: 'FREE', createdById: owner,
            },
          });
        }
        for (const place of groupPlaces(code)) {
          const gkey = `${key}:region:${place}`;
          if (await prisma.community.findUnique({ where: { defaultKey: gkey }, select: { id: true } })) continue;
          const gname = `${place} ${spec.name}`;
          let slug = slugify(`${gname} ${code}`);
          if (await prisma.community.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
          const city = await prisma.city.findFirst({ where: { countryId: country.id, name: place } });
          await prisma.community.create({
            data: {
              slug, name: gname, defaultKey: gkey, kind: 'GROUP', parentId: main.id, region: place, official: true,
              summary: `${spec.name} in ${place}: meet people nearby, plan activities and chat.`,
              categoryId: main.categoryId, countryId: country.id, cityId: city?.id ?? null,
              status: 'PUBLISHED', publishedAt: new Date(), chatEnabled: true, accessType: 'FREE', createdById: owner,
            },
          });
          groups += 1;
        }
        state.done[key] = true;
        created += 1;
      } catch (error) {
        lastError = `${key}: ${(error as Error).message}`;
        break outer;
      }
    }
  }
  const latest = await defaultsState();
  await writeJsonSetting(DEFAULTS_KEY, { ...latest, done: { ...latest.done, ...state.done }, photos: { ...latest.photos, ...state.photos }, lastRunAt: new Date().toISOString(), ...(lastError ? { lastError } : { lastError: undefined }) });
  const total = state.countries.length * DEFAULT_COMMUNITIES.length;
  const remaining = total - Object.keys({ ...latest.done, ...state.done }).length;
  if (created || groups) console.log(`[communities] created ${created} national communities and ${groups} groups; ${remaining} to go`);
  if (lastError) console.warn(`[communities] ${lastError}`);
  return { created, groups, remaining, error: lastError ?? null };
}

/** Photos that could not be fetched at creation (photo service unreachable) are retried later. */
export async function fillMissingCovers(limit = 6) {
  const rows = await prisma.community.findMany({ where: { defaultKey: { not: null }, kind: 'COMMUNITY', coverImage: null }, include: { country: true, category: true }, take: limit });
  const state = await defaultsState();
  let found = 0;
  for (const row of rows) {
    const spec = DEFAULT_COMMUNITIES.find((s) => row.defaultKey?.startsWith(`${s.section}:${s.key}:`));
    if (!spec || !row.country) continue;
    delete state.photos[`${spec.key}:${row.country.name}`];
    const photo = await coverFor(spec, row.country.name, state).catch(() => null);
    if (photo) {
      await prisma.community.update({ where: { id: row.id }, data: { coverImage: photo.url, coverCredit: photo.credit } });
      found += 1;
    }
  }
  if (found) await writeJsonSetting(DEFAULTS_KEY, { ...(await defaultsState()), photos: { ...(await defaultsState()).photos, ...state.photos } });
  return found;
}

/**
 * Topic groups inside every national community ("Matchmaking", "Players
 * Network", "Training & Tips"…), next to the regional groups. Idempotent:
 * each has a stable key; safe to run any time.
 */
export async function ensureTopicGroups(limit = 12) {
  const owner = await ownerAccount().catch(() => null);
  if (!owner) return 0;
  const mains = await prisma.community.findMany({ where: { defaultKey: { not: null }, kind: 'COMMUNITY' }, select: { id: true, defaultKey: true, categoryId: true, countryId: true, coverImage: true, name: true, country: { select: { code: true } } } });
  let made = 0;
  for (const main of mains) {
    const spec = DEFAULT_COMMUNITIES.find((x) => main.defaultKey!.startsWith(`${x.section}:${x.key}:`));
    if (!spec || spec.section === 'ENTERTAINMENT') continue;
    const topics = DEFAULT_TOPIC_GROUPS[TOPIC_KIND[spec.key] ?? 'team'] ?? [];
    for (const t of topics) {
      const name = t.name.replace('{s}', spec.name);
      const key = `${main.defaultKey}:topic:${slugify(t.name)}`;
      if (await prisma.community.findUnique({ where: { defaultKey: key }, select: { id: true } })) continue;
      let slug = slugify(`${name} ${spec.key} ${main.country?.code ?? ''}`);
      if (await prisma.community.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
      await prisma.community.create({ data: { slug, name, defaultKey: key, kind: 'GROUP', parentId: main.id, official: true, summary: t.summary.replace(/\{s\}/g, spec.name.toLowerCase()), categoryId: main.categoryId, countryId: main.countryId, status: 'PUBLISHED', publishedAt: new Date(), chatEnabled: true, accessType: 'FREE', createdById: owner } });
      made += 1;
      if (made >= limit * topics.length) return made;
    }
  }
  if (made) console.log(`[communities] created ${made} topic groups`);
  return made;
}
