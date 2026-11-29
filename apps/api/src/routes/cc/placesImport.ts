import { Router } from 'express';
import { z } from 'zod';
import { slugify } from '@enhakkore/shared';
import { ApiError, route } from '../../lib/http';
import { shortCode } from '../../lib/ids';
import { prisma } from '../../lib/prisma';
import { textContains } from '../../lib/search';
import { assertPermission } from '../../middleware/auth';
import { audit } from '../../services/audit';
import { readLink } from '../../services/linkReader';
import { reverseGeocode, OSM_KINDS, type OsmCandidate, type OsmKind, commonsFile, coordsFromMapsLink, fetchByRefs, findCity, searchCommons, searchPlaces, type CityArea } from '../../services/osm';

/**
 * Explore import: the team searches a city on OpenStreetMap, previews the
 * real named places, and imports the ones it wants. Imported places are
 * real (never demo) and say plainly "Not yet verified", with the map source
 * linked, until the team confirms them with the business.
 */
export const placesImportRouter = Router();

const kinds = Object.keys(OSM_KINDS) as [OsmKind, ...OsmKind[]];
const cache = new Map<string, { at: number; area: CityArea; items: OsmCandidate[] }>();
const CACHE_MS = 15 * 60_000;
let busy = false;

/** One lookup at a time, as the public OpenStreetMap services ask. */
async function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  if (busy) throw new ApiError(429, 'Another map search is running. Try again in a few seconds.', 'osm_busy');
  busy = true;
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(502, `The map service could not be reached (${error instanceof Error ? error.message : 'unknown error'}). Try again shortly.`, 'osm_unavailable');
  } finally {
    busy = false;
  }
}

placesImportRouter.get(
  '/places-import/kinds',
  route(async (req, res) => {
    assertPermission(req, 'places.view');
    res.json({ kinds: kinds.map((key) => ({ key, label: OSM_KINDS[key].label })) });
  }),
);

const searchSchema = z.object({ country: z.string().trim().length(2, 'Choose a country.'), city: z.string().trim().min(2, 'Type a city or town.').max(80), kind: z.enum(kinds), limit: z.number().int().min(1).max(500).default(200) });

placesImportRouter.post(
  '/places-import/search',
  route(async (req, res) => {
    assertPermission(req, 'places.create');
    const input = searchSchema.parse(req.body);
    const key = `${input.country.toUpperCase()}|${input.city.toLowerCase()}|${input.kind}|${input.limit}`;
    let hit = cache.get(key);
    if (!hit || Date.now() - hit.at > CACHE_MS) {
      const result = await oneAtATime(async () => {
        const area = await findCity(input.city, input.country);
        if (!area) throw ApiError.notFound(`“${input.city}” was not found in that country on the map.`);
        return { area, items: await searchPlaces(area, input.kind, input.limit) };
      });
      hit = { at: Date.now(), ...result };
      cache.set(key, hit);
    }
    // Already listed: imported before, or a place with the same name in the same city.
    const [imported, sameName] = await Promise.all([
      prisma.place.findMany({ where: { osmRef: { in: hit.items.map((i) => i.osmRef) } }, select: { osmRef: true, slug: true } }),
      prisma.place.findMany({ where: { name: { in: hit.items.map((i) => i.name) }, city: { name: textContains(hit.area.name) } }, select: { name: true, slug: true } }),
    ]);
    const byRef = new Map(imported.map((p) => [p.osmRef, p.slug]));
    const byName = new Map(sameName.map((p) => [p.name.toLowerCase(), p.slug]));
    res.json({
      area: { name: hit.area.name, displayName: hit.area.displayName, latitude: hit.area.latitude, longitude: hit.area.longitude },
      items: hit.items.map((item) => ({ ...item, existing: byRef.get(item.osmRef) ?? byName.get(item.name.toLowerCase()) ?? null })),
      attribution: 'Map data © OpenStreetMap contributors (ODbL)',
    });
  }),
);

const importSchema = z.object({
  country: z.string().trim().length(2),
  city: z.string().trim().min(2).max(80),
  refs: z.array(z.string().regex(/^(node|way|relation)\/\d+$/)).min(1, 'Choose at least one place.').max(200),
  withPhotos: z.boolean().default(true),
});

async function cityFor(countryId: string, name: string, area: CityArea | null) {
  const found = await prisma.city.findFirst({ where: { countryId, name: textContains(name) } });
  if (found) return found;
  let slug = slugify(name) || `city-${shortCode(4).toLowerCase()}`;
  if (await prisma.city.findFirst({ where: { countryId, slug } })) slug = `${slug}-${shortCode(3).toLowerCase()}`;
  return prisma.city.create({ data: { countryId, name: name.slice(0, 80), slug, latitude: area?.latitude ?? null, longitude: area?.longitude ?? null } });
}

