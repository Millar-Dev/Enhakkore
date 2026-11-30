import { slugify } from '@enhakkore/shared';

/**
 * Real places from OpenStreetMap, and freely licensed photos from Wikimedia
 * Commons, for the Explore directory.
 *
 * OpenStreetMap data is open (ODbL): it may be reused with credit to
 * "© OpenStreetMap contributors". Booking sites and Google Maps are never
 * copied — their listings and photos belong to them and the owners.
 *
 * Usage rules followed: one request at a time, a descriptive User-Agent,
 * Nominatim no more than once a second, results cached by the caller.
 */

const UA = 'Enhakkore-Explore-Importer/1.0 (+https://enhakkore-one.vercel.app)';
const NOMINATIM = process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org';
/** Public Overpass servers, tried in turn if one is down or busy. */
const OVERPASS_SERVERS = (process.env.OVERPASS_URL ? [process.env.OVERPASS_URL] : []).concat(['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.openstreetmap.ru/api/interpreter']);
const PHOTON = 'https://photon.komoot.io/api/';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';

type Fetch = typeof fetch;
let http: Fetch = (...args) => fetch(...args);
/** Tests replace the network with recorded answers. */
export function setOsmFetch(next: Fetch | null) {
  http = next ?? ((...args) => fetch(...args));
}

