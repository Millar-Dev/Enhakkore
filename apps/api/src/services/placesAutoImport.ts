import { env } from '../env';
import { readJsonSetting, writeJsonSetting } from '../lib/json';
import { prisma } from '../lib/prisma';
import { citiesOf } from '../routes/geo';
import { OSM_KINDS, searchPlaces, type CityArea, type OsmKind } from './osm';
import { cityFor, createPlaceFromCandidate, enrichFromWebsite, findFreePhotos } from './placeImport';
import { googleEnabled, matchPlacesBatch } from './googlePlaces';
import { runTanzaniaSeedOnce, tanzaniaSeedState, LANDMARKS, DEMOS } from './tanzaniaSeed';
import { runWorldClubsOnce } from './worldClubs';
import { scheduler } from './quietScheduler';
import { ensureTopicGroups, fillMissingCovers, recheckCovers, runDefaultCommunitiesOnce } from './defaultCommunities';
import { mergeEntertainment, runGlobalCommunitiesOnce } from './globalCommunities';

const ENT_MERGE_KEY = 'experiences.entertainmentMerge.v1';

/**
 * Automatic Explore import: city by city, largest first, for the countries the
 * team chose. Each run takes ONE city (so the free OpenStreetMap services are
 * used politely), finds named hotels and other stays, restaurants, cafés, and
 * bars, pubs, lounges and nightclubs, and publishes them in Explore marked
 * "Not yet verified", with the map source credited. The team edits any
 * listing to add what the map did not have.
 */

export const AUTO_KINDS: OsmKind[] = ['stays', 'restaurants', 'bars', 'cafes', 'attractions', 'parks', 'nationalParks', 'beaches'];
export const AUTO_IMPORT_KEY = 'places.autoImport';

export interface AutoImportState {
  enabled: boolean;
  /** ISO country codes, worked through in this order. */
  countries: string[];
  /** Towns smaller than this are skipped. */
  minPopulation: number;
  /** Most listings taken per kind in one city. */
  perKind: number;
  kinds: OsmKind[];
  /** Publish straight away (marked "Not yet verified") or keep as drafts. */
  publish: boolean;
  /** Fill gaps from the place's own website (social links, phone, email, a short description). */
  enrichWebsites: boolean;
  /** "TZ|Dar es Salaam" → result of that city. */
  /** Most Google photo lookups per day (each is billed by Google). 0 = off. */
  googleDailyLimit: number;
  googleUsed: { date: string; count: number };
  done: Record<string, { at: string; created: number; skipped: number; attempts?: number; error?: string; retry?: boolean; retryAfter?: string }>;
  lastRunAt: string | null;
}

export const AUTO_DEFAULTS: AutoImportState = {
  enabled: true,
  countries: ['TZ', 'KE', 'UG', 'RW'],
  minPopulation: 20_000,
  perKind: 60,
  kinds: AUTO_KINDS,
  publish: true,
  enrichWebsites: true,
  googleDailyLimit: 150,
  googleUsed: { date: '', count: 0 },
  done: {},
  lastRunAt: null,
};

export async function autoImportState() {
  const state = await readJsonSetting<AutoImportState>(AUTO_IMPORT_KEY, AUTO_DEFAULTS);
  return { ...AUTO_DEFAULTS, ...state, done: state.done ?? {} };
}

/** The next city to do: the first country's largest not-yet-done town above the size limit. */
export function nextCity(state: AutoImportState): { country: string; name: string; lat: number; lng: number; population: number } | null {
  for (const code of state.countries) {
    for (const c of citiesOf(code)) {
      if (c.population < state.minPopulation) break;
      const d = state.done[`${code}|${c.name}`];
      // A town that failed waits a while before its next try; others go ahead meanwhile.
      if (d?.retry && d.retryAfter && Date.parse(d.retryAfter) > Date.now()) continue;
      // Failures recorded before retries waited (fewer than six tries) are tried again too.
      if (!d || d.retry || (d.error && (d.attempts ?? 1) < 6)) return { country: code, name: c.name, lat: c.lat, lng: c.lng, population: c.population };
    }
  }
  return null;
}

