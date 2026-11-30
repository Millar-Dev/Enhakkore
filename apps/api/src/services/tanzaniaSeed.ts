import { slugify } from '@enhakkore/shared';
import { shortCode } from '../lib/ids';
import { readJsonSetting, writeJsonSetting } from '../lib/json';
import { prisma } from '../lib/prisma';
import { commonsFile, searchCommons, wikidataFind, type CommonsPhoto } from './osm';
import { cityFor, placeCategory } from './placeImport';

/**
 * Fills Explore for Tanzania with two clearly different kinds of listing:
 *
 * 1. Real landmarks (national parks, beaches, heritage sites…). Each name is
 *    looked up on Wikidata; it is listed only if the record is in Tanzania and
 *    has coordinates and a freely licensed photo. Published as "Not yet
 *    verified", like the map import. Nothing is invented: no prices, fees,
 *    ratings or opening hours.
 * 2. Demo listings for stays, food and venues, to show how Explore looks. Each
 *    is titled "(demo)", flagged isDemo (the site shows a Demo badge and
 *    notice) and takes no enquiries or bookings. Their photos are freely
 *    licensed Wikimedia Commons pictures, credited on the listing.
 *
 * Runs on the server (the photo services are reachable there), a few items at
 * a time, and remembers what is done so a failed run picks up where it left off.
 */

export const TZ_SEED_KEY = 'places.tanzaniaSeed';
const TANZANIA = 'Q924';

type Landmark = [name: string, category: string, city: string];
export const LANDMARKS: Landmark[] = [
  ['Serengeti National Park', 'National parks', 'Serengeti'],
  ['Ngorongoro Conservation Area', 'National parks', 'Karatu'],
  ['Ngorongoro Crater', 'Nature', 'Karatu'],
  ['Tarangire National Park', 'National parks', 'Arusha'],
  ['Lake Manyara National Park', 'National parks', 'Arusha'],
  ['Arusha National Park', 'National parks', 'Arusha'],
  ['Kilimanjaro National Park', 'National parks', 'Moshi'],
  ['Mikumi National Park', 'National parks', 'Morogoro'],
  ['Ruaha National Park', 'National parks', 'Iringa'],
  ['Nyerere National Park', 'National parks', 'Morogoro'],
  ['Udzungwa Mountains National Park', 'National parks', 'Morogoro'],
  ['Gombe Stream National Park', 'National parks', 'Kigoma'],
  ['Mahale Mountains National Park', 'National parks', 'Kigoma'],
  ['Saadani National Park', 'National parks', 'Bagamoyo'],
  ['Katavi National Park', 'National parks', 'Mpanda'],
  ['Rubondo Island National Park', 'National parks', 'Mwanza'],
  ['Saanane Island National Park', 'National parks', 'Mwanza'],
  ['Jozani Chwaka Bay National Park', 'National parks', 'Zanzibar'],
  ['Mount Kilimanjaro', 'Nature', 'Moshi'],
  ['Mount Meru', 'Nature', 'Arusha'],
  ['Lake Natron', 'Nature', 'Arusha'],
  ['Lake Chala', 'Nature', 'Moshi'],
  ['Usambara Mountains', 'Nature', 'Lushoto'],
  ['Olduvai Gorge', 'Museums & heritage', 'Karatu'],
  ['Bismarck Rock', 'Viewpoints', 'Mwanza'],
  ['Stone Town', 'Museums & heritage', 'Zanzibar'],
  ['House of Wonders', 'Museums & heritage', 'Zanzibar'],
  ['Old Fort of Zanzibar', 'Museums & heritage', 'Zanzibar'],
  ['Christ Church Cathedral, Zanzibar', 'Museums & heritage', 'Zanzibar'],
  ['Forodhani Gardens', 'Parks & gardens', 'Zanzibar'],
  ['National Museum of Tanzania', 'Museums & heritage', 'Dar es Salaam'],
  ['Askari Monument', 'Museums & heritage', 'Dar es Salaam'],
  ["St. Joseph's Cathedral, Dar es Salaam", 'Museums & heritage', 'Dar es Salaam'],
  ['Kariakoo Market', 'Tourist attractions', 'Dar es Salaam'],
  ['Tanzanite Bridge', 'Tourist attractions', 'Dar es Salaam'],
  ['Kigamboni Bridge', 'Tourist attractions', 'Dar es Salaam'],
  ['Bongoyo Island', 'Beaches', 'Dar es Salaam'],
  ['Kaole Ruins', 'Museums & heritage', 'Bagamoyo'],
  ['Kilwa Kisiwani', 'Museums & heritage', 'Kilwa'],
  ['Kondoa Rock-Art Sites', 'Museums & heritage', 'Kondoa'],
  ['Nungwi', 'Beaches', 'Zanzibar'],
  ['Kendwa', 'Beaches', 'Zanzibar'],
  ['Paje', 'Beaches', 'Zanzibar'],
  ['Changuu Island', 'Beaches', 'Zanzibar'],
  ['Mnemba Island', 'Beaches', 'Zanzibar'],
  ['Mafia Island', 'Beaches', 'Mafia'],
  ['Arusha Declaration Museum', 'Museums & heritage', 'Arusha'],
];