async function categoryFor(name: string, section: string) {
  const slug = slugify(name);
  return (
    (await prisma.category.findFirst({ where: { kind: 'PLACE', OR: [{ slug }, { name }] } })) ??
    prisma.category.create({ data: { kind: 'PLACE', name, slug, section, group: section } })
  );
}

const SINGULAR: Record<string, string> = { Hotels: 'hotel', Lodges: 'lodge', Guesthouses: 'guesthouse', Hostels: 'hostel', Apartments: 'apartment', Restaurants: 'restaurant', Cafes: 'café', 'Bars & lounges': 'bar and lounge', 'Tourist attractions': 'place to visit', 'Places worth visiting': 'place to visit' };

placesImportRouter.post(
  '/places-import/import',
  route(async (req, res) => {
    assertPermission(req, 'places.create');
    const input = importSchema.parse(req.body);
    const country = await prisma.country.findFirst({ where: { code: input.country.toUpperCase() } });
    if (!country) throw ApiError.unprocessable('That country is not set up in Enhakkore yet. Add it under Destinations first.');
    const cached = [...cache.values()].find((entry) => entry.area.name.toLowerCase() === input.city.toLowerCase())?.area ?? null;
    const candidates = await oneAtATime(() => fetchByRefs(input.refs));
    const city = await cityFor(country.id, cached?.name ?? input.city, cached);
    const created: { name: string; slug: string; photo: boolean }[] = [];
    const skipped: { name: string; reason: string }[] = [];
    for (const c of candidates) {
      if (await prisma.place.findUnique({ where: { osmRef: c.osmRef } })) {
        skipped.push({ name: c.name, reason: 'Already imported' });
        continue;
      }
      const category = await categoryFor(c.category, c.section);
      let slug = slugify(`${c.name} ${city.name}`) || `place-${shortCode(5).toLowerCase()}`;
      if (await prisma.place.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
      let photo: Awaited<ReturnType<typeof commonsFile>> = null;
      if (input.withPhotos && c.commonsFile) photo = await commonsFile(c.commonsFile).catch(() => null);
      const where = [c.area, city.name].filter(Boolean).join(', ');
      await prisma.place.create({
        data: {
          slug,
          name: c.name,
          categoryId: category.id,
          countryId: country.id,
          cityId: city.id,
          area: c.area,
          address: c.address,
          latitude: c.latitude,
          longitude: c.longitude,
          summary: `${SINGULAR[c.category] ? `${SINGULAR[c.category]![0]!.toUpperCase()}${SINGULAR[c.category]!.slice(1)}` : c.category} in ${where}`,
          description: c.description ?? `${c.name} is a ${SINGULAR[c.category] ?? 'place'} in ${where}. These details come from OpenStreetMap and have not yet been verified by Enhakkore — confirm prices, opening hours and availability directly before you go.`,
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
          isDemo: false,
          // Always a draft: it goes live only after a person confirms it with the business.
          status: 'DRAFT',
          publishedAt: null,
        },
      });
      created.push({ name: c.name, slug, photo: !!photo });
    }
    await audit(req, { action: 'create', entityType: 'places', entityId: city.id, summary: `Imported ${created.length} places from OpenStreetMap in ${city.name} as drafts` });
    res.status(201).json({ created, skipped, city: { id: city.id, name: city.name } });
  }),
);

/* ------------------------------ Photos and pins ------------------------------ */

placesImportRouter.post(
  '/places/:id/photo-search',
  route(async (req, res) => {
    assertPermission(req, 'places.edit');
    const place = await prisma.place.findUniqueOrThrow({ where: { id: req.params.id }, include: { city: true } });
    const q = z.object({ q: z.string().trim().max(120).optional() }).parse(req.body ?? {}).q || `${place.name} ${place.city?.name ?? ''}`.trim();
    const items = await oneAtATime(() => searchCommons(q));
    res.json({ q, items, note: 'Freely licensed photos from Wikimedia Commons. Check it really shows this place before using it; the credit is saved with it.' });
  }),
);

placesImportRouter.post(
  '/places/:id/photo',
  route(async (req, res) => {
    assertPermission(req, 'places.edit');
    const input = z.object({ file: z.string().regex(/^File:.+/), as: z.enum(['cover', 'gallery']).default('cover') }).parse(req.body);
    const place = await prisma.place.findUniqueOrThrow({ where: { id: req.params.id } });
    const photo = await oneAtATime(() => commonsFile(input.file));
    if (!photo) throw ApiError.unprocessable('That photo is not freely licensed, so it cannot be used.');
    if (input.as === 'cover') {
      await prisma.place.update({ where: { id: place.id }, data: { coverImage: photo.thumb, imageCredit: photo.credit } });
    } else {
      const gallery = (() => { try { return JSON.parse(place.gallery) as unknown[]; } catch { return []; } })();
      await prisma.place.update({ where: { id: place.id }, data: { gallery: JSON.stringify([...gallery, photo.thumb].slice(0, 30)), imageCredit: [place.imageCredit, photo.credit].filter(Boolean).join(' · ').slice(0, 1000) } });
    }
    await audit(req, { action: 'update', entityType: 'places', entityId: place.id, summary: `Added a Wikimedia Commons photo to ${place.name} (${photo.license})` });
    res.json({ ok: true, photo });
  }),
);

/** Sets the exact pin from a Google Maps link the team pasted (only the coordinates are read). */
placesImportRouter.post(
  '/places/:id/pin',
  route(async (req, res) => {
    assertPermission(req, 'places.edit');
    const { link } = z.object({ link: z.string().trim().min(10).max(2000) }).parse(req.body);
    if (/goo\.gl|maps\.app/.test(link)) throw ApiError.unprocessable('That is a short link. Open it in your browser first, then copy the long address from the address bar.');
    const coords = coordsFromMapsLink(link);
    if (!coords) throw ApiError.unprocessable('No coordinates were found in that link. Open the place in Google Maps and copy the address bar.');
    const place = await prisma.place.update({ where: { id: req.params.id }, data: coords });
    await audit(req, { action: 'update', entityType: 'places', entityId: place.id, summary: `Set the map pin for ${place.name}` });
    res.json(coords);
  }),
);

/** Imported drafts waiting for the team's checks. */
placesImportRouter.get(
  '/places-import/drafts',
  route(async (req, res) => {
    assertPermission(req, 'places.view');
    const rows = await prisma.place.findMany({ where: { osmRef: { not: null }, status: 'DRAFT' }, include: { city: true, category: true }, orderBy: { createdAt: 'desc' }, take: 200 });
    res.json({ items: rows.map((p) => ({ id: p.id, slug: p.slug, name: p.name, category: p.category?.name ?? null, city: p.city?.name ?? null, phone: p.phone, website: p.website, coverImage: p.coverImage, imageCredit: p.imageCredit, sourceUrl: p.sourceUrl, latitude: p.latitude, longitude: p.longitude })) });
  }),
);

/**
 * Publishes an imported place after a person has checked it: the details
 * were confirmed with the business, and any photo shows this place with its
 * credit. Without both confirmations it stays a draft.
 */
placesImportRouter.post(
  '/places/:id/verify-publish',
  route(async (req, res) => {
    assertPermission(req, 'places.publish');
    const input = z.object({ detailsConfirmed: z.literal(true, { errorMap: () => ({ message: 'Confirm the details with the business first.' }) }), photoChecked: z.boolean().default(false), removePhoto: z.boolean().default(false), note: z.string().trim().max(500).optional() }).parse(req.body);
    const place = await prisma.place.findUniqueOrThrow({ where: { id: req.params.id } });
    if (place.coverImage && !input.photoChecked && !input.removePhoto) throw ApiError.unprocessable('Check the photo (it must show this place, with its credit) or remove it.');
    await prisma.place.update({
      where: { id: place.id },
      data: { status: 'PUBLISHED', publishedAt: place.publishedAt ?? new Date(), infoSource: 'VERIFIED', lastVerifiedAt: new Date(), ...(input.removePhoto ? { coverImage: null, imageCredit: null } : {}) },
    });
    await audit(req, { action: 'update', entityType: 'places', entityId: place.id, summary: `Verified with the business and published ${place.name}${input.removePhoto ? ' (photo removed)' : ''}${input.note ? ` — ${input.note}` : ''}` });
    res.json({ ok: true });
  }),
);

/* --------------------------- Add a place by hand or from a link --------------------------- */

/** Reads a pasted link and suggests details for the team to check. Nothing is saved. */
placesImportRouter.post(
  '/places-import/read-link',
  route(async (req, res) => {
    assertPermission(req, 'places.create');
    const { url } = z.object({ url: z.string().trim().min(8).max(2000) }).parse(req.body);
    let suggestion;
    try {
      suggestion = await readLink(url);
    } catch (error) {
      throw ApiError.unprocessable(error instanceof Error ? error.message : 'That link could not be read.');
    }
    const where = suggestion.latitude != null && suggestion.longitude != null ? await reverseGeocode(suggestion.latitude, suggestion.longitude).catch(() => null) : null;
    res.json({ ...suggestion, city: where?.city ?? null, area: where?.area ?? null, countryCode: where?.countryCode ?? null, address: suggestion.address ?? where?.address ?? null });
  }),
);

const manualSchema = z.object({
  name: z.string().trim().min(2, 'Give the name.').max(160),
  categoryId: z.string().min(5, 'Choose a category.'),
  country: z.string().trim().length(2, 'Choose the country.'),
  city: z.string().trim().min(2, 'Give the city or town.').max(80),
  area: z.string().trim().max(120).optional().or(z.literal('')),
  address: z.string().trim().max(300).optional().or(z.literal('')),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  summary: z.string().trim().max(300).optional().or(z.literal('')),
  description: z.string().trim().max(8000).optional().or(z.literal('')),
  phone: z.string().trim().max(40).optional().or(z.literal('')),
  whatsapp: z.string().trim().max(40).optional().or(z.literal('')),
  email: z.string().trim().email().optional().or(z.literal('')),
  website: z.string().trim().url().optional().or(z.literal('')),
  menuUrl: z.string().trim().url().optional().or(z.literal('')),
  menu: z.string().trim().max(8000).optional().or(z.literal('')),
  priceRange: z.string().trim().max(60).optional().or(z.literal('')),
  facilities: z.array(z.string().trim().min(1).max(80)).max(40).default([]),
  openingHours: z.array(z.object({ days: z.string().max(60), hours: z.string().max(120) })).max(14).default([]),
  socials: z.array(z.object({ label: z.string().max(30), url: z.string().url().max(500) })).max(10).default([]),
  coverImage: z.string().url().optional().or(z.literal('')),
  gallery: z.array(z.string().url()).max(30).default([]),
  imageCredit: z.string().trim().max(300).optional().or(z.literal('')),
  /** Photos taken from the business's website need its permission. */
  photoPermission: z.boolean().default(false),
  photoFromWebsite: z.boolean().default(false),
  detailsConfirmed: z.boolean().default(false),
  publish: z.boolean().default(false),
});

placesImportRouter.post(
  '/places-import/manual',
  route(async (req, res) => {
    assertPermission(req, 'places.create');
    const input = manualSchema.parse(req.body);
    if (input.publish) {
      assertPermission(req, 'places.publish');
      if (!input.detailsConfirmed) throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', { detailsConfirmed: 'Confirm the details with the business before publishing, or save it as a draft.' });
    }
    if (input.photoFromWebsite && (input.coverImage || input.gallery.length) && !input.photoPermission) {
      throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', { photoPermission: 'Photos from the business’s website need its permission. Tick the box once you have it, or upload your own photo.' });
    }
    const country = await prisma.country.findFirst({ where: { code: input.country.toUpperCase() } });
    if (!country) throw ApiError.unprocessable('That country is not set up in Enhakkore yet. Add it under Destinations first.');
    const city = await cityFor(country.id, input.city, null);
    const category = await prisma.category.findUnique({ where: { id: input.categoryId } });
    if (!category) throw ApiError.unprocessable('Choose a category.');
    let slug = slugify(`${input.name} ${city.name}`) || `place-${shortCode(5).toLowerCase()}`;
    if (await prisma.place.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
    const kind = /hotel|lodge|guest|hostel|apartment|resort|villa|stay|home/i.test(category.name) ? 'ROOM' : /restaurant|cafe|bar|lounge|food/i.test(category.name) ? 'TABLE' : 'PLACE';
    const place = await prisma.place.create({
      data: {
        slug,
        name: input.name,
        categoryId: category.id,
        countryId: country.id,
        cityId: city.id,
        area: input.area || null,
        address: input.address || null,
        latitude: input.latitude,
        longitude: input.longitude,
        summary: input.summary || null,
        description: input.description || null,
        phone: input.phone || null,
        whatsapp: input.whatsapp || null,
        email: input.email || null,
        website: input.website || null,
        menuUrl: input.menuUrl || null,
        menu: input.menu || null,
        priceRange: input.priceRange || null,
        facilities: JSON.stringify(input.facilities),
        openingHours: JSON.stringify(input.openingHours),
        socials: JSON.stringify(input.socials),
        coverImage: input.coverImage || null,
        gallery: JSON.stringify(input.gallery),
        imageCredit: input.imageCredit || null,
        bookingMode: input.website ? 'EXTERNAL' : 'ENQUIRY',
        bookingUrl: input.website || null,
        enquiryKind: kind,
        infoSource: input.detailsConfirmed ? 'VERIFIED' : 'UNVERIFIED',
        lastVerifiedAt: input.detailsConfirmed ? new Date() : null,
        sourceUrl: input.website || null,
        researchedAt: new Date(),
        isDemo: false,
        status: input.publish ? 'PUBLISHED' : 'DRAFT',
        publishedAt: input.publish ? new Date() : null,
      },
    });
    await audit(req, { action: 'create', entityType: 'places', entityId: place.id, summary: `Added ${place.name} (${input.publish ? 'published, verified' : 'draft'})` });
    res.status(201).json({ id: place.id, slug: place.slug, status: place.status });
  }),
);
