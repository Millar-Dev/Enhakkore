import { prisma } from '../lib/prisma';

/**
 * Google Places (New) for listing photos — switched on by GOOGLE_MAPS_API_KEY.
 *
 * Google's terms let us keep a place's ID indefinitely, but not its photos or
 * details. So we store only `googlePlaceId` (and how many photos it has); the
 * photos are fetched from Google when a listing is shown, always with the
 * photographers' credits and "Photos: Google". Nothing from Google Maps is
 * copied into our database.
 */

const BASE = 'https://places.googleapis.com/v1';
type Fetch = typeof fetch;
let http: Fetch = (...args) => fetch(...args);
/** Tests replace the network with recorded answers. */
export function setGoogleFetch(next: Fetch | null) {
  http = next ?? ((...args) => fetch(...args));
}

export const googleKey = () => process.env.GOOGLE_MAPS_API_KEY?.trim() || '';
export const googleEnabled = () => !!googleKey();

interface GPhoto { name: string; widthPx?: number; heightPx?: number; authorAttributions?: { displayName?: string; uri?: string }[] }
interface GPlace { id: string; displayName?: { text?: string }; location?: { latitude: number; longitude: number }; photos?: GPhoto[] }

async function call<T>(url: string, init: RequestInit & { fieldMask?: string } = {}): Promise<T> {
  const { fieldMask, ...rest } = init;
  const response = await http(url, {
    ...rest,
    headers: { 'X-Goog-Api-Key': googleKey(), ...(fieldMask ? { 'X-Goog-FieldMask': fieldMask } : {}), 'Content-Type': 'application/json', ...(rest.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Google Places answered ${response.status}${body ? `: ${body.slice(0, 200)}` : ''}`);
  }
  return (await response.json()) as T;
}

const fold = (v: string) => v.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function metres(aLat: number, aLng: number, bLat: number, bLng: number) {
  const r = 6_371_000;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}
/** The same business: names share their main words and the pins are close. */
function sameBusiness(name: string, lat: number | null, lng: number | null, g: GPlace) {
  const a = new Set(fold(name).split(' ').filter((w) => w.length > 2));
  const b = fold(g.displayName?.text ?? '').split(' ').filter((w) => w.length > 2);
  const shared = b.filter((w) => a.has(w)).length;
  const nameOk = a.size === 0 ? false : shared / Math.min(a.size, Math.max(1, b.length)) >= 0.5;
  if (!nameOk) return false;
  if (lat === null || lng === null || !g.location) return true;
  return metres(lat, lng, g.location.latitude, g.location.longitude) <= 600;
}

/** Finds the Google listing of one of our places. Returns its ID and photo count, or null. */
export async function matchGooglePlace(place: { name: string; latitude: number | null; longitude: number | null; cityName?: string | null }) {
  const body: Record<string, unknown> = { textQuery: [place.name, place.cityName].filter(Boolean).join(', '), maxResultCount: 3 };
  if (place.latitude !== null && place.longitude !== null) body.locationBias = { circle: { center: { latitude: place.latitude, longitude: place.longitude }, radius: 800 } };
  const data = await call<{ places?: GPlace[] }>(`${BASE}/places:searchText`, { method: 'POST', body: JSON.stringify(body), fieldMask: 'places.id,places.displayName,places.location,places.photos' });
  const hit = (data.places ?? []).find((g) => sameBusiness(place.name, place.latitude, place.longitude, g));
  return hit ? { id: hit.id, photoCount: hit.photos?.length ?? 0 } : null;
}

/* Photos are fetched live; their short-lived references are kept in memory for a few minutes only. */
const photoCache = new Map<string, { at: number; photos: GPhoto[] }>();
const PHOTO_TTL = 10 * 60_000;

export async function googlePhotos(placeId: string): Promise<GPhoto[]> {
  const hit = photoCache.get(placeId);
  if (hit && Date.now() - hit.at < PHOTO_TTL) return hit.photos;
  const data = await call<GPlace>(`${BASE}/places/${encodeURIComponent(placeId)}`, { fieldMask: 'photos' });
  const photos = (data.photos ?? []).slice(0, 10);
  photoCache.set(placeId, { at: Date.now(), photos });
  if (photoCache.size > 2000) photoCache.delete(photoCache.keys().next().value!);
  return photos;
}

/** A temporary Google-hosted address for one photo (never stored). */
export async function googlePhotoUri(photoName: string, maxWidth = 1200): Promise<string> {
  const data = await call<{ photoUri: string }>(`${BASE}/${photoName}/media?maxWidthPx=${maxWidth}&skipHttpRedirect=true`);
  return data.photoUri;
}

/** The credits Google requires next to its photos. */
export function photoCredits(photos: GPhoto[]) {
  const names = new Map<string, string | null>();
  for (const p of photos) for (const a of p.authorAttributions ?? []) if (a.displayName) names.set(a.displayName, a.uri ?? null);
  return [...names.entries()].map(([name, uri]) => ({ name, uri }));
}

/**
 * Matches places that have no photos of their own to Google, a few at a time
 * (each lookup is billed). Returns how many were matched.
 */
export async function matchPlacesBatch(limit: number) {
  if (!googleEnabled() || limit <= 0) return { checked: 0, matched: 0 };
  const rows = await prisma.place.findMany({
    where: { status: 'PUBLISHED', coverImage: null, googleCheckedAt: null },
    include: { city: { select: { name: true } } },
    orderBy: [{ featured: 'desc' }, { publishedAt: 'desc' }],
    take: limit,
  });
  let matched = 0;
  for (const row of rows) {
    let result: Awaited<ReturnType<typeof matchGooglePlace>> = null;
    try {
      result = await matchGooglePlace({ name: row.name, latitude: row.latitude, longitude: row.longitude, cityName: row.city?.name ?? null });
    } catch (error) {
      console.warn('[google]', row.name, error instanceof Error ? error.message : error);
      // A bad key or quota problem: stop this batch, try again next time.
      if (error instanceof Error && /answered (400|401|403|429)/.test(error.message)) break;
      continue;
    }
    await prisma.place.update({ where: { id: row.id }, data: { googleCheckedAt: new Date(), googlePlaceId: result?.id ?? null, googlePhotoCount: result?.photoCount ?? 0 } });
    if (result?.photoCount) matched += 1;
  }
  return { checked: rows.length, matched };
}
