import { env } from '../env';
import { readJsonSetting, writeJsonSetting } from '../lib/json';
import { FREE_LICENSE } from './osm';
import { processImage, putStoredFile } from './storage/db';

/**
 * One large photo per Experiences category, shown on the category banners.
 *
 * The photos are freely licensed pictures from Wikimedia Commons (public
 * domain, CC0, CC BY or CC BY-SA only), downloaded once, resized to WebP and
 * stored with us — the banner never depends on a link that can go away. Each
 * keeps its author, licence and source page, and the banner credits them.
 * They are general pictures of the category, never presented as places
 * Enhakkore has visited.
 */

export const BANNER_KEYS = ['FOOD', 'STAYS', 'VENUES', 'ATTRACTIONS'] as const;
export type BannerKey = (typeof BANNER_KEYS)[number];

/** What to look for, best first. "Quality images" are photos Commons reviewers have checked for sharpness and exposure. */
const QUERIES: Record<BannerKey, string[]> = {
  FOOD: ['restaurant interior incategory:Quality_images', 'restaurant table food incategory:Quality_images', 'restaurant dining room', 'restaurant interior'],
  STAYS: ['hotel swimming pool incategory:Quality_images', 'resort pool incategory:Quality_images', 'hotel room incategory:Quality_images', 'hotel swimming pool'],
  VENUES: ['wedding venue garden incategory:Quality_images', 'banquet hall incategory:Quality_images', 'ballroom incategory:Quality_images', 'event hall interior'],
  ATTRACTIONS: ['Zanzibar beach incategory:Quality_images', 'Kilimanjaro incategory:Quality_images', 'Serengeti incategory:Quality_images', 'Zanzibar beach'],
};

export interface BannerPhoto { url: string; credit: string; license: string; source: string; file: string; storedAt: string }
export type BannerSet = Partial<Record<BannerKey, BannerPhoto>> & { skipped?: Partial<Record<BannerKey, string[]>> };

const SETTING = 'experiences.banners.v1';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const UA = 'Enhakkore-Banners/1.0 (+https://www.theenhakkore.com)';

type Fetch = typeof fetch;
let http: Fetch = (...args) => fetch(...args);
/** Tests replace the network. */
export function setBannerFetch(next: Fetch | null) { http = next ?? ((...args) => fetch(...args)); }

const strip = (html?: string) => (html ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

interface Candidate { file: string; thumb: string; width: number; height: number; license: string; artist: string; source: string }

async function search(text: string): Promise<Candidate[]> {
  const params = new URLSearchParams({
    action: 'query', generator: 'search', gsrsearch: `${text} filetype:bitmap`, gsrnamespace: '6', gsrlimit: '20',
    prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: '1600', iiextmetadatafilter: 'Artist|LicenseShortName|License', format: 'json',
  });
  const r = await http(`${COMMONS}?${params}`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`Commons answered ${r.status}`);
  const data = (await r.json()) as { query?: { pages?: Record<string, { title: string; index?: number; imageinfo?: { thumburl?: string; url: string; width: number; height: number; descriptionurl: string; extmetadata?: Record<string, { value: string }> }[] }> } };
  return Object.values(data.query?.pages ?? {})
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .flatMap((p) => {
      const info = p.imageinfo?.[0];
      if (!info) return [];
      const meta = info.extmetadata ?? {};
      const license = strip(meta.LicenseShortName?.value) || strip(meta.License?.value);
      return [{ file: p.title, thumb: info.thumburl ?? info.url, width: info.width, height: info.height, license, artist: strip(meta.Artist?.value) || 'Unknown author', source: info.descriptionurl }];
    });
}

/** Landscape, large enough for a phone-wide banner, freely licensed, not already used for another category. */
function suitable(c: Candidate, used: Set<string>) {
  return FREE_LICENSE.test(c.license) && c.width >= 1600 && c.width / c.height >= 1.25 && c.width / c.height <= 2.2 && !used.has(c.file) && !/logo|map|diagram|plan|chart|svg/i.test(c.file);
}

async function store(key: BannerKey, c: Candidate): Promise<BannerPhoto> {
  const r = await http(c.thumb, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`image answered ${r.status}`);
  const out = await processImage(Buffer.from(await r.arrayBuffer()), r.headers.get('content-type') ?? 'image/jpeg', 1600);
  const file = `enhakkore/experience-banners/${key.toLowerCase()}-${Date.now().toString(36)}.${out.format}`;
  await putStoredFile(`public/${file}`, out.bytes, out.contentType);
  return {
    url: `${env.apiUrl}/uploads/${file}`,
    credit: `Photo: ${c.artist.slice(0, 100)}, ${c.license}, via Wikimedia Commons`,
    license: c.license,
    source: c.source,
    file: c.file,
    storedAt: new Date().toISOString(),
  };
}

export async function readBanners(): Promise<BannerSet> {
  return readJsonSetting<BannerSet>(SETTING, {});
}

/**
 * Finds and stores a photo for every category that has none (or, with
 * `replace`, swaps that category for the next suitable photo — the old file
 * is skipped from then on). Failures leave a category empty; the website then
 * shows its drawn illustration.
 */
export async function ensureBanners(opts: { replace?: BannerKey } = {}): Promise<{ stored: BannerKey[]; failed: Partial<Record<BannerKey, string>> }> {
  const current = await readBanners();
  const skipped: Partial<Record<BannerKey, string[]>> = { ...(current.skipped ?? {}) };
  if (opts.replace && current[opts.replace]) {
    skipped[opts.replace] = [...(skipped[opts.replace] ?? []), current[opts.replace]!.file];
    delete current[opts.replace];
  }
  const used = new Set<string>([...BANNER_KEYS.flatMap((k) => (current[k] ? [current[k]!.file] : [])), ...Object.values(skipped).flat() as string[]]);
  const stored: BannerKey[] = [];
  const failed: Partial<Record<BannerKey, string>> = {};
  for (const key of BANNER_KEYS) {
    if (current[key]) continue;
    try {
      let chosen: Candidate | undefined;
      for (const q of QUERIES[key]) {
        chosen = (await search(q)).find((c) => suitable(c, used));
        if (chosen) break;
      }
      if (!chosen) { failed[key] = 'no suitable freely licensed photo found'; continue; }
      current[key] = await store(key, chosen);
      used.add(chosen.file);
      stored.push(key);
    } catch (error) {
      failed[key] = error instanceof Error ? error.message : String(error);
    }
  }
  await writeJsonSetting(SETTING, { ...current, skipped });
  return { stored, failed };
}

/** Sets a staff-uploaded photo (already stored by the upload flow) for a category. */
export async function setOwnBanner(key: BannerKey, url: string, credit: string | null) {
  const current = await readBanners();
  current[key] = { url, credit: credit?.trim() || '', license: 'Own photo', source: '', file: `own:${url}`, storedAt: new Date().toISOString() };
  await writeJsonSetting(SETTING, current);
  return current[key]!;
}