/** A search box around the town, larger for bigger towns (3–25 km). */
export function boxAround(lat: number, lng: number, population: number): CityArea['bbox'] {
  const km = Math.min(25, Math.max(3, 3 + Math.sqrt(population) / 60));
  const dLat = km / 111;
  const dLng = km / (111 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  return [lat - dLat, lng - dLng, lat + dLat, lng + dLng];
}

/** One box for small towns; a 2×2 grid for big ones, 3×3 for cities over a million. */
export function tilesOf(bbox: CityArea['bbox'], population: number): CityArea['bbox'][] {
  if (population < 300_000) return [bbox];
  const k = population >= 1_000_000 ? 3 : 2;
  const [s, w, n, e] = bbox;
  const out: CityArea['bbox'][] = [];
  // The centre first: that is where most places are.
  const order = k === 3 ? [4, 1, 3, 5, 7, 0, 2, 6, 8] : [0, 1, 2, 3];
  for (const i of order) {
    const r = Math.floor(i / k);
    const c = i % k;
    out.push([s + ((n - s) * r) / k, w + ((e - w) * c) / k, s + ((n - s) * (r + 1)) / k, w + ((e - w) * (c + 1)) / k]);
  }
  return out;
}

let running = false;

/** Imports one city. Returns what happened, or null when there was nothing to do. */
export async function runAutoImportOnce(options: { force?: boolean } = {}) {
  if (running) return { busy: true as const };
  const state = await autoImportState();
  if (!state.enabled && !options.force) return null;
  const target = nextCity(state);
  if (!target) return null;
  running = true;
  const key = `${target.country}|${target.name}`;
  let created = 0;
  let skipped = 0;
  let error: string | undefined;
  let tilesTried = 0;
  let tilesOk = 0;
  let lastTileError = '';
  try {
    const country = await prisma.country.findFirst({ where: { code: target.country } });
    if (!country) throw new Error(`Country ${target.country} is not set up`);
    const area: CityArea = { name: target.name, displayName: `${target.name}, ${target.country}`, latitude: target.lat, longitude: target.lng, bbox: boxAround(target.lat, target.lng, target.population) };
    const city = await cityFor(country.id, target.name, area);
    const newIds: string[] = [];
    for (const kind of state.kinds.filter((k) => k in OSM_KINDS)) {
      // Big towns are searched in four smaller squares: one huge query is what busy servers give up on.
      // A square that fails is skipped (the town is kept with what was found); only a town
      // where every square fails counts as failed.
      const found = [];
      for (const tile of tilesOf(area.bbox, target.population)) {
        tilesTried += 1;
        try {
          found.push(...(await searchPlaces({ ...area, bbox: tile }, kind, state.perKind)));
          tilesOk += 1;
        } catch (e) {
          lastTileError = e instanceof Error ? e.message : String(e);
        }
        if (found.length >= state.perKind * 2) break;
      }
      for (const c of found.slice(0, state.perKind)) {
        const place = await createPlaceFromCandidate(c, { countryId: country.id, city, publish: state.publish, withPhotos: true });
        if (place) {
          created += 1;
          if (place.website) newIds.push(place.id);
        } else skipped += 1;
      }
      // A short pause between searches, as the public servers ask.
      await new Promise((r) => setTimeout(r, (env.nodeEnv === 'test') ? 0 : 2000));
    }
    if (state.enrichWebsites) for (const id of newIds.slice(0, 25)) await enrichFromWebsite(id).catch(() => false);
    if (tilesTried > 0 && tilesOk === 0) throw new Error(lastTileError || 'No map server answered');
  } catch (e) {
    error = e instanceof Error ? e.message.slice(0, 300) : 'failed';
  } finally {
    running = false;
  }
  // Read again so changes the team made meanwhile are kept. A city that fails
  // is tried again later (waiting longer each time); after six failures it is recorded and skipped.
  const latest = await autoImportState();
  const attempts = (latest.done[key]?.attempts ?? 0) + 1;
  const MAX_ATTEMPTS = 6;
  const wait = Math.min(24 * 60, 15 * 2 ** (attempts - 1)) * 60_000; // 15 min, 30, 60 … up to a day
  const entry = { at: new Date().toISOString(), created, skipped, attempts, ...(error ? { error } : {}), ...(error && attempts < MAX_ATTEMPTS ? { retry: true, retryAfter: new Date(Date.now() + wait).toISOString() } : {}) };
  await writeJsonSetting(AUTO_IMPORT_KEY, { ...latest, done: { ...latest.done, [key]: entry }, lastRunAt: new Date().toISOString() });
  if (!error) console.log(`[places] imported ${created} listings in ${target.name} (${target.country}); ${skipped} already listed`);
  else console.warn(`[places] ${target.name} (${target.country}): ${error}`);
  return { city: target.name, country: target.country, created, skipped, error: error ?? null };
}

/** Finds Google photos for listings that have none, within today's limit. */
export async function runGoogleMatchOnce(batch = 15) {
  if (!googleEnabled()) return null;
  const state = await autoImportState();
  const today = new Date().toISOString().slice(0, 10);
  const used = state.googleUsed?.date === today ? state.googleUsed.count : 0;
  const allowed = Math.min(batch, Math.max(0, state.googleDailyLimit - used));
  if (allowed <= 0) return { checked: 0, matched: 0 };
  const result = await matchPlacesBatch(allowed);
  const latest = await autoImportState();
  const usedNow = (latest.googleUsed?.date === today ? latest.googleUsed.count : 0) + result.checked;
  await writeJsonSetting(AUTO_IMPORT_KEY, { ...latest, googleUsed: { date: today, count: usedNow } });
  if (result.checked) console.log(`[google] checked ${result.checked} listings, found photos for ${result.matched}`);
  return result;
}

/** Free photos (map tags, Wikidata, nearby Commons) for listings that have none. */
export async function runFreePhotosOnce(batch = 40) {
  const result = await findFreePhotos(batch);
  if (result.checked) console.log(`[photos] checked ${result.checked} listings, found free photos for ${result.found}`);
  return result;
}

/** Tanzania landmarks and demo listings, a few at a time until all are done. */
async function seedWhileUnfinished() {
  try {
    const state = await tanzaniaSeedState();
    if (Object.keys(state.landmarks).length >= LANDMARKS.length && Object.keys(state.demos).length >= DEMOS.length) return;
    await runTanzaniaSeedOnce(10);
  } catch (e) {
    console.error('[tanzania]', e);
  }
}

/** Enhakkore's national communities and their groups, a few at a time; then any missing cover photos. */
let coversRechecked = false;
async function communitiesWhileUnfinished() {
  try {
    const r = await runDefaultCommunitiesOnce(6);
    await ensureTopicGroups(12);
    await runGlobalCommunitiesOnce(8);
    // One community per Entertainment category: merge the older ones once.
    if (!(await readJsonSetting<{ at?: string }>(ENT_MERGE_KEY, {})).at) {
      const m = await mergeEntertainment();
      if (!m.error) await writeJsonSetting(ENT_MERGE_KEY, { at: new Date().toISOString(), ...m });
    }
    if (r.remaining === 0) {
      if (!coversRechecked) { coversRechecked = true; await recheckCovers(); }
      await fillMissingCovers(6);
    }
  } catch (e) {
    console.error('[communities]', e);
  }
}

let started = false;
/** One city every few minutes while people are using Enhakkore (background work: see quietScheduler). */
export function startAutoImport(intervalMs = 4 * 60 * 1000) {
  if (started || (env.nodeEnv === 'test')) return;
  started = true;
  scheduler.register({
    name: 'places-import',
    everyMs: intervalMs,
    run: async () => {
      await Promise.allSettled([
        runAutoImportOnce().catch((e) => console.error('[places]', e)),
        runGoogleMatchOnce().catch((e) => console.error('[google]', e)),
        runFreePhotosOnce().catch((e) => console.error('[photos]', e)),
        seedWhileUnfinished(),
        communitiesWhileUnfinished(),
        process.env.WORLD_CLUBS !== 'off' ? runWorldClubsOnce(3).catch((e) => console.error('[clubs]', e)) : Promise.resolve(),
      ]);
    },
  });
  setTimeout(() => void communitiesWhileUnfinished(), 45_000);
  setTimeout(() => void seedWhileUnfinished(), 30_000);
  setTimeout(() => void runAutoImportOnce().catch((e) => console.error('[places]', e)), 60_000);
  setTimeout(() => void runFreePhotosOnce().catch((e) => console.error('[photos]', e)), 20_000);
}
