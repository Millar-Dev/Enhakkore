import { slugify } from '@enhakkore/shared';
import { shortCode } from '../lib/ids';
import { prisma } from '../lib/prisma';
import { textContains } from '../lib/search';
import { readLink } from './linkReader';
import { commonsFile, commonsNearby, fetchByRefs, wikidataImage, type CityArea, type OsmCandidate } from './osm';

/**
 * Turning an OpenStreetMap place into an Explore listing. Shared by the team's
 * map import (drafts, checked one by one) and the automatic import (published
 * straight away, marked "Not yet verified").
 *
 * Only open data is used: OpenStreetMap (ODbL, credited and linked on every
 * listing), freely licensed Wikimedia Commons photos, and contact links found
 * on the place's own website. Google Maps and booking sites are never copied.
 */

export async function cityFor(countryId: string, name: string, area: Pick<CityArea, 'latitude' | 'longitude'> | null) {
  const found = await prisma.city.findFirst({ where: { countryId, name: textContains(name) } });
  if (found) return found;
  let slug = slugify(name) || `city-${shortCode(4).toLowerCase()}`;
  if (await prisma.city.findFirst({ where: { countryId, slug } })) slug = `${slug}-${shortCode(3).toLowerCase()}`;
  return prisma.city.create({ data: { countryId, name: name.slice(0, 80), slug, latitude: area?.latitude ?? null, longitude: area?.longitude ?? null } });
}

export async function placeCategory(name: string, section: string) {
  const slug = slugify(name);
  return (
    (await prisma.category.findFirst({ where: { kind: 'PLACE', OR: [{ slug }, { name }] } })) ??
    prisma.category.create({ data: { kind: 'PLACE', name, slug, section, group: section } })
  );
}

const SINGULAR: Record<string, string> = { Hotels: 'hotel', Lodges: 'lodge', Guesthouses: 'guesthouse', Hostels: 'hostel', Apartments: 'apartment', Restaurants: 'restaurant', Cafes: 'café', 'Bars & lounges': 'bar and lounge', 'Tourist attractions': 'place to visit', 'Places worth visiting': 'place to visit', 'National parks': 'national park', 'Parks & gardens': 'park', Beaches: 'beach', 'Museums & heritage': 'museum', Viewpoints: 'viewpoint', 'Zoos & wildlife': 'zoo', Nature: 'nature area', Entertainment: 'place to visit' };

/** The wording every imported listing starts with, so the team can spot what still needs a real description. */
export const GENERIC_DESCRIPTION_MARK = 'These details come from OpenStreetMap and have not yet been verified by Enhakkore';

/**
 * Creates one listing, unless the same map object (or the same name in the
 * same city) is already listed. Returns the new place, or null when skipped.
 */