type Demo = [name: string, category: string, city: string, photoSearch: string];
export const DEMOS: Demo[] = [
  ['Kilima View Hotel', 'Hotels', 'Arusha', 'hotel Arusha'],
  ['Harbour Light Hotel', 'Hotels', 'Dar es Salaam', 'hotel Dar es Salaam'],
  ['Coral Garden Stay', 'Airbnb stays', 'Zanzibar', 'Zanzibar house'],
  ['Jacaranda Home', 'Airbnb stays', 'Moshi', 'house Moshi Tanzania'],
  ['Msasani Bay Apartments', 'Apartments', 'Dar es Salaam', 'apartment building Dar es Salaam'],
  ['Lakeside Apartments', 'Apartments', 'Mwanza', 'Mwanza city'],
  ['Acacia Safari Lodge', 'Lodges', 'Karatu', 'safari lodge Tanzania'],
  ['Kahawa Hill Lodge', 'Lodges', 'Moshi', 'lodge Kilimanjaro'],
  ['Spice Coast Resort', 'Resorts', 'Zanzibar', 'Zanzibar resort beach'],
  ['Baobab Villa', 'Villas', 'Zanzibar', 'Zanzibar villa'],
  ['Mama Asha Guesthouse', 'Guesthouses', 'Arusha', 'guest house Tanzania'],
  ['Backpackers Base', 'Hostels', 'Dar es Salaam', 'hostel Tanzania'],
  ['Pwani Kitchen', 'Restaurants', 'Zanzibar', 'restaurant Zanzibar'],
  ['Meru Grill', 'Restaurants', 'Arusha', 'restaurant Arusha'],
  ['Kilele Coffee', 'Cafes', 'Moshi', 'coffee Kilimanjaro'],
  ['Bahari Café', 'Cafes', 'Dar es Salaam', 'cafe Tanzania'],
  ['Sunset Deck Lounge', 'Bars & lounges', 'Zanzibar', 'bar Zanzibar sunset'],
  ['Night Owl Lounge', 'Bars & lounges', 'Dar es Salaam', 'Dar es Salaam night'],
  ['Mishkaki Corner', 'Food outlets', 'Zanzibar', 'Forodhani food market'],
  ['Chips Mayai Spot', 'Food outlets', 'Mwanza', 'Tanzanian street food'],
  ['Pwani Garden Weddings', 'Wedding venues', 'Dar es Salaam', 'wedding Tanzania'],
  ['Kibo Conference Hall', 'Conference halls', 'Arusha', 'conference centre Arusha'],
  ['Mwambao Party Hall', 'Party venues', 'Dar es Salaam', 'Dar es Salaam hall'],
  ['Mvule Garden Venue', 'Gardens', 'Arusha', 'garden Arusha'],
  ['Skyline Rooftop', 'Rooftops', 'Dar es Salaam', 'Dar es Salaam skyline'],
];

interface SeedState { landmarks: Record<string, 'listed' | 'skipped'>; demos: Record<string, 'listed' | 'skipped'>; lastRunAt?: string; lastError?: string }
const empty = (): SeedState => ({ landmarks: {}, demos: {} });

export async function tanzaniaSeedState() {
  return { ...empty(), ...(await readJsonSetting<SeedState>(TZ_SEED_KEY, empty())) };
}

const NOT_A_PHOTO = /\b(map|logo|flag|coat of arms|seal|diagram|chart|locator|svg)\b/i;