async function getJson<T>(url: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<T> {
  const host = new URL(url).hostname;
  let response: Response;
  try {
    response = await http(url, { ...init, headers: { 'User-Agent': UA, Accept: 'application/json', ...(init.headers ?? {}) }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    // Say what actually went wrong (DNS, refused, timeout…), not just "fetch failed".
    const cause = (error as { cause?: { code?: string; message?: string } })?.cause;
    const why = cause?.code ?? cause?.message ?? (error instanceof Error ? error.message : 'network error');
    console.error('[osm]', host, why);
    throw new Error(`${host}: ${why}`);
  }
  if (!response.ok) {
    console.error('[osm]', host, 'answered', response.status);
    throw new Error(`${host} answered ${response.status}`);
  }
  return (await response.json()) as T;
}

/** The server that answered last is tried first next time (some refuse or time out for long stretches). */
let preferred: string | null = null;

/** Tries each Overpass server until one answers. */
async function overpass<T>(query: string): Promise<T> {
  const errors: string[] = [];
  const order = preferred ? [preferred, ...OVERPASS_SERVERS.filter((s) => s !== preferred)] : OVERPASS_SERVERS;
  for (const server of order) {
    try {
      const result = await getJson<T>(server, { method: 'POST', body: new URLSearchParams({ data: query }).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, 100_000);
      preferred = server;
      return result;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
      if (server === preferred) preferred = null;
    }
  }
  throw new Error(errors.join('; '));
}

/* ------------------------------- Categories ------------------------------- */

/** What can be imported, the OpenStreetMap tags behind it, and where it goes in Explore. */
export const OSM_KINDS = {
  stays: { label: 'Hotels, lodges, guesthouses, hostels and apartments', section: 'STAYS', filter: '["tourism"~"^(hotel|guest_house|hostel|motel|apartment|chalet|camp_site)$"]' },
  restaurants: { label: 'Restaurants', section: 'FOOD', filter: '["amenity"="restaurant"]' },
  cafes: { label: 'Cafés', section: 'FOOD', filter: '["amenity"="cafe"]' },
  bars: { label: 'Bars, pubs, lounges and nightclubs', section: 'FOOD', filter: '["amenity"~"^(bar|pub|nightclub|biergarten)$"]' },
  attractions: { label: 'Attractions, museums, viewpoints and zoos', section: 'ATTRACTIONS', filter: '["tourism"~"^(attraction|museum|viewpoint|zoo|theme_park|gallery|aquarium)$"]' },
  parks: { label: 'National parks, parks, gardens and beaches', section: 'ATTRACTIONS', filter: '["leisure"~"^(park|garden|nature_reserve)$"]' },
  nationalParks: { label: 'National parks and reserves', section: 'ATTRACTIONS', filter: '["boundary"~"^(national_park|protected_area)$"]' },
  beaches: { label: 'Beaches', section: 'ATTRACTIONS', filter: '["natural"="beach"]' },
} as const;
export type OsmKind = keyof typeof OSM_KINDS;

/** The Explore category an OpenStreetMap object belongs in. */
export function categoryFor(tags: Record<string, string>): { name: string; section: string; enquiryKind: 'ROOM' | 'TABLE' | 'PLACE' } {
  const name = (tags.name ?? '').toLowerCase();
  if (tags.boundary === 'national_park' || (tags.boundary === 'protected_area' && /national park|game reserve|conservation/.test(name)) || /national park/.test(name)) return { name: 'National parks', section: 'ATTRACTIONS', enquiryKind: 'PLACE' };
  if (tags.natural === 'beach') return { name: 'Beaches', section: 'ATTRACTIONS', enquiryKind: 'PLACE' };
  if (tags.leisure === 'park' || tags.leisure === 'garden') return { name: 'Parks & gardens', section: 'ATTRACTIONS', enquiryKind: 'PLACE' };
  if (tags.leisure === 'nature_reserve' || tags.boundary === 'protected_area') return { name: 'Nature', section: 'ATTRACTIONS', enquiryKind: 'PLACE' };
  switch (tags.tourism) {
    case 'hotel':
    case 'motel':
      return { name: /lodge|camp/.test(name) ? 'Lodges' : 'Hotels', section: 'STAYS', enquiryKind: 'ROOM' };
    case 'guest_house':
      return { name: /lodge/.test(name) ? 'Lodges' : 'Guesthouses', section: 'STAYS', enquiryKind: 'ROOM' };
    case 'chalet':
    case 'camp_site':
      return { name: 'Lodges', section: 'STAYS', enquiryKind: 'ROOM' };
    case 'hostel':
      return { name: 'Hostels', section: 'STAYS', enquiryKind: 'ROOM' };
    case 'apartment':
      return { name: 'Apartments', section: 'STAYS', enquiryKind: 'ROOM' };
    case 'museum':
    case 'gallery':
      return { name: 'Museums & heritage', section: 'ATTRACTIONS', enquiryKind: 'PLACE' };
    case 'zoo':
    case 'aquarium':
      return { name: 'Zoos & wildlife', section: 'ATTRACTIONS', enquiryKind: 'PLACE' };
    case 'viewpoint':
      return { name: 'Viewpoints', section: 'ATTRACTIONS', enquiryKind: 'PLACE' };
    case 'theme_park':
      return { name: 'Entertainment', section: 'ATTRACTIONS', enquiryKind: 'PLACE' };
    case 'attraction':
      return { name: 'Tourist attractions', section: 'ATTRACTIONS', enquiryKind: 'PLACE' };
  }
  switch (tags.amenity) {
    case 'restaurant':
      return { name: 'Restaurants', section: 'FOOD', enquiryKind: 'TABLE' };
    case 'cafe':
      return { name: 'Cafes', section: 'FOOD', enquiryKind: 'TABLE' };
    case 'bar':
    case 'pub':
    case 'nightclub':
    case 'biergarten':
      return { name: 'Bars & lounges', section: 'FOOD', enquiryKind: 'TABLE' };
  }
  return { name: 'Places worth visiting', section: 'ATTRACTIONS', enquiryKind: 'PLACE' };
}

/* ------------------------------ Turning tags into a card ------------------------------ */

const YES = (value?: string) => !!value && value !== 'no';

/** Services and facilities stated in the map data — only what is tagged, nothing guessed. */
export function servicesFrom(tags: Record<string, string>): string[] {
  const out: string[] = [];
  if (tags.cuisine) out.push(`Cuisine: ${tags.cuisine.split(';').map((c) => c.trim().replace(/_/g, ' ')).filter(Boolean).join(', ')}`);
  if (YES(tags.internet_access) || YES(tags['internet_access:fee'] === 'no' ? 'yes' : undefined)) out.push('Wi-Fi');
  if (YES(tags.outdoor_seating)) out.push('Outdoor seating');
  if (YES(tags.takeaway)) out.push('Takeaway');
  if (YES(tags.delivery)) out.push('Delivery');
  if (tags.wheelchair === 'yes') out.push('Wheelchair accessible');
  if (YES(tags.air_conditioning)) out.push('Air conditioning');
  if (YES(tags.live_music)) out.push('Live music');
  if (YES(tags.cocktails)) out.push('Cocktails');
  if (YES(tags.shisha) || YES(tags.hookah)) out.push('Shisha');
  if (YES(tags.swimming_pool) || tags.leisure === 'swimming_pool') out.push('Swimming pool');
  if (YES(tags.parking) || tags.parking === 'yes') out.push('Parking');
  if (YES(tags['diet:vegetarian'])) out.push('Vegetarian options');
  if (YES(tags['diet:vegan'])) out.push('Vegan options');
  if (YES(tags['diet:halal'])) out.push('Halal');
  if (tags.stars) out.push(`${tags.stars}-star (as tagged on the map)`);
  if (tags.rooms) out.push(`${tags.rooms} rooms`);
  if (tags.beds) out.push(`${tags.beds} beds`);
  if (YES(tags['payment:mobile_money']) || YES(tags['payment:mpesa'])) out.push('Mobile money accepted');
  if (YES(tags['payment:cards']) || YES(tags['payment:credit_cards'])) out.push('Cards accepted');
  return out;
}

const DAY_NAMES: Record<string, string> = { Mo: 'Mon', Tu: 'Tue', We: 'Wed', Th: 'Thu', Fr: 'Fri', Sa: 'Sat', Su: 'Sun', PH: 'Public holidays' };

/** "Mo-Fr 08:00-22:00; Sa,Su 09:00-23:00" → [{ days: 'Mon–Fri', hours: '08:00–22:00' }, …]. Unusual formats are kept as written. */
export function parseOpeningHours(value?: string): { days: string; hours: string }[] {
  if (!value) return [];
  if (value.trim() === '24/7') return [{ days: 'Every day', hours: 'Open 24 hours' }];
  return value
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 10)
    .map((part) => {
      const match = /^((?:Mo|Tu|We|Th|Fr|Sa|Su|PH)(?:[-,](?:Mo|Tu|We|Th|Fr|Sa|Su|PH))*)\s+(.+)$/.exec(part);
      if (!match) return { days: 'Hours', hours: part };
      const days = match[1]!.replace(/(Mo|Tu|We|Th|Fr|Sa|Su|PH)/g, (d) => DAY_NAMES[d] ?? d).replace(/-/g, '–').replace(/,/g, ', ');
      return { days, hours: match[2]!.replace(/-/g, '–').replace(/\boff\b/, 'Closed') };
    });
}

export interface OsmCandidate {
  osmRef: string;
  name: string;
  latitude: number;
  longitude: number;
  category: string;
  section: string;
  enquiryKind: 'ROOM' | 'TABLE' | 'PLACE';
  address: string | null;
  area: string | null;
  phone: string | null;
  website: string | null;
  email: string | null;
  menuUrl: string | null;
  openingHours: { days: string; hours: string }[];
  services: string[];
  description: string | null;
  commonsFile: string | null;
  /** Wikidata item (e.g. Q12345), whose chosen image is a reliable photo of this exact place. */
  wikidata: string | null;
  osmUrl: string;
}

interface OsmElement { type: 'node' | 'way' | 'relation'; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }

const url = (value?: string) => (value && /^https?:\/\//i.test(value.trim()) ? value.trim().slice(0, 500) : value && /^www\./i.test(value.trim()) ? `https://${value.trim()}`.slice(0, 500) : null);

export function toCandidate(element: OsmElement): OsmCandidate | null {
  const tags = element.tags ?? {};
  const name = (tags['name:en'] || tags.name || '').trim();
  const lat = element.lat ?? element.center?.lat;
  const lon = element.lon ?? element.center?.lon;
  if (!name || lat === undefined || lon === undefined) return null;
  const category = categoryFor(tags);
  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
  const address = [street, tags['addr:suburb'] || tags['addr:neighbourhood'], tags['addr:city']].filter(Boolean).join(', ') || tags['addr:full'] || null;
  const commons = tags.wikimedia_commons?.startsWith('File:') ? tags.wikimedia_commons : tags.image && /commons\.wikimedia\.org\/wiki\/(File:[^?#]+)/.exec(tags.image)?.[1] ? decodeURIComponent(/commons\.wikimedia\.org\/wiki\/(File:[^?#]+)/.exec(tags.image)![1]!) : null;
  return {
    osmRef: `${element.type}/${element.id}`,
    name: name.slice(0, 160),
    latitude: Math.round(lat * 1e6) / 1e6,
    longitude: Math.round(lon * 1e6) / 1e6,
    category: category.name,
    section: category.section,
    enquiryKind: category.enquiryKind,
    address,
    area: tags['addr:suburb'] || tags['addr:neighbourhood'] || null,
    phone: (tags.phone || tags['contact:phone'] || null)?.split(';')[0]?.trim() ?? null,
    website: url(tags.website || tags['contact:website']),
    email: tags.email || tags['contact:email'] || null,
    menuUrl: url(tags['website:menu'] || tags['menu:url'] || (tags.menu?.startsWith('http') ? tags.menu : undefined)),
    openingHours: parseOpeningHours(tags.opening_hours),
    services: servicesFrom(tags),
    description: (tags['description:en'] || tags.description || null)?.slice(0, 1000) ?? null,
    commonsFile: commons,
    wikidata: /^Q\d+$/.test(tags.wikidata ?? '') ? tags.wikidata! : null,
    osmUrl: `https://www.openstreetmap.org/${element.type}/${element.id}`,
  };
}

/* --------------------------------- Lookups --------------------------------- */

export interface CityArea { name: string; displayName: string; latitude: number; longitude: number; bbox: [number, number, number, number] }

/** Finds a city's boundary box with Nominatim. */
export async function findCity(city: string, countryCode: string): Promise<CityArea | null> {
  try {
    return await findCityNominatim(city, countryCode);
  } catch (first) {
    // Fallback geocoder (also built on OpenStreetMap data).
    try {
      return await findCityPhoton(city, countryCode);
    } catch {
      throw first;
    }
  }
}

async function findCityPhoton(city: string, countryCode: string): Promise<CityArea | null> {
  const params = new URLSearchParams({ q: city, limit: '5', lang: 'en' });
  const data = await getJson<{ features: { geometry: { coordinates: [number, number] }; properties: { name: string; countrycode?: string; extent?: [number, number, number, number]; osm_value?: string } }[] }>(`${PHOTON}?${params}`);
  const hit = data.features.find((f) => f.properties.countrycode?.toUpperCase() === countryCode.toUpperCase() && f.properties.extent) ?? null;
  if (!hit) return null;
  const [west, north, east, south] = hit.properties.extent!;
  return { name: hit.properties.name || city, displayName: `${hit.properties.name}, ${countryCode.toUpperCase()}`, latitude: hit.geometry.coordinates[1], longitude: hit.geometry.coordinates[0], bbox: [south, west, north, east] };
}

async function findCityNominatim(city: string, countryCode: string): Promise<CityArea | null> {
  const params = new URLSearchParams({ q: city, countrycodes: countryCode.toLowerCase(), format: 'jsonv2', limit: '1', 'accept-language': 'en' });
  const rows = await getJson<{ name: string; display_name: string; lat: string; lon: string; boundingbox: [string, string, string, string] }[]>(`${NOMINATIM}/search?${params}`);
  const row = rows[0];
  if (!row) return null;
  const [south, north, west, east] = row.boundingbox.map(Number) as [number, number, number, number];
  return { name: row.name || city, displayName: row.display_name, latitude: Number(row.lat), longitude: Number(row.lon), bbox: [south, west, north, east] };
}

/** Named places of one kind inside a box. */
export async function searchPlaces(area: CityArea, kind: OsmKind, limit = 200): Promise<OsmCandidate[]> {
  const [s, w, n, e] = area.bbox;
  // Nodes and ways only (businesses are almost never relations), unsorted (qt): much lighter on the public servers.
  // Parks and reserves are often mapped as relations; businesses almost never are.
  const types = kind === 'parks' || kind === 'nationalParks' ? 'nwr' : 'nw';
  const query = `[out:json][timeout:90];${types}${OSM_KINDS[kind].filter}["name"](${s},${w},${n},${e});out center tags qt ${Math.min(500, Math.max(1, limit))};`;
  const data = await overpass<{ elements: OsmElement[] }>(query);
  const seen = new Set<string>();
  return data.elements
    .map(toCandidate)
    .filter((c): c is OsmCandidate => !!c && !seen.has(`${slugify(c.name)}`) && !!seen.add(`${slugify(c.name)}`))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Fetches particular objects again by reference, for importing exactly what was previewed. */
export async function fetchByRefs(refs: string[]): Promise<OsmCandidate[]> {
  const ids = { node: [] as string[], way: [] as string[], relation: [] as string[] };
  for (const ref of refs) {
    const [type, id] = ref.split('/');
    if ((type === 'node' || type === 'way' || type === 'relation') && /^\d+$/.test(id ?? '')) ids[type].push(id!);
  }
  const parts = (Object.keys(ids) as (keyof typeof ids)[]).filter((t) => ids[t].length).map((t) => `${t}(id:${ids[t].join(',')});`).join('');
  if (!parts) return [];
  const data = await overpass<{ elements: OsmElement[] }>(`[out:json][timeout:60];(${parts});out center tags;`);
  return data.elements.map(toCandidate).filter((c): c is OsmCandidate => !!c);
}

/* -------------------------------- Photos -------------------------------- */

export interface CommonsPhoto { file: string; url: string; thumb: string; credit: string; license: string; descriptionUrl: string }

/** Only free licences: public domain, CC0, CC BY and CC BY-SA. Anything else is skipped. */
export const FREE_LICENSE = /^(public domain|pd|cc0|cc[ -]by(-sa)?([ -][\d.]+)?)/i;
const strip = (html?: string) => (html ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

function photoFrom(page: { title: string; imageinfo?: { url: string; thumburl?: string; descriptionurl: string; extmetadata?: Record<string, { value: string }> }[] }): CommonsPhoto | null {
  const info = page.imageinfo?.[0];
  if (!info) return null;
  const meta = info.extmetadata ?? {};
  const license = strip(meta.LicenseShortName?.value) || strip(meta.License?.value);
  if (!FREE_LICENSE.test(license)) return null;
  const artist = strip(meta.Artist?.value) || 'Unknown author';
  return { file: page.title, url: info.url, thumb: info.thumburl ?? info.url, license, descriptionUrl: info.descriptionurl, credit: `Photo: ${artist.slice(0, 120)}, ${license}, via Wikimedia Commons` };
}

const IMAGE_PROPS = { prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '1600', iiextmetadatafilter: 'Artist|LicenseShortName|License', format: 'json', origin: '*' };

/** The photo the map itself links to, if it is freely licensed. */
export async function commonsFile(file: string): Promise<CommonsPhoto | null> {
  const params = new URLSearchParams({ action: 'query', titles: file, ...IMAGE_PROPS });
  const data = await getJson<{ query?: { pages?: Record<string, Parameters<typeof photoFrom>[0]> } }>(`${COMMONS}?${params}`);
  const page = Object.values(data.query?.pages ?? {})[0];
  return page ? photoFrom(page) : null;
}

/** Candidate photos for a person to choose from — never attached automatically, since a search can match the wrong building. */
export async function searchCommons(text: string, limit = 12): Promise<CommonsPhoto[]> {
  const params = new URLSearchParams({ action: 'query', generator: 'search', gsrsearch: `${text} filetype:bitmap`, gsrnamespace: '6', gsrlimit: String(Math.min(20, limit)), ...IMAGE_PROPS });
  const data = await getJson<{ query?: { pages?: Record<string, Parameters<typeof photoFrom>[0]> } }>(`${COMMONS}?${params}`);
  return Object.values(data.query?.pages ?? {}).map(photoFrom).filter((p): p is CommonsPhoto => !!p);
}

const WIKIDATA = 'https://www.wikidata.org/w/api.php';

/** The image Wikidata records for an item (property P18): a curated photo of that exact place. */
export async function wikidataImage(qid: string): Promise<CommonsPhoto | null> {
  const params = new URLSearchParams({ action: 'wbgetclaims', entity: qid, property: 'P18', format: 'json' });
  const data = await getJson<{ claims?: { P18?: { mainsnak?: { datavalue?: { value?: string } } }[] } }>(`${WIKIDATA}?${params}`);
  const file = data.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
  return file ? commonsFile(`File:${file}`) : null;
}

const words = (v: string) => v.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w.length > 2 && !['the', 'and', 'hotel', 'restaurant', 'bar', 'cafe', 'lodge', 'park'].includes(w));

/**
 * A freely licensed photo taken within 300 m whose title names the place
 * (every distinctive word of the name). Strict on purpose: no match is better
 * than a photo of the wrong building.
 */
export async function commonsNearby(latitude: number, longitude: number, name: string): Promise<CommonsPhoto | null> {
  const need = words(name);
  if (!need.length) return null;
  const params = new URLSearchParams({ action: 'query', generator: 'geosearch', ggscoord: `${latitude}|${longitude}`, ggsradius: '300', ggsnamespace: '6', ggslimit: '30', ...IMAGE_PROPS });
  const data = await getJson<{ query?: { pages?: Record<string, Parameters<typeof photoFrom>[0]> } }>(`${COMMONS}?${params}`);
  for (const page of Object.values(data.query?.pages ?? {})) {
    const have = new Set(words(page.title));
    if (need.every((w) => have.has(w))) {
      const photo = photoFrom(page);
      if (photo) return photo;
    }
  }
  return null;
}

type WikidataClaim = { mainsnak?: { datavalue?: { value?: unknown } } };
export interface WikidataPlace { id: string; label: string; description: string | null; latitude: number; longitude: number; image: string | null; country: string | null }

/**
 * Looks a place up on Wikidata by name and returns the first match in the
 * given country (P17) that has coordinates (P625). Used for well-known
 * landmarks, so the location and photo come from the record, not a guess.
 */
export async function wikidataFind(name: string, countryQid: string): Promise<WikidataPlace | null> {
  const search = await getJson<{ search?: { id: string }[] }>(`${WIKIDATA}?${new URLSearchParams({ action: 'wbsearchentities', search: name, language: 'en', type: 'item', limit: '6', format: 'json' })}`);
  const ids = (search.search ?? []).map((r) => r.id);
  if (!ids.length) return null;
  const data = await getJson<{ entities?: Record<string, { labels?: { en?: { value: string } }; descriptions?: { en?: { value: string } }; claims?: Record<string, WikidataClaim[]> }> }>(
    `${WIKIDATA}?${new URLSearchParams({ action: 'wbgetentities', ids: ids.join('|'), props: 'labels|descriptions|claims', languages: 'en', format: 'json' })}`,
  );
  for (const id of ids) {
    const e = data.entities?.[id];
    if (!e?.claims) continue;
    const countries = (e.claims.P17 ?? []).map((c) => (c.mainsnak?.datavalue?.value as { id?: string } | undefined)?.id);
    if (!countries.includes(countryQid)) continue;
    const coord = e.claims.P625?.[0]?.mainsnak?.datavalue?.value as { latitude?: number; longitude?: number } | undefined;
    if (typeof coord?.latitude !== 'number' || typeof coord.longitude !== 'number') continue;
    const image = e.claims.P18?.[0]?.mainsnak?.datavalue?.value;
    return { id, label: e.labels?.en?.value ?? name, description: e.descriptions?.en?.value ?? null, latitude: coord.latitude, longitude: coord.longitude, image: typeof image === 'string' ? image : null, country: countryQid };
  }
  return null;
}

/* ------------------------------ Google Maps links ------------------------------ */

/** Reads the coordinates from a Google Maps link (the "@lat,lng" or "!3d…!4d…" part). Short links (maps.app.goo.gl) must be opened first. */
export function coordsFromMapsLink(link: string): { latitude: number; longitude: number } | null {
  const text = decodeURIComponent(link.trim());
  const pin = /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/.exec(text);
  const at = /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/.exec(text);
  const query = /[?&](?:q|query|ll|destination)=(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/.exec(text);
  const hit = pin ?? query ?? at;
  if (!hit) return null;
  const latitude = Number(hit[1]);
  const longitude = Number(hit[2]);
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

/** The address, city and country at a point (for a pasted link), from Nominatim. */
export async function reverseGeocode(latitude: number, longitude: number): Promise<{ address: string | null; city: string | null; area: string | null; countryCode: string | null } | null> {
  const params = new URLSearchParams({ lat: String(latitude), lon: String(longitude), format: 'jsonv2', zoom: '18', 'accept-language': 'en' });
  const row = await getJson<{ display_name?: string; address?: Record<string, string> }>(`${NOMINATIM}/reverse?${params}`).catch(() => null);
  if (!row?.address) return null;
  const a = row.address;
  return {
    address: [a.house_number, a.road, a.suburb || a.neighbourhood].filter(Boolean).join(' ').trim() || null,
    city: a.city || a.town || a.village || a.municipality || a.county || null,
    area: a.suburb || a.neighbourhood || a.quarter || null,
    countryCode: a.country_code ? a.country_code.toUpperCase() : null,
  };
}