export async function createPlaceFromCandidate(
  c: OsmCandidate,
  opts: { countryId: string; city: { id: string; name: string }; publish: boolean; withPhotos: boolean },
) {
  if (await prisma.place.findUnique({ where: { osmRef: c.osmRef } })) return null;
  if (await prisma.place.findFirst({ where: { cityId: opts.city.id, name: c.name }, select: { id: true } })) return null;
  const category = await placeCategory(c.category, c.section);
  let slug = slugify(`${c.name} ${opts.city.name}`) || `place-${shortCode(5).toLowerCase()}`;
  if (await prisma.place.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
  let photo: Awaited<ReturnType<typeof commonsFile>> = null;
  if (opts.withPhotos && c.commonsFile) photo = await commonsFile(c.commonsFile).catch(() => null);
  if (opts.withPhotos && !photo && c.wikidata) photo = await wikidataImage(c.wikidata).catch(() => null);
  const where = [c.area, opts.city.name].filter(Boolean).join(', ');
  const kind = SINGULAR[c.category];
  return prisma.place.create({
    data: {
      slug,
      name: c.name,
      categoryId: category.id,
      countryId: opts.countryId,
      cityId: opts.city.id,
      area: c.area,
      address: c.address,
      latitude: c.latitude,
      longitude: c.longitude,
      summary: `${kind ? `${kind[0]!.toUpperCase()}${kind.slice(1)}` : c.category} in ${where}`,
      description: c.description ?? `${c.name} is a ${kind ?? 'place'} in ${where}. ${GENERIC_DESCRIPTION_MARK} — confirm prices, opening hours and availability directly before you go.`,
      facilities: JSON.stringify(c.services),
      openingHours: JSON.stringify(c.openingHours),
      phone: c.phone,
      email: c.email,
      website: c.website,
      menuUrl: c.menuUrl,
      bookingMode: c.website ? 'EXTERNAL' : 'NONE',
      bookingUrl: c.website,
      enquiryKind: c.enquiryKind,
      coverImage: photo?.thumb ?? null,
      imageCredit: photo?.credit ?? null,
      infoSource: 'UNVERIFIED',
      sourceUrl: c.osmUrl,
      researchedAt: new Date(),
      osmRef: c.osmRef,
      wikidataId: c.wikidata,
      photoCheckedAt: photo ? new Date() : null,
      isDemo: false,
      status: opts.publish ? 'PUBLISHED' : 'DRAFT',
      publishedAt: opts.publish ? new Date() : null,
    },
  });
}

/**
 * Fills gaps from the place's own website: social links, and the phone,
 * email, menu or a short description when the map had none. Only what the
 * site itself states; pictures are never taken (they need the owner's permission).
 */
export async function enrichFromWebsite(placeId: string) {
  const place = await prisma.place.findUnique({ where: { id: placeId } });
  if (!place?.website) return false;
  let info;
  try {
    info = await readLink(place.website);
  } catch {
    return false;
  }
  const socials = (() => { try { return JSON.parse(place.socials) as { label: string; url: string }[]; } catch { return []; } })();
  const known = new Set(socials.map((s) => s.url));
  const addSocials = info.socials.filter((s) => !known.has(s.url)).slice(0, 8);
  const description = (place.description ?? '').includes(GENERIC_DESCRIPTION_MARK) && info.description && info.description.length > 40
    ? `${info.description.slice(0, 600)}\n\n(From ${place.name}’s own website.) ${GENERIC_DESCRIPTION_MARK} — confirm prices, opening hours and availability directly before you go.`
    : undefined;
  const data = {
    ...(addSocials.length ? { socials: JSON.stringify([...socials, ...addSocials].slice(0, 10)) } : {}),
    ...(!place.phone && info.phone ? { phone: info.phone.slice(0, 40) } : {}),
    ...(!place.email && info.email ? { email: info.email.slice(0, 200) } : {}),
    ...(!place.menuUrl && info.menuUrl ? { menuUrl: info.menuUrl.slice(0, 500) } : {}),
    ...(description ? { description } : {}),
  };
  if (!Object.keys(data).length) return false;
  await prisma.place.update({ where: { id: place.id }, data });
  return true;
}

/** What a listing still lacks, for the team's "missing information" list. */
export function missingFields(p: { phone: string | null; website: string | null; openingHours: string; coverImage: string | null; description: string | null; address: string | null; email: string | null }) {
  const out: string[] = [];
  if (!p.phone) out.push('Phone');
  if (!p.website) out.push('Website');
  if (!p.email) out.push('Email');
  if (!p.address) out.push('Address');
  if (p.openingHours === '[]' || !p.openingHours) out.push('Opening hours');
  if (!p.coverImage) out.push('Photo');
  if (!p.description || (p.description.includes(GENERIC_DESCRIPTION_MARK) && !p.description.includes('own website'))) out.push('Description');
  return out;
}

/**
 * Finds a free photo for published places that have none: the photo the map
 * links to, the place's Wikidata image, or a nearby Commons photo that names
 * it. Each place is checked once (photoCheckedAt).
 */
export async function findFreePhotos(limit = 40) {
  const rows = await prisma.place.findMany({ where: { status: 'PUBLISHED', coverImage: null, photoCheckedAt: null }, orderBy: [{ featured: 'desc' }, { publishedAt: 'desc' }], take: limit });
  if (!rows.length) return { checked: 0, found: 0 };
  // The map's own tags (photo, Wikidata) for imported places, in one request.
  const tagged = new Map<string, OsmCandidate>();
  const refs = rows.map((r) => r.osmRef).filter((r): r is string => !!r);
  if (refs.length) for (const c of await fetchByRefs(refs).catch(() => [])) tagged.set(c.osmRef, c);
  let found = 0;
  for (const row of rows) {
    const c = row.osmRef ? tagged.get(row.osmRef) : undefined;
    let photo: Awaited<ReturnType<typeof commonsFile>> = null;
    try {
      if (c?.commonsFile) photo = await commonsFile(c.commonsFile);
      const qid = c?.wikidata ?? row.wikidataId;
      if (!photo && qid) photo = await wikidataImage(qid);
      if (!photo && row.latitude !== null && row.longitude !== null) photo = await commonsNearby(row.latitude, row.longitude, row.name);
    } catch {
      continue; // the photo services were unreachable: try this place again next time
    }
    await prisma.place.update({ where: { id: row.id }, data: { photoCheckedAt: new Date(), ...(c?.wikidata ? { wikidataId: c.wikidata } : {}), ...(photo ? { coverImage: photo.thumb, imageCredit: photo.credit } : {}) } });
    if (photo) found += 1;
  }
  return { checked: rows.length, found };
}