async function uniqueSlug(base: string) {
  let slug = slugify(base) || `place-${shortCode(5).toLowerCase()}`;
  if (await prisma.place.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
  return slug;
}

/** One step: up to `batch` landmarks and demos. Returns what changed. */
export async function runTanzaniaSeedOnce(batch = 8) {
  const country = await prisma.country.findFirst({ where: { code: 'TZ' } });
  if (!country) return { listed: 0, skipped: 0, remaining: 0 };
  const state = await tanzaniaSeedState();
  let listed = 0;
  let skipped = 0;
  let budget = batch;
  let lastError: string | undefined;
  const usedPhotos = new Set((await prisma.place.findMany({ where: { isDemo: true }, select: { coverImage: true } })).map((p) => p.coverImage));

  for (const [name, categoryName, cityName] of LANDMARKS) {
    if (budget <= 0) break;
    if (state.landmarks[name]) continue;
    budget -= 1;
    try {
      const found = await wikidataFind(name, TANZANIA);
      const photo = found?.image ? await commonsFile(`File:${found.image}`) : null;
      const already = found && (await prisma.place.findFirst({ where: { OR: [{ wikidataId: found.id }, { name: found.label, countryId: country.id }] }, select: { id: true, coverImage: true } }));
      if (!found || !photo) {
        state.landmarks[name] = 'skipped'; // not in Tanzania on Wikidata, or no free photo: never listed without one
        skipped += 1;
        continue;
      }
      if (already) {
        if (!already.coverImage) await prisma.place.update({ where: { id: already.id }, data: { coverImage: photo.thumb, imageCredit: photo.credit, wikidataId: found.id, photoCheckedAt: new Date() } });
        state.landmarks[name] = 'listed';
        continue;
      }
      const category = await placeCategory(categoryName, 'ATTRACTIONS');
      const city = await cityFor(country.id, cityName, null);
      const about = found.description ? `${found.label}: ${found.description}.` : `${found.label}, Tanzania.`;
      await prisma.place.create({
        data: {
          slug: await uniqueSlug(`${found.label} ${cityName}`),
          name: found.label,
          categoryId: category.id,
          countryId: country.id,
          cityId: city.id,
          latitude: found.latitude,
          longitude: found.longitude,
          summary: about.slice(0, 200),
          description: `${about}\n\nThe location and photo come from Wikidata and Wikimedia Commons. These details have not yet been verified by Enhakkore — check opening times, fees and access with the managing authority before you go.`,
          coverImage: photo.thumb,
          imageCredit: photo.credit,
          wikidataId: found.id,
          photoCheckedAt: new Date(),
          sourceUrl: `https://www.wikidata.org/wiki/${found.id}`,
          infoSource: 'UNVERIFIED',
          researchedAt: new Date(),
          bookingMode: 'NONE',
          isDemo: false,
          status: 'PUBLISHED',
          publishedAt: new Date(),
        },
      });
      state.landmarks[name] = 'listed';
      listed += 1;
    } catch (error) {
      lastError = `${name}: ${(error as Error).message}`; // unreachable: tried again next run
      break;
    }
  }

  for (const [name, categoryName, cityName, search] of DEMOS) {
    if (budget <= 0 || lastError) break;
    if (state.demos[name]) continue;
    budget -= 1;
    try {
      const title = `${name} (demo)`;
      if (await prisma.place.findFirst({ where: { name: title } })) { state.demos[name] = 'listed'; continue; }
      const photos = (await searchCommons(search, 15)).filter((p: CommonsPhoto) => !NOT_A_PHOTO.test(p.file) && !usedPhotos.has(p.thumb));
      const photo = photos[0];
      if (!photo) { state.demos[name] = 'skipped'; skipped += 1; continue; }
      usedPhotos.add(photo.thumb);
      const section = ['Wedding venues', 'Conference halls', 'Party venues', 'Gardens', 'Rooftops'].includes(categoryName) ? 'VENUES' : ['Restaurants', 'Cafes', 'Bars & lounges', 'Food outlets'].includes(categoryName) ? 'FOOD' : 'STAYS';
      const category = await placeCategory(categoryName, section);
      const city = await cityFor(country.id, cityName, null);
      await prisma.place.create({
        data: {
          slug: await uniqueSlug(`demo ${name} ${cityName}`),
          name: title,
          categoryId: category.id,
          countryId: country.id,
          cityId: city.id,
          latitude: city.latitude,
          longitude: city.longitude,
          summary: `Demo listing: an example ${categoryName.toLowerCase().replace(/s$/, '')} in ${cityName}`,
          description: `This is a DEMO listing, made up to show how Explore works. ${name} is not a real business and cannot be booked or contacted. The photo is a freely licensed picture from Wikimedia Commons, credited below, and does not show this listing.`,
          coverImage: photo.thumb,
          imageCredit: photo.credit,
          photoCheckedAt: new Date(),
          infoSource: 'UNVERIFIED',
          bookingMode: 'NONE',
          isDemo: true,
          status: 'PUBLISHED',
          publishedAt: new Date(),
        },
      });
      state.demos[name] = 'listed';
      listed += 1;
    } catch (error) {
      lastError = `${name}: ${(error as Error).message}`;
      break;
    }
  }

  const latest = await tanzaniaSeedState();
  await writeJsonSetting(TZ_SEED_KEY, { landmarks: { ...latest.landmarks, ...state.landmarks }, demos: { ...latest.demos, ...state.demos }, lastRunAt: new Date().toISOString(), ...(lastError ? { lastError } : {}) });
  const remaining = LANDMARKS.filter(([n]) => !state.landmarks[n]).length + DEMOS.filter(([n]) => !state.demos[n]).length;
  if (listed || skipped) console.log(`[tanzania] listed ${listed}, skipped ${skipped} (no free photo or not found), ${remaining} to go`);
  if (lastError) console.warn(`[tanzania] ${lastError}`);
  return { listed, skipped, remaining, error: lastError ?? null };
}
